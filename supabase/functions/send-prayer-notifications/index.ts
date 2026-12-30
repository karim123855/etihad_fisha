import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const prayerNames: Record<string, string> = {
  fajr: "الفجر",
  sunrise: "الشروق",
  dhuhr: "الظهر",
  asr: "العصر",
  maghrib: "المغرب",
  isha: "العشاء",
};
const siteUrl = "https://karim123855.github.io/etihad_fisha/?tab=prayers";
const cairoFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Cairo",
  hour12: false,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

Deno.serve(async (req) => {
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  const expectedSecret = Deno.env.get("PRAYER_NOTIFICATION_CRON_SECRET");
  if (!expectedSecret || req.headers.get("x-prayer-cron-secret") !== expectedSecret) {
    return jsonResponse({ ok: false, error: "UNAUTHORIZED" }, 401);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey =
      Deno.env.get("FISHA_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const oneSignalAppId = Deno.env.get("ONESIGNAL_APP_ID");
    const oneSignalRestApiKey = Deno.env.get("ONESIGNAL_REST_API_KEY");
    if (!supabaseUrl || !serviceRoleKey || !oneSignalAppId || !oneSignalRestApiKey) {
      const missingConfiguration = [
        !supabaseUrl && "SUPABASE_URL",
        !serviceRoleKey && "FISHA_SERVICE_ROLE_KEY",
        !oneSignalAppId && "ONESIGNAL_APP_ID",
        !oneSignalRestApiKey && "ONESIGNAL_REST_API_KEY",
      ].filter(Boolean);
      throw new Error(`SERVER_CONFIGURATION_MISSING: ${missingConfiguration.join(", ")}`);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const settingResult = await supabase
      .from("notification_settings")
      .select("enabled, automatic_enabled")
      .eq("category", "prayers")
      .maybeSingle();
    if (settingResult.error) throw settingResult.error;

    const now = new Date();
    const cairoNow = getCairoTimeParts(now);
    const prayerTimes = getCairoPrayerTimesMap(now);
    const nowMinute = cairoNow.hour * 60 + cairoNow.minute;
    const dueJobs: Array<ReturnType<typeof makeJob>> = [];

    for (const [prayerKey, time] of Object.entries(prayerTimes)) {
      const [hour, minute] = time.split(":").map(Number);
      const prayerMinute = hour * 60 + minute;
      const prayerDelay = minutesSince(prayerMinute, nowMinute);
      if (prayerDelay !== null) {
        dueJobs.push(makeJob(
          cairoNow.dateKey,
          prayerKey,
          "prayer",
          minuteStart(now, prayerDelay),
        ));
      }
      const adhkarDelay = minutesSince((prayerMinute + 15) % 1440, nowMinute);
      if (prayerKey !== "sunrise" && adhkarDelay !== null) {
        dueJobs.push(makeJob(
          cairoNow.dateKey,
          prayerKey,
          "adhkar",
          minuteStart(now, adhkarDelay),
        ));
      }
    }

    if (settingResult.data?.enabled && settingResult.data.automatic_enabled) {
      for (const job of dueJobs) {
        const { error } = await supabase
          .from("prayer_notification_jobs")
          .upsert(job, {
            onConflict: "cairo_date,prayer_key,notification_type",
            ignoreDuplicates: true,
          });
        if (error) throw error;
      }
    } else {
      const { error } = await supabase
        .from("prayer_notification_jobs")
        .update({ status: "skipped", processed_at: now.toISOString() })
        .eq("status", "pending")
        .lte("scheduled_at", now.toISOString());
      if (error) throw error;
      return jsonResponse({ ok: true, skipped: "PRAYER_CATEGORY_DISABLED" });
    }

    const tenMinutesAgo = new Date(now.getTime() - 10 * 60_000).toISOString();
    const expireResult = await supabase
      .from("prayer_notification_jobs")
      .update({
        status: "failed",
        last_error: "JOB_EXPIRED_AFTER_RETRY_WINDOW",
        processed_at: now.toISOString(),
      })
      .eq("status", "pending")
      .lt("scheduled_at", tenMinutesAgo);
    if (expireResult.error) throw expireResult.error;

    const jobsResult = await supabase
      .from("prayer_notification_jobs")
      .select("*")
      .eq("status", "pending")
      .lt("attempts", 5)
      .lte("scheduled_at", now.toISOString())
      .gte("scheduled_at", tenMinutesAgo)
      .order("scheduled_at", { ascending: true })
      .limit(20);
    if (jobsResult.error) throw jobsResult.error;

    let submitted = 0;
    let retrying = 0;
    let failed = 0;
    for (const job of jobsResult.data || []) {
      const attempts = job.attempts + 1;
      const attemptResult = await supabase
        .from("prayer_notification_jobs")
        .update({ attempts })
        .eq("idempotency_key", job.idempotency_key);
      if (attemptResult.error) throw attemptResult.error;

      try {
        const response = await fetch("https://api.onesignal.com/notifications", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Key ${oneSignalRestApiKey}`,
          },
          body: JSON.stringify({
            app_id: oneSignalAppId,
            headings: { ar: job.title, en: job.title },
            contents: { ar: job.message, en: job.message },
            target_channel: "push",
            filters: [
              { field: "tag", key: "prayers", relation: "=", value: "true" },
              { field: "tag", key: job.preference_tag, relation: "=", value: "true" },
              ...(job.notification_type === "adhkar"
                ? [{ field: "tag", key: "prayer_adhkar", relation: "=", value: "true" }]
                : []),
            ],
            url: job.notification_type === "adhkar"
              ? `${siteUrl}&subtab=adhkar`
              : siteUrl,
          }),
        });
        const providerResult = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(`ONESIGNAL_HTTP_${response.status}: ${JSON.stringify(providerResult)}`);
        }

        const updateResult = await supabase
          .from("prayer_notification_jobs")
          .update({
            status: "submitted",
            onesignal_notification_id: providerResult.id ?? null,
            last_error: null,
            processed_at: new Date().toISOString(),
          })
          .eq("idempotency_key", job.idempotency_key);
        if (updateResult.error) throw updateResult.error;
        submitted++;
      } catch (error) {
        const isFinalAttempt = attempts >= 5;
        const updateResult = await supabase
          .from("prayer_notification_jobs")
          .update({
            status: isFinalAttempt ? "failed" : "pending",
            last_error: String(error),
            processed_at: isFinalAttempt ? new Date().toISOString() : null,
          })
          .eq("idempotency_key", job.idempotency_key);
        if (updateResult.error) throw updateResult.error;
        if (isFinalAttempt) failed++;
        else retrying++;
        console.error("Prayer notification delivery failed:", job.idempotency_key, error);
      }
    }

    return jsonResponse({ ok: true, submitted, retrying, failed });
  } catch (error) {
    console.error("Prayer notification scheduler failed:", error);
    return jsonResponse({
      ok: false,
      error: error instanceof Error ? error.message : "REQUEST_FAILED",
    }, 500);
  }
});

function getCairoTimeParts(date: Date) {
  const parts: Record<string, string> = {};
  for (const part of cairoFormatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return {
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

function minutesSince(targetMinute: number, currentMinute: number) {
  const elapsed = currentMinute - targetMinute;
  return elapsed >= 0 && elapsed <= 2 ? elapsed : null;
}

function minuteStart(now: Date, minutesAgo: number) {
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000 - minutesAgo * 60_000).toISOString();
}

function getCairoPrayerTimesMap(date: Date) {
  const { dateKey } = getCairoTimeParts(date);
  const [yearValue, monthValue, day] = dateKey.split("-").map(Number);
  const utcNoon = new Date(Date.UTC(yearValue, monthValue - 1, day, 12, 0, 0));
  const cairoAtNoon = getCairoTimeParts(utcNoon);
  const timezoneOffset = cairoAtNoon.hour - 12;

  const latitude = 30.0444;
  const longitude = 31.2357;
  const radians = Math.PI / 180;
  const degrees = 180 / Math.PI;

  let year = yearValue;
  let month = monthValue;
  if (month <= 2) {
    year -= 1;
    month += 12;
  }
  const century = Math.floor(year / 100);
  const gregorianCorrection = 2 - century + Math.floor(century / 4);
  const julianDay =
    Math.floor(365.25 * (year + 4716)) +
    Math.floor(30.6001 * (month + 1)) +
    day +
    gregorianCorrection -
    1524.5;

  const dayCount = julianDay + 0.5 - longitude / 360 - 2451545.0;
  const meanAnomaly = ((357.529 + 0.98560028 * dayCount) % 360) * radians;
  const meanLongitude = (280.459 + 0.98564736 * dayCount) % 360;
  const eclipticLongitude =
    ((meanLongitude + 1.915 * Math.sin(meanAnomaly) + 0.02 * Math.sin(2 * meanAnomaly)) % 360) *
    radians;
  const obliquity = (23.439 - 0.00000036 * dayCount) * radians;

  let rightAscension =
    (Math.atan2(
      Math.cos(obliquity) * Math.sin(eclipticLongitude),
      Math.cos(eclipticLongitude),
    ) *
      degrees) /
    15;
  rightAscension = ((rightAscension % 24) + 24) % 24;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(eclipticLongitude)) * degrees;
  let equationOfTime = meanLongitude / 15 - rightAscension;
  if (equationOfTime > 12) equationOfTime -= 24;
  if (equationOfTime < -12) equationOfTime += 24;

  const hourAngle = (angleDegrees: number) => {
    const cosineHourAngle =
      (Math.sin(angleDegrees * radians) -
        Math.sin(latitude * radians) * Math.sin(declination * radians)) /
      (Math.cos(latitude * radians) * Math.cos(declination * radians));
    const clamped = Math.max(-1, Math.min(1, cosineHourAngle));
    return (Math.acos(clamped) * degrees) / 15;
  };

  const solarNoon = 12 + timezoneOffset - longitude / 15 - equationOfTime;
  const asrAngle =
    Math.atan(1 / (1 + Math.tan(Math.abs(latitude - declination) * radians))) * degrees;
  const formatTime = (hours: number) => {
    const totalMinutes = Math.round(hours * 60);
    const hour = ((Math.floor(totalMinutes / 60) % 24) + 24) % 24;
    const minute = ((totalMinutes % 60) + 60) % 60;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  };

  return {
    fajr: formatTime(solarNoon - hourAngle(-19.5)),
    sunrise: formatTime(solarNoon - hourAngle(-0.833)),
    dhuhr: formatTime(solarNoon),
    asr: formatTime(solarNoon + hourAngle(asrAngle)),
    maghrib: formatTime(solarNoon + hourAngle(-0.833)),
    isha: formatTime(solarNoon + hourAngle(-17.5)),
  };
}

function makeJob(
  cairoDate: string,
  prayerKey: string,
  notificationType: "prayer" | "adhkar",
  scheduledAt: string,
) {
  const prayerName = prayerNames[prayerKey];
  const isAdhkar = notificationType === "adhkar";
  return {
    idempotency_key: `${cairoDate}:${prayerKey}:${notificationType}`,
    cairo_date: cairoDate,
    prayer_key: prayerKey,
    notification_type: notificationType,
    preference_tag: `prayer_${prayerKey}`,
    title: isAdhkar
      ? "تذكير بأذكار ما بعد الصلاة"
      : `حان الآن موعد صلاة ${prayerName}`,
    message: isAdhkar
      ? "اضغط لفتح شاشة الأذكار والتسبيح"
      : "تقبل الله طاعتكم — قرية فيشا بنا",
    scheduled_at: scheduledAt,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
