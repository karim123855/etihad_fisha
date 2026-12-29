import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: corsHeaders });

  const secret = req.headers.get("x-notification-secret");
  if (!Deno.env.get("NOTIFICATION_WEBHOOK_SECRET") ||
      secret !== Deno.env.get("NOTIFICATION_WEBHOOK_SECRET")) {
    return new Response(JSON.stringify({ ok: false, error: "INVALID_WEBHOOK_SECRET" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();
    const eventType = String(body.event_type || "").trim();
    const payload = body.payload || {};
    if (!eventType) throw new Error("INVALID_EVENT");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: rule } = await supabase
      .from("notification_event_rules")
      .select("*")
      .eq("event_type", eventType)
      .maybeSingle();
    if (!rule?.enabled) return new Response(JSON.stringify({ ok: true, queued: false }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

    const { data: setting } = await supabase
      .from("notification_settings")
      .select("enabled, automatic_enabled")
      .eq("category", rule.category)
      .maybeSingle();
    if (!setting?.enabled || !setting.automatic_enabled) {
      return new Response(JSON.stringify({ ok: true, queued: false }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const render = (template: string) => template.replace(/\{\{(\w+)\}\}/g, (_match, key) =>
      String(payload[key] ?? ""));
    const title = render(rule.title_template).trim().slice(0, 100);
    const message = render(rule.message_template).trim().slice(0, 1000);
    const targetUrl = render(rule.target_url_template || "./").trim();
    const idempotencyKey = String(body.idempotency_key || `${eventType}:${payload.id || crypto.randomUUID()}`);

    const { error } = await supabase.from("notification_outbox").upsert({
      event_type: eventType,
      category: rule.category,
      title,
      message,
      target_url: targetUrl || null,
      payload,
      idempotency_key: idempotencyKey,
      status: "pending",
    }, { onConflict: "idempotency_key", ignoreDuplicates: true });
    if (error) throw error;

    return new Response(JSON.stringify({ ok: true, queued: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(JSON.stringify({ ok: false, error: String(error) }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
