import crypto from "node:crypto";
import type { VideoAuthor, VideoRecord } from "./types";
import { findUserById, toSafeUser, type SafeUserProfile } from "./users";

const SESSION_COOKIE_NAME = "loom_session";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days

export class SessionConfigurationError extends Error {
  constructor() {
    super("SESSION_SECRET must contain at least 32 characters in production.");
    this.name = "SessionConfigurationError";
  }
}

export class AuthenticationRequiredError extends Error {
  constructor() {
    super("Authentication required.");
    this.name = "AuthenticationRequiredError";
  }
}

function getSessionSecret(): string {
  const secret = process.env["SESSION_SECRET"];
  if (process.env["NODE_ENV"] === "production") {
    if (!secret || secret.length < 32) throw new SessionConfigurationError();
    return secret;
  }
  return secret || "loom-studio-session-secret-2026";
}

export const KNOWN_USERS: Record<string, VideoAuthor> = {
  "u-1": {
    id: "u-1",
    name: "Ruba",
    email: "alex@example.com",
    role: "admin",
    userCategory: "super_admin",
    avatar: "RU",
  },
  "u-2": {
    id: "u-2",
    name: "Sarah Lin",
    email: "sarah.lin@company.org",
    role: "creator",
    userCategory: "direct_user",
    avatar: "SL",
  },
  "u-3": {
    id: "u-3",
    name: "Marcus Vance",
    email: "mvance@enterprise.io",
    role: "moderator",
    userCategory: "super_admin",
    avatar: "MV",
  },
  "u-4": {
    id: "u-4",
    name: "Chloe Bennett",
    email: "chloe.b@startup.co",
    role: "viewer",
    userCategory: "direct_user",
    avatar: "CB",
  },
};

export type SessionPayload = {
  userId: string;
  role: string;
  exp: number;
};

function signPayload(payloadB64: string): string {
  return crypto.createHmac("sha256", getSessionSecret()).update(payloadB64).digest("hex");
}

export function createSessionToken(userId: string, role: string): string {
  const payload: SessionPayload = {
    userId,
    role,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const payloadB64 = parts[0];
  const sig = parts[1];
  if (!payloadB64 || !sig) return null;

  try {
    const expectedSig = signPayload(payloadB64);
    const sigBuf = Buffer.from(sig, "utf-8");
    const expBuf = Buffer.from(expectedSig, "utf-8");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const decoded = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf-8"),
    ) as SessionPayload;
    if (!decoded.userId || !decoded.exp || Math.floor(Date.now() / 1000) > decoded.exp) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function createSessionCookieHeader(userId: string, role: string, request?: Request): string {
  const token = createSessionToken(userId, role);
  const isHttps = request ? new URL(request.url).protocol === "https:" : false;
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
    ...(isHttps ? ["Secure"] : []),
  ];
  return attrs.join("; ");
}

export function clearSessionCookieHeader(request?: Request): string {
  const isHttps = request ? new URL(request.url).protocol === "https:" : false;
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    ...(isHttps ? ["Secure"] : []),
  ];
  return attrs.join("; ");
}

export function getSessionFromRequest(request: Request): SessionPayload | null {
  const cookies = parseCookies(request.headers.get("cookie"));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;
  return verifySessionToken(rawToken);
}

/**
 * Resolves the currently logged-in user profile from HttpOnly session cookie.
 */
export function getSessionUserProfile(request: Request): SafeUserProfile | null {
  const session = getSessionFromRequest(request);
  if (!session) return null;

  const dbUser = findUserById(session.userId);
  if (dbUser) {
    return toSafeUser(dbUser);
  }

  const demoUser = KNOWN_USERS[session.userId];
  if (demoUser) {
    return {
      id: demoUser.id,
      name: demoUser.name,
      email: demoUser.email,
      phone: "",
      organization: "Loom Studio Workspace",
      designation: demoUser.role === "admin" ? "Super Administrator" : "Team Member",
      role: (session.role as SafeUserProfile["role"]) || "creator",
      userCategory:
        demoUser.userCategory || (demoUser.role === "admin" ? "super_admin" : "direct_user"),
      accountStatus: "active",
      title: demoUser.role === "admin" ? "Super Administrator" : "Team Member",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  return null;
}

/**
 * Extract authenticated user from HttpOnly session cookie, Authorization header, or custom headers.
 */
export function getOptionalAuthenticatedUser(request: Request): VideoAuthor | null {
  const session = getSessionFromRequest(request);
  if (session) {
    const dbUser = findUserById(session.userId);
    if (dbUser) {
      return {
        id: dbUser.id,
        name: dbUser.name,
        email: dbUser.email,
        role: dbUser.role,
        userCategory: dbUser.userCategory,
        ...(dbUser.organizationId ? { organizationId: dbUser.organizationId } : {}),
        ...(dbUser.organization ? { organizationName: dbUser.organization } : {}),
        avatar: dbUser.name.slice(0, 2).toUpperCase(),
      };
    }
    const known = KNOWN_USERS[session.userId];
    if (known) return known;
  }

  if (process.env["NODE_ENV"] === "production") return null;

  const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
  const userIdHeader = request.headers.get("x-user-id");

  let userId: string | null = null;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    userId = authHeader.substring(7).trim();
  } else if (userIdHeader) {
    userId = userIdHeader.trim();
  }

  if (!userId) return null;

  const dbUser = findUserById(userId);
  if (dbUser) {
    return {
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role,
      userCategory: dbUser.userCategory,
      ...(dbUser.organizationId ? { organizationId: dbUser.organizationId } : {}),
      ...(dbUser.organization ? { organizationName: dbUser.organization } : {}),
      avatar: dbUser.name.slice(0, 2).toUpperCase(),
    };
  }

  return (
    KNOWN_USERS[userId] || {
      id: userId,
      name: "Authenticated Creator",
      email: `${userId}@trustgrid.internal`,
      role: "creator",
      userCategory: "direct_user",
      avatar: "AC",
    }
  );
}

export function getAuthenticatedUser(request: Request): VideoAuthor {
  const user = getOptionalAuthenticatedUser(request);
  if (user) return user;
  if (process.env["NODE_ENV"] === "production") throw new AuthenticationRequiredError();
  return KNOWN_USERS["u-1"]!;
}

function isPlatformSuperAdmin(user: VideoAuthor): boolean {
  if (user.role === "super_admin" || user.userCategory === "super_admin") return true;
  return user.role === "admin" && !user.organizationId && user.userCategory !== "organization";
}

function isSameOrgAdmin(user: VideoAuthor, video: VideoRecord): boolean {
  return (
    Boolean(user.organizationId) &&
    Boolean(video.organizationId) &&
    user.organizationId === video.organizationId &&
    (user.role === "org_admin" || user.role === "admin")
  );
}

/**
 * Validate if a user has permission to edit a video.
 * Enforces ownership, organization isolation, or platform super-admin privilege.
 */
export function canEditVideo(user: VideoAuthor, video: VideoRecord): boolean {
  if (isPlatformSuperAdmin(user)) return true;
  if (isSameOrgAdmin(user, video)) return true;
  if (video.organizationId && user.organizationId !== video.organizationId) return false;
  return video.ownerId === user.id;
}

/**
 * Validate if a user has permission to delete a video.
 * Enforces ownership, organization isolation, or platform super-admin privilege.
 */
export function canDeleteVideo(user: VideoAuthor, video: VideoRecord): boolean {
  if (isPlatformSuperAdmin(user)) return true;
  if (isSameOrgAdmin(user, video)) return true;
  if (video.organizationId && user.organizationId !== video.organizationId) return false;
  return video.ownerId === user.id;
}

/**
 * Validate if a user can view or play a video.
 * Enforces organization-level data isolation for private/org videos.
 */
export function canViewVideo(user: VideoAuthor | null, video: VideoRecord): boolean {
  if (video.status === "Rejected") {
    if (!user) return false;
    if (isPlatformSuperAdmin(user) || isSameOrgAdmin(user, video)) return true;
    if (
      user.role === "moderator" &&
      (!video.organizationId || user.organizationId === video.organizationId)
    ) {
      return true;
    }
    return video.ownerId === user.id;
  }

  if (video.visibility === "private") {
    if (!user) return false;
    if (isPlatformSuperAdmin(user)) return true;
    if (video.organizationId) {
      if (user.organizationId !== video.organizationId) return false;
      return video.ownerId === user.id || isSameOrgAdmin(user, video);
    }
    return video.ownerId === user.id;
  }

  // Unlisted company videos stay isolated inside their organization
  if (video.visibility === "unlisted" && video.organizationId) {
    if (!user) return false;
    if (isPlatformSuperAdmin(user)) return true;
    return user.organizationId === video.organizationId || video.ownerId === user.id;
  }

  return true;
}
