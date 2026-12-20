(function () {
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

  function toast(msg) {
    if (window.App && typeof window.App.toast === "function") {
      window.App.toast(msg);
    }
  }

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
    let statusBadge = `<span class="badge badge-neutral">Not Attempted</span>`;
    if (attempt && attempt.lastScore !== undefined) {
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
          ${row.missingExpCount > 0 ? `<span style="color: var(--warning);">• ${row.missingExpCount} missing exp</span>` : ""}
          ${row.linkedTopic ? `<span>• Linked: ${esc(row.linkedTopic.title)}</span>` : ""}
        </div>
        ${weakNote}
        ${attempt ? formatAttemptSummary(attempt) : ""}
        <div class="topic-actions" style="margin-top: 10px;">
          <button class="btn btn-sm btn-primary" data-bank-key="${esc(row.bankKey)}" onclick="MockUI.launchMock(this.dataset.bankKey, 'full')">
            ▶ Take Mock
          </button>
          ${st.touch2Count > 0 ? `
            <button class="btn btn-sm btn-warning" data-bank-key="${esc(row.bankKey)}" onclick="MockUI.launchMock(this.dataset.bankKey, 'touch2_only')">
              ↻ Review Weak (${st.touch2Count})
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
      counts[item.difficulty] = (counts[item.difficulty] || 0) + 1;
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
      window.App.closeModal();
      rerenderIfActive();
      toast(deleteAttempt ? "Bank aur result dono delete ho gaye." : "Bank delete ho gaya.");
    } catch (err) {
      console.error("deleteMockBank error:", err);
      toast(`Delete failed: ${err.message || err}`);
    }
  }

  function launchMock(bankKey, mode) {
    // Wired to full Testbook-style Mock Runner in Step 3
    toast(
      mode === "touch2_only"
        ? "Step 3/4 (Runner + Weak Re-attempt) add hone ke baad ye start hoga."
        : "Bank ready hai! Step 3 mein Mock Runner UI add hoga."
    );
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
    launchMock
  };
})();
