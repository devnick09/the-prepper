window.App = {
  STORAGE_KEY: "the_prepper_state_v1",
  currentTab: "today",
  selectedExamId: "all",
  searchQuery: "",
  collapsedSubjects: {},

  state: {
    theme: "light",
    settings: {
      defaultIntervals: [...window.DEFAULT_INTERVALS],
      reminderTime: "08:30",
      // kept empty silently for notifications.js compatibility
      oneSignalAppId: "",
      oneSignalRestKey: ""
    },
    exams: [],
    activityLog: {}
  },

  init() {
    this.loadState();
    document.documentElement.setAttribute("data-theme", this.state.theme || "light");
    window.NotificationManager.init(this.state.settings);
    this.updateDueBadge();
    if (window.MockUI && typeof window.MockUI.updateWeakBadge === "function") {
      window.MockUI.updateWeakBadge();
    }
    this.render();

    const { due, overdue } = this.getDueBuckets();
    window.NotificationManager.checkDueTodayBanner(due.length, overdue.length);
  },

  loadState() {
    const raw = localStorage.getItem(this.STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        this.state = {
          ...this.state,
          ...parsed,
          settings: { ...this.state.settings, ...(parsed.settings || {}) }
        };
        return;
      } catch (e) {
        console.error("Failed to parse saved state:", e);
      }
    }

    this.state.exams = window.DEFAULT_SYLLABUS.map((exam) => ({
      id: exam.id,
      name: exam.name,
      category: exam.category,
      subjects: exam.subjects.map((sub) => ({
        id: sub.id,
        name: sub.name,
        topics: sub.topics.map((title, idx) => ({
          id: `${sub.id}_t_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          title,
          stage: 0,
          lastRevised: null,
          nextDue: null,
          intervals: [...window.DEFAULT_INTERVALS],
          accuracy: null,
          notes: "",
          history: []
        }))
      }))
    }));
    this.saveState();
  },

  saveState() {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.state));
    this.updateDueBadge();
  },

  todayStr(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  },

  daysBetween(dateA, dateB) {
    const a = new Date(`${dateA}T00:00:00`);
    const b = new Date(`${dateB}T00:00:00`);
    return Math.round((b - a) / (1000 * 60 * 60 * 24));
  },

  estimateRetention(topic) {
    if (!topic.lastRevised || topic.stage === 0) return 0;
    const elapsed = Math.max(0, this.daysBetween(topic.lastRevised, this.todayStr()));
    const intervals = topic.intervals && topic.intervals.length ? topic.intervals : this.state.settings.defaultIntervals;
    const activeInterval = intervals[Math.min(topic.stage - 1, intervals.length - 1)] || 1;
    const stability = Math.max(1.5, activeInterval * 1.45);
    const retention = Math.round(100 * Math.exp(-elapsed / stability));
    return Math.max(5, Math.min(100, retention));
  },

  getAllTopicsFlat() {
    const list = [];
    this.state.exams.forEach((exam) => {
      exam.subjects.forEach((sub) => {
        sub.topics.forEach((topic) => {
          list.push({
            ...topic,
            examId: exam.id,
            examName: exam.name,
            subjectId: sub.id,
            subjectName: sub.name
          });
        });
      });
    });
    return list;
  },

  getDueBuckets() {
    const today = this.todayStr();
    const all = this.getAllTopicsFlat();
    const overdue = [];
    const due = [];
    const upcoming = [];

    all.forEach((t) => {
      if (t.stage > 0 && t.nextDue) {
        if (t.nextDue < today) overdue.push(t);
        else if (t.nextDue === today) due.push(t);
        else upcoming.push(t);
      }
    });

    upcoming.sort((a, b) => a.nextDue.localeCompare(b.nextDue));
    overdue.sort((a, b) => a.nextDue.localeCompare(b.nextDue));
    return { overdue, due, upcoming, all };
  },

  updateDueBadge() {
    const { overdue, due } = this.getDueBuckets();
    const badge = document.getElementById("due-badge");
    if (badge) badge.textContent = overdue.length + due.length;
  },

  calculateStreak() {
    let streak = 0;
    let checkDate = this.todayStr();
    if (!this.state.activityLog[checkDate]) {
      checkDate = this.todayStr(-1);
    }
    while (this.state.activityLog[checkDate] > 0) {
      streak++;
      checkDate = this.todayStr(-streak - (this.state.activityLog[this.todayStr()] ? 0 : 1));
    }
    return streak;
  },

  findTopicRef(examId, subjectId, topicId) {
    const exam = this.state.exams.find((e) => e.id === examId);
    if (!exam) return null;
    const subject = exam.subjects.find((s) => s.id === subjectId);
    if (!subject) return null;
    const topic = subject.topics.find((t) => t.id === topicId);
    if (!topic) return null;
    return { exam, subject, topic };
  },

  async completeRevision(examId, subjectId, topicId, rating = "good", accuracyInput = null) {
    const ref = this.findTopicRef(examId, subjectId, topicId);
    if (!ref) return;
    const { exam, subject, topic } = ref;
    const today = this.todayStr();
    const intervals = topic.intervals && topic.intervals.length ? topic.intervals : this.state.settings.defaultIntervals;

    let nextStage = topic.stage + 1;
    let intervalDays = intervals[Math.min(topic.stage, intervals.length - 1)] || 30;

    if (topic.stage === 0) {
      nextStage = 1;
      intervalDays = intervals[0] || 1;
    } else if (rating === "hard") {
      nextStage = Math.max(1, topic.stage);
      intervalDays = Math.max(1, Math.round((intervals[Math.max(0, nextStage - 1)] || 1) * 0.5));
    } else if (rating === "easy") {
      intervalDays = Math.max(intervalDays + 1, Math.round(intervalDays * 1.25));
    }

    topic.stage = nextStage;
    topic.lastRevised = today;
    topic.nextDue = this.todayStr(intervalDays);
    if (accuracyInput !== null && accuracyInput !== "" && !isNaN(Number(accuracyInput))) {
      topic.accuracy = Math.max(0, Math.min(100, Number(accuracyInput)));
    }
    topic.history.push({
      date: today,
      stage: nextStage,
      rating,
      intervalDays,
      accuracy: topic.accuracy
    });

    this.state.activityLog[today] = (this.state.activityLog[today] || 0) + 1;
    this.saveState();
    this.render();

    const pushed = await window.NotificationManager.scheduleTopicPush(
      topic,
      exam.name,
      subject.name,
      topic.nextDue,
      this.state.settings.reminderTime,
      this.state.settings
    );

    this.toast(
      `Saved! Next revision: ${topic.nextDue} (+${intervalDays}d)${pushed ? " • Reminder Scheduled 🔔" : ""}`
    );
  },

  rescheduleAllOverdueToday() {
    const today = this.todayStr();
    let count = 0;
    this.state.exams.forEach((e) => {
      e.subjects.forEach((s) => {
        s.topics.forEach((t) => {
          if (t.stage > 0 && t.nextDue && t.nextDue < today) {
            t.nextDue = today;
            count++;
          }
        });
      });
    });
    this.saveState();
    this.render();
    this.toast(`${count} overdue topics ko aaj ke schedule mein shift kar diya gaya.`);
  },

  switchTab(tab) {
    this.currentTab = tab;
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    this.render();
    if (tab === "mocks" && window.MockUI && typeof window.MockUI.onTabEnter === "function") {
      window.MockUI.onTabEnter();
    }
  },

  toggleTheme() {
    this.state.theme = this.state.theme === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", this.state.theme);
    this.saveState();
  },

  handleSearch(val) {
    this.searchQuery = val.trim().toLowerCase();
    if (this.searchQuery && this.currentTab !== "syllabus" && this.currentTab !== "mocks") {
      this.switchTab("syllabus");
    } else {
      this.render();
    }
  },

  render() {
    const root = document.getElementById("app-content");
    if (!root) return;

    if (this.currentTab === "today") root.innerHTML = this.renderTodayView();
    else if (this.currentTab === "syllabus") root.innerHTML = this.renderSyllabusView();
    else if (this.currentTab === "mocks") {
      root.innerHTML = window.MockUI
        ? window.MockUI.renderView()
        : `<div class="card"><p style="color:var(--text-muted);">Mock module load ho raha hai...</p></div>`;
    }
    else if (this.currentTab === "stats") root.innerHTML = this.renderStatsView();
    else if (this.currentTab === "settings") root.innerHTML = this.renderSettingsView();
  },

  renderTodayView() {
    const { overdue, due, upcoming, all } = this.getDueBuckets();
    const activeTopics = all.filter((t) => t.stage > 0);
    const avgRetention = activeTopics.length
      ? Math.round(activeTopics.reduce((sum, t) => sum + this.estimateRetention(t), 0) / activeTopics.length)
      : 100;
    const streak = this.calculateStreak();
    const todayCompleted = this.state.activityLog[this.todayStr()] || 0;

    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Due Today</div>
          <div class="kpi-value" style="color: var(--primary)">${due.length}</div>
          <div class="kpi-sub">${todayCompleted} revised today</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Overdue</div>
          <div class="kpi-value" style="color: ${overdue.length ? "var(--danger)" : "var(--success)"}">${overdue.length}</div>
          <div class="kpi-sub">Forgetting risk zone</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Memory Retention</div>
          <div class="kpi-value" style="color: var(--success)">${avgRetention}%</div>
          <div class="kpi-sub">${activeTopics.length} / ${all.length} topics active</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Zero-Gap Streak</div>
          <div class="kpi-value" style="color: var(--warning)">${streak} 🔥</div>
          <div class="kpi-sub">Consecutive study days</div>
        </div>
      </div>

      ${overdue.length ? `
        <div class="card" style="border-left: 4px solid var(--danger)">
          <div class="card-header">
            <div class="card-title" style="color: var(--danger)">⚠️ Overdue Revisions (${overdue.length})</div>
            <button class="btn btn-sm btn-outline" onclick="App.rescheduleAllOverdueToday()">Move All to Today</button>
          </div>
          ${overdue.map((t) => this.renderDueTopicCard(t, true)).join("")}
        </div>
      ` : ""}

      <div class="card" style="border-left: 4px solid var(--primary)">
        <div class="card-header">
          <div class="card-title">🎯 Today's Spaced Revisions (${due.length})</div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-sm btn-outline" onclick="App.exportUpcomingICS()">📅 Export .ics</button>
            <button class="btn btn-sm btn-primary" onclick="App.switchTab('syllabus')">+ Study New Topic</button>
          </div>
        </div>
        ${due.length
          ? due.map((t) => this.renderDueTopicCard(t, false)).join("")
          : `<p style="color: var(--text-muted); padding: 12px 0;">Aaj ke saare scheduled revisions complete hain! Naya topic padhne ke liye <strong>Syllabus</strong> tab kholein.</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">🗓️ Upcoming Next 7 Days (${upcoming.filter((t) => this.daysBetween(this.todayStr(), t.nextDue) <= 7).length})</div>
        </div>
        ${this.renderUpcomingList(upcoming)}
      </div>
    `;
  },

  renderDueTopicCard(t, isOverdue) {
    const retention = this.estimateRetention(t);
    const lateDays = isOverdue ? this.daysBetween(t.nextDue, this.todayStr()) : 0;
    return `
      <div class="topic-row">
        <div class="topic-info">
          <div class="topic-title">${this.escapeHtml(t.title)}</div>
          <div class="topic-sub">
            <span class="badge badge-neutral">${this.escapeHtml(t.examName)}</span>
            <span>${this.escapeHtml(t.subjectName)}</span>
            <span class="badge ${isOverdue ? "badge-danger" : "badge-warning"}">
              ${isOverdue ? `Overdue ${lateDays}d` : "Due Today"} • Rev #${t.stage}
            </span>
            <span>Retention: <strong>${retention}%</strong></span>
            ${t.notes ? `<span>📝 ${this.escapeHtml(t.notes)}</span>` : ""}
          </div>
        </div>
        <div class="topic-actions">
          <button class="btn btn-sm btn-danger" onclick="App.completeRevision('${t.examId}','${t.subjectId}','${t.id}','hard')">Hard</button>
          <button class="btn btn-sm btn-success" onclick="App.completeRevision('${t.examId}','${t.subjectId}','${t.id}','good')">✓ Good</button>
          <button class="btn btn-sm btn-primary" onclick="App.completeRevision('${t.examId}','${t.subjectId}','${t.id}','easy')">Easy</button>
          <button class="btn btn-sm btn-outline" onclick="App.openEditTopicModal('${t.examId}','${t.subjectId}','${t.id}')">Edit</button>
        </div>
      </div>
    `;
  },

  renderUpcomingList(upcoming) {
    const next7 = upcoming.filter((t) => this.daysBetween(this.todayStr(), t.nextDue) <= 7);
    if (!next7.length) {
      return `<p style="color: var(--text-muted);">Agle 7 dinon mein koi scheduled revision nahi hai.</p>`;
    }
    return next7.slice(0, 15).map((t) => `
      <div class="topic-row">
        <div class="topic-info">
          <div class="topic-title">${this.escapeHtml(t.title)}</div>
          <div class="topic-sub">
            <span class="badge badge-neutral">${this.escapeHtml(t.examName)}</span>
            <span>${this.escapeHtml(t.subjectName)}</span>
            <span>Rev #${t.stage}</span>
          </div>
        </div>
        <div class="topic-actions">
          <span class="badge badge-success">Due: ${t.nextDue}</span>
          <button class="btn btn-sm btn-outline" onclick="App.openEditTopicModal('${t.examId}','${t.subjectId}','${t.id}')">Reschedule</button>
        </div>
      </div>
    `).join("");
  },

  renderSyllabusView() {
    const exams = this.state.exams;
    const filteredExams = this.selectedExamId === "all"
      ? exams
      : exams.filter((e) => e.id === this.selectedExamId);

    return `
      <div class="card">
        <div class="card-header">
          <div class="card-title">📚 Editable Syllabus & Spaced Schedule</div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn btn-sm btn-primary" onclick="App.openExamModal()">+ Add Exam</button>
            ${this.selectedExamId !== "all" ? `
              <button class="btn btn-sm btn-outline" onclick="App.openExamModal('${this.selectedExamId}')">✏️ Edit Exam</button>
              <button class="btn btn-sm btn-danger" onclick="App.deleteExam('${this.selectedExamId}')">Delete Exam</button>
            ` : ""}
          </div>
        </div>

        <div class="exam-pills">
          <button class="exam-pill ${this.selectedExamId === "all" ? "active" : ""}" onclick="App.selectExam('all')">All Exams (${exams.length})</button>
          ${exams.map((e) => `
            <button class="exam-pill ${this.selectedExamId === e.id ? "active" : ""}" onclick="App.selectExam('${e.id}')">
              ${this.escapeHtml(e.name)}
            </button>
          `).join("")}
        </div>
      </div>

      ${filteredExams.map((exam) => this.renderExamBlock(exam)).join("")}
    `;
  },

  renderExamBlock(exam) {
    const q = this.searchQuery;
    let totalTopics = 0;
    let startedTopics = 0;

    exam.subjects.forEach((s) => {
      totalTopics += s.topics.length;
      startedTopics += s.topics.filter((t) => t.stage > 0).length;
    });

    const pct = totalTopics ? Math.round((startedTopics / totalTopics) * 100) : 0;

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">${this.escapeHtml(exam.name)} <span class="badge badge-neutral">${this.escapeHtml(exam.category || "Exam")}</span></div>
            <div style="font-size:0.8rem; color: var(--text-muted); margin-top:2px;">
              Coverage: ${startedTopics}/${totalTopics} topics (${pct}%)
            </div>
          </div>
          <button class="btn btn-sm btn-primary" onclick="App.openSubjectModal('${exam.id}')">+ Add Subject</button>
        </div>

        <div class="progress-track" style="margin-bottom: 14px;">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>

        ${exam.subjects.map((sub) => {
          const matchingTopics = q
            ? sub.topics.filter((t) =>
                t.title.toLowerCase().includes(q) ||
                sub.name.toLowerCase().includes(q) ||
                (t.notes && t.notes.toLowerCase().includes(q))
              )
            : sub.topics;

          if (q && !matchingTopics.length) return "";
          const isCollapsed = !!this.collapsedSubjects[sub.id] && !q;
          const subDone = sub.topics.filter((t) => t.stage > 0).length;

          return `
            <div class="subject-box">
              <div class="subject-header" onclick="App.toggleSubject('${sub.id}')">
                <div class="subject-meta">
                  <strong>${isCollapsed ? "▶" : "▼"} ${this.escapeHtml(sub.name)}</strong>
                  <span class="badge badge-neutral">${subDone}/${sub.topics.length}</span>
                </div>
                <div class="topic-actions" onclick="event.stopPropagation()">
                  <button class="btn btn-sm btn-primary" onclick="App.openAddTopicModal('${exam.id}','${sub.id}')">+ Topic</button>
                  <button class="btn btn-sm btn-outline" onclick="App.openBulkTopicModal('${exam.id}','${sub.id}')">+ Bulk</button>
                  <button class="btn btn-sm btn-outline" onclick="App.openSubjectModal('${exam.id}','${sub.id}')">✏️</button>
                  <button class="btn btn-sm btn-outline" onclick="App.deleteSubject('${exam.id}','${sub.id}')">🗑️</button>
                </div>
              </div>

              ${!isCollapsed ? `
                <div class="topic-list">
                  ${matchingTopics.length
                    ? matchingTopics.map((t) => this.renderSyllabusTopicRow(exam.id, sub.id, t)).join("")
                    : `<p style="color:var(--text-muted); font-size:0.85rem; padding:6px 0;">Koi topic nahi hai. '+ Topic' par click karke add karein.</p>`
                  }
                </div>
              ` : ""}
            </div>
          `;
        }).join("")}
      </div>
    `;
  },

  renderSyllabusTopicRow(examId, subjectId, t) {
    const today = this.todayStr();
    const retention = this.estimateRetention(t);
    let statusBadge = `<span class="badge badge-neutral">Not Started</span>`;
    if (t.stage > 0) {
      if (t.nextDue < today) statusBadge = `<span class="badge badge-danger">Overdue (${t.nextDue})</span>`;
      else if (t.nextDue === today) statusBadge = `<span class="badge badge-warning">Due Today</span>`;
      else statusBadge = `<span class="badge badge-success">Next: ${t.nextDue}</span>`;
    }

    return `
      <div class="topic-row">
        <div class="topic-info">
          <div class="topic-title">${this.escapeHtml(t.title)}</div>
          <div class="topic-sub">
            ${statusBadge}
            ${t.stage > 0 ? `<span>Stage: <strong>Rev #${t.stage}</strong></span><span>Retention: <strong>${retention}%</strong></span>` : ""}
            ${t.accuracy !== null && t.accuracy !== undefined ? `<span>Mock: <strong>${t.accuracy}%</strong></span>` : ""}
            <span>Curve: [${(t.intervals || this.state.settings.defaultIntervals).join(", ")}d]</span>
            ${t.notes ? `<span>📝 ${this.escapeHtml(t.notes)}</span>` : ""}
          </div>
        </div>
        <div class="topic-actions">
          ${t.stage === 0
            ? `<button class="btn btn-sm btn-success" onclick="App.completeRevision('${examId}','${subjectId}','${t.id}','good')">▶ Start Study</button>`
            : `<button class="btn btn-sm btn-primary" onclick="App.completeRevision('${examId}','${subjectId}','${t.id}','good')">✓ Revise Now</button>`
          }
          <button class="btn btn-sm btn-outline" onclick="App.openEditTopicModal('${examId}','${subjectId}','${t.id}')">Edit</button>
          <button class="btn btn-sm btn-outline" onclick="App.deleteTopic('${examId}','${subjectId}','${t.id}')">✕</button>
        </div>
      </div>
    `;
  },

  selectExam(id) {
    this.selectedExamId = id;
    this.render();
  },

  toggleSubject(subId) {
    this.collapsedSubjects[subId] = !this.collapsedSubjects[subId];
    this.render();
  },

  renderStatsView() {
    const all = this.getAllTopicsFlat();
    const started = all.filter((t) => t.stage > 0);
    const mastered = all.filter((t) => t.stage >= 4);
    const scored = all.filter((t) => t.accuracy !== null && t.accuracy !== undefined);
    const avgAccuracy = scored.length
      ? Math.round(scored.reduce((s, t) => s + Number(t.accuracy), 0) / scored.length)
      : 0;

    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Total Syllabus Topics</div>
          <div class="kpi-value">${all.length}</div>
          <div class="kpi-sub">${started.length} started (${all.length ? Math.round((started.length / all.length) * 100) : 0}%)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Strong Memory (Rev 4+)</div>
          <div class="kpi-value" style="color: var(--success)">${mastered.length}</div>
          <div class="kpi-sub">Long-term retention</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Avg Mock Accuracy</div>
          <div class="kpi-value" style="color: var(--primary)">${scored.length ? avgAccuracy + "%" : "N/A"}</div>
          <div class="kpi-sub">Across ${scored.length} tested topics</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Revisions Done</div>
          <div class="kpi-value">${Object.values(this.state.activityLog).reduce((a, b) => a + b, 0)}</div>
          <div class="kpi-sub">All-time sessions</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">📉 Ebbinghaus Forgetting Curve vs Your Spaced Schedule</div>
        </div>
        <p style="font-size:0.83rem; color:var(--text-muted); margin-bottom:10px;">
          Laal line dikhati hai bina revision memory kaise girti hai; Neeli line dikhati hai aapke active intervals <strong>[${this.state.settings.defaultIntervals.join(", ")} days]</strong> par revision se memory kaise 90%+ rehti hai.
        </p>
        <div class="chart-wrap">${this.buildForgettingCurveSVG()}</div>
      </div>

      <div class="form-row">
        <div class="card">
          <div class="card-header">
            <div class="card-title">🔥 Last 14 Days Revision Activity</div>
          </div>
          <div class="chart-wrap">${this.buildActivityBarSVG()}</div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">📆 Next 7 Days Revision Load</div>
          </div>
          <div class="chart-wrap">${this.buildWorkloadSVG()}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">📋 Exam-Wise Syllabus & Retention Breakdown</div>
        </div>
        <div class="chart-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Exam</th>
                <th>Total</th>
                <th>Started</th>
                <th>Mastered (4+)</th>
                <th>Avg Retention</th>
                <th>Progress</th>
              </tr>
            </thead>
            <tbody>
              ${this.state.exams.map((exam) => {
                const topics = exam.subjects.flatMap((s) => s.topics);
                const st = topics.filter((t) => t.stage > 0);
                const ms = topics.filter((t) => t.stage >= 4);
                const ret = st.length
                  ? Math.round(st.reduce((sum, t) => sum + this.estimateRetention(t), 0) / st.length)
                  : 0;
                const pct = topics.length ? Math.round((st.length / topics.length) * 100) : 0;
                return `
                  <tr>
                    <td><strong>${this.escapeHtml(exam.name)}</strong></td>
                    <td>${topics.length}</td>
                    <td>${st.length}</td>
                    <td>${ms.length}</td>
                    <td>${st.length ? ret + "%" : "-"}</td>
                    <td style="min-width:120px;">
                      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
                    </td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  buildForgettingCurveSVG() {
    const w = 640, h = 210, pad = 32;
    const maxDays = 30;
    const intervals = this.state.settings.defaultIntervals;

    let noRevPoints = [];
    for (let d = 0; d <= maxDays; d++) {
      const r = 100 * Math.exp(-d / 2.5);
      const x = pad + (d / maxDays) * (w - pad * 2);
      const y = h - pad - (r / 100) * (h - pad * 2);
      noRevPoints.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }

    let spacedPoints = [];
    let lastReset = 0;
    let stability = 2.5;
    for (let d = 0; d <= maxDays; d++) {
      if (d > 0 && intervals.includes(d)) {
        lastReset = d;
        stability *= 1.85;
      }
      const r = 100 * Math.exp(-(d - lastReset) / stability);
      const x = pad + (d / maxDays) * (w - pad * 2);
      const y = h - pad - (r / 100) * (h - pad * 2);
      spacedPoints.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; max-width:680px; height:auto;">
        <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="var(--border)" stroke-width="1.5"/>
        <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="var(--border)" stroke-width="1.5"/>
        <polyline fill="none" stroke="#ef4444" stroke-width="2.5" stroke-dasharray="5,4" points="${noRevPoints.join(" ")}" />
        <polyline fill="none" stroke="#4f46e5" stroke-width="3" points="${spacedPoints.join(" ")}" />
        <text x="${pad}" y="18" fill="var(--text-muted)" font-size="11">100% Memory</text>
        <text x="${w - 135}" y="18" fill="#4f46e5" font-size="11" font-weight="bold">● Spaced Revision</text>
        <text x="${w - 255}" y="18" fill="#ef4444" font-size="11" font-weight="bold">-- Without Revision</text>
        <text x="${w / 2 - 30}" y="${h - 8}" fill="var(--text-muted)" font-size="11">Days (0 to 30)</text>
      </svg>
    `;
  },

  buildActivityBarSVG() {
    const w = 420, h = 180, pad = 26;
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = this.todayStr(-i);
      days.push({ date: d.slice(5), count: this.state.activityLog[d] || 0 });
    }
    const maxVal = Math.max(5, ...days.map((d) => d.count));
    const barW = (w - pad * 2) / days.length - 4;

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto;">
        ${days.map((d, i) => {
          const barH = (d.count / maxVal) * (h - pad * 2);
          const x = pad + i * ((w - pad * 2) / days.length);
          const y = h - pad - barH;
          return `
            <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(2, barH)}" rx="3" fill="var(--success)" />
            <text x="${x + barW / 2}" y="${h - 8}" text-anchor="middle" fill="var(--text-muted)" font-size="8">${d.date.slice(3)}</text>
            ${d.count > 0 ? `<text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="var(--text)" font-size="9" font-weight="bold">${d.count}</text>` : ""}
          `;
        }).join("")}
      </svg>
    `;
  },

  buildWorkloadSVG() {
    const w = 420, h = 180, pad = 26;
    const { due, upcoming } = this.getDueBuckets();
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = this.todayStr(i);
      const count = i === 0 ? due.length : upcoming.filter((t) => t.nextDue === d).length;
      days.push({ label: i === 0 ? "Today" : d.slice(5), count });
    }
    const maxVal = Math.max(5, ...days.map((d) => d.count));
    const barW = (w - pad * 2) / days.length - 10;

    return `
      <svg viewBox="0 0 ${w} ${h}" style="width:100%; height:auto;">
        ${days.map((d, i) => {
          const barH = (d.count / maxVal) * (h - pad * 2);
          const x = pad + i * ((w - pad * 2) / days.length) + 4;
          const y = h - pad - barH;
          return `
            <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(2, barH)}" rx="4" fill="var(--primary)" />
            <text x="${x + barW / 2}" y="${h - 8}" text-anchor="middle" fill="var(--text-muted)" font-size="9">${d.label}</text>
            <text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="var(--text)" font-size="10" font-weight="bold">${d.count}</text>
          `;
        }).join("")}
      </svg>
    `;
  },

  renderSettingsView() {
    const s = this.state.settings;
    const permStatus = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
    const user = window.PrepperAuth && typeof window.PrepperAuth.getUser === "function"
      ? window.PrepperAuth.getUser()
      : null;
    const userName = user ? (user.displayName || user.email || "User") : "Guest";
    const userEmail = user && user.email ? user.email : "";
    const initial = (userName.trim()[0] || "U").toUpperCase();

    return `
      <div class="card">
        <div class="card-header">
          <div class="card-title">🧠 Editable Spaced Repetition Curve (Day-Wise Intervals)</div>
        </div>
        <p style="font-size:0.84rem; color:var(--text-muted); margin-bottom:10px;">
          Jab aap koi topic padhte hain, toh agla revision in intervals (dinon) ke hisaab se automatic schedule hota hai. Aap kisi bhi step ke din edit, add ya remove kar sakte hain:
        </p>

        <div class="interval-chips" id="global-intervals-box">
          ${s.defaultIntervals.map((days, idx) => `
            <div class="interval-chip">
              <span>Rev #${idx + 1}:</span>
              <input type="number" min="1" max="365" value="${days}" onchange="App.updateGlobalInterval(${idx}, this.value)" />
              <span>d</span>
              ${s.defaultIntervals.length > 1 ? `<button style="border:none;background:none;cursor:pointer;color:var(--danger);font-weight:bold;" onclick="App.removeGlobalInterval(${idx})">✕</button>` : ""}
            </div>
          `).join("")}
          <button class="btn btn-sm btn-outline" onclick="App.addGlobalInterval()">+ Add Step</button>
        </div>

        <div style="margin-top:12px; display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-sm btn-primary" onclick="App.applyIntervalsToAllTopics()">Apply Curve to All Topics</button>
          <button class="btn btn-sm btn-outline" onclick="App.resetDefaultIntervals()">Reset Default [1, 3, 7, 15, 30, 60]</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">🔔 Reminders & Calendar</div>
          <span class="badge ${permStatus === "granted" ? "badge-success" : "badge-warning"}">
            Permission: ${permStatus}
          </span>
        </div>

        <div class="form-group">
          <label>Daily Preferred Reminder Time</label>
          <input type="time" class="form-control" value="${s.reminderTime}" onchange="App.updateSetting('reminderTime', this.value)" />
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-primary" onclick="App.triggerEnablePush()">🔔 Enable Notifications</button>
          <button class="btn btn-outline" onclick="App.triggerTestPush()">🧪 Test Notification</button>
          <button class="btn btn-outline" onclick="App.exportUpcomingICS()">📅 Export .ics Calendar</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title">👤 Account & Data</div>
          <span class="badge badge-success">Cloud Synced</span>
        </div>

        ${user ? `
          <div style="display:flex; align-items:center; gap:12px; padding:10px 0 14px; border-bottom:1px solid var(--border); margin-bottom:14px;">
            <span style="width:40px; height:40px; border-radius:50%; background:var(--primary); color:#fff; font-weight:700; display:inline-flex; align-items:center; justify-content:center; overflow:hidden; flex-shrink:0;">
              ${user.photoURL
                ? `<img src="${this.escapeHtml(user.photoURL)}" alt="" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;" onerror="this.remove(); this.parentNode.textContent='${this.escapeHtml(initial)}';" />`
                : this.escapeHtml(initial)
              }
            </span>
            <div style="min-width:0;">
              <div style="font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${this.escapeHtml(userName)}</div>
              ${userEmail ? `<div style="font-size:0.82rem; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${this.escapeHtml(userEmail)}</div>` : ""}
            </div>
          </div>
        ` : ""}

        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-outline" onclick="App.exportBackup()">⬇️ Export JSON</button>
          <button class="btn btn-danger" onclick="App.openLogoutModal()">🚪 Log Out</button>
        </div>
      </div>
    `;
  },

  openLogoutModal() {
    this.openModal(
      "Log Out?",
      `<p style="font-size:0.92rem; color:var(--text-muted); margin:0; line-height:1.5;">
        Aapka progress Firebase Cloud par synced rahega. Kya aap is account se log out karna chahte hain?
      </p>`,
      `
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-danger" id="confirm-logout-btn" onclick="App.confirmLogout()">Log Out</button>
      `
    );
  },

  async confirmLogout() {
    const btn = document.getElementById("confirm-logout-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Logging out...";
    }
    try {
      if (window.PrepperAuth && typeof window.PrepperAuth.signOut === "function") {
        await window.PrepperAuth.signOut();
      } else {
        throw new Error("Auth module ready nahi hai.");
      }
    } catch (err) {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Log Out";
      }
      this.toast(`Logout error: ${err.message || err}`);
    }
  },

  updateGlobalInterval(idx, val) {
    const num = Math.max(1, Math.min(365, parseInt(val, 10) || 1));
    this.state.settings.defaultIntervals[idx] = num;
    this.saveState();
    this.toast("Interval updated!");
  },

  addGlobalInterval() {
    const arr = this.state.settings.defaultIntervals;
    const nextVal = (arr[arr.length - 1] || 30) * 2;
    arr.push(Math.min(365, nextVal));
    this.saveState();
    this.render();
  },

  removeGlobalInterval(idx) {
    if (this.state.settings.defaultIntervals.length <= 1) return;
    this.state.settings.defaultIntervals.splice(idx, 1);
    this.saveState();
    this.render();
  },

  resetDefaultIntervals() {
    this.state.settings.defaultIntervals = [...window.DEFAULT_INTERVALS];
    this.saveState();
    this.render();
    this.toast("Default Ebbinghaus curve restored.");
  },

  applyIntervalsToAllTopics() {
    const copy = [...this.state.settings.defaultIntervals];
    this.state.exams.forEach((e) =>
      e.subjects.forEach((s) =>
        s.topics.forEach((t) => {
          t.intervals = [...copy];
        })
      )
    );
    this.saveState();
    this.toast("Naya day-wise curve saare topics par apply ho gaya!");
  },

  updateSetting(key, value) {
    this.state.settings[key] = value.trim();
    this.saveState();
    window.NotificationManager.init(this.state.settings);
    this.toast("Setting saved!");
  },

  async triggerEnablePush() {
    await window.NotificationManager.init(this.state.settings);
    const res = await window.NotificationManager.enablePush(this.state.settings);
    this.toast(res.msg);
    this.render();
  },

  async triggerTestPush() {
    const res = await window.NotificationManager.sendTestNotification(this.state.settings);
    this.toast(res.msg);
  },

  exportUpcomingICS() {
    const { overdue, due, upcoming } = this.getDueBuckets();
    const list = [...overdue, ...due, ...upcoming.slice(0, 25)];
    const ok = window.NotificationManager.exportCalendarICS(list, this.state.settings.reminderTime);
    this.toast(ok ? ".ics Calendar file download ho gayi!" : "Export karne ke liye koi active revision due nahi hai.");
  },

  openModal(title, bodyHtml, footerHtml) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-body").innerHTML = bodyHtml;
    document.getElementById("modal-footer").innerHTML = footerHtml;
    document.getElementById("modal-overlay").classList.remove("hidden");
  },

  closeModal() {
    document.getElementById("modal-overlay").classList.add("hidden");
  },

  openExamModal(examId = null) {
    const exam = examId ? this.state.exams.find((e) => e.id === examId) : null;
    this.openModal(
      exam ? "Edit Exam" : "Add New Exam",
      `
        <div class="form-group">
          <label>Exam Name</label>
          <input id="m-exam-name" class="form-control" value="${exam ? this.escapeHtml(exam.name) : ""}" placeholder="e.g. SSC JE / UPSSSC VDO" />
        </div>
        <div class="form-group">
          <label>Category / Group</label>
          <input id="m-exam-cat" class="form-control" value="${exam ? this.escapeHtml(exam.category) : "Group B & C"}" />
        </div>
      `,
      `
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="App.saveExam('${examId || ""}')">Save Exam</button>
      `
    );
  },

  saveExam(examId) {
    const name = document.getElementById("m-exam-name").value.trim();
    const category = document.getElementById("m-exam-cat").value.trim();
    if (!name) return this.toast("Exam name zaroori hai.");

    if (examId) {
      const exam = this.state.exams.find((e) => e.id === examId);
      if (exam) {
        exam.name = name;
        exam.category = category;
      }
    } else {
      const newId = `exam_${Date.now()}`;
      this.state.exams.push({ id: newId, name, category, subjects: [] });
      this.selectedExamId = newId;
    }
    this.saveState();
    this.closeModal();
    this.render();
    this.toast("Exam saved!");
  },

  deleteExam(examId) {
    if (!confirm("Kya aap is poore Exam aur uske subjects ko delete karna chahte hain?")) return;
    this.state.exams = this.state.exams.filter((e) => e.id !== examId);
    this.selectedExamId = "all";
    this.saveState();
    this.render();
    this.toast("Exam deleted.");
  },

  openSubjectModal(examId, subjectId = null) {
    const exam = this.state.exams.find((e) => e.id === examId);
    const sub = subjectId && exam ? exam.subjects.find((s) => s.id === subjectId) : null;
    this.openModal(
      sub ? "Edit Subject" : `Add Subject (${exam.name})`,
      `
        <div class="form-group">
          <label>Subject Name</label>
          <input id="m-sub-name" class="form-control" value="${sub ? this.escapeHtml(sub.name) : ""}" placeholder="e.g. Modern History / Soil Science" />
        </div>
      `,
      `
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="App.saveSubject('${examId}','${subjectId || ""}')">Save Subject</button>
      `
    );
  },

  saveSubject(examId, subjectId) {
    const name = document.getElementById("m-sub-name").value.trim();
    if (!name) return this.toast("Subject name zaroori hai.");
    const exam = this.state.exams.find((e) => e.id === examId);
    if (!exam) return;

    if (subjectId) {
      const sub = exam.subjects.find((s) => s.id === subjectId);
      if (sub) sub.name = name;
    } else {
      exam.subjects.push({ id: `sub_${Date.now()}`, name, topics: [] });
    }
    this.saveState();
    this.closeModal();
    this.render();
    this.toast("Subject saved!");
  },

  deleteSubject(examId, subjectId) {
    if (!confirm("Is subject aur iske saare topics ko delete karein?")) return;
    const exam = this.state.exams.find((e) => e.id === examId);
    if (exam) {
      exam.subjects = exam.subjects.filter((s) => s.id !== subjectId);
      this.saveState();
      this.render();
      this.toast("Subject deleted.");
    }
  },

  openAddTopicModal(examId, subjectId) {
    this.openModal(
      "Add New Topic",
      `
        <div class="form-group">
          <label>Topic / Chapter Name</label>
          <input id="m-topic-title" class="form-control" placeholder="e.g. Sugarcane Red Rot & Control" />
        </div>
        <div class="form-group">
          <label>Custom Day-Wise Intervals (comma-separated days)</label>
          <input id="m-topic-intervals" class="form-control" value="${this.state.settings.defaultIntervals.join(", ")}" />
        </div>
        <div class="form-group">
          <label>Notes / Book Page / Lecture Ref (Optional)</label>
          <input id="m-topic-notes" class="form-control" placeholder="e.g. Nem Raj Sunda p. 112" />
        </div>
      `,
      `
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="App.saveNewTopic('${examId}','${subjectId}')">Add Topic</button>
      `
    );
  },

  saveNewTopic(examId, subjectId) {
    const title = document.getElementById("m-topic-title").value.trim();
    if (!title) return this.toast("Topic name likhein.");
    const intervals = this.parseIntervalsInput(document.getElementById("m-topic-intervals").value);
    const notes = document.getElementById("m-topic-notes").value.trim();

    const exam = this.state.exams.find((e) => e.id === examId);
    const sub = exam && exam.subjects.find((s) => s.id === subjectId);
    if (!sub) return;

    sub.topics.push({
      id: `top_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title,
      stage: 0,
      lastRevised: null,
      nextDue: null,
      intervals,
      accuracy: null,
      notes,
      history: []
    });
    this.saveState();
    this.closeModal();
    this.render();
    this.toast("Topic added!");
  },

  openBulkTopicModal(examId, subjectId) {
    this.openModal(
      "Bulk Add Topics (One per line)",
      `
        <div class="form-group">
          <label>Paste Topics List (Har line mein ek topic)</label>
          <textarea id="m-bulk-topics" class="form-control" rows="7" placeholder="Topic 1&#10;Topic 2&#10;Topic 3"></textarea>
        </div>
      `,
      `
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="App.saveBulkTopics('${examId}','${subjectId}')">Add All Topics</button>
      `
    );
  },

  saveBulkTopics(examId, subjectId) {
    const raw = document.getElementById("m-bulk-topics").value;
    const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return this.toast("Kam se kam ek topic likhein.");

    const exam = this.state.exams.find((e) => e.id === examId);
    const sub = exam && exam.subjects.find((s) => s.id === subjectId);
    if (!sub) return;

    lines.forEach((title, idx) => {
      sub.topics.push({
        id: `top_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
        title,
        stage: 0,
        lastRevised: null,
        nextDue: null,
        intervals: [...this.state.settings.defaultIntervals],
        accuracy: null,
        notes: "",
        history: []
      });
    });

    this.saveState();
    this.closeModal();
    this.render();
    this.toast(`${lines.length} topics add ho gaye!`);
  },

  openEditTopicModal(examId, subjectId, topicId) {
    const ref = this.findTopicRef(examId, subjectId, topicId);
    if (!ref) return;
    const { topic } = ref;
    const intervalsStr = (topic.intervals || this.state.settings.defaultIntervals).join(", ");

    this.openModal(
      "Edit Topic & Schedule",
      `
        <div class="form-group">
          <label>Topic Title</label>
          <input id="e-topic-title" class="form-control" value="${this.escapeHtml(topic.title)}" />
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Next Revision Date (Manual Override)</label>
            <input type="date" id="e-topic-due" class="form-control" value="${topic.nextDue || ""}" />
          </div>
          <div class="form-group">
            <label>Revision Stage (0 = New)</label>
            <input type="number" min="0" max="20" id="e-topic-stage" class="form-control" value="${topic.stage}" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Day-Wise Spacing Curve (Days)</label>
            <input id="e-topic-intervals" class="form-control" value="${intervalsStr}" />
          </div>
          <div class="form-group">
            <label>Mock / MCQ Accuracy %</label>
            <input type="number" min="0" max="100" id="e-topic-acc" class="form-control" value="${topic.accuracy ?? ""}" placeholder="e.g. 85" />
          </div>
        </div>
        <div class="form-group">
          <label>Notes / Book Ref / Link</label>
          <input id="e-topic-notes" class="form-control" value="${this.escapeHtml(topic.notes || "")}" />
        </div>
      `,
      `
        <button class="btn btn-outline" onclick="App.closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="App.saveEditedTopic('${examId}','${subjectId}','${topicId}')">Save Changes</button>
      `
    );
  },

  async saveEditedTopic(examId, subjectId, topicId) {
    const ref = this.findTopicRef(examId, subjectId, topicId);
    if (!ref) return;
    const { exam, subject, topic } = ref;

    const title = document.getElementById("e-topic-title").value.trim();
    if (!title) return this.toast("Title khaali nahi ho sakta.");

    const nextDue = document.getElementById("e-topic-due").value || null;
    const stage = Math.max(0, parseInt(document.getElementById("e-topic-stage").value, 10) || 0);
    const intervals = this.parseIntervalsInput(document.getElementById("e-topic-intervals").value);
    const accRaw = document.getElementById("e-topic-acc").value;
    const notes = document.getElementById("e-topic-notes").value.trim();

    topic.title = title;
    topic.nextDue = nextDue;
    topic.stage = nextDue && stage === 0 ? 1 : stage;
    if (topic.stage > 0 && !topic.lastRevised) topic.lastRevised = this.todayStr();
    topic.intervals = intervals;
    topic.accuracy = accRaw === "" ? null : Math.max(0, Math.min(100, Number(accRaw)));
    topic.notes = notes;

    this.saveState();
    this.closeModal();
    this.render();

    if (topic.nextDue) {
      await window.NotificationManager.scheduleTopicPush(
        topic,
        exam.name,
        subject.name,
        topic.nextDue,
        this.state.settings.reminderTime,
        this.state.settings
      );
    }
    this.toast("Topic updated!");
  },

  deleteTopic(examId, subjectId, topicId) {
    if (!confirm("Is topic ko delete karein?")) return;
    const exam = this.state.exams.find((e) => e.id === examId);
    const sub = exam && exam.subjects.find((s) => s.id === subjectId);
    if (sub) {
      sub.topics = sub.topics.filter((t) => t.id !== topicId);
      this.saveState();
      this.render();
      this.toast("Topic deleted.");
    }
  },

  parseIntervalsInput(str) {
    const nums = str
      .split(",")
      .map((x) => parseInt(x.trim(), 10))
      .filter((n) => !isNaN(n) && n > 0 && n <= 365);
    return nums.length ? nums : [...this.state.settings.defaultIntervals];
  },

  exportBackup() {
    try {
      const blob = new Blob([JSON.stringify(this.state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `the-prepper-backup-${this.todayStr()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.toast("JSON export ho gaya!");
    } catch (err) {
      this.toast("Export failed!");
    }
  },

  escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  },

  toast(msg) {
    const box = document.getElementById("toast-container");
    if (!box) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }
};

document.addEventListener("DOMContentLoaded", () => App.init());
