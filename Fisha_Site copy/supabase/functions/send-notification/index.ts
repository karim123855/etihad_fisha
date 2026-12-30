import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const categories = ["village_news", "announcements", "services", "emergency", "community", "prayers"];
const siteBaseUrl = "https://karim123855.github.io/etihad_fisha/";
const notificationIconUrl = new URL("assets/icons/icon-192.png", siteBaseUrl).href;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey =
      Deno.env.get("FISHA_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const restApiKey = Deno.env.get("ONESIGNAL_REST_API_KEY");
    const oneSignalAppId = Deno.env.get("ONESIGNAL_APP_ID");
    const missingConfiguration = [
      !supabaseUrl && "SUPABASE_URL",
      !serviceRoleKey && "FISHA_SERVICE_ROLE_KEY",
      !restApiKey && "ONESIGNAL_REST_API_KEY",
      !oneSignalAppId && "ONESIGNAL_APP_ID",
    ].filter(Boolean);
    if (missingConfiguration.length) {
      throw new HttpError(
        `SERVER_CONFIGURATION_MISSING: ${missingConfiguration.join(", ")}`,
        500,
      );
    }

    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      throw new HttpError("UNAUTHORIZED", 401);
    }
    const token = authorization.slice("Bearer ".length);
    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const { data: authData, error: authError } = await supabase.auth.getUser(token);
    const user = authData.user;
    if (authError || !user) throw new HttpError("UNAUTHORIZED", 401);

    let isAdmin = user.app_metadata?.role === "admin";
    if (!isAdmin) {
      const { data: adminRow, error: adminError } = await supabase
        .from("notification_admins")
        .select("user_id")
        .eq("user_id", user.id)
        .maybeSingle();
      if (adminError) throw new Error("ADMIN_LOOKUP_FAILED");
      isAdmin = Boolean(adminRow);
    }
    if (!isAdmin) throw new HttpError("FORBIDDEN", 403);

    const body = await req.json();
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 100) : "";
    const message = typeof body.message === "string" ? body.message.trim().slice(0, 1000) : "";
    const category = typeof body.category === "string" ? body.category.trim() : "";
    const targetType = typeof body.target_type === "string" ? body.target_type.trim() : "all";
    const rawUrl = typeof body.target_url === "string" ? body.target_url.trim() : "";
    if (title.length < 2 || message.length < 2) throw new HttpError("INVALID_CONTENT", 400);
    if (!categories.includes(category)) throw new HttpError("INVALID_CATEGORY", 400);
    if (targetType !== "all" && !categories.includes(targetType)) {
      throw new HttpError("INVALID_AUDIENCE", 400);
    }

    let targetUrl: string | null = null;
    if (rawUrl) {
      const parsedUrl = new URL(rawUrl, siteBaseUrl);
      if (parsedUrl.origin !== new URL(siteBaseUrl).origin) {
        throw new HttpError("INVALID_URL", 400);
      }
      targetUrl = parsedUrl.href;
    }

    const requiredCategories = new Set([category]);
    if (targetType !== "all") requiredCategories.add(targetType);
    for (const requiredCategory of requiredCategories) {
      const { data: setting, error: settingError } = await supabase
        .from("notification_settings")
        .select("enabled, manual_enabled")
        .eq("category", requiredCategory)
        .maybeSingle();
      if (settingError) throw new Error("SETTINGS_LOOKUP_FAILED");
      if (!setting?.enabled || !setting.manual_enabled) {
        throw new HttpError("CATEGORY_DISABLED", 403);
      }
    }

    const effectiveAudience = targetType === "all" ? category : targetType;
    const campaignResult = await supabase
      .from("notification_campaigns")
      .insert({
        title,
        message,
        category,
        target_type: targetType,
        target_url: targetUrl,
        created_by: user.id,
        status: "pending",
      })
      .select("id")
      .single();
    if (campaignResult.error) throw new Error("CAMPAIGN_SAVE_FAILED");

    let providerResult: Record<string, unknown>;
    try {
      const providerResponse = await fetch("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Key ${restApiKey}`,
        },
        body: JSON.stringify({
          app_id: oneSignalAppId,
          headings: { ar: title, en: title },
          contents: { ar: message, en: message },
          chrome_web_icon: notificationIconUrl,
          firefox_icon: notificationIconUrl,
          target_channel: "push",
          filters: [
            { field: "tag", key: effectiveAudience, relation: "=", value: "true" },
          ],
          ...(targetUrl ? { url: targetUrl } : {}),
        }),
      });
      providerResult = await providerResponse.json().catch(() => ({}));
      if (!providerResponse.ok) {
        throw new Error(`ONESIGNAL_HTTP_${providerResponse.status}`);
      }
    } catch (error) {
      await supabase.from("notification_campaigns").update({
        status: "failed",
        error_message: error instanceof Error ? error.message : "ONESIGNAL_SEND_FAILED",
      }).eq("id", campaignResult.data.id);
      throw error;
    }

    const { error: updateError } = await supabase
      .from("notification_campaigns")
      .update({
        status: "submitted",
        onesignal_notification_id: providerResult.id ?? null,
        sent_at: new Date().toISOString(),
      })
      .eq("id", campaignResult.data.id);
    if (updateError) throw new Error("CAMPAIGN_STATUS_UPDATE_FAILED");

    return jsonResponse({
      ok: true,
      campaign_id: campaignResult.data.id,
      provider: { id: providerResult.id ?? null },
    });
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 400;
    const message = error instanceof Error ? error.message : "REQUEST_FAILED";
    return jsonResponse({ ok: false, error: message }, status);
  }
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

class HttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
