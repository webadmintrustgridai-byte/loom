// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { formatElapsed } from "@/lib/videos";
import { handleApiRequest } from "@/server/api";
import { updateVideo } from "@/server/db";
import { getFileMtimeMs, readJsonFileSync } from "@/server/json-persistence";
import { resetRateLimitsForTests, sanitizePlainText } from "@/server/security";
import { getSubmissionById, searchAndFilterSubmissions } from "@/server/submissions";
import { createRegisteredUser, findUserByEmail, findUserById } from "@/server/users";
import { asUser, buildMp4, videoFile } from "./helpers";

const ORIGIN = "http://localhost";
let counter = 0;

type Session = { id: string; email: string; cookie: string };
type Json = Record<string, unknown> & { error?: string };

async function call(
  method: string,
  url: string,
  options: { body?: unknown; session?: Session; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Json; response: Response }> {
  const isForm = options.body instanceof FormData;
  const headers: Record<string, string> = { origin: ORIGIN, ...options.headers };
  if (options.session) headers["cookie"] = options.session.cookie;
  if (options.body !== undefined && !isForm) headers["content-type"] = "application/json";
  const response = await handleApiRequest(
    new Request(`${ORIGIN}${url}`, {
      method,
      headers,
      ...(options.body === undefined
        ? {}
        : {
            body: isForm
              ? (options.body as FormData)
              : typeof options.body === "string"
                ? options.body
                : JSON.stringify(options.body),
          }),
    }),
  );
  const text = await response.clone().text();
  let body: Json = {};
  try {
    body = JSON.parse(text) as Json;
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body, response };
}

async function registerStudent(overrides: Json = {}): Promise<Session> {
  counter += 1;
  const email = `student${counter}.${Date.now()}@example.edu`;
  const result = await call("POST", "/api/student/auth/register", {
    body: {
      name: "Asha Rao",
      email,
      phone: `+91 90000 ${String(10000 + counter)}`,
      password: "CorrectHorse1",
      confirmPassword: "CorrectHorse1",
      ...overrides,
    },
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  const cookie = result.response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .filter((pair) => pair?.startsWith("loom_session="))
    .join("; ");
  return { id: (result.body["user"] as { id: string }).id, email, cookie };
}

function submissionForm(durationSec = 150, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.append("file", videoFile(buildMp4(durationSec), "answer.mp4", "video/mp4"));
  for (const [name, value] of Object.entries({
    assignmentId: "assignment-1",
    consent: "true",
    autoTranscribe: "false",
    ...fields,
  })) {
    form.append(name, value);
  }
  return form;
}

async function submit(session: Session, fields: Record<string, string> = {}): Promise<string> {
  const result = await call("POST", "/api/student/submissions", {
    session,
    body: submissionForm(150, fields),
  });
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  return (result.body["submission"] as { submissionId: string }).submissionId;
}

let admin: { id: string; headers: Record<string, string> };

beforeAll(() => {
  const user = createRegisteredUser({
    name: "Primary Admin",
    email: "primary.admin@example.edu",
    phone: "",
    organization: "TRUSTGRID",
    designation: "Super Administrator",
    password: "AdminPassword1",
    role: "super_admin",
    userCategory: "super_admin",
  });
  admin = { id: user.id, headers: asUser(user.id) };
});

beforeEach(() => resetRateLimitsForTests());

describe("error responses", () => {
  it("answers broken input with a clear 4xx and no internal details", async () => {
    const badCookie = await call("GET", "/api/auth/me", {
      headers: { cookie: "loom_session=%E0%A4%A" },
    });
    expect(badCookie.status).toBe(200);
    expect(badCookie.body["authenticated"]).toBe(false);

    for (const body of ["{not json", "null", "[]", '"text"', "", "42"]) {
      const result = await call("POST", "/api/student/auth/login", { body });
      expect(result.status, body).toBe(400);
      expect(result.body.error).toBe("Invalid JSON payload.");
    }
    const huge = await call("POST", "/api/student/auth/login", {
      body: { email: "a@example.edu", password: "x".repeat(200_000) },
    });
    expect(huge.status).toBe(413);

    const student = await registerStudent();
    const badId = await call("GET", "/api/student/submissions/%E0%A4%A", { session: student });
    expect(badId.status).toBe(400);
    expect((await call("GET", "/api/nothing-here")).status).toBe(404);
  });

  it("hides exception messages and returns a reference number instead", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {
      throw new Error("EROFS: read-only file system, open '/var/task/data/users-db.json'");
    });
    const result = await call("POST", "/api/student/auth/register", {
      body: {
        name: "Disk Full",
        email: `disk.${Date.now()}@example.edu`,
        phone: "+91 91111 22222",
        password: "CorrectHorse1",
        confirmPassword: "CorrectHorse1",
      },
    });
    write.mockRestore();
    log.mockRestore();
    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body)).not.toMatch(/EROFS|var\/task|users-db/);
    expect(result.body["requestId"]).toBeTruthy();
  });
});

describe("validation", () => {
  it.each([
    ["script tag", { name: "<script>alert('test')</script>" }],
    ["SQL fragment", { name: "' OR 1=1 --" }],
    ["javascript URL", { name: "javascript:alert(1)" }],
    ["only spaces", { name: "     " }],
    ["no letters", { name: "12345" }],
    ["null", { name: null }],
    ["object", { name: { first: "A" } }],
    ["spaces in the email", { email: "a b@example.edu" }],
    ["letters in the phone", { phone: "98765abc10" }],
    ["short password", { password: "short", confirmPassword: "short" }],
    ["blank password", { password: "          ", confirmPassword: "          " }],
    ["different passwords", { confirmPassword: "SomethingElse1" }],
    ["very long password", { password: "x".repeat(500), confirmPassword: "x".repeat(500) }],
  ])("rejects registration with %s", async (_label, change) => {
    const result = await call("POST", "/api/student/auth/register", {
      body: {
        name: "Asha Rao",
        email: `valid.${Date.now()}@example.edu`,
        phone: "+91 98888 77777",
        password: "CorrectHorse1",
        confirmPassword: "CorrectHorse1",
        ...change,
      },
    });
    expect(result.status).toBe(400);
    expect(result.body.error).toBeTruthy();
  });

  it("accepts names from other scripts and tidies spacing", async () => {
    const student = await registerStudent({ name: "  அனன்யா   O'Brien-Núñez  " });
    expect(findUserById(student.id)?.name).toBe("அனன்யா O'Brien-Núñez");
  });

  it("removes markup from free text but keeps ordinary comparisons", () => {
    expect(sanitizePlainText("Scored < 90% on x<5, then > 95%")).toBe(
      "Scored < 90% on x<5, then > 95%",
    );
    expect(sanitizePlainText("<scr<script>x</script>ipt>alert(1)")).not.toMatch(/<\/?scr/i);
    expect(sanitizePlainText('Hi <img src=x onerror="alert(1)"> there')).toBe("Hi  there");
    expect(sanitizePlainText("a\u0000b‮c")).toBe("abc");
  });
});

describe("accounts", () => {
  it("treats differently written phone numbers as the same number", async () => {
    await registerStudent({ phone: "+91 97777 66666" });
    const duplicate = await call("POST", "/api/student/auth/register", {
      body: {
        name: "Second Person",
        email: `second.${Date.now()}@example.edu`,
        phone: "97777-66666",
        password: "CorrectHorse1",
        confirmPassword: "CorrectHorse1",
      },
    });
    expect(duplicate.status).toBe(409);
    const login = await call("POST", "/api/student/auth/login", {
      body: { identifier: "9777766666", password: "CorrectHorse1" },
    });
    expect(login.status).toBe(200);
  });

  it("returns 401, not an error, for a wrong password with a phone number", async () => {
    const result = await call("POST", "/api/student/auth/login", {
      body: { identifier: "+91 90909 09090", password: "whatever-1" },
    });
    expect(result.status).toBe(401);
  });

  it("stops one student from taking another student's application number", async () => {
    const owner = await registerStudent({ applicationNumber: "APP-OWNER-1" });
    const other = await registerStudent();
    const patch = await call("PATCH", "/api/student/profile", {
      session: other,
      body: { applicationNumber: "app-owner-1" },
    });
    expect(patch.status).toBe(409);
    const viaSubmission = await call("POST", "/api/student/submissions", {
      session: other,
      body: submissionForm(150, { applicationNumber: "APP-OWNER-1" }),
    });
    expect(viaSubmission.status).toBe(400);
    expect(findUserById(owner.id)?.applicationNumber).toBe("APP-OWNER-1");
  });

  it("limits password guessing per account, even from many addresses", async () => {
    const student = await registerStudent();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const result = await call("POST", "/api/student/auth/login", {
        body: { email: student.email, password: `guess-number-${i}` },
        headers: { "x-forwarded-for": `198.51.100.${i}` },
      });
      statuses.push(result.status);
    }
    expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
    expect(statuses[11]).toBe(429);
  });

  it("changes a password, signs out older sessions and rejects the old password", async () => {
    const student = await registerStudent();
    const wrong = await call("POST", "/api/student/auth/password", {
      session: student,
      body: {
        currentPassword: "not-my-password",
        password: "BrandNew123",
        confirmPassword: "BrandNew123",
      },
    });
    expect(wrong.status).toBe(400);

    await new Promise((resolve) => setTimeout(resolve, 1100)); // session times have 1 s precision
    const changed = await call("POST", "/api/student/auth/password", {
      session: student,
      body: {
        currentPassword: "CorrectHorse1",
        password: "BrandNew123",
        confirmPassword: "BrandNew123",
      },
    });
    expect(changed.status).toBe(200);
    const old = await call("GET", "/api/student/auth/me", { session: student });
    expect(old.body["authenticated"]).toBe(false);
    const cookie = changed.response.headers.getSetCookie()[0]!.split(";")[0]!;
    const current = await call("GET", "/api/student/auth/me", { session: { ...student, cookie } });
    expect(current.body["authenticated"]).toBe(true);
    const oldLogin = await call("POST", "/api/student/auth/login", {
      body: { email: student.email, password: "CorrectHorse1" },
    });
    expect(oldLogin.status).toBe(401);
  });

  it("gives the same forgot-password answer whether or not the account exists", async () => {
    const student = await registerStudent();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const known = await call("POST", "/api/auth/password/forgot", {
      body: { email: student.email },
    });
    const unknown = await call("POST", "/api/auth/password/forgot", {
      body: { email: "nobody@example.edu" },
    });
    log.mockRestore();
    expect(known.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
    expect(findUserByEmail(student.email)?.passwordResetHash).toBeTruthy();
  });

  it("lets an admin create a reset link that works exactly once", async () => {
    const student = await registerStudent();
    const created = await call("POST", `/api/admin/users/${student.id}/reset-link`, {
      headers: admin.headers,
    });
    expect(created.status).toBe(200);
    const token = String(created.body["link"]).split("#token=")[1]!;
    // Only a hash is stored, so a copy of the database does not contain usable links.
    expect(JSON.stringify(findUserById(student.id))).not.toContain(token);

    const reset = (password: string) =>
      call("POST", "/api/auth/password/reset", {
        body: { token, password, confirmPassword: password },
      });
    expect((await reset("short")).status).toBe(400);
    expect((await reset("ResetPass123")).status).toBe(200);
    expect((await reset("SecondTry123")).status).toBe(400);
    const login = await call("POST", "/api/student/auth/login", {
      body: { email: student.email, password: "ResetPass123" },
    });
    expect(login.status).toBe(200);
  });

  it("never sends password data to the browser", async () => {
    const student = await registerStudent();
    const users = await call("GET", "/api/admin/users", { headers: admin.headers });
    expect(users.status).toBe(200);
    expect(JSON.stringify(users.body)).toContain(student.email);
    expect(JSON.stringify(users.body)).not.toMatch(/password(Hash|Reset|Changed)/);
  });

  it("always keeps one working Super Admin", async () => {
    const demoteSelf = await call("PATCH", `/api/admin/users/${admin.id}`, {
      headers: admin.headers,
      body: { role: "student" },
    });
    expect(demoteSelf.status).toBe(400);
    const suspendSelf = await call("PATCH", `/api/admin/users/${admin.id}`, {
      headers: admin.headers,
      body: { accountStatus: "suspended" },
    });
    expect(suspendSelf.status).toBe(400);
    const badRole = await call("PATCH", `/api/admin/users/${admin.id}`, {
      headers: admin.headers,
      body: { role: "owner" },
    });
    expect(badRole.status).toBe(400);
  });

  it("ends access immediately when an account is suspended", async () => {
    const student = await registerStudent();
    await call("PATCH", `/api/admin/users/${student.id}`, {
      headers: admin.headers,
      body: { accountStatus: "suspended" },
    });
    const result = await call("GET", "/api/student/submissions", { session: student });
    expect(result.status).toBe(401);
  });
});

describe("student data isolation", () => {
  it("does not let students reach library, sheet or AI endpoints", async () => {
    const student = await registerStudent();
    const victim = await registerStudent();
    await submit(victim);
    const attempts: Array<[string, string, unknown?]> = [
      ["GET", "/api/cms/Users"],
      ["GET", "/api/cms/Videos"],
      ["GET", "/api/cms/VideoLinks"],
      ["GET", "/api/cms/VideoTranscripts"],
      ["POST", "/api/cms/Categories", { category_name: "x" }],
      ["POST", "/api/videos", { title: "x", storageKey: "someone-elses-file.mp4" }],
      ["POST", "/api/ai/script", { productName: "x" }],
      ["GET", "/api/admin/submissions"],
      ["GET", "/api/admin/audit-logs"],
      ["GET", "/api/admin/users"],
      ["GET", "/api/sheets/status"],
    ];
    for (const [method, url, body] of attempts) {
      const result = await call(method, url, {
        session: student,
        ...(body ? { body } : {}),
      });
      expect(result.status, `${method} ${url}`).toBe(403);
    }
    const videos = await call("GET", "/api/videos", { session: student });
    expect(JSON.stringify(videos.body)).not.toContain(victim.email);
  });

  it("does not let a caller point a new video at someone else's file", async () => {
    const created = await call("POST", "/api/videos", {
      headers: asUser("u-2"),
      body: { id: "vid-victim", title: "Mine now", storageKey: "victim.mp4", status: "Published" },
    });
    expect(created.status).toBe(201);
    const video = created.body["video"] as { id: string; storageKey: string };
    expect(video.id).not.toBe("vid-victim");
    expect(video.storageKey).not.toBe("victim.mp4");
    const invalid = await call("POST", "/api/videos", {
      headers: asUser("u-2"),
      body: { title: "Bad status", status: "Approved!" },
    });
    expect(invalid.status).toBe(400);
  });

  it("answers 'not found' for another student's submission and keeps staff details private", async () => {
    const owner = await registerStudent();
    const other = await registerStudent();
    const submissionId = await submit(owner);
    for (const action of ["", "/cms-sync", "/reupload"]) {
      const result = await call(
        action ? "POST" : "GET",
        `/api/student/submissions/${submissionId}${action}`,
        {
          session: other,
        },
      );
      expect(result.status).toBe(404);
    }
    const own = await call("GET", `/api/student/submissions/${submissionId}`, { session: owner });
    expect(own.status).toBe(200);
    expect(Object.keys(own.body["submission"] as object)).not.toEqual(
      expect.arrayContaining(["internalNotes"]),
    );
    expect(JSON.stringify(own.body)).not.toMatch(/storagePath|cmsSyncError|cmsMediaUrl|reviewerId/);
  });

  it("does not let students edit or delete a submitted assessment video", async () => {
    const student = await registerStudent();
    const submission = getSubmissionById(await submit(student))!;
    for (const [method, body] of [
      ["PATCH", { visibility: "public" }],
      ["DELETE", undefined],
    ] as const) {
      const result = await call(method, `/api/videos/${submission.videoId}`, {
        session: student,
        ...(body ? { body } : {}),
      });
      expect(result.status).toBe(403);
    }
  });

  it("does not mark someone else's notification as read", async () => {
    const student = await registerStudent();
    const submissionId = await submit(student);
    await call("POST", `/api/admin/submissions/${submissionId}/review`, {
      headers: admin.headers,
      body: { action: "hold", comments: "Checking a detail" },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const list = await call("GET", "/api/student/notifications", { session: student });
    const [notification] = list.body["notifications"] as Array<{ id: string }>;
    const other = await registerStudent();
    const read = (session: Session) =>
      call("POST", `/api/student/notifications/${notification!.id}/read`, { session });
    expect((await read(other)).status).toBe(404);
    expect((await read(student)).status).toBe(200);
  });
});

describe("submissions", () => {
  it("accepts only one submission per topic, even when sent twice at once", async () => {
    const student = await registerStudent();
    const send = () =>
      call("POST", "/api/student/submissions", { session: student, body: submissionForm() });
    const statuses = (await Promise.all([send(), send(), send()])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);
    expect(searchAndFilterSubmissions({ studentId: student.id })).toHaveLength(1);
  });

  it("measures the file instead of trusting the claimed length", async () => {
    const student = await registerStudent();
    const short = await call("POST", "/api/student/submissions", {
      session: student,
      body: submissionForm(20, { durationSec: "150" }),
    });
    expect(short.status).toBe(400);
    expect(short.body.error).toContain("0:20");
  });

  it("lets a student replace a video whose upload failed, without creating a second submission", async () => {
    const student = await registerStudent();
    const submissionId = await submit(student); // no CMS is configured here, so delivery fails
    const detail = await call("GET", `/api/student/submissions/${submissionId}`, {
      session: student,
    });
    expect((detail.body["submission"] as Json)["canReplaceVideo"]).toBe(true);

    const replaced = await call("POST", `/api/student/submissions/${submissionId}/reupload`, {
      session: student,
      body: submissionForm(160),
    });
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    const mine = searchAndFilterSubmissions({ studentId: student.id });
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ submissionId, resubmissionCount: 1, durationSec: 160 });
  });

  it("shows each decision with its own feedback, not that of an earlier one", async () => {
    const student = await registerStudent();
    const id = await submit(student);
    const review = async (body: Json) =>
      (await call("POST", `/api/admin/submissions/${id}/review`, { headers: admin.headers, body }))
        .status;
    expect(await review({ action: "reject", rejectionReason: "Wrong topic" })).toBe(200);
    expect(await review({ action: "start_review" })).toBe(200);
    expect(await review({ action: "reject", comments: "Audio cuts out" })).toBe(200);
    expect(await review({ action: "note", internalNote: "Compared with the first try" })).toBe(200);

    const read = async () =>
      (await call("GET", `/api/student/submissions/${id}`, { session: student })).body[
        "submission"
      ] as Json;
    const rejected = await read();
    expect(rejected["comments"]).toBe("Audio cuts out");
    expect(rejected["rejectionReason"]).toBeUndefined();

    expect(await review({ action: "start_review" })).toBe(200);
    expect(await review({ action: "approve" })).toBe(200);
    expect((await read())["comments"]).toBeUndefined();
  });

  it("does not let a decided review be replaced or decided twice", async () => {
    const student = await registerStudent();
    const submissionId = await submit(student);
    const review = (action: string) =>
      call("POST", `/api/admin/submissions/${submissionId}/review`, {
        headers: admin.headers,
        body: { action, comments: "Reviewed" },
      });
    expect((await review("approve")).status).toBe(200);
    expect((await review("reject")).status).toBe(409);
    const replace = await call("POST", `/api/student/submissions/${submissionId}/reupload`, {
      session: student,
      body: submissionForm(),
    });
    expect(replace.status).toBe(409);
    // Reopening the review is the deliberate way to change a decision.
    expect((await review("start_review")).status).toBe(200);
    expect((await review("reject")).status).toBe(200);
  });
});

describe("admin reports and exports", () => {
  it("lists student progress compactly and counts videos the way students see them", async () => {
    const student = await registerStudent();
    const id = await submit(student);
    const videoId = getSubmissionById(id)!.videoId;
    updateVideo(videoId, {
      cmsSyncStatus: "synced",
      cmsMediaId: "77",
      thumbnailUrl: `data:image/png;base64,${"A".repeat(100_000)}`,
      transcript: [{ time: 0, text: "Hello ".repeat(5_000) }],
    });
    const progress = async () => {
      const result = await call("GET", "/api/admin/screening-summary", { headers: admin.headers });
      const students = result.body["students"] as Array<Json & { id: string }>;
      return students.find((row) => row.id === student.id)!;
    };
    expect(await progress()).toMatchObject({
      completedCount: 1,
      assignments: { "assignment-1": { status: "Completed", videoId } },
    });
    expect(JSON.stringify(await progress()).length).toBeLessThan(1_000);

    await call("POST", `/api/admin/submissions/${id}/review`, {
      headers: admin.headers,
      body: { action: "reject", rejectionReason: "Wrong topic" },
    });
    expect(await progress()).toMatchObject({
      completedCount: 1,
      assignments: { "assignment-1": { status: "Rejected" } },
    });
  });

  it("updates student pages in batches that continue where the last one stopped", async () => {
    await registerStudent();
    await registerStudent();
    const batch = async (after: string) =>
      (
        await call("POST", `/api/admin/cms/sync-student-pages?after=${after}`, {
          headers: admin.headers,
        })
      ).body as Json & { results: { studentId: string }[]; totalStudents: number };

    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => (clock += 5_000));
    const seen: string[] = [];
    let next: unknown = "";
    let requests = 0;
    let total = 0;
    while (typeof next === "string") {
      const result = await batch(next);
      seen.push(...result.results.map((row) => row.studentId));
      next = result["next"];
      total = result.totalStudents;
      requests += 1;
    }
    now.mockRestore();
    expect(requests).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(total);
    expect(seen).toHaveLength(total);
  });

  it("describes elapsed time in words", () => {
    expect([42, 60, 59 * 60, 3600, 58_330, 86_400, 200_000].map(formatElapsed)).toEqual([
      "42 sec",
      "1 min",
      "59 min",
      "1 h",
      "16 h 12 min",
      "1 day",
      "2 days 7 h",
    ]);
  });

  it("rejects malformed dates and addresses", async () => {
    const pdf = await call("GET", '/api/admin/reports/daily/pdf?date=x"%0d%0aSet-Cookie:a=b', {
      headers: admin.headers,
    });
    expect(pdf.status).toBe(400);
    const impossible = await call("GET", "/api/admin/submissions?dateFrom=2026-02-31", {
      headers: admin.headers,
    });
    expect(impossible.status).toBe(400);
    const recipients = await call("POST", "/api/admin/reports/daily/send", {
      headers: admin.headers,
      body: { recipients: ["not-an-address"] },
    });
    expect(recipients.status).toBe(400);
  });

  it("applies the date filter to the audit log export and neutralises formulas", async () => {
    await call("POST", "/api/student/auth/login", {
      body: { email: "=cmd|calc@example.edu", password: "whatever-1" },
    });
    const all = await call("GET", "/api/admin/audit-logs/export", { headers: admin.headers });
    expect(String(all.body["raw"])).toContain("auth.login");
    expect(String(all.body["raw"])).not.toMatch(/(^|,)"[=+@-]/m);
    const none = await call("GET", "/api/admin/audit-logs/export?endDate=2001-01-01", {
      headers: admin.headers,
    });
    expect(String(none.body["raw"]).trim().split("\n")).toHaveLength(1);
  });
});

describe("scheduled report", () => {
  it("runs only with the configured secret", async () => {
    const secret = "cron-secret-for-tests-0123456789";
    const request = (authorization?: string) =>
      call("GET", "/api/cron/daily-report", {
        headers: authorization ? { authorization } : {},
      });
    expect((await request("Bearer ")).status).toBe(401);
    process.env["CRON_SECRET"] = secret;
    try {
      expect((await request()).status).toBe(401);
      expect((await request("Bearer wrong")).status).toBe(401);
      const first = await request(`Bearer ${secret}`);
      expect(first.body).toMatchObject({ success: true, generated: true });
      const second = await request(`Bearer ${secret}`);
      expect(second.body).toMatchObject({ success: true, generated: false });
    } finally {
      delete process.env["CRON_SECRET"];
    }
  });
});

describe("damaged data files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trustgrid-corrupt-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("keeps a copy of an unreadable file instead of overwriting it", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const file = path.join(dir, "users-db.json");
    fs.writeFileSync(file, '[{"id":"usr-1","name":"Recover');
    expect(readJsonFileSync(file, "users")).toBeUndefined();
    log.mockRestore();
    const backup = fs.readdirSync(dir).find((name) => name.includes(".corrupt-"));
    expect(fs.readFileSync(path.join(dir, backup!), "utf8")).toContain("usr-1");
    expect(getFileMtimeMs(path.join(dir, "missing.json"))).toBeNull();
  });
});
