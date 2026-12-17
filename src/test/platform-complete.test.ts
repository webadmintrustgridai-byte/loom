// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  detectVideoMagicBytes,
  MIN_VIDEO_FILE_SIZE_BYTES,
  validateApplicationNumber,
  validateEmail,
  validatePhone,
} from "../lib/validation";

import { buildMp4, buildWebm, videoFile } from "./helpers";

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "trustgrid-platform-e2e-"));

process.env["DATABASE_FILE"] = path.join(TMP_ROOT, "videos-db.json");
process.env["USERS_DATABASE_FILE"] = path.join(TMP_ROOT, "users-db.json");
process.env["SUBMISSIONS_DATABASE_FILE"] = path.join(TMP_ROOT, "submissions-db.json");
process.env["NOTIFICATIONS_DATABASE_FILE"] = path.join(TMP_ROOT, "notifications-db.json");
process.env["AUDIT_LOGS_DATABASE_FILE"] = path.join(TMP_ROOT, "audit-logs-db.json");
process.env["DAILY_REPORTS_DATABASE_FILE"] = path.join(TMP_ROOT, "daily-reports-db.json");
process.env["VIDEO_STORAGE_DIR"] = path.join(TMP_ROOT, "storage");
process.env["SUPER_ADMIN_EMAIL"] = "superadmin@trustgrid.edu";
process.env["SUPER_ADMIN_PASSWORD"] = "SuperSecurePass123!";
process.env["SUPER_ADMIN_NAME"] = "Principal Super Admin";
process.env["DEMO_STUDENT_EMAIL"] = "demo.student@trustgrid.edu";
process.env["DEMO_STUDENT_PASSWORD"] = "StudentDemoPass123!";
process.env["DEMO_STUDENT_NAME"] = "Demo Student";
process.env["DEMO_STUDENT_PHONE"] = "+91 98000 11223";
process.env["DEMO_STUDENT_APP_NUMBER"] = "APP-2026-001";
process.env["CMS_WORDPRESS_URL"] = "https://cms.govenics.com";
process.env["CMS_WORDPRESS_USERNAME"] = "cms_service_user";
process.env["CMS_WORDPRESS_APP_PASSWORD"] = "cms_secret_token_never_leaked";
process.env["CMS_WORDPRESS_UPLOAD_MEDIA"] = "true";
process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/mock/exec";
process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "mock-sheets-secret";

function buildValidMp4Bytes(size = MIN_VIDEO_FILE_SIZE_BYTES + 2048): Uint8Array {
  const buf = new Uint8Array(size);
  // [0..3] size, [4..7] 'ftyp', [8..11] 'isom'
  buf[3] = 0x18;
  buf[4] = 0x66;
  buf[5] = 0x74;
  buf[6] = 0x79;
  buf[7] = 0x70;
  buf[8] = 0x69;
  buf[9] = 0x73;
  buf[10] = 0x6f;
  buf[11] = 0x6d;
  return buf;
}

function buildValidWebmBytes(size = MIN_VIDEO_FILE_SIZE_BYTES + 2048): Uint8Array {
  const buf = new Uint8Array(size);
  buf[0] = 0x1a;
  buf[1] = 0x45;
  buf[2] = 0xdf;
  buf[3] = 0xa3;
  return buf;
}

function buildValidMovBytes(size = 128): Uint8Array {
  const buf = new Uint8Array(size);
  buf[4] = 0x66;
  buf[5] = 0x74;
  buf[6] = 0x79;
  buf[7] = 0x70;
  buf[8] = 0x71;
  buf[9] = 0x74;
  buf[10] = 0x20;
  buf[11] = 0x20;
  return buf;
}

function buildValidAviBytes(size = 128): Uint8Array {
  const buf = new Uint8Array(size);
  // RIFF....AVI
  buf[0] = 0x52;
  buf[1] = 0x49;
  buf[2] = 0x46;
  buf[3] = 0x46;
  buf[8] = 0x41;
  buf[9] = 0x56;
  buf[10] = 0x49;
  buf[11] = 0x20;
  return buf;
}

function extractCookiesFromResponse(res: Response, current: Record<string, string>): string {
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const setCookies = typeof getSetCookie === "function" ? getSetCookie.call(res.headers) : [];
  const rawList =
    setCookies.length > 0
      ? setCookies
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie")!]
        : [];

  for (const header of rawList) {
    const firstPair = header.split(";")[0] || "";
    const eqIdx = firstPair.indexOf("=");
    if (eqIdx > 0) {
      const k = firstPair.slice(0, eqIdx).trim();
      const v = firstPair.slice(eqIdx + 1).trim();
      if (v === "" || header.includes("Max-Age=0")) {
        delete current[k];
      } else {
        current[k] = v;
      }
    }
  }
  return Object.entries(current)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/** Emails and spreadsheet rows are sent after the response, so give them a moment to finish. */
function settleBackgroundWork(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 150));
}

describe("Production Platform Complete Verification Suite", () => {
  let handleApiRequest: (request: Request) => Promise<Response>;
  let resetRateLimitsForTests: () => void;
  const originalFetch = globalThis.fetch;
  const wpCalls: Array<{ url: string; method: string; body: string }> = [];
  const sheetsCalls: Array<{ action: string; entity?: string; emailTo?: string }> = [];
  let simulateMediaFailure = false;

  beforeAll(async () => {
    const apiMod = await import("../server/api");
    const secMod = await import("../server/security");
    handleApiRequest = apiMod.handleApiRequest;
    resetRateLimitsForTests = secMod.resetRateLimitsForTests;
    resetRateLimitsForTests();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const bodyStr = typeof init?.body === "string" ? init.body : "";

      if (url.startsWith("https://cms.govenics.com/wp-json/")) {
        wpCalls.push({ url, method: init?.method || "GET", body: bodyStr });
        if ((init?.method || "GET").toUpperCase() === "GET") {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/media")) {
          if (simulateMediaFailure) {
            return new Response(JSON.stringify({ message: "Simulated media timeout" }), {
              status: 502,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(
            JSON.stringify({
              id: 7001,
              source_url: "https://cms.govenics.com/wp-content/uploads/assessment.webm",
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            id: 4242,
            link: `https://cms.govenics.com/trustgrid_video/submission-${wpCalls.length}/`,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.startsWith("https://script.google.com/macros/")) {
        const parsed = JSON.parse(bodyStr || "{}") as {
          action?: string;
          entity?: string;
          tab?: string;
          to?: string;
          email?: { to?: string };
        };
        const entityVal = parsed.entity || parsed.tab;
        const emailVal = parsed.to || parsed.email?.to;
        sheetsCalls.push({
          action: parsed.action || "unknown",
          ...(entityVal ? { entity: entityVal } : {}),
          ...(emailVal ? { emailTo: emailVal } : {}),
        });
        return new Response(JSON.stringify({ ok: true, synced: true, action: parsed.action }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
    resetRateLimitsForTests?.();
    fs.rmSync(TMP_ROOT, { recursive: true, force: true });
  });

  it("validates emails with typo detection, phone numbers, application numbers, and MP4/MOV/AVI/WEBM integrity", () => {
    const typo = validateEmail("ananya@gmial.com");
    expect(typo.valid).toBe(true);
    expect(typo.typoDetected).toBe(true);
    expect(typo.suggestion).toBe("ananya@gmail.com");

    expect(validateEmail("not-an-email").valid).toBe(false);
    expect(validatePhone("+91 98765 43210").valid).toBe(true);
    expect(validatePhone("12").valid).toBe(false);
    expect(validateApplicationNumber("APP-2026-889").valid).toBe(true);
    expect(validateApplicationNumber("x").valid).toBe(false);

    expect(detectVideoMagicBytes(buildValidMp4Bytes(64), "clip.mp4", "video/mp4").valid).toBe(true);
    expect(detectVideoMagicBytes(buildValidMovBytes(64), "clip.mov", "video/quicktime").valid).toBe(
      true,
    );
    expect(detectVideoMagicBytes(buildValidAviBytes(64), "clip.avi", "video/x-msvideo").valid).toBe(
      true,
    );
    expect(detectVideoMagicBytes(buildValidWebmBytes(64), "clip.webm", "video/webm").valid).toBe(
      true,
    );

    const corrupt = new Uint8Array([
      0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb,
    ]);
    expect(detectVideoMagicBytes(corrupt, "broken.mp4", "video/mp4").valid).toBe(false);
  });

  it("executes full isolated Student + Super Admin + Reviewer + CMS + Google Sheets + Reporting + Security lifecycle", async () => {
    const studentJar: Record<string, string> = {};
    const superJar: Record<string, string> = {};
    const reviewerJar: Record<string, string> = {};

    const api = async (
      pathAndQuery: string,
      init: RequestInit = {},
      jar?: Record<string, string>,
      origin = "http://localhost:3000",
    ) => {
      const headers = new Headers(init.headers);
      if (jar && Object.keys(jar).length > 0) {
        const cookieHeader = Object.entries(jar)
          .map(([k, v]) => `${k}=${v}`)
          .join("; ");
        headers.set("cookie", cookieHeader);
        if (jar["trustgrid_csrf"] && !headers.has("x-csrf-token")) {
          headers.set("x-csrf-token", decodeURIComponent(jar["trustgrid_csrf"]));
        }
      }
      if (origin) headers.set("origin", origin);
      const req = new Request(`http://localhost:3000${pathAndQuery}`, { ...init, headers });
      const res = await handleApiRequest(req);
      if (jar) extractCookiesFromResponse(res, jar);
      return res;
    };

    // Acquire CSRF cookie for jars
    await api("/api/csrf", { method: "GET" }, studentJar);
    await api("/api/csrf", { method: "GET" }, superJar);
    await api("/api/csrf", { method: "GET" }, reviewerJar);

    // 1. CSRF defense rejects cross-origin mutation and mismatched token
    const crossOrigin = await handleApiRequest(
      new Request("http://localhost:3000/api/student/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "https://evil.example.com" },
        body: JSON.stringify({ email: "a@b.com", password: "password123" }),
      }),
    );
    expect(crossOrigin.status).toBe(403);

    // 2. Super Admin logs into /api/admin/auth/login and creates a Reviewer
    const superLoginRes = await api(
      "/api/admin/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "superadmin@trustgrid.edu",
          password: "SuperSecurePass123!",
        }),
      },
      superJar,
    );
    expect(superLoginRes.status).toBe(200);
    const superLoginJson = (await superLoginRes.json()) as {
      user: { portalRole: string };
    };
    expect(superLoginJson.user.portalRole).toBe("super_admin");

    const createReviewerRes = await api(
      "/api/admin/users",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Dr. Meera Nair",
          email: "reviewer@trustgrid.edu",
          phone: "+91 98111 22334",
          password: "ReviewerPass123!",
          role: "reviewer",
        }),
      },
      superJar,
    );
    expect(createReviewerRes.status).toBe(201);

    // Admin CANNOT sign in via /api/student/auth/login
    const adminOnStudentLogin = await api(
      "/api/student/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "reviewer@trustgrid.edu",
          password: "ReviewerPass123!",
        }),
      },
      reviewerJar,
    );
    expect(adminOnStudentLogin.status).toBe(403);

    // Reviewer logs into /api/admin/auth/login
    const revLoginRes = await api(
      "/api/admin/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "reviewer@trustgrid.edu",
          password: "ReviewerPass123!",
        }),
      },
      reviewerJar,
    );
    expect(revLoginRes.status).toBe(200);

    // Reviewer cannot access Super Admin-only user management API
    const revOnUsers = await api("/api/admin/users", { method: "GET" }, reviewerJar);
    expect(revOnUsers.status).toBe(403);

    // 3. Student registers with full validation checks
    const badRegRes = await api(
      "/api/student/auth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "A",
          email: "invalid-email",
          phone: "123",
          applicationNumber: "",
          password: "short",
          confirmPassword: "mismatch",
        }),
      },
      studentJar,
    );
    expect(badRegRes.status).toBe(400);

    const regRes = await api(
      "/api/student/auth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Rohan Verma",
          email: "rohan.verma@university.edu",
          phone: "+91 98765 12345",
          applicationNumber: "APP-2026-901",
          password: "StudentPass123!",
          confirmPassword: "StudentPass123!",
          organization: "IIT Delhi",
        }),
      },
      studentJar,
    );
    expect(regRes.status).toBe(201);

    // Duplicate phone number with altered formatting is rejected (409)
    const dupPhoneRegRes = await api(
      "/api/student/auth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Another Student",
          email: "other.student@university.edu",
          phone: "+919876512345",
          password: "StudentPass123!",
          confirmPassword: "StudentPass123!",
        }),
      },
      studentJar,
    );
    expect(dupPhoneRegRes.status).toBe(409);

    // Student can sign in with phone number + password
    const phoneLoginJar: Record<string, string> = {};
    await api("/api/csrf", { method: "GET" }, phoneLoginJar);
    const phoneLoginRes = await api(
      "/api/student/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: "+91 98765 12345",
          password: "StudentPass123!",
        }),
      },
      phoneLoginJar,
    );
    expect(phoneLoginRes.status).toBe(200);

    // Student blocked from Admin portal APIs and Admin login
    const studentOnAdminDash = await api("/api/admin/dashboard", { method: "GET" }, studentJar);
    expect(studentOnAdminDash.status).toBe(403);
    const studentOnAdminLogin = await api(
      "/api/admin/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "rohan.verma@university.edu",
          password: "StudentPass123!",
        }),
      },
      studentJar,
    );
    expect(studentOnAdminLogin.status).toBe(403);

    // 4. Reject corrupted/invalid video uploads on /api/student/submissions
    const corruptForm = new FormData();
    const corruptBytes = new Uint8Array(MIN_VIDEO_FILE_SIZE_BYTES + 64);
    corruptForm.append(
      "file",
      new File([corruptBytes.buffer as ArrayBuffer], "corrupt.mp4", {
        type: "video/mp4",
      }),
    );
    corruptForm.append("title", "Corrupt Video Attempt");
    corruptForm.append("studentName", "Rohan Verma");
    corruptForm.append("studentEmail", "rohan.verma@university.edu");
    corruptForm.append("studentPhone", "+91 98765 12345");
    corruptForm.append("applicationNumber", "APP-2026-901");
    corruptForm.append("durationSec", "45");
    const corruptUploadRes = await api(
      "/api/student/submissions",
      { method: "POST", body: corruptForm },
      studentJar,
    );
    expect(corruptUploadRes.status).toBe(400);

    // 5. Valid MP4 Student Submission -> CMS sync -> Notifications -> Review Queue
    const validForm = new FormData();
    validForm.append("file", videoFile(buildMp4(150), "assignment1.mp4", "video/mp4"));
    validForm.append("title", "Assignment 1 <script>alert(1)</script> Intro");
    validForm.append("description", "Structured walkthrough of AI agents");
    validForm.append("assignmentId", "assignment-1");
    validForm.append("assignmentTitle", "Personal Introduction & Core Strengths");
    validForm.append("durationSec", "120");
    // A student cannot redirect notifications by naming another address.
    validForm.append("studentEmail", "attacker@example.com");
    validForm.append("consent", "true");

    const submitRes = await api(
      "/api/student/submissions",
      { method: "POST", body: validForm },
      studentJar,
    );
    const submitText = await submitRes.clone().text();
    expect(submitRes.status, submitText).toBe(201);
    const submitJson = (await submitRes.json()) as {
      submission: {
        submissionId: string;
        title: string;
        cmsUrl?: string;
        cmsMediaId?: string;
        studentEmail: string;
        durationSec: number;
      };
      cmsSynced: boolean;
    };
    expect(submitJson.cmsSynced).toBe(true);
    expect(submitJson.submission.studentEmail).toBe("rohan.verma@university.edu");
    // The length comes from the file, not from the 120 seconds claimed in the form.
    expect(submitJson.submission.durationSec).toBe(150);
    // Students never receive links into the CMS.
    expect(submitText).not.toContain("cms.govenics.com");
    expect(submitJson.submission.cmsMediaId).toBe("7001");
    expect(submitJson.submission.title).not.toContain("<script>");

    // Never leak WordPress or Google Secrets in JSON response
    const serializedSubmit = JSON.stringify(submitJson);
    expect(serializedSubmit).not.toContain("cms_secret_token_never_leaked");
    expect(serializedSubmit).not.toContain("mock-sheets-secret");

    const submissionId = submitJson.submission.submissionId;

    const shortAssessment = new FormData();
    shortAssessment.append("file", videoFile(buildMp4(100), "short-assessment.mp4", "video/mp4"));
    shortAssessment.append("studentName", "Rohan Verma");
    shortAssessment.append("studentEmail", "rohan.verma@university.edu");
    shortAssessment.append("studentPhone", "+91 98765 12345");
    shortAssessment.append("year", "1st Year");
    shortAssessment.append("semester", "Semester 1");
    shortAssessment.append("applicationNumber", "APP-2026-901");
    shortAssessment.append("assignmentId", "assignment-2");
    shortAssessment.append("durationSec", "150");
    shortAssessment.append("consent", "true");
    const shortAssessmentResponse = await api(
      "/api/student/submissions",
      { method: "POST", body: shortAssessment },
      studentJar,
    );
    expect(shortAssessmentResponse.status).toBe(400);

    const duplicateAssessment = new FormData();
    duplicateAssessment.append("file", videoFile(buildMp4(150), "duplicate.mp4", "video/mp4"));
    duplicateAssessment.append("studentName", "Rohan Verma");
    duplicateAssessment.append("studentEmail", "rohan.verma@university.edu");
    duplicateAssessment.append("studentPhone", "+91 98765 12345");
    duplicateAssessment.append("year", "1st Year");
    duplicateAssessment.append("semester", "Semester 1");
    duplicateAssessment.append("applicationNumber", "APP-2026-901");
    duplicateAssessment.append("assignmentId", "assignment-1");
    duplicateAssessment.append("durationSec", "120");
    duplicateAssessment.append("consent", "true");
    const duplicateResponse = await api(
      "/api/student/submissions",
      { method: "POST", body: duplicateAssessment },
      studentJar,
    );
    expect(duplicateResponse.status).toBe(409);

    // Reject > 180s video for assessment topics
    const longAssessment = new FormData();
    longAssessment.append("file", videoFile(buildMp4(200), "too-long.mp4", "video/mp4"));
    longAssessment.append("assignmentId", "assignment-2");
    longAssessment.append("durationSec", "150");
    longAssessment.append("consent", "true");
    const longAssessmentRes = await api(
      "/api/student/submissions",
      { method: "POST", body: longAssessment },
      studentJar,
    );
    expect(longAssessmentRes.status).toBe(400);

    // Failed CMS media upload leaves cmsSyncStatus="failed", then retry recovers cleanly
    simulateMediaFailure = true;
    const failedCmsForm = new FormData();
    failedCmsForm.append("file", videoFile(buildMp4(150), "topic3.mp4", "video/mp4"));
    failedCmsForm.append("assignmentId", "assignment-3");
    failedCmsForm.append("durationSec", "150");
    failedCmsForm.append("submissionMethod", "recorded");
    failedCmsForm.append("consent", "true");
    const failedCmsRes = await api(
      "/api/student/submissions",
      { method: "POST", body: failedCmsForm },
      studentJar,
    );
    expect(failedCmsRes.status).toBe(201);
    const failedCmsJson = (await failedCmsRes.json()) as {
      cmsSynced: boolean;
      submission: { submissionId: string; cmsSyncStatus: string };
    };
    expect(failedCmsJson.cmsSynced).toBe(false);
    expect(failedCmsJson.submission.cmsSyncStatus).toBe("failed");

    simulateMediaFailure = false;
    const retryCmsRes = await api(
      `/api/student/submissions/${failedCmsJson.submission.submissionId}/cms-sync`,
      { method: "POST" },
      studentJar,
    );
    expect(retryCmsRes.status).toBe(200);
    const retryCmsJson = (await retryCmsRes.json()) as {
      success: boolean;
      submission: { cmsSyncStatus: string; cmsMediaId?: string };
    };
    expect(retryCmsJson.success).toBe(true);
    expect(retryCmsJson.submission.cmsSyncStatus).toBe("synced");
    expect(retryCmsJson.submission.cmsMediaId).toBe("7001");

    // The general library endpoint would bypass consent, topic and length rules for students.
    const libraryForm = new FormData();
    libraryForm.append("file", videoFile(buildMp4(300), "library.mp4", "video/mp4"));
    libraryForm.append("title", "Bypass attempt");
    const libraryRes = await api(
      "/api/videos/upload",
      { method: "POST", body: libraryForm },
      studentJar,
    );
    expect(libraryRes.status).toBe(403);
    await settleBackgroundWork();

    // Verify Super Admin & Reviewer received automatic notifications
    const revNotifsRes = await api("/api/admin/notifications", { method: "GET" }, reviewerJar);
    expect(revNotifsRes.status).toBe(200);
    const revNotifs = (await revNotifsRes.json()) as {
      notifications: Array<{ eventType: string; submissionId?: string }>;
    };
    expect(
      revNotifs.notifications.some(
        (n) => n.eventType === "new_submission" && n.submissionId === submissionId,
      ),
    ).toBe(true);
    expect(
      revNotifs.notifications.some(
        (n) => n.eventType === "cms_link_generated" && n.submissionId === submissionId,
      ),
    ).toBe(true);

    // 6. Search & Filter in Admin Review Queue + Staff-only Internal Note + Re-upload Loop -> Approval
    const searchRes = await api(
      "/api/admin/submissions?search=APP-2026-901&minDurationSec=30&maxDurationSec=240",
      { method: "GET" },
      reviewerJar,
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      submissions: Array<{ submissionId: string }>;
    };
    expect(searchJson.submissions.some((s) => s.submissionId === submissionId)).toBe(true);

    // Move to In Review & add internal note
    await api(
      `/api/admin/submissions/${submissionId}/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start_review",
          internalNote: "PRIVATE_PANEL_SCORE: 7/10 wait for clearer lighting.",
        }),
      },
      reviewerJar,
    );

    // Request Re-upload
    const reuploadReqRes = await api(
      `/api/admin/submissions/${submissionId}/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_reupload",
          comments: "Please improve audio clarity in your second attempt.",
        }),
      },
      reviewerJar,
    );
    expect(reuploadReqRes.status).toBe(200);

    // Verify Student view NEVER leaks internalNotes
    const studentDetailRes = await api(
      `/api/student/submissions/${submissionId}`,
      { method: "GET" },
      studentJar,
    );
    expect(studentDetailRes.status).toBe(200);
    const studentDetailText = await studentDetailRes.text();
    expect(studentDetailText).not.toContain("PRIVATE_PANEL_SCORE");
    expect(studentDetailText).toContain("Reupload Required");

    // Student re-uploads replacement WEBM video -> moves back to In Review with resubmissionCount = 1
    const resubmitForm = new FormData();
    resubmitForm.append("file", videoFile(buildWebm(150), "attempt2.webm", "video/webm"));
    resubmitForm.append("durationSec", "120");
    resubmitForm.append("consent", "true");
    const resubmitRes = await api(
      `/api/student/submissions/${submissionId}/reupload`,
      { method: "POST", body: resubmitForm },
      studentJar,
    );
    expect(resubmitRes.status).toBe(200);
    const resubmitJson = (await resubmitRes.json()) as {
      submission: { reviewStatus: string; resubmissionCount: number };
    };
    expect(resubmitJson.submission.reviewStatus).toBe("In Review");
    expect(resubmitJson.submission.resubmissionCount).toBe(1);

    // Reviewer approves final submission
    const approveRes = await api(
      `/api/admin/submissions/${submissionId}/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "approve",
          comments: "Strong structured technical explanation.",
        }),
      },
      reviewerJar,
    );
    expect(approveRes.status).toBe(200);

    // 7. Analytics, Daily Report + Email Delivery + PDF Binary Export, Audit Logs
    const analyticsRes = await api("/api/admin/analytics", { method: "GET" }, superJar);
    expect(analyticsRes.status).toBe(200);
    const analyticsJson = (await analyticsRes.json()) as {
      summary: { totalSubmissions: number; approvalRatePct: number };
      dailyUploadTrend: unknown[];
      weeklyUploadTrend: unknown[];
      monthlyUploadTrend: unknown[];
    };
    expect(analyticsJson.summary.totalSubmissions).toBeGreaterThanOrEqual(1);
    expect(analyticsJson.summary.approvalRatePct).toBeGreaterThan(0);
    expect(analyticsJson.summary.approvalRatePct).toBeLessThanOrEqual(100);
    expect(analyticsJson.dailyUploadTrend.length).toBe(14);
    expect(analyticsJson.weeklyUploadTrend.length).toBe(8);
    expect(analyticsJson.monthlyUploadTrend.length).toBe(6);

    const today = new Date().toISOString().slice(0, 10);
    const reportSendRes = await api(
      "/api/admin/reports/daily/send",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportDate: today, sendEmail: true }),
      },
      superJar,
    );
    expect(reportSendRes.status).toBe(201);
    const reportSendJson = (await reportSendRes.json()) as {
      report: { emailDeliveryStatus: string; submissionMetrics: { approved: number } };
    };
    expect(reportSendJson.report.emailDeliveryStatus).toBe("sent");
    expect(reportSendJson.report.submissionMetrics.approved).toBeGreaterThanOrEqual(1);

    const pdfRes = await api(
      `/api/admin/reports/daily/pdf?date=${today}`,
      { method: "GET" },
      superJar,
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    const pdfText = new TextDecoder().decode(new Uint8Array(await pdfRes.arrayBuffer()));
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);

    await settleBackgroundWork();
    // Verify Google Sheets webhook received Notifications, DailyReports, Emails, and AuditLogs
    expect(sheetsCalls.some((c) => c.action === "send_email")).toBe(true);
    expect(sheetsCalls.some((c) => c.entity === "DailyReports" && c.action === "insert")).toBe(
      true,
    );
    expect(sheetsCalls.some((c) => c.entity === "ActivityLogs")).toBe(true);

    // Verify Audit Logs tracked login, submission, review, and denied access
    const logsRes = await api("/api/admin/audit-logs", { method: "GET" }, superJar);
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as {
      logs: Array<{ action: string; ipAddress: string }>;
    };
    expect(logsJson.logs.some((l) => l.action === "submission.created")).toBe(true);
    expect(logsJson.logs.some((l) => l.action === "review.approved")).toBe(true);
    expect(logsJson.logs.some((l) => l.action === "review.status_changed")).toBe(true);
    expect(logsJson.logs.some((l) => l.action === "review.reupload_requested")).toBe(true);
    expect(logsJson.logs.every((l) => Boolean(l.ipAddress))).toBe(true);

    // 8. Student identity fields alone cannot create a session.
    const guestJar: Record<string, string> = {};
    await api("/api/csrf", { method: "GET" }, guestJar);
    const checkinRes = await api(
      "/api/student/session/start",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Priya Menon",
          email: "priya.menon@college.edu",
          phone: "+91 98450 11223",
          year: "2nd Year",
          semester: "Semester 4",
        }),
      },
      guestJar,
    );
    expect(checkinRes.status).toBe(401);

    // Unauthenticated visitors remain blocked from Admin endpoints.
    const guestOnAdmin = await api("/api/admin/dashboard", { method: "GET" }, guestJar);
    expect(guestOnAdmin.status).toBe(401);

    // 8b. Daily Status Report verification.
    const dailyReportGet = await api("/api/admin/reports/daily", { method: "GET" }, superJar);
    expect(dailyReportGet.status).toBe(200);
    const dailyReportGetJson = (await dailyReportGet.json()) as {
      liveSnapshot: {
        submissionMetrics: {
          totalSubmitted: number;
          inProgress: number;
          pending: number;
          rejected: number;
          resubmissionRequests: number;
        };
        reviewMetrics: {
          completedReviews: number;
        };
      };
    };
    expect(dailyReportGetJson.liveSnapshot.submissionMetrics.totalSubmitted).toBeGreaterThanOrEqual(
      1,
    );
    expect(typeof dailyReportGetJson.liveSnapshot.reviewMetrics.completedReviews).toBe("number");
    expect(typeof dailyReportGetJson.liveSnapshot.submissionMetrics.inProgress).toBe("number");
    expect(typeof dailyReportGetJson.liveSnapshot.submissionMetrics.pending).toBe("number");
    expect(typeof dailyReportGetJson.liveSnapshot.submissionMetrics.rejected).toBe("number");
    expect(typeof dailyReportGetJson.liveSnapshot.submissionMetrics.resubmissionRequests).toBe(
      "number",
    );

    // 9. Demo Student & Removed Supabase Verification
    const demoStudentLogin = await api(
      "/api/student/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "demo.student@trustgrid.edu",
          password: "StudentDemoPass123!",
        }),
      },
      {},
    );
    expect(demoStudentLogin.status).toBe(200);
    const demoQuick = await api("/api/student/auth/demo", { method: "POST" }, {});
    expect(demoQuick.status).toBe(200);
    const supaStatus = await api("/api/enterprise/supabase/status", { method: "GET" }, superJar);
    expect(supaStatus.status).toBe(404);
    expect(fs.existsSync(path.join(process.cwd(), "src", "server", "supabase.ts"))).toBe(false);

    // 9. Rate limiting blocks excessive failed login attempts (429)
    resetRateLimitsForTests();
    let hit429 = false;
    for (let i = 0; i < 35; i++) {
      const attempt = await handleApiRequest(
        new Request("http://localhost:3000/api/student/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "203.0.113.99",
          },
          body: JSON.stringify({
            email: "rohan.verma@university.edu",
            password: "WrongPassword",
          }),
        }),
      );
      if (attempt.status === 429) {
        hit429 = true;
        break;
      }
    }
    expect(hit429).toBe(true);

    // 10. Super Admin can delete non-admin users and clear registered/existing student users
    const usersBeforeCleanupRes = await api("/api/admin/users", { method: "GET" }, superJar);
    expect(usersBeforeCleanupRes.status).toBe(200);
    const usersBeforeCleanup = (await usersBeforeCleanupRes.json()) as {
      users: Array<{ id: string; role: string; portalRole: string }>;
    };
    const superAdminRecord = usersBeforeCleanup.users.find((u) => u.portalRole === "super_admin");
    const reviewerRecord = usersBeforeCleanup.users.find((u) => u.portalRole === "reviewer");
    expect(superAdminRecord).toBeDefined();
    expect(reviewerRecord).toBeDefined();

    // Protected Super Admin cannot be deleted
    const selfDelRes = await api(
      `/api/admin/users/${superAdminRecord!.id}`,
      { method: "DELETE" },
      superJar,
    );
    expect(selfDelRes.status).toBe(400);

    // Reviewer can be removed individually
    const revDelRes = await api(
      `/api/admin/users/${reviewerRecord!.id}`,
      { method: "DELETE" },
      superJar,
    );
    expect(revDelRes.status).toBe(200);

    // Bulk clear removes remaining student accounts while preserving Super Admin
    const bulkClearRes = await api(
      "/api/admin/users/clear-non-admin",
      { method: "POST" },
      superJar,
    );
    expect(bulkClearRes.status).toBe(200);
    const bulkClearJson = (await bulkClearRes.json()) as {
      success: boolean;
      removedCount: number;
      remainingCount: number;
    };
    expect(bulkClearJson.success).toBe(true);
    expect(bulkClearJson.removedCount).toBeGreaterThanOrEqual(1);
    expect(bulkClearJson.remainingCount).toBe(1);

    // 11. Password-protected student signup and login
    resetRateLimitsForTests();
    const profileJar: Record<string, string> = {};
    await api("/api/csrf", { method: "GET" }, profileJar);
    const simpleRegRes = await api(
      "/api/student/auth/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Pooja Shree",
          email: "pooja.test@college.edu",
          phone: "7530044868",
          password: "PoojaPass123!",
          confirmPassword: "PoojaPass123!",
        }),
      },
      profileJar,
    );
    expect(simpleRegRes.status).toBe(201);
    const simpleMeRes = await api("/api/student/auth/me", { method: "GET" }, profileJar);
    expect(simpleMeRes.status).toBe(200);
    const simpleMeJson = (await simpleMeRes.json()) as {
      authenticated: boolean;
      user: { name: string; email: string; phone: string } | null;
    };
    expect(simpleMeJson.authenticated).toBe(true);
    expect(simpleMeJson.user?.name).toBe("Pooja Shree");

    // Re-login with matching email and password works
    const simpleLoginJar: Record<string, string> = {};
    await api("/api/csrf", { method: "GET" }, simpleLoginJar);
    const simpleLoginRes = await api(
      "/api/student/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "pooja.test@college.edu",
          password: "PoojaPass123!",
        }),
      },
      simpleLoginJar,
    );
    expect(simpleLoginRes.status).toBe(200);

    // Mismatched password is rejected (401)
    const badPhoneLoginRes = await api(
      "/api/student/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "pooja.test@college.edu",
          password: "WrongPass123!",
        }),
      },
      {},
    );
    expect(badPhoneLoginRes.status).toBe(401);
  }, 20_000);
});
