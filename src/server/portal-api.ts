import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { SCREENING_ASSIGNMENTS, getAssignmentById } from "../lib/assignments";
import {
  normalizePhoneDigits,
  validateAcademicYear,
  validateApplicationNumber,
  validateEmail,
  validateFullName,
  validatePhone,
  validateSemester,
  validateVideoSubmissionFile,
} from "../lib/validation";
import { writeAuditLog, queryAuditLogs, formatAuditLogsCsv } from "./audit-logs";
import {
  clearAdminSessionCookieHeader,
  clearSessionCookieHeader,
  createAdminSessionCookieHeader,
  createSessionCookieHeader,
  ForbiddenError,
  getAdminSessionProfile,
  getOptionalAuthenticatedUser,
  getSessionUserProfile,
  isAdminOrReviewerRole,
  KNOWN_USERS,
  requireAdminPortalUser,
  requireStudentPortalUser,
} from "./auth";
import { createVideo, getVideoById, updateVideo } from "./db";
import {
  listNotificationsForUser,
  markAllNotificationsReadForUser,
  markNotificationReadForUser,
  notifyOnAssessmentCompleted,
  notifyOnCmsLinkGenerated,
  notifyOnReviewCompleted,
  notifyOnSubmissionCreated,
  subscribeToNotifications,
} from "./notifications";
import {
  generateDailyStatusReport,
  listDailyReports,
  renderDailyReportPdf,
  buildDailyStatusMetrics,
} from "./reports";
import {
  checkRateLimit,
  createCsrfCookieHeader,
  createCsrfToken,
  extractClientIp,
  sanitizePlainText,
} from "./security";
import {
  buildSheetVideoPayload,
  clearUsersInGoogleSheets,
  ensureSpreadsheetSchema,
  querySheetsViaAppsScript,
  syncUserToGoogleSheets,
  syncVideoToGoogleSheets,
  testSheetsConnection,
} from "./sheets";
import {
  generateSignedPlaybackToken,
  getVideoStoragePath,
  saveVideoFile,
  videoFileExists,
} from "./storage";
import {
  applyReviewAction,
  computeAdminDashboardStats,
  computeAnalyticsDashboardData,
  createSubmissionRecord,
  getSubmissionById,
  resubmitSubmissionVideo,
  sanitizeSubmissionForStudent,
  searchAndFilterSubmissions,
  updateSubmissionCmsStatus,
  type ReviewActionInput,
} from "./submissions";
import { enqueueTranscriptionJob, getDefaultTranscriptionLanguage } from "./transcription";
import type { EnterpriseRole, VideoRecord } from "./types";
import {
  clearRegisteredUsers,
  createRegisteredUser,
  deleteRegisteredUser,
  findUserByEmail,
  findUserById,
  getEffectivePortalRole,
  listRegisteredUsers,
  toSafeUser,
  updateRegisteredUser,
  verifyPassword,
} from "./users";
import {
  ensureStudentWordPressPage,
  syncWordPressSubmission,
  testWordPressConnection,
} from "./wordpress";

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function err(message: string, status = 400): Response {
  return json({ error: message, success: false }, status);
}

function pathExt(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx > 0 ? filename.substring(idx + 1).toLowerCase() : "";
}

function getAppOrigin(request: Request): string {
  const configured = process.env["APPLICATION_BASE_URL"]?.trim();
  if (configured) return configured.replace(/\/$/, "");
  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

function hasDuplicateStudentPhone(phone: string, excludeUserId?: string): boolean {
  const targetKey = normalizePhoneDigits(phone);
  if (!targetKey) return false;
  return listRegisteredUsers().some((student) => {
    if (student.role !== "student" || (excludeUserId && student.id === excludeUserId)) return false;
    const saved = validatePhone(student.phone);
    return saved.valid && normalizePhoneDigits(saved.normalized) === targetKey;
  });
}

function findStudentByIdentifier(identifier: string) {
  const trimmed = (identifier || "").trim();
  if (!trimmed) return null;
  if (trimmed.includes("@")) {
    const emailCheck = validateEmail(trimmed);
    return emailCheck.valid ? findUserByEmail(emailCheck.normalized) : null;
  }
  const phoneKey = normalizePhoneDigits(trimmed);
  if (phoneKey.replace(/\D/g, "").length < 7) return null;
  const matched =
    listRegisteredUsers().find((u) => {
      const portalRole = getEffectivePortalRole(u);
      return portalRole === "student" && normalizePhoneDigits(u.phone || "") === phoneKey;
    }) || null;
  return matched ? findUserByEmail(matched.email) : null;
}

function sanitizeThumbnailDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 180_000) return undefined;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)
    ? trimmed
    : undefined;
}

function sanitizeUserForStudent<T extends object>(
  user: T,
): Omit<T, "wordpressPageId" | "wordpressPageUrl" | "cmsSyncStatus"> {
  const {
    wordpressPageId: _wpId,
    wordpressPageUrl: _wpUrl,
    cmsSyncStatus: _wpStatus,
    ...publicStudentFields
  } = user as T & {
    wordpressPageId?: string | undefined;
    wordpressPageUrl?: string | undefined;
    cmsSyncStatus?: string | undefined;
  };
  return publicStudentFields;
}

async function maybeSendAssessmentThankYou(
  student: { id: string; name: string; email: string },
  appOrigin: string,
): Promise<void> {
  const studentSubmissions = searchAndFilterSubmissions({ studentId: student.id });
  const allCompleted = SCREENING_ASSIGNMENTS.every((assignment) =>
    studentSubmissions.some(
      (s) =>
        s.assignmentId === assignment.id && s.cmsSyncStatus === "synced" && Boolean(s.cmsMediaId),
    ),
  );
  if (!allCompleted) return;
  await notifyOnAssessmentCompleted({
    studentId: student.id,
    studentName: student.name,
    studentEmail: student.email,
    totalAssignments: SCREENING_ASSIGNMENTS.length,
    appBaseUrl: appOrigin,
  }).catch(() => {});
}

export async function handlePortalApiRequest(
  request: Request,
  url: URL,
  method: string,
): Promise<Response | null> {
  const pathname = url.pathname;
  const ipAddress = extractClientIp(request);

  // =========================================================================
  // 0. CSRF Token Issuance
  // =========================================================================
  if (pathname === "/api/csrf" && method === "GET") {
    const token = createCsrfToken();
    return json({ csrfToken: token }, 200, {
      "Set-Cookie": createCsrfCookieHeader(token, request),
    });
  }

  // =========================================================================
  // 1. Real-Time Notification Stream (SSE)
  // =========================================================================
  if (pathname === "/api/notifications/stream" && method === "GET") {
    const user = getOptionalAuthenticatedUser(request);
    if (!user) return err("Authentication required for real-time notifications.", 401);
    const portalRole = getEffectivePortalRole(user);

    const encoder = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream({
      start(controller) {
        const sendEvent = (eventName: string, payload: unknown) => {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`),
          );
        };
        sendEvent("connected", { ok: true, role: portalRole });

        const unsubscribe = subscribeToNotifications((notif) => {
          const matches =
            portalRole === "student"
              ? notif.targetRoles.includes("student") &&
                (notif.recipientUserId === user.id ||
                  notif.recipientEmail?.toLowerCase() === user.email.toLowerCase())
              : notif.targetRoles.includes(portalRole);
          if (matches) {
            sendEvent("notification", notif);
          }
        });

        const keepAlive = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": keep-alive\n\n"));
          } catch {
            // stream closed
          }
        }, 25_000);

        cleanup = () => {
          clearInterval(keepAlive);
          unsubscribe();
        };
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }

  // =========================================================================
  // 2. STUDENT PORTAL CHECK-IN, AUTH & PROFILE (/api/student/*)
  // =========================================================================
  if (pathname === "/api/student/session/start" && method === "POST") {
    const rl = checkRateLimit(request, "student_checkin", 40, 60_000);
    if (!rl.allowed) {
      return err("Too many check-in attempts. Please wait a moment.", 429);
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid request payload.", 400);

    const credentialEmail = validateEmail(String(body["email"] || ""));
    const credentialPassword = typeof body["password"] === "string" ? body["password"] : "";
    const credentialUser = findUserByEmail(credentialEmail.normalized);
    if (
      !credentialEmail.valid ||
      !credentialPassword ||
      !credentialUser ||
      !verifyPassword(credentialPassword, credentialUser.passwordHash)
    ) {
      return err("A valid student email and password are required to start a session.", 401);
    }

    const nameRes = validateFullName(String(body["name"] || ""));
    const emailRes = validateEmail(String(body["email"] || ""));
    const phoneRes = validatePhone(String(body["phone"] || ""));
    const yearRes = validateAcademicYear(String(body["year"] || ""));
    const semesterRes = validateSemester(String(body["semester"] || ""));
    const rawAppNum = sanitizePlainText(body["applicationNumber"], 32).toUpperCase();

    const fieldErrors: Record<string, string> = {};
    if (!nameRes.valid && nameRes.error) fieldErrors["name"] = nameRes.error;
    if (!emailRes.valid && emailRes.error) fieldErrors["email"] = emailRes.error;
    if (!phoneRes.valid && phoneRes.error) fieldErrors["phone"] = phoneRes.error;
    if (!yearRes.valid && yearRes.error) fieldErrors["year"] = yearRes.error;
    if (!semesterRes.valid && semesterRes.error) fieldErrors["semester"] = semesterRes.error;
    if (rawAppNum) {
      const appCheck = validateApplicationNumber(rawAppNum);
      if (!appCheck.valid && appCheck.error) fieldErrors["applicationNumber"] = appCheck.error;
    }

    if (Object.keys(fieldErrors).length > 0) {
      const firstError =
        Object.values(fieldErrors)[0] || "Please fill in all required student details.";
      return json({ success: false, error: firstError, fieldErrors }, 400);
    }

    if (credentialEmail.normalized !== emailRes.normalized) {
      return err("Sign-in email did not match the requested student profile.", 401);
    }

    const existing = credentialUser;
    if (hasDuplicateStudentPhone(phoneRes.normalized, existing.id)) {
      return err("A student account with this phone number is already registered.", 409);
    }

    if (existing && isAdminOrReviewerRole(existing)) {
      return err(
        "Administrator accounts must sign in through the dedicated Admin Portal at /admin/login.",
        403,
      );
    }
    if (existing && existing.accountStatus === "suspended") {
      return err("This student account has been suspended. Please contact support.", 403);
    }

    const generatedAppNumber =
      rawAppNum || existing?.applicationNumber || `STU-${Date.now().toString().slice(-6)}`;

    let safeUser: ReturnType<typeof createRegisteredUser>;
    let syncAction: "register" | "update_profile" = "register";

    if (existing) {
      syncAction = "update_profile";
      safeUser = updateRegisteredUser(existing.id, {
        name: nameRes.normalized,
        phone: phoneRes.normalized,
        year: yearRes.normalized,
        semester: semesterRes.normalized,
        applicationNumber: generatedAppNumber,
        ...(typeof body["organization"] === "string" && body["organization"].trim()
          ? { organization: sanitizePlainText(body["organization"], 120) }
          : {}),
      }) || { ...existing, name: nameRes.normalized, phone: phoneRes.normalized };
    } else {
      safeUser = createRegisteredUser({
        name: nameRes.normalized,
        email: emailRes.normalized,
        phone: phoneRes.normalized,
        year: yearRes.normalized,
        semester: semesterRes.normalized,
        applicationNumber: generatedAppNumber,
        organization: sanitizePlainText(body["organization"], 120) || "Student Candidate",
        designation: `${yearRes.normalized} · ${semesterRes.normalized}`,
        password: crypto.randomBytes(24).toString("hex"),
        role: "student",
        userCategory: "student",
      });
    }

    const sheetsRes = await syncUserToGoogleSheets(syncAction, safeUser);
    writeAuditLog({
      userId: safeUser.id,
      userName: safeUser.name,
      userEmail: safeUser.email,
      userRole: "student",
      ipAddress,
      action: "student.checkin",
      result: "success",
      entityType: "Users",
      entityId: safeUser.id,
      details: `Authenticated student profile check-in (${yearRes.normalized}, ${semesterRes.normalized})`,
    });

    const cookie = createSessionCookieHeader(safeUser.id, "student", request);
    const csrfCookie = createCsrfCookieHeader(createCsrfToken(), request);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", csrfCookie);

    return new Response(
      JSON.stringify({
        success: true,
        user: { ...safeUser, portalRole: "student" },
        sheetsSynced: sheetsRes.synced,
        message: "Student session started successfully.",
      }),
      { status: 200, headers },
    );
  }

  if (pathname === "/api/student/auth/register" && method === "POST") {
    const rl = checkRateLimit(request, "student_register", 30, 60_000);
    if (!rl.allowed) {
      return err("Too many registration attempts. Please try again shortly.", 429);
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid request payload.", 400);

    const nameRes = validateFullName(String(body["name"] || ""));
    const emailRes = validateEmail(String(body["email"] || ""));
    const phoneRes = validatePhone(String(body["phone"] || ""));
    const applicationNumber =
      sanitizePlainText(body["applicationNumber"], 32).toUpperCase() ||
      `STU-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    const appRes = validateApplicationNumber(applicationNumber);
    const hasPasswordFields =
      Object.prototype.hasOwnProperty.call(body, "password") ||
      Object.prototype.hasOwnProperty.call(body, "confirmPassword");
    const password = typeof body["password"] === "string" ? body["password"] : "";
    const confirmPassword =
      typeof body["confirmPassword"] === "string" ? body["confirmPassword"] : "";

    const fieldErrors: Record<string, string> = {};
    if (!nameRes.valid && nameRes.error) fieldErrors["name"] = nameRes.error;
    if (!emailRes.valid && emailRes.error) fieldErrors["email"] = emailRes.error;
    if (!phoneRes.valid && phoneRes.error) fieldErrors["phone"] = phoneRes.error;
    if (!appRes.valid && appRes.error) fieldErrors["applicationNumber"] = appRes.error;
    if (hasPasswordFields) {
      if (password.length < 8) {
        fieldErrors["password"] = "Password must be at least 8 characters long.";
      }
      if (password !== confirmPassword) {
        fieldErrors["confirmPassword"] = "Password and confirmation password do not match.";
      }
    }

    if (Object.keys(fieldErrors).length > 0) {
      const firstError = Object.values(fieldErrors)[0] || "Validation failed.";
      return json({ success: false, error: firstError, fieldErrors }, 400);
    }

    if (findUserByEmail(emailRes.normalized)) {
      return err("An account with this email address is already registered. Please sign in.", 409);
    }
    if (hasDuplicateStudentPhone(phoneRes.normalized)) {
      return err(
        "A student account with this phone number is already registered. Please sign in.",
        409,
      );
    }

    const organization = sanitizePlainText(body["organization"], 120) || "Student Portal";
    const designation = sanitizePlainText(body["designation"], 80) || "Student";
    const effectivePassword = hasPasswordFields ? password : crypto.randomBytes(24).toString("hex");

    const safeUser = createRegisteredUser({
      name: nameRes.normalized,
      email: emailRes.normalized,
      phone: phoneRes.normalized,
      applicationNumber: appRes.normalized,
      organization,
      designation,
      password: effectivePassword,
      role: "student",
      userCategory: "student",
      authMode: hasPasswordFields ? "password" : "profile",
    });

    writeAuditLog({
      userId: safeUser.id,
      userName: safeUser.name,
      userEmail: safeUser.email,
      userRole: "student",
      ipAddress,
      action: "student.registered",
      result: "success",
      entityType: "Users",
      entityId: safeUser.id,
      details: `Registered student ${safeUser.email} (Application #${appRes.normalized})`,
    });

    const wpPageRes = await ensureStudentWordPressPage(safeUser, getAppOrigin(request)).catch(
      () => null,
    );
    const updatedUser = findUserById(safeUser.id);
    const persistedUser = updatedUser ? toSafeUser(updatedUser) : safeUser;
    const sheetsRes = await syncUserToGoogleSheets("register", persistedUser);
    const cookie = createSessionCookieHeader(safeUser.id, safeUser.role, request);
    const csrfCookie = createCsrfCookieHeader(createCsrfToken(), request);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", csrfCookie);

    if (wpPageRes?.synced && wpPageRes.cmsUrl) {
      writeAuditLog({
        userId: safeUser.id,
        userName: safeUser.name,
        userEmail: safeUser.email,
        userRole: "student",
        ipAddress,
        action: "cms.student_page_created",
        result: "success",
        entityType: "CMS",
        entityId: safeUser.id,
        details: `Created WordPress page ${wpPageRes.cmsEntryId || ""}: ${wpPageRes.cmsUrl}`,
      });
    }

    return new Response(
      JSON.stringify({
        success: true,
        user: { ...sanitizeUserForStudent(persistedUser), portalRole: "student" },
        sheetsSynced: sheetsRes.synced,
        message: "Student account registered successfully.",
      }),
      { status: 201, headers },
    );
  }

  if (pathname === "/api/student/auth/login" && method === "POST") {
    const rl = checkRateLimit(request, "student_login", 30, 60_000);
    if (!rl.allowed) {
      return err("Too many login attempts. Please wait a minute before retrying.", 429);
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid request payload.", 400);

    const rawIdentifier = String(body["identifier"] || body["email"] || body["phone"] || "").trim();
    const rawEmail = String(body["email"] || "")
      .trim()
      .toLowerCase();
    const rawPhone = String(body["phone"] || "").trim();
    const password = typeof body["password"] === "string" ? body["password"] : "";

    let existing: ReturnType<typeof findStudentByIdentifier> = null;

    if (password.length > 0) {
      if (!rawIdentifier) {
        return err("Email or phone number and password are required.", 400);
      }
      existing = findStudentByIdentifier(rawIdentifier);
      if (!existing || !verifyPassword(password, existing.passwordHash)) {
        writeAuditLog({
          userId: existing?.id || "anonymous",
          userName: existing?.name || "Unknown",
          userEmail: rawIdentifier.toLowerCase(),
          userRole: "student",
          ipAddress,
          action: "auth.login",
          result: "failure",
          entityType: "Session",
          entityId: rawIdentifier.toLowerCase(),
          details: "Student login failed due to invalid credentials.",
        });
        return err("Invalid credentials. Please check your phone/email and password.", 401);
      }
    } else {
      const emailCheck = validateEmail(rawEmail);
      const phoneCheck = validatePhone(rawPhone);
      if (!emailCheck.valid || !phoneCheck.valid) {
        return err("Please enter your registered email address and mobile number.", 400);
      }
      const matched = findUserByEmail(emailCheck.normalized);
      if (!matched) {
        writeAuditLog({
          userId: "anonymous",
          userName: "Unknown",
          userEmail: emailCheck.normalized,
          userRole: "student",
          ipAddress,
          action: "auth.login",
          result: "failure",
          entityType: "Session",
          entityId: emailCheck.normalized,
          details: "Student profile login failed: account not found.",
        });
        return err(
          "No student account found with this email and mobile number. Please create an account first.",
          401,
        );
      }
      if (isAdminOrReviewerRole(matched)) {
        writeAuditLog({
          userId: matched.id,
          userName: matched.name,
          userEmail: matched.email,
          userRole: matched.role,
          ipAddress,
          action: "auth.login",
          result: "denied",
          entityType: "Session",
          entityId: matched.id,
          details: "Admin/Reviewer attempted login via Student Portal; redirected to Admin Portal.",
        });
        return err(
          "Reviewer and Super Admin accounts must sign in through the dedicated Admin Portal at /admin/login.",
          403,
        );
      }
      if (matched.authMode !== "profile") {
        return err("Please enter your password to sign in to this student account.", 401);
      }
      if (normalizePhoneDigits(matched.phone) !== normalizePhoneDigits(phoneCheck.normalized)) {
        writeAuditLog({
          userId: matched.id,
          userName: matched.name,
          userEmail: matched.email,
          userRole: "student",
          ipAddress,
          action: "auth.login",
          result: "failure",
          entityType: "Session",
          entityId: matched.id,
          details: "Student profile login failed: mobile number mismatch.",
        });
        return err("Mobile number does not match the registered student account.", 401);
      }
      existing = matched;
    }

    if (isAdminOrReviewerRole(existing)) {
      writeAuditLog({
        userId: existing.id,
        userName: existing.name,
        userEmail: existing.email,
        userRole: existing.role,
        ipAddress,
        action: "auth.login",
        result: "denied",
        entityType: "Session",
        entityId: existing.id,
        details: "Admin/Reviewer attempted login via Student Portal; redirected to Admin Portal.",
      });
      return err(
        "Reviewer and Super Admin accounts must sign in through the dedicated Admin Portal at /admin/login.",
        403,
      );
    }

    if (existing.accountStatus === "suspended") {
      return err("Your student account has been suspended. Please contact program support.", 403);
    }

    const safeUser = toSafeUser(existing);
    writeAuditLog({
      userId: safeUser.id,
      userName: safeUser.name,
      userEmail: safeUser.email,
      userRole: "student",
      ipAddress,
      action: "auth.login",
      result: "success",
      entityType: "Session",
      entityId: safeUser.id,
      details: "Student signed in to Student Portal.",
    });

    const cookie = createSessionCookieHeader(safeUser.id, safeUser.role, request);
    const csrfCookie = createCsrfCookieHeader(createCsrfToken(), request);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", csrfCookie);

    return new Response(
      JSON.stringify({
        success: true,
        user: { ...sanitizeUserForStudent(safeUser), portalRole: "student" },
        message: "Signed in successfully.",
      }),
      { status: 200, headers },
    );
  }

  if (pathname === "/api/student/auth/logout" && method === "POST") {
    const profile = getSessionUserProfile(request);
    if (profile) {
      writeAuditLog({
        userId: profile.id,
        userName: profile.name,
        userEmail: profile.email,
        userRole: profile.role,
        ipAddress,
        action: "auth.logout",
        result: "success",
        entityType: "Session",
        entityId: profile.id,
        details: "Student signed out of Student Portal.",
      });
    }
    return json({ success: true, message: "Signed out successfully." }, 200, {
      "Set-Cookie": clearSessionCookieHeader(request),
    });
  }

  if (pathname === "/api/student/auth/demo" && method === "POST") {
    if (process.env["NODE_ENV"] === "production") {
      return err("Demo authentication is disabled in production.", 404);
    }
    const allUsers = listRegisteredUsers();
    const demoEmail = process.env["DEMO_STUDENT_EMAIL"]?.trim().toLowerCase();
    const matchedStudent = demoEmail ? findUserByEmail(demoEmail) : null;
    const safeStudent =
      (matchedStudent ? toSafeUser(matchedStudent) : null) ||
      allUsers.find((u) => getEffectivePortalRole(u) === "student") ||
      KNOWN_USERS["u-4"];
    if (!safeStudent) {
      return err("No demo student account configured.", 404);
    }
    const cookie = createSessionCookieHeader(safeStudent.id, "student", request);
    const csrfCookie = createCsrfCookieHeader(createCsrfToken(), request);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", csrfCookie);
    return new Response(
      JSON.stringify({
        success: true,
        user: { ...sanitizeUserForStudent(safeStudent), portalRole: "student" },
      }),
      { status: 200, headers },
    );
  }

  if (pathname === "/api/student/auth/me" && method === "GET") {
    const profile = getSessionUserProfile(request);
    if (!profile || isAdminOrReviewerRole(profile)) {
      return json({ authenticated: false, user: null }, 200);
    }
    return json(
      { authenticated: true, user: { ...sanitizeUserForStudent(profile), portalRole: "student" } },
      200,
    );
  }

  if (pathname === "/api/student/profile" && method === "PATCH") {
    const user = requireStudentPortalUser(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid request payload.", 400);

    const updates: Parameters<typeof updateRegisteredUser>[1] = {};
    if (body["name"] !== undefined) {
      const n = validateFullName(String(body["name"]));
      if (!n.valid) return err(n.error || "Invalid full name.", 400);
      updates.name = n.normalized;
    }
    if (body["phone"] !== undefined) {
      const p = validatePhone(String(body["phone"]));
      if (!p.valid) return err(p.error || "Invalid phone number.", 400);
      if (hasDuplicateStudentPhone(p.normalized, user.id)) {
        return err("A student account with this phone number is already registered.", 409);
      }
      updates.phone = p.normalized;
    }
    if (body["applicationNumber"] !== undefined) {
      const rawApp = String(body["applicationNumber"]).trim();
      if (rawApp) {
        const a = validateApplicationNumber(rawApp);
        if (!a.valid) return err(a.error || "Invalid application number.", 400);
        updates.applicationNumber = a.normalized;
      }
    }
    if (body["year"] !== undefined) {
      const y = validateAcademicYear(String(body["year"]));
      if (!y.valid) return err(y.error || "Invalid academic year.", 400);
      updates.year = y.normalized;
    }
    if (body["semester"] !== undefined) {
      const sem = validateSemester(String(body["semester"]));
      if (!sem.valid) return err(sem.error || "Invalid semester.", 400);
      updates.semester = sem.normalized;
    }
    if (typeof body["organization"] === "string") {
      updates.organization = sanitizePlainText(body["organization"], 120);
    }
    if (typeof body["designation"] === "string") {
      updates.designation = sanitizePlainText(body["designation"], 80);
    }
    if (typeof body["bio"] === "string") {
      updates.bio = sanitizePlainText(body["bio"], 500);
    }

    const updated = updateRegisteredUser(user.id, updates);
    if (!updated) return err("Student account not found.", 404);

    writeAuditLog({
      userId: updated.id,
      userName: updated.name,
      userEmail: updated.email,
      userRole: "student",
      ipAddress,
      action: "student.profile_updated",
      result: "success",
      entityType: "Users",
      entityId: updated.id,
      details: `Updated student profile (${updated.applicationNumber || "No App #"})`,
    });

    const sheetsRes = await syncUserToGoogleSheets("update_profile", updated);
    return json({
      success: true,
      user: sanitizeUserForStudent(updated),
      sheetsSynced: sheetsRes.synced,
    });
  }

  // =========================================================================
  // 3. STUDENT SUBMISSIONS, UPLOAD, RE-UPLOAD & FEEDBACK (/api/student/submissions*)
  // =========================================================================
  const studentCmsRetryMatch = pathname.match(/^\/api\/student\/submissions\/([^/]+)\/cms-sync$/);
  if (studentCmsRetryMatch && method === "POST") {
    const user = requireStudentPortalUser(request);
    const submission = getSubmissionById(decodeURIComponent(studentCmsRetryMatch[1]!));
    if (!submission || submission.studentId !== user.id) {
      return err("Submission not found.", 404);
    }

    const video = getVideoById(submission.videoId);
    if (!video) return err("Linked video record not found.", 404);
    if (!videoFileExists(video.storageKey)) {
      return err("The stored video file is unavailable for retry.", 404);
    }

    try {
      const fileBuffer = await readFile(getVideoStoragePath(video.storageKey));
      const cmsResult = await syncWordPressSubmission(video, { fileBuffer });
      if (!cmsResult.synced || !cmsResult.cmsUrl || !cmsResult.cmsMediaId) {
        const reason =
          cmsResult.reason ||
          "CMS metadata synchronized, but no CMS video media was returned. Enable private media uploads in the existing CMS integration.";
        const failed = updateSubmissionCmsStatus(submission.submissionId, {
          cmsSyncStatus: "failed",
          cmsSyncError: reason,
          ...(cmsResult.cmsUrl ? { cmsUrl: cmsResult.cmsUrl } : {}),
          ...(cmsResult.cmsEntryId ? { cmsEntryId: cmsResult.cmsEntryId } : {}),
        });
        return json({ success: false, error: reason, submission: failed || submission }, 502);
      }

      const updated = updateSubmissionCmsStatus(submission.submissionId, {
        cmsSyncStatus: "synced",
        cmsUrl: cmsResult.cmsUrl,
        cmsEntryId: cmsResult.cmsEntryId,
        cmsMediaId: cmsResult.cmsMediaId,
        cmsMediaUrl: cmsResult.cmsMediaUrl,
      });
      const updatedVideo = getVideoById(video.id);
      if (updatedVideo) {
        await syncVideoToGoogleSheets(
          "update",
          buildSheetVideoPayload(updatedVideo, getAppOrigin(request)),
        );
      }
      if (updated) {
        const appOrigin = getAppOrigin(request);
        await notifyOnCmsLinkGenerated(updated, appOrigin);
        await maybeSendAssessmentThankYou(
          { id: updated.studentId, name: updated.studentName, email: updated.studentEmail },
          appOrigin,
        );
        writeAuditLog({
          userId: user.id,
          userName: updated.studentName,
          userEmail: updated.studentEmail,
          userRole: "student",
          ipAddress,
          action: "cms.sync_success",
          result: "success",
          entityType: "CMS",
          entityId: updated.submissionId,
          details: `Retried CMS upload succeeded: ${cmsResult.cmsUrl}`,
        });
      }
      return json({ success: true, submission: updated || submission });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The CMS retry could not be completed.";
      updateSubmissionCmsStatus(submission.submissionId, {
        cmsSyncStatus: "failed",
        cmsSyncError: message,
      });
      return err(message, 502);
    }
  }

  if (pathname === "/api/student/submissions" && method === "GET") {
    const user = requireStudentPortalUser(request);
    const search = url.searchParams.get("search") || undefined;
    const status = url.searchParams.get("status") || undefined;
    const list = searchAndFilterSubmissions({ studentId: user.id, search, status }).map(
      sanitizeSubmissionForStudent,
    );

    const assignmentSubmissions = SCREENING_ASSIGNMENTS.map((a) => {
      const matched =
        list.find((s) => s.assignmentId === a.id) ||
        list.find((s) => !s.assignmentId && s.title.toLowerCase().includes(a.title.toLowerCase()));
      return {
        assignment: a,
        submission: matched || null,
      };
    });

    return json({
      submissions: list,
      assignments: SCREENING_ASSIGNMENTS,
      assignmentSubmissions,
      reuploadRequests: list.filter((s) => s.reviewStatus === "Reupload Required"),
    });
  }

  if (pathname === "/api/student/submissions" && method === "POST") {
    const rl = checkRateLimit(request, "student_upload", 30, 60_000);
    if (!rl.allowed) {
      return err("Upload rate limit reached. Please wait a moment before submitting again.", 429);
    }

    const user = requireStudentPortalUser(request);
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return err("Invalid multipart/form-data upload payload.", 400);
    }

    const file = formData.get("file");
    if (!file || typeof file === "string") {
      return err("A video recording or uploaded video file is required.", 400);
    }
    const fileObj = file as File;

    // Validate student fields
    const dbProfile = findUserById(user.id);
    const studentName = sanitizePlainText(
      (formData.get("studentName") as string) || dbProfile?.name || user.name,
      100,
    );
    const studentEmail = String(
      (formData.get("studentEmail") as string) || dbProfile?.email || user.email,
    )
      .trim()
      .toLowerCase();
    const studentPhone = sanitizePlainText(
      (formData.get("studentPhone") as string) || dbProfile?.phone || user.phone || "",
      24,
    );
    const year = sanitizePlainText((formData.get("year") as string) || dbProfile?.year || "", 40);
    const semester = sanitizePlainText(
      (formData.get("semester") as string) || dbProfile?.semester || "",
      40,
    );
    const rawAppInput = sanitizePlainText(
      (formData.get("applicationNumber") as string) ||
        dbProfile?.applicationNumber ||
        user.applicationNumber ||
        "",
      32,
    ).toUpperCase();
    const applicationNumber = rawAppInput || `STU-${Date.now().toString().slice(-6)}`;

    const fieldErrors: Record<string, string> = {};
    const nameCheck = validateFullName(studentName);
    if (!nameCheck.valid && nameCheck.error) fieldErrors["studentName"] = nameCheck.error;
    const emailCheck = validateEmail(studentEmail);
    if (!emailCheck.valid && emailCheck.error) fieldErrors["studentEmail"] = emailCheck.error;
    const phoneCheck = validatePhone(studentPhone);
    if (!phoneCheck.valid && phoneCheck.error) fieldErrors["studentPhone"] = phoneCheck.error;

    let normalizedYear = dbProfile?.year || "";
    let normalizedSemester = dbProfile?.semester || "";
    if (year) {
      const yearCheck = validateAcademicYear(year);
      if (!yearCheck.valid && yearCheck.error) fieldErrors["year"] = yearCheck.error;
      else normalizedYear = yearCheck.normalized;
    }
    if (semester) {
      const semCheck = validateSemester(semester);
      if (!semCheck.valid && semCheck.error) fieldErrors["semester"] = semCheck.error;
      else normalizedSemester = semCheck.normalized;
    }

    const appCheck = validateApplicationNumber(applicationNumber);
    if (!appCheck.valid && appCheck.error) fieldErrors["applicationNumber"] = appCheck.error;

    const arrayBuffer = await fileObj.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const durationSec = Number(formData.get("durationSec") || 0);
    const rawAssignmentId = sanitizePlainText(formData.get("assignmentId"), 64) || undefined;
    const matchedAssignment = getAssignmentById(rawAssignmentId);
    if (!rawAssignmentId) {
      return err("Choose one of the five assessment topics before submitting a video.", 400);
    }
    if (rawAssignmentId && !matchedAssignment) {
      return err("The selected assessment topic is invalid.", 400);
    }
    if (formData.get("consent") !== "true") {
      return err("Student consent is required before assessment video storage.", 400);
    }

    if (matchedAssignment) {
      const existingAssessment = searchAndFilterSubmissions({ studentId: user.id }).find(
        (submission) => submission.assignmentId === matchedAssignment.id,
      );
      if (existingAssessment) {
        return err(
          "A submission already exists for this assessment. Use the existing submission's retry or re-upload flow instead of creating a duplicate.",
          409,
        );
      }
    }

    const maxDuration = matchedAssignment?.maxDurationSec ?? 600;
    const minDuration = matchedAssignment?.minDurationSec ?? 1;
    const validDuration =
      Number.isFinite(durationSec) && durationSec >= minDuration && durationSec <= maxDuration;
    if (matchedAssignment && !validDuration) {
      return json(
        {
          success: false,
          error: `Assessment videos must be between ${minDuration} and ${maxDuration} seconds.`,
          fieldErrors: {
            duration: `Assessment videos must be between ${minDuration} and ${maxDuration} seconds.`,
          },
        },
        400,
      );
    }

    const videoValidation = validateVideoSubmissionFile({
      filename: fileObj.name || "recording.webm",
      mimeType: fileObj.type || "video/webm",
      fileSize: fileObj.size,
      durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined,
      minDurationSec: minDuration,
      maxDurationSec: maxDuration,
      headerBytes: buffer.subarray(0, 16),
    });

    const combinedErrors = { ...fieldErrors, ...videoValidation.errors };
    if (Object.keys(combinedErrors).length > 0) {
      const firstErr = Object.values(combinedErrors)[0] || "Submission validation failed.";
      return json({ success: false, error: firstErr, fieldErrors: combinedErrors }, 400);
    }

    // Persist updated student phone / year / semester / applicationNumber on user profile if changed
    if (
      dbProfile &&
      (phoneCheck.normalized !== dbProfile.phone ||
        normalizedYear !== (dbProfile.year || "") ||
        normalizedSemester !== (dbProfile.semester || "") ||
        appCheck.normalized !== dbProfile.applicationNumber)
    ) {
      updateRegisteredUser(user.id, {
        phone: phoneCheck.normalized,
        ...(normalizedYear ? { year: normalizedYear } : {}),
        ...(normalizedSemester ? { semester: normalizedSemester } : {}),
        applicationNumber: appCheck.normalized,
      });
    }

    const title =
      sanitizePlainText(formData.get("title"), 160) ||
      matchedAssignment?.title ||
      fileObj.name.replace(/\.[^/.]+$/, "");
    const description =
      sanitizePlainText(formData.get("description"), 1000) ||
      "Student video submission uploaded via TRUSTGRID Student Portal.";
    const assignmentId = matchedAssignment?.id || rawAssignmentId;
    const assignmentTitle =
      sanitizePlainText(formData.get("assignmentTitle"), 160) || matchedAssignment?.title;
    const submissionMethod =
      formData.get("submissionMethod") === "recorded" ? "recorded" : "uploaded";
    const thumbnailUrl = sanitizeThumbnailDataUrl(formData.get("thumbnailUrl"));
    const visibility = "private";
    const requestedLanguage =
      sanitizePlainText(formData.get("language"), 16) || getDefaultTranscriptionLanguage();
    const autoTranscribe = formData.get("autoTranscribe") !== "false";

    const videoId = `vid-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const submissionId = `sub-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const ext = pathExt(fileObj.name) || (fileObj.type.includes("mp4") ? "mp4" : "webm");
    const storageKey = `${videoId}.${ext}`;

    await saveVideoFile(storageKey, buffer, fileObj.type || "video/webm");

    let videoRecord: VideoRecord = {
      id: videoId,
      title,
      description,
      ownerId: user.id,
      ...(user.organizationId ? { organizationId: user.organizationId } : {}),
      author: {
        ...user,
        name: nameCheck.normalized,
        email: emailCheck.normalized,
        phone: phoneCheck.normalized,
        ...(normalizedYear ? { year: normalizedYear } : {}),
        ...(normalizedSemester ? { semester: normalizedSemester } : {}),
        applicationNumber: appCheck.normalized,
      },
      originalFilename: fileObj.name || storageKey,
      storageKey,
      fileSize: fileObj.size,
      mimeType: fileObj.type || "video/webm",
      durationSec: durationSec > 0 ? Math.round(durationSec) : 30,
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      hue: Math.floor(Math.random() * 360),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: "Needs Review",
      moderationStatus: "Pending",
      submissionStatus: "Submitted",
      visibility,
      views: 0,
      favorite: false,
      shared: visibility !== "private",
      isSample: false,
      category: assignmentTitle || "Student Submission",
      ...(assignmentId ? { assignmentId } : {}),
      ...(assignmentTitle ? { assignmentTitle } : {}),
      ...(assignmentId ? { submissionMethod } : {}),
      ...(normalizedYear ? { year: normalizedYear } : {}),
      ...(normalizedSemester ? { semester: normalizedSemester } : {}),
      applicationNumber: appCheck.normalized,
      studentPhone: phoneCheck.normalized,
      cmsUrl: `/videos/${videoId}`,
      cmsSyncStatus: "pending",
      resubmissionCount: 0,
      tags: assignmentId ? ["Assignment", assignmentId] : ["Submission"],
      chapters: [],
      transcript: [],
      transcriptionStatus: autoTranscribe ? "Queued" : "Not Started",
      transcriptionLanguage: requestedLanguage,
      comments: [],
    };

    createVideo(videoRecord);
    let submission = createSubmissionRecord({
      submissionId,
      video: videoRecord,
      studentPhone: phoneCheck.normalized,
      ...(normalizedYear ? { year: normalizedYear } : {}),
      ...(normalizedSemester ? { semester: normalizedSemester } : {}),
      applicationNumber: appCheck.normalized,
      initialStatus: "Submitted",
    });

    writeAuditLog({
      userId: user.id,
      userName: nameCheck.normalized,
      userEmail: emailCheck.normalized,
      userRole: "student",
      ipAddress,
      action: "video.upload",
      result: "success",
      entityType: "Videos",
      entityId: videoId,
      details: `Uploaded "${title}" (${fileObj.size} bytes, ${videoRecord.mimeType})`,
    });

    writeAuditLog({
      userId: user.id,
      userName: nameCheck.normalized,
      userEmail: emailCheck.normalized,
      userRole: "student",
      ipAddress,
      action: "submission.created",
      result: "success",
      entityType: "Submissions",
      entityId: submissionId,
      details: `Submitted ${submissionId} for Application #${appCheck.normalized}`,
    });

    // Trigger WordPress CMS Integration & Link Generation
    const cmsResult = await syncWordPressSubmission(videoRecord, { fileBuffer: buffer });
    const appOrigin = getAppOrigin(request);
    if (cmsResult.synced && cmsResult.cmsUrl && cmsResult.cmsMediaId) {
      submission =
        updateSubmissionCmsStatus(submissionId, {
          cmsSyncStatus: "synced",
          cmsUrl: cmsResult.cmsUrl,
          cmsEntryId: cmsResult.cmsEntryId,
          cmsMediaId: cmsResult.cmsMediaId,
          cmsMediaUrl: cmsResult.cmsMediaUrl,
          transitionToPendingReview: true,
        }) || submission;
      videoRecord = getVideoById(videoId) || videoRecord;

      writeAuditLog({
        userId: user.id,
        userName: nameCheck.normalized,
        userEmail: emailCheck.normalized,
        userRole: "student",
        ipAddress,
        action: "cms.sync_success",
        result: "success",
        entityType: "CMS",
        entityId: submissionId,
        details: `Created WordPress CMS record ${cmsResult.cmsEntryId}: ${cmsResult.cmsUrl}`,
      });
    } else {
      const isUnconfigured = (cmsResult.reason || "").includes("not configured");
      const missingMedia = cmsResult.synced && !cmsResult.cmsMediaId;
      const cmsFailureReason = missingMedia
        ? "CMS metadata was created, but the CMS did not return a video media ID. Assessment completion requires a video asset in the CMS."
        : cmsResult.reason;
      submission =
        updateSubmissionCmsStatus(submissionId, {
          cmsSyncStatus: isUnconfigured && !missingMedia ? "not_configured" : "failed",
          cmsSyncError: cmsFailureReason,
          ...(cmsResult.cmsUrl ? { cmsUrl: cmsResult.cmsUrl } : {}),
          ...(cmsResult.cmsEntryId ? { cmsEntryId: cmsResult.cmsEntryId } : {}),
          transitionToPendingReview: true,
        }) || submission;
      videoRecord = getVideoById(videoId) || videoRecord;

      writeAuditLog({
        userId: user.id,
        userName: nameCheck.normalized,
        userEmail: emailCheck.normalized,
        userRole: "student",
        ipAddress,
        action: "cms.sync_failed",
        result: "failure",
        entityType: "CMS",
        entityId: submissionId,
        details: cmsResult.reason || "WordPress CMS synchronization failed.",
      });
    }

    // Sync video + submission + links to Google Sheets
    const sheetsResult = await syncVideoToGoogleSheets(
      "upload",
      buildSheetVideoPayload(videoRecord, appOrigin),
    );

    if (autoTranscribe) {
      enqueueTranscriptionJob(videoId, { language: requestedLanguage });
    }

    // Trigger automatic Reviewer & Super Admin alerts
    await notifyOnSubmissionCreated(submission, appOrigin);
    if (cmsResult.synced && cmsResult.cmsUrl) {
      await notifyOnCmsLinkGenerated(submission, appOrigin);
      if (cmsResult.cmsMediaId) {
        await maybeSendAssessmentThankYou(
          {
            id: submission.studentId,
            name: submission.studentName,
            email: submission.studentEmail,
          },
          appOrigin,
        );
      }
    }

    const playbackToken = generateSignedPlaybackToken(videoId);
    const playbackUrl = `/api/videos/${videoId}/playback?token=${playbackToken}`;

    return json(
      {
        success: true,
        submission: sanitizeSubmissionForStudent({ ...submission, playbackUrl }),
        video: videoRecord,
        playbackUrl,
        cmsSynced: Boolean(cmsResult.synced && cmsResult.cmsMediaId),
        cmsUrl: submission.cmsUrl,
        sheetsSynced: sheetsResult.synced,
        message:
          cmsResult.synced && cmsResult.cmsMediaId
            ? "Video uploaded to the CMS and submitted successfully."
            : "Video was saved, but CMS media synchronization failed. Retry the upload before treating this assessment as complete.",
      },
      201,
    );
  }

  const studentSubMatch = pathname.match(/^\/api\/student\/submissions\/([^/]+)(\/(reupload))?$/);
  if (studentSubMatch && studentSubMatch[1]) {
    const submissionId = studentSubMatch[1];
    const subAction = studentSubMatch[3];
    const user = requireStudentPortalUser(request);
    const existing = getSubmissionById(submissionId);
    if (!existing) return err("Submission not found.", 404);
    if (existing.studentId !== user.id) {
      return err("Forbidden: You can only view or manage your own submissions.", 403);
    }

    if (!subAction && method === "GET") {
      return json({ submission: sanitizeSubmissionForStudent(existing) });
    }

    if (subAction === "reupload" && method === "POST") {
      let formData: FormData;
      try {
        formData = await request.formData();
      } catch {
        return err("Invalid multipart/form-data payload.", 400);
      }

      const file = formData.get("file");
      if (!file || typeof file === "string") {
        return err("Please select or record a replacement video file.", 400);
      }
      const fileObj = file as File;
      const arrayBuffer = await fileObj.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const durationSec = Number(formData.get("durationSec") || 0);
      const matchedAssignment = getAssignmentById(existing.assignmentId);
      const submissionMethod =
        formData.get("submissionMethod") === "recorded" ? "recorded" : "uploaded";
      const thumbnailUrl = sanitizeThumbnailDataUrl(formData.get("thumbnailUrl"));
      if (matchedAssignment && formData.get("consent") !== "true") {
        return err("Student consent is required before replacement video storage.", 400);
      }
      if (
        matchedAssignment &&
        (!Number.isFinite(durationSec) ||
          durationSec < matchedAssignment.minDurationSec ||
          durationSec > matchedAssignment.maxDurationSec)
      ) {
        return err(
          `Assessment videos must be between ${matchedAssignment.minDurationSec} and ${matchedAssignment.maxDurationSec} seconds.`,
          400,
        );
      }

      const videoValidation = validateVideoSubmissionFile({
        filename: fileObj.name || "reupload.webm",
        mimeType: fileObj.type || "video/webm",
        fileSize: fileObj.size,
        durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined,
        minDurationSec: matchedAssignment?.minDurationSec ?? 1,
        maxDurationSec: matchedAssignment?.maxDurationSec ?? 600,
        headerBytes: buffer.subarray(0, 16),
      });
      if (!videoValidation.valid) {
        const firstErr = Object.values(videoValidation.errors)[0] || "Video validation failed.";
        return json({ success: false, error: firstErr, fieldErrors: videoValidation.errors }, 400);
      }

      const newVideoId = `vid-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const ext = pathExt(fileObj.name) || (fileObj.type.includes("mp4") ? "mp4" : "webm");
      const storageKey = `${newVideoId}.${ext}`;
      await saveVideoFile(storageKey, buffer, fileObj.type || "video/webm");

      const newVideo: VideoRecord = {
        id: newVideoId,
        title: sanitizePlainText(formData.get("title"), 160) || existing.title,
        description: sanitizePlainText(formData.get("description"), 1000) || existing.description,
        ownerId: user.id,
        author: {
          ...user,
          name: existing.studentName,
          email: existing.studentEmail,
          phone: existing.studentPhone,
          applicationNumber: existing.applicationNumber,
        },
        originalFilename: fileObj.name || storageKey,
        storageKey,
        fileSize: fileObj.size,
        mimeType: fileObj.type || "video/webm",
        durationSec: durationSec > 0 ? Math.round(durationSec) : 30,
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        hue: Math.floor(Math.random() * 360),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status: "Needs Review",
        moderationStatus: "In Review",
        submissionStatus: "In Review",
        visibility: "private",
        views: 0,
        favorite: false,
        shared: false,
        isSample: false,
        category: existing.assignmentTitle || "Student Re-upload",
        ...(existing.assignmentId ? { assignmentId: existing.assignmentId } : {}),
        ...(existing.assignmentTitle ? { assignmentTitle: existing.assignmentTitle } : {}),
        ...(existing.assignmentId ? { submissionMethod } : {}),
        applicationNumber: existing.applicationNumber,
        studentPhone: existing.studentPhone,
        cmsUrl: `/videos/${newVideoId}`,
        cmsSyncStatus: "pending",
        resubmissionCount: existing.resubmissionCount + 1,
        tags: ["Resubmission"],
        chapters: [],
        transcript: [],
        transcriptionStatus: "Queued",
        transcriptionLanguage: getDefaultTranscriptionLanguage(),
        comments: [],
      };

      createVideo(newVideo);
      let updated = resubmitSubmissionVideo(existing.submissionId, newVideo) || existing;

      const cmsResult = await syncWordPressSubmission(newVideo, { fileBuffer: buffer });
      if (cmsResult.synced && cmsResult.cmsUrl && cmsResult.cmsMediaId) {
        updated =
          updateSubmissionCmsStatus(existing.submissionId, {
            cmsSyncStatus: "synced",
            cmsUrl: cmsResult.cmsUrl,
            cmsEntryId: cmsResult.cmsEntryId,
            cmsMediaId: cmsResult.cmsMediaId,
            cmsMediaUrl: cmsResult.cmsMediaUrl,
          }) || updated;
      } else {
        const missingMedia = cmsResult.synced && !cmsResult.cmsMediaId;
        updated =
          updateSubmissionCmsStatus(existing.submissionId, {
            cmsSyncStatus:
              (cmsResult.reason || "").includes("not configured") && !missingMedia
                ? "not_configured"
                : "failed",
            cmsSyncError: missingMedia
              ? "CMS metadata was created, but the CMS did not return a video media ID."
              : cmsResult.reason,
            ...(cmsResult.cmsUrl ? { cmsUrl: cmsResult.cmsUrl } : {}),
            ...(cmsResult.cmsEntryId ? { cmsEntryId: cmsResult.cmsEntryId } : {}),
          }) || updated;
      }

      const appOrigin = getAppOrigin(request);
      const updatedVideoRecord = getVideoById(newVideoId) || newVideo;
      await syncVideoToGoogleSheets(
        "upload",
        buildSheetVideoPayload(updatedVideoRecord, appOrigin),
      );
      enqueueTranscriptionJob(newVideoId, { language: getDefaultTranscriptionLanguage() });

      await notifyOnSubmissionCreated(updated, appOrigin);
      if (cmsResult.synced && cmsResult.cmsMediaId) {
        await maybeSendAssessmentThankYou(
          { id: updated.studentId, name: updated.studentName, email: updated.studentEmail },
          appOrigin,
        );
      }

      writeAuditLog({
        userId: user.id,
        userName: existing.studentName,
        userEmail: existing.studentEmail,
        userRole: "student",
        ipAddress,
        action: "submission.resubmitted",
        result: "success",
        entityType: "Submissions",
        entityId: existing.submissionId,
        details: `Student submitted re-upload #${updated.resubmissionCount} (new video ${newVideoId})`,
      });

      return json({
        success: true,
        submission: sanitizeSubmissionForStudent(updated),
        message:
          cmsResult.synced && cmsResult.cmsMediaId
            ? "Replacement video uploaded to the CMS and moved back into review."
            : "Replacement video was saved, but CMS video synchronization failed.",
      });
    }
  }

  if (pathname === "/api/student/notifications" && method === "GET") {
    const user = requireStudentPortalUser(request);
    return json({ notifications: listNotificationsForUser(user) });
  }

  const studentNotifRead = pathname.match(/^\/api\/student\/notifications\/([^/]+)\/read$/);
  if (studentNotifRead && studentNotifRead[1] && method === "POST") {
    const user = requireStudentPortalUser(request);
    if (studentNotifRead[1] === "read-all") {
      const updated = markAllNotificationsReadForUser(user);
      return json({ success: true, updated });
    }
    const ok = markNotificationReadForUser(studentNotifRead[1], user.id);
    return json({ success: ok });
  }

  if (pathname === "/api/student/notifications/read-all" && method === "POST") {
    const user = requireStudentPortalUser(request);
    const updated = markAllNotificationsReadForUser(user);
    return json({ success: true, updated });
  }

  // =========================================================================
  // 4. SUPER ADMIN & REVIEWER INDEPENDENT PORTAL AUTH (/api/admin/auth/*)
  // =========================================================================
  if (pathname === "/api/admin/auth/login" && method === "POST") {
    const rl = checkRateLimit(request, "admin_login", 20, 60_000);
    if (!rl.allowed) {
      return err("Too many Admin Portal sign-in attempts. Please wait a minute.", 429);
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid request payload.", 400);

    const emailRes = validateEmail(String(body["email"] || ""));
    const password = typeof body["password"] === "string" ? body["password"] : "";
    if (!emailRes.valid || !password) {
      return err(emailRes.error || "Email address and password are required.", 400);
    }

    const existing = findUserByEmail(emailRes.normalized);
    if (!existing || !verifyPassword(password, existing.passwordHash)) {
      writeAuditLog({
        userId: existing?.id || "anonymous",
        userName: existing?.name || "Unknown",
        userEmail: emailRes.normalized,
        userRole: existing?.role || "unknown",
        ipAddress,
        action: "admin.auth.login",
        result: "failure",
        entityType: "Session",
        entityId: emailRes.normalized,
        details: "Invalid credentials on Super Admin Portal login.",
      });
      return err("Invalid administrator or reviewer credentials.", 401);
    }

    if (!isAdminOrReviewerRole(existing)) {
      writeAuditLog({
        userId: existing.id,
        userName: existing.name,
        userEmail: existing.email,
        userRole: existing.role,
        ipAddress,
        action: "admin.auth.login",
        result: "denied",
        entityType: "Session",
        entityId: existing.id,
        details: "Student account attempted to access Super Admin Portal.",
      });
      return err("Access denied: Student accounts cannot sign in to the Super Admin Portal.", 403);
    }

    if (existing.accountStatus === "suspended") {
      return err("This administrator account has been suspended.", 403);
    }

    const safeUser = toSafeUser(existing);
    const effectiveRole = getEffectivePortalRole(safeUser);

    writeAuditLog({
      userId: safeUser.id,
      userName: safeUser.name,
      userEmail: safeUser.email,
      userRole: effectiveRole,
      ipAddress,
      action: "admin.auth.login",
      result: "success",
      entityType: "Session",
      entityId: safeUser.id,
      details: `Signed in to Super Admin Portal as ${effectiveRole}.`,
    });

    const cookie = createAdminSessionCookieHeader(safeUser.id, effectiveRole, request);
    const csrfCookie = createCsrfCookieHeader(createCsrfToken(), request);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", csrfCookie);

    return new Response(
      JSON.stringify({
        success: true,
        user: { ...safeUser, portalRole: effectiveRole },
        message: "Signed in to Super Admin Portal.",
      }),
      { status: 200, headers },
    );
  }

  if (pathname === "/api/admin/auth/demo" && method === "POST") {
    if (process.env["NODE_ENV"] === "production") {
      return err("Demo authentication is disabled in production.", 404);
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const requested = body?.["role"] === "reviewer" ? "reviewer" : "super_admin";
    const allUsers = listRegisteredUsers();
    const preferredEmail =
      requested === "super_admin"
        ? process.env["SUPER_ADMIN_EMAIL"]?.trim().toLowerCase()
        : process.env["REVIEWER_ADMIN_EMAIL"]?.trim().toLowerCase();
    const matchedDb = preferredEmail ? findUserByEmail(preferredEmail) : null;
    const resolved =
      (matchedDb ? toSafeUser(matchedDb) : null) ||
      allUsers.find((u) => getEffectivePortalRole(u) === requested) ||
      KNOWN_USERS[requested === "reviewer" ? "u-3" : "u-1"]!;
    const cookie = createAdminSessionCookieHeader(resolved.id, requested, request);
    const csrfCookie = createCsrfCookieHeader(createCsrfToken(), request);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", cookie);
    headers.append("Set-Cookie", csrfCookie);
    return new Response(
      JSON.stringify({
        success: true,
        user: {
          ...resolved,
          role: requested,
          portalRole: requested,
        },
      }),
      { status: 200, headers },
    );
  }

  if (pathname === "/api/admin/auth/logout" && method === "POST") {
    const profile = getAdminSessionProfile(request);
    if (profile) {
      writeAuditLog({
        userId: profile.id,
        userName: profile.name,
        userEmail: profile.email,
        userRole: getEffectivePortalRole(profile),
        ipAddress,
        action: "admin.auth.logout",
        result: "success",
        entityType: "Session",
        entityId: profile.id,
        details: "Signed out of Super Admin Portal.",
      });
    }
    return json({ success: true, message: "Signed out of Super Admin Portal." }, 200, {
      "Set-Cookie": clearAdminSessionCookieHeader(request),
    });
  }

  if (pathname === "/api/admin/auth/me" && method === "GET") {
    const profile = getAdminSessionProfile(request);
    if (!profile) return json({ authenticated: false, user: null }, 200);
    return json(
      {
        authenticated: true,
        user: { ...profile, portalRole: getEffectivePortalRole(profile) },
      },
      200,
    );
  }

  // =========================================================================
  // 5. SUPER ADMIN & REVIEWER PORTAL APIS (/api/admin/*)
  // =========================================================================
  if (pathname === "/api/admin/dashboard" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const dashboard = computeAdminDashboardStats();
    const recentSubmissions = searchAndFilterSubmissions().slice(0, 10);
    const reviewers = listRegisteredUsers()
      .filter((u) => {
        const r = getEffectivePortalRole(u);
        return r === "super_admin" || r === "reviewer";
      })
      .map((u) => ({ id: u.id, name: u.name, email: u.email, role: getEffectivePortalRole(u) }));
    return json({ ...dashboard, recentSubmissions, reviewers });
  }

  if (pathname === "/api/admin/submissions" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const minDurStr = url.searchParams.get("minDurationSec");
    const maxDurStr = url.searchParams.get("maxDurationSec");
    const minResubStr = url.searchParams.get("minResubmissions");

    const submissions = searchAndFilterSubmissions({
      search: url.searchParams.get("search") || undefined,
      status: url.searchParams.get("status") || undefined,
      reviewerId: url.searchParams.get("reviewerId") || undefined,
      dateFrom: url.searchParams.get("dateFrom") || undefined,
      dateTo: url.searchParams.get("dateTo") || undefined,
      submissionDate: url.searchParams.get("submissionDate") || undefined,
      uploadDate: url.searchParams.get("uploadDate") || undefined,
      minDurationSec: minDurStr ? Number(minDurStr) : undefined,
      maxDurationSec: maxDurStr ? Number(maxDurStr) : undefined,
      minResubmissions: minResubStr ? Number(minResubStr) : undefined,
    });

    return json({ submissions, total: submissions.length });
  }

  const adminSubDetailMatch = pathname.match(
    /^\/api\/admin\/submissions\/([^/]+)(\/(review|cms-sync))?$/,
  );
  if (adminSubDetailMatch && adminSubDetailMatch[1]) {
    const submissionId = adminSubDetailMatch[1];
    const subAction = adminSubDetailMatch[3];
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);

    if (!subAction && method === "GET") {
      const sub = getSubmissionById(submissionId);
      if (!sub) return err("Submission not found.", 404);
      const token = generateSignedPlaybackToken(sub.videoId);
      const linkedVideo = getVideoById(sub.videoId);
      return json({
        submission: {
          ...sub,
          playbackUrl: `/api/videos/${sub.videoId}/playback?token=${token}`,
          transcript: linkedVideo?.transcript || [],
          transcriptionStatus: linkedVideo?.transcriptionStatus || "Not Started",
          speechAnalytics: linkedVideo?.speechAnalytics,
        },
      });
    }

    if (subAction === "review" && method === "POST") {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return err("Invalid request payload.", 400);

      const allowedActions = new Set([
        "start_review",
        "approve",
        "reject",
        "request_reupload",
        "hold",
        "escalate",
        "note",
      ]);
      const rawAction = String(body["action"] || "");
      if (!allowedActions.has(rawAction)) {
        return err("Invalid review action specified.", 400);
      }

      const previous = getSubmissionById(submissionId);
      const result = applyReviewAction(submissionId, actor, {
        action: rawAction as ReviewActionInput["action"],
        comments:
          typeof body["comments"] === "string"
            ? sanitizePlainText(body["comments"], 5000)
            : undefined,
        rejectionReason:
          typeof body["rejectionReason"] === "string"
            ? sanitizePlainText(body["rejectionReason"], 2000)
            : undefined,
        internalNote:
          typeof body["internalNote"] === "string"
            ? sanitizePlainText(body["internalNote"], 5000)
            : undefined,
      });

      if (result.error || !result.submission) {
        return err(result.error || "Review update failed.", result.statusCode || 400);
      }

      const updated = result.submission;

      // Sync updated status to WordPress CMS if entry exists
      const linkedVideo = getVideoById(updated.videoId);
      if (linkedVideo?.cmsEntryId) {
        await syncWordPressSubmission(linkedVideo);
      }

      // Write audit logs
      const actorRole = getEffectivePortalRole(actor);
      writeAuditLog({
        userId: actor.id,
        userName: actor.name,
        userEmail: actor.email,
        userRole: actorRole,
        ipAddress,
        action:
          rawAction === "note"
            ? "review.internal_note_added"
            : rawAction === "approve"
              ? "review.approved"
              : rawAction === "reject"
                ? "review.rejected"
                : rawAction === "request_reupload"
                  ? "review.reupload_requested"
                  : `review.${rawAction}`,
        result: "success",
        entityType: "Submissions",
        entityId: updated.submissionId,
        details: `${previous?.reviewStatus || "Pending"} -> ${updated.reviewStatus}${updated.comments ? ` | Feedback: ${updated.comments}` : ""}`,
      });

      if (previous && previous.reviewStatus !== updated.reviewStatus) {
        writeAuditLog({
          userId: actor.id,
          userName: actor.name,
          userEmail: actor.email,
          userRole: actorRole,
          ipAddress,
          action: "review.status_changed",
          result: "success",
          entityType: "Submissions",
          entityId: updated.submissionId,
          details: `Status changed from ${previous.reviewStatus} to ${updated.reviewStatus}`,
        });
      }

      if (body["comments"] && String(body["comments"]).trim()) {
        writeAuditLog({
          userId: actor.id,
          userName: actor.name,
          userEmail: actor.email,
          userRole: actorRole,
          ipAddress,
          action: "review.comment_added",
          result: "success",
          entityType: "Submissions",
          entityId: updated.submissionId,
          details: `Reviewer added feedback comment.`,
        });
      }

      // Notify student on terminal/actionable review decisions
      await notifyOnReviewCompleted(updated, getAppOrigin(request));

      return json({ success: true, submission: updated });
    }

    if (subAction === "cms-sync" && method === "POST") {
      const sub = getSubmissionById(submissionId);
      if (!sub) return err("Submission not found.", 404);
      const video = getVideoById(sub.videoId);
      if (!video) return err("Linked video record not found.", 404);

      const fileBuffer =
        !video.cmsMediaId && videoFileExists(video.storageKey)
          ? await readFile(getVideoStoragePath(video.storageKey))
          : undefined;
      const cmsRes = await syncWordPressSubmission(video, fileBuffer ? { fileBuffer } : undefined);
      if (cmsRes.synced && cmsRes.cmsUrl) {
        const updated = updateSubmissionCmsStatus(sub.submissionId, {
          cmsSyncStatus: "synced",
          cmsUrl: cmsRes.cmsUrl,
          cmsEntryId: cmsRes.cmsEntryId,
          cmsMediaId: cmsRes.cmsMediaId,
          cmsMediaUrl: cmsRes.cmsMediaUrl,
        });
        const updatedVideo = getVideoById(video.id);
        if (updatedVideo) {
          await syncVideoToGoogleSheets(
            "update",
            buildSheetVideoPayload(updatedVideo, getAppOrigin(request)),
          );
        }
        if (updated) {
          const appOrigin = getAppOrigin(request);
          await notifyOnCmsLinkGenerated(updated, appOrigin);
          await maybeSendAssessmentThankYou(
            { id: updated.studentId, name: updated.studentName, email: updated.studentEmail },
            appOrigin,
          );
        }
        writeAuditLog({
          userId: actor.id,
          userName: actor.name,
          userEmail: actor.email,
          userRole: getEffectivePortalRole(actor),
          ipAddress,
          action: "cms.sync_success",
          result: "success",
          entityType: "CMS",
          entityId: sub.submissionId,
          details: `Manual CMS sync succeeded: ${cmsRes.cmsUrl}`,
        });
        return json({ success: true, submission: updated, cmsUrl: cmsRes.cmsUrl });
      }

      const failed = updateSubmissionCmsStatus(sub.submissionId, {
        cmsSyncStatus: "failed",
        cmsSyncError: cmsRes.reason,
      });
      writeAuditLog({
        userId: actor.id,
        userName: actor.name,
        userEmail: actor.email,
        userRole: getEffectivePortalRole(actor),
        ipAddress,
        action: "cms.sync_failed",
        result: "failure",
        entityType: "CMS",
        entityId: sub.submissionId,
        details: cmsRes.reason || "CMS sync failed.",
      });
      return json(
        { success: false, error: cmsRes.reason || "CMS sync failed.", submission: failed },
        502,
      );
    }
  }

  if (pathname === "/api/admin/analytics" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    return json(computeAnalyticsDashboardData());
  }

  if (pathname === "/api/admin/reports/daily" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const reportDate = url.searchParams.get("date") || undefined;
    const liveMetrics = buildDailyStatusMetrics(reportDate);
    return json({
      liveSnapshot: liveMetrics,
      reports: listDailyReports(),
    });
  }

  if (pathname === "/api/admin/reports/daily/send" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const recipientsOverride = Array.isArray(body["recipients"])
      ? (body["recipients"] as unknown[])
          .map((r) => String(r).trim().toLowerCase())
          .filter((r) => validateEmail(r).valid)
      : undefined;

    const report = await generateDailyStatusReport({
      reportDate: typeof body["reportDate"] === "string" ? body["reportDate"] : undefined,
      triggeredBy: "manual",
      sendEmail: body["sendEmail"] !== false,
      recipientsOverride,
    });

    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: getEffectivePortalRole(actor),
      ipAddress,
      action: "report.daily_generated",
      result: "success",
      entityType: "DailyReports",
      entityId: report.id,
      details: `Generated daily status report for ${report.reportDate} (Email: ${report.emailDeliveryStatus})`,
    });

    return json({ success: true, report }, 201);
  }

  if (pathname === "/api/admin/reports/daily/pdf" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const reportDate = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
    const live = buildDailyStatusMetrics(reportDate);
    const report = listDailyReports().find((r) => r.reportDate === reportDate) || {
      id: `rpt-${reportDate}-live`,
      ...live,
      generatedAt: new Date().toISOString(),
      triggeredBy: "manual" as const,
      recipients: [],
      emailDeliveryStatus: "not_configured" as const,
    };
    const pdfBuffer = renderDailyReportPdf(report);
    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="trustgrid-daily-report-${reportDate}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (pathname === "/api/admin/cms/status" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const [wpStatus, sheetsStatus] = await Promise.all([
      testWordPressConnection(),
      testSheetsConnection(),
    ]);
    return json({ wordpress: wpStatus, googleSheets: sheetsStatus });
  }

  if (pathname === "/api/admin/cms/sheets-bootstrap" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const sheetsStatus = await testSheetsConnection();
    if (sheetsStatus.configured) {
      const schemaRes = await ensureSpreadsheetSchema(true);
      writeAuditLog({
        userId: actor.id,
        userName: actor.name,
        userEmail: actor.email,
        userRole: "super_admin",
        ipAddress,
        action: "cms.sheets_bootstrap",
        result: "success",
        entityType: "GoogleSheets",
        entityId: "schema",
        details: `Initialized Google Sheets tabs via Sheets API (${schemaRes.createdTabs.length} created)`,
      });
      return json({ success: true, mode: "sheets-api", ...schemaRes });
    }

    const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim();
    const webhookSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"]?.trim();
    if (webhookUrl && webhookSecret) {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiSecret: webhookSecret, action: "bootstrap" }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return json({ success: Boolean(data["synced"]), mode: "apps-script", ...data });
    }

    return err("Neither Google Service Account nor Apps Script webhook secret is configured.", 400);
  }

  if (pathname === "/api/admin/cms/sheets-query" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin"]);
    const tab = sanitizePlainText(url.searchParams.get("tab") || "Submissions", 40);
    const result = await querySheetsViaAppsScript(tab);
    return json({ tab, ...result });
  }

  if (pathname === "/api/admin/cms/sync-student-pages" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const origin = getAppOrigin(request);
    const studentUsers = listRegisteredUsers().filter(
      (u) => getEffectivePortalRole(u) === "student",
    );
    const results: Array<{
      studentId: string;
      name: string;
      applicationNumber?: string;
      synced: boolean;
      wordpressPageId?: string;
      wordpressPageUrl?: string;
      videosSynced: number;
      error?: string;
    }> = [];

    for (const student of studentUsers) {
      const pageRes = await ensureStudentWordPressPage(student, origin);
      const studentVideos = searchAndFilterSubmissions({ studentId: student.id })
        .map((sub) => getVideoById(sub.videoId))
        .filter((v): v is VideoRecord => Boolean(v && !v.isSample))
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

      let videosSynced = 0;
      let latestPageId = pageRes.cmsEntryId;
      let latestPageUrl = pageRes.cmsUrl;
      let lastError = pageRes.reason;

      for (const vid of studentVideos) {
        const buffer =
          !vid.cmsMediaId && videoFileExists(vid.storageKey)
            ? await readFile(getVideoStoragePath(vid.storageKey))
            : undefined;
        const vidRes = await syncWordPressSubmission(
          vid,
          buffer ? { fileBuffer: buffer } : undefined,
        );
        if (vidRes.synced && vidRes.cmsUrl && vidRes.cmsEntryId) {
          latestPageId = vidRes.cmsEntryId;
          latestPageUrl = vidRes.cmsUrl;
          updateSubmissionCmsStatus(vid.id, {
            cmsSyncStatus: "synced",
            cmsUrl: vidRes.cmsUrl,
            cmsEntryId: vidRes.cmsEntryId,
            ...(vidRes.cmsMediaId ? { cmsMediaId: vidRes.cmsMediaId } : {}),
            ...(vidRes.cmsMediaUrl ? { cmsMediaUrl: vidRes.cmsMediaUrl } : {}),
          });
          const refreshed = getVideoById(vid.id);
          if (refreshed) {
            await syncVideoToGoogleSheets("update", buildSheetVideoPayload(refreshed, origin));
          }
          videosSynced++;
        } else {
          lastError = vidRes.reason || lastError;
        }
      }

      const refreshedStudent = findUserById(student.id) || student;
      await syncUserToGoogleSheets("update_profile", refreshedStudent).catch(() => {});

      results.push({
        studentId: student.id,
        name: student.name,
        ...(student.applicationNumber ? { applicationNumber: student.applicationNumber } : {}),
        synced: Boolean(latestPageId && latestPageUrl),
        ...(latestPageId ? { wordpressPageId: latestPageId } : {}),
        ...(latestPageUrl ? { wordpressPageUrl: latestPageUrl } : {}),
        videosSynced,
        ...(lastError && !latestPageUrl ? { error: lastError } : {}),
      });
    }

    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: "super_admin",
      ipAddress,
      action: "cms.sync_student_pages",
      result: "success",
      entityType: "CMS",
      entityId: "student-pages",
      details: `Synchronized ${results.length} candidate WordPress pages`,
    });

    return json({ success: true, totalStudents: results.length, results });
  }

  // Strictly Super Admin ONLY: User & Role Management
  if (pathname === "/api/admin/users" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin"]);
    const users = listRegisteredUsers().map((u) => ({
      ...u,
      portalRole: getEffectivePortalRole(u),
    }));
    return json({ users });
  }

  if (pathname === "/api/admin/users" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid request payload.", 400);

    const nameRes = validateFullName(String(body["name"] || ""));
    const emailRes = validateEmail(String(body["email"] || ""));
    const password = typeof body["password"] === "string" ? body["password"] : "";
    const phone = sanitizePlainText(body["phone"], 24);
    const applicationNumber = sanitizePlainText(body["applicationNumber"], 32).toUpperCase();
    const rawRole = String(body["role"] || "reviewer");

    if (!nameRes.valid) return err(nameRes.error || "Invalid name.", 400);
    if (!emailRes.valid) return err(emailRes.error || "Invalid email.", 400);
    if (password.length < 8) return err("Password must be at least 8 characters long.", 400);
    if (findUserByEmail(emailRes.normalized)) {
      return err("An account with this email address already exists.", 409);
    }

    const allowedRoles: Record<string, "student" | "reviewer" | "super_admin"> = {
      student: "student",
      reviewer: "reviewer",
      super_admin: "super_admin",
    };
    const role = allowedRoles[rawRole] || "reviewer";
    const created = createRegisteredUser({
      name: nameRes.normalized,
      email: emailRes.normalized,
      phone,
      ...(applicationNumber ? { applicationNumber } : {}),
      organization: "TRUSTGRID",
      designation:
        role === "super_admin"
          ? "Super Administrator"
          : role === "reviewer"
            ? "Reviewer"
            : "Student",
      password,
      role,
      userCategory: role,
      invitedBy: actor.id,
    });

    await syncUserToGoogleSheets("register", created);
    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: "super_admin",
      ipAddress,
      action: "admin.user_created",
      result: "success",
      entityType: "Users",
      entityId: created.id,
      details: `Super Admin created ${role} account for ${created.email}`,
    });

    return json({ success: true, user: { ...created, portalRole: role } }, 201);
  }

  const adminUserPatchMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (adminUserPatchMatch && adminUserPatchMatch[1] && method === "PATCH") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const targetId = adminUserPatchMatch[1];
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return err("Invalid request payload.", 400);

    const roleMap: Record<string, "student" | "reviewer" | "super_admin"> = {
      student: "student",
      reviewer: "reviewer",
      super_admin: "super_admin",
    };
    const roleUpdate =
      typeof body["role"] === "string" && roleMap[body["role"]] ? roleMap[body["role"]] : undefined;
    const statusUpdate =
      body["accountStatus"] === "active" || body["accountStatus"] === "suspended"
        ? body["accountStatus"]
        : undefined;

    const updated = updateRegisteredUser(targetId, {
      ...(roleUpdate ? { role: roleUpdate, userCategory: roleUpdate } : {}),
      ...(statusUpdate ? { accountStatus: statusUpdate } : {}),
    });
    if (!updated) return err("User not found.", 404);

    await syncUserToGoogleSheets("update_profile", updated);
    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: "super_admin",
      ipAddress,
      action: "admin.user_updated",
      result: "success",
      entityType: "Users",
      entityId: targetId,
      details: `Updated ${updated.email}: role=${updated.role}, status=${updated.accountStatus}`,
    });

    return json({
      success: true,
      user: { ...updated, portalRole: getEffectivePortalRole(updated) },
    });
  }

  if (adminUserPatchMatch && adminUserPatchMatch[1] && method === "DELETE") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const targetId = adminUserPatchMatch[1];
    const target = findUserById(targetId);
    if (!target) return err("User not found.", 404);
    if (
      target.id === actor.id ||
      target.id === "usr-super-admin" ||
      getEffectivePortalRole(target) === "super_admin"
    ) {
      return err("Protected Super Admin accounts cannot be deleted here.", 400);
    }

    const removed = deleteRegisteredUser(targetId);
    if (!removed) return err("User not found.", 404);

    const sheetsResult = await syncUserToGoogleSheets("delete", removed);
    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: "super_admin",
      ipAddress,
      action: "admin.user_deleted",
      result: "success",
      entityType: "Users",
      entityId: targetId,
      details: `Removed user ${removed.email} (${removed.role}); Sheets sync=${sheetsResult.synced}`,
    });

    return json({ success: true, removed, sheetsSync: sheetsResult });
  }

  if (pathname === "/api/admin/users/clear-non-admin" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const removed = clearRegisteredUsers({ preserveSuperAdmins: true });
    const sheetsSync = await clearUsersInGoogleSheets({
      preserveSuperAdmins: true,
      actorEmail: actor.email,
    });
    const remainingCount = listRegisteredUsers().length;

    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: "super_admin",
      ipAddress,
      action: "admin.users_cleared",
      result: "success",
      entityType: "Users",
      entityId: actor.id,
      details: `Removed ${removed.length} non-admin users (kept ${remainingCount} Super Admin); Sheets sync=${sheetsSync.synced}`,
    });

    return json({
      success: true,
      removedCount: removed.length,
      remainingCount,
      sheetsSync,
    });
  }

  if (pathname === "/api/admin/audit-logs" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const logs = queryAuditLogs({
      search: url.searchParams.get("search") || undefined,
      action: url.searchParams.get("action") || undefined,
      result: url.searchParams.get("result") || undefined,
      startDate: url.searchParams.get("startDate") || undefined,
      endDate: url.searchParams.get("endDate") || undefined,
    });
    return json({ logs });
  }

  if (pathname === "/api/admin/audit-logs/export" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const logs = queryAuditLogs({
      search: url.searchParams.get("search") || undefined,
      action: url.searchParams.get("action") || undefined,
      result: url.searchParams.get("result") || undefined,
    });
    return new Response(formatAuditLogsCsv(logs), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="trustgrid-audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  }

  if (pathname === "/api/admin/notifications" && method === "GET") {
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    return json({ notifications: listNotificationsForUser(actor) });
  }

  const adminNotifRead = pathname.match(/^\/api\/admin\/notifications\/([^/]+)\/read$/);
  if (adminNotifRead && adminNotifRead[1] && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const ok = markNotificationReadForUser(adminNotifRead[1], actor.id);
    return json({ success: ok });
  }

  if (pathname === "/api/admin/notifications/read-all" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const updated = markAllNotificationsReadForUser(actor);
    return json({ success: true, updated });
  }

  return null;
}

export function isForbiddenError(e: unknown): e is ForbiddenError {
  return e instanceof ForbiddenError;
}
