(function () {
  "use strict";

  const ONESIGNAL_APP_ID = "1caad741-6780-4834-9879-ab76631811ad";
  const CATEGORIES = [
    ["village_news", "أخبار القرية"],
    ["announcements", "الإعلانات العامة"],
    ["services", "الخدمات والتحديثات"],
    ["emergency", "الطوارئ والتنبيهات العاجلة"],
    ["community", "أنشطة المجتمع"],
  ];
  const storageKey = "fisha_notification_preferences";
  let initPromise = null;
  let initialized = false;

  function getPreferences() {
    try {
      return JSON.parse(localStorage.getItem(storageKey)) || {};
    } catch {
      return {};
    }
  }

  function savePreferences(preferences) {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
  }

  async function init() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
      if (!ONESIGNAL_APP_ID || ONESIGNAL_APP_ID === "YOUR_ONESIGNAL_APP_ID") {
        return { ok: false, reason: "NOT_CONFIGURED" };
      }
      if (!window.isSecureContext || !("Notification" in window) || !("serviceWorker" in navigator)) {
        return { ok: false, reason: "UNSUPPORTED" };
      }
      if (!document.querySelector('script[data-fisha-onesignal-sdk]')) {
        const sdk = document.createElement("script");
        sdk.src = "https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js";
        sdk.defer = true;
        sdk.dataset.fishaOnesignalSdk = "true";
        document.head.appendChild(sdk);
      }

      window.OneSignalDeferred = window.OneSignalDeferred || [];
      await new Promise((resolve, reject) => {
        window.OneSignalDeferred.push(async (OneSignal) => {
          try {
            await OneSignal.init({
              appId: ONESIGNAL_APP_ID,
              autoResubscribe: false,
              notifyButton: { enable: false },
              welcomeNotification: { disable: true },
              persistNotification: true,
              serviceWorkerPath: "/etihad_fisha/OneSignalSDKWorker.js",
              serviceWorkerUpdaterPath: "/etihad_fisha/OneSignalSDKUpdaterWorker.js",
              serviceWorkerParam: { scope: "/etihad_fisha/" },
              ...(location.hostname === "localhost" || location.hostname === "127.0.0.1"
                ? { allowLocalhostAsSecureOrigin: true }
                : {}),
            });
            initialized = true;
            resolve();
          } catch (error) {
            reject(error);
          }
        });
      });
      return { ok: true };
    })();
    return initPromise;
  }

  async function getState() {
    if (!ONESIGNAL_APP_ID || ONESIGNAL_APP_ID === "YOUR_ONESIGNAL_APP_ID") {
      return { state: "NOT_CONFIGURED", permission: "default" };
    }
    if (!window.isSecureContext || !("Notification" in window)) {
      return { state: "UNSUPPORTED", permission: "unsupported" };
    }
    const initResult = await init();
    if (!initResult.ok) return { state: initResult.reason, permission: Notification.permission };
    const OneSignal = await waitForApi();
    const permission = Notification.permission;
    const optedIn = await OneSignal.User.PushSubscription.optedIn;
    if (permission === "denied") return { state: "DENIED", permission };
    if (optedIn) return { state: "SUBSCRIBED", permission };
    return { state: permission === "granted" ? "NOT_OPTED_IN" : "NOT_REQUESTED", permission };
  }

  function waitForApi() {
    return new Promise((resolve, reject) => {
      window.OneSignalDeferred.push((OneSignal) => resolve(OneSignal));
    });
  }

  async function activate() {
    if (!ONESIGNAL_APP_ID || ONESIGNAL_APP_ID === "YOUR_ONESIGNAL_APP_ID") {
      return { ok: false, state: "NOT_CONFIGURED" };
    }
    const initResult = await init();
    if (!initResult.ok) return { ok: false, state: initResult.reason };
    if (Notification.permission === "denied") return { ok: false, state: "DENIED" };
    const OneSignal = await waitForApi();
    await OneSignal.User.PushSubscription.optIn();
    const preferences = getPreferences();
    const tags = {};
    CATEGORIES.forEach(([key]) => {
      tags[key] = preferences[key] === false ? "false" : "true";
    });
    await OneSignal.User.addTags(tags);
    return { ok: true, state: "SUBSCRIBED" };
  }

  async function setCategory(key, enabled) {
    if (!CATEGORIES.some(([category]) => category === key)) return;
    const preferences = getPreferences();
    preferences[key] = Boolean(enabled);
    savePreferences(preferences);
    if (!initialized) return;
    const OneSignal = await waitForApi();
    await OneSignal.User.addTag(key, enabled ? "true" : "false");
  }

  async function unsubscribe() {
    if (!initialized) return;
    const OneSignal = await waitForApi();
    await OneSignal.User.PushSubscription.optOut();
  }

  window.FishaNotifications = {
    CATEGORIES,
    getPreferences,
    savePreferences,
    getState,
    activate,
    setCategory,
    unsubscribe,
  };
})();
