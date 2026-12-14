import crypto from "node:crypto";
import type { PortalRole, VideoAuthor, VideoRecord } from "./types";
import { findUserById, getEffectivePortalRole, toSafeUser, type SafeUserProfile } from "./users";
import { signJwt, verifyJwt, SecuritySecretError } from "./security";

export const SESSION_COOKIE_NAME = "loom_session";
export const ADMIN_SESSION_COOKIE_NAME = "trustgrid_admin_session";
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

export class ForbiddenError extends Error {
  constructor(message = "Forbidden: Insufficient role permissions.") {
    super(message);
    this.name = "ForbiddenError";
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
    email: "studio@trustgrid.ai",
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
    role: "reviewer",
    userCategory: "reviewer",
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
  portal?: "student" | "admin";
  exp: number;
};

function signLegacyPayload(payloadB64: string): string {
  return crypto.createHmac("sha256", getSessionSecret()).update(payloadB64).digest("hex");
}

export function createSessionToken(
  userId: string,
  role: string,
  portal: "student" | "admin" = "student",
): string {
  try {
    return signJwt({ sub: userId, role, portal }, SESSION_MAX_AGE_SEC);
  } catch (err) {
    if (err instanceof SecuritySecretError) throw new SessionConfigurationError();
    throw err;
  }
}

export function verifySessionToken(token: string): SessionPayload | null {
  // Support standard HS256 JWT (3 segments)
  if (token.split(".").length === 3) {
    try {
      const claims = verifyJwt(token);
      if (!claims) return null;
      return {
        userId: claims.sub,
        role: claims.role,
        portal: claims.portal,
        exp: claims.exp,
      };
    } catch (err) {
      if (err instanceof SecuritySecretError) throw new SessionConfigurationError();
      return null;
    }
  }

  // Backward-compatible support for legacy 2-segment signed tokens
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const payloadB64 = parts[0];
  const sig = parts[1];
  if (!payloadB64 || !sig) return null;

  try {
    const expectedSig = signLegacyPayload(payloadB64);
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

function buildCookieString(
  cookieName: string,
  value: string,
  maxAgeSec: number,
  request?: Request,
): string {
  const isHttps = request ? new URL(request.url).protocol === "https:" : false;
  const attrs = [
    `${cookieName}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
    ...(isHttps ? ["Secure"] : []),
  ];
  return attrs.join("; ");
}

export function createSessionCookieHeader(userId: string, role: string, request?: Request): string {
  const token = createSessionToken(userId, role, "student");
  return buildCookieString(SESSION_COOKIE_NAME, token, SESSION_MAX_AGE_SEC, request);
}

export function clearSessionCookieHeader(request?: Request): string {
  return buildCookieString(SESSION_COOKIE_NAME, "", 0, request);
}

export function createAdminSessionCookieHeader(
  userId: string,
  role: string,
  request?: Request,
): string {
  const token = createSessionToken(userId, role, "admin");
  return buildCookieString(ADMIN_SESSION_COOKIE_NAME, token, SESSION_MAX_AGE_SEC, request);
}

export function clearAdminSessionCookieHeader(request?: Request): string {
  return buildCookieString(ADMIN_SESSION_COOKIE_NAME, "", 0, request);
}

export function getSessionFromRequest(
  request: Request,
  cookieName: string = SESSION_COOKIE_NAME,
): SessionPayload | null {
  const cookies = parseCookies(request.headers.get("cookie"));
  const rawToken = cookies[cookieName];
  if (!rawToken) return null;
  return verifySessionToken(rawToken);
}

function profileFromUserId(userId: string, fallbackRole?: string): SafeUserProfile | null {
  const dbUser = findUserById(userId);
  if (dbUser) return toSafeUser(dbUser);

  const demoUser = KNOWN_USERS[userId];
  if (demoUser) {
    return {
      id: demoUser.id,
      name: demoUser.name,
      email: demoUser.email,
      phone: "",
      organization: "TRUSTGRID Workspace",
      designation:
        demoUser.role === "admin" || demoUser.role === "super_admin"
          ? "Super Administrator"
          : demoUser.role === "reviewer" || demoUser.role === "moderator"
            ? "Lead Reviewer"
            : "Student",
      role:
        (fallbackRole as SafeUserProfile["role"]) ||
        (demoUser.role as SafeUserProfile["role"]) ||
        "student",
      userCategory:
        demoUser.userCategory || (demoUser.role === "admin" ? "super_admin" : "direct_user"),
      accountStatus: "active",
      title: demoUser.role === "admin" ? "Super Administrator" : "Student",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  return null;
}

function authorFromUserId(userId: string): VideoAuthor | null {
  const dbUser = findUserById(userId);
  if (dbUser) {
    return {
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      phone: dbUser.phone,
      ...(dbUser.applicationNumber ? { applicationNumber: dbUser.applicationNumber } : {}),
      role: dbUser.role,
      userCategory: dbUser.userCategory,
      ...(dbUser.organizationId ? { organizationId: dbUser.organizationId } : {}),
      ...(dbUser.organization ? { organizationName: dbUser.organization } : {}),
      avatar: dbUser.name.slice(0, 2).toUpperCase(),
    };
  }
  return KNOWN_USERS[userId] || null;
}

/**
 * Resolves the currently logged-in Student user profile from Student HttpOnly JWT cookie.
 */
export function getSessionUserProfile(request: Request): SafeUserProfile | null {
  const session = getSessionFromRequest(request, SESSION_COOKIE_NAME);
  if (!session) return null;
  return profileFromUserId(session.userId, session.role);
}

/**
 * Resolves the currently logged-in Admin or Reviewer profile from Admin HttpOnly JWT cookie.
 */
export function getAdminSessionProfile(request: Request): SafeUserProfile | null {
  const adminSession = getSessionFromRequest(request, ADMIN_SESSION_COOKIE_NAME);
  if (adminSession) {
    const profile = profileFromUserId(adminSession.userId, adminSession.role);
    if (profile && isAdminOrReviewerRole(profile)) return profile;
    return null;
  }

  // Fallback for legacy tests that signed in with /api/auth/demo as admin
  const studentSession = getSessionFromRequest(request, SESSION_COOKIE_NAME);
  if (studentSession) {
    const profile = profileFromUserId(studentSession.userId, studentSession.role);
    if (profile && isAdminOrReviewerRole(profile)) return profile;
  }
  return null;
}

export function isAdminOrReviewerRole(user: {
  role?: string | undefined;
  userCategory?: VideoAuthor["userCategory"];
  organizationId?: string | undefined;
}): boolean {
  const portalRole = getEffectivePortalRole(user);
  return portalRole === "super_admin" || portalRole === "reviewer";
}

export function isStrictSuperAdminRole(user: {
  role?: string | undefined;
  userCategory?: VideoAuthor["userCategory"];
  organizationId?: string | undefined;
}): boolean {
  return getEffectivePortalRole(user) === "super_admin";
}

/**
 * Extract authenticated user from HttpOnly JWT cookies, Bearer JWT, or (non-prod) dev headers.
 */
export function getOptionalAuthenticatedUser(request: Request): VideoAuthor | null {
  // 1. Check Admin Portal JWT cookie first if present, then Student Portal JWT cookie
  const adminSession = getSessionFromRequest(request, ADMIN_SESSION_COOKIE_NAME);
  if (adminSession) {
    const author = authorFromUserId(adminSession.userId);
    if (author && isAdminOrReviewerRole(author)) return author;
  }

  const session = getSessionFromRequest(request, SESSION_COOKIE_NAME);
  if (session) {
    const author = authorFromUserId(session.userId);
    if (author) return author;
  }

  // 2. Check standard Bearer JWT token if sent via Authorization header
  const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.substring(7).trim();
    if (bearer.split(".").length === 3) {
      const claims = verifyJwt(bearer);
      if (claims) {
        const author = authorFromUserId(claims.sub);
        if (author) return author;
      }
    }
  }

  if (process.env["NODE_ENV"] === "production") return null;

  // 3. Development / test header identity fallback (blocked in production)
  const userIdHeader = request.headers.get("x-user-id");
  let userId: string | null = null;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const tokenVal = authHeader.substring(7).trim();
    if (tokenVal.split(".").length !== 3) {
      userId = tokenVal;
    }
  } else if (userIdHeader) {
    userId = userIdHeader.trim();
  }

  if (!userId) return null;

  return (
    authorFromUserId(userId) || {
      id: userId,
      name: "Authenticated Student",
      email: `${userId}@trustgrid.internal`,
      role: "student",
      userCategory: "student",
      avatar: "AS",
    }
  );
}

export function getAuthenticatedUser(request: Request): VideoAuthor {
  const user = getOptionalAuthenticatedUser(request);
  if (user) return user;
  if (process.env["NODE_ENV"] === "production") throw new AuthenticationRequiredError();
  return KNOWN_USERS["u-1"]!;
}

/**
 * Strict Student Portal authentication: requires valid Student session (or test user in non-prod).
 */
export function requireStudentPortalUser(request: Request): VideoAuthor {
  const session = getSessionFromRequest(request, SESSION_COOKIE_NAME);
  if (session) {
    const author = authorFromUserId(session.userId);
    if (author) {
      if (isAdminOrReviewerRole(author)) {
        throw new ForbiddenError("Super Admin and Reviewer accounts must use the Admin Portal.");
      }
      return author;
    }
  }

  const authHeader = request.headers.get("authorization") || request.headers.get("Authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.substring(7).trim();
    if (bearer.split(".").length === 3) {
      const claims = verifyJwt(bearer);
      if (claims && claims.portal === "student") {
        const author = authorFromUserId(claims.sub);
        if (author && !isAdminOrReviewerRole(author)) return author;
      }
    }
  }

  if (process.env["NODE_ENV"] !== "production") {
    const opt = getOptionalAuthenticatedUser(request);
    if (opt && !isAdminOrReviewerRole(opt)) return opt;
  }

  throw new AuthenticationRequiredError();
}

/**
 * Strict Admin/Reviewer Portal authentication: rejects unauthenticated (401) and Students (403).
 */
export function requireAdminPortalUser(
  request: Request,
  allowedPortalRoles: PortalRole[] = ["super_admin", "reviewer"],
): VideoAuthor {
  const adminProfile = getAdminSessionProfile(request);
  if (adminProfile) {
    const effective = getEffectivePortalRole(adminProfile);
    if (!allowedPortalRoles.includes(effective)) {
      throw new ForbiddenError("Forbidden: Super Admin permission is required for this action.");
    }
    return {
      id: adminProfile.id,
      name: adminProfile.name,
      email: adminProfile.email,
      role: adminProfile.role,
      userCategory: adminProfile.userCategory,
      avatar: adminProfile.name.slice(0, 2).toUpperCase(),
    };
  }

  const user = getOptionalAuthenticatedUser(request);
  if (!user) {
    throw new AuthenticationRequiredError();
  }
  const effective = getEffectivePortalRole(user);
  if (!allowedPortalRoles.includes(effective)) {
    throw new ForbiddenError("Forbidden: Student accounts cannot access the Super Admin Portal.");
  }
  return user;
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
 */
export function canEditVideo(user: VideoAuthor, video: VideoRecord): boolean {
  if (isPlatformSuperAdmin(user)) return true;
  if (isSameOrgAdmin(user, video)) return true;
  if (video.organizationId && user.organizationId !== video.organizationId) return false;
  return video.ownerId === user.id;
}

/**
 * Validate if a user has permission to delete a video.
 */
export function canDeleteVideo(user: VideoAuthor, video: VideoRecord): boolean {
  if (isPlatformSuperAdmin(user)) return true;
  if (isSameOrgAdmin(user, video)) return true;
  if (video.organizationId && user.organizationId !== video.organizationId) return false;
  return video.ownerId === user.id;
}

/**
 * Validate if a user can view or play a video.
 */
export function canViewVideo(user: VideoAuthor | null, video: VideoRecord): boolean {
  if (video.status === "Rejected") {
    if (!user) return false;
    if (isPlatformSuperAdmin(user) || isSameOrgAdmin(user, video)) return true;
    if (
      (user.role === "moderator" || user.role === "reviewer") &&
      (!video.organizationId || user.organizationId === video.organizationId)
    ) {
      return true;
    }
    return video.ownerId === user.id;
  }

  if (video.visibility === "private") {
    if (!user) return false;
    if (isPlatformSuperAdmin(user)) return true;
    if (user.role === "reviewer" || user.role === "moderator") {
      return !video.organizationId || user.organizationId === video.organizationId;
    }
    if (video.organizationId) {
      if (user.organizationId !== video.organizationId) return false;
      return video.ownerId === user.id || isSameOrgAdmin(user, video);
    }
    return video.ownerId === user.id;
  }

  if (video.visibility === "unlisted" && video.organizationId) {
    if (!user) return false;
    if (isPlatformSuperAdmin(user)) return true;
    return user.organizationId === video.organizationId || video.ownerId === user.id;
  }

  return true;
}
