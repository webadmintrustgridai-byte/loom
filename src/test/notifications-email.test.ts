import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dispatchEmailMessage,
  listNotificationsForUser,
  notifyOnAssessmentCompleted,
} from "@/server/notifications";
import { generateDailyStatusReport } from "@/server/reports";

describe("Email diagnostics & completion thank-you notifications", () => {
  let tmpDir: string;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "trustgrid-email-test-"));
    for (const key of [
      "NOTIFICATIONS_DATABASE_FILE",
      "DAILY_REPORTS_DATABASE_FILE",
      "SMTP_HOST",
      "SMTP_PORT",
      "SMTP_SECURE",
      "SMTP_USER",
      "SMTP_PASS",
      "RESEND_API_KEY",
      "GOOGLE_SHEETS_WEBHOOK_URL",
      "GOOGLE_SHEETS_WEBHOOK_SECRET",
    ]) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    process.env["NOTIFICATIONS_DATABASE_FILE"] = path.join(tmpDir, "notifications.json");
    process.env["DAILY_REPORTS_DATABASE_FILE"] = path.join(tmpDir, "reports.json");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("surfaces Apps Script JSON error on HTTP 200 instead of masking it", async () => {
    process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/test/exec";
    process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "wrong-secret";
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ synced: false, error: "Unauthorized." }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    const res = await dispatchEmailMessage({
      to: ["poojasri@trustgrid.ai"],
      subject: "Daily Report Test",
      textBody: "Test body",
      htmlBody: "<p>Test body</p>",
    });

    expect(res.status).toBe("failed");
    expect(res.error).toContain("Unauthorized.");
  });

  it("persists emailError on daily status report and notification", async () => {
    process.env["GOOGLE_SHEETS_WEBHOOK_URL"] = "https://script.google.com/macros/s/test/exec";
    process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"] = "wrong-secret";
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ synced: false, error: "Unauthorized." }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );

    const report = await generateDailyStatusReport({
      reportDate: "2026-12-16",
      triggeredBy: "manual",
      sendEmail: true,
      recipientsOverride: ["poojasri@trustgrid.ai"],
    });

    expect(report.emailDeliveryStatus).toBe("failed");
    expect(report.emailError).toContain("Unauthorized.");

    const adminNotifs = listNotificationsForUser({
      id: "usr-super-admin",
      email: "poojasri@trustgrid.ai",
      role: "super_admin",
    });
    expect(adminNotifs[0]?.emailError).toContain("Unauthorized.");
  });

  it("sends thank-you email once when a student completes all 5 assessments", async () => {
    process.env["RESEND_API_KEY"] = "test-resend-key";
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ id: "mail-1" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const first = await notifyOnAssessmentCompleted({
      studentId: "stu-complete-1",
      studentName: "Pooja",
      studentEmail: "student@example.edu",
      totalAssignments: 5,
      appBaseUrl: "https://portal.example.edu",
    });
    expect(first?.emailStatus).toBe("sent");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      to: string[];
      subject: string;
      text: string;
    };
    expect(body.to).toEqual(["student@example.edu"]);
    expect(body.subject).toContain("Thank You");
    expect(body.text).toContain("poojasri@trustgrid.ai");

    // Second invocation must be idempotent (never duplicate thank-you mail)
    const second = await notifyOnAssessmentCompleted({
      studentId: "stu-complete-1",
      studentName: "Pooja",
      studentEmail: "student@example.edu",
      totalAssignments: 5,
      appBaseUrl: "https://portal.example.edu",
    });
    expect(second).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
