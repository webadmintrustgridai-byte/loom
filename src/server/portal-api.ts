import crypto from "node:crypto";
import { SCREENING_ASSIGNMENTS } from "../lib/assignments";
import {
  validateAcademicYear,
  validateApplicationNumber,
  validateEmail,
  validateFullName,
  validatePassword,
  validatePhone,
  validateSemester,
} from "../lib/validation";
import {
  buildCandidateSubmissionsCsv,
  CANDIDATE_CSV_FILENAME,
  fetchCentralStudentContacts,
  mergeUsersWithCentralContacts,
} from "./candidate-csv";
import { writeAuditLog, formatAuditLogsCsv, queryAuditLogs } from "./audit-logs";
import {
  CentralAuthError,
  beginCentralAdminMfaEnrollment,
  buildStudentPassword,
  clearCentralAuthCookieHeaders,
  clearCentralAdminMfaCookieHeaders,
  completeCentralAdminMfaEnrollment,
  fieldErrorsOf,
  isCentralAuthEnabled,
  logoutCentralCandidate,
  registerCentralCandidate,
  resendCentralSignupCode,
  signInCentralAdmin,
  signInCentralCandidate,
  verifyCentralSignupCode,
  writeCentralAuditLog,
} from "./central-auth";
import type { CentralStep } from "./central/core.js";
import {
  getCentralAdminIdentity,
  getCentralCandidateIdentity,
  toCentralAdminProfile,
  toCentralCandidateProfile,
} from "./central-session-context";
import {
  getCentralCandidateDashboard,
  provisionCandidates,
  syncSupabaseAndSheetCandidates,
  updateCandidateVideoAccess,
} from "./central-provisioning";
import {
  clearAdminSessionCookieHeader,
  clearSessionCookieHeader,
  createAdminSessionCookieHeader,
  createSessionCookieHeader,
  getAdminSessionProfile,
  getAuthenticatedUser,
  getOptionalAuthenticatedUser,
  getSessionUserProfile,
  isAdminOrReviewerRole,
  KNOWN_USERS,
  requireAdminPortalUser,
  requireStudentPortalUser,
} from "./auth";
import { runInBackground } from "./background";
import { getVideoById, listVideos } from "./db";
import { commitChanges } from "./durable-store";
import {
  err,
  getAppOrigin,
  isCalendarDate,
  json,
  readJsonObject,
  RequestError,
  text,
  tooManyRequests,
} from "./http";
import { isServerlessRuntime } from "./json-persistence";
import {
  listNotificationsForUser,
  markAllNotificationsReadForUser,
  markNotificationReadForUser,
  notifyOnReviewCompleted,
  subscribeToNotifications,
} from "./notifications";
import { createPasswordResetLink, handlePasswordRequest } from "./password-api";
import {
  buildDailyStatusMetrics,
  generateDailyStatusReport,
  listDailyReports,
  renderDailyReportPdf,
} from "./reports";
import {
  checkRateLimit,
  checkSharedRateLimit,
  createCsrfCookieHeader,
  createCsrfToken,
  extractClientIp,
  sanitizePlainText,
} from "./security";
import {
  buildSheetExportPayload,
  buildSheetVideoPayload,
  buildVideoLinks,
  clearUsersInGoogleSheets,
  ensureSpreadsheetSchema,
  querySheetsViaAppsScript,
  resolvePublicBaseUrl,
  SHEET_SCHEMA,
  syncBulkToGoogleSheets,
  syncReviewToGoogleSheets,
  syncSubmissionToGoogleSheets,
  syncUserToGoogleSheets,
  syncVideoToGoogleSheets,
  testSheetsConnection,
} from "./sheets";
import { generateSignedPlaybackToken, readVideoFile, videoFileExists } from "./storage";
import {
  announceSubmission,
  handleStudentSubmissionsRequest,
  publishSubmission,
  syncStudentSummaryToGoogleSheets,
} from "./student-submissions-api";
import {
  applyReviewAction,
  computeAdminDashboardStats,
  computeAnalyticsDashboardData,
  getSubmissionById,
  searchAndFilterSubmissions,
  updateSubmissionCmsStatus,
  type ReviewActionInput,
} from "./submissions";
import type { SubmissionRecord, VideoRecord } from "./types";
import {
  clearRegisteredUsers,
  countActiveSuperAdmins,
  createRegisteredUser,
  deleteRegisteredUser,
  findStudentByApplicationNumber,
  findStudentByPhone,
  findUserByEmail,
  findUserById,
  generateApplicationNumber,
  getEffectivePortalRole,
  isEnvironmentManagedUser,
  listRegisteredUsers,
  toSafeUser,
  updateRegisteredUser,
  upsertCentralStudentUserRecord,
  verifyUserPassword,
  type SafeUserProfile,
} from "./users";
import {
  ensureStudentWordPressPage,
  getWordPressParentPageInfo,
  isVideoSyncedToCurrentWordPress,
  syncWordPressSubmission,
  testWordPressConnection,
} from "./wordpress";
import { statusLabel } from "../lib/utils";

const PHONE_TAKEN = "A student account with this phone number is already registered.";
const APPLICATION_NUMBER_TAKEN = "Another student account already uses this application number.";

function findStudentByIdentifier(identifier: string) {
  return identifier.includes("@") ? findUserByEmail(identifier) : findStudentByPhone(identifier);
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

/** Adds a newly registered student to the CMS and the Users sheet without holding up the reply. */
function announceNewStudent(
  student: SafeUserProfile,
  appOrigin: string,
  extra?: { candidateId?: string; dateOfBirth?: string | null },
): void {
  runInBackground("student registration sync", async () => {
    const page = await ensureStudentWordPressPage(student, appOrigin);
    if (!page.synced) console.warn(`[cms] Student page not created: ${page.reason}`);
    const latest = findUserById(student.id);
    const row = await syncUserToGoogleSheets("register", {
      ...(latest ? toSafeUser(latest) : student),
      ...(extra?.candidateId ? { candidateId: extra.candidateId } : {}),
      ...(extra?.dateOfBirth ? { dateOfBirth: extra.dateOfBirth } : {}),
      registrationDate: student.createdAt,
      applicationStatus: "Registered",
    });
    if (!row.synced) console.warn(`[sheets] User row not synced: ${row.reason}`);
  });
}

/** Opens the account that a new student uses in all four applications, or says why not. */
async function createCentralStudent(
  request: Request,
  details: { name: string; email: string; phone: string; dateOfBirth: string },
): Promise<Response> {
  try {
    const created = await registerCentralCandidate(request, details);
    const headers = new Headers();
    for (const cookie of created.cookieHeaders) headers.append("Set-Cookie", cookie);
    return json(
      {
        success: true,
        user: null,
        step: created.step,
        email: created.profile.email,
        message: created.message,
      },
      201,
      headers,
    );
  } catch (error) {
    if (!(error instanceof CentralAuthError)) throw error;
    return err(error.message, error.status, { fieldErrors: fieldErrorsOf(error.code) });
  }
}

/** Slows down password guessing both per address and per account. */
async function limitSignIn(
  request: Request,
  bucket: string,
  identifier: string,
): Promise<Response | null> {
  const message = "Too many sign-in attempts. Please wait a few minutes and try again.";
  const byAddress = await checkSharedRateLimit(request, bucket, 60, 60_000);
  if (!byAddress.allowed) return tooManyRequests(message, byAddress.retryAfterSec);
  const byAccount = await checkSharedRateLimit(
    request,
    `${bucket}_account`,
    10,
    10 * 60_000,
    identifier.toLowerCase(),
  );
  return byAccount.allowed ? null : tooManyRequests(message, byAccount.retryAfterSec);
}

function readDateParam(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  if (!isCalendarDate(value)) throw new RequestError("Dates must use the format YYYY-MM-DD.");
  return value;
}

function readNumberParam(url: URL, name: string): number | undefined {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new RequestError(`${name} must be a positive number.`);
  }
  return number;
}

/** Fields shown in lists. Full records carry review history and notes, which lists never use. */
function toQueueRow(submission: SubmissionRecord) {
  return {
    submissionId: submission.submissionId,
    studentName: submission.studentName,
    studentEmail: submission.studentEmail,
    studentPhone: submission.studentPhone,
    year: submission.year,
    semester: submission.semester,
    applicationNumber: submission.applicationNumber,
    title: submission.title,
    uploadTimestamp: submission.uploadTimestamp,
    durationSec: submission.durationSec,
    cmsUrl: submission.cmsEntryId ? submission.cmsUrl : undefined,
    cmsSyncStatus: submission.cmsSyncStatus,
    cmsSyncError: submission.cmsSyncError,
    reviewStatus: submission.reviewStatus,
    reviewerName: submission.reviewerName,
    resubmissionCount: submission.resubmissionCount,
  };
}

function listReviewers() {
  return listRegisteredUsers()
    .filter((user) => getEffectivePortalRole(user) !== "student")
    .map((user) => ({ id: user.id, name: user.name }));
}

function readAuditFilters(url: URL) {
  return {
    search: url.searchParams.get("search") || undefined,
    action: url.searchParams.get("action") || undefined,
    result: url.searchParams.get("result") || undefined,
    startDate: readDateParam(url, "startDate"),
    endDate: readDateParam(url, "endDate"),
  };
}

const STUDENT_PAGE_BATCH_MS = 20_000;

/** Asks the sign-in page for the code that completes a central sign-in. */
function centralStepResponse(result: CentralStep): Response {
  const headers = new Headers();
  for (const cookie of result.cookieHeaders) headers.append("Set-Cookie", cookie);
  return json(
    { success: false, error: result.message, fieldErrors: { code: result.message } },
    401,
    headers,
  );
}

export async function handlePortalApiRequest(
  request: Request,
  url: URL,
  method: string,
): Promise<Response | null> {
  const pathname = url.pathname;
  const ipAddress = extractClientIp(request);

  const passwordResponse = await handlePasswordRequest(request, url, method);
  if (passwordResponse) return passwordResponse;
  const submissionsResponse = await handleStudentSubmissionsRequest(request, url, method);
  if (submissionsResponse) return submissionsResponse;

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
    // Instances do not share events, and an open stream would keep one running for every visitor.
    // 204 tells the browser to stop reconnecting; the app then relies on periodic refreshes.
    if (isServerlessRuntime()) return new Response(null, { status: 204 });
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
    const body = await readJsonObject(request);
    const email = validateEmail(text(body["email"]));
    const limited = await limitSignIn(request, "student_login", email.normalized);
    if (limited) return limited;
    const user = email.valid ? findUserByEmail(email.normalized) : null;
    const passwordMatches = verifyUserPassword(text(body["password"]), user);
    if (!user || !passwordMatches) {
      return err("A valid student email and password are required to start a session.", 401);
    }
    if (isAdminOrReviewerRole(user)) {
      return err(
        "Administrator accounts must sign in through the dedicated Admin Portal at /admin/login.",
        403,
      );
    }
    if (user.accountStatus === "suspended") {
      return err("This student account has been suspended. Please contact support.", 403);
    }

    const checks = {
      name: validateFullName(text(body["name"])),
      phone: validatePhone(text(body["phone"])),
      year: validateAcademicYear(text(body["year"])),
      semester: validateSemester(text(body["semester"])),
      applicationNumber: validateApplicationNumber(
        text(body["applicationNumber"]) || user.applicationNumber || generateApplicationNumber(),
      ),
    };
    const fieldErrors = Object.fromEntries(
      Object.entries(checks)
        .filter(([, check]) => !check.valid)
        .map(([name, check]) => [name, check.error ?? "This value is not valid."]),
    );
    const firstError = Object.values(fieldErrors)[0];
    if (firstError) return err(firstError, 400, { fieldErrors });
    if (findStudentByPhone(checks.phone.normalized, user.id)) return err(PHONE_TAKEN, 409);
    if (findStudentByApplicationNumber(checks.applicationNumber.normalized, user.id)) {
      return err(APPLICATION_NUMBER_TAKEN, 409);
    }

    const organization = sanitizePlainText(body["organization"], 120);
    const updated = updateRegisteredUser(user.id, {
      name: checks.name.normalized,
      phone: checks.phone.normalized,
      year: checks.year.normalized,
      semester: checks.semester.normalized,
      applicationNumber: checks.applicationNumber.normalized,
      ...(organization ? { organization } : {}),
    });
    if (!updated) return err("Student account not found.", 404);
    await commitChanges();
    writeAuditLog({
      userId: updated.id,
      userName: updated.name,
      userEmail: updated.email,
      userRole: "student",
      ipAddress,
      action: "student.checkin",
      result: "success",
      entityType: "Users",
      entityId: updated.id,
      details: "Student checked in and confirmed their details.",
    });
    runInBackground("user row", () => syncUserToGoogleSheets("update_profile", updated));

    const headers = new Headers();
    headers.append("Set-Cookie", createSessionCookieHeader(updated.id, "student", request));
    headers.append("Set-Cookie", createCsrfCookieHeader(createCsrfToken(), request));
    return json(
      {
        success: true,
        user: { ...sanitizeUserForStudent(updated), portalRole: "student" },
        message: "Student session started successfully.",
      },
      200,
      headers,
    );
  }

  if (pathname === "/api/student/auth/register" && method === "POST") {
    const limit = await checkSharedRateLimit(request, "student_register", 60, 60_000);
    if (!limit.allowed) {
      return tooManyRequests(
        "Too many registration attempts. Please try again shortly.",
        limit.retryAfterSec,
      );
    }
    const body = await readJsonObject(request);
    const nameRes = validateFullName(text(body["name"]));
    const emailRes = validateEmail(text(body["email"]));
    const phoneRes = validatePhone(text(body["phone"]));
    const details = {
      name: nameRes.normalized,
      email: emailRes.normalized,
      phone: phoneRes.normalized,
      dateOfBirth: text(body["dateOfBirth"]),
    };

    const fieldErrors: Record<string, string> = {};
    if (!nameRes.valid) fieldErrors["name"] = nameRes.error ?? "Invalid name.";
    if (!emailRes.valid) fieldErrors["email"] = emailRes.error ?? "Invalid email address.";
    if (!phoneRes.valid) fieldErrors["phone"] = phoneRes.error ?? "Invalid phone number.";

    if (isCentralAuthEnabled()) {
      const problem = Object.values(fieldErrors)[0];
      if (problem) return err(problem, 400, { fieldErrors });
      return createCentralStudent(request, details);
    }

    const appRes = validateApplicationNumber(
      text(body["applicationNumber"]) || generateApplicationNumber(),
    );
    // The form asks for the date of birth, and the password is made from the details.
    const automatic = body["password"] === undefined ? buildStudentPassword(details) : null;
    const password = automatic ? automatic.password : text(body["password"]);
    const passwordRes = validatePassword(password);

    if (!appRes.valid) {
      fieldErrors["applicationNumber"] = appRes.error ?? "Invalid application number.";
    }
    if (automatic) Object.assign(fieldErrors, { ...automatic.fieldErrors, ...fieldErrors });
    else if (!passwordRes.valid) fieldErrors["password"] = passwordRes.error ?? "Invalid password.";
    else if (password !== text(body["confirmPassword"])) {
      fieldErrors["confirmPassword"] = "Password and confirm password do not match.";
    }
    const firstError = Object.values(fieldErrors)[0];
    if (firstError) return err(firstError, 400, { fieldErrors });

    if (findUserByEmail(emailRes.normalized)) {
      return err("An account with this email address is already registered. Please sign in.", 409);
    }
    if (findStudentByPhone(phoneRes.normalized)) {
      return err(`${PHONE_TAKEN} Please sign in.`, 409);
    }
    if (findStudentByApplicationNumber(appRes.normalized)) {
      return err(APPLICATION_NUMBER_TAKEN, 409);
    }

    const created = createRegisteredUser({
      name: nameRes.normalized,
      email: emailRes.normalized,
      phone: phoneRes.normalized,
      applicationNumber: appRes.normalized,
      organization: sanitizePlainText(body["organization"], 120) || "Student Portal",
      designation: sanitizePlainText(body["designation"], 80) || "Student",
      password,
      role: "student",
      userCategory: "student",
      authMode: "password",
    });
    await commitChanges();

    writeAuditLog({
      userId: created.id,
      userName: created.name,
      userEmail: created.email,
      userRole: "student",
      ipAddress,
      action: "student.registered",
      result: "success",
      entityType: "Users",
      entityId: created.id,
      details: `Registered student account (application ${appRes.normalized}).`,
    });
    announceNewStudent(created, getAppOrigin(request));

    const headers = new Headers();
    headers.append("Set-Cookie", createSessionCookieHeader(created.id, created.role, request));
    headers.append("Set-Cookie", createCsrfCookieHeader(createCsrfToken(), request));
    return json(
      {
        success: true,
        user: { ...sanitizeUserForStudent(created), portalRole: "student" },
        message: "Student account registered successfully.",
      },
      201,
      headers,
    );
  }

  if (pathname === "/api/student/auth/verify-signup" && method === "POST") {
    if (!isCentralAuthEnabled()) {
      return err("Central signup verification is not enabled.", 404);
    }
    const body = await readJsonObject(request);
    const code = text(body["code"]).trim();
    if (!/^\d{6,10}$/.test(code)) {
      return err("Enter the verification code using digits only.", 400, {
        fieldErrors: { code: "Enter the verification code using digits only." },
      });
    }
    try {
      const verified = await verifyCentralSignupCode(request, code);
      const profile = toCentralCandidateProfile({
        portalUserId: verified.candidateId,
        candidateId: verified.candidateId,
        fullName: verified.fullName,
        email: verified.email,
        mobileNumber: verified.mobileNumber,
      });
      announceNewStudent(profile, getAppOrigin(request), {
        candidateId: verified.candidateId,
        dateOfBirth: verified.dateOfBirth,
      });
      const headers = new Headers();
      for (const cookie of verified.cookieHeaders) headers.append("Set-Cookie", cookie);
      return json(
        {
          success: true,
          verified: true,
          candidateId: verified.candidateId,
          email: verified.email,
          generatedPassword: verified.generatedPassword,
          message: verified.message,
          user: null,
        },
        200,
        headers,
      );
    } catch (error) {
      if (error instanceof CentralAuthError) {
        return err(error.message, error.status, {
          fieldErrors: error.code === "restart" ? { restart: error.message } : {},
        });
      }
      throw error;
    }
  }

  if (pathname === "/api/student/auth/resend-signup" && method === "POST") {
    if (!isCentralAuthEnabled()) {
      return err("Central signup verification is not enabled.", 404);
    }
    try {
      const resent = await resendCentralSignupCode(request);
      const headers = new Headers();
      for (const cookie of resent.cookieHeaders) headers.append("Set-Cookie", cookie);
      return json(
        {
          success: true,
          step: resent.step,
          email: resent.email,
          message: resent.message,
          user: null,
        },
        200,
        headers,
      );
    } catch (error) {
      if (error instanceof CentralAuthError) {
        return err(error.message, error.status, {
          fieldErrors: error.code === "restart" ? { restart: error.message } : {},
        });
      }
      throw error;
    }
  }

  if (pathname === "/api/student/auth/login" && method === "POST") {
    const body = await readJsonObject(request);
    const rawIdentifier = (text(body["identifier"]) || text(body["email"])).trim();
    const password = text(body["password"]);
    if (!rawIdentifier || !password) {
      return err("Email address and password are required.", 400);
    }
    const check = rawIdentifier.includes("@")
      ? validateEmail(rawIdentifier)
      : validatePhone(rawIdentifier);
    if (!check.valid) return err("Enter a valid registered email address or phone number.", 400);
    const limited = await limitSignIn(request, "student_login", check.normalized);
    if (limited) return limited;

    if (isCentralAuthEnabled()) {
      if (!rawIdentifier.includes("@")) {
        return err("Sign in with the email address registered to your candidate profile.", 400);
      }
      try {
        const centralSession = await signInCentralCandidate(
          check.normalized,
          password,
          text(body["code"]),
          request,
        );
        if (centralSession.step) return centralStepResponse(centralSession);
        const profile = toCentralCandidateProfile(centralSession.identity);
        const hydrated = upsertCentralStudentUserRecord({
          id: centralSession.identity.portalUserId,
          candidateId: centralSession.identity.candidateId,
          name: centralSession.identity.fullName,
          email: centralSession.identity.email,
          phone: centralSession.identity.mobileNumber,
        });
        const origin = getAppOrigin(request);
        runInBackground("student central login sync", async () => {
          const target = hydrated || profile;
          if (!target.wordpressPageUrl) {
            const pageRes = await ensureStudentWordPressPage(target, origin).catch(() => null);
            const updatedUser = findUserById(target.id) || target;
            await syncUserToGoogleSheets("update_profile", {
              ...updatedUser,
              candidateId: centralSession.identity.candidateId,
              ...(pageRes?.cmsEntryId ? { wordpressPageId: pageRes.cmsEntryId } : {}),
              ...(pageRes?.cmsUrl ? { wordpressPageUrl: pageRes.cmsUrl } : {}),
            });
          } else {
            await syncUserToGoogleSheets("update_profile", {
              ...target,
              candidateId: centralSession.identity.candidateId,
            });
          }
        });
        const headers = new Headers({
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        for (const cookie of centralSession.cookieHeaders) headers.append("Set-Cookie", cookie);
        headers.append("Set-Cookie", createCsrfCookieHeader(createCsrfToken(), request));
        return new Response(
          JSON.stringify({
            success: true,
            user: { ...sanitizeUserForStudent(profile), portalRole: "student" },
            message: "Signed in successfully.",
          }),
          { status: 200, headers },
        );
      } catch (error) {
        if (error instanceof CentralAuthError) {
          return err(error.message, error.status, {
            fieldErrors: error.code === "restart" ? { restart: error.message } : {},
          });
        }
        throw error;
      }
    }

    const existing = findStudentByIdentifier(check.normalized);
    const passwordMatches = verifyUserPassword(password, existing);
    if (!existing || !passwordMatches) {
      writeAuditLog({
        userId: existing?.id || "anonymous",
        userName: existing?.name || "Unknown",
        userEmail: existing?.email || check.normalized,
        userRole: "student",
        ipAddress,
        action: "auth.login",
        result: "failure",
        entityType: "Session",
        entityId: check.normalized,
        details: "Student login failed due to invalid credentials.",
      });
      return err("The email address or password is not correct.", 401);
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
    const headers = new Headers();
    headers.append("Set-Cookie", clearSessionCookieHeader(request));
    if (isCentralAuthEnabled()) {
      try {
        for (const cookie of await logoutCentralCandidate(request)) {
          headers.append("Set-Cookie", cookie);
        }
      } catch (error) {
        for (const cookie of clearCentralAuthCookieHeaders(request)) {
          headers.append("Set-Cookie", cookie);
        }
        if (error instanceof CentralAuthError) {
          return json(
            {
              success: false,
              message:
                "You have been signed out on this device, but remote session revocation could not be confirmed.",
            },
            error.status,
            headers,
          );
        }
        throw error;
      }
    }
    return json({ success: true, message: "Signed out successfully." }, 200, headers);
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
    if (isCentralAuthEnabled()) {
      const identity = getCentralCandidateIdentity(request);
      if (!identity) return json({ authenticated: false, user: null }, 200);
      const profile = toCentralCandidateProfile(identity);
      return json(
        {
          authenticated: true,
          user: { ...sanitizeUserForStudent(profile), portalRole: "student" },
        },
        200,
      );
    }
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
    if (user.candidateId) {
      return err(
        "Candidate master details are managed by program administrators. Contact support to request a correction.",
        403,
      );
    }
    const body = await readJsonObject(request);

    const updates: Parameters<typeof updateRegisteredUser>[1] = {};
    if (body["name"] !== undefined) {
      const n = validateFullName(String(body["name"]));
      if (!n.valid) return err(n.error || "Invalid full name.", 400);
      updates.name = n.normalized;
    }
    if (body["phone"] !== undefined) {
      const p = validatePhone(String(body["phone"]));
      if (!p.valid) return err(p.error || "Invalid phone number.", 400);
      if (findStudentByPhone(p.normalized, user.id)) return err(PHONE_TAKEN, 409);
      updates.phone = p.normalized;
    }
    if (body["applicationNumber"] !== undefined) {
      const rawApp = String(body["applicationNumber"]).trim();
      if (rawApp) {
        const a = validateApplicationNumber(rawApp);
        if (!a.valid) return err(a.error || "Invalid application number.", 400);
        if (findStudentByApplicationNumber(a.normalized, user.id)) {
          return err(APPLICATION_NUMBER_TAKEN, 409);
        }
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
    await commitChanges();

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

    runInBackground("user row", () => syncUserToGoogleSheets("update_profile", updated));
    return json({
      success: true,
      user: { ...sanitizeUserForStudent(updated), portalRole: "student" },
    });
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
    const ok = markNotificationReadForUser(studentNotifRead[1], user);
    return ok ? json({ success: true }) : err("Notification not found.", 404);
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
    const body = await readJsonObject(request);
    const emailRes = validateEmail(text(body["email"]));
    const password = text(body["password"]);
    if (!emailRes.valid || !password) {
      return err(emailRes.error || "Email address and password are required.", 400);
    }
    const limited = await limitSignIn(request, "admin_login", emailRes.normalized);
    if (limited) return limited;

    if (isCentralAuthEnabled()) {
      try {
        const session = await signInCentralAdmin(
          emailRes.normalized,
          password,
          text(body["mfaCode"]),
          request,
        );
        if (session.step) return centralStepResponse(session);
        const profile = toCentralAdminProfile(session.identity);
        if (session.identity.role === "super_admin") {
          await Promise.race([
            syncSupabaseAndSheetCandidates().catch((syncErr: unknown) => {
              console.warn("[central-auth] Admin login candidate sync failed:", syncErr);
              return null;
            }),
            new Promise((resolve) => setTimeout(resolve, 8_000)),
          ]);
        }
        const headers = new Headers({
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        for (const cookie of session.cookieHeaders) headers.append("Set-Cookie", cookie);
        headers.append("Set-Cookie", createCsrfCookieHeader(createCsrfToken(), request));
        return new Response(
          JSON.stringify({
            success: true,
            user: { ...profile, portalRole: session.identity.role },
            message: "Signed in to Super Admin Portal.",
          }),
          { status: 200, headers },
        );
      } catch (error) {
        if (error instanceof CentralAuthError) {
          return err(error.message, error.status, {
            fieldErrors: error.code === "mfa_not_enrolled" ? { mfaSetup: error.message } : {},
          });
        }
        throw error;
      }
    }

    const existing = findUserByEmail(emailRes.normalized);
    const passwordMatches = verifyUserPassword(password, existing);
    if (!existing || !passwordMatches) {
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
    if (process.env["NODE_ENV"] === "production" || isCentralAuthEnabled()) {
      return err("Demo authentication is disabled in production.", 404);
    }
    const body = await readJsonObject(request);
    const requested = body["role"] === "reviewer" ? "reviewer" : "super_admin";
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

  if (pathname === "/api/admin/auth/mfa/enroll" && method === "POST") {
    if (!isCentralAuthEnabled()) return err("Central Super Admin MFA is not enabled.", 404);
    const body = await readJsonObject(request);
    const email = validateEmail(text(body["email"]));
    const password = text(body["password"]);
    if (!email.valid || !password) {
      return err(email.error || "Email address and password are required.", 400);
    }
    const limited = await limitSignIn(request, "admin_mfa_enroll", email.normalized);
    if (limited) return limited;
    try {
      const enrollment = await beginCentralAdminMfaEnrollment(email.normalized, password, request);
      const headers = new Headers();
      for (const cookie of enrollment.cookieHeaders) headers.append("Set-Cookie", cookie);
      return json(
        { success: true, factorId: enrollment.factorId, qrCode: enrollment.qrCode },
        200,
        headers,
      );
    } catch (error) {
      if (error instanceof CentralAuthError) return err(error.message, error.status);
      throw error;
    }
  }

  if (pathname === "/api/admin/auth/mfa/enroll/verify" && method === "POST") {
    if (!isCentralAuthEnabled()) return err("Central Super Admin MFA is not enabled.", 404);
    const body = await readJsonObject(request);
    const factorId = text(body["factorId"]);
    const code = text(body["code"]);
    if (!factorId || !/^\d{6}$/.test(code)) {
      return err("Enter the six-digit authenticator code.", 400);
    }
    try {
      const enrollment = await completeCentralAdminMfaEnrollment(request, factorId, code);
      const profile = toCentralAdminProfile(enrollment.identity);
      const headers = new Headers({
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      for (const cookie of enrollment.cookieHeaders) headers.append("Set-Cookie", cookie);
      headers.append("Set-Cookie", createCsrfCookieHeader(createCsrfToken(), request));
      return new Response(
        JSON.stringify({
          success: true,
          user: { ...profile, portalRole: "super_admin" },
          message: "Super Admin MFA is enabled.",
        }),
        { status: 200, headers },
      );
    } catch (error) {
      if (error instanceof CentralAuthError) return err(error.message, error.status);
      throw error;
    }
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
    const headers = new Headers();
    headers.append("Set-Cookie", clearAdminSessionCookieHeader(request));
    if (isCentralAuthEnabled()) {
      try {
        for (const cookie of await logoutCentralCandidate(request)) {
          headers.append("Set-Cookie", cookie);
        }
      } catch (error) {
        for (const cookie of clearCentralAuthCookieHeaders(request)) {
          headers.append("Set-Cookie", cookie);
        }
        if (error instanceof CentralAuthError) {
          return json(
            {
              success: false,
              message:
                "You have been signed out on this device, but remote session revocation could not be confirmed.",
            },
            error.status,
            headers,
          );
        }
        throw error;
      }
    } else {
      for (const cookie of clearCentralAuthCookieHeaders(request)) {
        headers.append("Set-Cookie", cookie);
      }
    }
    for (const cookie of clearCentralAdminMfaCookieHeaders(request)) {
      headers.append("Set-Cookie", cookie);
    }
    return json({ success: true, message: "Signed out of Super Admin Portal." }, 200, headers);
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

  if (pathname === "/api/admin/central-auth/candidates" && method === "GET") {
    if (!isCentralAuthEnabled()) return err("Central candidate management is not enabled.", 404);
    const admin = getCentralAdminIdentity(request);
    if (!admin || admin.role !== "super_admin") {
      return err("Super Admin access is required for candidate management.", 403);
    }
    const page = Number(url.searchParams.get("page") || "1");
    const pageSize = Number(url.searchParams.get("pageSize") || "25");
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    ) {
      return err("Candidate page settings are not valid.", 400);
    }
    const dashboard = await getCentralCandidateDashboard({
      page,
      pageSize,
      search: url.searchParams.get("search") || "",
    });
    return json({
      ...dashboard,
      page,
      pageSize,
      otherApplications: {
        online_application: "Not Integrated",
        online_testing: "Not Integrated",
        hackathon_submission: "Not Integrated",
      },
    });
  }

  if (pathname === "/api/admin/central-auth/provision" && method === "POST") {
    if (!isCentralAuthEnabled()) return err("Central candidate management is not enabled.", 404);
    const admin = getCentralAdminIdentity(request);
    if (!admin || admin.role !== "super_admin") {
      return err("Super Admin access is required for candidate provisioning.", 403);
    }
    const body = await readJsonObject(request);
    const candidateIds = body["candidateIds"];
    if (
      !Array.isArray(candidateIds) ||
      !candidateIds.every((candidateId): candidateId is string => typeof candidateId === "string")
    ) {
      return err("Select approved candidate IDs to continue.", 400);
    }
    const validCandidateIds: string[] = candidateIds;
    const dryRun = typeof body["dryRun"] === "boolean" ? body["dryRun"] : true;
    const batchSize =
      typeof body["batchSize"] === "number" && Number.isInteger(body["batchSize"])
        ? body["batchSize"]
        : undefined;
    try {
      const report = await provisionCandidates({
        candidateIds: validCandidateIds,
        dryRun,
        ...(batchSize !== undefined ? { batchSize } : {}),
        actorAuthUserId: admin.authUserId,
      });
      await writeCentralAuditLog({
        actor_auth_user_id: admin.authUserId,
        action: dryRun ? "candidate.provision_dry_run" : "candidate.provision",
        result: report.counts.failed > 0 || report.counts.needsReview > 0 ? "failure" : "success",
        entity_type: "candidate",
        entity_id: String(validCandidateIds.length),
        ...(report.counts.failed > 0 || report.counts.needsReview > 0
          ? { error_code: "partial_provisioning_result" }
          : {}),
      });
      return json({ success: true, dryRun, ...report });
    } catch (error) {
      if (error instanceof CentralAuthError) return err(error.message, error.status);
      throw error;
    }
  }

  const videoAccessMatch = pathname.match(
    /^\/api\/admin\/central-auth\/candidates\/([^/]+)\/video-access$/,
  );
  if (videoAccessMatch && method === "POST") {
    if (!isCentralAuthEnabled()) return err("Central candidate management is not enabled.", 404);
    const admin = getCentralAdminIdentity(request);
    if (!admin || admin.role !== "super_admin") {
      return err("Super Admin access is required to change candidate access.", 403);
    }
    const statusBody = (await readJsonObject(request))["status"];
    if (
      statusBody !== "approved" &&
      statusBody !== "active" &&
      statusBody !== "suspended" &&
      statusBody !== "revoked"
    ) {
      return err("Choose a valid Loom access state.", 400);
    }
    const candidateId = decodeURIComponent(videoAccessMatch[1] || "");
    try {
      await updateCandidateVideoAccess(candidateId, statusBody, admin.authUserId);
      await writeCentralAuditLog({
        actor_auth_user_id: admin.authUserId,
        action: `candidate.video_access.${statusBody}`,
        result: "success",
        entity_type: "candidate",
        entity_id: candidateId,
      });
      return json({ success: true, candidateId, status: statusBody });
    } catch (error) {
      if (error instanceof CentralAuthError) return err(error.message, error.status);
      throw error;
    }
  }

  if (pathname === "/api/admin/central-auth/sync-candidates" && method === "POST") {
    if (!isCentralAuthEnabled()) return err("Central candidate management is not enabled.", 404);
    const admin = getCentralAdminIdentity(request);
    if (!admin || admin.role !== "super_admin") {
      return err("Super Admin access is required for candidate sync.", 403);
    }
    const summary = await syncSupabaseAndSheetCandidates();
    await commitChanges();
    await writeCentralAuditLog({
      actor_auth_user_id: admin.authUserId,
      action: "candidate.sync_all",
      result: "success",
      entity_type: "candidate",
      entity_id: String(summary.supabaseCandidates),
    }).catch(() => {});
    return json({ success: true, summary });
  }

  // =========================================================================
  // 5. SUPER ADMIN & REVIEWER PORTAL APIS (/api/admin/*)
  // =========================================================================
  if (pathname === "/api/admin/dashboard" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const dashboard = computeAdminDashboardStats();
    return json({
      ...dashboard,
      recentSubmissions: searchAndFilterSubmissions().slice(0, 10).map(toQueueRow),
    });
  }

  if (pathname === "/api/admin/reviewers" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    return json({ reviewers: listReviewers() });
  }

  if (pathname === "/api/admin/submissions" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const submissions = searchAndFilterSubmissions({
      search: url.searchParams.get("search") || undefined,
      status: url.searchParams.get("status") || undefined,
      reviewerId: url.searchParams.get("reviewerId") || undefined,
      dateFrom: readDateParam(url, "dateFrom"),
      dateTo: readDateParam(url, "dateTo"),
      submissionDate: readDateParam(url, "submissionDate"),
      minDurationSec: readNumberParam(url, "minDurationSec"),
      maxDurationSec: readNumberParam(url, "maxDurationSec"),
      minResubmissions: readNumberParam(url, "minResubmissions"),
    });

    return json({ submissions: submissions.map(toQueueRow), total: submissions.length });
  }

  const adminSubDetailMatch = pathname.match(
    /^\/api\/admin\/submissions\/([^/]+)(\/(review|cms-sync))?$/,
  );
  if (adminSubDetailMatch && adminSubDetailMatch[1]) {
    const submissionId = decodeURIComponent(adminSubDetailMatch[1]);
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
      const body = await readJsonObject(request);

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
      // Two reviewers deciding at once: the second save is rejected before anyone is notified.
      await commitChanges();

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
          details: `Status changed from ${statusLabel(previous.reviewStatus)} to ${statusLabel(updated.reviewStatus)}`,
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

      const appOrigin = getAppOrigin(request);
      const decided = previous?.reviewStatus !== updated.reviewStatus;
      runInBackground("review follow-up", async () => {
        if (decided) await notifyOnReviewCompleted(updated, appOrigin);
        const linkedVideo = getVideoById(updated.videoId);
        if (linkedVideo) {
          const buffer =
            !isVideoSyncedToCurrentWordPress(linkedVideo) &&
            (await videoFileExists(linkedVideo.storageKey))
              ? await readVideoFile(linkedVideo.storageKey).catch(() => undefined)
              : undefined;
          const page = await syncWordPressSubmission(
            linkedVideo,
            buffer ? { fileBuffer: buffer } : undefined,
          );
          if (!page.synced) {
            console.warn(`[cms] Review status not published: ${page.reason}`);
          } else if (page.cmsUrl && (!linkedVideo.cmsUrl || !linkedVideo.cmsMediaId)) {
            updateSubmissionCmsStatus(updated.submissionId, {
              cmsSyncStatus: page.cmsMediaId ? "synced" : updated.cmsSyncStatus,
              cmsUrl: page.cmsUrl,
              ...(page.cmsEntryId ? { cmsEntryId: page.cmsEntryId } : {}),
              ...(page.cmsMediaId ? { cmsMediaId: page.cmsMediaId } : {}),
              ...(page.cmsMediaUrl ? { cmsMediaUrl: page.cmsMediaUrl } : {}),
            });
            await commitChanges().catch(() => {});
          }
          const refreshedVideo = getVideoById(updated.videoId) || linkedVideo;
          await syncVideoToGoogleSheets(
            "update",
            buildSheetVideoPayload(refreshedVideo, appOrigin, updated.submissionId),
          ).catch(() => {});
        }
        await syncSubmissionToGoogleSheets("update", updated).catch(() => {});
        const latestReview = updated.reviewHistory.at(-1);
        if (latestReview) {
          await syncReviewToGoogleSheets({
            reviewId: latestReview.id,
            submissionId: updated.submissionId,
            videoId: updated.videoId,
            reviewerId: latestReview.reviewerId,
            reviewerName: latestReview.reviewerName,
            status: latestReview.newStatus,
            comments: latestReview.comments || updated.comments || "",
            rejectionReason: latestReview.rejectionReason || updated.rejectionReason || "",
            createdAt: latestReview.createdAt,
            updatedAt: updated.updatedAt,
          }).catch(() => {});
        }
        await syncStudentSummaryToGoogleSheets(updated.studentId, appOrigin);
      });

      return json({ success: true, submission: updated });
    }

    if (subAction === "cms-sync" && method === "POST") {
      const sub = getSubmissionById(submissionId);
      if (!sub) return err("Submission not found.", 404);
      const video = getVideoById(sub.videoId);
      if (!video) return err("Linked video record not found.", 404);

      const hasFile = await videoFileExists(video.storageKey);
      const outcome = await publishSubmission(
        sub,
        video,
        { ...actor, role: getEffectivePortalRole(actor), ipAddress },
        hasFile ? () => readVideoFile(video.storageKey) : undefined,
      );
      await commitChanges();
      if (!outcome.published) {
        return err(outcome.submission.cmsSyncError || "CMS sync failed.", 502, {
          submission: outcome.submission,
        });
      }
      announceSubmission(outcome.submission, getAppOrigin(request), {
        isNew: false,
        published: true,
      });
      return json({
        success: true,
        submission: outcome.submission,
        cmsUrl: outcome.submission.cmsUrl,
      });
    }
  }

  if (pathname === "/api/admin/analytics" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    return json(computeAnalyticsDashboardData());
  }

  if (pathname === "/api/admin/reports/daily" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const reportDate = readDateParam(url, "date");
    const liveMetrics = buildDailyStatusMetrics(reportDate);
    return json({
      liveSnapshot: liveMetrics,
      reports: listDailyReports(),
    });
  }

  if (pathname === "/api/admin/reports/daily/send" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const limit = checkRateLimit(request, "daily_report", 10, 60 * 60_000);
    if (!limit.allowed) {
      return tooManyRequests(
        "Too many reports were sent in the last hour. Please try again later.",
        limit.retryAfterSec,
      );
    }
    const body = await readJsonObject(request);
    const requested = Array.isArray(body["recipients"]) ? body["recipients"].map(String) : [];
    if (requested.length > 10) return err("Send the report to at most 10 recipients.", 400);
    const invalid = requested.filter((email) => !validateEmail(email).valid);
    if (invalid.length > 0) {
      return err(`These email addresses are not valid: ${invalid.join(", ").slice(0, 200)}`, 400);
    }
    const recipientsOverride = requested.map((email) => validateEmail(email).normalized);
    const reportDate = text(body["reportDate"]) || undefined;
    if (reportDate && !isCalendarDate(reportDate)) {
      return err("The report date must use the format YYYY-MM-DD.", 400);
    }

    const report = await generateDailyStatusReport({
      reportDate,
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
    const reportDate = readDateParam(url, "date") ?? new Date().toISOString().slice(0, 10);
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
    const tab = url.searchParams.get("tab") || "Submissions";
    if (!Object.hasOwn(SHEET_SCHEMA, tab) && !["AssessmentTopics", "DailyReports"].includes(tab)) {
      return err("Unknown worksheet.", 400);
    }
    const result = await querySheetsViaAppsScript(tab);
    return json({ tab, ...result });
  }

  if (pathname === "/api/admin/cms/sheets-export" && method === "GET") {
    const configuredSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"]?.trim() ?? "";
    const providedHeader =
      request.headers.get("x-webhook-secret")?.trim() ||
      request.headers
        .get("authorization")
        ?.replace(/^Bearer\s+/i, "")
        .trim() ||
      "";
    let secretAuthorized = false;
    if (configuredSecret && providedHeader) {
      const a = Buffer.from(configuredSecret);
      const b = Buffer.from(providedHeader);
      secretAuthorized = a.length === b.length && crypto.timingSafeEqual(a, b);
    }
    if (!secretAuthorized) {
      requireAdminPortalUser(request, ["super_admin"]);
    }
    const contacts = await fetchCentralStudentContacts();
    const payload = buildSheetExportPayload(
      {
        users: mergeUsersWithCentralContacts(listRegisteredUsers(), contacts),
        videos: listVideos(),
        submissions: searchAndFilterSubmissions(),
        activityLogs: queryAuditLogs({ limit: 500 }),
      },
      getAppOrigin(request),
    );
    return json({ success: true, ...payload });
  }

  if (pathname === "/api/admin/cms/sheets-sync-all" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const origin = getAppOrigin(request);
    const body = await readJsonObject(request).catch(() => ({}) as Record<string, unknown>);
    const clearFirst = body["clearFirst"] === true || url.searchParams.get("clear") === "1";
    const contacts = await fetchCentralStudentContacts();
    const result = await syncBulkToGoogleSheets(
      {
        users: mergeUsersWithCentralContacts(listRegisteredUsers(), contacts),
        videos: listVideos(),
        submissions: searchAndFilterSubmissions(),
        activityLogs: queryAuditLogs({ limit: 500 }),
      },
      origin,
      { clearFirst },
    );
    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: "super_admin",
      ipAddress,
      action: "cms.sheets_sync_all",
      result: result.synced ? "success" : "failure",
      entityType: "GoogleSheets",
      entityId: "bulk",
      details: result.synced
        ? `Synchronized ${result.usersCount} users, ${result.videosCount} videos, ${result.submissionsCount} submissions to Google Sheets.`
        : `Google Sheets bulk sync failed: ${result.reason ?? "Unknown error"}`,
    });
    return json({ success: result.synced, ...result }, result.synced ? 200 : 502);
  }

  if (pathname === "/api/admin/cms/pages" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const origin = getAppOrigin(request);
    const [wpStatus, parentInfo] = await Promise.all([
      testWordPressConnection(),
      getWordPressParentPageInfo(),
    ]);
    const students = listRegisteredUsers()
      .filter((u) => getEffectivePortalRole(u) === "student")
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const allSubs = searchAndFilterSubmissions();

    const pages = students.map((student) => {
      const studentEmail = (student.email || "").trim().toLowerCase();
      const studentVids = listVideos({ authorId: student.id }).filter(
        (v) => !v.isSample && !v.supersededBy,
      );
      const emailVids = studentEmail
        ? listVideos().filter(
            (v) =>
              !v.isSample &&
              !v.supersededBy &&
              v.ownerId !== student.id &&
              (v.author.email || "").trim().toLowerCase() === studentEmail,
          )
        : [];
      const activeVideos = [...studentVids, ...emailVids];
      const studentSubs = allSubs.filter(
        (s) =>
          s.studentId === student.id ||
          (studentEmail && (s.studentEmail || "").trim().toLowerCase() === studentEmail),
      );

      const slots = SCREENING_ASSIGNMENTS.map((assignment) => {
        const sub = studentSubs.find((s) => s.assignmentId === assignment.id);
        const vid =
          (sub ? activeVideos.find((v) => v.id === sub.videoId) : undefined) ??
          activeVideos.find((v) => v.assignmentId === assignment.id);
        if (!sub && !vid) {
          return {
            assignmentId: assignment.id,
            number: assignment.number,
            shortTitle: assignment.shortTitle,
            submitted: false,
            reviewStatus: "Pending",
          };
        }
        const videoId = vid?.id || sub!.videoId;
        const links = buildVideoLinks({
          videoId,
          cmsUrl: vid?.cmsUrl || sub?.cmsUrl,
          cmsMediaUrl: vid?.cmsMediaUrl || sub?.cmsMediaUrl,
          appOrigin: origin,
        });
        return {
          assignmentId: assignment.id,
          number: assignment.number,
          shortTitle: assignment.shortTitle,
          submitted: true,
          videoId,
          submissionId: sub?.submissionId || videoId,
          reviewStatus: sub?.reviewStatus || vid?.submissionStatus || "Submitted",
          cmsSyncStatus: sub?.cmsSyncStatus || vid?.cmsSyncStatus || "pending",
          cmsMediaUrl: vid?.cmsMediaUrl || sub?.cmsMediaUrl || "",
          videoLink: links.videoLink,
          portalVideoUrl: links.portalVideoUrl,
        };
      });

      const wpMatchesCurrentOrigin = (() => {
        if (!student.wordpressPageUrl || !wpStatus.cmsOrigin) return false;
        try {
          return new URL(student.wordpressPageUrl).origin === new URL(wpStatus.cmsOrigin).origin;
        } catch {
          return false;
        }
      })();

      return {
        studentId: student.id,
        name: student.name,
        email: student.email,
        phone: student.phone,
        applicationNumber: student.applicationNumber || "",
        createdAt: student.createdAt,
        wordpressPageId: wpMatchesCurrentOrigin ? student.wordpressPageId || "" : "",
        wordpressPageUrl: wpMatchesCurrentOrigin ? student.wordpressPageUrl || "" : "",
        cmsSyncStatus: wpMatchesCurrentOrigin ? "synced" : "pending",
        portalStudentPageUrl: `/admin/students/${encodeURIComponent(student.id)}`,
        submittedCount: slots.filter((s) => s.submitted).length,
        totalAssignments: SCREENING_ASSIGNMENTS.length,
        slots,
      };
    });

    return json({
      wordpress: {
        ...wpStatus,
        parentPageId: parentInfo.parentPageId ?? null,
        parentPageUrl: parentInfo.parentPageUrl ?? null,
        wpAdminUrl: wpStatus.cmsOrigin ? `${wpStatus.cmsOrigin}/wp-admin/` : null,
      },
      pages,
    });
  }

  if (pathname === "/api/admin/cms/sync-student-pages" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const origin = getAppOrigin(request);
    const publicBase = resolvePublicBaseUrl(origin) || origin;
    const requestedStudentId = url.searchParams.get("studentId")?.trim() || "";
    const students = listRegisteredUsers()
      .filter(
        (u) =>
          getEffectivePortalRole(u) === "student" &&
          (!requestedStudentId || u.id === requestedStudentId),
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    // Each student takes several WordPress calls, so a request does what it can in this time and
    // returns where the next one should continue.
    const after = url.searchParams.get("after") ?? "";
    const deadline = Date.now() + STUDENT_PAGE_BATCH_MS;
    let next: string | null = null;
    const results: Array<{
      studentId: string;
      name: string;
      applicationNumber?: string;
      synced: boolean;
      wordpressPageId?: string;
      wordpressPageUrl?: string;
      portalStudentPageUrl?: string;
      videosSynced: number;
      error?: string;
    }> = [];

    for (const student of students.filter((u) => u.id > after)) {
      if (results.length > 0 && Date.now() > deadline) {
        next = results.at(-1)!.studentId;
        break;
      }
      const pageRes = await ensureStudentWordPressPage(student, origin);
      const seenVideoIds = new Set<string>();
      const studentVideos = [
        ...searchAndFilterSubmissions({ studentId: student.id })
          .map((sub) => getVideoById(sub.videoId))
          .filter((v): v is VideoRecord => Boolean(v && !v.isSample && !v.supersededBy)),
        ...listVideos({ authorId: student.id }).filter((v) => !v.isSample && !v.supersededBy),
      ]
        .filter((v) => {
          if (seenVideoIds.has(v.id)) return false;
          seenVideoIds.add(v.id);
          return true;
        })
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

      let videosSynced = 0;
      let latestPageId = pageRes.cmsEntryId;
      let latestPageUrl = pageRes.cmsUrl;
      let lastError = pageRes.reason;

      for (const vid of studentVideos) {
        const buffer =
          !isVideoSyncedToCurrentWordPress(vid) && (await videoFileExists(vid.storageKey))
            ? await readVideoFile(vid.storageKey)
            : undefined;
        const vidRes = await syncWordPressSubmission(
          vid,
          buffer ? { fileBuffer: buffer } : undefined,
        );
        const published = Boolean(vidRes.synced && vidRes.cmsUrl && vidRes.cmsMediaId);
        const owner = updateSubmissionCmsStatus(vid.id, {
          cmsSyncStatus: published ? "synced" : "failed",
          cmsUrl: vidRes.cmsUrl,
          cmsEntryId: vidRes.cmsEntryId,
          cmsMediaId: vidRes.cmsMediaId,
          cmsMediaUrl: vidRes.cmsMediaUrl,
          ...(published ? {} : { cmsSyncError: vidRes.reason ?? "No video media in WordPress." }),
        });
        if (!vidRes.synced && !published) {
          lastError = vidRes.reason || lastError;
          continue;
        }
        if (vidRes.cmsEntryId) latestPageId = vidRes.cmsEntryId;
        if (vidRes.cmsUrl) latestPageUrl = vidRes.cmsUrl;
        const refreshed = getVideoById(vid.id);
        if (refreshed) {
          await syncVideoToGoogleSheets(
            "update",
            buildSheetVideoPayload(refreshed, origin, owner?.submissionId),
          );
        }
        if (published) videosSynced++;
      }

      await commitChanges();
      await syncStudentSummaryToGoogleSheets(student.id, origin);
      const portalStudentPageUrl = `${publicBase}/students/${encodeURIComponent(student.id)}`;

      results.push({
        studentId: student.id,
        name: student.name,
        ...(student.applicationNumber ? { applicationNumber: student.applicationNumber } : {}),
        synced: Boolean(latestPageId && latestPageUrl),
        ...(latestPageId ? { wordpressPageId: latestPageId } : {}),
        ...(latestPageUrl ? { wordpressPageUrl: latestPageUrl } : {}),
        portalStudentPageUrl,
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

    return json({ success: true, totalStudents: students.length, results, next });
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
    const body = await readJsonObject(request);
    const nameRes = validateFullName(text(body["name"]));
    const emailRes = validateEmail(text(body["email"]));
    if (!nameRes.valid) return err(nameRes.error || "Invalid name.", 400);
    if (!emailRes.valid) return err(emailRes.error || "Invalid email.", 400);

    const role = text(body["role"]) || "reviewer";
    if (role !== "student" && role !== "reviewer" && role !== "super_admin") {
      return err("Role must be student, reviewer or super_admin.", 400);
    }
    const details = {
      name: nameRes.normalized,
      email: emailRes.normalized,
      phone: text(body["phone"]).trim(),
      dateOfBirth: text(body["dateOfBirth"]),
    };
    if (role === "student" && isCentralAuthEnabled()) {
      let created: SafeUserProfile;
      try {
        const result = await registerCentralCandidate(request, details);
        created = result.profile;
      } catch (error) {
        if (!(error instanceof CentralAuthError)) throw error;
        return err(error.message, error.status, { fieldErrors: fieldErrorsOf(error.code) });
      }
      announceNewStudent(created, getAppOrigin(request), {
        candidateId: created.id,
        dateOfBirth: details.dateOfBirth,
      });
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
        details: `Super Admin created student account for ${created.email}`,
      });
      return json({ success: true, user: { ...created, portalRole: role } }, 201);
    }

    // A student's password is made from the details. Staff get the one typed here.
    const automatic =
      role === "student" && !text(body["password"]) && buildStudentPassword(details);
    const missing = automatic && Object.values(automatic.fieldErrors)[0];
    if (missing) return err(missing, 400, { fieldErrors: automatic.fieldErrors });
    const password = automatic ? automatic.password : text(body["password"]);
    const passwordRes = validatePassword(password);
    if (!passwordRes.valid) return err(passwordRes.error || "Invalid password.", 400);
    let phone = "";
    if (text(body["phone"]).trim()) {
      const phoneRes = validatePhone(text(body["phone"]));
      if (!phoneRes.valid) return err(phoneRes.error || "Invalid phone number.", 400);
      phone = phoneRes.normalized;
    }
    let applicationNumber = role === "student" ? generateApplicationNumber() : "";
    if (text(body["applicationNumber"]).trim()) {
      const appRes = validateApplicationNumber(text(body["applicationNumber"]));
      if (!appRes.valid) return err(appRes.error || "Invalid application number.", 400);
      applicationNumber = appRes.normalized;
    }
    if (findUserByEmail(emailRes.normalized)) {
      return err("An account with this email address already exists.", 409);
    }
    if (role === "student" && phone && findStudentByPhone(phone)) return err(PHONE_TAKEN, 409);
    if (findStudentByApplicationNumber(applicationNumber)) {
      return err(APPLICATION_NUMBER_TAKEN, 409);
    }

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
    await commitChanges();
    runInBackground("user row", () => syncUserToGoogleSheets("register", created));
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
    const targetId = decodeURIComponent(adminUserPatchMatch[1]);
    const body = await readJsonObject(request);
    const roleUpdate = body["role"];
    const statusUpdate = body["accountStatus"];
    if (
      roleUpdate !== undefined &&
      roleUpdate !== "student" &&
      roleUpdate !== "reviewer" &&
      roleUpdate !== "super_admin"
    ) {
      return err("Role must be student, reviewer or super_admin.", 400);
    }
    if (statusUpdate !== undefined && statusUpdate !== "active" && statusUpdate !== "suspended") {
      return err("Account status must be active or suspended.", 400);
    }
    if (roleUpdate === undefined && statusUpdate === undefined) {
      return err("Provide a role or account status to change.", 400);
    }

    const target = findUserById(targetId);
    if (!target) return err("User not found.", 404);
    const losesAdminAccess =
      getEffectivePortalRole(target) === "super_admin" &&
      ((roleUpdate !== undefined && roleUpdate !== "super_admin") || statusUpdate === "suspended");
    if (losesAdminAccess) {
      if (target.id === actor.id) return err("You cannot remove your own admin access.", 400);
      if (isEnvironmentManagedUser(target)) {
        return err("The primary administrator is set in the server configuration.", 400);
      }
      if (countActiveSuperAdmins(target.id) === 0) {
        return err("At least one active Super Admin must remain.", 400);
      }
    }

    const updated = updateRegisteredUser(targetId, {
      ...(roleUpdate ? { role: roleUpdate, userCategory: roleUpdate } : {}),
      ...(statusUpdate ? { accountStatus: statusUpdate } : {}),
    });
    if (!updated) return err("User not found.", 404);

    await commitChanges();
    runInBackground("user row", () => syncUserToGoogleSheets("update_profile", updated));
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

  const resetLinkMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-link$/);
  if (resetLinkMatch?.[1] && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const target = findUserById(decodeURIComponent(resetLinkMatch[1]));
    if (!target) return err("User not found.", 404);
    if (isEnvironmentManagedUser(target)) {
      return err("The primary administrator's password is set in the server configuration.", 400);
    }
    const link = createPasswordResetLink(request, target.id);
    if (!link) {
      return err("Set APPLICATION_BASE_URL on the server before creating reset links.", 503);
    }
    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: "super_admin",
      ipAddress,
      action: "admin.user_reset_link_created",
      result: "success",
      entityType: "Users",
      entityId: target.id,
      details: `Created a password reset link for ${target.email}`,
    });
    return json({ success: true, link, expiresInMinutes: 60 });
  }

  if (adminUserPatchMatch && adminUserPatchMatch[1] && method === "DELETE") {
    const actor = requireAdminPortalUser(request, ["super_admin"]);
    const targetId = decodeURIComponent(adminUserPatchMatch[1]);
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
    await commitChanges();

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
    const logs = queryAuditLogs(readAuditFilters(url));
    return json({ logs });
  }

  if (pathname === "/api/admin/audit-logs/export" && method === "GET") {
    requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const logs = queryAuditLogs({ ...readAuditFilters(url), limit: 5000 });
    return new Response(formatAuditLogsCsv(logs), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="trustgrid-audit-logs-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  }

  if (pathname === "/api/admin/candidates/export-csv" && method === "GET") {
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const contacts = await fetchCentralStudentContacts();
    const csv = buildCandidateSubmissionsCsv({
      users: listRegisteredUsers(),
      videos: listVideos(),
      submissions: searchAndFilterSubmissions(),
      contacts,
      appOrigin: getAppOrigin(request),
    });
    writeAuditLog({
      userId: actor.id,
      userName: actor.name,
      userEmail: actor.email,
      userRole: getEffectivePortalRole(actor) === "reviewer" ? "reviewer" : "super_admin",
      ipAddress,
      action: "reports.candidate_csv_exported",
      result: "success",
      entityType: "CandidateCSV",
      entityId: CANDIDATE_CSV_FILENAME,
      details: "Downloaded candidate video submissions CSV report.",
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${CANDIDATE_CSV_FILENAME}"`,
        "Cache-Control": "no-store",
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
    const ok = markNotificationReadForUser(adminNotifRead[1], actor);
    return ok ? json({ success: true }) : err("Notification not found.", 404);
  }

  if (pathname === "/api/admin/notifications/read-all" && method === "POST") {
    const actor = requireAdminPortalUser(request, ["super_admin", "reviewer"]);
    const updated = markAllNotificationsReadForUser(actor);
    return json({ success: true, updated });
  }

  const portfolioMatch = pathname.match(/^\/api\/students\/([^/]+)\/portfolio$/);
  if (portfolioMatch?.[1] && method === "GET") {
    const viewer = getAuthenticatedUser(request);
    const requestedId = decodeURIComponent(portfolioMatch[1]);
    const target =
      findUserById(requestedId) ??
      listRegisteredUsers().find(
        (u) => u.candidateId === requestedId || u.applicationNumber === requestedId,
      );
    if (!target) return err("Student not found.", 404);

    const staff = isAdminOrReviewerRole(viewer);
    const isSelf =
      viewer.id === target.id ||
      (Boolean(viewer.candidateId) && viewer.candidateId === target.candidateId);
    if (!staff && !isSelf) {
      return err("You can only view your own assessment page.", 403);
    }

    const origin = getAppOrigin(request);
    const activeVideos = listVideos({ authorId: target.id }).filter(
      (v) => !v.isSample && !v.supersededBy,
    );
    const studentSubs = searchAndFilterSubmissions({ studentId: target.id });

    const slots = SCREENING_ASSIGNMENTS.map((assignment) => {
      const sub = studentSubs.find((s) => s.assignmentId === assignment.id);
      const vid =
        (sub ? activeVideos.find((v) => v.id === sub.videoId) : undefined) ??
        activeVideos.find((v) => v.assignmentId === assignment.id);
      if (!sub && !vid) {
        return {
          assignmentId: assignment.id,
          number: assignment.number,
          shortTitle: assignment.shortTitle,
          title: assignment.title,
          submitted: false,
          reviewStatus: "Not Submitted",
        };
      }
      const videoId = vid?.id || sub!.videoId;
      const links = buildVideoLinks({
        videoId,
        cmsUrl: vid?.cmsUrl || sub?.cmsUrl,
        cmsMediaUrl: vid?.cmsMediaUrl || sub?.cmsMediaUrl,
        appOrigin: origin,
      });
      return {
        assignmentId: assignment.id,
        number: assignment.number,
        shortTitle: assignment.shortTitle,
        title: assignment.title,
        submitted: true,
        videoId,
        submissionId: sub?.submissionId || videoId,
        videoTitle: sub?.title || vid?.title || assignment.title,
        durationSec: sub?.durationSec ?? vid?.durationSec ?? 0,
        submissionMethod: sub?.submissionMethod || vid?.submissionMethod || "recorded",
        playbackUrl: `/api/videos/${encodeURIComponent(videoId)}/playback`,
        portalVideoUrl: links.portalVideoUrl,
        cmsUrl: staff ? vid?.cmsUrl || sub?.cmsUrl : undefined,
        cmsMediaUrl: staff ? vid?.cmsMediaUrl || sub?.cmsMediaUrl : undefined,
        cmsSyncStatus: sub?.cmsSyncStatus || vid?.cmsSyncStatus || "pending",
        reviewStatus: sub?.reviewStatus || vid?.submissionStatus || "Submitted",
        reviewerName: sub?.reviewerName || vid?.reviewerName,
        reviewDate: sub?.reviewDate || vid?.reviewDate,
        comments: sub?.comments || vid?.reviewComments,
        rejectionReason: sub?.rejectionReason || vid?.rejectionReason,
        resubmissionCount: sub?.resubmissionCount ?? vid?.resubmissionCount ?? 0,
        createdAt: sub?.uploadTimestamp || vid?.createdAt || "",
      };
    });

    const completedCount = slots.filter((s) => s.submitted).length;
    return json({
      student: {
        id: target.id,
        candidateId: target.candidateId,
        name: target.name,
        email: target.email,
        phone: target.phone,
        applicationNumber: target.applicationNumber,
        year: target.year,
        semester: target.semester,
        createdAt: target.createdAt,
        wordpressPageUrl: staff ? target.wordpressPageUrl : undefined,
      },
      viewerRole: staff ? getEffectivePortalRole(viewer) : "student",
      completedCount,
      totalAssignments: SCREENING_ASSIGNMENTS.length,
      slots,
    });
  }

  return null;
}
