(function () {
  const SESSION_KEY = "tp_mock_cache_session_v1";
  const REVIEW_KEY = "tp_mock_cache_review_v1";
  const MAX_REVIEW_CACHE = 40;
  const OPT_KEYS = ["A", "B", "C", "D"];

  const SAMPLE_JSON = JSON.stringify(
    {
      subject: "Agronomy (Shasya Vigyan)",
      chapter: "Classification of Crops & Cropping Systems",
      questions: [
        {
          id: "q1",
          q: "Which of the following is a C4 cereal crop?",
          options: ["Wheat", "Rice", "Maize", "Barley"],
          ans: 2,
          difficulty: "easy",
          exp: "Maize (along with sorghum and sugarcane) follows the C4 photosynthetic pathway."
        },
        {
          id: "q2",
          q: "Cropping intensity of Rice-Wheat-Moong in a year is:",
          options: ["100%", "200%", "300%", "150%"],
          ans: 2,
          difficulty: "moderate",
          exp: "CI = (3 crops / 1 year) × 100 = 300%."
        }
      ]
    },
    null,
    2
  );

  let _filterMode = "all"; // all | weak | unattempted
  let _subjectFilter = "all";
  let _isSyncing = false;
  let _isSaving = false;
  let _initialBankSyncTried = false;
  let _validateTimer = null;

  // Step 3 Runner state
  let _pendingLaunch = null; // { bank, mode, questions, timerMode }
  let _runner = null;
  let _timerId = null;
  let _isSubmitting = false;
  let _visibilityBound = false;

  // Step 4 Summary / Review state
  let _summaryCtx = null; // { bank, snapshot, savedRemote, isCloudFallback }
  let _reviewFilter = "all"; // all | wrong | skipped | touch2 | correct

  function esc(str) {
    return String(str === undefined || str === null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function hasService() {
    return !!(window.MockService && typeof window.MockService.getBankIndex === "function");
  }

  function getCurrentUid() {
    return window.firebase && firebase.auth && firebase.auth().currentUser
      ? firebase.auth().currentUser.uid
      : "";
  }

  function toast(msg) {
    if (window.App && typeof window.App.toast === "function") {
      window.App.toast(msg);
    }
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const mm = String(mins).padStart(2, "0");
    const ss = String(rem).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function formatAvgTime(elapsedSec, totalQuestions) {
    if (!totalQuestions || elapsedSec === undefined || elapsedSec === null) return "-";
    const avg = Math.round(Math.max(0, Number(elapsedSec) || 0) / totalQuestions);
    return avg >= 60 ? formatDuration(avg) : `${avg}s`;
  }

  function isValidOpt(val) {
    return Number.isInteger(val) && val >= 0 && val <= 3;
  }

  function normalizeDifficulty(diff) {
    const d = String(diff || "").trim().toLowerCase();
    if (d === "easy") return "easy";
    if (d === "hard") return "hard";
    return "moderate";
  }

  function getDifficultyLabel(diff) {
    const d = normalizeDifficulty(diff);
    if (d === "easy") return "Easy";
    if (d === "hard") return "Hard";
    return "Moderate";
  }

  function getDifficultyBadgeClass(diff) {
    const d = normalizeDifficulty(diff);
    if (d === "easy") return "badge-success";
    if (d === "hard") return "badge-danger";
    return "badge-warning";
  }

  function getModeLabel(mode) {
    if (mode === "touch2_only") return "Touch 2 Retry";
    if (mode === "wrong_only") return "Wrong Only";
    if (mode === "skipped_only") return "Skipped Only";
    return "Full Mock";
  }

  function getAccColor(pct) {
    if (pct >= 80) return "var(--success)";
    if (pct >= 50) return "var(--warning)";
    return "var(--danger)";
  }

  // ---- Draft Session Storage (under tp_mock_cache_, ignored by firebase-sync.js) ----

  function readDraftRaw() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function readDraftForBank(bankKey, contentHash = null) {
    const draft = readDraftRaw();
    const uid = getCurrentUid();
    if (!draft || !uid) return null;
    if (draft.ownerUid !== uid || draft.bankKey !== bankKey) return null;
    if (contentHash && draft.contentHash !== contentHash) return null;
    if (!Array.isArray(draft.questionIds) || draft.questionIds.length === 0) return null;
    return draft;
  }

  function getDraftAnsweredCount(draft) {
    if (!draft || !draft.responses) return 0;
    return draft.questionIds.filter((id) => isValidOpt(draft.responses[id])).length;
  }

  function getElapsedSec() {
    if (!_runner) return 0;
    const runningPart = _runner.segmentStartMs
      ? Math.max(0, Math.floor((Date.now() - _runner.segmentStartMs) / 1000))
      : 0;
    return Math.max(0, (_runner.elapsedBaseSec || 0) + runningPart);
  }

  function pauseClockSegment() {
    if (!_runner || !_runner.segmentStartMs) return;
    _runner.elapsedBaseSec = getElapsedSec();
    _runner.segmentStartMs = null;
  }

  function resumeClockSegment() {
    if (!_runner || _runner.segmentStartMs) return;
    _runner.segmentStartMs = Date.now();
  }

  function saveDraft() {
    if (!_runner) return;
    const uid = getCurrentUid();
    if (!uid) return;
    const payload = {
      ownerUid: uid,
      bankKey: _runner.bank.bankKey,
      contentHash: _runner.bank.contentHash || "",
      mode: _runner.mode,
      questionIds: _runner.questions.map((q) => q.id),
      responses: _runner.responses,
      visited: _runner.visited,
      marked: _runner.marked,
      currentIndex: _runner.currentIndex,
      timerMode: _runner.timerMode,
      limitSec: _runner.limitSec,
      elapsedBaseSec: getElapsedSec(),
      savedAt: Date.now()
    };
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch (e) {
      // Storage quota fallback — keep running in memory
    }
  }

  function clearDraft() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

  // ---- Local Last-Review Snapshot Cache (under tp_mock_cache_, ignored by firebase-sync.js) ----

  function readReviewMap() {
    try {
      const raw = localStorage.getItem(REVIEW_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function writeReviewMap(map) {
    try {
      localStorage.setItem(REVIEW_KEY, JSON.stringify(map));
    } catch (e) {
      // Quota fallback — skip caching snapshot
    }
  }

  function saveReviewSnapshot(snapshot) {
    const uid = getCurrentUid();
    if (!uid || !snapshot || !snapshot.bankKey) return;
    const map = readReviewMap();
    const key = `${uid}::${snapshot.bankKey}`;
    map[key] = { ...snapshot, ownerUid: uid, savedAt: Date.now() };

    const entries = Object.entries(map);
    if (entries.length > MAX_REVIEW_CACHE) {
      entries
        .sort((a, b) => (a[1].savedAt || 0) - (b[1].savedAt || 0))
        .slice(0, entries.length - MAX_REVIEW_CACHE)
        .forEach(([oldKey]) => {
          delete map[oldKey];
        });
    }
    writeReviewMap(map);
  }

  function readReviewSnapshot(bankKey, contentHash = null) {
    const uid = getCurrentUid();
    if (!uid || !bankKey) return null;
    const map = readReviewMap();
    const snap = map[`${uid}::${bankKey}`];
    if (!snap || snap.ownerUid !== uid) return null;
    if (contentHash && snap.contentHash && snap.contentHash !== contentHash) return null;
    if (!Array.isArray(snap.questionIds) || !snap.responses || typeof snap.responses !== "object") {
      return null;
    }
    return snap;
  }

  function deleteReviewSnapshot(bankKey) {
    const uid = getCurrentUid();
    if (!uid || !bankKey) return;
    const map = readReviewMap();
    const key = `${uid}::${bankKey}`;
    if (Object.prototype.hasOwnProperty.call(map, key)) {
      delete map[key];
      writeReviewMap(map);
    }
  }

  // ---- Dashboard Helpers (Step 2) ----

  function getTopicLookupMap() {
    const map = {};
    if (!window.App || typeof window.App.getAllTopicsFlat !== "function") return map;
    window.App.getAllTopicsFlat().forEach((t) => {
      map[t.id] = {
        id: t.id,
        title: t.title,
        subjectName: t.subjectName,
        examName: t.examName
      };
    });
    return map;
  }

  function getAllRows() {
    if (!hasService()) return [];
    const index = window.MockService.getBankIndex();
    const topicMap = getTopicLookupMap();
    return Object.values(index)
      .map((meta) => {
        const status = window.MockService.getChapterStatus(meta.bankKey);
        return {
          ...meta,
          status,
          linkedTopic: meta.linkedTopicId ? topicMap[meta.linkedTopicId] || null : null
        };
      })
      .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  }

  function updateWeakBadge() {
    const badge = document.getElementById("weak-badge");
    if (!badge) return;
    const rows = getAllRows();
    const weakCount = rows.filter((r) => r.status.isWeak).length;
    badge.textContent = String(weakCount);
    badge.style.display = weakCount > 0 ? "inline-grid" : "none";
  }

  function rerenderIfActive() {
    updateWeakBadge();
    if (window.App && window.App.currentTab === "mocks") {
      window.App.render();
    }
  }

  async function onCloudReady() {
    updateWeakBadge();
    if (!_initialBankSyncTried && hasService() && getAllRows().length === 0 && navigator.onLine) {
      _initialBankSyncTried = true;
      try {
        await window.MockService.syncUserBanksFromCloud();
      } catch (e) {
        console.warn("Initial mock bank sync skipped:", e);
      }
    }
    rerenderIfActive();
  }

  async function onTabEnter() {
    updateWeakBadge();
    if (!_initialBankSyncTried && hasService() && getAllRows().length === 0 && navigator.onLine) {
      await syncAll(true);
    }
  }

  async function syncAll(silent = false) {
    if (!hasService() || _isSyncing) return;
    if (!navigator.onLine) {
      if (!silent) toast("Offline mode — local cached mocks dikh rahe hain.");
      return;
    }
    _initialBankSyncTried = true;
    _isSyncing = true;
    rerenderIfActive();

    try {
      await Promise.all([
        window.MockService.syncUserBanksFromCloud(),
        window.MockService.syncUserAttemptsFromCloud()
      ]);
      if (!silent) toast("Cloud mocks & results synced!");
    } catch (err) {
      console.warn("Mock sync error:", err);
      if (!silent) toast("Sync failed — network ya login check karein.");
    } finally {
      _isSyncing = false;
      rerenderIfActive();
    }
  }

  function setFilter(mode) {
    _filterMode = mode;
    rerenderIfActive();
  }

  function setSubjectFilter(val) {
    _subjectFilter = val || "all";
    rerenderIfActive();
  }

  function formatAttemptSummary(attempt) {
    if (!attempt || attempt.lastScore === undefined) return "";
    const total = attempt.totalQuestions || 0;
    const scoreText = total ? `${attempt.lastScore}/${total}` : `${attempt.lastScore}`;
    const accText = attempt.accuracy !== undefined ? `${attempt.accuracy}%` : "-";
    const touch2 = Array.isArray(attempt.touch2Ids)
      ? attempt.touch2Ids.length
      : (attempt.wrongIds ? attempt.wrongIds.length : 0) +
        (attempt.skippedIds ? attempt.skippedIds.length : 0);

    return `
      <div class="mock-stat-strip">
        <div class="mock-stat-box">
          <div class="mock-stat-val" style="color: var(--primary);">${esc(scoreText)}</div>
          <div class="mock-stat-lbl">Last Score</div>
        </div>
        <div class="mock-stat-box">
          <div class="mock-stat-val" style="color: var(--success);">${esc(accText)}</div>
          <div class="mock-stat-lbl">Accuracy</div>
        </div>
        <div class="mock-stat-box">
          <div class="mock-stat-val" style="color: ${touch2 > 0 ? "var(--warning)" : "var(--success)"};">${touch2}</div>
          <div class="mock-stat-lbl">Touch 2 Left</div>
        </div>
      </div>
    `;
  }

  function renderBankCard(row) {
    const st = row.status;
    const attempt = st.attempt;
    const hasAttempt = !!(attempt && attempt.lastScore !== undefined);
    const draft = readDraftForBank(row.bankKey, row.contentHash);
    const draftDone = draft ? getDraftAnsweredCount(draft) : 0;

    let statusBadge = `<span class="badge badge-neutral">Not Attempted</span>`;
    if (hasAttempt) {
      statusBadge = st.isWeak
        ? `<span class="badge badge-warning">Needs Touch 2 (${st.touch2Count})</span>`
        : `<span class="badge badge-success">Strong</span>`;
    }

    const weakNote = st.isWeak && attempt && Array.isArray(attempt.weakReasons) && attempt.weakReasons.length
      ? `<div style="font-size: var(--fs-xs); color: var(--warning); font-weight: 500; margin-top: 6px;">${esc(attempt.weakReasons.join(" • "))}</div>`
      : "";

    return `
      <div class="mock-bank-card">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
          <div class="mock-bank-title">${esc(row.chapter)}</div>
          ${statusBadge}
        </div>
        <div class="mock-bank-meta">
          <span class="badge badge-purple">${esc(row.subject)}</span>
          <span>${row.questionCount} Qs</span>
          ${draft ? `<span class="badge badge-neutral">Paused ${draftDone}/${draft.questionIds.length}</span>` : ""}
          ${row.missingExpCount > 0 ? `<span style="color: var(--warning);">• ${row.missingExpCount} missing exp</span>` : ""}
          ${row.linkedTopic ? `<span>• Linked: ${esc(row.linkedTopic.title)}</span>` : ""}
        </div>
        ${weakNote}
        ${attempt ? formatAttemptSummary(attempt) : ""}
        <div class="topic-actions" style="margin-top: 10px;">
          ${draft ? `
            <button class="btn btn-sm btn-success" data-bank-key="${esc(row.bankKey)}" onclick="MockUI.resumeDraft(this.dataset.bankKey)">
              ▶ Resume (${draftDone}/${draft.questionIds.length})
            </button>
          ` : ""}
          <button class="btn btn-sm btn-primary" data-bank-key="${esc(row.bankKey)}" onclick="MockUI.launchMock(this.dataset.bankKey, 'full')">
            ${draft ? "↻ Start Fresh" : "▶ Take Mock"}
          </button>
          ${hasAttempt ? `
            <button class="btn btn-sm btn-outline" data-bank-key="${esc(row.bankKey)}" onclick="MockUI.openLastReview(this.dataset.bankKey)">
              📊 Review
            </button>
          ` : ""}
          ${st.touch2Count > 0 ? `
            <button class="btn btn-sm btn-warning" data-bank-key="${esc(row.bankKey)}" onclick="MockUI.launchMock(this.dataset.bankKey, 'touch2_only')">
              ↻ Weak (${st.touch2Count})
            </button>
          ` : ""}
          <button class="btn btn-sm btn-outline" data-bank-key="${esc(row.bankKey)}" onclick="MockUI.openDeleteModal(this.dataset.bankKey)">
            🗑️
          </button>
        </div>
      </div>
    `;
  }

  function renderView() {
    if (!hasService()) {
      return `
        <div class="card">
          <div class="card-title">Chapter Mocks</div>
          <p style="color: var(--text-muted); margin-top: 6px;">Mock service load ho raha hai. Ek second wait karein...</p>
        </div>
      `;
    }

    const allRows = getAllRows();
    const subjects = Array.from(new Set(allRows.map((r) => r.subject))).sort();
    const attemptedCount = allRows.filter((r) => r.status.attempt && r.status.attempt.lastScore !== undefined).length;
    const weakCount = allRows.filter((r) => r.status.isWeak).length;
    const unattemptedCount = allRows.length - attemptedCount;
    const q = window.App ? (window.App.searchQuery || "").trim().toLowerCase() : "";

    const filtered = allRows.filter((r) => {
      if (_filterMode === "weak" && !r.status.isWeak) return false;
      if (_filterMode === "unattempted" && r.status.attempt && r.status.attempt.lastScore !== undefined) return false;
      if (_subjectFilter !== "all" && r.subject !== _subjectFilter) return false;
      if (q) {
        const hay = `${r.subject} ${r.chapter} ${r.bankKey} ${r.linkedTopic ? r.linkedTopic.title : ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return `
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">📝 Chapter-Wise Mocks</div>
            <div style="font-size: var(--fs-xs); color: var(--text-muted); margin-top: 2px;">
              Tracker se alag cloud storage • Zero regression
            </div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-sm btn-outline" onclick="MockUI.syncAll(false)" ${_isSyncing ? "disabled" : ""}>
              ${_isSyncing ? "Syncing..." : "↻ Sync"}
            </button>
            <button class="btn btn-sm btn-primary" onclick="MockUI.openImportModal()">+ Import JSON</button>
          </div>
        </div>

        <div class="mock-stat-strip" style="margin-bottom: 10px;">
          <div class="mock-stat-box">
            <div class="mock-stat-val" style="color: var(--primary);">${allRows.length}</div>
            <div class="mock-stat-lbl">Banks</div>
          </div>
          <div class="mock-stat-box">
            <div class="mock-stat-val" style="color: var(--success);">${attemptedCount}</div>
            <div class="mock-stat-lbl">Attempted</div>
          </div>
          <div class="mock-stat-box">
            <div class="mock-stat-val" style="color: ${weakCount > 0 ? "var(--warning)" : "var(--success)"};">${weakCount}</div>
            <div class="mock-stat-lbl">Touch 2</div>
          </div>
        </div>

        <div class="exam-pills" style="margin-bottom: ${subjects.length > 1 ? "8px" : "0"};">
          <button class="exam-pill ${_filterMode === "all" ? "active" : ""}" onclick="MockUI.setFilter('all')">
            All (${allRows.length})
          </button>
          <button class="exam-pill ${_filterMode === "weak" ? "active" : ""}" onclick="MockUI.setFilter('weak')">
            Needs Touch 2 (${weakCount})
          </button>
          <button class="exam-pill ${_filterMode === "unattempted" ? "active" : ""}" onclick="MockUI.setFilter('unattempted')">
            Unattempted (${unattemptedCount})
          </button>
        </div>

        ${subjects.length > 1 ? `
          <select class="form-control" style="padding: 8px 10px;" onchange="MockUI.setSubjectFilter(this.value)">
            <option value="all" ${_subjectFilter === "all" ? "selected" : ""}>All Subjects</option>
            ${subjects.map((s) => `<option value="${esc(s)}" ${_subjectFilter === s ? "selected" : ""}>${esc(s)}</option>`).join("")}
          </select>
        ` : ""}
      </div>

      ${filtered.length > 0
        ? filtered.map(renderBankCard).join("")
        : allRows.length === 0
          ? `
            <div class="card" style="text-align: center; padding: 26px 16px;">
              <div style="font-size: 1.8rem; margin-bottom: 6px;">📦</div>
              <div class="card-title">Abhi koi chapter mock import nahi hua</div>
              <p style="font-size: var(--fs-sm); color: var(--text-muted); margin: 6px 0 14px;">
                Lecture-notes JSON paste karein ya .json file upload karke pehla bank save karein.
              </p>
              <button class="btn btn-primary" onclick="MockUI.openImportModal()">+ Import First JSON</button>
            </div>
          `
          : `
            <div class="card">
              <p style="color: var(--text-muted); font-size: var(--fs-sm);">
                Is filter ya search se koi mock bank match nahi hua.
              </p>
            </div>
          `
      }
    `;
  }

  // ---- JSON Import Modal (Step 2) ----

  function buildTopicSelectOptions() {
    if (!window.App || !window.App.state || !Array.isArray(window.App.state.exams)) {
      return `<option value="">-- No syllabus link (Standalone) --</option>`;
    }
    const groups = [`<option value="">-- No syllabus link (Standalone) --</option>`];
    window.App.state.exams.forEach((exam) => {
      (exam.subjects || []).forEach((sub) => {
        if (!Array.isArray(sub.topics) || !sub.topics.length) return;
        const label = `${exam.name} • ${sub.name}`;
        const opts = sub.topics
          .map((t) => `<option value="${esc(t.id)}" data-subject="${esc(sub.name)}" data-chapter="${esc(t.title)}">${esc(t.title)}</option>`)
          .join("");
        groups.push(`<optgroup label="${esc(label)}">${opts}</optgroup>`);
      });
    });
    return groups.join("");
  }

  function openImportModal() {
    if (!hasService()) {
      toast("Mock service abhi ready nahi hai.");
      return;
    }

    const bodyHtml = `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
        <label class="btn btn-sm btn-outline" style="cursor:pointer;">
          📂 Upload .json File
          <input type="file" accept=".json,application/json" style="display:none;" onchange="MockUI.handleFileUpload(event)" />
        </label>
        <button class="btn btn-sm btn-outline" type="button" onclick="MockUI.copySampleSchema()">
          📋 Copy Sample Schema
        </button>
      </div>

      <div class="form-group">
        <label>Paste Chapter Question Bank JSON</label>
        <textarea
          id="mock-json-textarea"
          class="form-control mock-json-input"
          placeholder='{"subject": "Agronomy", "chapter": "Tillage", "questions": [...]}'
          oninput="MockUI.scheduleLiveValidate()"
        ></textarea>
      </div>

      <div class="form-group">
        <label>Link to Syllabus Topic (Optional — read-only)</label>
        <select id="mock-link-topic" class="form-control" onchange="MockUI.handleTopicLinkChange()">
          ${buildTopicSelectOptions()}
        </select>
        <div style="font-size: var(--fs-xs); color: var(--text-muted); margin-top: 4px;">
          Syllabus file edit nahi hogi — sirf future card badge mapping ke liye ID store hogi.
        </div>
      </div>

      <details style="margin-bottom: 12px; font-size: var(--fs-sm);">
        <summary style="cursor: pointer; font-weight: 600; color: var(--text-secondary);">
          Optional: Subject / Chapter override
        </summary>
        <div style="margin-top: 10px;">
          <div class="form-group">
            <label>Override Subject (sirf zaroorat par)</label>
            <input id="mock-override-subject" class="form-control" placeholder="JSON se auto-read hoga" oninput="MockUI.scheduleLiveValidate()" />
          </div>
          <div class="form-group" style="margin-bottom: 0;">
            <label>Override Chapter (sirf zaroorat par)</label>
            <input id="mock-override-chapter" class="form-control" placeholder="JSON se auto-read hoga" oninput="MockUI.scheduleLiveValidate()" />
          </div>
        </div>
      </details>

      <details style="margin-bottom: 6px; font-size: var(--fs-xs);">
        <summary style="cursor: pointer; font-weight: 600; color: var(--text-muted);">
          View expected JSON schema
        </summary>
        <pre style="margin-top: 8px; padding: 10px; border-radius: 10px; background: var(--bg); border: 1px solid var(--border); overflow-x: auto; font-size: 11px; line-height: 1.4;">${esc(SAMPLE_JSON)}</pre>
      </details>

      <div id="mock-import-feedback"></div>
    `;

    const footerHtml = `
      <button class="btn btn-outline" type="button" onclick="App.closeModal()">Cancel</button>
      <button class="btn btn-outline" type="button" onclick="MockUI.validateCurrentInput()">Validate</button>
      <button class="btn btn-primary" id="mock-save-btn" type="button" onclick="MockUI.saveImportedBank()">Save Bank</button>
    `;

    window.App.openModal("Import Chapter Mock JSON", bodyHtml, footerHtml);
  }

  function handleTopicLinkChange() {
    const sel = document.getElementById("mock-link-topic");
    const subIn = document.getElementById("mock-override-subject");
    const chapIn = document.getElementById("mock-override-chapter");
    const rawText = (document.getElementById("mock-json-textarea") || {}).value || "";

    if (sel && sel.value) {
      const opt = sel.options[sel.selectedIndex];
      if (!rawText.trim()) {
        if (subIn && !subIn.value.trim()) subIn.value = opt.dataset.subject || "";
        if (chapIn && !chapIn.value.trim()) chapIn.value = opt.dataset.chapter || "";
      }
    }
    if (rawText.trim()) validateCurrentInput();
  }

  function handleFileUpload(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const box = document.getElementById("mock-json-textarea");
      if (box) {
        box.value = String(e.target.result || "");
        validateCurrentInput();
      }
    };
    reader.onerror = () => toast("File read nahi ho paayi.");
    reader.readAsText(file);
    event.target.value = "";
  }

  function copySampleSchema() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(SAMPLE_JSON).then(
        () => toast("Sample JSON schema copied!"),
        () => fallbackCopy(SAMPLE_JSON)
      );
    } else {
      fallbackCopy(SAMPLE_JSON);
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast("Sample JSON schema copied!");
    } catch (e) {
      toast("Copy nahi ho paaya — schema expand karke select karein.");
    }
    ta.remove();
  }

  function scheduleLiveValidate() {
    clearTimeout(_validateTimer);
    _validateTimer = setTimeout(() => {
      const box = document.getElementById("mock-json-textarea");
      if (box && box.value.trim()) {
        validateCurrentInput();
      } else {
        const fb = document.getElementById("mock-import-feedback");
        if (fb) fb.innerHTML = "";
      }
    }, 350);
  }

  function validateCurrentInput() {
    const fb = document.getElementById("mock-import-feedback");
    const box = document.getElementById("mock-json-textarea");
    const subIn = document.getElementById("mock-override-subject");
    const chapIn = document.getElementById("mock-override-chapter");
    const linkSel = document.getElementById("mock-link-topic");

    if (!box || !fb) return { ok: false };

    const rawText = box.value.trim();
    if (!rawText) {
      fb.innerHTML = `<div class="mock-callout mock-callout-error"><strong>JSON khaali hai.</strong> Pehle question bank JSON paste karein ya .json file upload karein.</div>`;
      return { ok: false };
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      fb.innerHTML = `<div class="mock-callout mock-callout-error"><strong>JSON Syntax Error:</strong> ${esc(err.message)}</div>`;
      return { ok: false };
    }

    const effectivePayload = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { ...parsed }
      : parsed;

    const ovSubject = subIn ? subIn.value.trim() : "";
    const ovChapter = chapIn ? chapIn.value.trim() : "";
    const linkedTopicId = linkSel ? linkSel.value : "";

    let fallbackSub = "";
    let fallbackChap = "";
    if (linkSel && linkSel.value) {
      const opt = linkSel.options[linkSel.selectedIndex];
      fallbackSub = opt.dataset.subject || "";
      fallbackChap = opt.dataset.chapter || "";
    }

    if (effectivePayload && typeof effectivePayload === "object" && !Array.isArray(effectivePayload)) {
      if (ovSubject) effectivePayload.subject = ovSubject;
      else if (!effectivePayload.subject && fallbackSub) effectivePayload.subject = fallbackSub;

      if (ovChapter) effectivePayload.chapter = ovChapter;
      else if (!effectivePayload.chapter && fallbackChap) effectivePayload.chapter = fallbackChap;
    }

    const meta = {
      linkedTopicId,
      subject: ovSubject || fallbackSub,
      chapter: ovChapter || fallbackChap
    };

    const res = window.MockService.validateBankPayload(effectivePayload, meta);

    if (!res.valid) {
      const maxShow = 10;
      const errList = res.errors.slice(0, maxShow).map((e) => `<li>${esc(e)}</li>`).join("");
      const more = res.errors.length > maxShow ? `<li>...aur ${res.errors.length - maxShow} errors</li>` : "";
      fb.innerHTML = `
        <div class="mock-callout mock-callout-error">
          <strong>${res.errors.length} validation error(s) — fix karke save karein:</strong>
          <ul>${errList}${more}</ul>
        </div>
      `;
      return { ok: false };
    }

    const counts = { easy: 0, moderate: 0, hard: 0 };
    res.normalized.questions.forEach((item) => {
      counts[normalizeDifficulty(item.difficulty)] = (counts[normalizeDifficulty(item.difficulty)] || 0) + 1;
    });
    const kb = Math.max(1, Math.round((res.bytes || 0) / 1024));
    const existing = window.MockService.getBankIndex()[res.normalized.bankKey];

    let html = `
      <div class="mock-callout mock-callout-success">
        <strong>Valid JSON — Ready to save (${res.normalized.questionCount} Qs • ${kb} KB / 900 KB)</strong>
        <div style="margin-top: 4px; font-size: var(--fs-xs);">
          Easy: <strong>${counts.easy}</strong> • Moderate: <strong>${counts.moderate}</strong> • Hard: <strong>${counts.hard}</strong>
        </div>
        <div style="margin-top: 3px; font-size: var(--fs-xs); font-family: var(--font-mono); word-break: break-all;">
          Key: ${esc(res.normalized.bankKey)}
        </div>
      </div>
    `;

    if (res.missingExpCount > 0) {
      const maxWarn = 6;
      const warnList = res.warnings.slice(0, maxWarn).map((w) => `<li>${esc(w)}</li>`).join("");
      const moreW = res.warnings.length > maxWarn ? `<li>...aur ${res.warnings.length - maxWarn} questions</li>` : "";
      html += `
        <div class="mock-callout mock-callout-warning">
          <strong>Warning: ${res.missingExpCount} question(s) mein 'exp' khaali hai</strong>
          <div style="font-size: var(--fs-xs); margin-top: 2px;">Import allowed hai — review mein placeholder dikhega.</div>
          <ul>${warnList}${moreW}</ul>
        </div>
      `;
    }

    if (existing) {
      html += `
        <div class="mock-callout mock-callout-info">
          <strong>Overwrite notice:</strong> Ye bank pehle se saved hai (${existing.questionCount} Qs). Identical content hua toh Firestore write skip hoga; naya content update ho jaayega.
        </div>
      `;
    }

    fb.innerHTML = html;
    return { ok: true, payload: effectivePayload, meta, res };
  }

  async function saveImportedBank() {
    if (_isSaving) return;
    const check = validateCurrentInput();
    if (!check.ok) return;

    const btn = document.getElementById("mock-save-btn");
    const fb = document.getElementById("mock-import-feedback");
    _isSaving = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving...";
    }

    try {
      const saved = await window.MockService.saveMockBank(check.payload, check.meta);
      if (!saved.ok) {
        if (fb) {
          fb.innerHTML = `<div class="mock-callout mock-callout-error"><strong>Save failed:</strong><ul>${saved.errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>`;
        }
        return;
      }

      window.App.closeModal();
      rerenderIfActive();

      if (saved.skippedWrite) {
        toast(`No changes — bank already synced (${saved.questionCount} Qs).`);
      } else {
        const warnNote = saved.missingExpCount > 0 ? ` • ${saved.missingExpCount} missing exp` : "";
        toast(`Saved! ${saved.questionCount} Qs synced to Firestore${warnNote}.`);
      }
    } catch (err) {
      console.error("saveMockBank error:", err);
      if (fb) {
        fb.innerHTML += `<div class="mock-callout mock-callout-error"><strong>Cloud save error:</strong> ${esc(err.message || err)}</div>`;
      }
    } finally {
      _isSaving = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Save Bank";
      }
    }
  }

  function openDeleteModal(bankKey) {
    const row = getAllRows().find((r) => r.bankKey === bankKey);
    if (!row) return;

    const bodyHtml = `
      <p style="font-size: var(--fs-base); color: var(--text);">
        <strong>${esc(row.chapter)}</strong> (${row.questionCount} Qs) delete karna hai?
      </p>
      <p style="font-size: var(--fs-xs); color: var(--text-muted); margin-top: 6px;">
        Sirf bank delete karne par aapka last attempt record safe rahega.
      </p>
    `;

    const footerHtml = `
      <button class="btn btn-outline" type="button" onclick="App.closeModal()">Cancel</button>
      <button class="btn btn-outline" type="button" data-bank-key="${esc(bankKey)}" onclick="MockUI.confirmDelete(this.dataset.bankKey, false)">Bank Only</button>
      <button class="btn btn-danger" type="button" data-bank-key="${esc(bankKey)}" onclick="MockUI.confirmDelete(this.dataset.bankKey, true)">Bank + Result</button>
    `;

    window.App.openModal("Delete Mock Bank", bodyHtml, footerHtml);
  }

  async function confirmDelete(bankKey, deleteAttempt) {
    try {
      await window.MockService.deleteMockBank(bankKey, { deleteAttempt: !!deleteAttempt });
      const activeDraft = readDraftForBank(bankKey);
      if (activeDraft) clearDraft();
      if (deleteAttempt) deleteReviewSnapshot(bankKey);
      window.App.closeModal();
      rerenderIfActive();
      toast(deleteAttempt ? "Bank aur result dono delete ho gaye." : "Bank delete ho gaya.");
    } catch (err) {
      console.error("deleteMockBank error:", err);
      toast(`Delete failed: ${err.message || err}`);
    }
  }

  // ---- Step 3: Testbook-Style Mock Runner ----

  async function launchMock(bankKey, mode = "full") {
    if (!hasService()) return toast("Mock service abhi ready nahi hai.");
    if (_runner) return;

    let bank;
    try {
      bank = await window.MockService.getMockBank(bankKey);
    } catch (err) {
      toast("Bank load nahi ho paaya — internet check karein.");
      return;
    }

    if (!bank || !Array.isArray(bank.questions) || bank.questions.length === 0) {
      toast("Is chapter bank mein koi questions nahi mile.");
      return;
    }

    let questions = bank.questions.slice();
    if (mode !== "full") {
      const attempt = window.MockService.getLocalAttemptsMap()[bankKey] || {};
      let subsetIds = [];
      if (mode === "wrong_only") {
        subsetIds = Array.isArray(attempt.wrongIds) ? attempt.wrongIds : [];
      } else if (mode === "skipped_only") {
        subsetIds = Array.isArray(attempt.skippedIds) ? attempt.skippedIds : [];
      } else {
        subsetIds = Array.isArray(attempt.touch2Ids)
          ? attempt.touch2Ids
          : [...new Set([...(attempt.wrongIds || []), ...(attempt.skippedIds || [])])];
      }
      const allowed = new Set(subsetIds);
      questions = bank.questions.filter((q) => allowed.has(q.id));
      if (questions.length === 0) {
        toast("Is mode ke liye koi pending question nahi bacha.");
        return;
      }
    }

    _pendingLaunch = {
      bank,
      mode,
      questions,
      timerMode: "stopwatch"
    };
    openStartSheet();
  }

  function openStartSheet() {
    if (!_pendingLaunch) return;
    const { bank, mode, questions, timerMode } = _pendingLaunch;
    const n = questions.length;
    const existingDraft = readDraftForBank(bank.bankKey, bank.contentHash);

    const bodyHtml = `
      <div style="margin-bottom: 12px;">
        <div style="font-size: var(--fs-md); font-weight: 700; color: var(--text);">${esc(bank.chapter)}</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:6px; font-size: var(--fs-xs); color: var(--text-muted);">
          <span class="badge badge-purple">${esc(bank.subject)}</span>
          <span class="badge badge-neutral">${esc(getModeLabel(mode))}</span>
          <span class="badge badge-neutral">${n} Questions</span>
        </div>
      </div>

      <div class="form-group">
        <label>Timer Mode</label>
        <div class="mock-timer-choices">
          <button type="button" class="exam-pill ${timerMode === "stopwatch" ? "active" : ""}" onclick="MockUI.setLaunchTimerMode('stopwatch')">
            Stopwatch
          </button>
          <button type="button" class="exam-pill ${timerMode === "45" ? "active" : ""}" onclick="MockUI.setLaunchTimerMode('45')">
            45s / Q (${formatDuration(n * 45)})
          </button>
          <button type="button" class="exam-pill ${timerMode === "60" ? "active" : ""}" onclick="MockUI.setLaunchTimerMode('60')">
            60s / Q (${formatDuration(n * 60)})
          </button>
        </div>
      </div>

      <div class="mock-callout mock-callout-info">
        <strong>Testbook-style Rules:</strong>
        <ul>
          <li>Difficulty tags, answers aur explanations <strong>submit hone tak hidden</strong> rahenge.</li>
          <li><strong>Answered &amp; Marked for Review</strong> submit par grade hota hai.</li>
          <li>Koi bhi galat ya skipped question automatic <strong>Needs Touch 2</strong> banega.</li>
        </ul>
      </div>

      ${existingDraft ? `
        <div class="mock-callout mock-callout-warning">
          Purana paused session (${getDraftAnsweredCount(existingDraft)}/${existingDraft.questionIds.length} answered) replace ho jaayega agar aap naya mock start karte hain.
        </div>
      ` : ""}
    `;

    const footerHtml = `
      <button class="btn btn-outline" type="button" onclick="App.closeModal()">Cancel</button>
      <button class="btn btn-primary" type="button" onclick="MockUI.confirmStartRunner()">▶ Start Mock</button>
    `;

    window.App.openModal("Start Chapter Mock", bodyHtml, footerHtml);
  }

  function setLaunchTimerMode(timerMode) {
    if (!_pendingLaunch) return;
    _pendingLaunch.timerMode = timerMode;
    openStartSheet();
  }

  function confirmStartRunner() {
    if (!_pendingLaunch) return;
    const { bank, mode, questions, timerMode } = _pendingLaunch;
    _pendingLaunch = null;

    const limitSec = timerMode === "45"
      ? questions.length * 45
      : timerMode === "60"
        ? questions.length * 60
        : 0;

    clearDraft();
    window.App.closeModal();
    unmountSummary();

    const firstId = questions[0].id;
    _runner = {
      bank,
      mode,
      questions,
      responses: {},
      visited: { [firstId]: true },
      marked: {},
      currentIndex: 0,
      timerMode,
      limitSec,
      elapsedBaseSec: 0,
      segmentStartMs: Date.now()
    };

    mountRunner();
    saveDraft();
    startTimer();
  }

  async function resumeDraft(bankKey) {
    if (!hasService() || _runner) return;
    const draft = readDraftForBank(bankKey);
    if (!draft) {
      toast("Saved session nahi mila.");
      rerenderIfActive();
      return;
    }

    let bank;
    try {
      bank = await window.MockService.getMockBank(bankKey);
    } catch (e) {
      toast("Bank load nahi ho paaya.");
      return;
    }

    if (!bank || (draft.contentHash && bank.contentHash !== draft.contentHash)) {
      clearDraft();
      toast("Bank update ho gaya tha — fresh mock start karein.");
      rerenderIfActive();
      return;
    }

    const qMap = {};
    bank.questions.forEach((q) => { qMap[q.id] = q; });
    const questions = draft.questionIds.map((id) => qMap[id]).filter(Boolean);
    if (questions.length === 0) {
      clearDraft();
      toast("Saved session invalid tha — fresh mock start karein.");
      rerenderIfActive();
      return;
    }

    const safeIndex = Math.max(0, Math.min(questions.length - 1, draft.currentIndex || 0));
    const visited = draft.visited && typeof draft.visited === "object" ? { ...draft.visited } : {};
    visited[questions[safeIndex].id] = true;

    unmountSummary();

    _runner = {
      bank,
      mode: draft.mode || "full",
      questions,
      responses: draft.responses && typeof draft.responses === "object" ? { ...draft.responses } : {},
      visited,
      marked: draft.marked && typeof draft.marked === "object" ? { ...draft.marked } : {},
      currentIndex: safeIndex,
      timerMode: draft.timerMode || "stopwatch",
      limitSec: Number(draft.limitSec) || 0,
      elapsedBaseSec: Number(draft.elapsedBaseSec) || 0,
      segmentStartMs: Date.now()
    };

    mountRunner();
    startTimer();
  }

  function isAnswered(qId) {
    if (!_runner) return false;
    return isValidOpt(_runner.responses[qId]);
  }

  function computePaletteCounts() {
    const stats = {
      total: 0,
      answeredOnly: 0,
      answeredMarked: 0,
      markedOnly: 0,
      notAnswered: 0,
      notVisited: 0,
      answeredTotal: 0,
      unansweredTotal: 0
    };
    if (!_runner) return stats;

    stats.total = _runner.questions.length;
    _runner.questions.forEach((q) => {
      const hasAns = isAnswered(q.id);
      const isMark = !!_runner.marked[q.id];
      const isVis = !!_runner.visited[q.id];

      if (hasAns && isMark) stats.answeredMarked++;
      else if (hasAns) stats.answeredOnly++;
      else if (isMark) stats.markedOnly++;
      else if (isVis) stats.notAnswered++;
      else stats.notVisited++;
    });

    stats.answeredTotal = stats.answeredOnly + stats.answeredMarked;
    stats.unansweredTotal = stats.total - stats.answeredTotal;
    return stats;
  }

  function getPaletteStateClass(q) {
    const hasAns = isAnswered(q.id);
    const isMark = !!_runner.marked[q.id];
    const isVis = !!_runner.visited[q.id];
    if (hasAns && isMark) return "answered-review";
    if (hasAns) return "answered";
    if (isMark) return "review";
    if (isVis) return "not-answered";
    return "";
  }

  function mountRunner() {
    let el = document.getElementById("tp-mock-runner");
    if (!el) {
      el = document.createElement("div");
      el.id = "tp-mock-runner";
      el.className = "mock-runner-overlay";
      document.body.appendChild(el);
    }
    document.body.style.overflow = "hidden";
    bindVisibilityListener();
    renderRunner(true);
  }

  function unmountRunner() {
    stopTimer();
    const el = document.getElementById("tp-mock-runner");
    if (el) el.remove();
    if (!_summaryCtx) document.body.style.overflow = "";
    _runner = null;
  }

  function bindVisibilityListener() {
    if (_visibilityBound) return;
    _visibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      if (!_runner) return;
      if (document.hidden) {
        if (_runner.timerMode === "stopwatch") {
          pauseClockSegment();
        }
        saveDraft();
      } else {
        if (_runner.timerMode === "stopwatch") {
          resumeClockSegment();
        }
        updateTimerBadge();
      }
    });
  }

  function getTimerDisplay() {
    if (!_runner) return { text: "00:00", cls: "" };
    const elapsed = getElapsedSec();
    if (_runner.limitSec > 0) {
      const rem = Math.max(0, _runner.limitSec - elapsed);
      let cls = "";
      if (rem <= 15) cls = "danger";
      else if (rem <= 60) cls = "warn";
      return { text: formatDuration(rem), cls, expired: rem === 0 };
    }
    return { text: formatDuration(elapsed), cls: "", expired: false };
  }

  function updateTimerBadge() {
    const pill = document.getElementById("mock-runner-timer");
    if (!pill || !_runner) return;
    const t = getTimerDisplay();
    pill.textContent = `⏱ ${t.text}`;
    pill.className = `mock-timer ${t.cls}`.trim();
    if (t.expired && !_isSubmitting) {
      stopTimer();
      toast("Time up! Mock auto-submit ho raha hai...");
      submitRunner(true);
    }
  }

  function startTimer() {
    stopTimer();
    updateTimerBadge();
    _timerId = setInterval(updateTimerBadge, 1000);
  }

  function stopTimer() {
    if (_timerId) {
      clearInterval(_timerId);
      _timerId = null;
    }
  }

  function renderRunner(resetScroll = false) {
    const root = document.getElementById("tp-mock-runner");
    if (!root || !_runner) return;

    const total = _runner.questions.length;
    const idx = _runner.currentIndex;
    const q = _runner.questions[idx];
    const picked = isAnswered(q.id) ? _runner.responses[q.id] : -1;
    const isMarked = !!_runner.marked[q.id];
    const isLast = idx === total - 1;
    const counts = computePaletteCounts();
    const progressPct = total > 0 ? Math.round((counts.answeredTotal / total) * 100) : 0;
    const timer = getTimerDisplay();

    const prevBody = root.querySelector(".mock-runner-body");
    const savedScroll = !resetScroll && prevBody ? prevBody.scrollTop : 0;

    // Strictly NO q.difficulty, q.ans, or q.exp rendered anywhere during live test
    root.innerHTML = `
      <header class="mock-runner-header">
        <div class="mock-runner-header-inner">
          <button type="button" class="icon-btn" title="Exit Mock" onclick="MockUI.openExitModal()">✕</button>
          <div class="mock-runner-title-wrap">
            <div class="mock-runner-title">${esc(_runner.bank.chapter)}</div>
            <div class="mock-runner-sub">${esc(getModeLabel(_runner.mode))} • Q ${idx + 1} / ${total}</div>
          </div>
          <span id="mock-runner-timer" class="mock-timer ${timer.cls}">⏱ ${timer.text}</span>
          <button type="button" class="icon-btn" title="Question Palette" onclick="MockUI.openPaletteModal()">⊞</button>
        </div>
        <div class="mock-runner-progress">
          <div class="mock-runner-progress-fill" style="width:${progressPct}%"></div>
        </div>
      </header>

      <main class="mock-runner-body">
        <div class="mock-question-card">
          <div class="mock-q-badge-row">
            <span class="badge badge-neutral">Question ${idx + 1} of ${total}</span>
            ${isMarked ? `<span class="badge badge-purple">Marked for Review</span>` : ""}
          </div>
          <div class="mock-question-text">${esc(q.q)}</div>
          <div>
            ${q.options.map((opt, optIdx) => `
              <button
                type="button"
                class="mock-option ${picked === optIdx ? "selected" : ""}"
                onclick="MockUI.selectOption(${optIdx})"
              >
                <span class="mock-option-key">${OPT_KEYS[optIdx] || optIdx + 1}</span>
                <span class="mock-option-text">${esc(opt)}</span>
              </button>
            `).join("")}
          </div>
        </div>

        <div class="mock-runner-summary-hint">
          <span>Answered: <strong>${counts.answeredTotal}/${total}</strong></span>
          <span>Marked: <strong>${counts.answeredMarked + counts.markedOnly}</strong></span>
          <button type="button" class="mock-link-btn" onclick="MockUI.openSubmitModal()">Submit Now</button>
        </div>
      </main>

      <footer class="mock-runner-footer">
        <div class="mock-runner-bar">
          <button type="button" class="btn btn-sm btn-outline" onclick="MockUI.prevQuestion()" ${idx === 0 ? "disabled" : ""}>
            ‹ Prev
          </button>
          <button type="button" class="btn btn-sm btn-outline" onclick="MockUI.clearCurrentResponse()" ${picked === -1 ? "disabled" : ""}>
            Clear
          </button>
          <button type="button" class="btn btn-sm ${isMarked ? "mock-btn-review-active" : "btn-outline"}" onclick="MockUI.toggleMarkReview()">
            ${isMarked ? "⚑ Marked" : "⚑ Mark"}
          </button>
          <button type="button" class="btn btn-sm ${isLast ? "btn-success" : "btn-primary"}" onclick="MockUI.nextOrSubmit()">
            ${isLast ? "Submit" : "Next ›"}
          </button>
        </div>
      </footer>
    `;

    const nextBody = root.querySelector(".mock-runner-body");
    if (nextBody) {
      nextBody.scrollTop = resetScroll ? 0 : savedScroll;
    }
  }

  function selectOption(optIdx) {
    if (!_runner || optIdx < 0 || optIdx > 3) return;
    const q = _runner.questions[_runner.currentIndex];
    _runner.responses[q.id] = optIdx;
    _runner.visited[q.id] = true;
    saveDraft();
    renderRunner(false);
  }

  function clearCurrentResponse() {
    if (!_runner) return;
    const q = _runner.questions[_runner.currentIndex];
    delete _runner.responses[q.id];
    saveDraft();
    renderRunner(false);
  }

  function toggleMarkReview() {
    if (!_runner) return;
    const q = _runner.questions[_runner.currentIndex];
    if (_runner.marked[q.id]) delete _runner.marked[q.id];
    else _runner.marked[q.id] = true;
    saveDraft();
    renderRunner(false);
  }

  function prevQuestion() {
    if (!_runner || _runner.currentIndex <= 0) return;
    _runner.currentIndex -= 1;
    _runner.visited[_runner.questions[_runner.currentIndex].id] = true;
    saveDraft();
    renderRunner(true);
  }

  function nextOrSubmit() {
    if (!_runner) return;
    if (_runner.currentIndex < _runner.questions.length - 1) {
      _runner.currentIndex += 1;
      _runner.visited[_runner.questions[_runner.currentIndex].id] = true;
      saveDraft();
      renderRunner(true);
    } else {
      openSubmitModal();
    }
  }

  function jumpToQuestion(targetIdx) {
    if (!_runner) return;
    if (targetIdx < 0 || targetIdx >= _runner.questions.length) return;
    _runner.currentIndex = targetIdx;
    _runner.visited[_runner.questions[targetIdx].id] = true;
    window.App.closeModal();
    saveDraft();
    renderRunner(true);
  }

  function openPaletteModal() {
    if (!_runner) return;
    const counts = computePaletteCounts();
    const btns = _runner.questions
      .map((q, i) => {
        const cls = getPaletteStateClass(q);
        const cur = i === _runner.currentIndex ? "current" : "";
        return `<button type="button" class="mock-palette-btn ${cls} ${cur}" onclick="MockUI.jumpToQuestion(${i})">${i + 1}</button>`;
      })
      .join("");

    const bodyHtml = `
      <div class="mock-palette-legend">
        <span><i class="mock-dot answered"></i> Answered (${counts.answeredOnly})</span>
        <span><i class="mock-dot answered-review"></i> Ans + Review (${counts.answeredMarked})</span>
        <span><i class="mock-dot review"></i> Review Only (${counts.markedOnly})</span>
        <span><i class="mock-dot not-answered"></i> Not Answered (${counts.notAnswered})</span>
        <span><i class="mock-dot"></i> Not Visited (${counts.notVisited})</span>
      </div>
      <div class="mock-palette-grid">${btns}</div>
      <div style="font-size: var(--fs-xs); color: var(--text-muted); margin-top: 12px;">
        <strong>Ans + Review</strong> wale questions final score mein count hote hain.
      </div>
    `;

    const footerHtml = `
      <button class="btn btn-outline" type="button" onclick="App.closeModal()">Close</button>
      <button class="btn btn-success" type="button" onclick="MockUI.openSubmitModal()">Submit Mock</button>
    `;

    window.App.openModal(`Question Palette (${counts.answeredTotal}/${counts.total})`, bodyHtml, footerHtml);
  }

  function openExitModal() {
    if (!_runner) return;
    const counts = computePaletteCounts();
    const bodyHtml = `
      <p style="color: var(--text); font-size: var(--fs-base);">
        Aapne abhi tak <strong>${counts.answeredTotal} / ${counts.total}</strong> questions answer kiye hain.
      </p>
      <p style="color: var(--text-muted); font-size: var(--fs-xs); margin-top: 6px;">
        <strong>Save &amp; Exit</strong> karne par timer pause hokar progress device par save rahegi — baad mein yahin se resume kar sakte ho.
      </p>
    `;

    const footerHtml = `
      <button class="btn btn-outline" type="button" onclick="App.closeModal()">Continue</button>
      <button class="btn btn-danger" type="button" onclick="MockUI.discardAndExitRunner()">Discard</button>
      <button class="btn btn-primary" type="button" onclick="MockUI.saveAndExitRunner()">Save &amp; Exit</button>
    `;

    window.App.openModal("Pause or Exit Mock?", bodyHtml, footerHtml);
  }

  function saveAndExitRunner() {
    if (!_runner) return;
    pauseClockSegment();
    saveDraft();
    window.App.closeModal();
    unmountRunner();
    rerenderIfActive();
    toast("Progress saved! Mocks tab se kabhi bhi resume karein.");
  }

  function discardAndExitRunner() {
    clearDraft();
    window.App.closeModal();
    unmountRunner();
    rerenderIfActive();
    toast("Draft discarded.");
  }

  function openSubmitModal() {
    if (!_runner) return;
    const counts = computePaletteCounts();
    const t = getTimerDisplay();

    const bodyHtml = `
      <div class="mock-stat-strip" style="margin-top: 0;">
        <div class="mock-stat-box">
          <div class="mock-stat-val" style="color: var(--success);">${counts.answeredTotal}</div>
          <div class="mock-stat-lbl">Answered</div>
        </div>
        <div class="mock-stat-box">
          <div class="mock-stat-val" style="color: var(--warning);">${counts.unansweredTotal}</div>
          <div class="mock-stat-lbl">Skipped</div>
        </div>
        <div class="mock-stat-box">
          <div class="mock-stat-val" style="color: var(--purple);">${counts.answeredMarked}</div>
          <div class="mock-stat-lbl">Ans + Rev</div>
        </div>
      </div>

      ${counts.unansweredTotal > 0 ? `
        <div class="mock-callout mock-callout-warning">
          <strong>${counts.unansweredTotal} skipped question(s)</strong> (Marked Only milake) automatically <strong>Needs Touch 2</strong> list mein add honge.
        </div>
      ` : `
        <div class="mock-callout mock-callout-success">
          Sabhi ${counts.total} questions answered hain! Submit karke result aur solutions dekhein.
        </div>
      `}
      <div style="font-size: var(--fs-xs); color: var(--text-muted); margin-top: 10px;">
        Timer: <strong>${esc(t.text)}</strong>${_runner.limitSec > 0 ? " remaining" : " elapsed"}
      </div>
    `;

    const footerHtml = `
      <button class="btn btn-outline" type="button" onclick="App.closeModal()">Back to Test</button>
      <button class="btn btn-success" id="mock-confirm-submit-btn" type="button" onclick="MockUI.submitRunner(false)">Confirm Submit</button>
    `;

    window.App.openModal("Submit Mock?", bodyHtml, footerHtml);
  }

  async function submitRunner(isAutoSubmit = false) {
    if (!_runner || _isSubmitting) return;
    _isSubmitting = true;
    pauseClockSegment();
    stopTimer();

    const btn = document.getElementById("mock-confirm-submit-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Submitting...";
    }

    const elapsedSec = getElapsedSec();
    const { bank, mode, questions } = _runner;
    const responsesCopy = { ..._runner.responses };
    const subsetIds = questions.map((q) => q.id);

    try {
      const result = await window.MockService.submitMockAttempt(bank, responsesCopy, elapsedSec, {
        mode,
        questionSubsetIds: mode === "full" ? null : subsetIds
      });

      const snapshot = {
        bankKey: bank.bankKey,
        contentHash: bank.contentHash || "",
        mode,
        questionIds: subsetIds,
        responses: responsesCopy,
        elapsedSec,
        isAutoSubmit: !!isAutoSubmit,
        savedRemote: !!result.savedRemote,
        summary: result.summary || null
      };
      saveReviewSnapshot(snapshot);

      clearDraft();
      window.App.closeModal();
      unmountRunner();
      rerenderIfActive();
      openSummaryScreen(bank, snapshot, !!result.savedRemote, false);
    } catch (err) {
      console.error("submitMockAttempt error:", err);
      resumeClockSegment();
      if (!_timerId) startTimer();
      if (btn) {
        btn.disabled = false;
        btn.textContent = "Confirm Submit";
      }
      toast(`Submit error: ${err.message || err}`);
    } finally {
      _isSubmitting = false;
    }
  }

  // ---- Step 4: Detailed Summary, Difficulty Breakdown & Solution Review ----

  function computeRunAnalysis(bank, snapshot, chapterAttempt, isCloudFallback) {
    const qMap = {};
    bank.questions.forEach((q) => { qMap[q.id] = q; });

    const orderedQuestions = !isCloudFallback && snapshot && Array.isArray(snapshot.questionIds)
      ? snapshot.questionIds.map((id) => qMap[id]).filter(Boolean)
      : bank.questions.slice();

    const wrongSet = new Set(Array.isArray(chapterAttempt.wrongIds) ? chapterAttempt.wrongIds : []);
    const skippedSet = new Set(Array.isArray(chapterAttempt.skippedIds) ? chapterAttempt.skippedIds : []);

    const diff = {
      easy: { label: "Easy", total: 0, attempted: 0, correct: 0, wrong: 0, skipped: 0, accPct: null },
      moderate: { label: "Moderate", total: 0, attempted: 0, correct: 0, wrong: 0, skipped: 0, accPct: null },
      hard: { label: "Hard", total: 0, attempted: 0, correct: 0, wrong: 0, skipped: 0, accPct: null }
    };

    let correct = 0;
    let wrong = 0;
    let skipped = 0;

    const items = orderedQuestions.map((q, idx) => {
      const level = normalizeDifficulty(q.difficulty);
      diff[level].total += 1;

      if (!isCloudFallback && snapshot && snapshot.responses) {
        const picked = snapshot.responses[q.id];
        const answered = isValidOpt(picked);
        let status = "skipped";
        if (answered && picked === q.ans) {
          status = "correct";
          correct += 1;
          diff[level].attempted += 1;
          diff[level].correct += 1;
        } else if (answered) {
          status = "wrong";
          wrong += 1;
          diff[level].attempted += 1;
          diff[level].wrong += 1;
        } else {
          skipped += 1;
          diff[level].skipped += 1;
        }
        return { q, num: idx + 1, level, status, picked: answered ? picked : -1 };
      }

      // Cloud fallback: no exact picked option map on this device
      let status = "not-weak";
      if (wrongSet.has(q.id)) {
        status = "wrong";
        wrong += 1;
      } else if (skippedSet.has(q.id)) {
        status = "skipped";
        skipped += 1;
      } else {
        status = "correct";
        correct += 1;
      }
      return { q, num: idx + 1, level, status, picked: -1 };
    });

    ["easy", "moderate", "hard"].forEach((k) => {
      diff[k].accPct = diff[k].attempted > 0
        ? Math.round((diff[k].correct / diff[k].attempted) * 100)
        : null;
    });

    const total = orderedQuestions.length;
    const attempted = correct + wrong;
    const scorePct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;

    return {
      total,
      attempted,
      correct,
      wrong,
      skipped,
      scorePct,
      accuracy,
      diff,
      items
    };
  }

  async function openLastReview(bankKey) {
    if (!hasService()) return toast("Mock service abhi ready nahi hai.");
    let bank;
    try {
      bank = await window.MockService.getMockBank(bankKey);
    } catch (e) {
      toast("Bank load nahi ho paaya — internet check karein.");
      return;
    }
    if (!bank || !Array.isArray(bank.questions) || bank.questions.length === 0) {
      toast("Bank questions nahi mile.");
      return;
    }

    const snap = readReviewSnapshot(bankKey, bank.contentHash);
    if (snap) {
      openSummaryScreen(bank, snap, snap.savedRemote !== false, false);
    } else {
      openSummaryScreen(bank, null, true, true);
    }
  }

  function openSummaryScreen(bank, snapshot, savedRemote, isCloudFallback) {
    _summaryCtx = {
      bank,
      snapshot,
      savedRemote: !!savedRemote,
      isCloudFallback: !!isCloudFallback
    };
    _reviewFilter = "all";

    let el = document.getElementById("tp-mock-summary");
    if (!el) {
      el = document.createElement("div");
      el.id = "tp-mock-summary";
      el.className = "mock-runner-overlay";
      document.body.appendChild(el);
    }
    document.body.style.overflow = "hidden";
    renderSummaryOverlay(true);
  }

  function unmountSummary() {
    const el = document.getElementById("tp-mock-summary");
    if (el) el.remove();
    _summaryCtx = null;
    if (!_runner) document.body.style.overflow = "";
  }

  function closeSummary() {
    unmountSummary();
    rerenderIfActive();
  }

  function setReviewFilter(mode) {
    _reviewFilter = mode;
    renderSummaryOverlay(false);
  }

  function reattemptFromSummary(bankKey, mode) {
    launchMock(bankKey, mode);
  }

  function renderDifficultyTable(analysis, isCloudFallback) {
    const rows = ["easy", "moderate", "hard"].map((k) => {
      const d = analysis.diff[k];
      const badgeCls = getDifficultyBadgeClass(k);
      const accCell = isCloudFallback
        ? `<span style="color: var(--text-muted);">-</span>`
        : d.accPct === null
          ? `<span style="color: var(--text-muted);">-</span>`
          : `<strong style="color: ${getAccColor(d.accPct)};">${d.accPct}%</strong>`;
      return `
        <tr>
          <td><span class="badge ${badgeCls}">${d.label}</span></td>
          <td>${d.total}</td>
          <td style="color: var(--success); font-weight: 600;">${isCloudFallback ? "-" : d.correct}</td>
          <td style="color: var(--danger); font-weight: 600;">${isCloudFallback ? "-" : d.wrong}</td>
          <td style="color: var(--warning); font-weight: 600;">${isCloudFallback ? "-" : d.skipped}</td>
          <td>${accCell}</td>
        </tr>
      `;
    }).join("");

    const totalAccCell = isCloudFallback
      ? `<span style="color: var(--text-muted);">-</span>`
      : `<strong style="color: ${getAccColor(analysis.accuracy)};">${analysis.accuracy}%</strong>`;

    return `
      <div class="chart-wrap">
        <table class="data-table mock-diff-table">
          <thead>
            <tr>
              <th>Level</th>
              <th>Total</th>
              <th>Right</th>
              <th>Wrong</th>
              <th>Skip</th>
              <th>Acc %</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
            <tr class="mock-diff-total-row">
              <td><strong>Total</strong></td>
              <td><strong>${analysis.total}</strong></td>
              <td style="color: var(--success);"><strong>${isCloudFallback ? "-" : analysis.correct}</strong></td>
              <td style="color: var(--danger);"><strong>${isCloudFallback ? "-" : analysis.wrong}</strong></td>
              <td style="color: var(--warning);"><strong>${isCloudFallback ? "-" : analysis.skipped}</strong></td>
              <td>${totalAccCell}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  function renderReviewQuestionCard(item, isCloudFallback) {
    const q = item.q;
    const diffBadge = `<span class="badge ${getDifficultyBadgeClass(item.level)}">${getDifficultyLabel(item.level)}</span>`;

    let statusBadge = "";
    if (item.status === "correct") {
      statusBadge = isCloudFallback
        ? `<span class="badge badge-success">✓ Cleared</span>`
        : `<span class="badge badge-success">✓ Correct</span>`;
    } else if (item.status === "wrong") {
      statusBadge = `<span class="badge badge-danger">✕ Wrong</span>`;
    } else {
      statusBadge = `<span class="badge badge-warning">⏭ Skipped</span>`;
    }

    const expText = typeof q.exp === "string" ? q.exp.trim() : "";

    return `
      <div class="mock-review-card status-${item.status}">
        <div class="mock-q-badge-row">
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <span class="badge badge-neutral">Q${item.num}</span>
            ${diffBadge}
          </div>
          ${statusBadge}
        </div>
        <div class="mock-question-text" style="margin-bottom: 11px;">${esc(q.q)}</div>
        <div class="mock-review-options">
          ${q.options.map((opt, optIdx) => {
            const isCorrectOpt = optIdx === q.ans;
            const isPickedOpt = !isCloudFallback && item.picked === optIdx;
            let cls = "mock-review-option";
            let tag = "";
            if (isCorrectOpt) {
              cls += " is-correct";
              tag = isPickedOpt
                ? `<span class="mock-opt-tag ok">✓ Your Pick</span>`
                : `<span class="mock-opt-tag ok">✓ Answer</span>`;
            } else if (isPickedOpt) {
              cls += " is-wrong";
              tag = `<span class="mock-opt-tag bad">✕ Your Pick</span>`;
            }
            return `
              <div class="${cls}">
                <span class="mock-option-key">${OPT_KEYS[optIdx] || optIdx + 1}</span>
                <span class="mock-option-text">${esc(opt)}</span>
                ${tag}
              </div>
            `;
          }).join("")}
        </div>
        ${expText ? `
          <div class="mock-review-exp">
            <div class="mock-review-exp-title">💡 Explanation</div>
            <div class="mock-review-exp-body">${esc(expText)}</div>
          </div>
        ` : `
          <div class="mock-review-exp is-empty">
            Explanation is question ke JSON mein nahi diya gaya tha.
          </div>
        `}
      </div>
    `;
  }

  function renderSummaryOverlay(resetScroll = false) {
    const root = document.getElementById("tp-mock-summary");
    if (!root || !_summaryCtx) return;

    const { bank, snapshot, savedRemote, isCloudFallback } = _summaryCtx;
    const chStatus = window.MockService.getChapterStatus(bank.bankKey);
    const chAttempt = chStatus.attempt || {};
    const runSummary = snapshot && snapshot.summary ? snapshot.summary : null;
    const analysis = computeRunAnalysis(bank, snapshot, chAttempt, isCloudFallback);

    const displayScore = isCloudFallback
      ? (chAttempt.lastScore !== undefined ? `${chAttempt.lastScore}/${chAttempt.totalQuestions || bank.questions.length}` : "-")
      : `${analysis.correct}/${analysis.total}`;
    const displayScorePct = isCloudFallback
      ? (chAttempt.totalQuestions ? Math.round(((chAttempt.lastScore || 0) / chAttempt.totalQuestions) * 100) : 0)
      : analysis.scorePct;
    const displayAcc = isCloudFallback
      ? (chAttempt.accuracy !== undefined ? `${chAttempt.accuracy}%` : "-")
      : `${analysis.accuracy}%`;
    const displayTimeSec = isCloudFallback
      ? (chAttempt.timeTakenSec !== undefined ? chAttempt.timeTakenSec : null)
      : snapshot.elapsedSec;
    const modeLabel = isCloudFallback
      ? "Last Attempt"
      : getModeLabel(snapshot.mode || (runSummary && runSummary.mode) || "full");

    const isWeakNow = !!chStatus.isWeak;
    const statusLabel = isWeakNow ? `Needs Touch 2 (${chStatus.touch2Count})` : "Strong";
    const weakReasons = Array.isArray(chAttempt.weakReasons) && chAttempt.weakReasons.length
      ? chAttempt.weakReasons
      : (runSummary && Array.isArray(runSummary.weakReasons) ? runSummary.weakReasons : []);

    // Live chapter-level IDs so button counts always match what launchMock loads
    const chWrongIds = Array.isArray(chAttempt.wrongIds) ? chAttempt.wrongIds : [];
    const chSkippedIds = Array.isArray(chAttempt.skippedIds) ? chAttempt.skippedIds : [];
    const chTouch2Ids = Array.isArray(chAttempt.touch2Ids)
      ? chAttempt.touch2Ids
      : [...new Set([...chWrongIds, ...chSkippedIds])];

    const cRight = analysis.items.filter((i) => i.status === "correct").length;
    const cWrong = analysis.items.filter((i) => i.status === "wrong").length;
    const cSkip = analysis.items.filter((i) => i.status === "skipped").length;
    const cTouch2 = cWrong + cSkip;

    const filteredItems = analysis.items.filter((i) => {
      if (_reviewFilter === "wrong") return i.status === "wrong";
      if (_reviewFilter === "skipped") return i.status === "skipped";
      if (_reviewFilter === "touch2") return i.status === "wrong" || i.status === "skipped";
      if (_reviewFilter === "correct") return i.status === "correct";
      return true;
    });

    const pctRight = analysis.total ? (analysis.correct / analysis.total) * 100 : 0;
    const pctWrong = analysis.total ? (analysis.wrong / analysis.total) * 100 : 0;
    const pctSkip = Math.max(0, 100 - pctRight - pctWrong);

    const prevBody = root.querySelector(".mock-runner-body");
    const savedScroll = !resetScroll && prevBody ? prevBody.scrollTop : 0;

    root.innerHTML = `
      <header class="mock-runner-header">
        <div class="mock-runner-header-inner">
          <button type="button" class="icon-btn" title="Back to Mocks" onclick="MockUI.closeSummary()">←</button>
          <div class="mock-runner-title-wrap">
            <div class="mock-runner-title">${esc(bank.chapter)}</div>
            <div class="mock-runner-sub">${esc(modeLabel)} • Summary &amp; Solutions</div>
          </div>
          <span class="badge ${isWeakNow ? "badge-warning" : "badge-success"}">${isWeakNow ? "Touch 2" : "Strong"}</span>
        </div>
      </header>

      <main class="mock-runner-body">
        <!-- Hero Score Card -->
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
            <div>
              <div class="kpi-label">Score Summary</div>
              <div style="font-size: var(--fs-xl); font-weight: 700; color: var(--primary); margin-top: 2px; font-variant-numeric: tabular-nums;">
                ${esc(displayScore)} <span style="font-size: var(--fs-sm); color: var(--text-muted); font-weight: 600;">(${displayScorePct}%)</span>
              </div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${snapshot && snapshot.isAutoSubmit ? `<span class="badge badge-danger">Auto-submitted</span>` : ""}
              <span class="badge ${isWeakNow ? "badge-warning" : "badge-success"}">${esc(statusLabel)}</span>
            </div>
          </div>

          <div class="mock-stat-strip" style="margin-top: 12px;">
            <div class="mock-stat-box">
              <div class="mock-stat-val" style="color: ${getAccColor(isCloudFallback ? (chAttempt.accuracy || 0) : analysis.accuracy)};">${esc(displayAcc)}</div>
              <div class="mock-stat-lbl">Accuracy</div>
            </div>
            <div class="mock-stat-box">
              <div class="mock-stat-val">${displayTimeSec !== null ? formatDuration(displayTimeSec) : "-"}</div>
              <div class="mock-stat-lbl">Total Time</div>
            </div>
            <div class="mock-stat-box">
              <div class="mock-stat-val">${displayTimeSec !== null ? formatAvgTime(displayTimeSec, isCloudFallback ? (chAttempt.totalQuestions || bank.questions.length) : analysis.total) : "-"}</div>
              <div class="mock-stat-lbl">Avg / Q</div>
            </div>
          </div>

          ${!isCloudFallback ? `
            <div class="mock-summary-bar" aria-hidden="true">
              <span class="seg-right" style="width:${pctRight.toFixed(1)}%"></span>
              <span class="seg-wrong" style="width:${pctWrong.toFixed(1)}%"></span>
              <span class="seg-skip" style="width:${pctSkip.toFixed(1)}%"></span>
            </div>
            <div class="mock-summary-counts">
              <span><i class="mock-dot answered"></i> Right: <strong>${analysis.correct}</strong></span>
              <span><i class="mock-dot not-answered"></i> Wrong: <strong>${analysis.wrong}</strong></span>
              <span><i class="mock-dot skip"></i> Skip: <strong>${analysis.skipped}</strong></span>
            </div>
          ` : `
            <div class="mock-callout mock-callout-info" style="margin-top: 6px;">
              Ye attempt cloud se synced hai — is device par exact picked options cached nahi hain. Neeche live Touch 2 status aur saare explanations dikh rahe hain.
            </div>
          `}

          ${isWeakNow && weakReasons.length ? `
            <div class="mock-callout mock-callout-warning">
              <strong>Auto Weak-Area Flag:</strong> ${esc(weakReasons.join(" • "))}
            </div>
          ` : !isWeakNow ? `
            <div class="mock-callout mock-callout-success">
              Badhiya! Is chapter mein ab koi pending Touch 2 weak question nahi hai.
            </div>
          ` : ""}

          ${!savedRemote ? `
            <div class="mock-callout mock-callout-warning">
              Offline / sync pending — result device par safe hai, internet aate hi Firestore par sync ho jaayega.
            </div>
          ` : ""}
        </div>

        <!-- Difficulty Breakdown Card -->
        <div class="card">
          <div class="card-header" style="margin-bottom: 6px;">
            <div class="card-title">📊 Difficulty Breakdown</div>
            <span class="badge badge-neutral">${isCloudFallback ? "Question Mix" : "Revealed Post-Submit"}</span>
          </div>
          ${renderDifficultyTable(analysis, isCloudFallback)}
        </div>

        <!-- One-Tap Re-attempt Card -->
        <div class="card">
          <div class="card-header" style="margin-bottom: 8px;">
            <div class="card-title">↻ One-Tap Practice Actions</div>
          </div>
          <div class="topic-actions">
            ${chTouch2Ids.length > 0 ? `
              <button type="button" class="btn btn-sm btn-warning" data-bank-key="${esc(bank.bankKey)}" onclick="MockUI.reattemptFromSummary(this.dataset.bankKey, 'touch2_only')">
                ↻ Re-attempt Touch 2 (${chTouch2Ids.length})
              </button>
            ` : ""}
            ${chWrongIds.length > 0 ? `
              <button type="button" class="btn btn-sm btn-danger" data-bank-key="${esc(bank.bankKey)}" onclick="MockUI.reattemptFromSummary(this.dataset.bankKey, 'wrong_only')">
                ✕ Wrong Only (${chWrongIds.length})
              </button>
            ` : ""}
            ${chSkippedIds.length > 0 ? `
              <button type="button" class="btn btn-sm btn-outline" data-bank-key="${esc(bank.bankKey)}" onclick="MockUI.reattemptFromSummary(this.dataset.bankKey, 'skipped_only')">
                ⏭ Skipped Only (${chSkippedIds.length})
              </button>
            ` : ""}
            <button type="button" class="btn btn-sm btn-primary" data-bank-key="${esc(bank.bankKey)}" onclick="MockUI.reattemptFromSummary(this.dataset.bankKey, 'full')">
              ▶ Re-take Full Mock
            </button>
          </div>
        </div>

        <!-- Full Solution Review -->
        <div class="card" style="padding-bottom: 10px;">
          <div class="card-header" style="margin-bottom: 8px;">
            <div class="card-title">💡 Solution Review (${filteredItems.length})</div>
          </div>
          <div class="exam-pills" style="margin-bottom: 4px;">
            <button type="button" class="exam-pill ${_reviewFilter === "all" ? "active" : ""}" onclick="MockUI.setReviewFilter('all')">All (${analysis.items.length})</button>
            <button type="button" class="exam-pill ${_reviewFilter === "wrong" ? "active" : ""}" onclick="MockUI.setReviewFilter('wrong')">Wrong (${cWrong})</button>
            <button type="button" class="exam-pill ${_reviewFilter === "skipped" ? "active" : ""}" onclick="MockUI.setReviewFilter('skipped')">Skipped (${cSkip})</button>
            <button type="button" class="exam-pill ${_reviewFilter === "touch2" ? "active" : ""}" onclick="MockUI.setReviewFilter('touch2')">Touch 2 (${cTouch2})</button>
            <button type="button" class="exam-pill ${_reviewFilter === "correct" ? "active" : ""}" onclick="MockUI.setReviewFilter('correct')">${isCloudFallback ? "Cleared" : "Right"} (${cRight})</button>
          </div>
        </div>

        ${filteredItems.length > 0
          ? filteredItems.map((it) => renderReviewQuestionCard(it, isCloudFallback)).join("")
          : `
            <div class="card">
              <p style="color: var(--text-muted); font-size: var(--fs-sm);">Is filter mein koi question nahi hai.</p>
            </div>
          `
        }
      </main>

      <footer class="mock-runner-footer">
        <div class="mock-summary-footer-bar">
          <button type="button" class="btn btn-sm btn-outline" onclick="MockUI.closeSummary()">← Mocks</button>
          ${chTouch2Ids.length > 0 ? `
            <button type="button" class="btn btn-sm btn-warning" data-bank-key="${esc(bank.bankKey)}" onclick="MockUI.reattemptFromSummary(this.dataset.bankKey, 'touch2_only')">
              ↻ Retry Weak (${chTouch2Ids.length})
            </button>
          ` : `
            <button type="button" class="btn btn-sm btn-primary" data-bank-key="${esc(bank.bankKey)}" onclick="MockUI.reattemptFromSummary(this.dataset.bankKey, 'full')">
              ▶ Re-take Full
            </button>
          `}
        </div>
      </footer>
    `;

    const nextBody = root.querySelector(".mock-runner-body");
    if (nextBody) {
      nextBody.scrollTop = resetScroll ? 0 : savedScroll;
    }
  }

  window.MockUI = {
    renderView,
    updateWeakBadge,
    onCloudReady,
    onTabEnter,
    syncAll,
    setFilter,
    setSubjectFilter,
    openImportModal,
    handleTopicLinkChange,
    handleFileUpload,
    copySampleSchema,
    scheduleLiveValidate,
    validateCurrentInput,
    saveImportedBank,
    openDeleteModal,
    confirmDelete,
    launchMock,
    setLaunchTimerMode,
    confirmStartRunner,
    resumeDraft,
    selectOption,
    clearCurrentResponse,
    toggleMarkReview,
    prevQuestion,
    nextOrSubmit,
    jumpToQuestion,
    openPaletteModal,
    openExitModal,
    saveAndExitRunner,
    discardAndExitRunner,
    openSubmitModal,
    submitRunner,
    openLastReview,
    setReviewFilter,
    closeSummary,
    reattemptFromSummary,
    closeReceiptAndExit: closeSummary
  };
})();
