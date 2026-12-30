(function () {
  const SUPABASE_URL = "https://ynsepojjkhlgabbtmdce.supabase.co";
  const SUPABASE_KEY = "sb_publishable_WPXUHavj36E4TGHylay2Pg_zNPJtPvL";

  if (window.supabase && typeof window.supabase.createClient === "function") {
    window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  } else {
    console.error("Supabase JS SDK not loaded.");
    window.supabaseClient = null;
  }
})();
