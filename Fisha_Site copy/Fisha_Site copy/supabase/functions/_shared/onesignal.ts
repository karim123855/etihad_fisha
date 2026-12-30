export function categoryFilter(category: string) {
  return [{ field: "tag", key: category, relation: "=", value: "true" }];
}

export async function sendOneSignal(payload: Record<string, unknown>) {
  const appId = Deno.env.get("ONESIGNAL_APP_ID");
  const restKey = Deno.env.get("ONESIGNAL_REST_API_KEY");
  if (!appId || !restKey) throw new Error("ONESIGNAL_NOT_CONFIGURED");

  const response = await fetch("https://api.onesignal.com/notifications", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Key ${restKey}`,
    },
    body: JSON.stringify({ app_id: appId, ...payload }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`ONESIGNAL_${response.status}: ${JSON.stringify(result)}`);
  }
  return result;
}
