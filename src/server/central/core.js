/**
 * TRUSTGRID central authentication and Supabase -> Apps Script sync. Server only.
 *
 * Edit only shared/central-auth/core.js, then run `node shared/central-auth/sync.mjs`.
 * The copies inside each application are generated, because every app deploys on its own.
 */

const AUTH_TIMEOUT_MS = 10_000;
const SHEET_TIMEOUT_MS = 55_000;
const REFRESH_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const PENDING_MAX_AGE_SECONDS = 10 * 60;
const MAX_REQUEST_BYTES = 4_500_000;
const PAYLOAD_BUCKET = "central-payloads";

export const APPLICATION_IDS = [
  "online_application",
  "video_portal",
  "online_testing",
  "hackathon_submission",
];

export class CentralAuthError extends Error {
  constructor(message, status, code = "") {
    super(message);
    this.name = "CentralAuthError";
    this.status = status;
    this.code = code;
  }
}

export class CentralAuthUnavailableError extends CentralAuthError {
  constructor() {
    super("Central sign-in is temporarily unavailable. Please try again later.", 503);
    this.name = "CentralAuthUnavailableError";
  }
}

export function normalizeCentralEmail(email) {
  return String(email ?? "")
    .trim()
    .toLowerCase();
}

/* ------------------------------------------------------------------ helpers */

const encoder = new TextEncoder();

function toBase64Url(text) {
  let binary = "";
  for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function safeEquals(a, b) {
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function parseCookies(header) {
  const cookies = {};
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index < 1) continue;
    try {
      cookies[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      // A malformed cookie is the same as no cookie.
    }
  }
  return cookies;
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function readClaims(accessToken) {
  try {
    const claims = JSON.parse(fromBase64Url(accessToken.split(".")[1]));
    return claims && typeof claims === "object" ? claims : {};
  } catch {
    return {};
  }
}

function isSession(value) {
  return (
    typeof value?.access_token === "string" &&
    typeof value.refresh_token === "string" &&
    typeof value.expires_in === "number" &&
    typeof value.user?.id === "string"
  );
}

const SECRET_KEYS =
  /^(password|passwords?_?hash|confirm_?password|current_?password|token|access_?token|refresh_?token|session_?token|csrf_?token|api_?secret|admin_?key)$/i;

/** Passwords and tokens never reach the database copy or a Google Sheet. */
export function stripSecrets(value) {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !SECRET_KEYS.test(key))
      .map(([key, item]) => [key, stripSecrets(item)]),
  );
}

function stripFiles(value) {
  if (Array.isArray(value)) return value.map(stripFiles);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "base64")
      .map(([key, item]) => [key, stripFiles(item)]),
  );
}

/* Best effort only: each server instance counts separately. Supabase enforces its own limits too. */
const attemptCounts = new Map();
function tooManyAttempts(key, limit, windowMs) {
  const now = Date.now();
  if (attemptCounts.size > 5000) attemptCounts.clear();
  const entry = attemptCounts.get(key);
  if (!entry || entry.resetAt < now) {
    attemptCounts.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

/** The answers of provisionCandidate that mean an account was opened just now. */
const OPENED = ["created", "relinked"];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const clientIp = (request) =>
  (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";

/* -------------------------------------------------- candidate credentials */

/** Returns YYYY-MM-DD for a real date given as YYYY-MM-DD or DD/MM/YYYY, otherwise null. */
export function parseBirthDate(value) {
  const text = String(value ?? "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const local = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  const parts = iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : null;
  if (!parts) return null;
  const date = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  return parsed.getTime() < Date.now() ? date : null;
}

/**
 * First 4 letters of the name in capitals + last 4 mobile digits + 2-digit birth day.
 * Spaces and punctuation in the name are skipped. Returns an error code for incomplete data.
 */
export function buildCandidateCredential(candidate) {
  const email = normalizeCentralEmail(candidate.email);
  const letters = String(candidate.full_name ?? "")
    .normalize("NFKD")
    .replace(/[^A-Za-z]/g, "")
    .toUpperCase();
  const digits = String(candidate.mobile_number ?? "").replace(/\D/g, "");
  const birthDate = parseBirthDate(candidate.date_of_birth);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "invalid_email" };
  if (letters.length < 4) return { error: "invalid_name" };
  if (digits.length < 10 || digits.length > 15) return { error: "invalid_mobile" };
  if (!birthDate) return { error: "invalid_date_of_birth" };
  return { email, password: letters.slice(0, 4) + digits.slice(-4) + birthDate.slice(-2) };
}

/** What to tell a person whose details cannot be turned into a login. */
export const CREDENTIAL_PROBLEMS = {
  invalid_email: "Enter a valid email address.",
  invalid_name: "Enter the full name, with at least 4 letters (A to Z).",
  invalid_mobile: "Enter the mobile number, with at least 10 digits.",
  invalid_date_of_birth: "Enter the date of birth.",
};

/* -------------------------------------------------------------------- core */

export function createCentralAuth(options) {
  const { applicationId, cookiePrefix } = options;
  const env = (name) => process.env[name]?.trim() || "";
  const cacheMs = options.sessionCacheMs ?? 0;
  const requireAdminMfa =
    options.requireAdminMfa !== false &&
    env("CENTRAL_REQUIRE_ADMIN_MFA").toLowerCase() !== "false";
  const requireCandidateOtp =
    options.requireCandidateOtp !== false &&
    env("CENTRAL_REQUIRE_CANDIDATE_OTP").toLowerCase() !== "false";
  const accessDenied =
    options.accessDeniedMessage ?? "Your access to this application is not active.";
  const cookieNames = {
    access: `${cookiePrefix}_central_access`,
    refresh: `${cookiePrefix}_central_refresh`,
    pending: `${cookiePrefix}_central_pending`,
    device: `${cookiePrefix}_central_device`,
  };
  const sessionCache = new Map();
  const ownRecords = new Set();

  function getConfig() {
    const serviceRoleKey = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SECRET_KEY");
    const publishableKey = env("SUPABASE_PUBLISHABLE_KEY");
    let url;
    try {
      url = new URL(env("SUPABASE_URL"));
    } catch {
      throw new CentralAuthUnavailableError();
    }
    const isLocal = env("NODE_ENV") !== "production" && url.hostname === "localhost";
    if (!serviceRoleKey || !publishableKey || (url.protocol !== "https:" && !isLocal)) {
      throw new CentralAuthUnavailableError();
    }
    return { url: url.origin, publishableKey, serviceRoleKey };
  }

  async function supabase(path, init) {
    try {
      return await fetch(`${getConfig().url}${path}`, {
        ...init,
        signal: AbortSignal.timeout(init.timeoutMs ?? AUTH_TIMEOUT_MS),
      });
    } catch {
      throw new CentralAuthUnavailableError();
    }
  }

  /** A call made as the person signing in. */
  function authRequest(path, { method = "POST", accessToken, body } = {}) {
    const headers = new Headers({
      apikey: getConfig().publishableKey,
      "Content-Type": "application/json",
    });
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    return supabase(path, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  /** A call made with the server-only key. */
  function adminRequest(path, init = {}) {
    const { serviceRoleKey } = getConfig();
    const headers = new Headers({
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
    });
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    return supabase(path, { ...init, headers });
  }

  async function rpc(name, args) {
    const response = await adminRequest(`/rest/v1/rpc/${name}`, {
      method: "POST",
      body: JSON.stringify(args),
    });
    if (!response.ok) throw new CentralAuthUnavailableError();
    return readJson(response);
  }

  async function writeAuditLog(entry) {
    const response = await adminRequest("/rest/v1/central_audit_logs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(entry),
    });
    if (!response.ok) throw new CentralAuthUnavailableError();
  }

  const auditSignIn = (action, result, authUserId, errorCode) =>
    writeAuditLog({
      ...(authUserId ? { actor_auth_user_id: authUserId } : {}),
      action,
      result,
      entity_type: "authentication",
      entity_id: applicationId,
      ...(errorCode ? { error_code: errorCode } : {}),
    });

  /* ---------------------------------------------------------------- cookies */

  function cookie(request, name, value, maxAge) {
    const { protocol, hostname } = new URL(request.url);
    const isLocal = hostname === "localhost" || hostname === "127.0.0.1";
    return [
      `${name}=${encodeURIComponent(value)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${maxAge}`,
      ...(protocol === "https:" || !isLocal ? ["Secure"] : []),
    ].join("; ");
  }

  const sessionCookies = (request, session) => [
    cookie(
      request,
      cookieNames.access,
      session.access_token,
      Math.max(1, Math.min(session.expires_in, 3600)),
    ),
    cookie(request, cookieNames.refresh, session.refresh_token, REFRESH_MAX_AGE_SECONDS),
  ];
  const clearPendingCookies = (request) => [cookie(request, cookieNames.pending, "", 0)];
  const clearSessionCookies = (request) => [
    cookie(request, cookieNames.access, "", 0),
    cookie(request, cookieNames.refresh, "", 0),
  ];

  async function seal(purpose, data, maxAgeSeconds) {
    const payload = toBase64Url(
      JSON.stringify({ ...data, exp: Date.now() + maxAgeSeconds * 1000 }),
    );
    const mac = await hmacHex(getConfig().serviceRoleKey, `central.${purpose}.${payload}`);
    return `${payload}.${mac}`;
  }

  async function unseal(purpose, value) {
    const [payload, mac] = (value ?? "").split(".");
    if (!payload || !mac) return null;
    const expected = await hmacHex(getConfig().serviceRoleKey, `central.${purpose}.${payload}`);
    if (!safeEquals(mac, expected)) return null;
    try {
      const data = JSON.parse(fromBase64Url(payload));
      return data.exp > Date.now() ? data : null;
    } catch {
      return null;
    }
  }

  const deviceDays = () => {
    const days = Number.parseInt(env("CENTRAL_TRUSTED_DEVICE_DAYS") || "30", 10);
    return Number.isFinite(days) ? Math.max(0, Math.min(days, 90)) : 30;
  };

  async function isTrustedDevice(request, authUserId) {
    const value = parseCookies(request.headers.get("cookie"))[cookieNames.device];
    return value ? (await unseal("device", value))?.id === authUserId : false;
  }

  /* ------------------------------------------------------------- identities */

  async function resolveCandidate(authUserId) {
    const rows = await rpc("resolve_candidate_app_access", {
      p_auth_user_id: authUserId,
      p_application_id: applicationId,
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (typeof row?.candidate_id !== "string" || typeof row.email !== "string") return null;
    return {
      authUserId,
      candidateId: row.candidate_id,
      portalUserId: row.portal_user_id,
      fullName: row.full_name,
      email: normalizeCentralEmail(row.email),
      mobileNumber: row.mobile_number,
      dateOfBirth: row.date_of_birth ?? null,
      appRecordId: row.app_record_id ?? null,
    };
  }

  async function resolveRole(authUserId) {
    const role = await rpc("resolve_active_platform_role", { p_auth_user_id: authUserId });
    return role === "super_admin" || role === "reviewer" ? role : null;
  }

  function toAdminIdentity(user, role) {
    if (!user.email) throw new CentralAuthError("Administrator account is incomplete.", 403);
    const name = user.user_metadata?.full_name ?? user.user_metadata?.name;
    const fallback = role === "super_admin" ? "Super Administrator" : "Reviewer";
    return {
      authUserId: user.id,
      email: normalizeCentralEmail(user.email),
      fullName: typeof name === "string" && name.trim() ? name.trim() : fallback,
      role,
    };
  }

  async function fetchUser(accessToken) {
    const response = await authRequest("/auth/v1/user", { method: "GET", accessToken });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new CentralAuthUnavailableError();
    const user = await readJson(response);
    return typeof user?.id === "string" ? user : null;
  }

  async function endSession(accessToken, scope) {
    const response = await authRequest(`/auth/v1/logout?scope=${scope}`, { accessToken });
    if (!response.ok && response.status < 500) return;
    if (!response.ok) throw new CentralAuthUnavailableError();
  }

  /* ---------------------------------------------------------------- sign-in */

  async function checkPassword(email, password) {
    const normalized = normalizeCentralEmail(email);
    if (tooManyAttempts(`${applicationId}:password:${normalized}`, 10, 15 * 60_000)) {
      throw new CentralAuthError("Too many sign-in attempts. Please try again in 15 minutes.", 429);
    }
    const first = await tryPassword(normalized, password);
    if (first.session || first.isUnconfirmed) return first;
    // A person added to the candidate list gets the account at their first sign-in.
    const { status } = await openAccount({ email: normalized });
    return OPENED.includes(status) ? tryPassword(normalized, password) : first;
  }

  async function tryPassword(email, password) {
    const response = await authRequest("/auth/v1/token?grant_type=password", {
      body: { email, password },
    });
    const body = await readJson(response);
    if (response.ok && isSession(body)) return { session: body };
    if (response.status >= 500) throw new CentralAuthUnavailableError();
    if (response.status === 429) {
      throw new CentralAuthError("Too many sign-in attempts. Please try again shortly.", 429);
    }
    // Supabase reports this only after the password itself was correct.
    const isUnconfirmed = [body?.error_code, body?.code].includes("email_not_confirmed");
    return { session: null, isUnconfirmed };
  }

  async function sendEmailCode(request, email, isConfirmed) {
    const response = isConfirmed
      ? await authRequest("/auth/v1/otp", { body: { email, create_user: false } })
      : await authRequest("/auth/v1/resend", { body: { type: "signup", email } });
    // 429 means a code was sent moments ago, so the previous one is still the one to enter.
    if (response.status >= 500) throw new CentralAuthUnavailableError();
    if (!response.ok && response.status !== 429) {
      throw new CentralAuthError("The sign-in code could not be sent. Please try again.", 502);
    }
    const pending = await seal(
      "pending",
      {
        kind: "email",
        email,
        verifyType: isConfirmed ? "email" : "signup",
        nonce: crypto.randomUUID(),
      },
      PENDING_MAX_AGE_SECONDS,
    );
    return {
      step: "email_code",
      message: "Enter the sign-in code we sent to your registered email address.",
      cookieHeaders: [cookie(request, cookieNames.pending, pending, PENDING_MAX_AGE_SECONDS)],
    };
  }

  async function finishCandidate(request, session, { rememberDevice }) {
    const identity = await resolveCandidate(session.user.id);
    if (!identity) {
      await endSession(session.access_token, "local").catch(() => {});
      await auditSignIn("candidate.login", "denied", session.user.id, "portal_access_not_active");
      throw new CentralAuthError(accessDenied, 403);
    }
    await auditSignIn("candidate.login", "success", session.user.id);
    const cookieHeaders = sessionCookies(request, session);
    const days = deviceDays();
    if (rememberDevice) {
      if (days > 0) {
        const device = await seal("device", { id: session.user.id }, days * 86_400);
        cookieHeaders.push(cookie(request, cookieNames.device, device, days * 86_400));
      }
      cookieHeaders.push(...clearPendingCookies(request));
    }
    return { identity, cookieHeaders };
  }

  async function confirmUnconfirmedEmail(email) {
    const query = new URLSearchParams({ filter: email, page: "1", per_page: "50" });
    const lookup = await adminRequest(`/auth/v1/admin/users?${query}`);
    if (!lookup.ok) throw new CentralAuthUnavailableError();
    const user = ((await readJson(lookup))?.users ?? []).find(
      (item) => normalizeCentralEmail(item.email) === email,
    );
    if (!user?.id) throw new CentralAuthUnavailableError();
    const updated = await adminRequest(`/auth/v1/admin/users/${user.id}`, {
      method: "PUT",
      body: JSON.stringify({ email_confirm: true }),
    });
    if (!updated.ok) throw new CentralAuthUnavailableError();
  }

  /**
   * Candidate passwords can be worked out from personal details, so by default a password alone
   * requires an email verification code on unrecognized devices unless OTP is disabled for the portal.
   */
  async function signInCandidate(email, password, request) {
    const normalized = normalizeCentralEmail(email);
    let { session, isUnconfirmed } = await checkPassword(normalized, password);
    if (isUnconfirmed) {
      if (requireCandidateOtp) return sendEmailCode(request, normalized, false);
      // Supabase returns email_not_confirmed only after checking that the password matches.
      await confirmUnconfirmedEmail(normalized);
      ({ session } = await tryPassword(normalized, password));
    }
    if (!session) {
      await auditSignIn("candidate.login", "failure", null, "invalid_credentials");
      throw new CentralAuthError("The email address or password is not correct.", 401);
    }
    return continueCandidate(normalized, session, request);
  }

  async function continueCandidate(email, session, request) {
    if (!requireCandidateOtp || (await isTrustedDevice(request, session.user.id))) {
      return finishCandidate(request, session, { rememberDevice: false });
    }
    const identity = await resolveCandidate(session.user.id);
    await endSession(session.access_token, "local").catch(() => {});
    if (!identity) {
      await auditSignIn("candidate.login", "denied", session.user.id, "portal_access_not_active");
      throw new CentralAuthError(accessDenied, 403);
    }
    return sendEmailCode(request, email, true);
  }

  async function readPending(request, kind) {
    const value = parseCookies(request.headers.get("cookie"))[cookieNames.pending];
    const pending = value ? await unseal("pending", value) : null;
    if (!pending || pending.kind !== kind) {
      throw new CentralAuthError(
        kind === "signup_email"
          ? "Your email verification session expired. Please start signup again or sign in."
          : "Your sign-in expired. Enter your email and password again.",
        401,
        "restart",
      );
    }
    if (tooManyAttempts(`${applicationId}:code:${pending.nonce}`, 6, 15 * 60_000)) {
      throw new CentralAuthError(
        kind === "signup_email"
          ? "Too many incorrect verification codes. Request a new code or start again."
          : "Too many incorrect codes. Sign in again to get a new one.",
        429,
        "restart",
      );
    }
    return pending;
  }

  async function verifyCandidateCode(request, code) {
    const pending = await readPending(request, "email");
    const response = await authRequest("/auth/v1/verify", {
      body: {
        type: pending.verifyType || "email",
        email: pending.email,
        token: String(code).trim(),
      },
    });
    const session = await readJson(response);
    if (!response.ok || !isSession(session)) {
      if (response.status >= 500) throw new CentralAuthUnavailableError();
      await auditSignIn("candidate.login", "failure", null, "invalid_email_code");
      throw new CentralAuthError("That code is not correct or has expired.", 401);
    }
    return finishCandidate(request, session, { rememberDevice: true });
  }

  /* ------------------------------------------------------- administrator MFA */

  async function listTotpFactors(accessToken) {
    const user = await fetchUser(accessToken);
    if (!user) throw new CentralAuthError("Your sign-in expired. Please sign in again.", 401);
    return (user.factors ?? []).filter((factor) => factor.factor_type === "totp");
  }

  async function verifyTotp(accessToken, factorId, code) {
    const path = `/auth/v1/factors/${encodeURIComponent(factorId)}`;
    const challenge = await authRequest(`${path}/challenge`, { accessToken, body: {} });
    const challengeId = (await readJson(challenge))?.id;
    if (!challenge.ok || typeof challengeId !== "string") {
      if (challenge.status >= 500) throw new CentralAuthUnavailableError();
      throw new CentralAuthError("The authenticator code could not be verified.", 401);
    }
    const verification = await authRequest(`${path}/verify`, {
      accessToken,
      body: { challenge_id: challengeId, code },
    });
    const session = await readJson(verification);
    if (!verification.ok || !isSession(session)) {
      if (verification.status >= 500) throw new CentralAuthUnavailableError();
      throw new CentralAuthError("The authenticator code is not valid.", 401);
    }
    const claims = readClaims(session.access_token);
    if (claims.aal !== "aal2" || claims.sub !== session.user.id) {
      throw new CentralAuthError("Multi-factor verification was not completed.", 403);
    }
    return session;
  }

  async function finishAdmin(request, session, role) {
    const identity = toAdminIdentity(session.user, role);
    await auditSignIn("admin.login", "success", identity.authUserId);
    return {
      identity,
      cookieHeaders: [...sessionCookies(request, session), ...clearPendingCookies(request)],
    };
  }

  async function continueAdmin(session, role, code, request) {
    if (role !== "super_admin" || !requireAdminMfa) {
      return finishAdmin(request, session, role);
    }
    const factor = (await listTotpFactors(session.access_token)).find(
      (item) => item.status === "verified",
    );
    if (!factor) {
      throw new CentralAuthError(
        options.mfaSetupMessage ??
          "Set up your authenticator in the Loom Video Portal admin sign-in first, then sign in here.",
        403,
        "mfa_not_enrolled",
      );
    }
    if (code)
      return finishAdmin(request, await verifyTotp(session.access_token, factor.id, code), role);
    const pending = await seal(
      "pending",
      {
        kind: "totp",
        accessToken: session.access_token,
        factorId: factor.id,
        nonce: crypto.randomUUID(),
      },
      PENDING_MAX_AGE_SECONDS,
    );
    return {
      step: "totp",
      message: "Enter the code from your Super Admin authenticator.",
      cookieHeaders: [cookie(request, cookieNames.pending, pending, PENDING_MAX_AGE_SECONDS)],
    };
  }

  async function signInAdmin(email, password, code, request) {
    const { session, isUnconfirmed } = await checkPassword(email, password);
    if (isUnconfirmed) {
      throw new CentralAuthError("Verify the administrator email before signing in.", 403);
    }
    if (!session) {
      await auditSignIn("admin.login", "failure", null, "invalid_credentials");
      throw new CentralAuthError("Invalid administrator or reviewer credentials.", 401);
    }
    const role = await resolveRole(session.user.id);
    if (!role || (role === "reviewer" && !options.allowReviewers)) {
      await endSession(session.access_token, "local").catch(() => {});
      await auditSignIn("admin.login", "denied", session.user.id, "role_not_active");
      throw new CentralAuthError("Access denied for this administrator account.", 403);
    }
    return continueAdmin(session, role, code, request);
  }

  async function verifyAdminCode(request, code) {
    const pending = await readPending(request, "totp");
    const session = await verifyTotp(pending.accessToken, pending.factorId, String(code).trim());
    return finishAdmin(request, session, "super_admin");
  }

  /** For the sign-in page that candidates and the administrator share. */
  async function signInAny(email, password, request) {
    const normalized = normalizeCentralEmail(email);
    let { session, isUnconfirmed } = await checkPassword(normalized, password);
    if (isUnconfirmed) {
      if (requireCandidateOtp) return sendEmailCode(request, normalized, false);
      const query = new URLSearchParams({ filter: normalized, page: "1", per_page: "50" });
      const lookup = await adminRequest(`/auth/v1/admin/users?${query}`);
      if (!lookup.ok) throw new CentralAuthUnavailableError();
      const pendingUser = ((await readJson(lookup))?.users ?? []).find(
        (item) => normalizeCentralEmail(item.email) === normalized,
      );
      if (!pendingUser?.id || (await resolveRole(pendingUser.id))) {
        throw new CentralAuthError("Verify the administrator email before signing in.", 403);
      }
      await confirmUnconfirmedEmail(normalized);
      ({ session } = await tryPassword(normalized, password));
    }
    if (!session) {
      await auditSignIn("login", "failure", null, "invalid_credentials");
      throw new CentralAuthError("The email address or password is not correct.", 401);
    }
    const role = await resolveRole(session.user.id);
    return role
      ? continueAdmin(session, role, "", request)
      : continueCandidate(normalized, session, request);
  }

  async function beginMfaEnrollment(email, password, request) {
    const { session } = await checkPassword(email, password);
    if (!session) throw new CentralAuthError("Invalid administrator credentials.", 401);
    if ((await resolveRole(session.user.id)) !== "super_admin") {
      throw new CentralAuthError("Only the active Super Admin may enroll MFA.", 403);
    }
    const factors = await listTotpFactors(session.access_token);
    if (factors.some((factor) => factor.status === "verified")) {
      throw new CentralAuthError(
        "Super Admin MFA is already enrolled. Sign in with an authenticator code.",
        409,
      );
    }
    // The QR code is shown only once, so an unfinished setup has to start over.
    for (const factor of factors) {
      await authRequest(`/auth/v1/factors/${encodeURIComponent(factor.id)}`, {
        method: "DELETE",
        accessToken: session.access_token,
      });
    }
    const response = await authRequest("/auth/v1/factors", {
      accessToken: session.access_token,
      body: { factor_type: "totp", friendly_name: "TRUSTGRID Super Admin", issuer: "TRUSTGRID.AI" },
    });
    const factor = await readJson(response);
    if (!response.ok || typeof factor?.id !== "string" || !factor.totp?.qr_code) {
      if (response.status >= 500) throw new CentralAuthUnavailableError();
      throw new CentralAuthError("Super Admin MFA setup could not be started.", 400);
    }
    const qrCode = factor.totp.qr_code;
    const pending = await seal(
      "pending",
      {
        kind: "totp",
        accessToken: session.access_token,
        factorId: factor.id,
        nonce: crypto.randomUUID(),
      },
      PENDING_MAX_AGE_SECONDS,
    );
    return {
      factorId: factor.id,
      qrCode: qrCode.startsWith("data:")
        ? qrCode
        : `data:image/svg+xml;utf-8,${encodeURIComponent(qrCode)}`,
      cookieHeaders: [cookie(request, cookieNames.pending, pending, PENDING_MAX_AGE_SECONDS)],
    };
  }

  async function completeMfaEnrollment(request, factorId, code) {
    const pending = await readPending(request, "totp");
    if (pending.factorId !== factorId) {
      throw new CentralAuthError("MFA setup expired. Start again.", 401);
    }
    const session = await verifyTotp(pending.accessToken, factorId, code);
    if ((await resolveRole(session.user.id)) !== "super_admin") {
      throw new CentralAuthError("Only the active Super Admin may enroll MFA.", 403);
    }
    await auditSignIn("admin.mfa_enrolled", "success", session.user.id);
    return finishAdmin(request, session, "super_admin");
  }

  /* --------------------------------------------------------------- sessions */

  /** Null when there is no session cookie at all. */
  async function resolveSession(request) {
    const cookies = parseCookies(request.headers.get("cookie"));
    let accessToken = cookies[cookieNames.access];
    const refreshToken = cookies[cookieNames.refresh];
    if (!accessToken && !refreshToken) return null;

    const cacheKey = `${accessToken}|${cookies[cookieNames.device] ?? ""}`;
    const cached = accessToken && cacheMs > 0 ? sessionCache.get(cacheKey) : undefined;
    if (cached && cached.until > Date.now()) return { ...cached.value, cookieHeaders: [] };

    let user = accessToken ? await fetchUser(accessToken) : null;
    let refreshed = null;
    if (!user && refreshToken) {
      const response = await authRequest("/auth/v1/token?grant_type=refresh_token", {
        body: { refresh_token: refreshToken },
      });
      if (response.status >= 500 || response.status === 429)
        throw new CentralAuthUnavailableError();
      const body = await readJson(response);
      if (response.ok && isSession(body)) {
        refreshed = body;
        accessToken = body.access_token;
        user = body.user;
      }
    }

    const signedOut = {
      identity: null,
      adminIdentity: null,
      cookieHeaders: clearSessionCookies(request),
    };
    if (!user?.email_confirmed_at) return signedOut;

    const claims = readClaims(accessToken);
    if (claims.sub !== user.id) return signedOut;
    const role = await resolveRole(user.id);
    let value;
    if (role) {
      if (
        role === "super_admin"
          ? requireAdminMfa && claims.aal !== "aal2"
          : !options.allowReviewers
      ) {
        return signedOut;
      }
      value = { identity: null, adminIdentity: toAdminIdentity(user, role) };
    } else {
      // A session opened with the password alone counts only on a device that passed the email code, unless OTP is disabled.
      const methods = (claims.amr ?? []).map((entry) => entry?.method ?? entry);
      const isStrong = methods.some((method) => method && method !== "password");
      if (requireCandidateOtp && !isStrong && !(await isTrustedDevice(request, user.id))) {
        return signedOut;
      }
      const identity = await resolveCandidate(user.id);
      if (!identity) return signedOut;
      value = { identity, adminIdentity: null };
    }
    if (cacheMs > 0) {
      if (sessionCache.size > 500) sessionCache.clear();
      sessionCache.set(`${accessToken}|${cookies[cookieNames.device] ?? ""}`, {
        value,
        until: Date.now() + cacheMs,
      });
    }
    return { ...value, cookieHeaders: refreshed ? sessionCookies(request, refreshed) : [] };
  }

  async function signOut(request) {
    const accessToken = parseCookies(request.headers.get("cookie"))[cookieNames.access];
    sessionCache.clear();
    // Local scope: signing out of one application leaves the other three signed in.
    if (accessToken) await endSession(accessToken, "local");
    return clearSessionCookies(request);
  }

  /* --------------------------------------------------------------- passwords */

  async function requestPasswordRecovery(email, request) {
    let redirectTo;
    try {
      const configured = env("CENTRAL_PASSWORD_RESET_URL") || env("APPLICATION_BASE_URL");
      if (configured) {
        redirectTo = configured.includes("/reset-password")
          ? new URL(configured)
          : new URL("/reset-password", configured);
      } else if (request) {
        const reqUrl = new URL(request.url);
        const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
        const proto = request.headers.get("x-forwarded-proto") ?? reqUrl.protocol.replace(":", "");
        const origin = host ? `${proto}://${host}` : reqUrl.origin;
        redirectTo = new URL("/reset-password", origin);
      } else {
        throw new Error("No base URL");
      }
    } catch {
      throw new CentralAuthUnavailableError();
    }
    if (redirectTo.protocol !== "https:" && redirectTo.hostname !== "localhost") {
      throw new CentralAuthUnavailableError();
    }
    const response = await authRequest(
      `/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo.toString())}`,
      { body: { email: normalizeCentralEmail(email) } },
    );
    if (response.status === 429) {
      throw new CentralAuthError("Too many requests. Please try again later.", 429);
    }
    if (response.status >= 500) throw new CentralAuthUnavailableError();
  }

  async function resetPassword(accessToken, password) {
    const response = await authRequest("/auth/v1/user", {
      method: "PUT",
      accessToken,
      body: { password },
    });
    if (response.status >= 500) throw new CentralAuthUnavailableError();
    if (!response.ok) {
      throw new CentralAuthError(
        "This link has expired or was already used. Please request a new one.",
        400,
      );
    }
  }

  async function changePassword(request, currentPassword, newPassword) {
    const accessToken = parseCookies(request.headers.get("cookie"))[cookieNames.access];
    const user = accessToken ? await fetchUser(accessToken) : null;
    if (!user?.email) throw new CentralAuthError("Authentication required.", 401);
    const { session } = await checkPassword(user.email, currentPassword);
    if (!session || session.user.id !== user.id) {
      throw new CentralAuthError("Your current password is not correct.", 400);
    }
    await endSession(session.access_token, "local").catch(() => {});
    const update = await authRequest("/auth/v1/user", {
      method: "PUT",
      accessToken,
      body: { password: newPassword },
    });
    if (update.status === 401) throw new CentralAuthError("Authentication required.", 401);
    if (!update.ok) throw new CentralAuthUnavailableError();
    await auditSignIn("candidate.password_changed", "success", user.id);
    return [];
  }

  /* ------------------------------------------- Supabase -> Apps Script sync */

  async function linkCandidate(details) {
    const id = await rpc("link_central_candidate", {
      p_email: normalizeCentralEmail(details.email),
      p_full_name: details.fullName ?? null,
      p_mobile_number: details.mobileNumber ?? null,
      p_date_of_birth: parseBirthDate(details.dateOfBirth),
    });
    return typeof id === "string" ? id : null;
  }

  /**
   * Opens the account of a person on the candidate list who has none yet, with the password made
   * from their details. With all details given, a new person is added to the list first.
   * Someone who has an account, or whose account was closed, stays exactly as they are.
   */
  async function openAccount(details, { confirmEmail = !requireCandidateOtp } = {}) {
    let candidateId = null;
    try {
      candidateId = await linkCandidate(details);
      if (!candidateId) return { candidateId, status: "unknown" };
      const query = new URLSearchParams({
        select:
          "id,full_name,email,mobile_number,date_of_birth,auth_user_id,account_status,provisioning_attempts",
        id: `eq.${candidateId}`,
      });
      const response = await adminRequest(`/rest/v1/student_contacts?${query}`);
      if (!response.ok) throw new CentralAuthUnavailableError();
      const contact = (await readJson(response))?.[0];
      if (
        !contact ||
        contact.auth_user_id ||
        !["pending", "active"].includes(contact.account_status)
      ) {
        return { candidateId, status: "exists" };
      }
      const result = await provisionCandidate(adminRequest, contact, {
        dryRun: false,
        confirmEmail,
      });
      if (result.errorCode) {
        console.warn(`[central-auth] No account for ${candidateId}: ${result.errorCode}`);
      }
      return { candidateId, status: result.status };
    } catch (error) {
      // The next sign-in tries again, so the form or sign-in that asked for it goes on.
      console.warn("[central-auth] The account could not be opened.", error);
      return { candidateId, status: "failed" };
    }
  }

  /** The number without its country code, so the same number is found however it was written. */
  const localNumber = (mobile) => String(mobile ?? "").replace(/\D/g, "").slice(-10);

  async function isMobileTaken(mobile) {
    const number = localNumber(mobile);
    const query = new URLSearchParams({
      select: "mobile_number",
      mobile_number: `like.*${number.slice(-4)}`,
      limit: "1000",
    });
    const response = await adminRequest(`/rest/v1/student_contacts?${query}`);
    if (!response.ok) throw new CentralAuthUnavailableError();
    return (await readJson(response)).some((row) => localNumber(row.mobile_number) === number);
  }

  /**
   * Sign-up: a new person gets one account for all four applications, verifies email ownership
   * via OTP, and then sees their generated password once. An existing person is never changed.
   */
  async function registerCandidate(request, details) {
    const person = {
      id: crypto.randomUUID(),
      full_name: String(details.fullName ?? "").trim().replace(/\s+/g, " "),
      email: normalizeCentralEmail(details.email),
      mobile_number: String(details.mobileNumber ?? "").trim(),
      date_of_birth: details.dateOfBirth,
    };
    const { error } = buildCandidateCredential(person);
    if (error) throw new CentralAuthError(CREDENTIAL_PROBLEMS[error], 400, error);
    if (person.full_name.length > 100 || person.email.length > 254) {
      throw new CentralAuthError("Your name or email address is too long.", 400);
    }
    if (tooManyAttempts(`${applicationId}:register:${clientIp(request)}`, 60, 60_000)) {
      throw new CentralAuthError("Too many sign-ups at once. Please try again in a minute.", 429);
    }

    const registered = (message) => new CentralAuthError(message, 409, "already_registered");
    const emailTaken =
      "This email address is already registered. Please sign in with your existing credentials.";
    const known = await openAccount({ email: person.email });
    if (known.status === "failed") throw new CentralAuthUnavailableError();
    if (known.status === "invalid" || known.status === "needs_review") {
      throw registered(
        "This email address is on our list, but its details need a correction. Please contact the program team.",
      );
    }
    if (known.candidateId) throw registered(emailTaken);
    // Finds an account that is not on the candidate list, such as an administrator's.
    const check = await provisionCandidate(adminRequest, person);
    if (check.status !== "ready") throw registered(emailTaken);
    if (await isMobileTaken(person.mobile_number)) {
      throw registered(
        "This mobile number is already registered. Please sign in with your existing credentials.",
      );
    }

    const { candidateId, status } = await openAccount(
      {
        email: person.email,
        fullName: person.full_name,
        mobileNumber: person.mobile_number,
        dateOfBirth: person.date_of_birth,
      },
      { confirmEmail: false },
    );
    const isOpen = OPENED.includes(status);
    await auditSignIn(
      "candidate.register",
      isOpen ? "success" : "failure",
      null,
      isOpen ? null : `account_${status}`,
    );
    if (!candidateId || !isOpen) {
      throw new CentralAuthError("Your account could not be created. Please try again.", 503);
    }

    const sendRes = await authRequest("/auth/v1/resend", {
      body: { type: "signup", email: person.email },
    });
    if (sendRes.status >= 500 || (!sendRes.ok && sendRes.status !== 429)) {
      if (status === "created") {
        const contactRes = await adminRequest(
          `/rest/v1/student_contacts?select=auth_user_id&id=eq.${candidateId}`,
        ).catch(() => null);
        const createdAuthUserId = contactRes?.ok
          ? (await readJson(contactRes))?.[0]?.auth_user_id
          : null;
        if (createdAuthUserId) {
          await adminRequest(`/auth/v1/admin/users/${createdAuthUserId}`, {
            method: "DELETE",
          }).catch(() => {});
        }
        await adminRequest(`/rest/v1/student_contacts?id=eq.${candidateId}`, {
          method: "DELETE",
        }).catch(() => {});
      }
      if (sendRes.status >= 500) throw new CentralAuthUnavailableError();
      throw new CentralAuthError("The verification code could not be sent. Please try again.", 502);
    }

    const pending = await seal(
      "pending",
      {
        kind: "signup_email",
        email: person.email,
        candidateId,
        verifyType: "signup",
        nonce: crypto.randomUUID(),
      },
      PENDING_MAX_AGE_SECONDS,
    );
    return {
      candidateId,
      email: person.email,
      fullName: person.full_name,
      mobileNumber: person.mobile_number,
      step: "signup_email_code",
      message: "Enter the verification code sent to your registered email address.",
      cookieHeaders: [cookie(request, cookieNames.pending, pending, PENDING_MAX_AGE_SECONDS)],
    };
  }

  async function resendSignupCode(request) {
    const pending = await readPending(request, "signup_email");
    if (tooManyAttempts(`${applicationId}:resend_signup:${pending.nonce}`, 5, 15 * 60_000)) {
      throw new CentralAuthError(
        "Too many code requests. Please wait a few minutes and try again.",
        429,
      );
    }
    const response = await authRequest("/auth/v1/resend", {
      body: { type: "signup", email: pending.email },
    });
    if (response.status >= 500) throw new CentralAuthUnavailableError();
    if (!response.ok && response.status !== 429) {
      throw new CentralAuthError("The verification code could not be sent. Please try again.", 502);
    }
    const refreshed = await seal(
      "pending",
      {
        kind: "signup_email",
        email: pending.email,
        candidateId: pending.candidateId,
        verifyType: "signup",
        nonce: pending.nonce,
      },
      PENDING_MAX_AGE_SECONDS,
    );
    return {
      step: "signup_email_code",
      email: pending.email,
      message: "A new verification code was sent to your registered email address.",
      cookieHeaders: [cookie(request, cookieNames.pending, refreshed, PENDING_MAX_AGE_SECONDS)],
    };
  }

  async function verifySignupCode(request, code) {
    const pending = await readPending(request, "signup_email");
    const response = await authRequest("/auth/v1/verify", {
      body: {
        type: pending.verifyType || "signup",
        email: pending.email,
        token: String(code).trim(),
      },
    });
    const session = await readJson(response);
    if (!response.ok || !isSession(session)) {
      if (response.status >= 500) throw new CentralAuthUnavailableError();
      await auditSignIn("candidate.signup_verify", "failure", null, "invalid_email_code");
      throw new CentralAuthError("That verification code is not correct or has expired.", 401);
    }
    await endSession(session.access_token, "local").catch(() => {});

    const contactQuery = new URLSearchParams({
      select: "id,full_name,email,mobile_number,date_of_birth,account_status,created_at",
      id: `eq.${pending.candidateId}`,
    });
    const contactRes = await adminRequest(`/rest/v1/student_contacts?${contactQuery}`);
    if (!contactRes.ok) throw new CentralAuthUnavailableError();
    const contact = (await readJson(contactRes))?.[0];
    const credential = contact ? buildCandidateCredential(contact) : { error: "missing" };
    if (credential.error) {
      throw new CentralAuthError("Your account credentials could not be finalized.", 500);
    }

    await auditSignIn("candidate.signup_verified", "success", session.user.id);

    if (options.syncCandidateOnVerify !== false && env("APPS_SCRIPT_URL")) {
      const nowIso = new Date().toISOString();
      await syncRecord({
        recordType: "syncCandidate",
        recordKey: contact.id,
        candidateId: contact.id,
        actorAuthUserId: session.user.id,
        payload: {
          action: "syncCandidate",
          candidate: {
            candidateId: contact.id,
            fullName: contact.full_name,
            email: credential.email,
            mobileNumber: contact.mobile_number,
            dateOfBirth: contact.date_of_birth,
            registrationDate: contact.created_at || nowIso,
            accountStatus: contact.account_status || "active",
            applicationStatus: "Registered",
            lastUpdated: nowIso,
          },
        },
      }).catch((syncError) => {
        console.warn("[central-sync] Signup candidate sync deferred.", syncError);
      });
    }

    return {
      verified: true,
      candidateId: contact.id,
      email: credential.email,
      fullName: contact.full_name,
      mobileNumber: contact.mobile_number,
      dateOfBirth: contact.date_of_birth,
      generatedPassword: credential.password,
      message: "Use these credentials to log in to all four applications.",
      cookieHeaders: clearPendingCookies(request),
    };
  }

  async function saveAppRecordId(candidateId, appRecordId) {
    const query = new URLSearchParams({
      candidate_id: `eq.${candidateId}`,
      application_id: `eq.${applicationId}`,
    });
    const response = await adminRequest(`/rest/v1/candidate_app_access?${query}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ app_record_id: appRecordId, updated_at: new Date().toISOString() }),
    });
    sessionCache.clear();
    return response.ok;
  }

  async function findSyncRecord(
    recordType,
    recordKey,
    columns = "candidate_id,sync_status,response",
  ) {
    const query = new URLSearchParams({
      select: columns,
      application_id: `eq.${applicationId}`,
      record_type: `eq.${recordType}`,
      record_key: `eq.${recordKey}`,
      limit: "1",
    });
    const response = await adminRequest(`/rest/v1/central_sync_records?${query}`);
    if (!response.ok) throw new CentralAuthUnavailableError();
    return (await readJson(response))?.[0] ?? null;
  }

  async function saveSyncRecord(entry) {
    const now = Date.now();
    const response = await adminRequest(
      "/rest/v1/central_sync_records?on_conflict=application_id,record_type,record_key",
      {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({
          application_id: applicationId,
          record_type: entry.recordType,
          record_key: entry.recordKey || crypto.randomUUID(),
          revision: crypto.randomUUID(),
          candidate_id: entry.candidateId ?? null,
          actor_auth_user_id: entry.actorAuthUserId ?? null,
          payload: entry.payloadPath ? stripFiles(entry.payload) : entry.payload,
          payload_path: entry.payloadPath ?? null,
          response: null,
          sync_status: "pending",
          attempts: 0,
          next_attempt_at: new Date(now + 5 * 60_000).toISOString(),
          last_error: null,
          synced_at: null,
          updated_at: new Date(now).toISOString(),
        }),
      },
    );
    const row = response.ok ? (await readJson(response))?.[0] : null;
    if (!row?.id) {
      throw new CentralAuthError("Your data could not be saved. Please try again.", 503);
    }
    return row;
  }

  async function markSyncRecord(row, outcome) {
    // The revision stops a slow reply from marking a newer version of the record as synced.
    const query = new URLSearchParams({ id: `eq.${row.id}`, revision: `eq.${row.revision}` });
    await adminRequest(`/rest/v1/central_sync_records?${query}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        sync_status: outcome.state,
        response: outcome.result ?? null,
        last_error: outcome.error?.slice(0, 500) ?? null,
        synced_at: outcome.state === "synced" ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      }),
    });
  }

  function readOutcome(result, isRetry) {
    const failed =
      result.success === false ||
      result.ok === false ||
      result.synced === false ||
      result.status === "error";
    if (!failed) return { state: "synced", result };
    const error = String(result.message || result.error || "The sheet rejected this record.");
    // An earlier attempt may have reached the sheet even though its reply was lost.
    if (isRetry && /already (been )?(registered|submitted|exists)|duplicate/i.test(error)) {
      return { state: "synced", result };
    }
    const text = `${error} ${result.error ?? ""}`;
    const isTemporary =
      /unauthorized|time[d]?[ -]?out|busy|quota|too many|HTTP \d|fetch failed/i.test(text) ||
      (isRetry && /rate limit/i.test(text));
    return { state: isTemporary ? "pending" : "rejected", result, error };
  }

  async function deliver(row, payload, send, isRetry) {
    let outcome;
    try {
      const result = await send(payload, row);
      outcome =
        result && typeof result === "object"
          ? readOutcome(result, isRetry)
          : { state: "pending", error: "Apps Script did not return JSON." };
    } catch (error) {
      outcome = { state: "pending", error: error instanceof Error ? error.message : String(error) };
    }
    if (outcome.state !== "synced") {
      console.warn(
        `[central-sync] ${applicationId} ${row.record_type}: ${outcome.state}`,
        outcome.error,
      );
    }
    await markSyncRecord(row, outcome).catch(() => {});
    return outcome;
  }

  /** Saves to Supabase first, then sends. A failed send stays queued and is retried. */
  async function syncRecord(entry, send = sendToAppsScript) {
    const payload = stripSecrets(entry.payload);
    const row = await saveSyncRecord({ ...entry, payload });
    return deliver(row, payload, send, false);
  }

  async function retryPending(send = sendToAppsScript, limit = 10) {
    const rows = await rpc("claim_central_sync_records", {
      p_application_id: applicationId,
      p_limit: limit,
    });
    const counts = { synced: 0, pending: 0, rejected: 0 };
    for (const row of Array.isArray(rows) ? rows : []) {
      const payload = row.payload_path ? await loadPayload(row.payload_path) : row.payload;
      const outcome = payload
        ? await deliver(row, payload, send, true)
        : { state: "pending", error: "Stored payload could not be read." };
      counts[outcome.state] += 1;
    }
    return counts;
  }

  /** The secret itself is never sent: each call carries a signature that expires. */
  async function signScriptCall(action, requestId) {
    const secret = env("APPS_SCRIPT_SYNC_SECRET");
    if (!env("APPS_SCRIPT_URL") || secret.length < 32) {
      throw new Error("APPS_SCRIPT_URL or APPS_SCRIPT_SYNC_SECRET is not configured.");
    }
    const centralTs = String(Date.now());
    return {
      centralTs,
      centralRequestId: requestId,
      centralSignature: await hmacHex(secret, `${centralTs}.${requestId}.${action}`),
    };
  }

  async function sendToAppsScript(payload, row) {
    const action = String(payload.action ?? "");
    const response = await fetch(env("APPS_SCRIPT_URL"), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        ...payload,
        ...(await signScriptCall(action, `${row.id}:${row.revision}`)),
        ...(row.candidate_id ? { centralCandidateId: row.candidate_id } : {}),
      }),
      signal: AbortSignal.timeout(SHEET_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Apps Script returned HTTP ${response.status}.`);
    return response.json();
  }

  async function readFromAppsScript(params) {
    const url = new URL(env("APPS_SCRIPT_URL") || "invalid:");
    const signature = await signScriptCall(String(params.action ?? ""), crypto.randomUUID());
    for (const [key, value] of Object.entries({ ...params, ...signature })) {
      url.searchParams.set(key, String(value));
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(SHEET_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`Apps Script returned HTTP ${response.status}.`);
    return response;
  }

  /* ---------------------------------------------------------- large payloads */

  async function createUploadUrl() {
    const path = `${applicationId}/${crypto.randomUUID()}.json`;
    const response = await adminRequest(
      `/storage/v1/object/upload/sign/${PAYLOAD_BUCKET}/${path}`,
      { method: "POST", body: "{}" },
    );
    const url = (await readJson(response))?.url;
    if (!response.ok || typeof url !== "string") throw new CentralAuthUnavailableError();
    return { path, uploadUrl: `${getConfig().url}/storage/v1${url}` };
  }

  async function loadPayload(path) {
    const isOwnPath = new RegExp(`^${applicationId}/[0-9a-f-]{36}\\.json$`).test(path);
    if (!isOwnPath) return null;
    const response = await adminRequest(`/storage/v1/object/${PAYLOAD_BUCKET}/${path}`, {
      timeoutMs: 30_000,
    });
    return response.ok ? readJson(response) : null;
  }

  /* ------------------------------------------------------- one HTTP endpoint */

  const json = (body, status = 200, cookieHeaders = []) => {
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    for (const header of cookieHeaders) headers.append("Set-Cookie", header);
    return new Response(JSON.stringify(body), { status, headers });
  };

  const helpers = {
    adminRequest,
    findSyncRecord,
    linkCandidate,
    openAccount,
    readFromAppsScript,
    saveAppRecordId,
    syncRecord,
  };

  function toPublicUser(session) {
    if (session.adminIdentity) {
      const { email, fullName, role } = session.adminIdentity;
      return { role, email, fullName };
    }
    const { candidateId, email, fullName, mobileNumber, appRecordId } = session.identity;
    return { role: "candidate", candidateId, email, fullName, mobileNumber, appRecordId };
  }

  async function respondToSignIn(result) {
    if (result.step) {
      const { step, message, cookieHeaders } = result;
      return json({ success: false, step, message }, 200, cookieHeaders);
    }
    const isAdmin = Boolean(result.identity.role);
    const session = isAdmin
      ? { identity: null, adminIdentity: result.identity }
      : { identity: result.identity, adminIdentity: null };
    let extra = {};
    if (!isAdmin && options.onCandidateSignIn) {
      try {
        extra = await options.onCandidateSignIn(session.identity, helpers);
      } catch (error) {
        console.warn(`[central-auth] ${applicationId} record`, error);
        // The sign-in itself worked, so its cookies are kept and no new code is needed.
        return json(
          { success: false, message: "Your record could not be opened. Please sign in again." },
          503,
          result.cookieHeaders,
        );
      }
    }
    return json(
      { success: true, user: toPublicUser(session), ...extra },
      200,
      result.cookieHeaders,
    );
  }

  /** A candidate can add records and change their own, but never someone else's. */
  async function requireOwnRecord(candidate, recordType, recordKey) {
    const cacheKey = `${candidate.candidateId}|${recordType}|${recordKey}`;
    if (!recordKey || ownRecords.has(cacheKey)) return;
    const record = await findSyncRecord(recordType, recordKey);
    if (!record) return;
    if (record.candidate_id !== candidate.candidateId) {
      throw new CentralAuthError("You can change only your own records.", 403);
    }
    if (ownRecords.size > 5000) ownRecords.clear();
    ownRecords.add(cacheKey);
  }

  async function relay(request, body) {
    const payload = body.uploadPath ? await loadPayload(String(body.uploadPath)) : body.payload;
    if (!payload || typeof payload !== "object") {
      throw new CentralAuthError("The request could not be read.", 400);
    }
    const action = String(payload.action ?? "");
    const rule = Object.hasOwn(options.actions ?? {}, action) ? options.actions[action] : null;
    if (!rule) throw new CentralAuthError("This action is not supported.", 400);

    if (
      rule.access === "public" &&
      tooManyAttempts(`public:${clientIp(request)}`, 600, 15 * 60_000)
    ) {
      throw new CentralAuthError("Too many requests. Please try again later.", 429);
    }
    const session = rule.access === "public" ? null : await resolveSession(request);
    const admin = session?.adminIdentity ?? null;
    const candidate = session?.identity ?? null;
    if (rule.access !== "public" && !admin && !candidate) {
      throw new CentralAuthError("Authentication required.", 401);
    }
    if (rule.access === "admin" && admin?.role !== "super_admin") {
      throw new CentralAuthError("Administrator access is required.", 403);
    }
    const cookieHeaders = session?.cookieHeaders ?? [];
    const context = { candidate, admin, helpers };
    const prepared = (await rule.prepare?.(payload, context)) ?? {};
    const finalPayload = prepared.payload ?? payload;

    if (rule.read) {
      const stored = await rule.answer?.(finalPayload, context);
      if (stored) return json(stored, 200, cookieHeaders);
      // An administrator opening a list first gets any record the sheet has missed.
      if (admin) {
        await Promise.race([retryPending(sendToAppsScript, 3).catch(() => {}), wait(10_000)]);
      }
      const response = await readFromAppsScript(finalPayload);
      if (!rule.filter || admin) {
        // Streamed, so a long list is not held back by the platform's response size limit.
        const headers = new Headers({
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        for (const header of cookieHeaders) headers.append("Set-Cookie", header);
        return new Response(response.body, { headers });
      }
      return json(await rule.filter(await response.json(), context), 200, cookieHeaders);
    }

    // Without a login nobody has proved who they are, so a public write never replaces a record.
    const recordKey = rule.access === "public" ? "" : rule.key?.(finalPayload) || "";
    if (candidate) {
      await requireOwnRecord(candidate, action, recordKey);
      const parent = rule.belongsTo?.(finalPayload);
      if (parent) await requireOwnRecord(candidate, parent.recordType, parent.recordKey);
    }
    const outcome = await syncRecord({
      recordType: action,
      recordKey,
      candidateId: prepared.candidateId ?? candidate?.candidateId ?? null,
      actorAuthUserId: (admin ?? candidate)?.authUserId ?? null,
      payload: finalPayload,
      payloadPath: body.uploadPath ? String(body.uploadPath) : null,
    });
    if (outcome.state !== "pending") return json(outcome.result, 200, cookieHeaders);
    // The record is safe in Supabase, so the person is not asked to submit again.
    if (rule.queued === false) {
      throw new CentralAuthError("The service is busy. Please try again in a moment.", 503);
    }
    return json(
      {
        success: true,
        ok: true,
        status: "success",
        queued: true,
        message: "Saved. The Google Sheet will be updated automatically.",
        ...rule.queued?.(finalPayload),
      },
      200,
      cookieHeaders,
    );
  }

  async function readBody(request) {
    const text = await request.text();
    if (text.length > MAX_REQUEST_BYTES)
      throw new CentralAuthError("This request is too large.", 413);
    try {
      const body = JSON.parse(text);
      if (body && typeof body === "object" && !Array.isArray(body)) return body;
    } catch {
      // Reported below.
    }
    throw new CentralAuthError("The request could not be read.", 400);
  }

  async function handleRequest(request) {
    try {
      if (request.method === "GET") {
        const secret = env("CRON_SECRET");
        const given = request.headers.get("authorization") ?? "";
        if (secret.length < 16 || !safeEquals(given, `Bearer ${secret}`)) {
          throw new CentralAuthError("Authentication required.", 401);
        }
        return json({ success: true, ...(await retryPending()) });
      }
      if (request.method !== "POST") throw new CentralAuthError("Method not allowed.", 405);
      const origin = request.headers.get("origin");
      const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
      const isSameOrigin =
        !origin ||
        (URL.canParse(origin) && new URL(origin).host === (host ?? new URL(request.url).host));
      if (!isSameOrigin) {
        throw new CentralAuthError("Requests from other sites are not allowed.", 403);
      }

      const body = await readBody(request);
      switch (body.action) {
        case "login": {
          const email = String(body.email ?? "");
          const password = String(body.password ?? "");
          if (!email.includes("@") || !password) {
            throw new CentralAuthError("Enter your registered email address and password.", 400);
          }
          if (body.portal === "admin") {
            return respondToSignIn(await signInAdmin(email, password, "", request));
          }
          return respondToSignIn(
            body.portal === "any"
              ? await signInAny(email, password, request)
              : await signInCandidate(email, password, request),
          );
        }
        case "register": {
          if (!options.allowSignUp) break;
          const registered = await registerCandidate(request, body);
          return json(
            {
              success: true,
              user: null,
              step: registered.step,
              email: registered.email,
              candidateId: registered.candidateId,
              message: registered.message,
            },
            201,
            registered.cookieHeaders,
          );
        }
        case "resend-signup-code": {
          if (!options.allowSignUp) break;
          const resent = await resendSignupCode(request);
          return json(
            {
              success: true,
              step: resent.step,
              email: resent.email,
              message: resent.message,
            },
            200,
            resent.cookieHeaders,
          );
        }
        case "verify": {
          const code = String(body.code ?? "").trim();
          if (!/^\d{6,10}$/.test(code)) {
            throw new CentralAuthError("Enter the code using digits only.", 400);
          }
          if (body.step === "signup_email_code") {
            if (!options.allowSignUp) break;
            const verified = await verifySignupCode(request, code);
            return json(
              {
                success: true,
                verified: true,
                candidateId: verified.candidateId,
                email: verified.email,
                generatedPassword: verified.generatedPassword,
                message: verified.message,
              },
              200,
              verified.cookieHeaders,
            );
          }
          return respondToSignIn(
            body.step === "totp"
              ? await verifyAdminCode(request, code)
              : await verifyCandidateCode(request, code),
          );
        }
        case "forgot-password": {
          const email = normalizeCentralEmail(body.email);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new CentralAuthError("Enter a valid email address.", 400);
          }
          if (tooManyAttempts(`${applicationId}:forgot:${clientIp(request)}`, 20, 15 * 60_000)) {
            throw new CentralAuthError("Too many requests. Please try again later.", 429);
          }
          if (!tooManyAttempts(`${applicationId}:forgot_account:${email}`, 3, 60 * 60_000)) {
            await requestPasswordRecovery(email, request);
          }
          return json({
            success: true,
            message:
              "If an account uses this email address, a link to set a new password has been sent.",
          });
        }
        case "reset-password": {
          const accessToken = String(body.accessToken ?? "").trim();
          const password = String(body.password ?? "");
          if (!accessToken) {
            throw new CentralAuthError("This reset link is incomplete or expired.", 400);
          }
          if (password.length < 8 || password.length > 128) {
            throw new CentralAuthError("Password must be between 8 and 128 characters.", 400);
          }
          if (tooManyAttempts(`${applicationId}:reset:${clientIp(request)}`, 20, 15 * 60_000)) {
            throw new CentralAuthError("Too many attempts. Please try again later.", 429);
          }
          await resetPassword(accessToken, password);
          return json({
            success: true,
            message: "Your password has been changed. You can sign in now.",
          });
        }
        case "session": {
          const session = await resolveSession(request);
          const signedIn = Boolean(session?.identity || session?.adminIdentity);
          return json(
            {
              success: true,
              authenticated: signedIn,
              user: signedIn ? toPublicUser(session) : null,
            },
            200,
            session?.cookieHeaders ?? [],
          );
        }
        case "logout": {
          const cookies = await signOut(request).catch(() => clearSessionCookies(request));
          return json({ success: true }, 200, cookies);
        }
        case "upload-url":
          if (!options.allowLargePayloads) break;
          if (tooManyAttempts(`upload:${clientIp(request)}`, 300, 15 * 60_000)) {
            throw new CentralAuthError("Too many requests. Please try again later.", 429);
          }
          return json({ success: true, ...(await createUploadUrl()) });
        case "sheet":
          return await relay(request, body);
        case "sync": {
          const session = await resolveSession(request);
          if (session?.adminIdentity?.role !== "super_admin") {
            throw new CentralAuthError("Administrator access is required.", 403);
          }
          return json({ success: true, ...(await retryPending()) }, 200, session.cookieHeaders);
        }
      }
      throw new CentralAuthError("This action is not supported.", 400);
    } catch (error) {
      if (error instanceof CentralAuthError) {
        return json(
          {
            success: false,
            message: error.message,
            ...(error.code === "restart" ? { restart: true } : {}),
          },
          error.status,
        );
      }
      console.error(`[central-auth] ${applicationId}`, error);
      return json(
        { success: false, message: "The service is unavailable. Please try again." },
        502,
      );
    }
  }

  return {
    cookieNames,
    adminRequest,
    beginMfaEnrollment,
    changePassword,
    clearPendingCookies,
    clearSessionCookies,
    completeMfaEnrollment,
    handleRequest,
    linkCandidate,
    registerCandidate,
    resendSignupCode,
    requestPasswordRecovery,
    resetPassword,
    resolveSession,
    retryPending,
    signInAdmin,
    signInCandidate,
    signOut,
    syncRecord,
    verifyCandidateCode,
    verifySignupCode,
    writeAuditLog,
  };
}

/* ------------------------------------------------------------ provisioning */

/**
 * Creates one Auth account for one master candidate and opens all four applications.
 * Safe to run again: a linked account is left alone and its password is never changed.
 */
export async function provisionCandidate(
  adminRequest,
  candidate,
  { dryRun = true, confirmEmail = false } = {},
) {
  const credential = buildCandidateCredential(candidate);
  if (credential.error) return { status: "invalid", errorCode: credential.error };

  const getUser = async (id) => {
    const response = await adminRequest(`/auth/v1/admin/users/${id}`);
    return response.ok ? readJson(response) : null;
  };
  const patchCandidate = async (changes) => {
    const response = await adminRequest(`/rest/v1/student_contacts?id=eq.${candidate.id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(changes),
    });
    if (!response.ok) throw new Error("The candidate record could not be updated.");
  };
  const openApplications = async () => {
    const response = await adminRequest(
      "/rest/v1/candidate_app_access?on_conflict=candidate_id,application_id",
      {
        method: "POST",
        // Existing rows win, so a suspended or revoked application stays closed.
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(
          APPLICATION_IDS.map((application_id) => ({
            candidate_id: candidate.id,
            application_id,
            status: "active",
            approved_at: new Date().toISOString(),
          })),
        ),
      },
    );
    if (!response.ok) throw new Error("Application access could not be saved.");
  };

  if (candidate.auth_user_id) {
    const user = await getUser(candidate.auth_user_id);
    if (normalizeCentralEmail(user?.email) !== credential.email) {
      return { status: "needs_review", errorCode: "linked_auth_identity_mismatch" };
    }
    if (!dryRun) await openApplications();
    return { status: "already_linked" };
  }

  const query = new URLSearchParams({ filter: credential.email, page: "1", per_page: "50" });
  const lookup = await adminRequest(`/auth/v1/admin/users?${query}`);
  if (!lookup.ok) throw new Error("Existing accounts could not be checked.");
  let user = ((await readJson(lookup))?.users ?? []).find(
    (item) => normalizeCentralEmail(item.email) === credential.email,
  );
  // Only this function writes app_metadata.candidate_id, so a match is an interrupted earlier run.
  if (user && user.app_metadata?.candidate_id !== candidate.id) {
    return { status: "needs_review", errorCode: "existing_auth_account_unlinked" };
  }
  if (dryRun) return { status: "ready" };

  let operation = "reconcile";
  if (!user) {
    operation = "create";
    const response = await adminRequest("/auth/v1/admin/users", {
      method: "POST",
      body: JSON.stringify({
        email: credential.email,
        password: credential.password,
        email_confirm: Boolean(confirmEmail),
        app_metadata: { candidate_id: candidate.id },
        user_metadata: { full_name: candidate.full_name },
      }),
    });
    user = await readJson(response);
    if (!response.ok || typeof user?.id !== "string") {
      return { status: "failed", errorCode: `create_http_${response.status}` };
    }
  }
  await patchCandidate({
    auth_user_id: user.id,
    account_status: "active",
    provisioning_status: "active",
    provisioning_attempts: (candidate.provisioning_attempts ?? 0) + 1,
    last_provisioning_error_code: null,
  });
  await openApplications();
  await adminRequest("/rest/v1/candidate_provisioning_logs", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      candidate_id: candidate.id,
      auth_user_id: user.id,
      operation,
      outcome: "linked",
      idempotency_key: `${operation}:${candidate.id}:${user.id}`,
    }),
  });
  return { status: operation === "create" ? "created" : "relinked" };
}
