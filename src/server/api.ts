import {
  calculateSpeechAnalytics,
  enqueueTranscriptionJob,
  getDefaultTranscriptionLanguage,
  getSttProviderConfig,
  SUPPORTED_TRANSCRIPTION_LANGUAGES,
} from "./transcription";
import { SCREENING_ASSIGNMENTS, getAssignmentById } from "../lib/assignments";
import {
  listVideos,
  getVideoById,
  createVideo,
  updateVideo,
  deleteVideo,
  getCmsDashboardStats,
} from "./db";
import {
  saveVideoFile,
  deleteVideoFile,
  streamVideoFile,
  generateSignedPlaybackToken,
  verifySignedPlaybackToken,
  MAX_VIDEO_FILE_SIZE,
  ALLOWED_MIME_TYPES,
  videoFileExists,
} from "./storage";
import {
  getAuthenticatedUser,
  getOptionalAuthenticatedUser,
  canEditVideo,
  canDeleteVideo,
  canViewVideo,
  createSessionCookieHeader,
  clearSessionCookieHeader,
  getSessionUserProfile,
  AuthenticationRequiredError,
  SessionConfigurationError,
  ForbiddenError,
} from "./auth";
import {
  createRegisteredUser,
  findUserByEmail,
  listRegisteredUsers,
  toSafeUser,
  updateRegisteredUser,
  verifyPassword,
} from "./users";
import {
  ensureSpreadsheetSchema,
  SHEET_SCHEMA,
  syncUserToGoogleSheets,
  syncVideoToGoogleSheets,
  testSheetsConnection,
  type SheetTabName,
} from "./sheets";
import { generateUniqueId, metadataRepository } from "./db-adapter";
import { handleEnterpriseApiRequest } from "./enterprise-api";
import { handleAiApiRequest } from "./ai-api";
import { handleAnalyticsApiRequest } from "./analytics-api";
import { canAccessOrganization, isSuperAdmin, recordActivityLog } from "./enterprise";
import { isFfmpegAvailable, runServerFfmpegOperation } from "./editor-ffmpeg";
import type { UserCategory, VideoRecord, VideoStatus, VideoVisibility } from "./types";
import { syncWordPressSubmission } from "./wordpress";
import { handlePortalApiRequest } from "./portal-api";
import { checkRateLimit, extractClientIp, sanitizePlainText, verifyCsrfRequest } from "./security";
import { writeAuditLog } from "./audit-logs";
import { createSubmissionRecord, updateSubmissionCmsStatus } from "./submissions";
import { notifyOnCmsLinkGenerated, notifyOnSubmissionCreated } from "./notifications";
import { validateEmail, validateVideoSubmissionFile } from "../lib/validation";

function toSheetVideoPayload(v: VideoRecord) {
  return {
    id: v.id,
    title: v.title,
    description: v.description,
    ownerId: v.ownerId,
    authorName: v.author.name,
    authorEmail: v.author.email,
    authorPhone: v.studentPhone || v.author.phone,
    year: v.year || v.author.year,
    semester: v.semester || v.author.semester,
    applicationNumber: v.applicationNumber || v.author.applicationNumber,
    originalFilename: v.originalFilename,
    storageKey: v.storageKey,
    mimeType: v.mimeType,
    fileSize: v.fileSize,
    durationSec: v.durationSec,
    status: v.status,
    visibility: v.visibility,
    category: v.category,
    tags: v.tags,
    ...(v.assignmentId ? { assignmentId: v.assignmentId } : {}),
    ...(v.assignmentTitle ? { assignmentTitle: v.assignmentTitle } : {}),
    ...(v.submissionMethod ? { submissionMethod: v.submissionMethod } : {}),
    ...(v.cmsUrl ? { cmsUrl: v.cmsUrl } : {}),
    ...(v.cmsEntryId ? { cmsEntryId: v.cmsEntryId } : {}),
    ...(v.cmsMediaId ? { cmsMediaId: v.cmsMediaId } : {}),
    ...(v.cmsMediaUrl ? { cmsMediaUrl: v.cmsMediaUrl } : {}),
    ...(v.cmsSyncStatus ? { cmsSyncStatus: v.cmsSyncStatus } : {}),
    reviewStatus: v.moderationStatus,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function jsonResponse(
  data: unknown,
  status: number = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function errorResponse(message: string, status: number = 400): Response {
  return new Response(JSON.stringify({ error: message, success: false }), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Main API request dispatcher for /api/* routes
 */
export async function handleApiRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // CORS support for API consumers
  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, x-user-id, Range",
      },
    });
  }

  try {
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
      const rl = checkRateLimit(request, "legacy_register", 30, 60_000);
      if (!rl.allowed)
        return errorResponse("Too many registration requests. Please try again later.", 429);

      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return errorResponse("Invalid JSON payload", 400);

      const fullName = sanitizePlainText(body["name"], 100);
      const emailCheck = validateEmail(typeof body["email"] === "string" ? body["email"] : "");
      const email = emailCheck.normalized;
      const phone = typeof body["phone"] === "string" ? body["phone"].trim() : "";
      const applicationNumber =
        typeof body["applicationNumber"] === "string"
          ? body["applicationNumber"].trim().toUpperCase()
          : undefined;
      const rawCategory =
        body["accountCategory"] === "direct_user" || body["userCategory"] === "direct_user"
          ? "direct_user"
          : body["accountCategory"] === "organization" || body["userCategory"] === "organization"
            ? "organization"
            : null;
      const organizationInput =
        typeof body["organization"] === "string" ? body["organization"].trim() : "";
      const designationInput =
        typeof body["designation"] === "string" ? body["designation"].trim() : "";
      const organization =
        rawCategory === "direct_user"
          ? organizationInput || "Personal Workspace"
          : organizationInput;
      const designation =
        rawCategory === "direct_user"
          ? designationInput || "Independent Creator"
          : designationInput;
      const password = typeof body["password"] === "string" ? body["password"] : "";
      const confirmPassword =
        typeof body["confirmPassword"] === "string" ? body["confirmPassword"] : "";
      const role =
        body["role"] === "viewer" || body["role"] === "creator" ? body["role"] : "creator";

      if (rawCategory === "direct_user") {
        if (!fullName || !email || !phone || !password) {
          return errorResponse(
            "Full Name, Email ID, Phone Number, and Password are required.",
            400,
          );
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

      if (password.length < 6) {
        return errorResponse("Password must be at least 6 characters long.", 400);
      }

      if (password !== confirmPassword) {
        return errorResponse("Password and Confirm Password do not match.", 400);
      }

      if (findUserByEmail(email)) {
        return errorResponse("An account with this email address is already registered.", 409);
      }

      const resolvedCategory: UserCategory =
        rawCategory ??
        (organization && organization.toLowerCase() !== "personal workspace"
          ? "direct_user"
          : "direct_user");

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

      const sheetsResult = await syncUserToGoogleSheets("register", safeUser);
      const cookie = createSessionCookieHeader(safeUser.id, safeUser.role, request);

      return jsonResponse(
        {
          success: true,
          user: safeUser,
          sheetsSynced: sheetsResult.synced,
          message: "Account registered successfully.",
        },
        201,
        { "Set-Cookie": cookie },
      );
    }

    // 0B. POST /api/auth/login - Authenticate registered user with constant-time password verification
    if (pathname === "/api/auth/login" && method === "POST") {
      const rl = checkRateLimit(request, "legacy_login", 30, 60_000);
      if (!rl.allowed) return errorResponse("Too many login attempts. Please wait a minute.", 429);

      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return errorResponse("Invalid JSON payload", 400);

      const email = typeof body["email"] === "string" ? body["email"].trim().toLowerCase() : "";
      const password = typeof body["password"] === "string" ? body["password"] : "";

      if (!email || !password) {
        return errorResponse("Email ID and Password are required.", 400);
      }
      if (!EMAIL_REGEX.test(email)) {
        return errorResponse("Please enter a valid Email ID.", 400);
      }

      const existing = findUserByEmail(email);
      if (!existing || !verifyPassword(password, existing.passwordHash)) {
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
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const role =
        body &&
        (body["role"] === "admin" ||
          body["role"] === "creator" ||
          body["role"] === "moderator" ||
          body["role"] === "viewer")
          ? body["role"]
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
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return errorResponse("Invalid JSON payload", 400);

      const sessionUser = getSessionUserProfile(request);
      const authUser = getAuthenticatedUser(request);
      const targetId = sessionUser?.id || authUser.id;

      const updates = {
        ...(typeof body["name"] === "string" && body["name"].trim()
          ? { name: body["name"].trim() }
          : {}),
        ...(typeof body["phone"] === "string" ? { phone: body["phone"].trim() } : {}),
        ...(typeof body["organization"] === "string"
          ? { organization: body["organization"].trim() }
          : {}),
        ...(typeof body["designation"] === "string"
          ? { designation: body["designation"].trim() }
          : {}),
        ...(typeof body["title"] === "string" ? { title: body["title"].trim() } : {}),
        ...(typeof body["timezone"] === "string" ? { timezone: body["timezone"].trim() } : {}),
        ...(typeof body["bio"] === "string" ? { bio: body["bio"].trim() } : {}),
      };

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

      const sheetsResult = await syncUserToGoogleSheets("update_profile", safeProfile);

      return jsonResponse({
        success: true,
        user: safeProfile,
        sheetsSynced: sheetsResult.synced,
        message: "Profile updated successfully.",
      });
    }

    // 0G. GET /api/sheets/status - Real Google Sheets configuration & connection check
    if (pathname === "/api/sheets/status" && method === "GET") {
      const status = await testSheetsConnection();
      return jsonResponse({
        ...status,
        schemaTabs: Object.keys(SHEET_SCHEMA),
      });
    }

    // 0H. POST /api/sheets/init - Create missing tabs & headers safely (Admin only)
    if (pathname === "/api/sheets/init" && method === "POST") {
      const user = getAuthenticatedUser(request);
      if (user.role !== "admin") {
        return errorResponse(
          "Forbidden: Only administrators can initialize spreadsheet schema.",
          403,
        );
      }
      const result = await ensureSpreadsheetSchema(true);
      return jsonResponse({ success: true, ...result });
    }

    // 0I. Generic modular metadata repository endpoints: /api/cms/:tab
    const cmsTabMatch = pathname.match(/^\/api\/cms\/([A-Za-z]+)(?:\/([^/]+))?$/);
    if (cmsTabMatch) {
      const tabParam = cmsTabMatch[1] as SheetTabName | undefined;
      const recordId = cmsTabMatch[2];
      if (!tabParam || !(tabParam in SHEET_SCHEMA)) {
        return errorResponse(`Unknown CMS tab: ${tabParam}`, 404);
      }

      const idColumns: Record<SheetTabName, string> = {
        Users: "user_id",
        Videos: "video_id",
        Submissions: "submission_id",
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
        const user = getAuthenticatedUser(request);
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
        const user = getAuthenticatedUser(request);
        if (user.role === "viewer") {
          return errorResponse("Forbidden: Viewers cannot create metadata records.", 403);
        }
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body) return errorResponse("Invalid JSON payload", 400);

        const needsOwner =
          tabParam === "Channels" || tabParam === "Groups" || tabParam === "Folders";

        const payload: Record<string, unknown> = {
          ...body,
          ...(needsOwner ? { owner_id: user.id } : {}),
          [idCol]:
            typeof body[idCol] === "string" && body[idCol]
              ? body[idCol]
              : generateUniqueId(tabParam.toLowerCase().slice(0, 3)),
          created_at: body["created_at"] || new Date().toISOString(),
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
        const user = getAuthenticatedUser(request);
        if (user.role === "viewer") {
          return errorResponse("Forbidden: Viewers cannot update metadata records.", 403);
        }
        const existingList = await metadataRepository.list(tabParam);
        const existing = existingList.find((r) => r[idCol] === recordId);
        if (!existing) return errorResponse("Record not found", 404);

        const ownerBased =
          tabParam === "Channels" || tabParam === "Groups" || tabParam === "Folders";
        if (ownerBased && user.role !== "admin" && existing["owner_id"] !== user.id) {
          return errorResponse("Forbidden: You do not have permission to edit this item.", 403);
        }

        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body) return errorResponse("Invalid JSON payload", 400);

        const updated = await metadataRepository.update(tabParam, idCol, recordId, body);
        if (!updated) return errorResponse("Record not found", 404);
        return jsonResponse({ success: true, record: updated });
      }

      if (method === "DELETE" && recordId) {
        const user = getAuthenticatedUser(request);
        if (user.role === "viewer") {
          return errorResponse("Forbidden: Viewers cannot delete metadata records.", 403);
        }

        const existingList = await metadataRepository.list(tabParam);
        const existing = existingList.find((r) => r[idCol] === recordId);
        if (!existing) return errorResponse("Record not found", 404);

        const ownerBased =
          tabParam === "Channels" || tabParam === "Groups" || tabParam === "Folders";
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

      const allRegistered = listRegisteredUsers();
      const studentUsers = allRegistered.filter(
        (u) =>
          !["super_admin", "admin", "reviewer", "moderator"].includes(u.role) &&
          u.userCategory !== "super_admin" &&
          u.userCategory !== "reviewer",
      );
      const allVideos = listVideos();

      const studentSummaries = studentUsers.map((student) => {
        const studentVideos = allVideos.filter(
          (v) => v.ownerId === student.id || v.author?.id === student.id,
        );

        const assignmentsMap: Record<
          string,
          {
            assignmentId: string;
            assignmentTitle: string;
            status: "Submitted" | "Completed" | "Processing" | "Failed" | "Pending";
            videoId?: string;
            cmsUrl?: string;
            cmsMediaId?: string;
            cmsMediaUrl?: string;
            thumbnailUrl?: string;
            submissionMethod?: "recorded" | "uploaded";
            playbackUrl?: string;
            durationSec?: number;
            createdAt?: string;
            transcriptionStatus?: string;
            speechAnalytics?: VideoRecord["speechAnalytics"];
          }
        > = {};

        let completedCount = 0;
        for (const a of SCREENING_ASSIGNMENTS) {
          const matched =
            studentVideos.find((v) => v.assignmentId === a.id) ||
            studentVideos.find(
              (v) =>
                !v.assignmentId &&
                (v.title.toLowerCase().includes(a.title.toLowerCase()) ||
                  v.category.toLowerCase() === a.title.toLowerCase()),
            );
          if (!matched) {
            assignmentsMap[a.id] = {
              assignmentId: a.id,
              assignmentTitle: a.title,
              status: "Pending",
            };
          } else {
            const vStat = (matched.status || "Published").toLowerCase();
            const cmsStatus = matched.cmsSyncStatus || "pending";
            const status: "Submitted" | "Completed" | "Processing" | "Failed" | "Pending" =
              vStat === "failed" ||
              vStat === "rejected" ||
              cmsStatus === "failed" ||
              cmsStatus === "not_configured" ||
              (cmsStatus === "synced" && !matched.cmsMediaId)
                ? "Failed"
                : cmsStatus === "pending" || vStat === "processing" || vStat === "uploading"
                  ? "Processing"
                  : cmsStatus === "synced" && matched.cmsMediaId
                    ? "Completed"
                    : "Submitted";
            if (status === "Completed") completedCount++;
            const token = generateSignedPlaybackToken(matched.id);
            assignmentsMap[a.id] = {
              assignmentId: a.id,
              assignmentTitle: a.title,
              status,
              videoId: matched.id,
              cmsUrl: matched.cmsUrl || `/videos/${matched.id}`,
              ...(matched.cmsMediaId ? { cmsMediaId: matched.cmsMediaId } : {}),
              ...(matched.cmsMediaUrl ? { cmsMediaUrl: matched.cmsMediaUrl } : {}),
              ...(matched.thumbnailUrl ? { thumbnailUrl: matched.thumbnailUrl } : {}),
              ...(matched.submissionMethod ? { submissionMethod: matched.submissionMethod } : {}),
              playbackUrl: `/api/videos/${matched.id}/playback?token=${token}`,
              durationSec: matched.durationSec,
              createdAt: matched.createdAt,
              transcriptionStatus: matched.transcriptionStatus || "Not Started",
              speechAnalytics:
                matched.speechAnalytics ||
                (matched.transcript?.length
                  ? calculateSpeechAnalytics(matched.transcript, matched.durationSec || 0)
                  : undefined),
            };
          }
        }

        const hasAssessmentActivity = studentVideos.some((video) =>
          SCREENING_ASSIGNMENTS.some((assignment) => video.assignmentId === assignment.id),
        );
        const overallStatus =
          completedCount === SCREENING_ASSIGNMENTS.length
            ? "Completed"
            : hasAssessmentActivity
              ? "In Progress"
              : "Pending";

        return {
          id: student.id,
          name: student.name,
          email: student.email,
          phone: student.phone,
          organization: student.organization,
          designation: student.designation,
          accountStatus: student.accountStatus,
          createdAt: student.createdAt,
          completedCount,
          totalAssignments: SCREENING_ASSIGNMENTS.length,
          overallStatus,
          assignments: assignmentsMap,
        };
      });

      const studentVideosAll = allVideos
        .filter((v) => !v.isSample)
        .map((v) => {
          const token = generateSignedPlaybackToken(v.id);
          return {
            ...v,
            cmsUrl: v.cmsUrl || `/videos/${v.id}`,
            playbackUrl: `/api/videos/${v.id}/playback?token=${token}`,
            speechAnalytics:
              v.speechAnalytics ||
              (v.transcript?.length
                ? calculateSpeechAnalytics(v.transcript, v.durationSec || 0)
                : undefined),
          };
        });

      const totalStudents = studentSummaries.length;
      const totalExpectedSubmissions = totalStudents * SCREENING_ASSIGNMENTS.length;
      const completedAssignments = studentSummaries.reduce((acc, s) => acc + s.completedCount, 0);
      const completedStudents = studentSummaries.filter(
        (s) => s.completedCount === SCREENING_ASSIGNMENTS.length,
      ).length;
      const processingVideos = studentVideosAll.filter(
        (v) =>
          (v.status || "").toLowerCase() === "processing" ||
          v.transcriptionStatus === "Processing" ||
          v.transcriptionStatus === "Queued",
      ).length;
      const failedSubmissions = studentVideosAll.filter(
        (v) =>
          ["failed", "rejected"].includes((v.status || "").toLowerCase()) ||
          v.cmsSyncStatus === "failed" ||
          v.cmsSyncStatus === "not_configured" ||
          (v.cmsSyncStatus === "synced" && !v.cmsMediaId) ||
          v.transcriptionStatus === "Failed",
      ).length;

      return jsonResponse({
        stats: {
          totalStudents,
          totalExpectedSubmissions,
          totalSubmissions: studentVideosAll.length,
          completedAssignments,
          completedStudents,
          pendingAssignments: Math.max(0, totalExpectedSubmissions - completedAssignments),
          processingVideos,
          failedSubmissions,
        },
        students: studentSummaries,
        videos: studentVideosAll,
      });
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
      const user = getAuthenticatedUser(request);
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;

      if (!body || !body["title"] || typeof body["title"] !== "string" || !body["title"].trim()) {
        return errorResponse("Video title is required and cannot be empty", 400);
      }

      const id =
        typeof body["id"] === "string"
          ? body["id"]
          : `rec-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const status: VideoStatus =
        typeof body["status"] === "string" ? (body["status"] as VideoStatus) : "Published";
      const visibility: VideoVisibility =
        typeof body["visibility"] === "string" ? (body["visibility"] as VideoVisibility) : "public";

      const newRecord: VideoRecord = {
        id,
        title: (body["title"] as string).trim(),
        description: typeof body["description"] === "string" ? body["description"].trim() : "",
        ownerId: user.id,
        ...(user.organizationId ? { organizationId: user.organizationId } : {}),
        author: user,
        originalFilename:
          typeof body["originalFilename"] === "string" ? body["originalFilename"] : `${id}.webm`,
        storageKey: typeof body["storageKey"] === "string" ? body["storageKey"] : `${id}.webm`,
        fileSize: typeof body["fileSize"] === "number" ? body["fileSize"] : 0,
        mimeType: typeof body["mimeType"] === "string" ? body["mimeType"] : "video/webm",
        durationSec: typeof body["durationSec"] === "number" ? body["durationSec"] : 0,
        thumbnailUrl: typeof body["thumbnailUrl"] === "string" ? body["thumbnailUrl"] : undefined,
        hue: typeof body["hue"] === "number" ? body["hue"] : Math.floor(Math.random() * 360),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status,
        moderationStatus: status === "Needs Review" ? "Pending" : "Approved",
        visibility,
        views: 0,
        favorite: false,
        shared: visibility !== "private",
        isSample: false,
        category: typeof body["category"] === "string" ? body["category"] : "General",
        tags: Array.isArray(body["tags"]) ? (body["tags"] as string[]) : ["Recording"],
        chapters: Array.isArray(body["chapters"])
          ? (body["chapters"] as { time: number; title: string }[])
          : [],
        transcript: Array.isArray(body["transcript"])
          ? (body["transcript"] as { time: number; text: string }[])
          : [],
        comments: [],
      };

      createVideo(newRecord);
      return jsonResponse({ video: newRecord, success: true }, 201);
    }

    // 4. POST /api/videos/upload - Upload video file with actual binary persistence
    if (pathname === "/api/videos/upload" && method === "POST") {
      const user = getAuthenticatedUser(request);

      let formData: FormData;
      try {
        formData = await request.formData();
      } catch (err) {
        return errorResponse("Invalid multipart/form-data payload", 400);
      }

      const file = formData.get("file");
      if (!file || typeof file === "string") {
        return errorResponse("No video file was uploaded. Field 'file' is required.", 400);
      }

      const fileObj = file as File;
      const originalFilename = fileObj.name || "video.webm";
      const mimeType = fileObj.type || "video/webm";
      const fileSize = fileObj.size;

      // Validate file size limit
      if (fileSize > MAX_VIDEO_FILE_SIZE) {
        return errorResponse(
          `File size exceeds maximum limit of ${Math.round(MAX_VIDEO_FILE_SIZE / (1024 * 1024))} MB.`,
          413,
        );
      }

      // Validate MIME type
      const isMimeAllowed = Array.from(ALLOWED_MIME_TYPES).some((t) => {
        const prefix = t.split(";")[0];
        return prefix ? mimeType.startsWith(prefix) : false;
      });
      if (!isMimeAllowed && !mimeType.startsWith("video/")) {
        return errorResponse(
          `Invalid file format: '${mimeType}'. Supported video formats include WebM, MP4, QuickTime (MOV), and MKV.`,
          415,
        );
      }

      // Read binary buffer
      const arrayBuffer = await fileObj.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      // Extract metadata fields from form data
      const title =
        (formData.get("title") as string)?.trim() || originalFilename.replace(/\.[^/.]+$/, "");
      const description =
        (formData.get("description") as string)?.trim() || "Uploaded to TRUSTGRID";
      const category = (formData.get("category") as string)?.trim() || "Screening Assignment";
      const rawAssignmentId = (formData.get("assignmentId") as string)?.trim() || undefined;
      const matchedAssignment = getAssignmentById(rawAssignmentId);
      if (rawAssignmentId && !matchedAssignment) {
        return errorResponse("The selected assessment topic is invalid.", 400);
      }
      if (matchedAssignment) {
        if (formData.get("consent") !== "true") {
          return errorResponse("Student consent is required before assessment video storage.", 400);
        }
        const existingAssignment = listVideos().find(
          (video) =>
            video.ownerId === user.id &&
            video.assignmentId === matchedAssignment.id &&
            !["Failed", "Rejected"].includes(video.status),
        );
        if (existingAssignment) {
          return errorResponse(
            "A video already exists for this assessment. Use the existing submission's retry or re-upload flow instead.",
            409,
          );
        }
      }
      const assignmentId = matchedAssignment?.id || rawAssignmentId;
      const assignmentTitle =
        (formData.get("assignmentTitle") as string)?.trim() ||
        matchedAssignment?.title ||
        undefined;
      const submissionMethod =
        formData.get("submissionMethod") === "recorded" ? "recorded" : "uploaded";
      const durationSec = Number(formData.get("durationSec") || 0);
      if (
        matchedAssignment &&
        (!Number.isFinite(durationSec) ||
          durationSec < matchedAssignment.minDurationSec ||
          durationSec > matchedAssignment.maxDurationSec)
      ) {
        return errorResponse(
          `Assessment videos must be between ${matchedAssignment.minDurationSec} and ${matchedAssignment.maxDurationSec} seconds.`,
          400,
        );
      }
      if (matchedAssignment) {
        const validation = validateVideoSubmissionFile({
          filename: originalFilename,
          mimeType,
          fileSize,
          durationSec,
          minDurationSec: matchedAssignment.minDurationSec,
          maxDurationSec: matchedAssignment.maxDurationSec,
          headerBytes: buffer.subarray(0, 16),
        });
        if (!validation.valid) {
          return errorResponse(
            Object.values(validation.errors)[0] || "Assessment video validation failed.",
            400,
          );
        }
      }
      const visibility = matchedAssignment
        ? "private"
        : (((formData.get("visibility") as string) || "public") as VideoVisibility);
      const status = ((formData.get("status") as string) || "Published") as VideoStatus;
      const requestedLanguage =
        (formData.get("language") as string)?.trim() ||
        (formData.get("transcriptionLanguage") as string)?.trim() ||
        getDefaultTranscriptionLanguage();
      const autoTranscribe = (formData.get("autoTranscribe") as string) !== "false";

      const videoId = `vid-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const fileExt = pathExt(originalFilename) || (mimeType.includes("mp4") ? "mp4" : "webm");
      const storageKey = `${videoId}.${fileExt}`;

      // Persist to private object storage
      await saveVideoFile(storageKey, buffer);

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
        durationSec: durationSec > 0 ? durationSec : 30, // Default duration if not measured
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

      createVideo(record);
      const subRecord = createSubmissionRecord({
        submissionId: record.id,
        video: record,
        initialStatus: "Submitted",
      });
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
      const cmsResult = record.assignmentId
        ? await syncWordPressSubmission(record, { fileBuffer: buffer })
        : null;
      const missingMedia = Boolean(cmsResult?.synced && !cmsResult.cmsMediaId);
      const cmsError = missingMedia
        ? "CMS metadata was created, but the CMS did not return a video media ID. Assessment completion requires a video asset in the CMS."
        : cmsResult?.reason;
      if (cmsResult?.synced && cmsResult.cmsEntryId && cmsResult.cmsUrl && cmsResult.cmsMediaId) {
        record =
          updateVideo(record.id, {
            cmsEntryId: cmsResult.cmsEntryId,
            cmsUrl: cmsResult.cmsUrl,
            cmsMediaId: cmsResult.cmsMediaId,
            cmsMediaUrl: cmsResult.cmsMediaUrl,
            cmsSyncStatus: "synced",
          }) || record;
        updateSubmissionCmsStatus(subRecord.submissionId, {
          cmsSyncStatus: "synced",
          cmsEntryId: cmsResult.cmsEntryId,
          cmsUrl: cmsResult.cmsUrl,
          cmsMediaId: cmsResult.cmsMediaId,
          cmsMediaUrl: cmsResult.cmsMediaUrl,
          transitionToPendingReview: true,
        });
      } else {
        const cmsSyncStatus = missingMedia
          ? "failed"
          : cmsResult === null || (cmsResult.reason || "").includes("not configured")
            ? "not_configured"
            : "failed";
        record =
          updateVideo(record.id, {
            ...(cmsResult?.cmsEntryId ? { cmsEntryId: cmsResult.cmsEntryId } : {}),
            ...(cmsResult?.cmsUrl ? { cmsUrl: cmsResult.cmsUrl } : {}),
            cmsSyncStatus,
            ...(cmsError ? { cmsSyncError: cmsError } : {}),
          }) || record;
        updateSubmissionCmsStatus(subRecord.submissionId, {
          cmsSyncStatus,
          cmsSyncError: cmsError,
          ...(cmsResult?.cmsEntryId ? { cmsEntryId: cmsResult.cmsEntryId } : {}),
          ...(cmsResult?.cmsUrl ? { cmsUrl: cmsResult.cmsUrl } : {}),
          transitionToPendingReview: true,
        });
      }
      const sheetsResult = await syncVideoToGoogleSheets("upload", toSheetVideoPayload(record));
      if (autoTranscribe) {
        enqueueTranscriptionJob(videoId, { language: requestedLanguage });
      }
      if (record.assignmentId) {
        const origin = new URL(request.url).origin;
        void notifyOnSubmissionCreated(subRecord, origin).catch(() => {});
        if (cmsResult?.synced && cmsResult.cmsUrl && cmsResult.cmsMediaId) {
          void notifyOnCmsLinkGenerated(subRecord, origin).catch(() => {});
        }
      }

      const playbackToken = generateSignedPlaybackToken(videoId);
      const playbackUrl = `/api/videos/${videoId}/playback?token=${playbackToken}`;

      return jsonResponse(
        {
          success: true,
          video: record,
          playbackUrl,
          sheetsSynced: sheetsResult.synced,
          cmsSynced: Boolean(cmsResult?.synced && cmsResult.cmsMediaId),
          ...(cmsError ? { cmsSyncError: cmsError } : {}),
          message:
            cmsResult?.synced && cmsResult.cmsMediaId
              ? "Video uploaded to the CMS and processed successfully."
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
      const ff = await isFfmpegAvailable();
      return jsonResponse({ ffmpegAvailable: ff.available });
    }

    if (pathname === "/api/editor/process" && method === "POST") {
      const user = getAuthenticatedUser(request);
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body["videoId"] !== "string") {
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
              ...(typeof body["title"] === "string" ? { title: body["title"] } : {}),
            },
        user,
      );
      return jsonResponse(result, result.processed ? 200 : 200);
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

        // Increment views in background if start of video
        const range = request.headers.get("range");
        if (!range || range.startsWith("bytes=0-")) {
          updateVideo(videoId, { views: (video.views || 0) + 1 });
        }

        // If file exists in storage, stream it
        if (videoFileExists(video.storageKey)) {
          return streamVideoFile(video.storageKey, video.mimeType, range);
        }

        // If it's a sample video or in-memory blob not yet written to disk, notify
        return errorResponse("No media binary file available on storage for this entry.", 404);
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
        if (video.isSample || !videoFileExists(video.storageKey)) {
          return errorResponse(
            "Cannot transcribe: no stored media file exists for this video.",
            400,
          );
        }
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const language =
          typeof body["language"] === "string" && body["language"].trim()
            ? body["language"].trim()
            : video.transcriptionLanguage || getDefaultTranscriptionLanguage();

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
        return jsonResponse({ video, playbackUrl });
      }

      // Main route: PATCH /api/videos/:id - Update Video Metadata
      if (!subAction && method === "PATCH") {
        const user = getAuthenticatedUser(request);
        if (!canEditVideo(user, video)) {
          return errorResponse("Forbidden: You do not have permission to edit this video.", 403);
        }

        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body) return errorResponse("Invalid JSON payload", 400);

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
        if (body["title"] !== undefined) patchData.title = String(body["title"]).trim();
        if (body["description"] !== undefined)
          patchData.description = String(body["description"]).trim();
        if (typeof body["visibility"] === "string")
          patchData.visibility = body["visibility"] as VideoVisibility;
        if (typeof body["category"] === "string") patchData.category = body["category"];
        if (Array.isArray(body["tags"])) patchData.tags = body["tags"] as string[];
        if (body["folderId"] !== undefined) {
          patchData.folderId =
            typeof body["folderId"] === "string" && body["folderId"] ? body["folderId"] : undefined;
        }
        if (Array.isArray(body["channelIds"])) {
          patchData.channelIds = body["channelIds"] as string[];
        }
        if (Array.isArray(body["groupIds"])) {
          patchData.groupIds = body["groupIds"] as string[];
        }
        if (typeof body["hue"] === "number") patchData.hue = body["hue"];
        if (typeof body["status"] === "string") patchData.status = body["status"] as VideoStatus;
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
          patchData.reviewComments = body["reviewComments"].trim();
        }
        if (typeof body["rejectionReason"] === "string") {
          if (body["rejectionReason"].length > 2000) {
            return errorResponse("Rejection reason must be 2,000 characters or fewer.", 400);
          }
          patchData.rejectionReason = body["rejectionReason"].trim();
        }
        if (typeof body["favorite"] === "boolean") patchData.favorite = body["favorite"];
        if (typeof body["shared"] === "boolean") patchData.shared = body["shared"];
        if (typeof body["durationSec"] === "number") patchData.durationSec = body["durationSec"];

        let updated = updateVideo(videoId, patchData);
        let cmsResult: Awaited<ReturnType<typeof syncWordPressSubmission>> | null = null;
        if (updated) {
          if (updated.assignmentId && updated.cmsEntryId) {
            cmsResult = await syncWordPressSubmission(updated);
            if (cmsResult.synced && cmsResult.cmsUrl) {
              updated =
                updateVideo(videoId, {
                  cmsEntryId: cmsResult.cmsEntryId || updated.cmsEntryId,
                  cmsUrl: cmsResult.cmsUrl,
                }) || updated;
            }
          }
          await syncVideoToGoogleSheets("update", toSheetVideoPayload(updated));
        }

        return jsonResponse({
          video: updated,
          success: true,
          cmsSynced: cmsResult?.synced ?? null,
          ...(cmsResult && !cmsResult.synced ? { cmsSyncError: cmsResult.reason } : {}),
        });
      }

      // Main route: DELETE /api/videos/:id - Delete Video
      if (!subAction && method === "DELETE") {
        const user = getAuthenticatedUser(request);
        if (!canDeleteVideo(user, video)) {
          return errorResponse("Forbidden: You do not have permission to delete this video.", 403);
        }

        // Delete physical file
        if (video.storageKey) {
          await deleteVideoFile(video.storageKey);
        }

        const deleted = deleteVideo(videoId);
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
          await syncVideoToGoogleSheets("delete", toSheetVideoPayload(video));
        }
        return jsonResponse({ success: deleted, id: videoId });
      }
    }

    return errorResponse(`Endpoint not found: ${method} ${pathname}`, 404);
  } catch (err) {
    if (err instanceof AuthenticationRequiredError) {
      return errorResponse("Authentication required.", 401);
    }
    if (err instanceof ForbiddenError) {
      return errorResponse(err.message || "Forbidden: Insufficient permissions.", 403);
    }
    if (err instanceof SessionConfigurationError) {
      return errorResponse(
        "Production session authentication is not configured. Set SESSION_SECRET to a random value of at least 32 characters.",
        503,
      );
    }
    console.error("API error:", err);
    return errorResponse(err instanceof Error ? err.message : "Internal Server Error", 500);
  }
}

function pathExt(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx > 0 ? filename.substring(idx + 1).toLowerCase() : "";
}
