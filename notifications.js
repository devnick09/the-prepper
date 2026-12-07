window.NotificationManager = {
  initPromise: null,
  CHANNEL_ID: "the_prepper_reminders",

  isNativeAndroid() {
    return Boolean(
      window.Capacitor &&
      window.Capacitor.isNativePlatform &&
      window.Capacitor.isNativePlatform() &&
      window.Capacitor.Plugins &&
      window.Capacitor.Plugins.LocalNotifications
    );
  },

  getLocalNotifications() {
    return window.Capacitor.Plugins.LocalNotifications;
  },

  hashTopicId(str) {
    let hash = 0;
    const s = String(str || "topic");
    for (let i = 0; i < s.length; i++) {
      hash = (hash << 5) - hash + s.charCodeAt(i);
      hash |= 0;
    }
    return (Math.abs(hash) % 1900000000) + 1000;
  },

  getBasePath() {
    return window.location.pathname.replace(/[^/]*$/, "");
  },

  async unregisterLegacySW() {
    if (!("serviceWorker" in navigator)) return;
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        if (reg.active && reg.active.scriptURL.endsWith("/sw.js")) {
          await reg.unregister();
        }
      }
    } catch (e) {
      console.warn("Legacy SW cleanup:", e);
    }
  },

  async ensureAndroidChannel() {
    if (!this.isNativeAndroid()) return;
    try {
      const LN = this.getLocalNotifications();
      await LN.createChannel({
        id: this.CHANNEL_ID,
        name: "Revision Reminders",
        description: "Daily spaced-repetition revision alerts",
        importance: 5,
        visibility: 1,
        vibration: true
      });
    } catch (e) {
      console.warn("Channel setup warning:", e);
    }
  },

  async syncAllOfflineSchedules(settings) {
    if (!this.isNativeAndroid()) return;
    try {
      const LN = this.getLocalNotifications();
      const perm = await LN.checkPermissions();
      if (perm.display !== "granted") return;

      await this.ensureAndroidChannel();

      const reminderTime = (settings && settings.reminderTime) || "08:30";
      const [hh, mm] = reminderTime.split(":").map((n) => parseInt(n, 10) || 0);

      // 1. Daily recurring offline alarm at user's chosen time (even if app isn't opened for days)
      await LN.cancel({ notifications: [{ id: 999001 }] }).catch(() => {});
      await LN.schedule({
        notifications: [
          {
            id: 999001,
            channelId: this.CHANNEL_ID,
            title: "The Prepper — Daily Revision Check 📚",
            body: "Aaj ke due topics revise karne ka samay ho gaya hai. App khol kar target check karein!",
            schedule: {
              on: { hour: hh, minute: mm },
              every: "day",
              allowWhileIdle: true
            }
          }
        ]
      });

      // 2. Schedule exact offline alarms for every upcoming topic in local state
      const raw = localStorage.getItem("the_prepper_state_v1");
      if (!raw) return;
      const state = JSON.parse(raw);
      if (!state || !Array.isArray(state.exams)) return;

      const now = new Date();
      const batch = [];

      state.exams.forEach((exam) => {
        (exam.subjects || []).forEach((sub) => {
          (sub.topics || []).forEach((topic) => {
            if (!topic.nextDue || topic.completed) return;
            const sendAt = new Date(`${topic.nextDue}T${reminderTime}:00+05:30`);
            if (sendAt > now) {
              batch.push({
                id: this.hashTopicId(topic.id),
                channelId: this.CHANNEL_ID,
                title: `Revision Due: ${sub.name}`,
                body: `[${exam.name}] "${topic.title}" ka Revision #${topic.stage || 1} aaj due hai!`,
                schedule: { at: sendAt, allowWhileIdle: true }
              });
            }
          });
        });
      });

      if (batch.length > 0) {
        await LN.cancel({ notifications: batch.map((b) => ({ id: b.id })) }).catch(() => {});
        await LN.schedule({ notifications: batch });
      }
    } catch (e) {
      console.error("Offline schedule sync error:", e);
    }
  },

  async showLocalNotification(title, body) {
    if (this.isNativeAndroid()) {
      try {
        const LN = this.getLocalNotifications();
        let perm = await LN.checkPermissions();
        if (perm.display !== "granted") {
          perm = await LN.requestPermissions();
        }
        if (perm.display !== "granted") return false;

        await this.ensureAndroidChannel();
        await LN.schedule({
          notifications: [
            {
              id: Math.floor(Date.now() % 1000000000),
              channelId: this.CHANNEL_ID,
              title,
              body,
              schedule: { at: new Date(Date.now() + 1200), allowWhileIdle: true }
            }
          ]
        });
        return true;
      } catch (e) {
        console.error("Native notification error:", e);
        return false;
      }
    }

    if (!("Notification" in window) || Notification.permission !== "granted") {
      return false;
    }

    const options = {
      body,
      tag: "the-prepper-alert",
      renotify: true,
      vibrate: [200, 100, 200]
    };

    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        if (reg && reg.showNotification) {
          await reg.showNotification(title, options);
          return true;
        }
      }
    } catch (err) {
      console.warn("SW showNotification fallback:", err);
    }

    try {
      new Notification(title, options);
      return true;
    } catch (e) {
      return false;
    }
  },

  async init(settings) {
    if (this.isNativeAndroid()) {
      await this.ensureAndroidChannel();
      await this.syncAllOfflineSchedules(settings);
      return;
    }

    const hasOneSignal = settings && settings.oneSignalAppId && settings.oneSignalAppId.trim();

    if (!hasOneSignal) {
      if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
        try {
          await navigator.serviceWorker.register("./sw.js");
        } catch (err) {
          console.warn("SW registration skipped:", err);
        }
      }
      return;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      await this.unregisterLegacySW();
      const basePath = this.getBasePath();
      const swPath = (basePath + "OneSignalSDKWorker.js").replace(/^\//, "");

      return new Promise((resolve) => {
        window.OneSignalDeferred = window.OneSignalDeferred || [];
        window.OneSignalDeferred.push(async (OneSignal) => {
          try {
            await OneSignal.init({
              appId: settings.oneSignalAppId.trim(),
              allowLocalhostAsSecureOrigin: true,
              serviceWorkerParam: { scope: basePath },
              serviceWorkerPath: swPath
            });

            if (OneSignal.User && OneSignal.User.PushSubscription) {
              if (OneSignal.User.PushSubscription.id) {
                localStorage.setItem("the_prepper_os_sub_id", OneSignal.User.PushSubscription.id);
              }
              OneSignal.User.PushSubscription.addEventListener("change", (event) => {
                if (event.current && event.current.id) {
                  localStorage.setItem("the_prepper_os_sub_id", event.current.id);
                }
              });
            }
          } catch (e) {
            console.error("OneSignal init error:", e);
          }
          resolve();
        });
      });
    })();

    return this.initPromise;
  },

  getAuthHeader(restKey) {
    const clean = restKey.trim();
    return clean.startsWith("os_v2_") ? `Key ${clean}` : `Basic ${clean}`;
  },

  async enablePush(settings) {
    if (this.isNativeAndroid()) {
      try {
        const LN = this.getLocalNotifications();
        const perm = await LN.requestPermissions();
        if (perm.display !== "granted") {
          return {
            ok: false,
            msg: "Permission denied. Phone Settings > Apps > The Prepper > Notifications ON karein."
          };
        }

        if (LN.checkExactNotificationSetting) {
          const exact = await LN.checkExactNotificationSetting();
          if (exact && exact.exact_alarm !== "granted" && LN.changeExactNotificationSetting) {
            await LN.changeExactNotificationSetting();
          }
        }

        await this.syncAllOfflineSchedules(settings);
        return {
          ok: true,
          msg: "Offline Android Notifications Enabled! Bina internet ke bhi exact time par alert aayega."
        };
      } catch (e) {
        return { ok: false, msg: `Android notification error: ${e.message || e}` };
      }
    }

    if (!("Notification" in window)) {
      return { ok: false, msg: "Is browser mein notifications supported nahi hain." };
    }

    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      return { ok: false, msg: "Permission block hai. Chrome Site Settings se Notifications Allow karein." };
    }

    if (!settings || !settings.oneSignalAppId || !settings.oneSignalAppId.trim()) {
      await this.showLocalNotification("The Prepper — Local Alerts ✅", "Local notification active hai.");
      return { ok: true, msg: "Local notification enabled!" };
    }

    await this.init(settings);

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve({
          ok: false,
          msg: "OneSignal SDK timeout. Internet check karke page reload karein."
        });
      }, 10000);

      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(async (OneSignal) => {
        try {
          await OneSignal.Notifications.requestPermission();
          await OneSignal.User.PushSubscription.optIn();

          let subId = OneSignal.User.PushSubscription.id;
          for (let i = 0; i < 12 && !subId; i++) {
            await new Promise((r) => setTimeout(r, 400));
            subId = OneSignal.User.PushSubscription.id;
          }

          clearTimeout(timer);

          if (subId) {
            localStorage.setItem("the_prepper_os_sub_id", subId);
            resolve({
              ok: true,
              msg: `Mobile Subscribed (${subId.slice(0, 8)}...)! Ab 'Send Test Notification' dabayein.`
            });
          } else {
            resolve({
              ok: false,
              msg: `FCM Token nahi bana (optedIn: ${OneSignal.User.PushSubscription.optedIn}). Chrome app restart karke try karein.`
            });
          }
        } catch (e) {
          clearTimeout(timer);
          resolve({ ok: false, msg: `Subscribe error: ${e.message || e}` });
        }
      });
    });
  },

  async scheduleTopicPush(topic, examName, subjectName, dueDateStr, timeStr, settings) {
    if (this.isNativeAndroid()) {
      try {
        const LN = this.getLocalNotifications();
        const perm = await LN.checkPermissions();
        if (perm.display !== "granted") return false;

        await this.ensureAndroidChannel();
        const targetTime = timeStr || "08:30";
        const sendAt = new Date(`${dueDateStr}T${targetTime}:00+05:30`);
        if (sendAt <= new Date()) return false;

        const id = this.hashTopicId(topic.id);
        await LN.cancel({ notifications: [{ id }] }).catch(() => {});
        await LN.schedule({
          notifications: [
            {
              id,
              channelId: this.CHANNEL_ID,
              title: `Revision Due: ${subjectName}`,
              body: `[${examName}] "${topic.title}" ka Revision #${topic.stage} aaj due hai! Revise karein.`,
              schedule: { at: sendAt, allowWhileIdle: true }
            }
          ]
        });
        return true;
      } catch (err) {
        console.error("Native offline schedule failed:", err);
        return false;
      }
    }

    if (!settings || !settings.oneSignalAppId || !settings.oneSignalRestKey) {
      return false;
    }

    try {
      const targetTime = timeStr || "08:30";
      const sendAfter = new Date(`${dueDateStr}T${targetTime}:00+05:30`);
      const now = new Date();
      const diffDays = (sendAfter - now) / (1000 * 60 * 60 * 24);

      if (diffDays <= 0 || diffDays > 30) {
        return false;
      }

      const subId = localStorage.getItem("the_prepper_os_sub_id");
      const payload = {
        app_id: settings.oneSignalAppId.trim(),
        headings: { en: `Revision Due: ${subjectName}` },
        contents: {
          en: `[${examName}] "${topic.title}" ka Revision #${topic.stage} aaj due hai! Revise karein.`
        },
        send_after: sendAfter.toUTCString(),
        url: window.location.href
      };

      if (subId) {
        payload.include_subscription_ids = [subId];
      } else {
        payload.included_segments = ["Total Subscriptions"];
      }

      const res = await fetch("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Authorization": this.getAuthHeader(settings.oneSignalRestKey)
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      return res.ok && Boolean(data.id) && !data.errors;
    } catch (err) {
      console.error("Push schedule failed:", err);
      return false;
    }
  },

  async sendTestNotification(settings) {
    if (this.isNativeAndroid()) {
      const shown = await this.showLocalNotification(
        "The Prepper — Offline Notification ✅",
        "Badhai ho! Ab bina internet ke bhi phone par exact time par revision alerts aayenge."
      );
      return shown
        ? { ok: true, msg: "Offline test notification bhej diya gaya hai!" }
        : { ok: false, msg: "Pehle 'Enable Push Notifications' dabakar permission Allow karein." };
    }

    if (!("Notification" in window) || Notification.permission !== "granted") {
      return { ok: false, msg: "Pehle 'Enable Push Notifications' dabakar permission Allow karein." };
    }

    if (!settings || !settings.oneSignalAppId || !settings.oneSignalRestKey) {
      const shown = await this.showLocalNotification(
        "The Prepper — Test Notification ✅",
        "Local notification kaam kar raha hai!"
      );
      return shown
        ? { ok: true, msg: "Local test notification bhej diya gaya hai!" }
        : { ok: false, msg: "Android Settings > Apps > Chrome > Notifications ON karein." };
    }

    const subId = localStorage.getItem("the_prepper_os_sub_id");
    if (!subId) {
      return {
        ok: false,
        msg: "Ye mobile abhi subscribed nahi hai! Pehle 'Enable Push Notifications' dabayein."
      };
    }

    try {
      const res = await fetch("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Authorization": this.getAuthHeader(settings.oneSignalRestKey)
        },
        body: JSON.stringify({
          app_id: settings.oneSignalAppId.trim(),
          include_subscription_ids: [subId],
          headings: { en: "The Prepper — Mobile Push ✅" },
          contents: { en: "Badhai ho! Ab mobile par bhi revision notifications aayenge." },
          url: window.location.href
        })
      });

      const data = await res.json();
      if (res.ok && data.id && !data.errors) {
        return { ok: true, msg: "Is mobile par test push bhej diya gaya hai!" };
      }
      return {
        ok: false,
        msg: `OneSignal error: ${(data.errors && JSON.stringify(data.errors)) || "Subscription inactive"}`
      };
    } catch (e) {
      return { ok: false, msg: "Network error: OneSignal server se connection nahi hua." };
    }
  },

  async checkDueTodayBanner(dueCount, overdueCount) {
    const todayKey = new Date().toISOString().slice(0, 10);
    const lastNotified = localStorage.getItem("the_prepper_last_daily_alert");
    if (lastNotified === todayKey) return;

    const total = dueCount + overdueCount;
    if (total <= 0) return;

    if (this.isNativeAndroid()) {
      const shown = await this.showLocalNotification(
        "The Prepper — Aaj Ka Revision Target",
        `Aaj ${dueCount} topics due hain aur ${overdueCount} overdue hain. Forgetting curve se pehle revise karein!`
      );
      if (shown) localStorage.setItem("the_prepper_last_daily_alert", todayKey);
      return;
    }

    if ("Notification" in window && Notification.permission === "granted") {
      const shown = await this.showLocalNotification(
        "The Prepper — Aaj Ka Revision Target",
        `Aaj ${dueCount} topics due hain aur ${overdueCount} overdue hain. Forgetting curve se pehle revise karein!`
      );
      if (shown) localStorage.setItem("the_prepper_last_daily_alert", todayKey);
    }
  },

  exportCalendarICS(items, timeStr = "08:30") {
    if (!items.length) return false;
    const [hh, mm] = timeStr.split(":");
    let ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//The Prepper//Spaced Revision//EN"
    ];

    items.forEach((item, idx) => {
      const dateCompact = item.nextDue.replace(/-/g, "");
      const dtStart = `${dateCompact}T${hh}${mm}00`;
      const dtEnd = `${dateCompact}T${hh}${String(Math.min(59, Number(mm) + 20)).padStart(2, "0")}00`;
      ics.push(
        "BEGIN:VEVENT",
        `UID:prepper-${item.id}-${idx}@theprepper.app`,
        `DTSTAMP:${dateCompact}T000000Z`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `SUMMARY:Revise: ${item.title} (${item.examName})`,
        `DESCRIPTION:Subject: ${item.subjectName} | Stage: Rev #${item.stage} | Notes: ${item.notes || "N/A"}`,
        "BEGIN:VALARM",
        "TRIGGER:-PT10M",
        "ACTION:DISPLAY",
        "DESCRIPTION:Revision Reminder",
        "END:VALARM",
        "END:VEVENT"
      );
    });

    ics.push("END:VCALENDAR");
    const blob = new Blob([ics.join("\r\n")], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "the-prepper-revisions.ics";
    a.click();
    URL.revokeObjectURL(url);
    return true;
  }
};
