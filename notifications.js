window.NotificationManager = {
  initialized: false,

  async init(settings) {
    // Register offline PWA service worker (works on http/https)
    if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
      try {
        await navigator.serviceWorker.register("./sw.js");
      } catch (err) {
        console.warn("SW registration skipped:", err);
      }
    }

    // Initialize OneSignal v16 if user added App ID in Settings
    if (settings && settings.oneSignalAppId && !this.initialized) {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(async (OneSignal) => {
        try {
          await OneSignal.init({
            appId: settings.oneSignalAppId.trim(),
            allowLocalhostAsSecureOrigin: true,
            serviceWorkerParam: { scope: "./" },
            serviceWorkerPath: "OneSignalSDKWorker.js"
          });
          this.initialized = true;
        } catch (e) {
          console.error("OneSignal init error:", e);
        }
      });
    }
  },

  async enablePush(settings) {
    if (!("Notification" in window)) {
      return { ok: false, msg: "Is browser mein notifications supported nahi hain." };
    }

    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      return { ok: false, msg: "Notification permission block hai. Browser settings se Allow karein." };
    }

    if (settings && settings.oneSignalAppId) {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(async (OneSignal) => {
        await OneSignal.Notifications.requestPermission();
      });
      return { ok: true, msg: "Background Push Notifications enabled! Ab app band hone par bhi alert aayega." };
    }

    return { ok: true, msg: "Browser notifications enabled! Background push ke liye Settings mein OneSignal App ID dalein." };
  },

  async scheduleTopicPush(topic, examName, subjectName, dueDateStr, timeStr, settings) {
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

      const payload = {
        app_id: settings.oneSignalAppId.trim(),
        included_segments: ["Subscribed Users"],
        headings: { en: `Revision Due: ${subjectName}` },
        contents: {
          en: `[${examName}] "${topic.title}" ka Revision #${topic.stage} aaj due hai! Retention bachane ke liye revise karein.`
        },
        send_after: sendAfter.toUTCString(),
        url: window.location.href
      };

      const res = await fetch("https://onesignal.com/api/v1/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Authorization": `Basic ${settings.oneSignalRestKey.trim()}`
        },
        body: JSON.stringify(payload)
      });

      return res.ok;
    } catch (err) {
      console.error("Push schedule failed:", err);
      return false;
    }
  },

  async sendTestNotification(settings) {
    if (settings && settings.oneSignalAppId && settings.oneSignalRestKey) {
      try {
        const res = await fetch("https://onesignal.com/api/v1/notifications", {
          method: "POST",
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Authorization": `Basic ${settings.oneSignalRestKey.trim()}`
          },
          body: JSON.stringify({
            app_id: settings.oneSignalAppId.trim(),
            included_segments: ["Subscribed Users"],
            headings: { en: "The Prepper — Test Push ✅" },
            contents: { en: "Badhai ho! Aapke background revision notifications bilkul sahi kaam kar rahe hain." }
          })
        });
        if (res.ok) return { ok: true, msg: "OneSignal background test push bhej diya gaya hai!" };
      } catch (e) {
        console.error(e);
      }
    }

    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("The Prepper — Local Alert ✅", {
        body: "Browser notification active hai! Background push ke liye OneSignal keys check karein."
      });
      return { ok: true, msg: "Local browser test notification bheja gaya." };
    }

    return { ok: false, msg: "Pehle 'Enable Notifications' button par click karke permission dein." };
  },

  checkDueTodayBanner(dueCount, overdueCount) {
    const todayKey = new Date().toISOString().slice(0, 10);
    const lastNotified = localStorage.getItem("the_prepper_last_daily_alert");
    if (lastNotified === todayKey) return;

    const total = dueCount + overdueCount;
    if (total > 0 && "Notification" in window && Notification.permission === "granted") {
      new Notification("The Prepper — Aaj Ka Revision Target", {
        body: `Aaj ${dueCount} topics due hain aur ${overdueCount} overdue hain. Forgetting curve se pehle revise karein!`
      });
      localStorage.setItem("the_prepper_last_daily_alert", todayKey);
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
