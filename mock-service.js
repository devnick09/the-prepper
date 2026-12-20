(function () {
  const CACHE_PREFIX = "tp_mock_cache_";
  const BANK_CACHE_PREFIX = CACHE_PREFIX + "bank_";
  const OWNER_KEY = CACHE_PREFIX + "owner_uid";
  const INDEX_KEY = CACHE_PREFIX + "index_v1";
  const ATTEMPTS_KEY = CACHE_PREFIX + "attempts_v1";
  const PENDING_KEY = CACHE_PREFIX + "pending_v1";
  const MAX_BANK_BYTES = 900 * 1024;
  const VALID_DIFFICULTIES = ["easy", "moderate", "hard"];
  const DIFF_SHORT = { easy: "E", moderate: "M", hard: "H" };
  const SCHEMA_VERSION = 1;

  let _db = null;
  let _auth = null;
  let _user = null;
  let _onlineListenerBound = false;
  let _isFlushing = false;

  function ensureRefs() {
    if (!_db && window.firebase && firebase.firestore) _db = firebase.firestore();
    if (!_auth && window.firebase && firebase.auth) _auth = firebase.auth();
    if (!_user && _auth && _auth.currentUser) _user = _auth.currentUser;
    if (!_db || !_auth) {
      throw new Error("Firebase Compat SDK initialize nahi hua hai.");
    }
    return { db: _db, auth: _auth, user: _user || _auth.currentUser };
  }

  function slugify(value, maxLen = 80) {
    const cleaned = String(value || "")
      .trim()
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    return (cleaned || "untitled").slice(0, maxLen).replace(/_+$/g, "") || "untitled";
  }

  function makeBankKey(subject, chapterIdOrName) {
    return `${slugify(subject)}__${slugify(chapterIdOrName)}`;
  }

  function makeAttemptId(uid, bankKey) {
    if (!uid) throw new Error("Attempt ID banane ke liye sign in zaroori hai.");
    return `${uid}__${bankKey}`;
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function byteSize(str) {
    return new Blob([str]).size;
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function evictOldestBankCache() {
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(BANK_CACHE_PREFIX)) {
        const parsed = readJson(k, null);
        entries.push({ key: k, cachedAt: (parsed && parsed._cachedAt) || 0 });
      }
    }
    entries.sort((a, b) => a.cachedAt - b.cachedAt);
    if (entries.length > 0) {
      localStorage.removeItem(entries[0].key);
      return true;
    }
    return false;
  }

  function safeSetLocal(key, valueObj) {
    const raw = JSON.stringify(valueObj);
    let attempts = 0;
    while (attempts < 8) {
      try {
        localStorage.setItem(key, raw);
        return true;
      } catch (err) {
        if (!evictOldestBankCache()) break;
        attempts++;
      }
    }
    return false;
  }

  function clearUserCache() {
    const toRemove = [OWNER_KEY, INDEX_KEY, ATTEMPTS_KEY];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(BANK_CACHE_PREFIX)) toRemove.push(k);
    }
    // Intentionally keep PENDING_KEY so unsynced offline attempts are preserved per UID
    toRemove.forEach((k) => localStorage.removeItem(k));
  }

  function validateBankPayload(raw, meta = {}) {
    const errors = [];
    const warnings = [];

    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { valid: false, errors: ["Root JSON ek object hona chahiye."], warnings, normalized: null };
    }

    const subject = String(raw.subject || meta.subject || "").trim();
    const chapter = String(raw.chapter || meta.chapter || "").trim();
    const chapterId = String(meta.chapterId || raw.chapterId || chapter).trim();
    const linkedTopicId = String(meta.linkedTopicId || raw.linkedTopicId || "").trim();

    if (!subject) errors.push("'subject' missing hai.");
    if (!chapter) errors.push("'chapter' missing hai.");
    if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
      errors.push("'questions' ek non-empty array hona chahiye.");
      return { valid: false, errors, warnings, normalized: null };
    }

    const seenIds = new Set();
    const normalizedQuestions = [];
    let missingExpCount = 0;

    raw.questions.forEach((item, idx) => {
      const label = `Q#${idx + 1}`;
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        errors.push(`${label}: Har question ek object hona chahiye.`);
        return;
      }

      const id = String(item.id !== undefined && item.id !== null ? item.id : "").trim();
      if (!id) {
        errors.push(`${label}: 'id' missing hai.`);
      } else if (seenIds.has(id)) {
        errors.push(`${label}: Duplicate id '${id}'.`);
      } else {
        seenIds.add(id);
      }

      const q = String(item.q || "").trim();
      if (!q) errors.push(`${label}: Question text 'q' missing hai.`);

      const options = Array.isArray(item.options)
        ? item.options.map((opt) => String(opt !== undefined && opt !== null ? opt : "").trim())
        : [];
      if (options.length !== 4 || options.some((opt) => !opt)) {
        errors.push(`${label}: 'options' mein exact 4 non-empty strings hone chahiye.`);
      }

      const ans = item.ans;
      if (!Number.isInteger(ans) || ans < 0 || ans > 3) {
        errors.push(`${label}: 'ans' 0, 1, 2, ya 3 integer hona chahiye.`);
      }

      const difficulty = String(item.difficulty || "").trim().toLowerCase();
      if (!VALID_DIFFICULTIES.includes(difficulty)) {
        errors.push(`${label}: 'difficulty' sirf "easy", "moderate", ya "hard" hona chahiye.`);
      }

      const exp = item.exp !== undefined && item.exp !== null ? String(item.exp).trim() : "";
      if (!exp) {
        missingExpCount += 1;
        warnings.push(`${label} (${id || "no-id"}): 'exp' khaali hai — review mein placeholder dikhega.`);
      }

      normalizedQuestions.push({ id, q, options, ans, difficulty, exp });
    });

    if (errors.length > 0) {
      return { valid: false, errors, warnings, missingExpCount, normalized: null };
    }

    const bankKey = makeBankKey(subject, chapterId);
    const contentHash = hashString(
      JSON.stringify({ subject, chapter, linkedTopicId, questions: normalizedQuestions })
    );

    const normalized = {
      bankKey,
      subject,
      chapter,
      chapterId,
      linkedTopicId,
      questionCount: normalizedQuestions.length,
      missingExpCount,
      contentHash,
      schemaVersion: SCHEMA_VERSION,
      visibility: meta.visibility === "shared" ? "shared" : "private",
      questions: normalizedQuestions
    };

    const bytes = byteSize(JSON.stringify(normalized));
    if (bytes > MAX_BANK_BYTES) {
      return {
        valid: false,
        errors: [`Bank size (${Math.round(bytes / 1024)} KB) Firestore safe limit (900 KB) se bada hai. Parts mein split karein.`],
        warnings,
        missingExpCount,
        normalized: null
      };
    }

    return { valid: true, errors: [], warnings, missingExpCount, normalized, bytes };
  }

  function updateLocalIndexEntry(bank) {
    const index = readJson(INDEX_KEY, {});
    index[bank.bankKey] = {
      bankKey: bank.bankKey,
      subject: bank.subject,
      chapter: bank.chapter,
      chapterId: bank.chapterId,
      linkedTopicId: bank.linkedTopicId || "",
      questionCount: bank.questionCount,
      missingExpCount: bank.missingExpCount || 0,
      contentHash: bank.contentHash,
      updatedAtMs: Date.now()
    };
    safeSetLocal(INDEX_KEY, index);
  }

  function cacheBankLocally(bank) {
    safeSetLocal(BANK_CACHE_PREFIX + bank.bankKey, {
      ...bank,
      _cachedAt: Date.now()
    });
    updateLocalIndexEntry(bank);
  }

  function getCachedBank(bankKey) {
    return readJson(BANK_CACHE_PREFIX + bankKey, null);
  }

  function getBankIndex() {
    return readJson(INDEX_KEY, {});
  }

  function getBankByLinkedTopicId(topicId) {
    if (!topicId) return null;
    const index = getBankIndex();
    const values = Object.values(index);
    return values.find((item) => item.linkedTopicId === topicId) || null;
  }

  function getLocalAttemptsMap() {
    return readJson(ATTEMPTS_KEY, {});
  }

  function saveLocalAttempt(bankKey, attemptData) {
    const map = getLocalAttemptsMap();
    map[bankKey] = attemptData;
    safeSetLocal(ATTEMPTS_KEY, map);
  }

  function formatDiffTagCounts(counts) {
    return VALID_DIFFICULTIES
      .filter((level) => counts[level] > 0)
      .map((level) => `${DIFF_SHORT[level]}:${counts[level]}`)
      .join(", ");
  }

  function buildWeakSummary(wrongIds, skippedIds, qLookup) {
    const wrongByDiff = { easy: 0, moderate: 0, hard: 0 };
    const skippedByDiff = { easy: 0, moderate: 0, hard: 0 };

    const cleanWrong = [];
    const cleanSkipped = [];
    const seen = new Set();

    wrongIds.forEach((id) => {
      const diff = qLookup[id];
      if (!diff || seen.has(id)) return;
      seen.add(id);
      cleanWrong.push(id);
      wrongByDiff[diff] = (wrongByDiff[diff] || 0) + 1;
    });

    skippedIds.forEach((id) => {
      const diff = qLookup[id];
      if (!diff || seen.has(id)) return;
      seen.add(id);
      cleanSkipped.push(id);
      skippedByDiff[diff] = (skippedByDiff[diff] || 0) + 1;
    });

    const touch2Ids = [...cleanWrong, ...cleanSkipped];
    const weakReasons = [];

    if (cleanWrong.length > 0) {
      weakReasons.push(`${cleanWrong.length} Wrong (${formatDiffTagCounts(wrongByDiff)})`);
    }
    if (cleanSkipped.length > 0) {
      weakReasons.push(`${cleanSkipped.length} Skipped (${formatDiffTagCounts(skippedByDiff)})`);
    }

    const weakFlag = touch2Ids.length > 0;
    return {
      wrongIds: cleanWrong,
      skippedIds: cleanSkipped,
      touch2Ids,
      weakFlag,
      weakReasons,
      statusLabel: weakFlag ? "Needs Touch 2" : "Strong"
    };
  }

  async function saveMockBank(rawPayload, meta = {}) {
    const { db, user } = ensureRefs();
    if (!user) throw new Error("Mock bank save karne se pehle sign in karein.");

    const validation = validateBankPayload(rawPayload, meta);
    if (!validation.valid) {
      return {
        ok: false,
        errors: validation.errors,
        warnings: validation.warnings,
        missingExpCount: validation.missingExpCount || 0
      };
    }

    const bank = validation.normalized;
    const existing = getCachedBank(bank.bankKey);

    if (
      existing &&
      existing.ownerUid === user.uid &&
      existing.contentHash === bank.contentHash &&
      !meta.forceWrite
    ) {
      return {
        ok: true,
        bankKey: bank.bankKey,
        skippedWrite: true,
        questionCount: bank.questionCount,
        missingExpCount: bank.missingExpCount,
        warnings: validation.warnings
      };
    }

    const docData = {
      ...bank,
      ownerUid: user.uid,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    await db.collection("mockBanks").doc(bank.bankKey).set(docData);
    cacheBankLocally({ ...bank, ownerUid: user.uid });

    return {
      ok: true,
      bankKey: bank.bankKey,
      skippedWrite: false,
      questionCount: bank.questionCount,
      missingExpCount: bank.missingExpCount,
      warnings: validation.warnings
    };
  }

  async function getMockBank(bankKey, options = {}) {
    const cached = getCachedBank(bankKey);
    if (cached && !options.forceRefresh) return cached;

    const { db } = ensureRefs();
    const snap = await db.collection("mockBanks").doc(bankKey).get();
    if (!snap.exists) return null;

    const data = snap.data();
    cacheBankLocally(data);
    return data;
  }

  async function syncUserBanksFromCloud() {
    const { db, user } = ensureRefs();
    if (!user) return getBankIndex();

    const snap = await db
      .collection("mockBanks")
      .where("ownerUid", "==", user.uid)
      .get();

    const freshIndex = {};
    snap.forEach((doc) => {
      const data = doc.data();
      if (!data || !data.bankKey) return;
      cacheBankLocally(data);
      freshIndex[data.bankKey] = {
        bankKey: data.bankKey,
        subject: data.subject,
        chapter: data.chapter,
        chapterId: data.chapterId,
        linkedTopicId: data.linkedTopicId || "",
        questionCount: data.questionCount,
        missingExpCount: data.missingExpCount || 0,
        contentHash: data.contentHash,
        updatedAtMs: Date.now()
      };
    });
    safeSetLocal(INDEX_KEY, freshIndex);
    return freshIndex;
  }

  async function deleteMockBank(bankKey, options = {}) {
    const { db, user } = ensureRefs();
    await db.collection("mockBanks").doc(bankKey).delete();
    localStorage.removeItem(BANK_CACHE_PREFIX + bankKey);
    const index = getBankIndex();
    delete index[bankKey];
    safeSetLocal(INDEX_KEY, index);

    if (options.deleteAttempt && user) {
      const attemptId = makeAttemptId(user.uid, bankKey);
      await db.collection("mockAttempts").doc(attemptId).delete().catch(() => {});
      const attempts = getLocalAttemptsMap();
      delete attempts[bankKey];
      safeSetLocal(ATTEMPTS_KEY, attempts);
    }
    return { ok: true };
  }

  function evaluateAttempt(bank, responses = {}, timeTakenSec = 0, options = {}) {
    const validModes = ["full", "touch2_only", "wrong_only", "skipped_only"];
    const mode = validModes.includes(options.mode) ? options.mode : "full";
    const subset = Array.isArray(options.questionSubsetIds) && options.questionSubsetIds.length > 0
      ? new Set(options.questionSubsetIds)
      : null;

    const activeQuestions = subset
      ? bank.questions.filter((q) => subset.has(q.id))
      : bank.questions;

    const qLookup = {};
    bank.questions.forEach((q) => { qLookup[q.id] = q.difficulty; });

    const difficultyStats = {
      easy: { total: 0, attempted: 0, correct: 0, wrong: 0, skipped: 0, accuracy: 0 },
      moderate: { total: 0, attempted: 0, correct: 0, wrong: 0, skipped: 0, accuracy: 0 },
      hard: { total: 0, attempted: 0, correct: 0, wrong: 0, skipped: 0, accuracy: 0 }
    };

    let correct = 0;
    let wrong = 0;
    let skipped = 0;
    const wrongIds = [];
    const skippedIds = [];
    const resolvedCorrectIds = [];

    activeQuestions.forEach((q) => {
      const bucket = difficultyStats[q.difficulty] || difficultyStats.moderate;
      bucket.total += 1;
      const picked = responses[q.id];

      if (picked === undefined || picked === null || picked === -1) {
        skipped += 1;
        bucket.skipped += 1;
        skippedIds.push(q.id);
      } else {
        bucket.attempted += 1;
        if (picked === q.ans) {
          correct += 1;
          bucket.correct += 1;
          resolvedCorrectIds.push(q.id);
        } else {
          wrong += 1;
          bucket.wrong += 1;
          wrongIds.push(q.id);
        }
      }
    });

    VALID_DIFFICULTIES.forEach((level) => {
      const b = difficultyStats[level];
      b.accuracy = b.attempted > 0 ? Math.round((b.correct / b.attempted) * 100) : 0;
    });

    const totalQuestions = activeQuestions.length;
    const attempted = correct + wrong;
    const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
    const scorePct = totalQuestions > 0 ? Math.round((correct / totalQuestions) * 100) : 0;
    const weak = buildWeakSummary(wrongIds, skippedIds, qLookup);

    return {
      mode,
      activeQuestionIds: activeQuestions.map((q) => q.id),
      totalQuestions,
      attempted,
      correct,
      wrong,
      skipped,
      lastScore: correct,
      accuracy,
      scorePct,
      timeTakenSec: Math.max(0, Math.round(Number(timeTakenSec) || 0)),
      difficultyStats,
      wrongIds: weak.wrongIds,
      skippedIds: weak.skippedIds,
      touch2Ids: weak.touch2Ids,
      resolvedCorrectIds,
      weakFlag: weak.weakFlag,
      weakReasons: weak.weakReasons,
      statusLabel: weak.statusLabel
    };
  }

  function queuePendingAttempt(attemptId, payload, isFullAttempt) {
    const queue = readJson(PENDING_KEY, {});
    const prev = queue[attemptId] || {};
    queue[attemptId] = {
      ...prev,
      ...payload,
      _pendingFullCount: (prev._pendingFullCount || 0) + (isFullAttempt ? 1 : 0)
    };
    safeSetLocal(PENDING_KEY, queue);
  }

  async function flushPendingAttempts() {
    if (!navigator.onLine || _isFlushing) return 0;
    const { db, user } = ensureRefs();
    if (!user) return 0;

    _isFlushing = true;
    let flushed = 0;

    try {
      const queue = readJson(PENDING_KEY, {});
      const ids = Object.keys(queue);

      for (const attemptId of ids) {
        if (!attemptId.startsWith(user.uid + "__")) continue;
        const item = { ...queue[attemptId] };
        const fullInc = item._pendingFullCount || 0;
        delete item._pendingFullCount;

        const remoteWrite = {
          ...item,
          attemptedAt: firebase.firestore.FieldValue.serverTimestamp()
        };
        if (fullInc > 0) {
          remoteWrite.attemptCount = firebase.firestore.FieldValue.increment(fullInc);
        }

        try {
          await db.collection("mockAttempts").doc(attemptId).set(remoteWrite, { merge: true });
          delete queue[attemptId];
          flushed++;
        } catch (e) {
          console.warn("Pending attempt retry failed:", attemptId, e);
        }
      }
      safeSetLocal(PENDING_KEY, queue);
    } finally {
      _isFlushing = false;
    }

    return flushed;
  }

  async function submitMockAttempt(bank, responses, timeTakenSec, options = {}) {
    const { db, user } = ensureRefs();
    if (!user) throw new Error("Result save karne se pehle sign in karein.");

    const existing = getLocalAttemptsMap()[bank.bankKey] || {};
    const requestedMode = options.mode || "full";
    let subsetIds = Array.isArray(options.questionSubsetIds) ? options.questionSubsetIds : null;

    if (requestedMode !== "full" && (!subsetIds || subsetIds.length === 0)) {
      if (requestedMode === "wrong_only") {
        subsetIds = Array.isArray(existing.wrongIds) ? existing.wrongIds : [];
      } else if (requestedMode === "skipped_only") {
        subsetIds = Array.isArray(existing.skippedIds) ? existing.skippedIds : [];
      } else {
        subsetIds = Array.isArray(existing.touch2Ids)
          ? existing.touch2Ids
          : [...new Set([...(existing.wrongIds || []), ...(existing.skippedIds || [])])];
      }
      if (subsetIds.length === 0) {
        throw new Error("Re-attempt ke liye koi pending question nahi bacha hai.");
      }
    }

    const summary = evaluateAttempt(bank, responses, timeTakenSec, {
      mode: requestedMode,
      questionSubsetIds: subsetIds
    });

    const attemptId = makeAttemptId(user.uid, bank.bankKey);
    const nowIso = new Date().toISOString();
    const isFull = summary.mode === "full";
    let payload;

    if (!isFull) {
      const qLookup = {};
      bank.questions.forEach((q) => { qLookup[q.id] = q.difficulty; });

      const prevWrong = new Set(Array.isArray(existing.wrongIds) ? existing.wrongIds : []);
      const prevSkipped = new Set(Array.isArray(existing.skippedIds) ? existing.skippedIds : []);

      // Reconcile only questions included in this re-attempt subset
      summary.activeQuestionIds.forEach((id) => {
        prevWrong.delete(id);
        prevSkipped.delete(id);
      });
      summary.wrongIds.forEach((id) => prevWrong.add(id));
      summary.skippedIds.forEach((id) => prevSkipped.add(id));

      const weak = buildWeakSummary(Array.from(prevWrong), Array.from(prevSkipped), qLookup);

      payload = {
        userId: user.uid,
        bankKey: bank.bankKey,
        subject: bank.subject,
        chapter: bank.chapter,
        chapterId: bank.chapterId,
        wrongIds: weak.wrongIds,
        skippedIds: weak.skippedIds,
        touch2Ids: weak.touch2Ids,
        weakFlag: weak.weakFlag,
        weakReasons: weak.weakReasons,
        statusLabel: weak.statusLabel,
        lastReattempt: {
          mode: summary.mode,
          score: summary.lastScore,
          totalQuestions: summary.totalQuestions,
          attempted: summary.attempted,
          skipped: summary.skipped,
          accuracy: summary.accuracy,
          timeTakenSec: summary.timeTakenSec,
          attemptedAtIso: nowIso
        },
        attemptedAtIso: nowIso
      };

      saveLocalAttempt(bank.bankKey, { ...existing, ...payload });
    } else {
      payload = {
        userId: user.uid,
        bankKey: bank.bankKey,
        subject: bank.subject,
        chapter: bank.chapter,
        chapterId: bank.chapterId,
        lastScore: summary.lastScore,
        totalQuestions: summary.totalQuestions,
        attempted: summary.attempted,
        skipped: summary.skipped,
        accuracy: summary.accuracy,
        scorePct: summary.scorePct,
        timeTakenSec: summary.timeTakenSec,
        difficultyStats: summary.difficultyStats,
        wrongIds: summary.wrongIds,
        skippedIds: summary.skippedIds,
        touch2Ids: summary.touch2Ids,
        weakFlag: summary.weakFlag,
        weakReasons: summary.weakReasons,
        statusLabel: summary.statusLabel,
        attemptedAtIso: nowIso
      };

      saveLocalAttempt(bank.bankKey, {
        ...existing,
        ...payload,
        attemptCount: (existing.attemptCount || 0) + 1
      });
    }

    let savedRemote = false;
    try {
      const remoteWrite = {
        ...payload,
        attemptedAt: firebase.firestore.FieldValue.serverTimestamp()
      };
      if (isFull) {
        remoteWrite.attemptCount = firebase.firestore.FieldValue.increment(1);
      }
      await db.collection("mockAttempts").doc(attemptId).set(remoteWrite, { merge: true });
      savedRemote = true;
    } catch (err) {
      console.warn("Offline ya Firestore write fail, queue mein daala:", err);
      queuePendingAttempt(attemptId, payload, isFull);
    }

    return { attemptId, summary, savedRemote };
  }

  async function syncUserAttemptsFromCloud() {
    const { db, user } = ensureRefs();
    if (!user) return getLocalAttemptsMap();

    const snap = await db
      .collection("mockAttempts")
      .where("userId", "==", user.uid)
      .get();

    const map = {};
    snap.forEach((doc) => {
      const d = doc.data();
      if (d && d.bankKey) map[d.bankKey] = d;
    });
    safeSetLocal(ATTEMPTS_KEY, map);
    return map;
  }

  function getChapterStatus(bankKey) {
    const index = getBankIndex();
    const attempts = getLocalAttemptsMap();
    const bankMeta = index[bankKey] || null;
    const attempt = attempts[bankKey] || null;
    const wrongCount = attempt && Array.isArray(attempt.wrongIds) ? attempt.wrongIds.length : 0;
    const skippedCount = attempt && Array.isArray(attempt.skippedIds) ? attempt.skippedIds.length : 0;
    const touch2Count = attempt && Array.isArray(attempt.touch2Ids)
      ? attempt.touch2Ids.length
      : wrongCount + skippedCount;

    return {
      hasBank: !!bankMeta,
      bankMeta,
      attempt,
      isWeak: !!(attempt && attempt.weakFlag),
      wrongCount,
      skippedCount,
      touch2Count
    };
  }

  async function init(context = {}) {
    if (context.db) _db = context.db;
    if (context.auth) _auth = context.auth;
    if (context.user) _user = context.user;

    const currentUid = _user ? _user.uid : (_auth && _auth.currentUser ? _auth.currentUser.uid : null);
    if (currentUid) {
      const cachedOwner = localStorage.getItem(OWNER_KEY);
      if (cachedOwner && cachedOwner !== currentUid) {
        clearUserCache();
      }
      localStorage.setItem(OWNER_KEY, currentUid);
    }

    if (!_onlineListenerBound) {
      _onlineListenerBound = true;
      window.addEventListener("online", () => {
        flushPendingAttempts().catch(() => {});
      });
    }

    try {
      await flushPendingAttempts();
      await syncUserAttemptsFromCloud();
    } catch (e) {
      console.warn("MockService initial sync skipped (likely offline):", e);
    }
  }

  window.MockService = {
    CACHE_PREFIX,
    SCHEMA_VERSION,
    slugify,
    makeBankKey,
    makeAttemptId,
    validateBankPayload,
    saveMockBank,
    getMockBank,
    syncUserBanksFromCloud,
    deleteMockBank,
    getBankIndex,
    getBankByLinkedTopicId,
    getLocalAttemptsMap,
    getChapterStatus,
    evaluateAttempt,
    submitMockAttempt,
    syncUserAttemptsFromCloud,
    flushPendingAttempts,
    clearUserCache,
    init
  };
})();
