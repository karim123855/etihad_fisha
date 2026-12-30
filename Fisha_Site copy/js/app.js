(function () {
  const STORAGE_KEY = "fisha_bana_mvp_v1";

  function loadState() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          ...structuredClone(DEFAULT_APP_DATA),
          ...parsed,
          app_settings: {
            ...DEFAULT_APP_DATA.app_settings,
            ...(parsed.app_settings || {}),
            initiative_name: DEFAULT_APP_DATA.app_settings.initiative_name,
            logo_url: DEFAULT_APP_DATA.app_settings.logo_url,
            about_us_text: DEFAULT_APP_DATA.app_settings.about_us_text,
            vodafone_cash_number: DEFAULT_APP_DATA.app_settings.vodafone_cash_number,
            instapay_handle: DEFAULT_APP_DATA.app_settings.instapay_handle,
            contact_phone: DEFAULT_APP_DATA.app_settings.contact_phone,
            whatsapp_number: DEFAULT_APP_DATA.app_settings.whatsapp_number,
            facebook_url: DEFAULT_APP_DATA.app_settings.facebook_url,
          },
        };
      }
    } catch (err) {
      console.warn("Could not read localStorage:", err);
    }
    return structuredClone(DEFAULT_APP_DATA);
  }

  let state = loadState();
  let adhkarCounts = {}; // { id: count }
  let currentAdhkarCat = "after_prayer";
  let currentBloodFilter = "ALL";
  let currentBloodScope = "all"; // "all" | "mine"
  let currentWorkerCat = "ALL";
  let lastNotifiedPrayerKey = "";
  let currentUser = null;
  let currentProfile = null;
  let currentUserRole = null; // "admin" | "user" | null
  let lastAppliedSessionKey = undefined;
  let editingFareId = null;
  let editingBloodId = null;
  let editingUserBloodId = null;
  let editingPharmacyId = null;
  let editingWorkerId = null;
  let editingDoctorId = null;
  let currentClinicSpecialty = "ALL";
  let selectedDoctorId = null;
  let selectedSlotTime = null;
  let currentAdminBookingFilter = "ALL";
  let clinicDoctors = [];
  let clinicDoctorsLoadError = null;
  let clinicBookings = [];
  let profilesById = {};
  let announcementData = {
    id: null,
    text: "",
    is_active: false,
  };
  let ambulanceStatus = {
    id: 1,
    is_available: true,
    note: "",
  };

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn("Could not save localStorage:", err);
    }
  }

  // ==================== UTILITIES ====================
  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3200);
  }

  let iconRefreshRaf = null;
  function refreshIcons() {
    if (iconRefreshRaf) return;
    iconRefreshRaf = requestAnimationFrame(() => {
      iconRefreshRaf = null;
      if (window.lucide && typeof window.lucide.createIcons === "function") {
        window.lucide.createIcons();
      }
    });
  }

  function debounce(fn, wait = 120) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function addMinutesToTime(hhmm, offsetMin) {
    const [h, m] = hhmm.split(":").map(Number);
    const total = (h * 60 + m + offsetMin + 1440) % 1440;
    const nh = String(Math.floor(total / 60)).padStart(2, "0");
    const nm = String(total % 60).padStart(2, "0");
    return `${nh}:${nm}`;
  }

  function formatTime12(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    const period = h >= 12 ? "م" : "ص";
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, "0")} ${period}`;
  }

  function getCairoPrayerTimesMap(date = new Date()) {
    const { dateKey } = getCairoTimeParts(date);
    const [y0, m0, d0] = dateKey.split("-").map(Number);

    // Detect Africa/Cairo UTC offset (handles standard +2 and DST +3 automatically)
    const utcNoon = new Date(Date.UTC(y0, m0 - 1, d0, 12, 0, 0));
    const cairoAtNoon = getCairoTimeParts(utcNoon);
    const tzOffset = cairoAtNoon.h24 - 12;

    // Cairo coordinates & Egyptian General Authority of Survey angles (Fajr 19.5°, Isha 17.5°)
    const lat = 30.0444;
    const lng = 31.2357;
    const rad = Math.PI / 180;
    const deg = 180 / Math.PI;

    let year = y0;
    let month = m0;
    if (month <= 2) {
      year -= 1;
      month += 12;
    }
    const A = Math.floor(year / 100);
    const B = 2 - A + Math.floor(A / 4);
    const jd = Math.floor(365.25 * (year + 4716)) + Math.floor(30.6001 * (month + 1)) + d0 + B - 1524.5;

    const D = jd + 0.5 - lng / 360 - 2451545.0;
    const g = ((357.529 + 0.98560028 * D) % 360) * rad;
    const q = (280.459 + 0.98564736 * D) % 360;
    const L = ((q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) % 360) * rad;
    const e = (23.439 - 0.00000036 * D) * rad;

    let RA = (Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) * deg) / 15;
    RA = ((RA % 24) + 24) % 24;
    const decl = Math.asin(Math.sin(e) * Math.sin(L)) * deg;
    let eqt = q / 15 - RA;
    if (eqt > 12) eqt -= 24;
    if (eqt < -12) eqt += 24;

    const hourAngle = (angleDeg) => {
      const cosHa =
        (Math.sin(angleDeg * rad) - Math.sin(lat * rad) * Math.sin(decl * rad)) /
        (Math.cos(lat * rad) * Math.cos(decl * rad));
      const clamped = Math.max(-1, Math.min(1, cosHa));
      return (Math.acos(clamped) * deg) / 15;
    };

    const noon = 12 + tzOffset - lng / 15 - eqt;
    const asrAngle = Math.atan(1 / (1 + Math.tan(Math.abs(lat - decl) * rad))) * deg;

    const fmt = (h) => {
      const totalMin = Math.round(h * 60);
      const hh = ((Math.floor(totalMin / 60) % 24) + 24) % 24;
      const mm = ((totalMin % 60) + 60) % 60;
      return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    };

    return {
      fajr: fmt(noon - hourAngle(-19.5)),
      sunrise: fmt(noon - hourAngle(-0.833)),
      dhuhr: fmt(noon),
      asr: fmt(noon + hourAngle(asrAngle)),
      maghrib: fmt(noon + hourAngle(-0.833)),
      isha: fmt(noon + hourAngle(-17.5)),
    };
  }

  function getAdjustedPrayers() {
    const offset = Number(state.app_settings.prayer_offset_minutes || 0);
    const cairoMap = getCairoPrayerTimesMap();
    return state.base_prayers.map((p) => ({
      ...p,
      adjustedTime: addMinutesToTime(cairoMap[p.key] || p.time, offset),
    }));
  }

  // ==================== NAVIGATION ====================
  function switchTab(tabName) {
    document.querySelectorAll(".tab-view").forEach((el) => el.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach((btn) => btn.classList.remove("active"));

    const targetView = document.getElementById(`tab-${tabName}`);
    const targetNav = document.querySelector(`.nav-item[data-tab="${tabName}"]`);
    if (targetView) targetView.classList.add("active");
    if (targetNav) targetNav.classList.add("active");

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function switchSubTab(tabName, subName) {
    const tabEl = document.getElementById(`tab-${tabName}`);
    if (!tabEl) return;

    tabEl.querySelectorAll(".seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.subtab === `${tabName}-${subName}`);
    });
    tabEl.querySelectorAll(".subtab-view").forEach((v) => {
      v.classList.toggle("active", v.id === `sub-${tabName}-${subName}`);
    });
  }

  function initNavigation() {
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll(".seg-btn[data-subtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [tabName, subName] = btn.dataset.subtab.split("-");
        switchSubTab(tabName, subName);
      });
    });

    document.querySelectorAll(".quick-tile").forEach((tile) => {
      tile.addEventListener("click", () => {
        const tab = tile.dataset.nav;
        const sub = tile.dataset.sub;
        switchTab(tab);
        if (sub) switchSubTab(tab, sub);
      });
    });
  }

  // ==================== BRANDING & HEADER ====================
  function renderBranding() {
    const { initiative_name, logo_url, about_us_text, vodafone_cash_number, instapay_handle, contact_phone, whatsapp_number, facebook_url } =
      state.app_settings;

    const headerInitEl = document.getElementById("headerInitiativeName");
    if (headerInitEl) headerInitEl.textContent = initiative_name;
    document.getElementById("aboutInitiativeName").textContent = initiative_name;
    document.getElementById("aboutUsText").textContent = about_us_text;
    document.getElementById("vfCashNumber").textContent = vodafone_cash_number;
    document.getElementById("instaPayHandle").textContent = instapay_handle;

    const firstChar = (initiative_name || "ف").trim().charAt(0);
    document.getElementById("headerLogoFallback").textContent = firstChar;
    document.getElementById("aboutLogoFallback").textContent = firstChar;

    const resolvedLogo =
      !logo_url || logo_url === "logo.png" || logo_url === "assets/logo.png"
        ? "./assets/logo.png"
        : logo_url;

    if (resolvedLogo) {
      ["headerLogoImg", "aboutLogoImg"].forEach((id) => {
        const img = document.getElementById(id);
        img.src = resolvedLogo;
        img.classList.remove("hidden");
      });
      document.getElementById("headerLogoFallback").classList.add("hidden");
      document.getElementById("aboutLogoFallback").classList.add("hidden");
    } else {
      ["headerLogoImg", "aboutLogoImg"].forEach((id) => {
        const img = document.getElementById(id);
        img.src = "";
        img.classList.add("hidden");
      });
      document.getElementById("headerLogoFallback").classList.remove("hidden");
      document.getElementById("aboutLogoFallback").classList.remove("hidden");
    }

    document.getElementById("contactCallBtn").href = `tel:${contact_phone}`;
    document.getElementById("contactWaBtn").href = `https://wa.me/${whatsapp_number}`;
    document.getElementById("contactFbBtn").href = facebook_url;
  }

  // ==================== DYNAMIC EVENT BANNER ====================
  function renderEventBanner() {
    const banner = document.getElementById("dynamicEventBanner");
    const activeEvent = state.events.find((e) => e.is_active) || state.events[0];
    if (!activeEvent) {
      banner.classList.add("hidden");
      return;
    }

    const now = new Date();
    const target = new Date(activeEvent.event_date + "T00:00:00");
    const diffDays = Math.max(0, Math.ceil((target - now) / (1000 * 60 * 60 * 24)));

    const typeLabels = {
      ramadan: "موسم رمضان",
      eid: "صلاة العيد",
      tournament: "دورة رمضان",
      general: "حدث مهم",
    };

    const isRamadan = activeEvent.type === "ramadan";
    banner.classList.toggle("is-ramadan", isRamadan);

    const badgeIcon = isRamadan
      ? `<svg class="ramadan-badge-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z"/></svg>`
      : "";

    const ramadanDecor = isRamadan
      ? `<div class="ramadan-decor" aria-hidden="true">
          <svg class="ramadan-moon-svg" viewBox="0 0 120 120" fill="none">
            <path d="M84 68.5A34 34 0 0 1 45.5 30a34 34 0 1 0 38.5 38.5Z" fill="url(#ramadanGold)" opacity="0.22"/>
            <circle cx="32" cy="28" r="2.2" fill="#FDE68A" opacity="0.65"/>
            <circle cx="92" cy="24" r="1.6" fill="#FDE68A" opacity="0.5"/>
            <circle cx="24" cy="76" r="1.8" fill="#FDE68A" opacity="0.45"/>
            <path d="M52 18l1.6 3.8 3.9 1.6-3.9 1.6L52 28.8l-1.6-3.8-3.9-1.6 3.9-1.6L52 18Z" fill="#FDE68A" opacity="0.6"/>
            <defs>
              <linearGradient id="ramadanGold" x1="20" y1="20" x2="95" y2="95" gradientUnits="userSpaceOnUse">
                <stop stop-color="#FDE68A"/>
                <stop offset="1" stop-color="#F59E0B"/>
              </linearGradient>
            </defs>
          </svg>
        </div>`
      : "";

    banner.innerHTML = `
      ${ramadanDecor}
      <div class="event-banner-content">
        <span class="event-badge">${badgeIcon}${typeLabels[activeEvent.type] || "مناسبة"}</span>
        <h3>${activeEvent.title}</h3>
        <p>${activeEvent.details}</p>
      </div>
      <div class="event-counter-box">
        <strong>${diffDays}</strong>
        <span>يوم متبقي</span>
      </div>
    `;
  }

  // ==================== CLOCK, DATES & PRAYER TIMES (Africa/Cairo) ====================
  // Cached Intl formatters & daily prayer schedule to avoid expensive per-second recreation
  const cairoPartsFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  let hijriFormatter = null;
  let gregorianFormatter = null;
  try {
    hijriFormatter = new Intl.DateTimeFormat("ar-EG-u-ca-islamic", {
      timeZone: "Africa/Cairo",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    gregorianFormatter = new Intl.DateTimeFormat("ar-EG", {
      timeZone: "Africa/Cairo",
      weekday: "long",
      day: "numeric",
      month: "long",
    });
  } catch {
    // fallback handled inline
  }

  let cachedPrayerCacheKey = "";
  let cachedAdjustedPrayers = null;
  let lastClockText = "";
  let lastDatesKey = "";
  let lastNextPrayerName = "";
  let lastCountdownText = "";
  let lastStripRenderKey = "";
  let clockEls = null;

  function getClockEls() {
    if (!clockEls) {
      clockEls = {
        liveClock: document.getElementById("liveClock"),
        hijriDate: document.getElementById("hijriDate"),
        gregorianDate: document.getElementById("gregorianDate"),
        nextPrayerName: document.getElementById("nextPrayerName"),
        nextPrayerCountdown: document.getElementById("nextPrayerCountdown"),
        miniPrayerStrip: document.getElementById("miniPrayerStrip"),
      };
    }
    return clockEls;
  }

  function getCairoTimeParts(date = new Date()) {
    const parts = cairoPartsFormatter.formatToParts(date);

    const map = {};
    for (const p of parts) {
      if (p.type !== "literal") map[p.type] = p.value;
    }
    const h24 = Number(map.hour) % 24;
    const m = Number(map.minute);
    const s = Number(map.second);
    const dateKey = `${map.year}-${map.month}-${map.day}`;
    return { h24, m, s, dateKey };
  }

  function getCachedAdjustedPrayers(dateKey) {
    const offset = Number(state.app_settings.prayer_offset_minutes || 0);
    const cacheKey = `${dateKey}|${offset}`;
    if (cacheKey === cachedPrayerCacheKey && cachedAdjustedPrayers) {
      return cachedAdjustedPrayers;
    }
    cachedPrayerCacheKey = cacheKey;
    cachedAdjustedPrayers = getAdjustedPrayers();
    return cachedAdjustedPrayers;
  }

  function updateClockAndPrayers() {
    const now = new Date();
    const els = getClockEls();
    const { h24, m: nowMin, s: nowSecPart, dateKey: cairoDateKey } = getCairoTimeParts(now);
    const h12 = h24 % 12 || 12;
    const clockMins = String(nowMin).padStart(2, "0");
    const clockSecs = String(nowSecPart).padStart(2, "0");
    const period = h24 >= 12 ? "م" : "ص";
    const timeStr = `${h12}:${clockMins}:${clockSecs} ${period}`;
    if (els.liveClock && timeStr !== lastClockText) {
      lastClockText = timeStr;
      els.liveClock.textContent = timeStr;
    }

    if (cairoDateKey !== lastDatesKey) {
      lastDatesKey = cairoDateKey;
      try {
        if (els.hijriDate && hijriFormatter) els.hijriDate.textContent = hijriFormatter.format(now);
        if (els.gregorianDate && gregorianFormatter) els.gregorianDate.textContent = gregorianFormatter.format(now);
      } catch {
        if (els.gregorianDate) {
          els.gregorianDate.textContent = now.toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo" });
        }
      }
    }

    const prayers = getCachedAdjustedPrayers(cairoDateKey);
    const nowSec = h24 * 3600 + nowMin * 60 + nowSecPart;

    let nextPrayer = null;
    let minDiff = Infinity;

    for (const p of prayers) {
      const [h, m] = p.adjustedTime.split(":").map(Number);
      let pSec = h * 3600 + m * 60;
      let diff = pSec - nowSec;
      if (diff <= 0) diff += 86400;
      if (diff < minDiff) {
        minDiff = diff;
        nextPrayer = p;
      }

      // Check once during the prayer minute, using local notifications only as a push fallback.
      if (
        Math.floor(pSec / 60) === Math.floor(nowSec / 60) &&
        state.app_settings.prayer_notif_enabled[p.key] &&
        lastNotifiedPrayerKey !== `${p.key}-${cairoDateKey}`
      ) {
        lastNotifiedPrayerKey = `${p.key}-${cairoDateKey}`;
        void triggerPrayerNotificationFallback(
          p.name,
          state.app_settings.post_prayer_adhkar_notif && p.key !== "sunrise"
        );
      }
    }

    if (nextPrayer) {
      if (els.nextPrayerName && nextPrayer.name !== lastNextPrayerName) {
        lastNextPrayerName = nextPrayer.name;
        els.nextPrayerName.textContent = nextPrayer.name;
      }
      const hrs = String(Math.floor(minDiff / 3600)).padStart(2, "0");
      const mins = String(Math.floor((minDiff % 3600) / 60)).padStart(2, "0");
      const secs = String(minDiff % 60).padStart(2, "0");
      const cdText = `${hrs}:${mins}:${secs}`;
      if (els.nextPrayerCountdown && cdText !== lastCountdownText) {
        lastCountdownText = cdText;
        els.nextPrayerCountdown.textContent = cdText;
      }
      updateHeroClockBg(nextPrayer.key);
    }

    const stripKey = `${cachedPrayerCacheKey}|${nextPrayer?.key || ""}`;
    if (stripKey !== lastStripRenderKey) {
      lastStripRenderKey = stripKey;
      renderMiniPrayerStrip(prayers, nextPrayer?.key);
    }
  }

  let currentPrayerBgKey = null;
  const PRAYER_IMAGE_EXTS = ["jpg", "png", "jpeg", "webp"];

  function updateHeroClockBg(prayerKey) {
    if (!prayerKey || prayerKey === currentPrayerBgKey) return;
    currentPrayerBgKey = prayerKey;

    const img = document.getElementById("heroClockBgImg");
    const card = document.getElementById("heroClockCard");
    if (!img) return;
    if (card) card.dataset.prayer = prayerKey;

    const cachedExt = localStorage.getItem(`fisha_prayer_ext_v2_${prayerKey}`);
    const extsToTry = cachedExt
      ? [cachedExt, ...PRAYER_IMAGE_EXTS.filter((e) => e !== cachedExt)]
      : PRAYER_IMAGE_EXTS;

    let extIndex = 0;
    const tryLoad = () => {
      if (currentPrayerBgKey !== prayerKey) return;
      if (extIndex >= extsToTry.length) {
        img.classList.remove("is-loaded");
        if (card) card.classList.remove("has-bg-image");
        img.removeAttribute("src");
        return;
      }
      const ext = extsToTry[extIndex++];
      img.dataset.currentExt = ext;
      img.classList.remove("is-loaded");
      if (card) card.classList.remove("has-bg-image");
      img.src = `./assets/prayers/${prayerKey}.${ext}`;
    };

    img.onload = () => {
      if (currentPrayerBgKey === prayerKey) {
        if (img.dataset.currentExt) {
          localStorage.setItem(`fisha_prayer_ext_v2_${prayerKey}`, img.dataset.currentExt);
        }
        img.classList.add("is-loaded");
        if (card) card.classList.add("has-bg-image");
      }
    };
    img.onerror = tryLoad;
    tryLoad();
  }

  function renderMiniPrayerStrip(prayers, nextKey) {
    const strip = getClockEls().miniPrayerStrip;
    if (!strip) return;
    strip.innerHTML = prayers
      .map(
        (p) => `
      <div class="mini-prayer-item ${p.key === nextKey ? "active" : ""}">
        <span>${p.name}</span>
        <strong>${formatTime12(p.adjustedTime)}</strong>
      </div>
    `
      )
      .join("");
  }

  function renderPrayerTimesList() {
    const prayers = getAdjustedPrayers();
    const list = document.getElementById("prayerTimesList");
    const enabledMap = state.app_settings.prayer_notif_enabled;

    list.innerHTML = prayers
      .map(
        (p) => `
      <div class="prayer-row">
        <div class="prayer-row-left">
          <i data-lucide="sun-medium"></i>
          <strong>${p.name}</strong>
        </div>
        <div class="prayer-row-right">
          <span class="prayer-time-val">${formatTime12(p.adjustedTime)}</span>
          <label class="switch" title="تفعيل التنبيه">
            <input type="checkbox" class="prayer-notif-toggle" data-key="${p.key}" ${enabledMap[p.key] ? "checked" : ""} />
            <span class="slider"></span>
          </label>
        </div>
      </div>
    `
      )
      .join("");

    list.querySelectorAll(".prayer-notif-toggle").forEach((input) => {
      input.addEventListener("change", () => {
        state.app_settings.prayer_notif_enabled[input.dataset.key] = input.checked;
        saveState();
        void savePrayerPushPreferences(true);
        showToast("تم تحديث إعدادات التنبيه", "success");
      });
    });

    document.getElementById("prayerOffsetVal").textContent = `${state.app_settings.prayer_offset_minutes} د`;
    document.getElementById("postPrayerNotifToggle").checked = Boolean(state.app_settings.post_prayer_adhkar_notif);
    refreshIcons();
  }

  function triggerLocalNotification(title, body) {
    state.notifications.unshift({
      id: "n_" + Date.now(),
      title,
      body,
      time: new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }),
    });
    saveState();
    renderNotificationsModal();

    if ("Notification" in window && Notification.permission === "granted") {
      const notif = new Notification(title, { body });
      notif.onclick = () => {
        window.focus();
        switchTab("prayers");
        switchSubTab("prayers", "adhkar");
      };
    } else {
      showToast(`${title}: ${body}`, "success");
    }
  }

  async function triggerPrayerNotificationFallback(prayerName, sendAdhkarReminder) {
    const api = window.FishaNotifications;
    if (api?.getState) {
      try {
        const pushState = await api.getState();
        if (pushState.state === "SUBSCRIBED") return;
      } catch (error) {
        console.warn("Could not check OneSignal subscription before local prayer reminder:", error);
      }
    }

    triggerLocalNotification(`حان الآن موعد صلاة ${prayerName}`, "تقبل الله طاعتكم — قرية فيشا بنا");
    if (sendAdhkarReminder) {
      setTimeout(() => {
        triggerLocalNotification(
          "تذكير بأذكار ما بعد الصلاة",
          "اضغط لفتح شاشة الأذكار والتسبيح"
        );
      }, 15 * 60 * 1000);
    }
  }

  async function savePrayerPushPreferences(showError = false) {
    const api = window.FishaNotifications;
    if (!api?.setPrayerPreferences) return;
    try {
      await api.setPrayerPreferences({
        ...state.app_settings.prayer_notif_enabled,
        adhkar: Boolean(state.app_settings.post_prayer_adhkar_notif),
      });
    } catch (error) {
      console.error("Could not sync prayer preferences with OneSignal:", error);
      if (showError) showToast("تعذر مزامنة اختيارات الصلاة مع الإشعارات", "error");
    }
  }

  function initPrayerControls() {
    void savePrayerPushPreferences();

    document.getElementById("offsetMinus").addEventListener("click", () => {
      state.app_settings.prayer_offset_minutes -= 1;
      saveState();
      renderPrayerTimesList();
      updateClockAndPrayers();
    });

    document.getElementById("offsetPlus").addEventListener("click", () => {
      state.app_settings.prayer_offset_minutes += 1;
      saveState();
      renderPrayerTimesList();
      updateClockAndPrayers();
    });

    document.getElementById("postPrayerNotifToggle").addEventListener("change", (e) => {
      state.app_settings.post_prayer_adhkar_notif = e.target.checked;
      saveState();
      void savePrayerPushPreferences(true);
    });

    document.getElementById("enableNotifBtn").addEventListener("click", async () => {
      renderPushPreferencesModal();
      document.getElementById("notificationsModal").classList.remove("hidden");
    });

    document.getElementById("testAdhkarNotifBtn").addEventListener("click", () => {
      triggerLocalNotification("تذكير بأذكار ما بعد الصلاة", "اضغط هنا لقراءة أذكار ما بعد الصلاة");
      switchTab("prayers");
      switchSubTab("prayers", "adhkar");
    });
  }

  // ==================== ADHKAR & TASBEEH ====================
  function renderAdhkar() {
    const items = state.adhkar[currentAdhkarCat] || [];
    const list = document.getElementById("adhkarList");

    list.innerHTML = items
      .map((item) => {
        const current = adhkarCounts[item.id] || 0;
        const done = current >= item.target;
        return `
        <div class="glass-card dhikr-card ${done ? "done" : ""}">
          <p class="dhikr-text">${item.text}</p>
          <div class="dhikr-footer">
            <button class="tasbeeh-btn" data-id="${item.id}" data-target="${item.target}">
              <i data-lucide="${done ? "check-check" : "fingerprint"}"></i>
              <span>${current} / ${item.target}</span>
            </button>
            <div class="dhikr-actions">
              <button class="btn-mini-icon copy-dhikr" data-text="${item.text.replace(/"/g, "&quot;")}" title="نسخ">
                <i data-lucide="copy"></i>
              </button>
              <button class="btn-mini-icon reset-dhikr" data-id="${item.id}" title="إعادة">
                <i data-lucide="rotate-ccw"></i>
              </button>
            </div>
          </div>
        </div>
      `;
      })
      .join("");

    list.querySelectorAll(".tasbeeh-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.id;
        const target = Number(btn.dataset.target);
        const cur = adhkarCounts[id] || 0;
        if (cur < target) {
          adhkarCounts[id] = cur + 1;
          if (navigator.vibrate) navigator.vibrate(25);
          renderAdhkar();
        }
      });
    });

    list.querySelectorAll(".reset-dhikr").forEach((btn) => {
      btn.addEventListener("click", () => {
        adhkarCounts[btn.dataset.id] = 0;
        renderAdhkar();
      });
    });

    list.querySelectorAll(".copy-dhikr").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigator.clipboard?.writeText(btn.dataset.text);
        showToast("تم نسخ الذكر", "success");
      });
    });

    refreshIcons();
  }

  function initAdhkarChips() {
    document.querySelectorAll("#adhkarCategoryChips .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#adhkarCategoryChips .chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        currentAdhkarCat = chip.dataset.cat;
        renderAdhkar();
      });
    });
  }

  // ==================== AMBULANCE ====================
  function renderAmbulance() {
    const units = DEFAULT_APP_DATA.ambulance_status.units;
    const isAvailable = Boolean(ambulanceStatus.is_available);
    const noteText = (ambulanceStatus.note || "").trim();
    const card = document.getElementById("ambulanceCard");
    const homeBadge = document.getElementById("homeAmbulanceBadge");

    if (homeBadge) {
      homeBadge.textContent = isAvailable ? "متاحة الآن" : "غير متاحة حاليًا";
      homeBadge.className = `status-mini ${isAvailable ? "available" : "busy"}`;
    }

    card.innerHTML = `
      <div class="status-pill-lg ${isAvailable ? "available" : "busy"}">
        <span class="pulse-dot"></span>
        ${isAvailable ? "الإسعاف متاحة الآن" : "الإسعاف غير متاحة حاليًا"}
      </div>
      <h3>إسعاف قرية فيشا بنا</h3>
      ${noteText ? `<div class="amb-note-box">${noteText}</div>` : ""}
      <div class="ambulance-numbers">
        ${units
        .map(
          (u) => `
          <div class="amb-call-row">
            <div>
              <strong>${u.label}</strong>
              <div style="font-size:0.8rem;color:var(--text-muted)" dir="ltr">${u.phone}</div>
            </div>
            <a href="tel:${u.phone.replace(/\s+/g, "")}"><i data-lucide="phone"></i> اتصال</a>
          </div>
        `
        )
        .join("")}
      </div>
    `;
    refreshIcons();
  }

  // ==================== EMERGENCY NUMBERS (JSON + OFFLINE CACHE) ====================
  const EMERGENCY_NUMBERS_KEY = "fisha_emergency_numbers_v1";
  const DEFAULT_EMERGENCY_NUMBERS = [
    { id: "ambulance", name: "الإسعاف", number: "123", icon: "ambulance", accent: "sky" },
    { id: "police", name: "شرطة النجدة", number: "122", icon: "shield-alert", accent: "blue" },
    { id: "fire", name: "المطافئ (الحماية المدنية)", number: "180", icon: "flame", accent: "teal" },
    { id: "traffic", name: "مرور مصر (الاستغاثة والطرق)", number: "01221110000", icon: "car", accent: "cyan" },
  ];

  function getCachedEmergencyNumbers() {
    try {
      const saved = localStorage.getItem(EMERGENCY_NUMBERS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_EMERGENCY_NUMBERS;
  }

  function renderEmergencyNumbers(items) {
    const grid = document.getElementById("emergencyNumbersGrid");
    if (!grid) return;

    const list = Array.isArray(items) && items.length ? items : DEFAULT_EMERGENCY_NUMBERS;
    grid.innerHTML = list
      .map((item) => {
        const safeName = escapeHtml(item.name || "");
        const safeNumber = escapeHtml(item.number || "");
        const telNumber = String(item.number || "").replace(/[^\d+]/g, "");
        const safeIcon = escapeHtml(item.icon || "phone-call");
        const safeAccent = escapeHtml(item.accent || "sky");
        const isLong = telNumber.length > 5;

        return `
      <article class="emergency-card accent-${safeAccent}">
        <div class="emergency-card-top">
          <div class="emergency-card-icon" aria-hidden="true">
            <i data-lucide="${safeIcon}"></i>
          </div>
          <h4 class="emergency-card-name">${safeName}</h4>
        </div>
        <div class="emergency-card-number${isLong ? " is-long" : ""}" dir="ltr">${safeNumber}</div>
        <div class="emergency-card-actions">
          <a href="tel:${telNumber}" class="emergency-call-btn" aria-label="اتصال بـ ${safeName}">
            <i data-lucide="phone-call"></i>
            <span>اتصال</span>
          </a>
          <button type="button" class="emergency-copy-btn" data-number="${telNumber}" data-name="${safeName}" aria-label="نسخ رقم ${safeName}">
            <i data-lucide="copy"></i>
            <span>نسخ</span>
          </button>
        </div>
      </article>
    `;
      })
      .join("");

    grid.querySelectorAll(".emergency-copy-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const num = btn.dataset.number || "";
        const name = btn.dataset.name || "الطوارئ";
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            await navigator.clipboard.writeText(num);
          } else {
            const temp = document.createElement("textarea");
            temp.value = num;
            temp.style.position = "fixed";
            temp.style.opacity = "0";
            document.body.appendChild(temp);
            temp.select();
            document.execCommand("copy");
            temp.remove();
          }
          showToast(`تم نسخ رقم ${name}: ${num}`, "success");
        } catch {
          showToast(`الرقم: ${num}`, "info");
        }
      });
    });

    refreshIcons();
  }

  async function initEmergencyNumbers() {
    // Render immediately from localStorage or built-in defaults (instant offline availability)
    renderEmergencyNumbers(getCachedEmergencyNumbers());

    // Refresh from standalone JSON data file when available
    try {
      const res = await fetch("./data/emergency-numbers.json");
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data) && data.length) {
        try {
          localStorage.setItem(EMERGENCY_NUMBERS_KEY, JSON.stringify(data));
        } catch {
          // ignore storage quota errors
        }
        renderEmergencyNumbers(data);
      }
    } catch {
      // Offline: keep cached/default numbers displayed seamlessly
    }
  }

  // ==================== BLOOD DONORS (SUPABASE) ====================
  const MY_DONOR_IDS_KEY = "fisha_my_donor_ids";
  const BLOOD_AGE_RANGES = [
    { key: "u20", label: "أقل من 20", min: 0, max: 19 },
    { key: "20s", label: "20 - 29", min: 20, max: 29 },
    { key: "30s", label: "30 - 39", min: 30, max: 39 },
    { key: "40s", label: "40 - 49", min: 40, max: 49 },
    { key: "50s", label: "50 - 59", min: 50, max: 59 },
    { key: "60p", label: "60 فأكثر", min: 60, max: 150 },
  ];

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getMyDonorIds() {
    try {
      const raw = localStorage.getItem(MY_DONOR_IDS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch {
      return new Set();
    }
  }

  function saveMyDonorIds(idSet) {
    try {
      localStorage.setItem(MY_DONOR_IDS_KEY, JSON.stringify([...idSet]));
    } catch {
      // ignore storage errors
    }
  }

  function addMyDonorId(id) {
    if (id === undefined || id === null || id === "") return;
    const ids = getMyDonorIds();
    ids.add(String(id));
    saveMyDonorIds(ids);
  }

  function removeMyDonorId(id) {
    if (id === undefined || id === null || id === "") return;
    const ids = getMyDonorIds();
    if (ids.delete(String(id))) {
      saveMyDonorIds(ids);
    }
  }

  function isMyDonor(donor) {
    if (!donor || donor.id === undefined || donor.id === null) return false;
    return getMyDonorIds().has(String(donor.id));
  }

  function isRealDbId(id) {
    return id !== undefined && id !== null && id !== "" && !String(id).startsWith("csv_");
  }

  function normalizeBloodType(val) {
    return String(val || "").replace(/\s+/g, "").toUpperCase();
  }

  function computeBloodStats(donors) {
    const list = Array.isArray(donors) ? donors : [];
    const total = list.length;
    const buckets = BLOOD_AGE_RANGES.map((r) => ({ ...r, count: 0, pct: 0 }));
    let withAge = 0;

    for (const d of list) {
      const ageNum = Number(d.age);
      if (!Number.isFinite(ageNum) || ageNum <= 0 || ageNum > 120) continue;
      withAge += 1;
      const bucket = buckets.find((b) => ageNum >= b.min && ageNum <= b.max);
      if (bucket) bucket.count += 1;
    }

    const maxCount = Math.max(0, ...buckets.map((b) => b.count));
    const nonZeroCounts = buckets.filter((b) => b.count > 0).map((b) => b.count);
    const minNonZeroCount = nonZeroCounts.length > 0 ? Math.min(...nonZeroCounts) : 0;
    const zeroBuckets = buckets.filter((b) => b.count === 0);

    for (const b of buckets) {
      b.pct = withAge > 0 ? Math.round((b.count / withAge) * 100) : 0;
      b.barWidth = maxCount > 0 ? Math.round((b.count / maxCount) * 100) : 0;
      b.isMost = maxCount > 0 && b.count === maxCount;
      b.isLeast = withAge > 0 && b.count === minNonZeroCount && b.count < maxCount;
    }

    const mostBuckets = maxCount > 0 ? buckets.filter((b) => b.count === maxCount) : [];
    const leastBuckets =
      nonZeroCounts.length > 1
        ? buckets.filter((b) => b.count === minNonZeroCount)
        : nonZeroCounts.length === 1 && zeroBuckets.length > 0
          ? []
          : [];

    return {
      total,
      withAge,
      withoutAge: total - withAge,
      buckets,
      mostBuckets,
      leastBuckets,
      zeroBuckets,
      maxCount,
      minNonZeroCount,
    };
  }

  function renderBloodStats(containerId) {
    const wrap = document.getElementById(containerId);
    if (!wrap) return;

    const stats = computeBloodStats(state.blood_donors);
    if (stats.total === 0) {
      wrap.innerHTML = `
        <div class="blood-stats-grid">
          <div class="blood-stat-box total">
            <span class="blood-stat-label">إجمالي المتبرعين</span>
            <strong class="blood-stat-val">0</strong>
          </div>
          <div class="blood-stat-box most">
            <span class="blood-stat-label">الأكثر تواجدًا</span>
            <strong class="blood-stat-val sm">--</strong>
          </div>
          <div class="blood-stat-box least">
            <span class="blood-stat-label">الأقل تواجدًا</span>
            <strong class="blood-stat-val sm">--</strong>
          </div>
        </div>
      `;
      return;
    }

    const mostText = stats.mostBuckets.length
      ? stats.mostBuckets.map((b) => b.label).join(" • ")
      : "--";
    const mostSub = stats.mostBuckets.length
      ? `${stats.maxCount} متبرع (${stats.mostBuckets[0].pct}%)`
      : "لا توجد أعمار مسجلة";

    let leastText = "--";
    let leastSub = "لا توجد أعمار مسجلة";
    if (stats.withAge > 0) {
      if (stats.leastBuckets.length > 0) {
        leastText = stats.leastBuckets.map((b) => b.label).join(" • ");
        leastSub = `${stats.minNonZeroCount} متبرع (${stats.leastBuckets[0].pct}%)`;
      } else if (stats.zeroBuckets.length > 0) {
        leastText = "لا يوجد متبرعون في فئات أخرى";
        leastSub = "0 متبرع";
      } else {
        leastText = "توزيع متساوٍ";
        leastSub = `${stats.maxCount} في كل فئة`;
      }
    }

    const emptyRangeNames = stats.zeroBuckets.map((b) => b.label).join("، ");
    const barsHtml = stats.buckets
      .map((b) => {
        const tagHtml = b.isMost
          ? `<span class="age-bar-tag most">الأكثر</span>`
          : b.isLeast
            ? `<span class="age-bar-tag least">الأقل</span>`
            : b.count === 0 && stats.withAge > 0
              ? `<span class="age-bar-tag empty">لا يوجد</span>`
              : "";
        const fillCls = b.isMost ? "most" : b.isLeast ? "least" : b.count === 0 ? "empty" : "";
        return `
          <div class="age-bar-row">
            <div class="age-bar-label">
              <span>${b.label}</span>
              ${tagHtml}
            </div>
            <div class="age-bar-track">
              <div class="age-bar-fill ${fillCls}" style="width: ${b.count > 0 ? Math.max(8, b.barWidth) : 0}%"></div>
            </div>
            <span class="age-bar-count">${b.count}${stats.withAge > 0 ? ` <small>(${b.pct}%)</small>` : ""}</span>
          </div>
        `;
      })
      .join("");

    wrap.innerHTML = `
      <div class="blood-stats-grid">
        <div class="blood-stat-box total">
          <span class="blood-stat-label">إجمالي المتبرعين</span>
          <strong class="blood-stat-val">${stats.total}</strong>
          <small class="blood-stat-sub">${stats.withoutAge > 0 ? `${stats.withoutAge} بدون عمر محدد` : "متبرع مسجل"}</small>
        </div>
        <div class="blood-stat-box most">
          <span class="blood-stat-label">الأكثر تواجدًا</span>
          <strong class="blood-stat-val sm">${mostText}</strong>
          <small class="blood-stat-sub">${mostSub}</small>
        </div>
        <div class="blood-stat-box least">
          <span class="blood-stat-label">الأقل تواجدًا</span>
          <strong class="blood-stat-val sm">${leastText}</strong>
          <small class="blood-stat-sub">${leastSub}</small>
        </div>
      </div>
      ${stats.withAge > 0
        ? `<div class="age-distribution-box">
              <div class="age-dist-title">
                <span>توزيع الفئات العمرية</span>
                ${emptyRangeNames ? `<small>فئات بلا متبرعين: ${emptyRangeNames}</small>` : ""}
              </div>
              <div class="age-bars-list">${barsHtml}</div>
            </div>`
        : ""
      }
    `;
  }

  function openUserBloodForm(donorToEdit = null) {
    const wrap = document.getElementById("userBloodFormWrap");
    const title = document.getElementById("userBloodFormTitle");
    const hint = document.getElementById("userBloodFormHint");
    const submitBtn = document.getElementById("userBloodSubmitBtn");
    const cancelBtn = document.getElementById("userBloodCancelEditBtn");
    if (!wrap) return;

    wrap.classList.remove("hidden");

    if (donorToEdit) {
      editingUserBloodId = donorToEdit.id;
      document.getElementById("userBloodName").value = donorToEdit.name || "";
      document.getElementById("userBloodAge").value = donorToEdit.age || "";
      document.getElementById("userBloodType").value = normalizeBloodType(donorToEdit.blood_type);
      document.getElementById("userBloodPhone").value = donorToEdit.phone || "";
      if (title) title.innerHTML = `<i data-lucide="pencil"></i> تعديل بيانات المتبرع`;
      if (hint) hint.textContent = "أي تعديل هنا يتم تحديثه مباشرة في جدول المتبرعين الرئيسي.";
      if (submitBtn) submitBtn.innerHTML = `<i data-lucide="save"></i> حفظ التعديل`;
      if (cancelBtn) cancelBtn.classList.remove("hidden");
    } else {
      editingUserBloodId = null;
      document.getElementById("userBloodForm")?.reset();
      if (title) title.innerHTML = `<i data-lucide="user-plus"></i> تسجيل متبرع جديد`;
      if (hint) {
        hint.textContent =
          "يمكنك تسجيل نفسك أو أفراد عائلتك (والدك، أخيك...) واحدًا تلو الآخر. يمكنك تعديل أو حذف الأسماء التي أضفتها فقط.";
      }
      if (submitBtn) submitBtn.innerHTML = `<i data-lucide="plus-circle"></i> إضافة للقائمة`;
      if (cancelBtn) cancelBtn.classList.add("hidden");
    }

    refreshIcons();
    wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function closeUserBloodForm() {
    editingUserBloodId = null;
    document.getElementById("userBloodForm")?.reset();
    document.getElementById("userBloodFormWrap")?.classList.add("hidden");
  }

  function renderBloodDonors() {
    renderBloodStats("bloodStatsPanel");

    const myIds = getMyDonorIds();
    const myCount = state.blood_donors.filter((d) => myIds.has(String(d.id))).length;
    const myCountBadge = document.getElementById("myDonorsCountBadge");
    if (myCountBadge) myCountBadge.textContent = myCount;

    const query = (document.getElementById("bloodSearchInput")?.value || "").trim().toLowerCase();
    const filtered = state.blood_donors.filter((d) => {
      const displayName = (d.name || "").toLowerCase();
      const normType = normalizeBloodType(d.blood_type);
      const scopeMatch = currentBloodScope !== "mine" || myIds.has(String(d.id));
      const typeMatch = currentBloodFilter === "ALL" || normType === normalizeBloodType(currentBloodFilter);
      const nameMatch = !query || displayName.includes(query);
      return scopeMatch && typeMatch && nameMatch;
    });

    const list = document.getElementById("bloodDonorsList");
    if (!filtered.length) {
      list.innerHTML =
        currentBloodScope === "mine"
          ? `<p class="helper-text">لم تقم بإضافة أي أسماء بعد. اضغط على "إضافة متبرع" لإضافة اسمك أو أحد أفراد أسرتك.</p>`
          : `<p class="helper-text">لا يوجد متبرعون مطابقون للبحث أو الفصيلة حاليًا.</p>`;
      return;
    }

    list.innerHTML = filtered
      .map((d) => {
        const displayName = escapeHtml(d.name || "");
        const normType = escapeHtml(normalizeBloodType(d.blood_type));
        const safePhone = escapeHtml(d.phone || "");
        const telPhone = String(d.phone || "").replace(/[^\d+]/g, "");
        const mine = myIds.has(String(d.id));
        const canModify = isRealDbId(d.id) && mine;
        const metaParts = [];
        if (d.age) metaParts.push(`${escapeHtml(d.age)} سنة`);
        if (d.phone) metaParts.push(safePhone);
        const metaText = metaParts.length ? metaParts.join(" • ") : "متبرع بالدم";
        return `
      <div class="directory-item donor-card${mine ? " is-mine" : ""}">
        <div class="donor-card-top">
          <div class="dir-main">
            <div class="donor-name-row">
              <strong>${displayName}</strong>
              ${mine ? `<span class="donor-mine-pill">إضافتك</span>` : ""}
            </div>
            <span>${metaText}</span>
          </div>
          <div class="dir-actions">
            <span class="blood-badge">${normType}</span>
            ${telPhone ? `<a href="tel:${telPhone}" class="action-circle call" title="اتصال"><i data-lucide="phone"></i></a>` : ""}
          </div>
        </div>
        ${canModify
            ? `<div class="donor-owner-actions">
                <button type="button" class="btn-icon-edit user-edit-donor-btn" data-id="${escapeHtml(d.id)}" title="تعديل">
                  <i data-lucide="pencil"></i> تعديل
                </button>
                <button type="button" class="btn-icon-delete user-delete-donor-btn" data-id="${escapeHtml(d.id)}" title="حذف">
                  <i data-lucide="trash-2"></i> حذف
                </button>
              </div>`
            : ""
          }
      </div>
    `;
      })
      .join("");

    list.querySelectorAll(".user-edit-donor-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = state.blood_donors.find((item) => String(item.id) === String(btn.dataset.id));
        if (!d) return;
        if (!isMyDonor(d)) {
          showToast("يمكنك تعديل الأسماء التي أضفتها فقط", "error");
          return;
        }
        openUserBloodForm(d);
      });
    });

    list.querySelectorAll(".user-delete-donor-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const targetId = btn.dataset.id;
        const d = state.blood_donors.find((item) => String(item.id) === String(targetId));
        if (!d || !isMyDonor(d)) {
          showToast("يمكنك حذف الأسماء التي أضفتها فقط", "error");
          return;
        }
        if (!window.confirm(`هل أنت متأكد من حذف "${d.name || "هذا المتبرع"}"؟`)) return;

        const sb = getSb();
        if (!sb) return;

        const { data, error } = await sb.from("blood_donors").delete().eq("id", targetId).select();
        if (error) {
          showToast("تعذر حذف المتبرع: " + error.message, "error");
          return;
        }
        if (!data || !data.length) {
          showToast("لم يُسمح بحذف هذا السجل من قاعدة البيانات. يرجى مراجعة صلاحيات الجدول (RLS).", "error");
          return;
        }

        removeMyDonorId(targetId);
        if (String(editingUserBloodId) === String(targetId)) {
          closeUserBloodForm();
        }
        showToast("تم حذف المتبرع من القائمة بنجاح", "success");
        await loadSupabaseTables();
      });
    });

    refreshIcons();
  }

  function initBloodFilter() {
    const searchInput = document.getElementById("bloodSearchInput");
    if (searchInput) searchInput.addEventListener("input", debounce(renderBloodDonors, 120));

    document.querySelectorAll("#bloodFilterGrid .blood-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#bloodFilterGrid .blood-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        currentBloodFilter = chip.dataset.blood;
        renderBloodDonors();
      });
    });

    document.querySelectorAll("#bloodScopeTabs .scope-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#bloodScopeTabs .scope-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        currentBloodScope = chip.dataset.scope || "all";
        renderBloodDonors();
      });
    });

    document.getElementById("toggleUserBloodFormBtn")?.addEventListener("click", () => {
      const wrap = document.getElementById("userBloodFormWrap");
      if (wrap && !wrap.classList.contains("hidden") && !editingUserBloodId) {
        closeUserBloodForm();
      } else {
        openUserBloodForm(null);
      }
    });

    document.getElementById("closeUserBloodFormBtn")?.addEventListener("click", closeUserBloodForm);
    document.getElementById("userBloodCancelEditBtn")?.addEventListener("click", closeUserBloodForm);

    document.getElementById("userBloodForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const sb = getSb();
      if (!sb) {
        showToast("تعذر الاتصال بقاعدة البيانات حاليًا", "error");
        return;
      }

      const nameVal = document.getElementById("userBloodName").value.trim();
      const ageVal = document.getElementById("userBloodAge").value.trim();
      const typeVal = normalizeBloodType(document.getElementById("userBloodType").value);
      const phoneVal = document.getElementById("userBloodPhone").value.trim();

      if (!nameVal || !typeVal || !phoneVal) {
        showToast("يرجى إدخال الاسم والفصيلة ورقم التليفون", "error");
        return;
      }

      const payload = {
        name: nameVal,
        age: ageVal ? Number(ageVal) : null,
        blood_type: typeVal,
        phone: phoneVal,
      };

      const submitBtn = document.getElementById("userBloodSubmitBtn");
      if (submitBtn) submitBtn.disabled = true;

      try {
        if (editingUserBloodId) {
          const target = state.blood_donors.find((item) => String(item.id) === String(editingUserBloodId));
          if (!target || !isMyDonor(target)) {
            showToast("يمكنك تعديل الأسماء التي أضفتها فقط", "error");
            return;
          }

          const { data, error } = await sb
            .from("blood_donors")
            .update(payload)
            .eq("id", editingUserBloodId)
            .select();

          if (error) {
            showToast("تعذر تحديث البيانات: " + error.message, "error");
            return;
          }
          if (!data || !data.length) {
            showToast("لم يتم تعديل السجل في قاعدة البيانات. يرجى مراجعة صلاحيات الجدول (RLS).", "error");
            return;
          }

          showToast("تم تحديث بيانات المتبرع في القائمة بنجاح", "success");
          closeUserBloodForm();
          await loadSupabaseTables();
        } else {
          const { data, error } = await sb
            .from("blood_donors")
            .insert(payload)
            .select()
            .single();

          if (error) {
            showToast("تعذر إضافة المتبرع: " + error.message, "error");
            return;
          }

          if (data && data.id !== undefined && data.id !== null) {
            addMyDonorId(data.id);
          }

          document.getElementById("userBloodForm")?.reset();
          const hint = document.getElementById("userBloodFormHint");
          if (hint) {
            hint.textContent = "تمت الإضافة بنجاح! يمكنك الآن إضافة اسم آخر (مثل والدك أو أخيك) مباشرة.";
          }
          showToast("تمت إضافة المتبرع بنجاح! يمكنك إضافة اسم آخر.", "success");
          await loadSupabaseTables();
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // ==================== PHARMACIES (SUPABASE + CSV FALLBACK) ====================
  function formatTime12h(timeStr) {
    if (timeStr === null || timeStr === undefined) return "غير محدد";
    const cleaned = String(timeStr).trim();
    if (!cleaned) return "غير محدد";
    const parts = cleaned.split(":");
    const h = Number(parts[0]);
    if (!Number.isFinite(h) || h < 0 || h > 23) return "غير محدد";
    const m = parts[1] !== undefined && parts[1] !== "" ? Number(parts[1]) : 0;
    if (!Number.isFinite(m) || m < 0 || m > 59) return "غير محدد";
    const period = h >= 12 ? "م" : "ص";
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, "0")} ${period}`;
  }

  function parseTimeToMinutes(timeStr) {
    if (!timeStr) return null;
    const parts = String(timeStr).trim().split(":");
    if (parts.length < 2) return null;
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  }

  function getPharmacyStatus(p) {
    const is24h = p.is_24h === true || p.is_24h === "true";
    if (is24h) {
      return { label: "مفتوح 24 ساعة", isOpen: true, is24h: true };
    }
    const openMin = parseTimeToMinutes(p.open_time);
    const closeMin = parseTimeToMinutes(p.close_time);
    if (openMin === null || closeMin === null) {
      return { label: "غير محدد", isOpen: null, is24h: false };
    }
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    let isOpen = false;
    if (openMin < closeMin) {
      isOpen = nowMin >= openMin && nowMin < closeMin;
    } else if (openMin > closeMin) {
      isOpen = nowMin >= openMin || nowMin < closeMin;
    } else {
      isOpen = true;
    }
    return { label: isOpen ? "مفتوح" : "مغلق", isOpen, is24h: false };
  }

  function renderPharmacies() {
    const list = document.getElementById("pharmaciesList");
    if (!state.pharmacies.length) {
      list.innerHTML = `<p class="helper-text">لا توجد صيدليات مضافة بعد.</p>`;
      return;
    }

    list.innerHTML = state.pharmacies
      .map((p) => {
        const status = getPharmacyStatus(p);
        const statusClass =
          status.isOpen === true ? "open" : status.isOpen === false ? "closed" : "";
        const statusBadge = statusClass
          ? `<span class="pharmacy-status-pill ${statusClass}">${status.label}</span>`
          : "";

        const openFormatted = formatTime12h(p.open_time);
        const closeFormatted = formatTime12h(p.close_time);
        const hasValidHours = openFormatted !== "غير محدد" && closeFormatted !== "غير محدد";

        const hoursText = status.is24h
          ? ""
          : hasValidHours
            ? `من ${openFormatted} إلى ${closeFormatted}`
            : "المواعيد غير محددة";

        const cleanAddress = typeof p.address === "string" ? p.address.trim() : "";

        return `
      <div class="directory-item pharmacy-item">
        <div class="dir-main">
          <div class="pharmacy-header">
            <strong>${p.name}</strong>
            ${statusBadge}
          </div>
          <div class="pharmacy-meta">
            ${cleanAddress ? `<span>${cleanAddress}</span>` : ""}
            ${hoursText ? `<span>${hoursText}</span>` : ""}
          </div>
        </div>
        <div class="dir-actions">
          ${p.phone ? `<a href="tel:${p.phone}" class="action-circle call" title="اتصال بالدكتور"><i data-lucide="phone"></i></a>` : ""}
        </div>
      </div>
    `;
      })
      .join("");
    refreshIcons();
  }

  // ==================== FARES (SUPABASE) ====================
  function renderFares() {
    const tbody = document.getElementById("faresTableBody");
    if (!state.fares.length) {
      tbody.innerHTML = `<tr><td colspan="3" style="text-align:center;color:var(--text-muted)">لا توجد بيانات أجرة حاليًا.</td></tr>`;
      document.getElementById("faresLastUpdated").textContent = "--";
      return;
    }

    tbody.innerHTML = state.fares
      .map((f) => {
        const fromVal = f.from_location || f.origin || f.from_place || "فيشا بنا";
        const toVal = f.to_location || f.destination || f.to_place || "";
        return `
      <tr>
        <td>${fromVal}</td>
        <td>${toVal}</td>
        <td><span class="price-tag">${f.price}</span></td>
      </tr>
    `;
      })
      .join("");

    const latestDate = state.fares[0]?.updated_at || "--";
    document.getElementById("faresLastUpdated").textContent = latestDate;
  }

  // ==================== WORKERS ====================
  function renderWorkers() {
    const query = (document.getElementById("workerSearchInput").value || "").trim().toLowerCase();
    const filtered = state.workers.filter((w) => {
      const prof = (w.profession || "").trim();
      const catMatch = currentWorkerCat === "ALL" || prof === currentWorkerCat;
      const textMatch =
        !query ||
        (w.name && w.name.toLowerCase().includes(query)) ||
        prof.toLowerCase().includes(query) ||
        (w.notes && w.notes.toLowerCase().includes(query));
      return catMatch && textMatch;
    });

    const isAdmin = currentUserRole === "admin";
    const list = document.getElementById("workersList");
    if (!filtered.length) {
      list.innerHTML = `<p class="helper-text">لا توجد بيانات للعرض</p>`;
      return;
    }

    list.innerHTML = filtered
      .map(
        (w) => {
          const hasValidId = w.id !== undefined && w.id !== null && !String(w.id).startsWith("csv_");
          return `
      <div class="directory-item">
        <div class="dir-main">
          <strong>${w.name}</strong>
          <span>${w.profession || ""}${w.notes ? " • " + w.notes : ""}</span>
        </div>
        <div class="dir-actions">
          <a href="tel:${w.phone}" class="action-circle call" title="اتصال"><i data-lucide="phone"></i></a>
          <a href="https://wa.me/2${w.phone}" target="_blank" rel="noopener" class="action-circle wa" title="واتساب"><i data-lucide="message-circle"></i></a>
          ${isAdmin && hasValidId
              ? `<button type="button" class="btn-icon-edit user-edit-worker-btn" data-id="${w.id}" title="تعديل"><i data-lucide="pencil"></i> تعديل</button>
                 <button type="button" class="btn-icon-delete user-delete-worker-btn" data-id="${w.id}" title="حذف"><i data-lucide="trash-2"></i> حذف</button>`
              : ""
            }
        </div>
      </div>
    `;
        }
      )
      .join("");

    if (isAdmin) {
      list.querySelectorAll(".user-edit-worker-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const w = state.workers.find((item) => String(item.id) === String(btn.dataset.id));
          if (!w) return;
          openAdminWorkersTab(w);
        });
      });

      list.querySelectorAll(".user-delete-worker-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const targetId = btn.dataset.id;
          if (!targetId || String(targetId).startsWith("csv_")) return;
          if (!window.confirm("هل أنت متأكد من حذف هذا العامل؟")) return;
          const sb = getSb();
          if (!sb) return;
          const { error } = await sb.from("workers").delete().eq("id", targetId);
          if (error) {
            showToast("تعذر حذف العامل: " + error.message, "error");
            return;
          }
          await offerDeletePushNotification(
            "services",
            "تحديث خدمات القرية",
            "تم حذف بيانات عامل أو مهني من الموقع.",
            "تم حذف العامل بنجاح"
          );
          await loadSupabaseTables();
        });
      });
    }

    refreshIcons();
  }

  function initWorkersFilter() {
    document.getElementById("workerSearchInput").addEventListener("input", debounce(renderWorkers, 120));
    document.querySelectorAll("#workerCategoryChips .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#workerCategoryChips .chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        currentWorkerCat = chip.dataset.cat;
        renderWorkers();
      });
    });
  }

  // ==================== COPY BUTTONS ====================
  function initCopyButtons() {
    document.querySelectorAll(".btn-copy").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = document.getElementById(btn.dataset.copyTarget);
        if (target) {
          navigator.clipboard?.writeText(target.textContent.trim());
          showToast("تم النسخ بنجاح", "success");
        }
      });
    });
  }

  // ==================== MODALS & ADMIN PANEL ====================
  function renderNotificationsModal() {
    const list = document.getElementById("notificationsList");
    if (!list) return;
    if (!state.notifications.length) {
      list.innerHTML = `<p class="helper-text">لا توجد إشعارات جديدة.</p>`;
      return;
    }
    list.innerHTML = state.notifications
      .slice(0, 15)
      .map(
        (n) => `
      <div class="directory-item">
        <div class="dir-main">
          <strong>${n.title}</strong>
          <span>${n.body}</span>
        </div>
        <small style="color:var(--text-soft);font-size:0.72rem">${n.time}</small>
      </div>
    `
      )
      .join("");
  }

  // ==================== SUPABASE AUTH & DATA ====================
  function getSb() {
    return window.supabaseClient || null;
  }

  function updateAuthUI() {
    const isLoggedIn = Boolean(currentUser);
    const isAdmin = currentUserRole === "admin";

    const authBtn = document.getElementById("authBtn");
    const headerLogoutBtn = document.getElementById("headerLogoutBtn");
    const headerAdminBtn = document.getElementById("headerAdminBtn");
    const adminEntryCard = document.getElementById("adminEntryCard");
    const statusTitle = document.getElementById("accountStatusTitle");
    const statusSub = document.getElementById("accountStatusSub");
    const roleBadge = document.getElementById("accountRoleBadge");
    const loginBtn = document.getElementById("accountLoginBtn");
    const logoutBtn = document.getElementById("accountLogoutBtn");

    if (authBtn) {
      authBtn.classList.toggle("logged-in", isLoggedIn);
      authBtn.title = isLoggedIn ? `حسابي (${currentUser.email})` : "تسجيل الدخول";
    }
    const workersAddBtn = document.getElementById("workersAdminAddBtn");
    if (workersAddBtn) {
      workersAddBtn.classList.toggle("hidden", !isAdmin);
    }
    const viewsBadge = document.getElementById("adminViewsBadge");
    if (viewsBadge) {
      viewsBadge.classList.toggle("hidden", !isAdmin);
    }
    renderWorkers();
    renderBloodDonors();

    // Strictly hide admin controls for non-admins (User View only)
    if (headerAdminBtn) headerAdminBtn.classList.toggle("hidden", !isAdmin);
    if (adminEntryCard) adminEntryCard.classList.toggle("hidden", !isAdmin);

    if (isAdmin) {
      renderAdminFaresCrud();
      renderAdminBloodCrud();
      renderAdminPharmaciesCrud();
      renderAdminWorkersCrud();
      renderAdminAnnouncement();
      renderAdminAmbulance();
    } else {
      const adminTab = document.getElementById("tab-admin");
      if (adminTab && adminTab.classList.contains("active")) {
        switchTab("home");
      }
    }

    if (isLoggedIn) {
      const displayName =
        currentProfile?.full_name ||
        currentUser.user_metadata?.full_name ||
        currentUser.email ||
        "مستخدم مسجل";
      const displayEmail = currentUser.email || "";
      statusTitle.textContent = displayName;
      statusSub.textContent = isAdmin
        ? `وضع المشرف (Admin View)${displayEmail ? " • " + displayEmail : ""}`
        : `وضع المستخدم (User View)${displayEmail ? " • " + displayEmail : ""}`;
      roleBadge.textContent = isAdmin ? "مشرف (Admin)" : "مستخدم";
      roleBadge.className = `role-badge ${isAdmin ? "admin" : "user"}`;
      loginBtn.classList.add("hidden");
      logoutBtn.classList.remove("hidden");
      const sbLabel = document.getElementById("sidebarAuthLabel");
      const sbSub = document.getElementById("sidebarAuthSub");
      if (sbLabel) sbLabel.textContent = displayName;
      if (sbSub) sbSub.textContent = isAdmin ? "حساب مشرف (Admin)" : "عرض بيانات الحساب";
    } else {
      statusTitle.textContent = "تسجيل الدخول / إنشاء حساب";
      statusSub.textContent = "سجّل بالبريد الإلكتروني وكلمة السر لحفظ بياناتك ومتابعة خدماتك";
      roleBadge.classList.add("hidden");
      loginBtn.classList.remove("hidden");
      logoutBtn.classList.add("hidden");
      const sbLabel = document.getElementById("sidebarAuthLabel");
      const sbSub = document.getElementById("sidebarAuthSub");
      if (sbLabel) sbLabel.textContent = "تسجيل الدخول / الحساب";
      if (sbSub) sbSub.textContent = "الدخول بالبريد الإلكتروني وكلمة السر";
    }
  }

  function normalizeEgyptPhone(raw) {
    if (!raw) return "";
    const western = String(raw)
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
      .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d));
    let digits = western.replace(/[^\d]/g, "");
    if (digits.startsWith("0020")) digits = digits.slice(2);
    if (digits.startsWith("01") && digits.length === 11) digits = "2" + digits;
    else if (digits.startsWith("1") && digits.length === 10) digits = "20" + digits;
    return /^201[0125]\d{8}$/.test(digits) ? digits : "";
  }

  function formatEgyptPhoneDisplay(normalized) {
    const clean = String(normalized || "").replace(/[^\d]/g, "");
    if (clean.startsWith("20") && clean.length === 12) return "0" + clean.slice(2);
    return clean;
  }

  // Future WebAuthn / Passkeys integration hook
  window.FishaBiometricAuth = {
    isSupported: () =>
      Boolean(window.PublicKeyCredential && navigator.credentials && typeof navigator.credentials.get === "function"),
    registerPasskey: async () => ({ ok: false, reason: "COMING_SOON" }),
    authenticateWithPasskey: async () => ({ ok: false, reason: "COMING_SOON" }),
  };

  async function applySession(session) {
    const sessionKey = session?.user?.id || "anon";
    if (sessionKey === lastAppliedSessionKey) return;
    lastAppliedSessionKey = sessionKey;

    if (session?.user) {
      currentUser = session.user;
      currentProfile = null;
      const sb = getSb();
      if (sb) {
        try {
          const [profileRes, adminRes] = await Promise.allSettled([
            sb
              .from("profiles")
              .select("full_name, phone, role")
              .eq("id", session.user.id)
              .maybeSingle(),
            sb.rpc("is_notification_admin"),
          ]);

          if (profileRes.status === "fulfilled" && !profileRes.value.error && profileRes.value.data) {
            currentProfile = profileRes.value.data;
          }
          const profileRole = (currentProfile?.role || "").trim().toLowerCase();
          const isNotifAdmin =
            adminRes.status === "fulfilled" && !adminRes.value.error && adminRes.value.data === true;
          currentUserRole = profileRole === "admin" || isNotifAdmin ? "admin" : "user";
        } catch (err) {
          console.warn("Session role lookup warning:", err);
          currentUserRole = "user";
        }
      } else {
        currentUserRole = "user";
      }
    } else {
      currentUser = null;
      currentProfile = null;
      currentUserRole = null;
    }
    try {
      updateAuthUI();
    } catch (err) {
      console.warn("updateAuthUI warning:", err);
    }
    try {
      await loadSupabaseTables();
    } catch (err) {
      console.warn("loadSupabaseTables warning:", err);
    }
  }

  function renderAnnouncement() {
    const annBar = document.getElementById("homeAnnouncementBar");
    const annText = document.getElementById("homeAnnouncementText");
    if (!annBar || !annText) return;

    if (announcementData.is_active && announcementData.text) {
      annText.textContent = announcementData.text;
      annBar.classList.remove("hidden");
    } else {
      annText.textContent = "";
      annBar.classList.add("hidden");
    }
    refreshIcons();
  }

  function subscribeAnnouncementRealtime() {
    const sb = getSb();
    if (!sb || typeof sb.channel !== "function") return;
    sb.channel("site-announcements-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "site_announcements" },
        (payload) => {
          const row = payload?.new;
          if (!row) return;
          announcementData = {
            id: row.id ?? announcementData.id,
            text: row.text ?? row.announcement_text ?? "",
            is_active: Boolean(row.is_active ?? row.announcement_active),
          };
          renderAnnouncement();
          if (currentUserRole === "admin") renderAdminAnnouncement();
        }
      )
      .subscribe();
  }

  async function trackAndLoadSiteViews() {
    const sb = getSb();
    if (!sb) return;
    try {
      const { data, error } = await sb
        .from("site_stats")
        .select("id, views_count")
        .eq("id", 1)
        .maybeSingle();

      if (error || !data) return;

      let currentViews = Number(data.views_count || 0);
      if (!sessionStorage.getItem("fisha_view_counted")) {
        const nextViews = currentViews + 1;
        const { error: upErr } = await sb
          .from("site_stats")
          .update({ views_count: nextViews })
          .eq("id", 1);
        if (!upErr) {
          currentViews = nextViews;
          sessionStorage.setItem("fisha_view_counted", "1");
        }
      }

      const badge = document.getElementById("adminViewsBadge");
      const countEl = document.getElementById("adminViewsCount");
      if (countEl) countEl.textContent = currentViews.toLocaleString("ar-EG");
      if (badge) badge.classList.toggle("hidden", currentUserRole !== "admin");
    } catch {
      // Ignore if site_stats table is not configured yet
    }
  }

  async function loadSupabaseTables() {
    const sb = getSb();
    if (!sb) return;
    try {
      const [faresRes, annRes, ambRes, bloodRes, pharmRes, workersRes, doctorsRes] = await Promise.all([
        sb.from("fares").select("*"),
        sb.from("site_announcements").select("*").limit(1).maybeSingle(),
        sb.from("ambulance_status").select("*").order("id", { ascending: true }).limit(1).maybeSingle(),
        sb.from("blood_donors").select("*").order("id", { ascending: false }),
        sb.from("pharmacies").select("*").order("id", { ascending: false }),
        sb.from("workers").select("*").order("id", { ascending: false }),
        sb.from("doctors").select("*"),
      ]);

      if (!faresRes.error && Array.isArray(faresRes.data)) {
        state.fares = faresRes.data;
        renderFares();
        if (currentUserRole === "admin") renderAdminFaresCrud();
      } else if (faresRes.error) {
        console.warn("fares load error:", faresRes.error.message);
      }

      const announcement = !annRes.error && Array.isArray(annRes.data)
        ? annRes.data[0]
        : null;
      if (announcement) {
        announcementData = {
          id: announcement.id ?? null,
          text: announcement.text ?? announcement.announcement_text ?? "",
          is_active: Boolean(announcement.is_active ?? announcement.announcement_active),
        };
        renderAnnouncement();
        if (currentUserRole === "admin") renderAdminAnnouncement();
      } else if (!annRes.error) {
        announcementData = {
          id: null,
          text: "",
          is_active: currentUserRole === "admin",
        };
        renderAnnouncement();
        if (currentUserRole === "admin") renderAdminAnnouncement();
      } else if (annRes.error) {
        console.warn("site_announcements load error:", annRes.error.message);
      }

      const ambulance = !ambRes.error && ambRes.data;
      if (ambulance) {
        const rawAvail = ambulance.is_available;
        ambulanceStatus = {
          id: ambulance.id ?? 1,
          is_available: rawAvail === true || rawAvail === "true",
          note: ambulance.note || "",
        };
        renderAmbulance();
        if (currentUserRole === "admin") renderAdminAmbulance();
      } else {
        if (ambRes.error) {
          console.warn("ambulance_status load error:", ambRes.error.message);
        } else {
          console.warn("ambulance_status: no row found in table");
          ambulanceStatus = {
            id: 1,
            is_available: true,
            note: "",
          };
          renderAmbulance();
          if (currentUserRole === "admin") renderAdminAmbulance();
        }
      }

      if (!bloodRes.error && Array.isArray(bloodRes.data)) {
        state.blood_donors = bloodRes.data;
        renderBloodDonors();
        if (currentUserRole === "admin") renderAdminBloodCrud();
      } else if (bloodRes.error) {
        console.warn("blood_donors load error:", bloodRes.error.message);
      }

      if (!pharmRes.error && Array.isArray(pharmRes.data)) {
        state.pharmacies = pharmRes.data;
        renderPharmacies();
        if (currentUserRole === "admin") renderAdminPharmaciesCrud();
      } else if (pharmRes.error) {
        console.warn("pharmacies load error:", pharmRes.error.message);
      }

      if (!workersRes.error && Array.isArray(workersRes.data)) {
        state.workers = workersRes.data;
      } else {
        state.workers = [];
        if (workersRes.error) console.warn("workers load error:", workersRes.error.message);
      }
      renderWorkers();
      if (currentUserRole === "admin") renderAdminWorkersCrud();

      if (!doctorsRes.error && Array.isArray(doctorsRes.data)) {
        clinicDoctors = doctorsRes.data;
        clinicDoctorsLoadError = null;
      } else if (doctorsRes.error) {
        clinicDoctors = [];
        clinicDoctorsLoadError = doctorsRes.error;
        console.warn("doctors load error:", doctorsRes.error.message, doctorsRes.error.code);
      }

      if (currentUserRole === "admin") {
        renderAdminDoctorsCrud();
      }

    } catch (err) {
      console.warn("Supabase fetch failed:", err);
    }
  }

  async function handleLogout() {
    const sb = getSb();
    if (!sb) return;
    await sb.auth.signOut();
    await applySession(null);
    showToast("تم تسجيل الخروج", "info");
  }

  function switchAuthTab(tabName) {
    document.querySelectorAll("#authTabs .seg-btn").forEach((b) => {
      const isActive = b.dataset.authtab === tabName;
      b.classList.toggle("active", isActive);
      b.setAttribute("aria-selected", String(isActive));
    });
    const loginForm = document.getElementById("loginForm");
    const signupForm = document.getElementById("signupForm");
    if (loginForm) {
      loginForm.classList.toggle("active", tabName === "login");
      loginForm.classList.toggle("hidden", tabName !== "login");
    }
    if (signupForm) {
      signupForm.classList.toggle("active", tabName === "signup");
      signupForm.classList.toggle("hidden", tabName !== "signup");
    }
    document.getElementById("loginError")?.classList.add("hidden");
    document.getElementById("signupError")?.classList.add("hidden");
  }

  function openLoginModal(defaultTab = "login") {
    switchAuthTab(defaultTab);
    document.getElementById("loginModal").classList.remove("hidden");
  }

  function initAuth() {
    const sb = getSb();

    document.querySelectorAll("#authTabs .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchAuthTab(btn.dataset.authtab || "login");
      });
    });

    document.getElementById("authBtn").addEventListener("click", () => {
      if (currentUser) {
        switchTab("more");
      } else {
        openLoginModal("login");
      }
    });

    document.getElementById("accountLoginBtn").addEventListener("click", () => openLoginModal("login"));
    document.getElementById("accountLogoutBtn").addEventListener("click", handleLogout);
    document.getElementById("headerLogoutBtn").addEventListener("click", handleLogout);
    document.getElementById("adminLogoutBtn").addEventListener("click", handleLogout);

    document.getElementById("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!sb) {
        showToast("تعذر الاتصال بـ Supabase", "error");
        return;
      }

      const email = document.getElementById("loginEmail").value.trim();
      const password = document.getElementById("loginPassword").value;
      const errEl = document.getElementById("loginError");
      const submitBtn = document.getElementById("loginSubmitBtn");

      errEl.classList.add("hidden");
      if (!email) {
        errEl.textContent = "يرجى إدخال البريد الإلكتروني.";
        errEl.classList.remove("hidden");
        return;
      }

      submitBtn.disabled = true;

      try {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
          errEl.textContent = "البريد الإلكتروني أو كلمة السر غير صحيحة.";
          errEl.classList.remove("hidden");
          return;
        }

        lastAppliedSessionKey = undefined;
        await applySession(data.session);
        document.getElementById("loginModal").classList.add("hidden");
        document.getElementById("loginForm").reset();
        showToast(
          currentUserRole === "admin" ? "مرحبًا بك أيها المشرف" : "تم تسجيل الدخول بنجاح",
          "success"
        );
      } catch (err) {
        console.error("Login error:", err);
        errEl.textContent = "حدث خطأ أثناء تسجيل الدخول. حاول مرة أخرى.";
        errEl.classList.remove("hidden");
      } finally {
        submitBtn.disabled = false;
      }
    });

    document.getElementById("signupForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!sb) {
        showToast("تعذر الاتصال بـ Supabase", "error");
        return;
      }

      const fullName = document.getElementById("signupName").value.trim();
      const email = document.getElementById("signupEmail").value.trim();
      const password = document.getElementById("signupPassword").value;
      const errEl = document.getElementById("signupError");
      const submitBtn = document.getElementById("signupSubmitBtn");

      errEl.classList.add("hidden");
      if (fullName.length < 2) {
        errEl.textContent = "يرجى إدخال الاسم الكامل.";
        errEl.classList.remove("hidden");
        return;
      }
      if (!email) {
        errEl.textContent = "يرجى إدخال البريد الإلكتروني.";
        errEl.classList.remove("hidden");
        return;
      }
      if (password.length < 6) {
        errEl.textContent = "كلمة السر يجب أن تكون 6 أحرف على الأقل.";
        errEl.classList.remove("hidden");
        return;
      }

      submitBtn.disabled = true;

      try {
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: fullName,
            },
          },
        });

        if (error) {
          const msg = (error.message || "").toLowerCase();
          errEl.textContent = msg.includes("already") || msg.includes("registered")
            ? "هذا البريد الإلكتروني مسجل بالفعل، يمكنك تسجيل الدخول مباشرة."
            : "تعذر إنشاء الحساب: " + error.message;
          errEl.classList.remove("hidden");
          return;
        }

        if (data?.user?.id) {
          const { error: profileErr } = await sb.from("profiles").upsert(
            {
              id: data.user.id,
              full_name: fullName,
              role: "user",
            },
            { onConflict: "id" }
          );
          if (profileErr) {
            console.warn("profiles upsert warning:", profileErr.message);
          }
        }

        if (data?.session) {
          lastAppliedSessionKey = undefined;
          await applySession(data.session);
          document.getElementById("loginModal").classList.add("hidden");
          document.getElementById("signupForm").reset();
          showToast("تم إنشاء الحساب وتسجيل الدخول بنجاح", "success");
        } else {
          switchAuthTab("login");
          document.getElementById("loginEmail").value = email;
          showToast("تم إنشاء الحساب! تحقق من بريدك الإلكتروني أو سجّل الدخول.", "success");
        }
      } catch {
        errEl.textContent = "حدث خطأ أثناء إنشاء الحساب. حاول مرة أخرى.";
        errEl.classList.remove("hidden");
      } finally {
        submitBtn.disabled = false;
      }
    });

    if (sb) {
      sb.auth.getSession().then(({ data }) => {
        applySession(data?.session || null);
      });

      sb.auth.onAuthStateChange((_event, session) => {
        applySession(session);
      });
    } else {
      updateAuthUI();
    }
  }

  async function getFunctionInvokeErrorMessage(error) {
    const response = error?.context;
    if (response instanceof Response) {
      const body = await response.clone().json().catch(() => null);
      const detail =
        typeof body?.error === "string"
          ? body.error
          : typeof body?.message === "string"
            ? body.message
            : "";
      if (detail) return `${detail} (HTTP ${response.status})`;
    }
    return error?.message || "خطأ غير متوقع";
  }

  async function invokeAdminPush(category, title, message) {
    const sb = getSb();
    if (!sb) return "تعذر الاتصال بـSupabase.";

    try {
      const { error } = await sb.functions.invoke("send-notification", {
        body: {
          title,
          message,
          category,
          target_type: "all",
          target_url: new URL("./", window.location.href).toString(),
        },
      });
      return error ? await getFunctionInvokeErrorMessage(error) : null;
    } catch (error) {
      return error instanceof Error ? error.message : "خطأ غير متوقع";
    }
  }

  async function finishAdminActionNotification(checkboxId, category, title, message, savedMessage) {
    const pushToggle = document.getElementById(checkboxId);
    if (!pushToggle?.checked) {
      showToast(savedMessage, "success");
      return;
    }

    const error = await invokeAdminPush(category, title, message);
    pushToggle.checked = false;
    showToast(
      error ? `${savedMessage}، لكن تعذر إرسال الإشعار: ${error}` : `${savedMessage} وتم إرسال الإشعار`,
      error ? "error" : "success"
    );
  }

  async function offerDeletePushNotification(category, title, message, deletedMessage) {
    if (!window.confirm("تم الحذف. هل تريد إرسال إشعار للمشتركين عن هذا التغيير؟")) {
      showToast(deletedMessage, "success");
      return;
    }

    const error = await invokeAdminPush(category, title, message);
    showToast(
      error ? `${deletedMessage}، لكن تعذر إرسال الإشعار: ${error}` : `${deletedMessage} وتم إرسال الإشعار`,
      error ? "error" : "success"
    );
  }

  // ==================== ADMIN SUPABASE CRUD ====================
  function renderAdminFaresCrud() {
    const wrap = document.getElementById("adminFaresCrudList");
    if (!wrap) return;
    if (!state.fares.length) {
      wrap.innerHTML = `<p class="helper-text">لا توجد بيانات أجرة حاليًا.</p>`;
      return;
    }
    wrap.innerHTML = state.fares
      .map((f) => {
        const fromVal = f.from_location || f.origin || f.from_place || "فيشا بنا";
        const toVal = f.to_location || f.destination || f.to_place || "";
        return `
      <div class="admin-crud-item">
        <div class="admin-crud-item-info">
          <strong>${fromVal} ← ${toVal}</strong>
          <span>السعر: ${f.price}${f.updated_at ? " • " + f.updated_at : ""}</span>
        </div>
        <div class="admin-item-actions">
          <button type="button" class="btn-icon-edit edit-fare-btn" data-id="${f.id}" title="تعديل"><i data-lucide="pencil"></i> تعديل</button>
          <button type="button" class="btn-icon-delete delete-fare-btn" data-id="${f.id}" title="حذف"><i data-lucide="trash-2"></i> حذف</button>
        </div>
      </div>
    `;
      })
      .join("");

    wrap.querySelectorAll(".edit-fare-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = state.fares.find((item) => String(item.id) === String(btn.dataset.id));
        if (!f) return;
        editingFareId = f.id;
        document.getElementById("adminFareFrom").value = f.from_location || f.origin || f.from_place || "فيشا بنا";
        document.getElementById("adminFareTo").value = f.to_location || f.destination || f.to_place || "";
        document.getElementById("adminFarePrice").value = f.price || "";
        document.getElementById("adminFareFormTitle").textContent = "تعديل تعريفة الأجرة";
        document.getElementById("adminFareSubmitBtn").textContent = "حفظ التعديل";
        document.getElementById("adminFareCancelBtn").classList.remove("hidden");
      });
    });

    wrap.querySelectorAll(".delete-fare-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (currentUserRole !== "admin") return;
        const sb = getSb();
        if (!sb) return;
        const { error } = await sb.from("fares").delete().eq("id", btn.dataset.id);
        if (error) {
          showToast("تعذر حذف الأجرة: " + error.message, "error");
          return;
        }
        await offerDeletePushNotification(
          "services",
          "تحديث خدمات القرية",
          "تم حذف تعريفة مواصلات من الموقع.",
          "تم حذف خط الأجرة"
        );
        await loadSupabaseTables();
      });
    });

    refreshIcons();
  }

  function openAdminWorkersTab(workerToEdit = null) {
    if (currentUserRole !== "admin") return;
    switchTab("admin");
    const workersTabBtn = document.querySelector('#adminTabs .seg-btn[data-admintab="workers"]');
    if (workersTabBtn) workersTabBtn.click();
    if (workerToEdit) {
      editingWorkerId = workerToEdit.id;
      document.getElementById("adminWorkerName").value = workerToEdit.name || "";
      document.getElementById("adminWorkerProfession").value = workerToEdit.profession || "";
      document.getElementById("adminWorkerPhone").value = workerToEdit.phone || "";
      document.getElementById("adminWorkerNotes").value = workerToEdit.notes || "";
      document.getElementById("adminWorkerFormTitle").textContent = "تعديل بيانات العامل";
      document.getElementById("adminWorkerSubmitBtn").textContent = "حفظ التعديل";
      document.getElementById("adminWorkerCancelBtn").classList.remove("hidden");
    } else {
      resetWorkerForm();
    }
  }

  function resetWorkerForm() {
    editingWorkerId = null;
    const form = document.getElementById("adminWorkerForm");
    if (form) form.reset();
    const title = document.getElementById("adminWorkerFormTitle");
    if (title) title.textContent = "إضافة عامل / مهني جديد";
    const btn = document.getElementById("adminWorkerSubmitBtn");
    if (btn) btn.textContent = "إضافة عامل";
    const cancelBtn = document.getElementById("adminWorkerCancelBtn");
    if (cancelBtn) cancelBtn.classList.add("hidden");
  }

  function renderAdminWorkersCrud() {
    const wrap = document.getElementById("adminWorkersCrudList");
    if (!wrap) return;
    if (!state.workers.length) {
      wrap.innerHTML = `<p class="helper-text">لا توجد بيانات للعرض</p>`;
      return;
    }
    wrap.innerHTML = state.workers
      .map((w) => {
        const hasValidId = w.id !== undefined && w.id !== null && !String(w.id).startsWith("csv_");
        return `
      <div class="admin-crud-item">
        <div class="admin-crud-item-info">
          <strong>${w.name}</strong>
          <span>${w.profession || ""}${w.phone ? " • " + w.phone : ""}${w.notes ? " • " + w.notes : ""}</span>
        </div>
        ${hasValidId && currentUserRole === "admin"
            ? `<div class="admin-item-actions">
          <button type="button" class="btn-icon-edit edit-worker-btn" data-id="${w.id}" title="تعديل"><i data-lucide="pencil"></i> تعديل</button>
          <button type="button" class="btn-icon-delete delete-worker-btn" data-id="${w.id}" title="حذف"><i data-lucide="trash-2"></i> حذف</button>
        </div>`
            : ""
          }
      </div>
    `;
      })
      .join("");

    wrap.querySelectorAll(".edit-worker-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (currentUserRole !== "admin") return;
        const w = state.workers.find((item) => String(item.id) === String(btn.dataset.id));
        if (!w) {
          showToast("تعذر العثور على بيانات العامل", "error");
          return;
        }
        editingWorkerId = w.id;
        document.getElementById("adminWorkerName").value = w.name || "";
        document.getElementById("adminWorkerProfession").value = w.profession || "";
        document.getElementById("adminWorkerPhone").value = w.phone || "";
        document.getElementById("adminWorkerNotes").value = w.notes || "";
        document.getElementById("adminWorkerFormTitle").textContent = "تعديل بيانات العامل";
        document.getElementById("adminWorkerSubmitBtn").textContent = "حفظ التعديل";
        document.getElementById("adminWorkerCancelBtn").classList.remove("hidden");
      });
    });

    wrap.querySelectorAll(".delete-worker-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (currentUserRole !== "admin") return;
        const targetId = btn.dataset.id;
        if (!targetId || String(targetId).startsWith("csv_")) {
          showToast("معرّف العامل غير صالح للحذف", "error");
          return;
        }
        if (!window.confirm("هل أنت متأكد من حذف هذا العامل؟")) return;
        const sb = getSb();
        if (!sb) return;
        const { error } = await sb.from("workers").delete().eq("id", targetId);
        if (error) {
          showToast("تعذر حذف العامل: " + error.message, "error");
          return;
        }
        await offerDeletePushNotification(
          "services",
          "تحديث خدمات القرية",
          "تم حذف بيانات عامل أو مهني من الموقع.",
          "تم حذف العامل بنجاح"
        );
        await loadSupabaseTables();
      });
    });

    refreshIcons();
  }

  function renderAdminAnnouncement() {
    const annInput = document.getElementById("adminAnnouncementText");
    const annToggle = document.getElementById("adminAnnouncementActive");
    if (!annInput || !annToggle) return;
    annInput.value = announcementData.text || "";
    annToggle.checked = Boolean(announcementData.is_active);
  }

  function updateAdminAmbulanceLabel(isAvail) {
    const label = document.getElementById("adminAmbulanceToggleLabel");
    if (!label) return;
    label.textContent = isAvail ? "الإسعاف متاحة الآن" : "الإسعاف غير متاحة حاليًا";
    label.style.color = isAvail ? "var(--emerald-dark)" : "var(--danger)";
  }

  function renderAdminAmbulance() {
    const toggle = document.getElementById("adminAmbulanceAvailable");
    const noteInput = document.getElementById("adminAmbulanceNote");
    if (!toggle || !noteInput) return;
    toggle.checked = Boolean(ambulanceStatus.is_available);
    noteInput.value = ambulanceStatus.note || "";
    updateAdminAmbulanceLabel(toggle.checked);
  }

  function resetFareForm() {
    editingFareId = null;
    document.getElementById("adminFareForm").reset();
    document.getElementById("adminFareFormTitle").textContent = "إضافة خط / أجرة جديدة";
    document.getElementById("adminFareSubmitBtn").textContent = "إضافة أجرة";
    document.getElementById("adminFareCancelBtn").classList.add("hidden");
  }

  function resetBloodForm() {
    editingBloodId = null;
    const form = document.getElementById("adminBloodForm");
    if (form) form.reset();
    const title = document.getElementById("adminBloodFormTitle");
    if (title) title.textContent = "إضافة متبرع بالدم";
    const btn = document.getElementById("adminBloodSubmitBtn");
    if (btn) btn.textContent = "إضافة متبرع";
    const cancelBtn = document.getElementById("adminBloodCancelBtn");
    if (cancelBtn) cancelBtn.classList.add("hidden");
  }

  function renderAdminBloodCrud() {
    renderBloodStats("adminBloodStatsPanel");
    const wrap = document.getElementById("adminBloodCrudList");
    if (!wrap) return;
    if (!state.blood_donors.length) {
      wrap.innerHTML = `<p class="helper-text">لا يوجد متبرعون مسجلون حاليًا.</p>`;
      return;
    }
    wrap.innerHTML = state.blood_donors
      .map((d) => {
        const displayName = escapeHtml(d.name || "");
        const normType = escapeHtml(normalizeBloodType(d.blood_type));
        const hasValidId = isRealDbId(d.id);
        const metaParts = [];
        if (d.age) metaParts.push(`${escapeHtml(d.age)} سنة`);
        if (d.phone) metaParts.push(escapeHtml(d.phone));
        return `
      <div class="admin-crud-item">
        <div class="admin-crud-item-info">
          <strong>${displayName} <span class="blood-badge" style="font-size:0.72rem;padding:2px 7px;margin-inline-start:6px;">${normType}</span></strong>
          <span>${metaParts.join(" • ")}</span>
        </div>
        ${hasValidId
            ? `<div class="admin-item-actions">
          <button type="button" class="btn-icon-edit edit-blood-btn" data-id="${escapeHtml(d.id)}" title="تعديل"><i data-lucide="pencil"></i> تعديل</button>
          <button type="button" class="btn-icon-delete delete-blood-btn" data-id="${escapeHtml(d.id)}" title="حذف"><i data-lucide="trash-2"></i> حذف</button>
        </div>`
            : ""
          }
      </div>
    `;
      })
      .join("");

    wrap.querySelectorAll(".edit-blood-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = state.blood_donors.find((item) => String(item.id) === String(btn.dataset.id));
        if (!d || !isRealDbId(d.id)) {
          showToast("معرّف المتبرع غير صالح للتعديل", "error");
          return;
        }
        editingBloodId = d.id;
        document.getElementById("adminBloodName").value = d.name || "";
        document.getElementById("adminBloodAge").value = d.age || "";
        document.getElementById("adminBloodType").value = normalizeBloodType(d.blood_type);
        document.getElementById("adminBloodPhone").value = d.phone || "";
        document.getElementById("adminBloodFormTitle").textContent = "تعديل بيانات متبرع";
        document.getElementById("adminBloodSubmitBtn").textContent = "حفظ التعديل";
        document.getElementById("adminBloodCancelBtn").classList.remove("hidden");
      });
    });

    wrap.querySelectorAll(".delete-blood-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (currentUserRole !== "admin") return;
        const targetId = btn.dataset.id;
        if (!isRealDbId(targetId)) {
          showToast("معرّف المتبرع غير صالح للحذف", "error");
          return;
        }
        if (!window.confirm("هل أنت متأكد من حذف هذا المتبرع؟")) return;
        const sb = getSb();
        if (!sb) return;
        const { error } = await sb.from("blood_donors").delete().eq("id", targetId);
        if (error) {
          showToast("تعذر حذف المتبرع: " + error.message, "error");
          return;
        }
        removeMyDonorId(targetId);
        await offerDeletePushNotification(
          "community",
          "تحديث دليل المتبرعين بالدم",
          "تم حذف سجل من دليل المتبرعين بالدم.",
          "تم حذف المتبرع بنجاح"
        );
        await loadSupabaseTables();
      });
    });

    refreshIcons();
  }

  function togglePharmacyHoursFields(is24h) {
    const wrap = document.getElementById("adminPharmacyHoursWrap");
    const openInput = document.getElementById("adminPharmacyOpenTime");
    const closeInput = document.getElementById("adminPharmacyCloseTime");
    if (!wrap || !openInput || !closeInput) return;
    wrap.classList.toggle("hidden", is24h);
    openInput.disabled = is24h;
    closeInput.disabled = is24h;
    openInput.required = !is24h;
    closeInput.required = !is24h;
  }

  function resetPharmacyForm() {
    editingPharmacyId = null;
    const form = document.getElementById("adminPharmacyForm");
    if (form) form.reset();
    togglePharmacyHoursFields(false);
    const title = document.getElementById("adminPharmacyFormTitle");
    if (title) title.textContent = "إضافة صيدلية جديدة";
    const btn = document.getElementById("adminPharmacySubmitBtn");
    if (btn) btn.textContent = "إضافة صيدلية";
    const cancelBtn = document.getElementById("adminPharmacyCancelBtn");
    if (cancelBtn) cancelBtn.classList.add("hidden");
  }

  function isValidUuid(val) {
    return typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val.trim());
  }

  function renderAdminPharmaciesCrud() {
    const wrap = document.getElementById("adminPharmaciesCrudList");
    if (!wrap) return;
    if (!state.pharmacies.length) {
      wrap.innerHTML = `<p class="helper-text">لا توجد صيدليات مضافة بعد.</p>`;
      return;
    }
    wrap.innerHTML = state.pharmacies
      .map((p) => {
        const is24h = p.is_24h === true || p.is_24h === "true";
        const isCsv = !p.id || String(p.id).startsWith("csv_") || !isValidUuid(String(p.id));
        const cleanAddress = typeof p.address === "string" ? p.address.trim() : "";
        return `
      <div class="admin-crud-item">
        <div class="admin-crud-item-info">
          <strong>${p.name}${is24h ? ' <span class="badge-pill badge-success" style="font-size:0.68rem;padding:2px 7px;margin-inline-start:6px;">24 ساعة</span>' : ""}</strong>
          <span>${p.phone || ""}${cleanAddress ? " • " + cleanAddress : ""}</span>
        </div>
        ${!isCsv
            ? `<div class="admin-item-actions">
          <button type="button" class="btn-icon-edit edit-pharmacy-btn" data-id="${p.id}" title="تعديل"><i data-lucide="pencil"></i> تعديل</button>
          <button type="button" class="btn-icon-delete delete-pharmacy-btn" data-id="${p.id}" title="حذف"><i data-lucide="trash-2"></i> حذف</button>
        </div>`
            : ""
          }
      </div>
    `;
      })
      .join("");

    wrap.querySelectorAll(".edit-pharmacy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = state.pharmacies.find((item) => String(item.id) === String(btn.dataset.id));
        if (!p || !isValidUuid(String(p.id))) {
          showToast("لا يمكن تعديل هذا السجل لأنه غير محفوظ في قاعدة البيانات", "error");
          return;
        }
        editingPharmacyId = p.id;
        document.getElementById("adminPharmacyName").value = p.name || "";
        document.getElementById("adminPharmacyPhone").value = p.phone || "";
        document.getElementById("adminPharmacyAddress").value = p.address || "";
        const is24h = p.is_24h === true || p.is_24h === "true";
        document.getElementById("adminPharmacy24h").checked = is24h;
        document.getElementById("adminPharmacyOpenTime").value = p.open_time ? String(p.open_time).slice(0, 5) : "";
        document.getElementById("adminPharmacyCloseTime").value = p.close_time ? String(p.close_time).slice(0, 5) : "";
        togglePharmacyHoursFields(is24h);
        document.getElementById("adminPharmacyFormTitle").textContent = "تعديل بيانات الصيدلية";
        document.getElementById("adminPharmacySubmitBtn").textContent = "حفظ التعديل";
        document.getElementById("adminPharmacyCancelBtn").classList.remove("hidden");
      });
    });

    wrap.querySelectorAll(".delete-pharmacy-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (currentUserRole !== "admin") return;
        const targetId = btn.dataset.id;
        if (!isValidUuid(String(targetId))) {
          showToast("لا يمكن حذف سجل من ملف CSV الاحتياطي", "error");
          return;
        }
        const sb = getSb();
        if (!sb) return;
        const { error } = await sb.from("pharmacies").delete().eq("id", targetId);
        if (error) {
          showToast("تعذر حذف الصيدلية: " + error.message, "error");
          return;
        }
        await offerDeletePushNotification(
          "services",
          "تحديث خدمات القرية",
          "تم حذف صيدلية من دليل الخدمات.",
          "تم حذف الصيدلية بنجاح"
        );
        await loadSupabaseTables();
      });
    });

    refreshIcons();
  }

  function initAdminCrud() {
    document.querySelectorAll("#adminTabs .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#adminTabs .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const target = btn.dataset.admintab;
        document.querySelectorAll(".admin-tab-pane").forEach((pane) => {
          const isMatch = pane.id === `adminTab-${target}`;
          pane.classList.toggle("active", isMatch);
          pane.classList.toggle("hidden", !isMatch);
        });
      });
    });

    document.getElementById("workersAdminAddBtn")?.addEventListener("click", () => {
      openAdminWorkersTab(null);
    });

    document.getElementById("adminFareCancelBtn").addEventListener("click", resetFareForm);
    document.getElementById("adminBloodCancelBtn")?.addEventListener("click", resetBloodForm);
    document.getElementById("adminPharmacyCancelBtn")?.addEventListener("click", resetPharmacyForm);
    document.getElementById("adminWorkerCancelBtn")?.addEventListener("click", resetWorkerForm);

    document.getElementById("adminWorkerForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (currentUserRole !== "admin") return;
      const sb = getSb();
      if (!sb) return;

      const notesVal = document.getElementById("adminWorkerNotes").value.trim();
      const payload = {
        name: document.getElementById("adminWorkerName").value.trim(),
        profession: document.getElementById("adminWorkerProfession").value.trim(),
        phone: document.getElementById("adminWorkerPhone").value.trim(),
        notes: notesVal || null,
      };

      const isEditing = Boolean(editingWorkerId);
      const { data: savedRows, error } = editingWorkerId
        ? await sb.from("workers").update(payload).eq("id", editingWorkerId).select()
        : await sb.from("workers").insert(payload).select();

      if (error) {
        showToast("تعذر حفظ بيانات العامل: " + error.message, "error");
        return;
      }
      if (!savedRows?.length) {
        showToast("لم يتم حفظ بيانات العامل. راجع صلاحيات جدول العاملين.", "error");
        return;
      }
      await finishAdminActionNotification(
        "adminWorkerPush",
        "services",
        "تحديث خدمات القرية",
        `تم ${isEditing ? "تحديث" : "إضافة"} بيانات ${payload.name} - ${payload.profession}.`,
        isEditing ? "تم تحديث بيانات العامل" : "تمت إضافة العامل بنجاح"
      );
      resetWorkerForm();
      await loadSupabaseTables();
    });

    document.getElementById("adminBloodForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (currentUserRole !== "admin") return;
      const sb = getSb();
      if (!sb) return;

      const ageVal = document.getElementById("adminBloodAge").value.trim();
      const payload = {
        name: document.getElementById("adminBloodName").value.trim(),
        age: ageVal ? Number(ageVal) : null,
        blood_type: normalizeBloodType(document.getElementById("adminBloodType").value),
        phone: document.getElementById("adminBloodPhone").value.trim(),
      };

      if (editingBloodId && !isRealDbId(editingBloodId)) {
        showToast("معرّف المتبرع غير صالح للتعديل في قاعدة البيانات", "error");
        return;
      }

      const isEditing = Boolean(editingBloodId);
      const { data: savedRows, error } = editingBloodId
        ? await sb.from("blood_donors").update(payload).eq("id", editingBloodId).select()
        : await sb.from("blood_donors").insert(payload).select();

      if (error) {
        showToast("تعذر حفظ بيانات المتبرع: " + error.message, "error");
        return;
      }
      if (!savedRows?.length) {
        showToast("لم يتم حفظ بيانات المتبرع. راجع صلاحيات جدول المتبرعين.", "error");
        return;
      }
      await finishAdminActionNotification(
        "adminBloodPush",
        "community",
        "تحديث دليل المتبرعين بالدم",
        "تم تحديث دليل المتبرعين بالدم على الموقع.",
        isEditing ? "تم تحديث بيانات المتبرع" : "تمت إضافة المتبرع بنجاح"
      );
      resetBloodForm();
      await loadSupabaseTables();
    });

    document.getElementById("adminPharmacy24h")?.addEventListener("change", (e) => {
      togglePharmacyHoursFields(e.target.checked);
    });

    document.getElementById("adminPharmacyForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (currentUserRole !== "admin") return;
      const sb = getSb();
      if (!sb) return;

      const is24h = document.getElementById("adminPharmacy24h").checked;
      const addressVal = document.getElementById("adminPharmacyAddress").value.trim();
      const payload = {
        name: document.getElementById("adminPharmacyName").value.trim(),
        phone: document.getElementById("adminPharmacyPhone").value.trim(),
        address: addressVal || null,
        is_24h: is24h,
        open_time: is24h ? null : document.getElementById("adminPharmacyOpenTime").value || null,
        close_time: is24h ? null : document.getElementById("adminPharmacyCloseTime").value || null,
      };

      if (editingPharmacyId && !isValidUuid(String(editingPharmacyId))) {
        showToast("معرّف الصيدلية غير صالح للتعديل في قاعدة البيانات", "error");
        return;
      }

      const isEditing = Boolean(editingPharmacyId);
      const { data: savedRows, error } = editingPharmacyId
        ? await sb.from("pharmacies").update(payload).eq("id", editingPharmacyId).select()
        : await sb.from("pharmacies").insert(payload).select();

      if (error) {
        showToast("تعذر حفظ بيانات الصيدلية: " + error.message, "error");
        return;
      }
      if (!savedRows?.length) {
        showToast("لم يتم حفظ بيانات الصيدلية. راجع صلاحيات جدول الصيدليات.", "error");
        return;
      }
      await finishAdminActionNotification(
        "adminPharmacyPush",
        "services",
        "تحديث خدمات القرية",
        `تم ${isEditing ? "تحديث" : "إضافة"} بيانات صيدلية ${payload.name}.`,
        isEditing ? "تم تحديث بيانات الصيدلية" : "تمت إضافة الصيدلية بنجاح"
      );
      resetPharmacyForm();
      await loadSupabaseTables();
    });

    document.getElementById("adminFareForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (currentUserRole !== "admin") return;
      const sb = getSb();
      if (!sb) return;

      const todayStr = new Date().toISOString().split("T")[0];
      const payload = {
        from_location: document.getElementById("adminFareFrom").value.trim(),
        to_location: document.getElementById("adminFareTo").value.trim(),
        price: document.getElementById("adminFarePrice").value.trim(),
        updated_at: todayStr,
      };

      const isEditing = Boolean(editingFareId);
      const { data: savedRows, error } = editingFareId
        ? await sb.from("fares").update(payload).eq("id", editingFareId).select()
        : await sb.from("fares").insert(payload).select();

      if (error) {
        showToast("تعذر حفظ الأجرة: " + error.message, "error");
        return;
      }
      if (!savedRows?.length) {
        showToast("لم يتم حفظ الأجرة. راجع صلاحيات جدول الأجرة.", "error");
        return;
      }
      await finishAdminActionNotification(
        "adminFarePush",
        "services",
        "تحديث تعريفة المواصلات",
        `${payload.from_location} إلى ${payload.to_location}: ${payload.price}.`,
        isEditing ? "تم تحديث الأجرة" : "تمت إضافة الأجرة"
      );
      resetFareForm();
      await loadSupabaseTables();
    });

    document.getElementById("adminAnnouncementForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (currentUserRole !== "admin") return;
      const sb = getSb();
      if (!sb) return;

      const payload = {
        text: document.getElementById("adminAnnouncementText").value.trim() || "",
        is_active: document.getElementById("adminAnnouncementActive").checked,
      };

      const { data: savedRows, error } = announcementData.id !== null && announcementData.id !== undefined
        ? await sb.from("site_announcements").update(payload).eq("id", announcementData.id).select()
        : await sb.from("site_announcements").insert(payload).select();

      if (error) {
        showToast("تعذر حفظ الإعلان: " + error.message, "error");
        return;
      }
      if (!savedRows?.length) {
        showToast("لم يتم حفظ الإعلان. راجع صلاحيات جدول الإعلانات.", "error");
        return;
      }

      await finishAdminActionNotification(
        "adminAnnouncementPush",
        "announcements",
        "إعلان جديد في فيشا بنا",
        payload.text || "تم تحديث إعلان الموقع.",
        "تم حفظ الإعلان بنجاح"
      );
      await loadSupabaseTables();
    });

    const ambToggle = document.getElementById("adminAmbulanceAvailable");
    if (ambToggle) {
      ambToggle.addEventListener("change", () => {
        updateAdminAmbulanceLabel(ambToggle.checked);
      });
    }

    document.getElementById("adminAmbulanceForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (currentUserRole !== "admin") return;
      const sb = getSb();
      if (!sb) return;

      const payload = {
        is_available: document.getElementById("adminAmbulanceAvailable").checked,
        note: document.getElementById("adminAmbulanceNote").value.trim() || null,
      };

      const targetId = ambulanceStatus.id ?? 1;
      const { data: updatedRows, error } = await sb
        .from("ambulance_status")
        .update(payload)
        .eq("id", targetId)
        .select();

      if (error) {
        showToast("تعذر تحديث حالة الإسعاف: " + error.message, "error");
        return;
      }

      if (!updatedRows || updatedRows.length === 0) {
        const { data: upsertRows, error: upsertErr } = await sb
          .from("ambulance_status")
          .upsert({ id: targetId, ...payload })
          .select();
        if (upsertErr) {
          showToast("تعذر حفظ حالة الإسعاف: " + upsertErr.message, "error");
          return;
        }
        if (!upsertRows?.length) {
          showToast("لم يتم حفظ حالة الإسعاف. راجع صلاحيات جدول الإسعاف.", "error");
          return;
        }
      }

      ambulanceStatus = { id: targetId, ...payload };
      renderAmbulance();
      await finishAdminActionNotification(
        "adminAmbulancePush",
        "emergency",
        "تحديث حالة الإسعاف",
        payload.is_available ? "الإسعاف متاحة الآن." : "الإسعاف غير متاحة حاليًا.",
        "تم تحديث حالة الإسعاف بنجاح"
      );
      await loadSupabaseTables();
    });
  }

  async function renderPushPreferencesModal() {
    const api = window.FishaNotifications;
    const stateMessage = document.getElementById("pushStateMessage");
    const preferencesEl = document.getElementById("pushPreferences");
    const activateBtn = document.getElementById("activatePushBtn");
    const unsubscribeBtn = document.getElementById("unsubscribePushBtn");
    if (!api) return;

    const prefs = api.getPreferences();
    preferencesEl.innerHTML = api.CATEGORIES.map(([key, label]) => `
      <div class="setting-row">
        <div><strong>${label}</strong></div>
        <label class="switch">
          <input type="checkbox" data-push-category="${key}" ${prefs[key] !== false ? "checked" : ""}>
          <span class="slider"></span>
        </label>
      </div>
    `).join("");

    preferencesEl.querySelectorAll("[data-push-category]").forEach((input) => {
      input.addEventListener("change", async () => {
        await api.setCategory(input.dataset.pushCategory, input.checked);
      });
    });

    let state;
    try {
      state = await api.getState();
    } catch {
      state = { state: "FAILED", permission: "unknown" };
    }

    const messages = {
      NOT_CONFIGURED: "إعدادات الإشعارات قيد التهيئة من قبل إدارة الموقع.",
      UNSUPPORTED: "متصفحك لا يدعم إشعارات الويب على هذا الجهاز.",
      DENIED: "تم رفض إذن الإشعارات سابقًا. فعّله من إعدادات المتصفح لهذا الموقع.",
      NOT_REQUESTED: "اختر تفعيل الإشعارات لتصلك آخر الأخبار والتحديثات.",
      NOT_OPTED_IN: "الإذن متاح، لكن اشتراك الإشعارات غير مفعل بعد.",
      SUBSCRIBED: "تم تفعيل الإشعارات بنجاح. هيوصلك كل جديد حسب اختياراتك.",
      FAILED: "تعذر تهيئة الإشعارات حاليًا. حاول مرة أخرى لاحقًا.",
    };
    stateMessage.textContent = messages[state.state] || messages.FAILED;
    activateBtn.classList.toggle("hidden", ["SUBSCRIBED", "DENIED", "UNSUPPORTED", "NOT_CONFIGURED"].includes(state.state));
    unsubscribeBtn.classList.toggle("hidden", state.state !== "SUBSCRIBED");
  }

  function initPushPreferences() {
    document.getElementById("activatePushBtn")?.addEventListener("click", async () => {
      const api = window.FishaNotifications;
      if (!api) return;
      const result = await api.activate();
      showToast(
        result.ok ? "تم تفعيل الإشعارات بنجاح" : "تعذر تفعيل الإشعارات",
        result.ok ? "success" : "error"
      );
      await renderPushPreferencesModal();
    });
    document.getElementById("unsubscribePushBtn")?.addEventListener("click", async () => {
      await window.FishaNotifications?.unsubscribe();
      showToast("تم تعطيل الإشعارات على هذا الجهاز", "success");
      await renderPushPreferencesModal();
    });
  }

  async function loadNotificationAdmin() {
    if (currentUserRole !== "admin") return;
    const sb = getSb();
    if (!sb) return;

    const [settingsRes, campaignsRes] = await Promise.all([
      sb.from("notification_settings").select("*").order("category"),
      sb.from("notification_campaigns").select("*").order("created_at", { ascending: false }).limit(20),
    ]);

    if (!settingsRes.error) {
      const labels = {
        village_news: "أخبار القرية",
        announcements: "الإعلانات العامة",
        services: "الخدمات والتحديثات",
        emergency: "الطوارئ والتنبيهات العاجلة",
        community: "أنشطة المجتمع",
        prayers: "مواقيت الصلاة والأذكار",
      };
      document.getElementById("notificationSettingsList").innerHTML = (settingsRes.data || []).map((setting) => `
        <div class="setting-row notification-setting-row" data-category="${setting.category}">
          <div><strong>${labels[setting.category] || setting.category}</strong></div>
          <label class="switch" title="الفئة متاحة عالميًا">
            <input type="checkbox" data-setting="enabled" ${setting.enabled ? "checked" : ""}>
            <span class="slider"></span>
          </label>
          <label class="switch" title="السماح بالإرسال اليدوي">
            <input type="checkbox" data-setting="manual_enabled" ${setting.manual_enabled ? "checked" : ""}>
            <span class="slider"></span>
          </label>
          <label class="switch" title="السماح بالإشعارات التلقائية">
            <input type="checkbox" data-setting="automatic_enabled" ${setting.automatic_enabled ? "checked" : ""}>
            <span class="slider"></span>
          </label>
        </div>
      `).join("");

      document.querySelectorAll(".notification-setting-row input").forEach((input) => {
        input.addEventListener("change", async () => {
          const row = input.closest(".notification-setting-row");
          const field = input.dataset.setting;
          await sb.from("notification_settings").update({
            [field]: input.checked,
            updated_at: new Date().toISOString(),
          }).eq("category", row.dataset.category);
          showToast("تم حفظ إعداد الإشعار", "success");
        });
      });
    }

    if (!campaignsRes.error) {
      document.getElementById("notificationCampaignHistory").innerHTML =
        (campaignsRes.data || []).map((campaign) => `
          <div class="admin-crud-item">
            <div class="admin-crud-item-info">
              <strong>${escapeHtml(campaign.title)}</strong>
              <span>${campaign.status} • ${new Date(campaign.created_at).toLocaleString("ar-EG")}</span>
              ${campaign.error_message ? `<span>${escapeHtml(campaign.error_message)}</span>` : ""}
            </div>
          </div>
        `).join("") || '<p class="helper-text">لا توجد حملات سابقة.</p>';
    }
  }

  function initNotificationAdmin() {
    document.getElementById("adminPushSendBtn")?.addEventListener("click", async () => {
      if (currentUserRole !== "admin") return;
      const title = document.getElementById("adminPushTitle").value.trim();
      const message = document.getElementById("adminPushMessage").value.trim();
      const category = document.getElementById("adminPushCategory").value;
      const targetType = document.getElementById("adminPushAudience").value;
      const targetUrl = document.getElementById("adminPushUrl").value.trim();
      if (!title || !message) {
        showToast("أدخل عنوان ونص الإشعار", "error");
        return;
      }
      if (targetType === "all" && !confirm("هل تريد إرسال هذا الإشعار لجميع المشتركين المؤهلين؟")) return;

      const sb = getSb();
      if (!sb) {
        showToast("تعذر الاتصال بـSupabase.", "error");
        return;
      }
      const response = await sb.functions.invoke("send-notification", {
        body: { title, message, category, target_type: targetType, target_url: targetUrl },
      });
      if (response.error) {
        showToast(
          "تعذر إرسال الإشعار: " + await getFunctionInvokeErrorMessage(response.error),
          "error"
        );
        return;
      }
      showToast("تم إرسال الإشعار بنجاح إلى OneSignal", "success");
      document.getElementById("adminPushTitle").value = "";
      document.getElementById("adminPushMessage").value = "";
      await loadNotificationAdmin();
    });

    document.querySelector('#adminTabs .seg-btn[data-admintab="notifications"]')?.addEventListener("click", loadNotificationAdmin);
  }

  function initModals() {
    document.getElementById("notifBellBtn").addEventListener("click", () => {
      renderPushPreferencesModal();
      document.getElementById("notificationsModal").classList.remove("hidden");
    });

    const openAdminPage = () => {
      if (currentUserRole !== "admin") {
        showToast("هذه اللوحة متاحة للمشرفين فقط", "error");
        return;
      }
      renderAdminFaresCrud();
      renderAdminBloodCrud();
      renderAdminPharmaciesCrud();
      renderAdminWorkersCrud();
      renderAdminDoctorsCrud();
      renderAdminAnnouncement();
      renderAdminAmbulance();
      switchTab("admin");
    };

    document.getElementById("headerAdminBtn").addEventListener("click", openAdminPage);
    document.getElementById("openAdminModalBtn").addEventListener("click", openAdminPage);

    document.querySelectorAll(".close-modal").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById(btn.dataset.close).classList.add("hidden");
      });
    });
  }

  // ==================== CLINICS, BOOKINGS & DOCTORS (SUPABASE + REALTIME) ====================
  const DEFAULT_CLINIC_SLOTS = ["16:00", "16:30", "17:00", "17:30", "18:00", "18:30", "19:00", "19:30"];
  const DAY_NAME_TO_INDEX = {
    "0": 0, sun: 0, sunday: 0, "الأحد": 0, "الاحد": 0,
    "1": 1, mon: 1, monday: 1, "الإثنين": 1, "الاثنين": 1,
    "2": 2, tue: 2, tuesday: 2, "الثلاثاء": 2,
    "3": 3, wed: 3, wednesday: 3, "الأربعاء": 3, "الاربعاء": 3,
    "4": 4, thu: 4, thursday: 4, "الخميس": 4,
    "5": 5, fri: 5, friday: 5, "الجمعة": 5,
    "6": 6, sat: 6, saturday: 6, "السبت": 6,
  };
  const DAY_INDEX_LABELS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

  function parseWorkingDays(rawDays) {
    if (!Array.isArray(rawDays)) return [];
    const set = new Set();
    for (const item of rawDays) {
      const key = String(item).trim().toLowerCase();
      if (key in DAY_NAME_TO_INDEX) set.add(DAY_NAME_TO_INDEX[key]);
      else {
        const num = Number(item);
        if (Number.isInteger(num) && num >= 0 && num <= 6) set.add(num);
      }
    }
    return [...set];
  }

  function parseDoctorSlots(rawSlots) {
    if (Array.isArray(rawSlots) && rawSlots.length) {
      return rawSlots.map((s) => String(s).trim()).filter(Boolean);
    }
    if (typeof rawSlots === "string" && rawSlots.trim()) {
      return rawSlots.split(",").map((s) => s.trim()).filter(Boolean);
    }
    return DEFAULT_CLINIC_SLOTS;
  }

  function shiftDateStr(dateStr, deltaDays) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().split("T")[0];
  }

  function checkDoctorDateAvailability(doctor, dateStr) {
    if (!doctor || !dateStr) return { available: false, reason: "اختر الطبيب والتاريخ أولاً." };
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (Number.isNaN(dt.getTime())) return { available: false, reason: "يرجى اختيار تاريخ صحيح." };
    const dayIdx = dt.getUTCDay(); // 0=Sun .. 6=Sat

    const warnings = [];
    const workingDays = parseWorkingDays(doctor.working_days);
    if (!workingDays.length) {
      warnings.push("تنبيه: أيام العمل غير محددة؛ يرجى التأكد من الموعد مع العيادة.");
    } else if (!workingDays.includes(dayIdx)) {
      const names = workingDays.map((i) => DAY_INDEX_LABELS[i]).join("، ");
      warnings.push(`تنبيه: التاريخ خارج أيام العمل المعتادة للطبيب (${names}).`);
    }

    const rule = typeof doctor.recurrence_rule === "string"
      ? doctor.recurrence_rule.trim().toLowerCase()
      : "";
    if (!rule) {
      warnings.push("تنبيه: جدول التكرار غير محدد؛ يرجى التأكد من الموعد مع العيادة.");
    } else if (!["weekly", "biweekly", "either_sat_sun"].includes(rule)) {
      warnings.push("تنبيه: قاعدة تكرار مواعيد الطبيب غير معروفة؛ يرجى التأكد من الموعد مع العيادة.");
    }
    if (rule === "biweekly") {
      const anchorValue = doctor.anchor_date || doctor.start_date;
      if (!anchorValue) {
        warnings.push("تنبيه: تاريخ بداية التكرار غير محدد؛ يرجى التأكد من الموعد مع العيادة.");
      } else {
        const anchorStr = String(anchorValue).slice(0, 10);
        const [ay, am, ad] = anchorStr.split("-").map(Number);
        const anchorMs = Date.UTC(ay, am - 1, ad);
        if (Number.isNaN(anchorMs)) {
          warnings.push("تنبيه: تاريخ بداية التكرار غير صحيح؛ يرجى التأكد من الموعد مع العيادة.");
        } else {
          const diffWeeks = Math.floor((dt.getTime() - anchorMs) / (7 * 86400000));
          if (Math.abs(diffWeeks) % 2 !== 0) {
            warnings.push("تنبيه: التاريخ قد يكون خارج أسبوع عمل الطبيب المعتاد.");
          }
        }
      }
    }

    if (rule === "either_sat_sun" && (dayIdx === 6 || dayIdx === 0)) {
      const pairedDate = dayIdx === 6 ? shiftDateStr(dateStr, 1) : shiftDateStr(dateStr, -1);
      const hasBookingOnOtherWeekendDay = clinicBookings.some(
        (b) =>
          String(b.doctor_id) === String(doctor.id) &&
          b.booking_date === pairedDate &&
          (b.status === "pending" || b.status === "confirmed")
      );
      if (hasBookingOnOtherWeekendDay) {
        warnings.push("تنبيه: يوجد حجز للطبيب في اليوم الآخر من نهاية الأسبوع.");
      }
    }

    return { available: true, reason: warnings.join(" ") };
  }

  function renderClinicDoctors() {
    const wrap = document.getElementById("clinicDoctorsList");
    const clinicSelect = document.getElementById("clinicSpecialtySelect");
    const selectEl = document.getElementById("clinicDoctorSelect");
    if (clinicDoctorsLoadError) {
      const code = clinicDoctorsLoadError.code || "غير متوفر";
      if (clinicSelect) {
        clinicSelect.innerHTML = `<option value="">تعذر تحميل العيادات</option>`;
        clinicSelect.disabled = true;
      }
      if (selectEl) {
        selectEl.innerHTML = `<option value="">اختر العيادة أولاً...</option>`;
        selectEl.disabled = true;
      }
      if (wrap) {
        wrap.innerHTML = `<p class="helper-text">تعذر تحميل الأطباء من Supabase. رمز الخطأ: ${escapeHtml(code)}. التفاصيل: ${escapeHtml(clinicDoctorsLoadError.message || "خطأ غير معروف")}.</p>`;
      }
      renderClinicDates();
      return;
    }

    if (!clinicDoctors.length) {
      if (clinicSelect) {
        clinicSelect.innerHTML = `<option value="">لا توجد عيادات متاحة</option>`;
        clinicSelect.disabled = true;
      }
      if (selectEl) {
        selectEl.innerHTML = `<option value="">اختر العيادة أولاً...</option>`;
        selectEl.disabled = true;
      }
      if (wrap) {
        wrap.innerHTML = `<p class="helper-text">أعاد Supabase صفر صفوف من public.doctors. تحقق من أن الموقع يستخدم المشروع الصحيح، ومن وجود سياسة RLS تسمح بدور anon بقراءة بيانات الأطباء.</p>`;
      }
      renderClinicDates();
      return;
    }

    const clinics = [...new Set(
      clinicDoctors
        .map((doctor) => String(doctor.specialty || doctor.specialization || "").trim())
        .filter(Boolean)
    )];
    if (currentClinicSpecialty && !clinics.includes(currentClinicSpecialty)) {
      currentClinicSpecialty = "";
      selectedDoctorId = null;
      selectedSlotTime = null;
    }

    if (clinicSelect) {
      clinicSelect.disabled = clinics.length === 0;
      clinicSelect.innerHTML =
        `<option value="">اختر العيادة...</option>` +
        clinics.map((clinic) => `<option value="${escapeHtml(clinic)}">${escapeHtml(clinic)}</option>`).join("");
      clinicSelect.value = currentClinicSpecialty;
    }

    const selectedClinicDoctors = clinicDoctors.filter(
      (doctor) => String(doctor.specialty || doctor.specialization || "").trim() === currentClinicSpecialty
    );
    if (!selectedClinicDoctors.some((doctor) => String(doctor.id) === String(selectedDoctorId))) {
      selectedDoctorId = null;
      selectedSlotTime = null;
    }
    if (selectEl) {
      selectEl.disabled = !currentClinicSpecialty || selectedClinicDoctors.length === 0;
      selectEl.innerHTML =
        `<option value="">${currentClinicSpecialty ? "اختر الطبيب..." : "اختر العيادة أولاً..."}</option>` +
        selectedClinicDoctors.map((doctor) => {
          const docName = doctor.full_name || doctor.name || "";
          const inactiveLabel = doctor.is_active === false || doctor.is_active === "false" ? " (غير نشط)" : "";
          return `<option value="${escapeHtml(doctor.id)}">${escapeHtml(docName)}${inactiveLabel}</option>`;
        }).join("");
      selectEl.value = selectedDoctorId ? String(selectedDoctorId) : "";
    }
    if (wrap) {
      wrap.innerHTML = clinics.length
        ? `<p class="helper-text">${currentClinicSpecialty ? `تضم هذه العيادة ${selectedClinicDoctors.length} طبيب. اختر الطبيب من القائمة.` : "اختر العيادة لعرض أطبائها."}</p>`
        : `<p class="helper-text">بيانات الأطباء لا تحتوي على specialty أو specialization لعرض العيادات.</p>`;
    }
    renderClinicDates();
  }

  function renderClinicDates() {
    const dateInput = document.getElementById("clinicBookingDate");
    if (!dateInput) return;

    const doctor = clinicDoctors.find((item) => String(item.id) === String(selectedDoctorId));
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    dateInput.disabled = !doctor;
    dateInput.min = todayStr;
    if (!doctor || (dateInput.value && dateInput.value < todayStr)) {
      dateInput.value = "";
    }
  }

  function openDoctorBookingPanel() {
    const doc = clinicDoctors.find((d) => String(d.id) === String(selectedDoctorId));
    const card = document.getElementById("clinicBookingCard");
    if (!card) return;

    const selectEl = document.getElementById("clinicDoctorSelect");
    if (selectEl && selectedDoctorId) {
      selectEl.value = String(selectedDoctorId);
    }

    const titleEl = document.getElementById("selectedDoctorTitle");
    if (titleEl) {
      titleEl.innerHTML = doc
        ? `<i data-lucide="calendar-plus"></i> حجز: ${escapeHtml(doc.full_name || doc.name || "")} (${escapeHtml(doc.specialty || doc.specialization || "")})`
        : `<i data-lucide="calendar-plus"></i> نموذج الحجز`;
    }

    const noteBox = document.getElementById("doctorScheduleNoteBox");
    const noteText = document.getElementById("doctorScheduleNoteText");
    if (noteBox && noteText) {
      if (doc?.schedule_note && doc.schedule_note.trim()) {
        noteText.textContent = doc.schedule_note.trim();
        noteBox.classList.remove("hidden");
      } else {
        noteBox.classList.add("hidden");
      }
    }

    renderClinicDates();
    renderClinicSlots();
    refreshIcons();
  }

  function renderClinicSlots() {
    const grid = document.getElementById("clinicSlotsGrid");
    const banner = document.getElementById("clinicDayStatusBanner");
    const submitBtn = document.getElementById("clinicBookingSubmitBtn");
    const dateSelect = document.getElementById("clinicBookingDate");
    if (!grid || !banner || !submitBtn || !dateSelect) return;

    const doc = clinicDoctors.find((d) => String(d.id) === String(selectedDoctorId));
    const dateStr = dateSelect.value;
    if (!doc || !dateStr) {
      banner.textContent = "اختر العيادة والطبيب والتاريخ أولاً لعرض المواعيد المتاحة.";
      banner.classList.remove("hidden");
      grid.innerHTML = "";
      submitBtn.disabled = true;
      return;
    }

    const slots = parseDoctorSlots(doc.slots);
    const check = checkDoctorDateAvailability(doc, dateStr);
    if (!check.available) {
      banner.textContent = check.reason;
      banner.classList.remove("hidden");
      grid.innerHTML = "";
      selectedSlotTime = null;
      submitBtn.disabled = true;
      return;
    }
    if (check.reason) {
      banner.textContent = check.reason;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
    const bookedSet = new Set(
      clinicBookings
        .filter(
          (b) =>
            String(b.doctor_id) === String(doc.id) &&
            b.booking_date === dateStr &&
            (b.status === "pending" || b.status === "confirmed")
        )
        .map((b) => String(b.slot_time).slice(0, 5))
    );

    if (selectedSlotTime && bookedSet.has(selectedSlotTime)) {
      selectedSlotTime = null;
    }

    grid.innerHTML = slots
      .map((slot) => {
        const shortSlot = String(slot).slice(0, 5);
        const isBooked = bookedSet.has(shortSlot);
        const isSel = selectedSlotTime === shortSlot;
        return `
      <button type="button" class="slot-btn${isBooked ? " booked" : ""}${isSel ? " selected" : ""}" data-slot="${escapeHtml(shortSlot)}" ${isBooked ? "disabled" : ""}>
        <strong>${escapeHtml(formatTime12h(shortSlot))}</strong>
        <span>${isBooked ? "محجوز" : "متاح"}</span>
      </button>
    `;
      })
      .join("");

    grid.querySelectorAll(".slot-btn:not(:disabled)").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedSlotTime = btn.dataset.slot;
        renderClinicSlots();
      });
    });

    submitBtn.disabled = !selectedSlotTime;
  }

  function renderMyBookings() {
    const wrap = document.getElementById("myBookingsList");
    if (!wrap) return;

    if (!currentUser) {
      wrap.innerHTML = `
        <p class="helper-text" style="margin-bottom:10px;">سجّل الدخول لعرض حجوزاتك ومتابعة حالتها.</p>
        <button type="button" class="btn-soft-sky" id="myBookingsLoginBtn">تسجيل الدخول</button>
      `;
      document.getElementById("myBookingsLoginBtn")?.addEventListener("click", () => openLoginModal("login"));
      return;
    }

    const mine = clinicBookings.filter((b) => String(b.user_id) === String(currentUser.id));
    if (!mine.length) {
      wrap.innerHTML = `<p class="helper-text">لا توجد حجوزات مسجلة لك حاليًا.</p>`;
      return;
    }

    const statusMeta = {
      pending: { label: "قيد المراجعة", cls: "pending" },
      confirmed: { label: "مؤكد", cls: "confirmed" },
      rejected: { label: "مرفوض", cls: "rejected" },
      cancelled: { label: "ملغي", cls: "cancelled" },
    };

    wrap.innerHTML = mine
      .map((b) => {
        const doc = clinicDoctors.find((d) => String(d.id) === String(b.doctor_id));
        const st = statusMeta[b.status] || statusMeta.pending;
        const canCancel = b.status === "pending" || b.status === "confirmed";
        return `
      <div class="booking-card">
        <div class="booking-card-head">
          <strong>${escapeHtml(doc?.full_name || doc?.name || "طبيب العيادة")} <span class="clinic-specialty-pill">${escapeHtml(doc?.specialty || doc?.specialization || "")}</span></strong>
          <span class="booking-status-pill ${st.cls}">${st.label}</span>
        </div>
        <div class="booking-meta-row">
          <span>التاريخ: <strong dir="ltr">${escapeHtml(b.booking_date)}</strong></span>
          <span>الموعد: <strong>${escapeHtml(formatTime12h(String(b.slot_time || "").slice(0, 5)))}</strong></span>
        </div>
        ${b.notes ? `<div class="booking-note-box">ملاحظتك: ${escapeHtml(b.notes)}</div>` : ""}
        ${b.status === "rejected" && b.rejection_reason ? `<div class="booking-note-box danger">سبب الرفض: ${escapeHtml(b.rejection_reason)}</div>` : ""}
        ${b.admin_notes ? `<div class="booking-note-box">ملاحظات الإدارة: ${escapeHtml(b.admin_notes)}</div>` : ""}
        ${canCancel
            ? `<div><button type="button" class="btn-outline-sm cancel-my-booking-btn" data-id="${escapeHtml(b.id)}" style="color:var(--danger);border-color:rgba(239,68,68,0.35);">إلغاء الحجز</button></div>`
            : ""
          }
      </div>
    `;
      })
      .join("");

    wrap.querySelectorAll(".cancel-my-booking-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!window.confirm("هل تريد إلغاء هذا الحجز؟ سيعود الموعد متاحًا للجميع.")) return;
        const sb = getSb();
        if (!sb) return;
        const { error } = await sb
          .from("bookings")
          .update({ status: "cancelled" })
          .eq("id", btn.dataset.id)
          .eq("user_id", currentUser.id);
        if (error) {
          showToast("تعذر إلغاء الحجز: " + error.message, "error");
          return;
        }
        showToast("تم إلغاء الحجز بنجاح", "success");
        await loadSupabaseTables();
      });
    });
  }

  function initClinicsBooking() {
    document.getElementById("clinicSpecialtySelect")?.addEventListener("change", (e) => {
      currentClinicSpecialty = e.target.value || "";
      selectedDoctorId = null;
      selectedSlotTime = null;
      document.getElementById("clinicBookingDate").value = "";
      renderClinicDoctors();
      openDoctorBookingPanel();
    });

    document.getElementById("clinicDoctorSelect")?.addEventListener("change", (e) => {
      selectedDoctorId = e.target.value || null;
      selectedSlotTime = null;
      document.getElementById("clinicBookingDate").value = "";
      renderClinicDoctors();
      openDoctorBookingPanel();
    });

    document.getElementById("clinicBookingDate")?.addEventListener("change", () => {
      selectedSlotTime = null;
      renderClinicSlots();
    });

    renderClinicDoctors();
    openDoctorBookingPanel();

    document.getElementById("clinicBookingForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!currentUser) {
        showToast("يرجى تسجيل الدخول أولاً لإرسال طلب الحجز", "info");
        openLoginModal("login");
        return;
      }
      const sb = getSb();
      if (!sb || !selectedDoctorId || !selectedSlotTime) return;

      const dateStr = document.getElementById("clinicBookingDate").value;
      const notes = document.getElementById("clinicBookingNotes").value.trim() || null;
      const doc = clinicDoctors.find((d) => String(d.id) === String(selectedDoctorId));
      const check = checkDoctorDateAvailability(doc, dateStr);
      if (!check.available) {
        showToast(check.reason, "error");
        return;
      }

      const submitBtn = document.getElementById("clinicBookingSubmitBtn");
      submitBtn.disabled = true;
      try {
        const { error } = await sb.from("bookings").insert({
          user_id: currentUser.id,
          doctor_id: selectedDoctorId,
          booking_date: dateStr,
          slot_time: selectedSlotTime,
          status: "pending",
          notes,
        });

        if (error) {
          showToast("تعذر إرسال طلب الحجز: " + error.message, "error");
          return;
        }

        selectedSlotTime = null;
        document.getElementById("clinicBookingNotes").value = "";
        showToast("تم إرسال طلب الحجز بنجاح وهو الآن قيد المراجعة", "success");
        await loadSupabaseTables();
        switchSubTab("health", "mybookings");
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  function subscribeBookingsRealtime() {
    const sb = getSb();
    if (!sb || typeof sb.channel !== "function") return;
    sb.channel("clinics-bookings-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => {
        loadSupabaseTables();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "doctors" }, () => {
        loadSupabaseTables();
      })
      .subscribe();
  }

  // ==================== ADMIN: BOOKINGS & DOCTORS ====================
  function renderAdminBookings() {
    const wrap = document.getElementById("adminBookingsList");
    if (!wrap || currentUserRole !== "admin") return;

    const filtered = clinicBookings.filter(
      (b) => currentAdminBookingFilter === "ALL" || b.status === currentAdminBookingFilter
    );

    if (!filtered.length) {
      wrap.innerHTML = `<p class="helper-text">لا توجد حجوزات مطابقة حاليًا.</p>`;
      return;
    }

    const statusMeta = {
      pending: { label: "قيد المراجعة", cls: "pending" },
      confirmed: { label: "مؤكد", cls: "confirmed" },
      rejected: { label: "مرفوض", cls: "rejected" },
      cancelled: { label: "ملغي", cls: "cancelled" },
    };

    wrap.innerHTML = filtered
      .map((b) => {
        const doc = clinicDoctors.find((d) => String(d.id) === String(b.doctor_id));
        const prof = profilesById[String(b.user_id)] || {};
        const patientName = prof.full_name || "مستخدم";
        const patientPhone = formatEgyptPhoneDisplay(prof.phone || "");
        const st = statusMeta[b.status] || statusMeta.pending;
        return `
      <div class="booking-card">
        <div class="booking-card-head">
          <strong>${escapeHtml(patientName)}${patientPhone ? ` • <span dir="ltr">${escapeHtml(patientPhone)}</span>` : ""}</strong>
          <span class="booking-status-pill ${st.cls}">${st.label}</span>
        </div>
        <div class="booking-meta-row">
          <span>الطبيب: <strong>${escapeHtml(doc?.full_name || doc?.name || "--")}</strong> (${escapeHtml(doc?.specialty || doc?.specialization || "")})</span>
          <span>التاريخ: <strong dir="ltr">${escapeHtml(b.booking_date)}</strong></span>
          <span>الموعد: <strong>${escapeHtml(formatTime12h(String(b.slot_time || "").slice(0, 5)))}</strong></span>
        </div>
        ${b.notes ? `<div class="booking-note-box">ملاحظة المريض: ${escapeHtml(b.notes)}</div>` : ""}
        <div class="admin-booking-controls">
          <input type="text" id="adminNote-${escapeHtml(b.id)}" placeholder="ملاحظات الإدارة (اختياري)" value="${escapeHtml(b.admin_notes || "")}" />
          <input type="text" id="rejectReason-${escapeHtml(b.id)}" placeholder="سبب الرفض (إجباري عند الرفض)" value="${escapeHtml(b.rejection_reason || "")}" />
          <div class="admin-booking-btns">
            <button type="button" class="btn-emerald admin-confirm-booking-btn" data-id="${escapeHtml(b.id)}">
              <i data-lucide="check"></i> تأكيد الحجز
            </button>
            <button type="button" class="btn-outline-sm admin-reject-booking-btn" data-id="${escapeHtml(b.id)}" style="color:var(--danger);border-color:rgba(239,68,68,0.4);">
              <i data-lucide="x"></i> رفض الحجز
            </button>
          </div>
        </div>
      </div>
    `;
      })
      .join("");

    wrap.querySelectorAll(".admin-confirm-booking-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (currentUserRole !== "admin") return;
        const sb = getSb();
        if (!sb) return;
        const admin_notes = document.getElementById(`adminNote-${btn.dataset.id}`)?.value.trim() || null;
        const { error } = await sb
          .from("bookings")
          .update({ status: "confirmed", admin_notes, rejection_reason: null })
          .eq("id", btn.dataset.id);
        if (error) {
          showToast("تعذر تأكيد الحجز: " + error.message, "error");
          return;
        }
        showToast("تم تأكيد الحجز بنجاح", "success");
        await loadSupabaseTables();
      });
    });

    wrap.querySelectorAll(".admin-reject-booking-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (currentUserRole !== "admin") return;
        const sb = getSb();
        if (!sb) return;
        const rejection_reason = document.getElementById(`rejectReason-${btn.dataset.id}`)?.value.trim() || "";
        if (!rejection_reason) {
          showToast("يرجى كتابة سبب الرفض قبل رفض الحجز", "error");
          return;
        }
        const admin_notes = document.getElementById(`adminNote-${btn.dataset.id}`)?.value.trim() || null;
        const { error } = await sb
          .from("bookings")
          .update({ status: "rejected", rejection_reason, admin_notes })
          .eq("id", btn.dataset.id);
        if (error) {
          showToast("تعذر رفض الحجز: " + error.message, "error");
          return;
        }
        showToast("تم رفض الحجز", "info");
        await loadSupabaseTables();
      });
    });

    refreshIcons();
  }

  function resetDoctorForm() {
    editingDoctorId = null;
    document.getElementById("adminDoctorForm")?.reset();
    document.querySelectorAll('#adminDoctorDays input[type="checkbox"]').forEach((c) => (c.checked = false));
    const activeToggle = document.getElementById("adminDoctorActive");
    if (activeToggle) activeToggle.checked = true;
    const title = document.getElementById("adminDoctorFormTitle");
    if (title) title.textContent = "إضافة طبيب جديد";
    const btn = document.getElementById("adminDoctorSubmitBtn");
    if (btn) btn.textContent = "إضافة طبيب";
    document.getElementById("adminDoctorCancelBtn")?.classList.add("hidden");
  }

  function renderAdminDoctorsCrud() {
    const wrap = document.getElementById("adminDoctorsCrudList");
    if (!wrap || currentUserRole !== "admin") return;
    if (!clinicDoctors.length) {
      wrap.innerHTML = `<p class="helper-text">لا يوجد أطباء مضافون بعد.</p>`;
      return;
    }

    wrap.innerHTML = clinicDoctors
      .map((d) => {
        const isActive = d.is_active !== false && d.is_active !== "false";
        const days = parseWorkingDays(d.working_days).map((i) => DAY_INDEX_LABELS[i]).join("، ");
        const docName = d.full_name || d.name || "";
        return `
      <div class="admin-crud-item">
        <div class="admin-crud-item-info">
          <strong>${escapeHtml(docName)} <span class="clinic-specialty-pill">${escapeHtml(d.specialty || d.specialization || "")}</span></strong>
          <span>${days || "--"} • ${isActive ? "مفعّل" : "متوقف"}${d.schedule_note ? " • " + escapeHtml(d.schedule_note) : ""}</span>
        </div>
        <div class="admin-item-actions">
          <button type="button" class="btn-outline-sm toggle-doctor-active-btn" data-id="${escapeHtml(d.id)}" data-active="${isActive}">
            ${isActive ? "إيقاف" : "تفعيل"}
          </button>
          <button type="button" class="btn-icon-edit edit-doctor-btn" data-id="${escapeHtml(d.id)}" title="تعديل"><i data-lucide="pencil"></i> تعديل</button>
        </div>
      </div>
    `;
      })
      .join("");

    wrap.querySelectorAll(".toggle-doctor-active-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (currentUserRole !== "admin") return;
        const sb = getSb();
        if (!sb) return;
        const nextActive = btn.dataset.active !== "true";
        const { error } = await sb.from("doctors").update({ is_active: nextActive }).eq("id", btn.dataset.id);
        if (error) {
          showToast("تعذر تحديث حالة الطبيب: " + error.message, "error");
          return;
        }
        showToast(nextActive ? "تم تفعيل الطبيب" : "تم إيقاف الطبيب", "success");
        await loadSupabaseTables();
      });
    });

    wrap.querySelectorAll(".edit-doctor-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = clinicDoctors.find((item) => String(item.id) === String(btn.dataset.id));
        if (!d) return;
        editingDoctorId = d.id;
        document.getElementById("adminDoctorName").value = d.full_name || d.name || "";
        document.getElementById("adminDoctorSpecialty").value = d.specialty || d.specialization || "";
        document.getElementById("adminDoctorRecurrence").value = d.recurrence_rule || "weekly";
        document.getElementById("adminDoctorSlots").value = parseDoctorSlots(d.slots).join(", ");
        document.getElementById("adminDoctorNote").value = d.schedule_note || "";
        document.getElementById("adminDoctorActive").checked = d.is_active !== false;
        const daySet = new Set(parseWorkingDays(d.working_days).map(String));
        document.querySelectorAll('#adminDoctorDays input[type="checkbox"]').forEach((c) => {
          c.checked = daySet.has(c.value);
        });
        document.getElementById("adminDoctorFormTitle").textContent = "تعديل بيانات الطبيب";
        document.getElementById("adminDoctorSubmitBtn").textContent = "حفظ التعديل";
        document.getElementById("adminDoctorCancelBtn")?.classList.remove("hidden");
      });
    });

    refreshIcons();
  }

  function initAdminClinicsCrud() {
    document.getElementById("adminDoctorCancelBtn")?.addEventListener("click", resetDoctorForm);

    document.getElementById("adminDoctorForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (currentUserRole !== "admin") return;
      const sb = getSb();
      if (!sb) return;

      const working_days = Array.from(
        document.querySelectorAll('#adminDoctorDays input[type="checkbox"]:checked')
      ).map((c) => Number(c.value));
      const slotsRaw = document.getElementById("adminDoctorSlots").value.trim();
      const slots = slotsRaw
        ? slotsRaw.split(",").map((s) => s.trim()).filter(Boolean)
        : DEFAULT_CLINIC_SLOTS;

      const payload = {
        name: document.getElementById("adminDoctorName").value.trim(),
        specialty: document.getElementById("adminDoctorSpecialty").value,
        recurrence_rule: document.getElementById("adminDoctorRecurrence").value || "weekly",
        working_days,
        slots,
        schedule_note: document.getElementById("adminDoctorNote").value.trim() || null,
        is_active: document.getElementById("adminDoctorActive").checked,
      };

      const { error } = editingDoctorId
        ? await sb.from("doctors").update(payload).eq("id", editingDoctorId)
        : await sb.from("doctors").insert(payload);

      if (error) {
        showToast("تعذر حفظ بيانات الطبيب: " + error.message, "error");
        return;
      }
      showToast(editingDoctorId ? "تم تحديث بيانات الطبيب" : "تمت إضافة الطبيب بنجاح", "success");
      resetDoctorForm();
      await loadSupabaseTables();
    });
  }

  // ==================== SIDEBAR ====================
  function initThemeAndSidebar() {
    document.documentElement.removeAttribute("data-theme");
    try {
      localStorage.removeItem("fisha_theme_mode");
    } catch {
      // ignore storage errors
    }

    const sidebar = document.getElementById("appSidebar");
    const overlay = document.getElementById("sidebarOverlay");
    const openBtn = document.getElementById("sidebarOpenBtn");
    const closeBtn = document.getElementById("sidebarCloseBtn");

    const openSidebar = () => {
      if (!sidebar || !overlay) return;
      overlay.classList.remove("hidden");
      sidebar.classList.add("open");
      sidebar.setAttribute("aria-hidden", "false");
    };

    const closeSidebar = () => {
      if (!sidebar || !overlay) return;
      sidebar.classList.remove("open");
      overlay.classList.add("hidden");
      sidebar.setAttribute("aria-hidden", "true");
    };

    openBtn?.addEventListener("click", openSidebar);
    closeBtn?.addEventListener("click", closeSidebar);
    overlay?.addEventListener("click", closeSidebar);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeSidebar();
    });

    sidebar?.querySelectorAll(".sidebar-item").forEach((item) => {
      item.addEventListener("click", closeSidebar);
    });
  }

  // ==================== BOOTSTRAP ====================
  function init() {
    initThemeAndSidebar();
    initNavigation();
    const notificationTarget = new URLSearchParams(location.search);
    if (notificationTarget.get("tab") === "prayers") {
      switchTab("prayers");
      if (notificationTarget.get("subtab") === "adhkar") switchSubTab("prayers", "adhkar");
    }
    renderBranding();
    renderEventBanner();
    renderPrayerTimesList();
    initPrayerControls();
    initAdhkarChips();
    renderAdhkar();
    renderAmbulance();
    initEmergencyNumbers();
    initBloodFilter();
    renderBloodDonors();
    renderPharmacies();
    renderFares();
    initWorkersFilter();
    renderWorkers();
    initCopyButtons();
    initAdminClinicsCrud();
    initModals();
    initPushPreferences();
    initNotificationAdmin();
    initAdminCrud();
    initAuth();
    subscribeAnnouncementRealtime();
    trackAndLoadSiteViews();

    updateClockAndPrayers();
    setInterval(() => {
      if (!document.hidden) updateClockAndPrayers();
    }, 1000);
    setInterval(() => {
      if (!document.hidden) renderPharmacies();
    }, 60000);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        updateClockAndPrayers();
        renderPharmacies();
      }
    });
    refreshIcons();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
