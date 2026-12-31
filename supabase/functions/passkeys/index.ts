import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { corsHeaders } from "../_shared/cors.ts";

const productionOrigin = "https://karim123855.github.io";
const rpName = "مبادرة فيشا بنا";
const challengeLifetimeMs = 5 * 60 * 1000;

class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getSupabaseAdmin() {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) throw new HttpError("SERVER_CONFIGURATION_MISSING", 500);
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function getWebAuthnContext(req: Request) {
  const origin = req.headers.get("Origin");
  if (!origin) throw new HttpError("ORIGIN_REQUIRED", 403);

  if (origin === productionOrigin) {
    return { origin, rpID: new URL(origin).hostname };
  }

  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new HttpError("ORIGIN_NOT_ALLOWED", 403);
  }

  if (
    url.protocol === "http:" &&
    url.hostname === "localhost"
  ) {
    return { origin, rpID: url.hostname };
  }

  throw new HttpError("ORIGIN_NOT_ALLOWED", 403);
}

function encodeBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function requireString(value: unknown, name: string) {
  if (typeof value !== "string" || value.length === 0 || value.length > 4096) {
    throw new HttpError(`INVALID_${name.toUpperCase()}`, 400);
  }
  return value;
}

async function getAuthenticatedUser(req: Request, supabase: ReturnType<typeof getSupabaseAdmin>) {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) throw new HttpError("UNAUTHORIZED", 401);

  const { data, error } = await supabase.auth.getUser(authorization.slice("Bearer ".length));
  if (error || !data.user) throw new HttpError("UNAUTHORIZED", 401);
  return data.user;
}

async function saveChallenge(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  challenge: string,
  purpose: "registration" | "authentication",
  userId: string | null,
) {
  const { error: cleanupError } = await supabase
    .from("passkey_challenges")
    .delete()
    .lt("expires_at", new Date().toISOString());
  if (cleanupError) throw new Error("PASSKEY_CHALLENGE_CLEANUP_FAILED");

  const { error } = await supabase.from("passkey_challenges").insert({
    challenge,
    purpose,
    user_id: userId,
    expires_at: new Date(Date.now() + challengeLifetimeMs).toISOString(),
  });
  if (error) throw new Error("PASSKEY_CHALLENGE_SAVE_FAILED");
}

async function consumeChallenge(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  challenge: string,
  purpose: "registration" | "authentication",
  userId?: string,
) {
  let query = supabase
    .from("passkey_challenges")
    .delete()
    .eq("challenge", challenge)
    .eq("purpose", purpose)
    .gt("expires_at", new Date().toISOString());
  if (userId) query = query.eq("user_id", userId);

  const { data, error } = await query.select("challenge, user_id").maybeSingle();
  if (error) throw new Error("PASSKEY_CHALLENGE_LOOKUP_FAILED");
  if (!data) throw new HttpError("CHALLENGE_INVALID_OR_EXPIRED", 400);
  return data;
}

async function handleAction(req: Request, body: Record<string, unknown>) {
  const supabase = getSupabaseAdmin();
  const { origin, rpID } = getWebAuthnContext(req);
  const action = requireString(body.action, "action");

  if (action === "registration-options") {
    const user = await getAuthenticatedUser(req, supabase);
    if (!user.email) throw new HttpError("ACCOUNT_EMAIL_REQUIRED", 400);

    const { data: existing, error: existingError } = await supabase
      .from("passkey_credentials")
      .select("credential_id, transports")
      .eq("user_id", user.id);
    if (existingError) throw new Error("PASSKEY_LOOKUP_FAILED");

    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userName: user.email,
      userDisplayName: user.user_metadata?.full_name || user.email,
      userID: new TextEncoder().encode(user.id),
      attestationType: "none",
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "required",
        userVerification: "required",
      },
      excludeCredentials: (existing || []).map((credential) => ({
        id: credential.credential_id,
        transports: credential.transports,
      })),
      timeout: 60_000,
    });

    await saveChallenge(supabase, options.challenge, "registration", user.id);
    return jsonResponse({ ok: true, options, challenge: options.challenge });
  }

  if (action === "registration-verify") {
    const user = await getAuthenticatedUser(req, supabase);
    const challenge = requireString(body.challenge, "challenge");
    const credential = body.credential;
    if (!credential || typeof credential !== "object") {
      throw new HttpError("INVALID_CREDENTIAL", 400);
    }

    await consumeChallenge(supabase, challenge, "registration", user.id);
    let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
    try {
      verification = await verifyRegistrationResponse({
        response: credential as Parameters<typeof verifyRegistrationResponse>[0]["response"],
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch {
      throw new HttpError("PASSKEY_REGISTRATION_FAILED", 400);
    }

    const info = verification.registrationInfo;
    if (!verification.verified || !info) {
      throw new HttpError("PASSKEY_REGISTRATION_FAILED", 400);
    }

    const { error } = await supabase.from("passkey_credentials").insert({
      credential_id: info.credential.id,
      user_id: user.id,
      webauthn_user_id: encodeBase64Url(new TextEncoder().encode(user.id)),
      public_key: encodeBase64Url(info.credential.publicKey),
      sign_count: info.credential.counter,
      transports: info.credential.transports || [],
      device_type: info.credentialDeviceType,
      backed_up: info.credentialBackedUp,
    });
    if (error?.code === "23505") throw new HttpError("PASSKEY_ALREADY_REGISTERED", 409);
    if (error) throw new Error("PASSKEY_SAVE_FAILED");

    return jsonResponse({ ok: true });
  }

  if (action === "authentication-options") {
    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: [],
      userVerification: "required",
      timeout: 60_000,
    });
    await saveChallenge(supabase, options.challenge, "authentication", null);
    return jsonResponse({ ok: true, options, challenge: options.challenge });
  }

  if (action === "authentication-verify") {
    const challenge = requireString(body.challenge, "challenge");
    const credential = body.credential;
    if (!credential || typeof credential !== "object") {
      throw new HttpError("INVALID_CREDENTIAL", 400);
    }
    const credentialId = requireString(
      (credential as Record<string, unknown>).id,
      "credential_id",
    );

    await consumeChallenge(supabase, challenge, "authentication");
    const { data: stored, error: lookupError } = await supabase
      .from("passkey_credentials")
      .select(
        "credential_id, user_id, webauthn_user_id, public_key, sign_count, transports",
      )
      .eq("credential_id", credentialId)
      .maybeSingle();
    if (lookupError) throw new Error("PASSKEY_LOOKUP_FAILED");
    if (!stored) throw new HttpError("PASSKEY_NOT_FOUND", 401);

    const response = (credential as Record<string, unknown>).response;
    const userHandle =
      response && typeof response === "object"
        ? (response as Record<string, unknown>).userHandle
        : null;
    if (userHandle !== stored.webauthn_user_id) {
      throw new HttpError("PASSKEY_USER_MISMATCH", 401);
    }

    let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
    try {
      verification = await verifyAuthenticationResponse({
        response: credential as Parameters<typeof verifyAuthenticationResponse>[0]["response"],
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: stored.credential_id,
          publicKey: decodeBase64Url(stored.public_key),
          counter: Number(stored.sign_count),
          transports: stored.transports,
        },
      });
    } catch {
      throw new HttpError("PASSKEY_AUTHENTICATION_FAILED", 401);
    }

    if (!verification.verified) throw new HttpError("PASSKEY_AUTHENTICATION_FAILED", 401);

    const { error: updateError } = await supabase
      .from("passkey_credentials")
      .update({
        sign_count: verification.authenticationInfo.newCounter,
        last_used_at: new Date().toISOString(),
      })
      .eq("credential_id", stored.credential_id);
    if (updateError) throw new Error("PASSKEY_COUNTER_UPDATE_FAILED");

    const { data: userData, error: userError } = await supabase.auth.admin.getUserById(
      stored.user_id,
    );
    if (userError || !userData.user?.email) {
      throw new Error("PASSKEY_USER_LOOKUP_FAILED");
    }

    const { data: linkData, error: linkError } = await supabase.auth.admin.generateLink({
      type: "magiclink",
      email: userData.user.email,
    });
    const tokenHash = linkData?.properties?.hashed_token;
    if (linkError || !tokenHash) throw new Error("PASSKEY_SESSION_ISSUE_FAILED");

    return jsonResponse({ ok: true, token_hash: tokenHash });
  }

  throw new HttpError("UNKNOWN_ACTION", 400);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new HttpError("INVALID_JSON", 400);
    }
    body = parsed as Record<string, unknown>;
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 400;
    const message = error instanceof HttpError ? error.message : "INVALID_JSON";
    return jsonResponse({ ok: false, error: message }, status);
  }

  try {
    return await handleAction(req, body);
  } catch (error) {
    if (error instanceof HttpError) {
      return jsonResponse({ ok: false, error: error.message }, error.status);
    }

    console.error("Passkey operation failed:", error);
    return jsonResponse({ ok: false, error: "PASSKEY_OPERATION_FAILED" }, 500);
  }
});
