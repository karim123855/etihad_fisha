import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "../_shared/cors.ts";
import { categoryFilter, sendOneSignal } from "../_shared/onesignal.ts";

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
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: jobs, error } = await supabase
      .from("notification_outbox")
      .select("*")
      .eq("status", "pending")
      .lt("attempts", 5)
      .order("created_at", { ascending: true })
      .limit(20);
    if (error) throw error;

    let processed = 0;
    for (const job of jobs || []) {
      await supabase.from("notification_outbox").update({
        attempts: job.attempts + 1,
      }).eq("id", job.id);
      try {
        const { data: setting } = await supabase
          .from("notification_settings")
          .select("enabled, automatic_enabled")
          .eq("category", job.category)
          .maybeSingle();
        if (!setting?.enabled || !setting.automatic_enabled) {
          await supabase.from("notification_outbox").update({
            status: "skipped",
            processed_at: new Date().toISOString(),
          }).eq("id", job.id);
          continue;
        }

        const result = await sendOneSignal({
          headings: { ar: job.title, en: job.title },
          contents: { ar: job.message, en: job.message },
          filters: categoryFilter(job.category),
          target_channel: "push",
          ...(job.target_url ? { url: job.target_url } : {}),
        });
        await supabase.from("notification_outbox").update({
          status: "submitted",
          processed_at: new Date().toISOString(),
          payload: { ...job.payload, onesignal_notification_id: result.id ?? null },
        }).eq("id", job.id);
        processed++;
      } catch (sendError) {
        const attempts = job.attempts + 1;
        await supabase.from("notification_outbox").update({
          status: attempts >= 5 ? "failed" : "pending",
          last_error: String(sendError),
          processed_at: attempts >= 5 ? new Date().toISOString() : null,
        }).eq("id", job.id);
      }
    }
    return new Response(JSON.stringify({ ok: true, processed }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(JSON.stringify({ ok: false, error: String(error) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
