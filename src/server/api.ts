import crypto from "node:crypto";
import { getAssignmentById, isWithinAssignmentDuration } from "../lib/assignments";
import {
  isSupportedVideoFormat,
  validateEmail,
  validateFullName,
  validatePassword,
  validatePhone,
  validateVideoSubmissionFile,
} from "../lib/validation";
import { bytesSource, readContainerDuration } from "../lib/video-container";
import { handleAiApiRequest } from "./ai-api";
import { handleAnalyticsApiRequest } from "./analytics-api";
import { writeAuditLog } from "./audit-logs";
import {
  AuthenticationRequiredError,
  canDeleteVideo,
  canEditVideo,
  canViewVideo,
  clearSessionCookieHeader,
  createSessionCookieHeader,
  ForbiddenError,
  getAuthenticatedUser,
  getOptionalAuthenticatedUser,
  getSessionUserProfile,
  isAdminOrReviewerRole,
  isStrictSuperAdminRole,
  requireAdminPortalUser,
  SessionConfigurationError,
} from "./auth";
import { runInBackground } from "./background";
import {
  createVideo,
  deleteVideo,
  getCmsDashboardStats,
  getVideoById,
  listVideos,
  updateVideo,
} from "./db";
import { generateUniqueId, metadataRepository } from "./db-adapter";
import {
  checkDatabase,
  commitChanges,
  DurableConflictError,
  DurableUnavailableError,
  getRecordStorageMode,
  withDurableState,
} from "./durable-store";
import { isFfmpegAvailable, runServerFfmpegOperation } from "./editor-ffmpeg";
import { canAccessOrganization, isSuperAdmin, recordActivityLog } from "./enterprise";
import { handleEnterpriseApiRequest } from "./enterprise-api";
import {
  err as errorResponse,
  json as jsonResponse,
  readJsonObject,
  RequestError,
  text,
} from "./http";
import { PersistenceError } from "./json-persistence";
import { handlePortalApiRequest } from "./portal-api";
import {
  CentralAuthError,
  isCentralAuthEnabled,
  resolveCentralCandidateSession,
} from "./central-auth";
import { setCentralAdminIdentity, setCentralCandidateIdentity } from "./central-session-context";
import { syncSupabaseAndSheetCandidates } from "./central-provisioning";
import { runScheduledDailyReport } from "./reports";
import {
  checkSharedRateLimit,
  extractClientIp,
  sanitizePlainText,
  SecuritySecretError,
  verifyCsrfRequest,
} from "./security";
import {
  buildSheetVideoPayload,
  ensureSpreadsheetSchema,
  retryPendingSheetSyncs,
  SHEET_SCHEMA,
  syncUserToGoogleSheets,
  syncVideoToGoogleSheets,
  testSheetsConnection,
  type SheetTabName,
} from "./sheets";
import {
  deleteVideoFile,
  generateSignedPlaybackToken,
  getMediaStorageMode,
  MAX_VIDEO_FILE_SIZE,
  saveVideoFile,
  streamVideoFile,
  verifySignedPlaybackToken,
  videoFileExists,
} from "./storage";
import {
  createSubmissionRecord,
  deleteSubmissionForVideo,
  DuplicateSubmissionError,
  syncReviewFromVideo,
} from "./submissions";
import { summarizeStudentProgress } from "./student-progress";
import { announceSubmission, publishSubmission } from "./student-submissions-api";
import {
  calculateSpeechAnalytics,
  enqueueTranscriptionJob,
  getDefaultTranscriptionLanguage,
  getSttProviderConfig,
  SUPPORTED_TRANSCRIPTION_LANGUAGES,
} from "./transcription";
import type { UserCategory, VideoAuthor, VideoRecord, VideoStatus, VideoVisibility } from "./types";
import {
  createRegisteredUser,
  findUserByEmail,
  toSafeUser,
  updateRegisteredUser,
  upsertCentralStudentUserRecord,
  verifyUserPassword,
} from "./users";

const VIDEO_STATUSES: readonly string[] = [
  "Draft",
  "Uploading",
  "Processing",
  "Needs Review",
  "Published",
  "Rejected",
  "Failed",
] satisfies VideoStatus[];
const VIDEO_VISIBILITIES: readonly string[] = [
  "public",
  "unlisted",
  "private",
] satisfies VideoVisibility[];

function readVideoStatus(value: string, fallback: VideoStatus): VideoStatus {
  if (!value) return fallback;
  if (!VIDEO_STATUSES.includes(value)) throw new RequestError("Invalid video status.");
  return value as VideoStatus;
}

function readVisibility(value: string, fallback: VideoVisibility): VideoVisibility {
  if (!value) return fallback;
  if (!VIDEO_VISIBILITIES.includes(value)) throw new RequestError("Invalid video visibility.");
  return value as VideoVisibility;
}

function readTags(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return value
    .slice(0, 20)
    .map((tag) => sanitizePlainText(tag, 60))
    .filter(Boolean);
}

/** Student accounts submit through /api/student, which enforces consent, topic and length. */
function requireLibraryUser(request: Request): VideoAuthor {
  const user = getAuthenticatedUser(request);
  if (user.role === "student") {
    throw new ForbiddenError("Student accounts submit videos through the Student Portal.");
  }
  return user;
}

const SHARED_CMS_TABS: readonly string[] = ["Categories", "Tags", "Channels", "Groups", "Folders"];
const OWNED_CMS_TABS: readonly string[] = ["Channels", "Groups", "Folders"];

/** Sheet tabs with personal data are for Super Admins; the rest are for library users. */
function requireCmsTabAccess(request: Request, tab: SheetTabName, write: boolean): VideoAuthor {
  const user = getAuthenticatedUser(request);
  if (isStrictSuperAdminRole(user)) return user;
  if (!SHARED_CMS_TABS.includes(tab) || user.role === "student") {
    throw new ForbiddenError("Forbidden: Only Super Administrators can access this CMS tab.");
  }
  if (write && user.role === "viewer") {
    throw new ForbiddenError("Forbidden: Viewers cannot change metadata records.");
  }
  return user;
}

/** Keeps only real columns of the tab, as bounded plain text. */
function readCmsRecord(tab: SheetTabName, body: Record<string, unknown>): Record<string, string> {
  const record: Record<string, string> = {};
  for (const column of SHEET_SCHEMA[tab]) {
    const value = body[column];
    if (value === undefined || value === null) continue;
    record[column] = sanitizePlainText(String(value), 2000);
  }
  return record;
}

async function handleHealth(): Promise<Response> {
  const databaseOk = await checkDatabase();
  const records = getRecordStorageMode();
  const media = getMediaStorageMode();
  const durable = records !== "ephemeral" && media !== "ephemeral";
  return jsonResponse(
    { status: !databaseOk ? "error" : durable ? "ok" : "degraded", database: databaseOk, durable },
    databaseOk ? 200 : 503,
  );
}

/** Daily report trigger for hosts without a long-running process (see vercel.json). */
async function handleCron(request: Request): Promise<Response> {
  const secret = process.env["CRON_SECRET"]?.trim() ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const allowed =
    secret.length >= 16 &&
    expected.length === actual.length &&
    crypto.timingSafeEqual(expected, actual);
  if (!allowed) return errorResponse("Authentication required.", 401);
  if (isCentralAuthEnabled()) {
    await syncSupabaseAndSheetCandidates().catch((error: unknown) => {
      console.warn("[cron] Supabase/Sheet candidate sync did not complete:", error);
    });
    await retryPendingSheetSyncs().catch((error: unknown) => {
      console.warn("[cron] Pending Google Sheets records were not retried.", error);
    });
  }
  const report = await runScheduledDailyReport();
  return jsonResponse({ success: true, generated: report !== null });
}

function toErrorResponse(error: unknown, requestId: string): Response {
  if (error instanceof CentralAuthError) return errorResponse(error.message, error.status);
  if (error instanceof RequestError) return errorResponse(error.message, error.status);
  if (error instanceof AuthenticationRequiredError) {
    return errorResponse("Authentication required.", 401);
  }
  if (error instanceof ForbiddenError) {
    return errorResponse(error.message || "Forbidden: Insufficient permissions.", 403);
  }
  if (error instanceof URIError) return errorResponse("The address is not valid.", 400);
  if (error instanceof DuplicateSubmissionError) return errorResponse(error.message, 409);
  if (error instanceof DurableConflictError) {
    const messages: Record<string, string> = {
      app_users_email_key: "An account with this email address already exists.",
      app_student_phone_key: "A student account with this phone number is already registered.",
      app_application_number_key: "Another student account already uses this application number.",
      app_submission_topic_key: "You have already submitted a video for this topic.",
    };
    return errorResponse(
      messages[error.constraint ?? ""] ??
        "Someone else changed this record at the same time. Please refresh and try again.",
      409,
    );
  }

  console.error(`[api] Request ${requestId} failed:`, error);
  if (error instanceof SessionConfigurationError || error instanceof SecuritySecretError) {
    return errorResponse("Sign-in is not available right now. Please contact support.", 503);
  }
  if (error instanceof DurableUnavailableError || error instanceof PersistenceError) {
    return errorResponse(
      "We could not save your changes right now. Please try again in a moment.",
      503,
      { requestId },
    );
  }
  return errorResponse("Something went wrong on our side. Please try again.", 500, { requestId });
}

/** Main entry point for /api/* requests. */
export async function handleApiRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();

  let response: Response;
  let centralCookieHeaders: string[] = [];
  try {
    if (method === "OPTIONS") {
      // The API is used only by this site, so no other origin is granted access.
      response = new Response(null, {
        status: 204,
        headers: { Allow: "GET, POST, PATCH, DELETE" },
      });
    } else if (url.pathname === "/api/health" && method === "GET") {
      response = await handleHealth();
    } else {
      const isCentralLogout =
        (url.pathname === "/api/student/auth/logout" ||
          url.pathname === "/api/admin/auth/logout") &&
        method === "POST";
      const isCentralLogin =
        (url.pathname === "/api/student/auth/login" ||
          url.pathname === "/api/admin/auth/login" ||
          url.pathname === "/api/admin/auth/mfa/enroll" ||
          url.pathname === "/api/admin/auth/mfa/enroll/verify") &&
        method === "POST";
      let centralCandidateToHydrate: NonNullable<
        NonNullable<Awaited<ReturnType<typeof resolveCentralCandidateSession>>>["identity"]
      > | null = null;
      if (isCentralAuthEnabled() && !isCentralLogout && !isCentralLogin) {
        const centralSession = await resolveCentralCandidateSession(request);
        if (centralSession) {
          centralCookieHeaders = centralSession.cookieHeaders;
          if (centralSession.identity) {
            setCentralCandidateIdentity(request, centralSession.identity);
            centralCandidateToHydrate = centralSession.identity;
          }
          if (centralSession.adminIdentity) {
            setCentralAdminIdentity(request, centralSession.adminIdentity);
          }
        }
      }
      response = await withDurableState(url.pathname, () => {
        if (centralCandidateToHydrate) {
          upsertCentralStudentUserRecord({
            id: centralCandidateToHydrate.portalUserId,
            candidateId: centralCandidateToHydrate.candidateId,
            name: centralCandidateToHydrate.fullName,
            email: centralCandidateToHydrate.email,
            phone: centralCandidateToHydrate.mobileNumber,
          });
        }
        return routeApiRequest(request, url, method);
      });
    }
  } catch (error) {
    response = toErrorResponse(error, requestId);
  }

  for (const header of centralCookieHeaders) {
    response.headers.append("Set-Cookie", header);
  }

  if (process.env["NODE_ENV"] !== "test" && (method !== "GET" || response.status >= 400)) {
    const level = response.status >= 500 ? "error" : response.status >= 400 ? "warn" : "info";
    console[level](
      JSON.stringify({
        type: "api",
        requestId,
        method,
        path: url.pathname,
        status: response.status,
        ms: Date.now() - startedAt,
      }),
    );
  }
  try {
    response.headers.set("X-Request-Id", requestId);
  } catch {
    // Redirect responses have immutable headers.
  }
  return response;
}

async function routeApiRequest(request: Request, url: URL, method: string): Promise<Response> {
  const pathname = url.pathname;
  if (pathname === "/api/cron/daily-report" && method === "GET") return handleCron(request);

  const csrfCheck = verifyCsrfRequest(request);
  if (!csrfCheck.valid) {
    return errorResponse(csrfCheck.reason || "CSRF validation failed.", 403);
  }

  const portalRes = await handlePortalApiRequest(request, url, method);
  if (portalRes) return portalRes;

  const enterpriseRes = await handleEnterpriseApiRequest(request, url, method);
  if (enterpriseRes) return enterpriseRes;

  const aiRes = await handleAiApiRequest(request, url, method);
  if (aiRes) return aiRes;

  const analyticsRes = await handleAnalyticsApiRequest(request, url, method);
  if (analyticsRes) return analyticsRes;

  // 0A. POST /api/auth/register - Register new user with server-side validation, scrypt hash & Sheets sync
  if (pathname === "/api/auth/register" && method === "POST") {
    const rl = await checkSharedRateLimit(request, "legacy_register", 30, 60_000);
    if (!rl.allowed)
      return errorResponse("Too many registration requests. Please try again later.", 429);

    const body = await readJsonObject(request);
    const nameCheck = validateFullName(text(body["name"]));
    const fullName = nameCheck.normalized;
    const emailCheck = validateEmail(text(body["email"]));
    const email = emailCheck.normalized;
    const phoneCheck = validatePhone(text(body["phone"]));
    const phone = phoneCheck.normalized;
    const applicationNumber =
      sanitizePlainText(body["applicationNumber"], 32).toUpperCase() || undefined;
    const rawCategory =
      body["accountCategory"] === "direct_user" || body["userCategory"] === "direct_user"
        ? "direct_user"
        : body["accountCategory"] === "organization" || body["userCategory"] === "organization"
          ? "organization"
          : null;
    const organizationInput = sanitizePlainText(body["organization"], 120);
    const designationInput = sanitizePlainText(body["designation"], 80);
    const organization =
      rawCategory === "direct_user" ? organizationInput || "Personal Workspace" : organizationInput;
    const designation =
      rawCategory === "direct_user" ? designationInput || "Independent Creator" : designationInput;
    const password = typeof body["password"] === "string" ? body["password"] : "";
    const confirmPassword =
      typeof body["confirmPassword"] === "string" ? body["confirmPassword"] : "";
    const role = body["role"] === "viewer" || body["role"] === "creator" ? body["role"] : "creator";

    if (rawCategory === "direct_user") {
      if (!fullName || !email || !phone || !password) {
        return errorResponse("Full Name, Email ID, Phone Number, and Password are required.", 400);
      }
    } else if (!fullName || !email || !phone || !organization || !designation || !password) {
      return errorResponse(
        "All fields (Full Name, Email ID, Phone Number, Organization, Designation, and Password) are required.",
        400,
      );
    }

    if (!emailCheck.valid) {
      return errorResponse(emailCheck.error || "Please enter a valid Email ID.", 400);
    }

    if (!nameCheck.valid) return errorResponse(nameCheck.error || "Invalid name.", 400);
    if (!phoneCheck.valid) {
      return errorResponse(phoneCheck.error || "Invalid phone number.", 400);
    }
    const passwordCheck = validatePassword(password);
    if (!passwordCheck.valid) {
      return errorResponse(passwordCheck.error || "Invalid password.", 400);
    }

    if (password !== confirmPassword) {
      return errorResponse("Password and Confirm Password do not match.", 400);
    }

    if (findUserByEmail(email)) {
      return errorResponse("An account with this email address is already registered.", 409);
    }

    const resolvedCategory: UserCategory = rawCategory ?? "direct_user";

    const safeUser = createRegisteredUser({
      name: fullName,
      email,
      phone,
      ...(applicationNumber ? { applicationNumber } : {}),
      organization,
      designation,
      password,
      role: resolvedCategory === "direct_user" ? "creator" : role,
      userCategory: resolvedCategory,
    });
    await commitChanges();

    writeAuditLog({
      userId: safeUser.id,
      userName: safeUser.name,
      userEmail: safeUser.email,
      userRole: safeUser.role,
      ipAddress: extractClientIp(request),
      action: "user.registered",
      result: "success",
      entityType: "Users",
      entityId: safeUser.id,
      details: `Registered ${safeUser.userCategory} account (${safeUser.email})`,
    });

    recordActivityLog({
      userId: safeUser.id,
      actorName: safeUser.name,
      actorEmail: safeUser.email,
      userCategory: safeUser.userCategory,
      ...(safeUser.organizationId ? { organizationId: safeUser.organizationId } : {}),
      action: "user.registered",
      entityType: "Users",
      entityId: safeUser.id,
      details: `Registered ${safeUser.userCategory} account (${safeUser.email})`,
    });

    runInBackground("user row", () => syncUserToGoogleSheets("register", safeUser));
    const cookie = createSessionCookieHeader(safeUser.id, safeUser.role, request);

    return jsonResponse(
      {
        success: true,
        user: safeUser,
        message: "Account registered successfully.",
      },
      201,
      { "Set-Cookie": cookie },
    );
  }

  // 0B. POST /api/auth/login - Authenticate registered user with constant-time password verification
  if (pathname === "/api/auth/login" && method === "POST") {
    const body = await readJsonObject(request);
    const emailCheck = validateEmail(text(body["email"]));
    const email = emailCheck.normalized;
    const password = text(body["password"]);
    if (!email || !password) {
      return errorResponse("Email ID and Password are required.", 400);
    }
    if (!emailCheck.valid) return errorResponse("Please enter a valid Email ID.", 400);
    const byAddress = await checkSharedRateLimit(request, "legacy_login", 60, 60_000);
    const byAccount = await checkSharedRateLimit(
      request,
      "student_login_account",
      10,
      10 * 60_000,
      email,
    );
    if (!byAddress.allowed || !byAccount.allowed) {
      return errorResponse("Too many login attempts. Please wait a few minutes.", 429);
    }

    const existing = findUserByEmail(email);
    const passwordMatches = verifyUserPassword(password, existing);
    if (!existing || !passwordMatches) {
      writeAuditLog({
        userId: existing?.id || "anonymous",
        userName: existing?.name || "Unknown",
        userEmail: email,
        userRole: existing?.role || "student",
        ipAddress: extractClientIp(request),
        action: "user.login",
        result: "failure",
        entityType: "Users",
        entityId: email,
        details: "Login failed due to invalid credentials.",
      });
      return errorResponse("Invalid email address or password.", 401);
    }

    if (existing.accountStatus === "suspended") {
      return errorResponse(
        "Your account has been suspended by an administrator. Contact your organization admin.",
        403,
      );
    }

    const safeUser = toSafeUser(existing);
    writeAuditLog({
      userId: safeUser.id,
      userName: safeUser.name,
      userEmail: safeUser.email,
      userRole: safeUser.role,
      ipAddress: extractClientIp(request),
      action: "user.login",
      result: "success",
      entityType: "Users",
      entityId: safeUser.id,
      details: `Signed in (${safeUser.userCategory})`,
    });
    recordActivityLog({
      userId: safeUser.id,
      actorName: safeUser.name,
      actorEmail: safeUser.email,
      userCategory: safeUser.userCategory,
      ...(safeUser.organizationId ? { organizationId: safeUser.organizationId } : {}),
      action: "user.login",
      entityType: "Users",
      entityId: safeUser.id,
      details: `Signed in (${safeUser.userCategory})`,
    });

    const cookie = createSessionCookieHeader(safeUser.id, safeUser.role, request);
    return jsonResponse(
      {
        success: true,
        user: safeUser,
        message: "Logged in successfully.",
      },
      200,
      { "Set-Cookie": cookie },
    );
  }

  // 0C. POST /api/auth/demo - Establish demo persona session cookie
  if (pathname === "/api/auth/demo" && method === "POST") {
    if (process.env["NODE_ENV"] === "production") {
      return errorResponse("Demo authentication is disabled in production.", 404);
    }
    const requestedRole = text((await readJsonObject(request))["role"]);
    const role = ["admin", "creator", "moderator", "viewer"].includes(requestedRole)
      ? requestedRole
      : "creator";

    const demoIds: Record<string, string> = {
      admin: "u-1",
      creator: "u-2",
      moderator: "u-3",
      viewer: "u-4",
    };
    const demoId = demoIds[role] || "u-2";
    const cookie = createSessionCookieHeader(demoId, role, request);
    return jsonResponse({ success: true, role }, 200, { "Set-Cookie": cookie });
  }

  // 0D. POST /api/auth/logout - Clear session cookie
  if (pathname === "/api/auth/logout" && method === "POST") {
    const profile = getSessionUserProfile(request);
    if (profile) {
      writeAuditLog({
        userId: profile.id,
        userName: profile.name,
        userEmail: profile.email,
        userRole: profile.role,
        ipAddress: extractClientIp(request),
        action: "user.logout",
        result: "success",
        entityType: "Session",
        entityId: profile.id,
        details: "User signed out.",
      });
    }
    const clearCookie = clearSessionCookieHeader(request);
    return jsonResponse({ success: true, message: "Logged out successfully." }, 200, {
      "Set-Cookie": clearCookie,
    });
  }

  // 0E. GET /api/auth/me - Return current authenticated user profile (no credentials/hashes)
  if (pathname === "/api/auth/me" && method === "GET") {
    const profile = getSessionUserProfile(request);
    if (!profile) {
      return jsonResponse({ authenticated: false, user: null }, 200);
    }
    return jsonResponse({ authenticated: true, user: profile }, 200);
  }

  // 0F. PATCH /api/profile - Update authenticated user's profile & sync to Google Sheets
  if (pathname === "/api/profile" && method === "PATCH") {
    const authUser = getAuthenticatedUser(request);
    const sessionUser = getSessionUserProfile(request);
    const targetId = sessionUser?.id || authUser.id;
    const body = await readJsonObject(request);

    const updates: Parameters<typeof updateRegisteredUser>[1] = {};
    if (text(body["name"]).trim()) {
      const check = validateFullName(text(body["name"]));
      if (!check.valid) return errorResponse(check.error || "Invalid name.", 400);
      updates.name = check.normalized;
    }
    if (text(body["phone"]).trim()) {
      const check = validatePhone(text(body["phone"]));
      if (!check.valid) return errorResponse(check.error || "Invalid phone number.", 400);
      updates.phone = check.normalized;
    }
    const limits = { organization: 120, designation: 80, title: 80, timezone: 60, bio: 500 };
    for (const [field, limit] of Object.entries(limits)) {
      if (typeof body[field] === "string") {
        updates[field as keyof typeof limits] = sanitizePlainText(body[field], limit);
      }
    }

    const updatedDbUser = updateRegisteredUser(targetId, updates);
    const safeProfile = updatedDbUser ?? {
      id: targetId,
      name: updates.name || sessionUser?.name || authUser.name,
      email: sessionUser?.email || authUser.email,
      phone: updates.phone ?? sessionUser?.phone ?? "",
      organization: updates.organization ?? sessionUser?.organization ?? "TRUSTGRID Workspace",
      designation: updates.designation ?? sessionUser?.designation ?? "Team Member",
      role: (sessionUser?.role || authUser.role || "creator") as
        "admin" | "creator" | "moderator" | "viewer",
      title: updates.title ?? updates.designation ?? sessionUser?.title ?? "Team Member",
      timezone: updates.timezone ?? sessionUser?.timezone,
      bio: updates.bio ?? sessionUser?.bio,
      createdAt: sessionUser?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    runInBackground("user row", () => syncUserToGoogleSheets("update_profile", safeProfile));

    return jsonResponse({
      success: true,
      user: safeProfile,
      message: "Profile updated successfully.",
    });
  }

  // 0G. GET /api/sheets/status - Real Google Sheets configuration & connection check
  if (pathname === "/api/sheets/status" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin"]);
    const status = await testSheetsConnection();
    return jsonResponse({
      ...status,
      schemaTabs: Object.keys(SHEET_SCHEMA),
    });
  }

  // 0H. POST /api/sheets/init - Create missing tabs & headers safely (Admin only)
  if (pathname === "/api/sheets/init" && method === "POST") {
    requireAdminPortalUser(request, ["super_admin"]);
    const result = await ensureSpreadsheetSchema(true);
    return jsonResponse({ success: true, ...result });
  }

  // 0I. Generic modular metadata repository endpoints: /api/cms/:tab
  const cmsTabMatch = pathname.match(/^\/api\/cms\/([A-Za-z]+)(?:\/([^/]+))?$/);
  if (cmsTabMatch) {
    const tabParam = cmsTabMatch[1] as SheetTabName | undefined;
    const recordId = cmsTabMatch[2];
    if (!tabParam || !Object.hasOwn(SHEET_SCHEMA, tabParam)) {
      return errorResponse("Unknown CMS tab.", 404);
    }

    const idColumns: Record<SheetTabName, string> = {
      Users: "user_id",
      Videos: "video_id",
      Submissions: "submission_id",
      VideoLinks: "video_id",
      Reviews: "review_id",
      Notifications: "notification_id",
      Categories: "category_id",
      Tags: "tag_id",
      VideoTags: "video_id",
      Channels: "channel_id",
      Groups: "group_id",
      Folders: "folder_id",
      VideoTranscripts: "transcript_id",
      ActivityLogs: "log_id",
    };
    const idCol = idColumns[tabParam];

    if (method === "GET" && !recordId) {
      const user = requireCmsTabAccess(request, tabParam, false);
      const q = url.searchParams.get("search") || "";
      const records = q
        ? await metadataRepository.search(tabParam, q)
        : await metadataRepository.list(tabParam);

      // Enforce Channel visibility permissions (public, internal, private)
      const visibleRecords =
        tabParam === "Channels"
          ? records.filter((ch) => {
              const vis = (ch["visibility"] || "public").toLowerCase();
              if (vis === "private") {
                return user.role === "admin" || ch["owner_id"] === user.id;
              }
              return true; // public & internal accessible to authenticated workspace users
            })
          : records;

      // Never expose password_hash over API
      const sanitized =
        tabParam === "Users"
          ? visibleRecords.map(({ password_hash: _p, ...rest }) => rest)
          : visibleRecords;
      return jsonResponse({ tab: tabParam, records: sanitized });
    }

    if (method === "POST" && !recordId) {
      const user = requireCmsTabAccess(request, tabParam, true);
      const body = await readJsonObject(request);
      const record = readCmsRecord(tabParam, body);
      if (!isStrictSuperAdminRole(user)) delete record[idCol];
      const payload: Record<string, unknown> = {
        ...record,
        ...(OWNED_CMS_TABS.includes(tabParam) ? { owner_id: user.id } : {}),
        [idCol]: record[idCol] || generateUniqueId(tabParam.toLowerCase().slice(0, 3)),
        created_at: new Date().toISOString(),
      };

      const uniqueKeys =
        tabParam === "Categories"
          ? (["category_name"] as string[])
          : tabParam === "Tags"
            ? (["tag_name"] as string[])
            : tabParam === "Users"
              ? (["email"] as string[])
              : ([idCol] as string[]);

      const res = await metadataRepository.insert(tabParam, payload, uniqueKeys);
      return jsonResponse(res, res.inserted ? 201 : 200);
    }

    if (method === "PATCH" && recordId) {
      const user = requireCmsTabAccess(request, tabParam, true);
      const existingList = await metadataRepository.list(tabParam);
      const existing = existingList.find((r) => r[idCol] === recordId);
      if (!existing) return errorResponse("Record not found", 404);
      if (
        OWNED_CMS_TABS.includes(tabParam) &&
        !isStrictSuperAdminRole(user) &&
        existing["owner_id"] !== user.id
      ) {
        return errorResponse("Forbidden: You do not have permission to edit this item.", 403);
      }

      const changes = readCmsRecord(tabParam, await readJsonObject(request));
      // Identity and ownership never change after creation.
      delete changes[idCol];
      delete changes["owner_id"];
      delete changes["created_at"];
      const updated = await metadataRepository.update(tabParam, idCol, recordId, changes);
      if (!updated) return errorResponse("Record not found", 404);
      return jsonResponse({ success: true, record: updated });
    }

    if (method === "DELETE" && recordId) {
      const user = requireCmsTabAccess(request, tabParam, true);

      const existingList = await metadataRepository.list(tabParam);
      const existing = existingList.find((r) => r[idCol] === recordId);
      if (!existing) return errorResponse("Record not found", 404);

      const ownerBased = tabParam === "Channels" || tabParam === "Groups" || tabParam === "Folders";
      if (ownerBased) {
        if (user.role !== "admin" && existing["owner_id"] !== user.id) {
          return errorResponse("Forbidden: You can only delete items you own.", 403);
        }
      } else if (user.role !== "admin" && user.role !== "moderator") {
        return errorResponse("Forbidden: Only administrators can delete this metadata.", 403);
      }

      // Safe folder deletion: reparent child folders and unassign videos cleanly
      if (tabParam === "Folders") {
        const parentId = existing["parent_folder_id"] || "";
        for (const child of existingList) {
          if (child["parent_folder_id"] === recordId && child["folder_id"]) {
            await metadataRepository.update("Folders", "folder_id", child["folder_id"], {
              parent_folder_id: parentId,
            });
          }
        }
        const allVideos = listVideos();
        for (const v of allVideos) {
          if (v.folderId === recordId) {
            updateVideo(v.id, { folderId: parentId || undefined });
          }
        }
      }

      const deleted = await metadataRepository.remove(tabParam, idCol, recordId);
      return jsonResponse({ success: deleted, id: recordId });
    }
  }

  // 1B. GET /api/admin/screening-summary - Super Admin College Screening Dashboard (RBAC enforced)
  if (pathname === "/api/admin/screening-summary" && method === "GET") {
    const user = getOptionalAuthenticatedUser(request);
    if (!user || (!isSuperAdmin(user) && user.role !== "admin")) {
      return errorResponse("Forbidden: Super Admin access required.", 403);
    }

    return jsonResponse(summarizeStudentProgress());
  }

  // 1. GET /api/stats - Scoped CMS platform metrics
  if (pathname === "/api/stats" && method === "GET") {
    const user = getAuthenticatedUser(request);
    const scoped = isSuperAdmin(user)
      ? listVideos()
      : listVideos(
          user.organizationId ? { organizationId: user.organizationId } : undefined,
        ).filter((v) => canViewVideo(user, v));
    return jsonResponse(getCmsDashboardStats(scoped));
  }

  // 2. GET /api/videos - List viewable videos (enforcing org isolation) + signed playback URLs
  if (pathname === "/api/videos" && method === "GET") {
    const user = getAuthenticatedUser(request);
    const search = url.searchParams.get("search") || undefined;
    const status = url.searchParams.get("status") || undefined;
    const visibility = url.searchParams.get("visibility") || undefined;
    const authorId = url.searchParams.get("authorId") || undefined;
    const requestedOrgId = url.searchParams.get("organizationId") || undefined;

    if (requestedOrgId && !canAccessOrganization(user, requestedOrgId)) {
      return errorResponse("Forbidden: Cross-organization video query denied.", 403);
    }

    const videos = listVideos({
      search,
      status,
      visibility,
      authorId,
      organizationId: requestedOrgId,
    })
      .filter((v) => canViewVideo(user, v))
      .map((v) => {
        const token = generateSignedPlaybackToken(v.id);
        return {
          ...v,
          playbackUrl: `/api/videos/${v.id}/playback?token=${token}`,
        };
      });
    const stats = getCmsDashboardStats(videos);
    return jsonResponse({ videos, stats });
  }

  // 3. POST /api/videos - Create video record
  if (pathname === "/api/videos" && method === "POST") {
    const user = requireLibraryUser(request);
    const body = await readJsonObject(request);
    const title = sanitizePlainText(body["title"], 160);
    if (!title) return errorResponse("Video title is required and cannot be empty", 400);

    // The server chooses both IDs: a caller-supplied storage key could point at someone
    // else's file, and a caller-supplied ID could replace their record.
    const id = `rec-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const status = readVideoStatus(text(body["status"]), "Draft");
    const visibility = readVisibility(text(body["visibility"]), "private");

    const newRecord: VideoRecord = {
      id,
      title,
      description: sanitizePlainText(body["description"], 1000),
      ownerId: user.id,
      ...(user.organizationId ? { organizationId: user.organizationId } : {}),
      author: user,
      originalFilename: sanitizePlainText(body["originalFilename"], 200) || `${id}.webm`,
      storageKey: `${id}.webm`,
      fileSize: 0,
      mimeType: "video/webm",
      durationSec: Math.max(0, Number(body["durationSec"]) || 0),
      hue: Math.floor(Math.random() * 360),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status,
      moderationStatus: status === "Needs Review" ? "Pending" : "Approved",
      visibility,
      views: 0,
      favorite: false,
      shared: visibility !== "private",
      isSample: false,
      category: sanitizePlainText(body["category"], 60) || "General",
      tags: readTags(body["tags"], ["Recording"]),
      chapters: [],
      transcript: [],
      comments: [],
    };

    createVideo(newRecord);
    return jsonResponse({ video: newRecord, success: true }, 201);
  }

  // 4. POST /api/videos/upload - Upload video file with actual binary persistence
  if (pathname === "/api/videos/upload" && method === "POST") {
    const user = requireLibraryUser(request);
    if (Number(request.headers.get("content-length") ?? 0) > MAX_VIDEO_FILE_SIZE + 1_000_000) {
      return errorResponse("The video exceeds the 500 MB size limit.", 413);
    }
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return errorResponse("Invalid multipart/form-data payload", 400);
    }
    const file = formData.get("file");
    if (!file || typeof file === "string") {
      return errorResponse("No video file was uploaded. Field 'file' is required.", 400);
    }
    const field = (name: string) => text(formData.get(name)).trim();

    const originalFilename = sanitizePlainText(file.name, 200) || "video.webm";
    const mimeType = (file.type || "video/webm").split(";")[0]!.trim().toLowerCase();
    const fileSize = file.size;
    if (!isSupportedVideoFormat(originalFilename, mimeType) || !mimeType.startsWith("video/")) {
      return errorResponse("Unsupported video format. Use MP4, MOV, AVI or WebM.", 415);
    }
    const buffer = Buffer.from(await file.arrayBuffer());

    const matchedAssignment = getAssignmentById(field("assignmentId") || undefined);
    if (field("assignmentId") && !matchedAssignment) {
      return errorResponse("The selected assessment topic is invalid.", 400);
    }
    if (matchedAssignment && field("consent") !== "true") {
      return errorResponse("Student consent is required before assessment video storage.", 400);
    }
    const validation = validateVideoSubmissionFile({
      filename: originalFilename,
      mimeType,
      fileSize,
      headerBytes: buffer.subarray(0, 16),
    });
    if (!validation.valid) {
      return errorResponse(Object.values(validation.errors)[0] || "Invalid video file.", 400);
    }
    const measured = await readContainerDuration(bytesSource(buffer));
    if (measured === null) {
      return errorResponse("The video could not be read. The file may be damaged.", 400);
    }
    if (matchedAssignment && !isWithinAssignmentDuration(measured, matchedAssignment)) {
      return errorResponse(
        `Assessment videos must be between ${matchedAssignment.minDurationSec} and ${matchedAssignment.maxDurationSec} seconds.`,
        400,
      );
    }
    const durationSec = Math.max(1, Math.round(measured));

    const title =
      sanitizePlainText(field("title"), 160) || originalFilename.replace(/\.[^/.]+$/, "");
    const description = sanitizePlainText(field("description"), 1000) || "Uploaded to TRUSTGRID";
    const category = sanitizePlainText(field("category"), 60) || "Screening Assignment";
    const assignmentId = matchedAssignment?.id;
    const assignmentTitle = matchedAssignment?.title;
    const submissionMethod = field("submissionMethod") === "recorded" ? "recorded" : "uploaded";
    const visibility = matchedAssignment
      ? "private"
      : readVisibility(field("visibility"), "private");
    const status = matchedAssignment
      ? "Needs Review"
      : readVideoStatus(field("status"), "Published");
    const requestedLanguage =
      sanitizePlainText(field("language") || field("transcriptionLanguage"), 16) ||
      getDefaultTranscriptionLanguage();
    const autoTranscribe = field("autoTranscribe") !== "false";

    const videoId = `vid-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const fileExt =
      pathExt(originalFilename).replace(/[^a-z0-9]/g, "") ||
      (mimeType.includes("mp4") ? "mp4" : "webm");
    const storageKey = `${videoId}.${fileExt}`;

    // Persist to private object storage
    await saveVideoFile(storageKey, buffer, mimeType);

    // Save metadata to database
    let record: VideoRecord = {
      id: videoId,
      title,
      description,
      ownerId: user.id,
      ...(user.organizationId ? { organizationId: user.organizationId } : {}),
      author: user,
      originalFilename,
      storageKey,
      fileSize,
      mimeType,
      durationSec,
      thumbnailUrl: undefined,
      hue: Math.floor(Math.random() * 360),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status,
      moderationStatus: assignmentId || status === "Needs Review" ? "Pending" : "Approved",
      visibility,
      views: 0,
      favorite: false,
      shared: visibility !== "private",
      isSample: false,
      category: assignmentTitle || category,
      ...(assignmentId ? { assignmentId } : {}),
      ...(assignmentTitle ? { assignmentTitle } : {}),
      ...(assignmentId ? { submissionMethod } : {}),
      cmsUrl: `/videos/${videoId}`,
      ...(assignmentId ? { cmsSyncStatus: "pending" as const } : {}),
      tags: assignmentId
        ? ["Assignment", assignmentId, assignmentTitle || category]
        : ["Upload", category],
      chapters: [],
      transcript: [],
      transcriptionStatus: autoTranscribe ? "Queued" : "Not Started",
      transcriptionLanguage: requestedLanguage,
      comments: [],
    };

    let subRecord;
    try {
      createVideo(record);
      subRecord = createSubmissionRecord({
        submissionId: record.id,
        video: record,
        initialStatus: "Submitted",
      });
      await commitChanges();
    } catch (error) {
      await deleteVideoFile(storageKey);
      deleteVideo(record.id);
      if (error instanceof DuplicateSubmissionError) {
        return errorResponse(
          "A video already exists for this assessment. Replace it from the existing submission.",
          409,
        );
      }
      throw error;
    }
    recordActivityLog({
      userId: user.id,
      actorName: user.name,
      actorEmail: user.email,
      userCategory: user.userCategory || "direct_user",
      ...(record.organizationId ? { organizationId: record.organizationId } : {}),
      action: "video.uploaded",
      entityType: "Videos",
      entityId: record.id,
      details: `Uploaded video "${record.title}" (${record.visibility})`,
    });
    writeAuditLog({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      userRole: user.role || "student",
      ipAddress: extractClientIp(request),
      action: "video.upload",
      result: "success",
      entityType: "Videos",
      entityId: record.id,
      details: `Uploaded video "${record.title}" (${record.fileSize} bytes)`,
    });
    let published = false;
    if (record.assignmentId) {
      const outcome = await publishSubmission(
        subRecord,
        record,
        {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role || "creator",
          ipAddress: extractClientIp(request),
        },
        async () => buffer,
      );
      published = outcome.published;
      subRecord = outcome.submission;
      announceSubmission(subRecord, url.origin, { isNew: true, published });
    } else {
      const payload = buildSheetVideoPayload(record, url.origin, subRecord.submissionId);
      runInBackground("video row", () => syncVideoToGoogleSheets("upload", payload));
    }
    record = getVideoById(videoId) ?? record;
    if (autoTranscribe) enqueueTranscriptionJob(videoId, { language: requestedLanguage });

    return jsonResponse(
      {
        success: true,
        video: record,
        playbackUrl: `/api/videos/${videoId}/playback?token=${generateSignedPlaybackToken(videoId)}`,
        cmsSynced: published,
        message:
          published || !record.assignmentId
            ? "Video uploaded successfully."
            : "Video was saved, but CMS media synchronization needs attention before assessment completion.",
      },
      201,
    );
  }

  // Transcription configuration status (no secrets exposed)
  if (pathname === "/api/transcription/status" && method === "GET") {
    const stt = getSttProviderConfig();
    return jsonResponse({
      configured: stt.configured,
      provider: stt.provider,
      defaultLanguage: getDefaultTranscriptionLanguage(),
      supportedLanguages: SUPPORTED_TRANSCRIPTION_LANGUAGES,
    });
  }

  // Editor FFmpeg capability & processing endpoints
  if (pathname === "/api/editor/ffmpeg-status" && method === "GET") {
    getAuthenticatedUser(request);
    const ff = await isFfmpegAvailable();
    return jsonResponse({ ffmpegAvailable: ff.available });
  }

  if (pathname === "/api/editor/process" && method === "POST") {
    const user = getAuthenticatedUser(request);
    const body = await readJsonObject(request);
    if (typeof body["videoId"] !== "string") {
      return errorResponse("videoId and operation are required.", 400);
    }
    const targetVideo = getVideoById(body["videoId"]);
    if (!targetVideo) return errorResponse("Video not found.", 404);
    if (!canEditVideo(user, targetVideo)) {
      return errorResponse("Forbidden: You do not have permission to edit this video.", 403);
    }
    const op = body["op"] === "extract_audio" ? "extract_audio" : "trim";
    const result = await runServerFfmpegOperation(
      op === "extract_audio"
        ? { op, videoId: targetVideo.id, normalize: Boolean(body["normalize"]) }
        : {
            op: "trim",
            videoId: targetVideo.id,
            startSec: Number(body["startSec"] || 0),
            endSec: Number(body["endSec"] || targetVideo.durationSec),
            title: sanitizePlainText(body["title"], 160),
          },
      user,
    );
    return jsonResponse(result);
  }

  // Dynamic routes: /api/videos/:id, /api/videos/:id/playback, /api/videos/:id/token, /api/videos/:id/transcript, /api/videos/:id/transcribe
  const videoRouteMatch = pathname.match(
    /^\/api\/videos\/([^/]+)(\/(playback|token|transcript|transcribe))?$/,
  );
  if (videoRouteMatch) {
    const videoId = videoRouteMatch[1];
    if (!videoId) {
      return errorResponse("Missing video ID in route", 400);
    }
    const subAction = videoRouteMatch[3]; // undefined, "playback", or "token"

    const video = getVideoById(videoId);
    if (!video) {
      return errorResponse("Video not found", 404);
    }

    // Sub-route: GET /api/videos/:id/playback - Stream video
    if (subAction === "playback" && method === "GET") {
      const token = url.searchParams.get("token");
      const user = getOptionalAuthenticatedUser(request);

      // Security check
      const isTokenValid = verifySignedPlaybackToken(videoId, token);
      const hasAccess = isTokenValid || canViewVideo(user, video);

      if (!hasAccess) {
        return errorResponse("Unauthorized: This video is private or restricted.", 403);
      }

      if (!(await videoFileExists(video.storageKey))) {
        return errorResponse("The file for this video is no longer available.", 404);
      }
      const range = request.headers.get("range");
      if (!range || range.startsWith("bytes=0-")) {
        updateVideo(videoId, { views: (video.views || 0) + 1 });
      }
      return streamVideoFile(video.storageKey, video.mimeType, range);
    }

    // Sub-route: GET /api/videos/:id/token - Generate signed playback token
    if (subAction === "token" && method === "GET") {
      const user = getOptionalAuthenticatedUser(request);
      if (!canViewVideo(user, video)) {
        return errorResponse(
          "Forbidden: You do not have permission to generate playback tokens for this video.",
          403,
        );
      }

      const token = generateSignedPlaybackToken(videoId, 3600);
      const playbackUrl = `/api/videos/${videoId}/playback?token=${token}`;
      return jsonResponse({ token, playbackUrl, expiresInSec: 3600 });
    }

    // Sub-route: GET /api/videos/:id/transcript - Protected transcript read
    if (subAction === "transcript" && method === "GET") {
      const user = getOptionalAuthenticatedUser(request);
      if (!canViewVideo(user, video)) {
        return errorResponse(
          "Forbidden: You do not have permission to access this video's transcript.",
          403,
        );
      }
      const stt = getSttProviderConfig();
      return jsonResponse({
        videoId: video.id,
        transcriptionStatus: video.transcriptionStatus || "Not Started",
        transcriptionLanguage: video.transcriptionLanguage || getDefaultTranscriptionLanguage(),
        transcriptionError: video.transcriptionError,
        transcriptionProvider: video.transcriptionProvider,
        transcriptionNoSpeech: !!video.transcriptionNoSpeech,
        transcriptionUpdatedAt: video.transcriptionUpdatedAt,
        transcript: video.transcript || [],
        speechAnalytics:
          video.speechAnalytics ||
          (video.transcript?.length
            ? calculateSpeechAnalytics(video.transcript, video.durationSec || 0)
            : null),
        sttConfigured: stt.configured,
      });
    }

    // Sub-route: POST /api/videos/:id/transcribe - Start or retry transcription
    if (subAction === "transcribe" && method === "POST") {
      const user = getAuthenticatedUser(request);
      if (!canEditVideo(user, video)) {
        return errorResponse(
          "Forbidden: You do not have permission to transcribe this video.",
          403,
        );
      }
      if (video.isSample || !(await videoFileExists(video.storageKey))) {
        return errorResponse("Cannot transcribe: no stored media file exists for this video.", 400);
      }
      const hasBody = Boolean(request.headers.get("content-type")?.includes("json"));
      const body = hasBody ? await readJsonObject(request) : {};
      const language =
        sanitizePlainText(body["language"], 16) ||
        video.transcriptionLanguage ||
        getDefaultTranscriptionLanguage();

      const job = enqueueTranscriptionJob(videoId, { language });
      return jsonResponse(
        {
          success: job.queued,
          videoId,
          transcriptionStatus: job.status,
          transcriptionLanguage: language,
        },
        202,
      );
    }

    // Main route: GET /api/videos/:id - Video Details
    if (!subAction && method === "GET") {
      const user = getOptionalAuthenticatedUser(request);
      if (!canViewVideo(user, video)) {
        return errorResponse("Forbidden: You do not have permission to view this video.", 403);
      }

      const token = generateSignedPlaybackToken(videoId);
      const playbackUrl = `/api/videos/${videoId}/playback?token=${token}`;
      return jsonResponse({ video: toViewerRecord(user, video), playbackUrl });
    }

    // Main route: PATCH /api/videos/:id - Update Video Metadata
    if (!subAction && method === "PATCH") {
      const user = getAuthenticatedUser(request);
      if (!canEditVideo(user, video)) {
        return errorResponse("Forbidden: You do not have permission to edit this video.", 403);
      }
      if (video.assignmentId && !isAdminOrReviewerRole(user)) {
        return errorResponse("Submitted assessment videos cannot be edited.", 403);
      }
      const body = await readJsonObject(request);

      const reviewFields = [
        "moderationStatus",
        "reviewComments",
        "rejectionReason",
        "reviewerId",
        "reviewDate",
      ];
      const changesReview = reviewFields.some((field) => field in body);
      const canReview = isSuperAdmin(user) || user.role === "admin" || user.role === "moderator";
      if (changesReview && !canReview) {
        return errorResponse("Forbidden: Reviewer permissions are required.", 403);
      }

      const patchData: Partial<VideoRecord> = {};
      if (body["title"] !== undefined) {
        patchData.title = sanitizePlainText(body["title"], 160);
        if (!patchData.title) return errorResponse("Video title cannot be empty.", 400);
      }
      if (body["description"] !== undefined) {
        patchData.description = sanitizePlainText(body["description"], 1000);
      }
      if (body["visibility"] !== undefined) {
        patchData.visibility = readVisibility(text(body["visibility"]), video.visibility);
      }
      if (typeof body["category"] === "string") {
        patchData.category = sanitizePlainText(body["category"], 60);
      }
      if (Array.isArray(body["tags"])) patchData.tags = readTags(body["tags"], video.tags);
      if (body["folderId"] !== undefined) {
        patchData.folderId =
          typeof body["folderId"] === "string" && body["folderId"] ? body["folderId"] : undefined;
      }
      if (Array.isArray(body["channelIds"])) {
        patchData.channelIds = readTags(body["channelIds"], []);
      }
      if (Array.isArray(body["groupIds"])) {
        patchData.groupIds = readTags(body["groupIds"], []);
      }
      if (typeof body["hue"] === "number") patchData.hue = body["hue"];
      if (body["status"] !== undefined) {
        patchData.status = readVideoStatus(text(body["status"]), video.status);
      }
      if (typeof body["moderationStatus"] === "string") {
        const moderationStatuses = new Set([
          "Pending",
          "In Review",
          "Approved",
          "Rejected",
          "Resubmission Required",
          "On Hold",
          "Escalated",
        ]);
        if (!moderationStatuses.has(body["moderationStatus"])) {
          return errorResponse("Invalid review status.", 400);
        }
        patchData.moderationStatus = body["moderationStatus"] as VideoRecord["moderationStatus"];
        patchData.reviewerId = user.id;
        patchData.reviewDate = new Date().toISOString();
      }
      if (typeof body["reviewComments"] === "string") {
        if (body["reviewComments"].length > 5000) {
          return errorResponse("Review comments must be 5,000 characters or fewer.", 400);
        }
        patchData.reviewComments = sanitizePlainText(body["reviewComments"], 5000);
      }
      if (typeof body["rejectionReason"] === "string") {
        if (body["rejectionReason"].length > 2000) {
          return errorResponse("Rejection reason must be 2,000 characters or fewer.", 400);
        }
        patchData.rejectionReason = sanitizePlainText(body["rejectionReason"], 2000);
      }
      if (typeof body["favorite"] === "boolean") patchData.favorite = body["favorite"];
      if (typeof body["shared"] === "boolean") patchData.shared = body["shared"];

      let updated = updateVideo(videoId, patchData);
      if (!updated) return errorResponse("Video not found", 404);
      // The review queue reads the submission record, so a decision made here must reach it.
      const submission = changesReview ? syncReviewFromVideo(updated, user) : null;
      await commitChanges();

      let cmsSynced: boolean | null = null;
      if (submission && updated.assignmentId && updated.cmsEntryId) {
        const outcome = await publishSubmission(submission, updated, {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role || "admin",
          ipAddress: extractClientIp(request),
        });
        cmsSynced = outcome.published;
        updated = getVideoById(videoId) ?? updated;
      }
      const payload = buildSheetVideoPayload(updated, url.origin, submission?.submissionId);
      runInBackground("video row", () => syncVideoToGoogleSheets("update", payload));
      return jsonResponse({ video: updated, success: true, cmsSynced });
    }

    // Main route: DELETE /api/videos/:id - Delete Video
    if (!subAction && method === "DELETE") {
      const user = getAuthenticatedUser(request);
      if (!canDeleteVideo(user, video)) {
        return errorResponse("Forbidden: You do not have permission to delete this video.", 403);
      }
      if (video.assignmentId && !isStrictSuperAdminRole(user)) {
        return errorResponse("Submitted assessment videos cannot be deleted.", 403);
      }

      const submissionId = deleteSubmissionForVideo(videoId);
      const deleted = deleteVideo(videoId);
      await commitChanges();
      // Removed last: a file without a record is harmless, a record without a file is not.
      if (video.storageKey && !video.isSample) await deleteVideoFile(video.storageKey);
      if (deleted) {
        recordActivityLog({
          userId: user.id,
          actorName: user.name,
          actorEmail: user.email,
          userCategory: user.userCategory || "direct_user",
          ...(video.organizationId ? { organizationId: video.organizationId } : {}),
          action: "video.deleted",
          entityType: "Videos",
          entityId: videoId,
          details: `Deleted video "${video.title}"`,
        });
        const payload = buildSheetVideoPayload(video, url.origin, submissionId ?? undefined);
        runInBackground("video row", () => syncVideoToGoogleSheets("delete", payload));
      }
      return jsonResponse({ success: deleted, id: videoId });
    }
  }

  return errorResponse("This address does not exist.", 404);
}

/** Staff and owners see the full record; other viewers get only what the player page shows. */
function toViewerRecord(user: VideoAuthor | null, video: VideoRecord) {
  if (user && isAdminOrReviewerRole(user)) return video;
  return {
    id: video.id,
    title: video.title,
    description: video.description,
    authorName: video.author.name,
    durationSec: video.durationSec,
    createdAt: video.createdAt,
    mimeType: video.mimeType,
    visibility: video.visibility,
    status: video.status,
    transcriptionStatus: video.transcriptionStatus ?? "Not Started",
  };
}

function pathExt(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx > 0 ? filename.substring(idx + 1).toLowerCase() : "";
}
