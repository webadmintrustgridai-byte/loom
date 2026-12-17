import crypto from "node:crypto";
import { CSP_NONCE_HEADER } from "../lib/csp";
import { countSharedAttempt } from "./durable-store";
import { isServerlessRuntime } from "./json-persistence";
import { getObjectStorageOrigin } from "./object-storage";
import { getSupabaseStorageOrigin, isSupabaseStorageConfigured } from "./supabase-storage";

export class SecuritySecretError extends Error {
  constructor(name = "SESSION_SECRET") {
    super(`${name} must contain at least 32 characters in production.`);
    this.name = "SecuritySecretError";
  }
}

/**
 * Development fallback for an unset secret. It is random per process because this repository is
 * public: a constant here could be used to forge sessions wherever the variable was forgotten.
 */
export function getDevelopmentSecret(name: string): string {
  const key = Symbol.for(`trustgrid.dev-secret.${name}`);
  const store = globalThis as Record<symbol, unknown>;
  store[key] ??= crypto.randomBytes(32).toString("hex");
  return store[key] as string;
}

export function getSessionSecret(): string {
  const secret = process.env["SESSION_SECRET"];
  if (process.env["NODE_ENV"] === "production") {
    if (!secret || secret.length < 32) throw new SecuritySecretError();
    return secret;
  }
  return secret || getDevelopmentSecret("session");
}

export type JwtClaims = {
  sub: string;
  role: string;
  portal: "student" | "admin";
  iat: number;
  exp: number;
};

/** Sign standard HS256 JWT token */
export function signJwt(
  claims: Omit<JwtClaims, "iat" | "exp">,
  ttlSec: number = 60 * 60 * 24 * 7,
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullClaims: JwtClaims = {
    ...claims,
    iat: now,
    exp: now + ttlSec,
  };
  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(fullClaims)).toString("base64url");
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(signingInput)
    .digest("base64url");
  return `${signingInput}.${sig}`;
}

/** Verify standard HS256 JWT token with timing-safe signature verification */
export function verifyJwt(token: string): JwtClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sig] = parts;
  if (!headerB64 || !payloadB64 || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSessionSecret())
      .update(`${headerB64}.${payloadB64}`)
      .digest("base64url");
    const sigBuf = Buffer.from(sig, "utf-8");
    const expBuf = Buffer.from(expectedSig, "utf-8");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf-8")) as {
      alg?: string;
    };
    if (header.alg !== "HS256") return null;

    const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8")) as JwtClaims;
    if (!claims.sub || !claims.exp || Math.floor(Date.now() / 1000) > claims.exp) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}

/**
 * Cleans free text for storage: drops markup, control characters and invisible direction
 * overrides. Text such as "scored < 90%" is kept, because only real tags are removed.
 */
export function sanitizePlainText(input: unknown, maxLength: number = 2000): string {
  if (typeof input !== "string") return "";
  // Bounding the input first keeps the patterns below cheap for oversized payloads.
  let text = input
    .slice(0, maxLength * 4)
    .normalize("NFC")
    .replace(/[^\P{Cc}\t\n\r]|[\u200b\u202a-\u202e\u2066-\u2069\ufeff]/gu, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  // Removing one tag can join the halves of another, so repeat until nothing changes.
  for (let previous = ""; previous !== text;) {
    previous = text;
    text = text.replace(/<\/?[a-z!][^>]*(?:>|$)/gi, "");
  }
  return Array.from(text.trim()).slice(0, maxLength).join("");
}

export function escapeHtml(text: string): string {
  return String(text || "").replace(/[&<>"']/g, (char) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[char] || char;
  });
}

/**
 * Client address for rate limits and audit logs. Forwarding headers are only believed behind a
 * proxy that overwrites them (Vercel, or TRUST_PROXY=true); otherwise anyone could invent them.
 */
export function extractClientIp(request: Request): string {
  const trustProxy =
    isServerlessRuntime() ||
    process.env["TRUST_PROXY"] === "true" ||
    process.env["NODE_ENV"] === "test";
  if (!trustProxy) return "127.0.0.1";
  const candidate =
    request.headers.get("x-vercel-forwarded-for") ||
    request.headers.get("x-forwarded-for") ||
    request.headers.get("x-real-ip") ||
    request.headers.get("cf-connecting-ip");
  const first = candidate?.split(",")[0]?.trim() ?? "";
  return /^[0-9a-fA-F:.]{3,45}$/.test(first) ? first : "127.0.0.1";
}

// ============================================================================
// Rate limiting
// ============================================================================

export type RateLimitResult = { allowed: boolean; remaining: number; retryAfterSec: number };

type RateBucket = { timestamps: number[]; windowMs: number };
const rateStore = new Map<string, RateBucket>();
const MAX_TRACKED_BUCKETS = 10_000;

export function resetRateLimitsForTests(): void {
  rateStore.clear();
}

function dropExpiredBuckets(now: number): void {
  for (const [key, bucket] of rateStore) {
    const newest = bucket.timestamps[bucket.timestamps.length - 1] ?? 0;
    if (newest <= now - bucket.windowMs) rateStore.delete(key);
  }
}

function countLocalAttempt(key: string, maxRequests: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  if (rateStore.size >= MAX_TRACKED_BUCKETS) dropExpiredBuckets(now);

  const bucket = rateStore.get(key) ?? { timestamps: [], windowMs };
  bucket.timestamps = bucket.timestamps.filter((t) => t > now - windowMs);
  rateStore.set(key, bucket);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  bucket.timestamps.push(now);
  return { allowed: true, remaining: maxRequests - bucket.timestamps.length, retryAfterSec: 0 };
}

/** Per-address limit kept in this process. Good enough for endpoints that cost little. */
export function checkRateLimit(
  request: Request,
  bucketName: string,
  maxRequests: number,
  windowMs: number,
): RateLimitResult {
  return countLocalAttempt(`${bucketName}:${extractClientIp(request)}`, maxRequests, windowMs);
}

/**
 * Limit shared by every server instance when a database is configured. Pass `subject` (such as
 * the account being signed in to) to also stop guessing that is spread over many addresses.
 */
export async function checkSharedRateLimit(
  request: Request,
  bucketName: string,
  maxRequests: number,
  windowMs: number,
  subject?: string,
): Promise<RateLimitResult> {
  const owner = subject === undefined ? extractClientIp(request) : `subject:${subject}`;
  const local = countLocalAttempt(`${bucketName}:${owner}`, maxRequests, windowMs);
  if (!local.allowed) return local;
  const shared = await countSharedAttempt(
    crypto.createHash("sha256").update(`${bucketName}:${owner}`).digest("hex"),
    windowMs,
  );
  if (!shared) return local;
  return {
    allowed: shared.count <= maxRequests,
    remaining: Math.max(0, maxRequests - shared.count),
    retryAfterSec: shared.count <= maxRequests ? 0 : shared.retryAfterSec,
  };
}

// ============================================================================
// CSRF Protection (Double-Submit Cookie + Same-Origin Verification)
// ============================================================================

export const CSRF_COOKIE_NAME = "trustgrid_csrf";

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const result: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const part of (cookieHeader ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      // A cookie this app did not write; ignore it instead of failing the whole request.
    }
  }
  return result;
}

export function createCsrfToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function createCsrfCookieHeader(token: string, request?: Request): string {
  const isHttps = request ? new URL(request.url).protocol === "https:" : false;
  return [
    `${CSRF_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "SameSite=Lax",
    "Max-Age=604800",
    ...(isHttps ? ["Secure"] : []),
  ].join("; ");
}

/**
 * Verifies CSRF safety on mutating requests.
 * Rejects cross-origin browser requests and validates double-submit CSRF tokens when cookies are present.
 */
export function verifyCsrfRequest(request: Request): { valid: boolean; reason?: string } {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { valid: true };
  }

  const reqUrl = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin && origin !== "null") {
    try {
      const originUrl = new URL(origin);
      if (originUrl.host !== reqUrl.host) {
        return {
          valid: false,
          reason: "Cross-origin state-changing request rejected by CSRF policy.",
        };
      }
    } catch {
      return { valid: false, reason: "Invalid Origin header." };
    }
  } else if (origin === "null") {
    return { valid: false, reason: "Opaque null Origin rejected by CSRF policy." };
  }

  const referer = request.headers.get("referer");
  if (!origin && referer) {
    try {
      const refUrl = new URL(referer);
      if (refUrl.host !== reqUrl.host) {
        return { valid: false, reason: "Cross-site Referer rejected by CSRF policy." };
      }
    } catch {
      return { valid: false, reason: "Invalid Referer header." };
    }
  }

  // If an authenticated browser session and CSRF cookie are present, require the same
  // CSRF header on every state-changing request, even for requests missing Origin/Referer.
  const cookies = parseCookies(request.headers.get("cookie"));
  const csrfCookie = cookies[CSRF_COOKIE_NAME];
  const csrfHeader = request.headers.get("x-csrf-token");
  const authenticatedCookie =
    Boolean(cookies["loom_session"]) || Boolean(cookies["trustgrid_admin_session"]);
  if ((csrfCookie || authenticatedCookie) && !origin && !referer) {
    if (!csrfCookie || !csrfHeader) {
      return { valid: false, reason: "Missing CSRF protection." };
    }
  }
  if (csrfCookie) {
    if (!csrfHeader || csrfHeader.length !== csrfCookie.length) {
      return { valid: false, reason: "Missing or invalid CSRF token." };
    }
    try {
      if (!crypto.timingSafeEqual(Buffer.from(csrfHeader), Buffer.from(csrfCookie))) {
        return { valid: false, reason: "CSRF token mismatch." };
      }
    } catch {
      return { valid: false, reason: "CSRF token verification failed." };
    }
  }

  return { valid: true };
}

/** Browser policy for pages. Scripts need this response's nonce, so injected markup cannot run. */
export function buildContentSecurityPolicy(nonce: string | null): string {
  const storage =
    getObjectStorageOrigin() ??
    (isSupabaseStorageConfigured() ? getSupabaseStorageOrigin() : null) ??
    "";
  const cms = process.env["CMS_WORDPRESS_URL"]?.trim() || "";
  let cmsOrigin = "";
  try {
    cmsOrigin = cms ? new URL(cms).origin : "";
  } catch {
    cmsOrigin = "";
  }
  // Virtual backgrounds load MediaPipe from jsDelivr and its model from Google Cloud Storage.
  const directives: Record<string, string> = {
    "default-src": "'self'",
    "script-src": `'self' ${nonce ? `'nonce-${nonce}'` : ""} 'wasm-unsafe-eval' https://cdn.jsdelivr.net`,
    "style-src": "'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src": "'self' https://fonts.gstatic.com",
    "img-src": "'self' data: blob:",
    "media-src": `'self' blob: ${storage} ${cmsOrigin}`,
    "connect-src": `'self' blob: data: https://cdn.jsdelivr.net https://storage.googleapis.com ${storage}`,
    "worker-src": "'self' blob:",
    "object-src": "'none'",
    "base-uri": "'self'",
    "form-action": "'self'",
    "frame-ancestors": "'none'",
  };
  return Object.entries(directives)
    .map(([name, value]) => `${name} ${value.replace(/\s+/g, " ").trim()}`)
    .join("; ");
}

export function applySecurityHeaders(
  response: Response,
  options: { isPage?: boolean } = {},
): Response {
  const headers = new Headers(response.headers);
  const nonce = headers.get(CSP_NONCE_HEADER);
  headers.delete(CSP_NONCE_HEADER);
  if (options.isPage && process.env["NODE_ENV"] === "production") {
    headers.set("Content-Security-Policy", buildContentSecurityPolicy(nonce));
  }
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("X-Frame-Options")) {
    headers.set("X-Frame-Options", "DENY");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  if (!headers.has("Cross-Origin-Opener-Policy")) {
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
  }
  if (!headers.has("Permissions-Policy")) {
    headers.set("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self)");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
