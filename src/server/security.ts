import crypto from "node:crypto";

export class SecuritySecretError extends Error {
  constructor() {
    super("SESSION_SECRET must contain at least 32 characters in production.");
    this.name = "SecuritySecretError";
  }
}

function getJwtSecret(): string {
  const secret = process.env["SESSION_SECRET"];
  if (process.env["NODE_ENV"] === "production") {
    if (!secret || secret.length < 32) throw new SecuritySecretError();
    return secret;
  }
  return secret || "loom-studio-session-secret-2026";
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
  const sig = crypto.createHmac("sha256", getJwtSecret()).update(signingInput).digest("base64url");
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
      .createHmac("sha256", getJwtSecret())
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

/** Sanitize user-supplied plain text to neutralize XSS vectors */
export function sanitizePlainText(input: unknown, maxLength: number = 2000): string {
  if (typeof input !== "string") return "";
  const withoutControlChars = Array.from(input)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      if (code === 0x7f) return false;
      if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return false;
      return true;
    })
    .join("");
  return withoutControlChars
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<\/?[^>]+(>|$)/g, "")
    .trim()
    .slice(0, maxLength);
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

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip") || request.headers.get("cf-connecting-ip");
  if (realIp) return realIp.trim().slice(0, 64);
  return "127.0.0.1";
}

// ============================================================================
// Sliding-Window Rate Limiter
// ============================================================================

type RateBucket = { timestamps: number[] };
const rateStore = new Map<string, RateBucket>();

export function resetRateLimitsForTests(): void {
  rateStore.clear();
}

export function checkRateLimit(
  request: Request,
  bucketName: string,
  maxRequests: number,
  windowMs: number,
): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const ip = extractClientIp(request);
  const key = `${bucketName}:${ip}`;
  const now = Date.now();
  const cutoff = now - windowMs;

  let bucket = rateStore.get(key);
  if (!bucket) {
    bucket = { timestamps: [] };
    rateStore.set(key, bucket);
  }

  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  bucket.timestamps.push(now);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - bucket.timestamps.length),
    retryAfterSec: 0,
  };
}

// ============================================================================
// CSRF Protection (Double-Submit Cookie + Same-Origin Verification)
// ============================================================================

export const CSRF_COOKIE_NAME = "trustgrid_csrf";

function parseCookiesMap(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) result[k] = decodeURIComponent(v);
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

  // If browser sent a CSRF cookie AND an Origin header, enforce matching x-csrf-token header
  const cookies = parseCookiesMap(request.headers.get("cookie"));
  const csrfCookie = cookies[CSRF_COOKIE_NAME];
  const csrfHeader = request.headers.get("x-csrf-token");
  if (csrfCookie && origin) {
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

export function applySecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("X-Frame-Options")) {
    headers.set("X-Frame-Options", "DENY");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  if (!headers.has("X-XSS-Protection")) {
    headers.set("X-XSS-Protection", "1; mode=block");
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
