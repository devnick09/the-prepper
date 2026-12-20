(function () {
  const firebaseConfig = {
    apiKey: "AIzaSyCnKFLUlgXmAt9Q7YpIErsXT9DmDuBi780",
    authDomain: "the-prepper-d292d.firebaseapp.com",
    projectId: "the-prepper-d292d",
    storageBucket: "the-prepper-d292d.firebasestorage.app",
    messagingSenderId: "463498235080",
    appId: "1:463498235080:web:d41335755fdf76c91669fd"
  };

  const WEB_CLIENT_ID = "463498235080-l1d6pl783b6fg5nd3c0m6rrq2paqel4d.apps.googleusercontent.com";

  firebase.initializeApp(firebaseConfig);
  const auth = firebase.auth();
  const db = firebase.firestore();

  const DEVICE_ONLY_KEYS = new Set([
    "the_prepper_os_sub_id",
    "the_prepper_last_daily_alert"
  ]);

  function isAppSyncKey(key) {
    return (
      typeof key === "string" &&
      key.startsWith("the_prepper_") &&
      !DEVICE_ONLY_KEYS.has(key)
    );
  }

  function getSyncableLocalData() {
    const data = {};
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (isAppSyncKey(k)) keys.push(k);
    }
    keys.sort().forEach((k) => {
      data[k] = localStorage.getItem(k);
    });
    return data;
  }

  function clearAppLocalData() {
    const toRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (isAppSyncKey(k)) toRemove.push(k);
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  }

  let currentUser = null;
  let appBooted = false;
  let isApplyingRemote = false;
  let syncTimer = null;
  let lastSyncedSnapshot = "";

  function scheduleCloudPush() {
    if (!currentUser || isApplyingRemote) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(async () => {
      try {
        const payload = getSyncableLocalData();
        const serialized = JSON.stringify(payload);

        if (!serialized || serialized === "{}" || serialized === lastSyncedSnapshot) {
          return;
        }

        lastSyncedSnapshot = serialized;
        let structuredFields = {};

        if (payload.the_prepper_state_v1) {
          try {
            const parsed = JSON.parse(payload.the_prepper_state_v1);
            if (Array.isArray(parsed.exams)) structuredFields.exams = parsed.exams;
            if (parsed.settings) structuredFields.settings = parsed.settings;
          } catch (e) {}
        }

        await db
          .collection("users")
          .doc(currentUser.uid)
          .collection("appData")
          .doc("state")
          .set({
            exams: structuredFields.exams || [],
            settings: structuredFields.settings || {},
            storage: payload,
            email: currentUser.email || "",
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
          });
      } catch (err) {
        console.error("Firestore sync write error:", err);
      }
    }, 800);
  }

  const origSetItem = Storage.prototype.setItem;
  const origRemoveItem = Storage.prototype.removeItem;

  Storage.prototype.setItem = function (key, value) {
    origSetItem.call(this, key, value);
    if (this === window.localStorage && isAppSyncKey(key)) {
      scheduleCloudPush();
    }
  };

  Storage.prototype.removeItem = function (key) {
    origRemoveItem.call(this, key);
    if (this === window.localStorage && isAppSyncKey(key)) {
      scheduleCloudPush();
    }
  };

  const origDocAddEventListener = document.addEventListener.bind(document);
  document.addEventListener = function (type, listener, options) {
    if (type === "DOMContentLoaded" && document.readyState !== "loading") {
      setTimeout(() => listener.call(document, new Event("DOMContentLoaded")), 0);
      return;
    }
    return origDocAddEventListener(type, listener, options);
  };

  function injectAuthUI() {
    if (document.getElementById("tp-auth-overlay")) return;

    const style = document.createElement("style");
    style.textContent = `
      #tp-auth-overlay {
        position: fixed; inset: 0; z-index: 9999;
        background: rgba(15, 23, 42, 0.94); backdrop-filter: blur(8px);
        display: flex; align-items: center; justify-content: center; padding: 20px;
      }
      #tp-auth-overlay.hidden { display: none; }
      .tp-auth-card {
        background: #1e293b; color: #f8fafc; border: 1px solid #334155;
        border-radius: 18px; max-width: 360px; width: 100%; padding: 28px 22px;
        text-align: center; box-shadow: 0 20px 40px rgba(0,0,0,0.4);
      }
      .tp-auth-logo {
        width: 52px; height: 52px; border-radius: 14px; background: #4f46e5;
        color: #fff; font-weight: 800; font-size: 20px; display: inline-flex;
        align-items: center; justify-content: center; margin-bottom: 14px;
      }
      .tp-google-btn {
        margin-top: 20px; width: 100%; padding: 12px 16px; border-radius: 12px;
        border: none; background: #ffffff; color: #0f172a; font-weight: 600;
        font-size: 15px; cursor: pointer; display: flex; align-items: center;
        justify-content: center; gap: 10px;
      }
      .tp-google-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    `;
    document.head.appendChild(style);

    const overlay = document.createElement("div");
    overlay.id = "tp-auth-overlay";
    overlay.innerHTML = `
      <div class="tp-auth-card">
        <div class="tp-auth-logo">TP</div>
        <h2 style="margin:0 0 6px;font-size:20px;">The Prepper Cloud</h2>
        <p id="tp-auth-status" style="margin:0;font-size:13px;color:#94a3b8;line-height:1.5;">
          Checking login session...
        </p>
        <button id="tp-google-signin-btn" class="tp-google-btn" style="display:none;">
          <span>🔐 Continue with Google</span>
        </button>
      </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById("tp-google-signin-btn").addEventListener("click", handleGoogleSignIn);
  }

  async function handleGoogleSignIn() {
    const btn = document.getElementById("tp-google-signin-btn");
    const status = document.getElementById("tp-auth-status");
    btn.disabled = true;
    status.textContent = "Opening Google Sign-In...";

    try {
      if (
        window.Capacitor &&
        window.Capacitor.isNativePlatform &&
        window.Capacitor.isNativePlatform() &&
        window.Capacitor.Plugins &&
        window.Capacitor.Plugins.GoogleAuth
      ) {
        const GoogleAuth = window.Capacitor.Plugins.GoogleAuth;
        await GoogleAuth.initialize({
          clientId: WEB_CLIENT_ID,
          scopes: ["profile", "email"],
          grantOfflineAccess: true
        });
        const googleUser = await GoogleAuth.signIn();
        const idToken = googleUser.authentication && googleUser.authentication.idToken;
        if (!idToken) throw new Error("Google ID Token nahi mila.");
        const credential = firebase.auth.GoogleAuthProvider.credential(idToken);
        await auth.signInWithCredential(credential);
      } else {
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await auth.signInWithPopup(provider);
      }
    } catch (err) {
      console.error("Google Sign-In failed:", err);
      status.textContent = `Login error: ${err.message || err}`;
      btn.disabled = false;
    }
  }

  function renderUserPill(user) {
    const actions = document.querySelector(".topbar-actions");
    if (!actions) return;
    let pill = document.getElementById("tp-user-pill");
    if (!pill) {
      pill = document.createElement("div");
      pill.id = "tp-user-pill";
      pill.className = "tp-user-pill";
      actions.appendChild(pill);
    }
    const rawName = (user.displayName || user.email || "User").trim();
    const firstName = rawName.split(" ")[0];
    const initial = (firstName[0] || "U").toUpperCase();
    pill.innerHTML = `
      <span class="tp-avatar">
        ${initial}
        ${user.photoURL ? `<img src="${user.photoURL}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />` : ""}
      </span>
      <span class="tp-user-name">${firstName}</span>
      <button class="tp-logout-btn" id="tp-logout-trigger" title="Sign Out">Exit</button>
    `;
    document.getElementById("tp-logout-trigger").onclick = async () => {
      if (
        window.Capacitor &&
        window.Capacitor.isNativePlatform &&
        window.Capacitor.isNativePlatform() &&
        window.Capacitor.Plugins &&
        window.Capacitor.Plugins.GoogleAuth
      ) {
        await window.Capacitor.Plugins.GoogleAuth.signOut().catch(() => {});
      }
      await auth.signOut();
      clearAppLocalData();
      if (window.MockService && typeof window.MockService.clearUserCache === "function") {
        window.MockService.clearUserCache();
      }
      window.location.reload();
    };
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.body.appendChild(s);
    });
  }

  async function bootAppScripts() {
    if (appBooted) return;
    appBooted = true;
    await loadScript("./notifications.js?v=6");
    await loadScript("./mock-service.js?v=1");
    await loadScript("./mock-ui.js?v=1");
    if (window.MockService && typeof window.MockService.init === "function") {
      window.MockService.init({ db, auth, user: currentUser }).then(() => {
        if (window.MockUI && typeof window.MockUI.onCloudReady === "function") {
          window.MockUI.onCloudReady();
        }
      });
    }
    await loadScript("./app.js?v=7");
    setTimeout(() => scheduleCloudPush(), 1000);
  }

  auth.onAuthStateChanged(async (user) => {
    injectAuthUI();
    const overlay = document.getElementById("tp-auth-overlay");
    const status = document.getElementById("tp-auth-status");
    const btn = document.getElementById("tp-google-signin-btn");

    if (!user) {
      currentUser = null;
      lastSyncedSnapshot = "";
      status.textContent = "Apne syllabus aur revision progress ko cloud par sync rakhne ke liye Google se login karein.";
      btn.style.display = "flex";
      btn.disabled = false;
      overlay.classList.remove("hidden");
      return;
    }

    currentUser = user;
    status.textContent = "Cloud database se syllabus load ho raha hai...";
    btn.style.display = "none";
    renderUserPill(user);

    const stateDocRef = db.collection("users").doc(user.uid).collection("appData").doc("state");

    try {
      clearAppLocalData();
      const snap = await stateDocRef.get();

      if (snap.exists && snap.data().storage) {
        isApplyingRemote = true;
        const docData = snap.data();
        const remoteStorage = docData.storage;
        const cleanRemote = {};
        let hasJunkKeys = false;

        Object.keys(remoteStorage)
          .sort()
          .forEach((k) => {
            if (isAppSyncKey(k) && remoteStorage[k] !== null) {
              origSetItem.call(localStorage, k, remoteStorage[k]);
              cleanRemote[k] = remoteStorage[k];
            } else {
              hasJunkKeys = true;
            }
          });

        if (hasJunkKeys || !Array.isArray(docData.exams)) {
          lastSyncedSnapshot = "";
        } else {
          lastSyncedSnapshot = JSON.stringify(cleanRemote);
        }
        isApplyingRemote = false;
      }
    } catch (err) {
      console.error("Initial Firestore fetch failed:", err);
      isApplyingRemote = false;
    }

    overlay.classList.add("hidden");
    await bootAppScripts();

    stateDocRef.onSnapshot((docSnap) => {
      if (!docSnap.exists || docSnap.metadata.hasPendingWrites) return;
      const remoteStorage = docSnap.data().storage || {};
      const cleanRemote = {};
      Object.keys(remoteStorage)
        .sort()
        .forEach((k) => {
          if (isAppSyncKey(k) && remoteStorage[k] !== null) {
            cleanRemote[k] = remoteStorage[k];
          }
        });

      const remoteSerialized = JSON.stringify(cleanRemote);
      if (remoteSerialized === lastSyncedSnapshot) return;

      isApplyingRemote = true;
      lastSyncedSnapshot = remoteSerialized;
      Object.keys(cleanRemote).forEach((k) => {
        origSetItem.call(localStorage, k, cleanRemote[k]);
      });
      if (window.App && typeof window.App.init === "function") {
        window.App.init();
      }
      isApplyingRemote = false;
    });
  });
})();
