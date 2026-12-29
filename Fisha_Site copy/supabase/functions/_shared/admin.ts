export async function requireAdmin(req: Request, supabaseAdmin: any) {
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) throw new Error("UNAUTHORIZED");
  const token = auth.slice("Bearer ".length);
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) throw new Error("UNAUTHORIZED");

  const user = data.user;
  const appRole = user.app_metadata?.role;
  if (appRole === "admin") return user;

  const { data: row, error: roleError } = await supabaseAdmin
    .from("notification_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (roleError || !row) throw new Error("FORBIDDEN");
  return user;
}
