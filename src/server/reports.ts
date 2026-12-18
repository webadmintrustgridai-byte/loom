import crypto from "node:crypto";
import { formatElapsed } from "../lib/videos";
import { runInBackground } from "./background";
import type { DailyStatusReport } from "./types";
import { searchAndFilterSubmissions } from "./submissions";
import {
  createNotification,
  dispatchEmailMessage,
  getAdminReviewerRecipientEmails,
} from "./notifications";
import { syncDailyReportToGoogleSheets } from "./sheets";
import {
  getDefaultDataFilePath,
  getFileMtimeMs,
  isServerlessRuntime,
  readJsonFileSync,
  writeJsonFileSync,
} from "./json-persistence";
import { withDurableState } from "./durable-store";

function getReportsDbPath(): string {
  return (
    process.env["DAILY_REPORTS_DATABASE_FILE"] || getDefaultDataFilePath("daily-reports-db.json")
  );
}

let cachedReports: DailyStatusReport[] = [];
let loadedPath: string | null = null;
let loadedMtimeMs: number | null = null;
let schedulerHandle: ReturnType<typeof setInterval> | null = null;

function loadReportsDb(): void {
  const dbPath = getReportsDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  const parsed = readJsonFileSync(dbPath, "daily reports");
  cachedReports = Array.isArray(parsed) ? (parsed as DailyStatusReport[]) : [];
  loadedPath = dbPath;
  loadedMtimeMs = currentMtime;
}

function saveReportsDb(): void {
  const dbPath = getReportsDbPath();
  loadedPath = dbPath;
  loadedMtimeMs = writeJsonFileSync(dbPath, cachedReports, "daily reports");
}

export function listDailyReports(): DailyStatusReport[] {
  loadReportsDb();
  return [...cachedReports];
}

export function buildDailyStatusMetrics(
  reportDate?: string,
): Omit<
  DailyStatusReport,
  "id" | "generatedAt" | "triggeredBy" | "recipients" | "emailDeliveryStatus"
> {
  const targetDate = reportDate || new Date().toISOString().slice(0, 10);
  const allSubmissions = searchAndFilterSubmissions();
  const todayRows = allSubmissions.filter((s) => s.uploadTimestamp.slice(0, 10) === targetDate);

  const approved = allSubmissions.filter((s) => s.reviewStatus === "Approved").length;
  const rejected = allSubmissions.filter((s) => s.reviewStatus === "Rejected").length;
  const pending = allSubmissions.filter((s) =>
    ["Submitted", "Pending Review"].includes(s.reviewStatus),
  ).length;
  const inProgress = allSubmissions.filter((s) => s.reviewStatus === "In Review").length;
  const resubmissionRequests = allSubmissions.filter(
    (s) => s.reviewStatus === "Reupload Required",
  ).length;
  const onHold = allSubmissions.filter((s) => s.reviewStatus === "On Hold").length;
  const escalated = allSubmissions.filter((s) => s.reviewStatus === "Escalated").length;

  const completedRows = allSubmissions.filter((s) =>
    ["Approved", "Rejected", "Reupload Required"].includes(s.reviewStatus),
  );
  const withTiming = completedRows.filter((s) => typeof s.reviewDurationSec === "number");
  const averageReviewTimeSec =
    withTiming.length > 0
      ? Math.round(
          withTiming.reduce((sum, s) => sum + (s.reviewDurationSec || 0), 0) / withTiming.length,
        )
      : 0;

  const approvalRatePct =
    completedRows.length > 0 ? Math.round((approved / completedRows.length) * 100) : 0;
  const rejectionRatePct =
    completedRows.length > 0 ? Math.round((rejected / completedRows.length) * 100) : 0;

  const reviewerMap = new Map<
    string,
    {
      reviewerId: string;
      reviewerName: string;
      reviewsCompleted: number;
      approvedCount: number;
      rejectedCount: number;
      reuploadRequestedCount: number;
      totalDurationSec: number;
    }
  >();

  for (const s of allSubmissions) {
    if (!s.reviewerId) continue;
    const entry = reviewerMap.get(s.reviewerId) || {
      reviewerId: s.reviewerId,
      reviewerName: s.reviewerName || "Reviewer",
      reviewsCompleted: 0,
      approvedCount: 0,
      rejectedCount: 0,
      reuploadRequestedCount: 0,
      totalDurationSec: 0,
    };
    if (["Approved", "Rejected", "Reupload Required"].includes(s.reviewStatus)) {
      entry.reviewsCompleted++;
      entry.totalDurationSec += s.reviewDurationSec || 0;
    }
    if (s.reviewStatus === "Approved") entry.approvedCount++;
    if (s.reviewStatus === "Rejected") entry.rejectedCount++;
    if (s.reviewStatus === "Reupload Required") entry.reuploadRequestedCount++;
    reviewerMap.set(s.reviewerId, entry);
  }

  const cmsUploadSuccess = allSubmissions.filter((s) => s.cmsSyncStatus === "synced").length;
  const cmsUploadFailure = allSubmissions.filter((s) => s.cmsSyncStatus === "failed").length;
  const cmsLinksGenerated = allSubmissions.filter((s) => Boolean(s.cmsEntryId)).length;

  return {
    reportDate: targetDate,
    submissionMetrics: {
      totalSubmitted: allSubmissions.length,
      todaySubmitted: todayRows.length,
      approved,
      rejected,
      pending,
      inProgress,
      resubmissionRequests,
      onHold,
      escalated,
    },
    reviewMetrics: {
      completedReviews: completedRows.length,
      averageReviewTimeSec,
      approvalRatePct,
      rejectionRatePct,
      reviewerPerformance: Array.from(reviewerMap.values()).map((r) => ({
        reviewerId: r.reviewerId,
        reviewerName: r.reviewerName,
        reviewsCompleted: r.reviewsCompleted,
        approvedCount: r.approvedCount,
        rejectedCount: r.rejectedCount,
        reuploadRequestedCount: r.reuploadRequestedCount,
        avgReviewTimeSec:
          r.reviewsCompleted > 0 ? Math.round(r.totalDurationSec / r.reviewsCompleted) : 0,
      })),
    },
    cmsMetrics: {
      cmsUploadSuccess,
      cmsUploadFailure,
      cmsLinksGenerated,
      failedSynchronization: cmsUploadFailure,
    },
  };
}

export function formatDailyReportEmailBody(report: DailyStatusReport): {
  subject: string;
  text: string;
  html: string;
} {
  const s = report.submissionMetrics;
  const r = report.reviewMetrics;
  const c = report.cmsMetrics;
  const subject = `TRUSTGRID Daily Status Report — ${report.reportDate}`;

  const lines = [
    `TRUSTGRID Daily Status Report (${report.reportDate})`,
    `Generated: ${report.generatedAt}`,
    "",
    "SUBMISSION METRICS",
    `- Total Submitted: ${s.totalSubmitted} (Today: ${s.todaySubmitted})`,
    `- Approved: ${s.approved}`,
    `- Rejected: ${s.rejected}`,
    `- Pending Review: ${s.pending}`,
    `- In Review: ${s.inProgress}`,
    `- Re-upload Requests: ${s.resubmissionRequests}`,
    "",
    "REVIEW METRICS",
    `- Completed Reviews: ${r.completedReviews}`,
    `- Average Review Time: ${formatElapsed(r.averageReviewTimeSec)}`,
    `- Approval Rate: ${r.approvalRatePct}% | Rejection Rate: ${r.rejectionRatePct}%`,
    "",
    "CMS METRICS",
    `- CMS Upload Success: ${c.cmsUploadSuccess}`,
    `- CMS Upload Failure: ${c.cmsUploadFailure}`,
    `- CMS Links Generated: ${c.cmsLinksGenerated}`,
    `- Failed Synchronization: ${c.failedSynchronization}`,
  ];

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;padding:20px;background:#f8fafc;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
        <h2 style="margin:0 0 8px 0;color:#0f172a;">TRUSTGRID Daily Status Report</h2>
        <p style="margin:0 0 18px 0;color:#475569;font-size:13px;">Report Date: ${report.reportDate} · Generated: ${report.generatedAt}</p>
        <h3 style="font-size:14px;color:#1e293b;margin:16px 0 8px;">Submission Metrics</h3>
        <ul style="font-size:13px;color:#334155;line-height:1.6;">
          <li>Total Submitted: <strong>${s.totalSubmitted}</strong> (Today: ${s.todaySubmitted})</li>
          <li>Approved: <strong>${s.approved}</strong> · Rejected: <strong>${s.rejected}</strong></li>
          <li>Pending Review: <strong>${s.pending}</strong> · In Review: <strong>${s.inProgress}</strong></li>
          <li>Resubmission Requests: <strong>${s.resubmissionRequests}</strong></li>
        </ul>
        <h3 style="font-size:14px;color:#1e293b;margin:16px 0 8px;">Review Metrics</h3>
        <ul style="font-size:13px;color:#334155;line-height:1.6;">
          <li>Completed Reviews: <strong>${r.completedReviews}</strong></li>
          <li>Average Review Time: <strong>${formatElapsed(r.averageReviewTimeSec)}</strong></li>
          <li>Approval Rate: <strong>${r.approvalRatePct}%</strong> · Rejection Rate: <strong>${r.rejectionRatePct}%</strong></li>
        </ul>
        <h3 style="font-size:14px;color:#1e293b;margin:16px 0 8px;">CMS Metrics</h3>
        <ul style="font-size:13px;color:#334155;line-height:1.6;">
          <li>CMS Upload Success: <strong>${c.cmsUploadSuccess}</strong></li>
          <li>CMS Upload Failure: <strong>${c.cmsUploadFailure}</strong></li>
          <li>CMS Links Generated: <strong>${c.cmsLinksGenerated}</strong></li>
          <li>Failed Synchronization: <strong>${c.failedSynchronization}</strong></li>
        </ul>
      </div>
    </div>
  `.trim();

  return { subject, text: lines.join("\n"), html };
}

export async function generateDailyStatusReport(
  options: {
    reportDate?: string | undefined;
    triggeredBy?: "scheduler" | "manual" | undefined;
    sendEmail?: boolean | undefined;
    recipientsOverride?: string[] | undefined;
  } = {},
): Promise<DailyStatusReport> {
  loadReportsDb();
  const base = buildDailyStatusMetrics(options.reportDate);
  const recipients = options.recipientsOverride?.length
    ? options.recipientsOverride
    : getAdminReviewerRecipientEmails();

  const report: DailyStatusReport = {
    id: `rpt-${base.reportDate}-${crypto.randomBytes(2).toString("hex")}`,
    ...base,
    generatedAt: new Date().toISOString(),
    triggeredBy: options.triggeredBy ?? "manual",
    recipients,
    emailDeliveryStatus: "not_configured",
  };

  if (options.sendEmail !== false) {
    const emailContent = formatDailyReportEmailBody(report);
    const dispatch = await dispatchEmailMessage({
      to: recipients,
      subject: emailContent.subject,
      textBody: emailContent.text,
      htmlBody: emailContent.html,
    });
    report.emailDeliveryStatus = dispatch.status;
    if (dispatch.error) {
      report.emailError = dispatch.error;
    }
  }

  cachedReports.unshift(report);
  if (cachedReports.length > 365) {
    cachedReports = cachedReports.slice(0, 365);
  }
  saveReportsDb();

  createNotification({
    targetRoles: ["reviewer", "super_admin"],
    eventType: "daily_report",
    title: `Daily Status Report Ready (${report.reportDate})`,
    message: `Total: ${report.submissionMetrics.totalSubmitted}, Approved: ${report.submissionMetrics.approved}, Pending: ${report.submissionMetrics.pending}, CMS Links: ${report.cmsMetrics.cmsLinksGenerated}.${report.emailError ? ` Email issue: ${report.emailError}` : ""}`,
    dashboardLink: "/admin/reports",
    emailStatus: report.emailDeliveryStatus,
    emailError: report.emailError,
    channels: ["dashboard", "notification_center", "realtime"],
  });

  runInBackground("daily report row", () => syncDailyReportToGoogleSheets(report));
  return report;
}

function escapePdfText(str: string): string {
  return String(str)
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/**
 * Generates a valid binary PDF 1.4 document for the Daily Status Report without external dependencies.
 */
export function renderDailyReportPdf(report: DailyStatusReport): Buffer {
  const s = report.submissionMetrics;
  const r = report.reviewMetrics;
  const c = report.cmsMetrics;

  const lines: Array<{ text: string; size: number; bold?: boolean }> = [
    { text: "TRUSTGRID - DAILY STATUS REPORT", size: 16, bold: true },
    { text: `Report Date: ${report.reportDate}   |   Generated: ${report.generatedAt}`, size: 9 },
    {
      text: `Triggered By: ${report.triggeredBy.toUpperCase()}   |   Email Status: ${report.emailDeliveryStatus}`,
      size: 9,
    },
    {
      text: "--------------------------------------------------------------------------------",
      size: 9,
    },
    { text: "1. SUBMISSION METRICS", size: 12, bold: true },
    { text: `   Total Videos Submitted:      ${s.totalSubmitted}`, size: 10 },
    { text: `   Today's Submissions:         ${s.todaySubmitted}`, size: 10 },
    { text: `   Approved Videos:             ${s.approved}`, size: 10 },
    { text: `   Rejected Videos:             ${s.rejected}`, size: 10 },
    { text: `   Pending Reviews:             ${s.pending}`, size: 10 },
    { text: `   In Progress Reviews:         ${s.inProgress}`, size: 10 },
    { text: `   Resubmission Requests:       ${s.resubmissionRequests}`, size: 10 },
    { text: `   On Hold / Escalated:         ${s.onHold} / ${s.escalated}`, size: 10 },
    { text: "", size: 8 },
    { text: "2. REVIEW METRICS & REVIEWER PERFORMANCE", size: 12, bold: true },
    { text: `   Completed Reviews:           ${r.completedReviews}`, size: 10 },
    { text: `   Average Review Time:         ${formatElapsed(r.averageReviewTimeSec)}`, size: 10 },
    { text: `   Approval Rate:               ${r.approvalRatePct}%`, size: 10 },
    { text: `   Rejection Rate:              ${r.rejectionRatePct}%`, size: 10 },
  ];

  if (r.reviewerPerformance.length === 0) {
    lines.push({ text: "   No completed reviewer activity recorded yet.", size: 9 });
  } else {
    for (const rp of r.reviewerPerformance.slice(0, 8)) {
      lines.push({
        text: `   - ${rp.reviewerName}: ${rp.reviewsCompleted} completed (Approved ${rp.approvedCount}, Rejected ${rp.rejectedCount}, Re-upload ${rp.reuploadRequestedCount}, Avg ${formatElapsed(rp.avgReviewTimeSec)})`,
        size: 9,
      });
    }
  }

  lines.push({ text: "", size: 8 });
  const cmsHost = (() => {
    try {
      const raw = process.env["CMS_WORDPRESS_URL"]?.trim();
      return raw ? new URL(raw).host : "intercms.govenics.com";
    } catch {
      return "intercms.govenics.com";
    }
  })();
  lines.push({ text: `3. CMS INTEGRATION METRICS (${cmsHost})`, size: 12, bold: true });
  lines.push({ text: `   CMS Upload Success:          ${c.cmsUploadSuccess}`, size: 10 });
  lines.push({ text: `   CMS Upload Failure:          ${c.cmsUploadFailure}`, size: 10 });
  lines.push({ text: `   CMS Links Generated:         ${c.cmsLinksGenerated}`, size: 10 });
  lines.push({ text: `   Failed Synchronization:        ${c.failedSynchronization}`, size: 10 });

  const streamOps: string[] = ["BT"];
  let y = 760;
  for (const line of lines) {
    if (y < 50) break;
    const fontKey = line.bold ? "/F2" : "/F1";
    streamOps.push(`${fontKey} ${line.size} Tf`);
    streamOps.push(`1 0 0 1 48 ${y} Tm`);
    streamOps.push(`(${escapePdfText(line.text)}) Tj`);
    y -= line.size + 6;
  }
  streamOps.push("ET");
  const contentStream = streamOps.join("\n");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(contentStream, "utf-8")} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf-8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf-8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]!).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf-8");
}

/** Creates and emails today's report unless the schedule already did. */
export async function runScheduledDailyReport(): Promise<DailyStatusReport | null> {
  const today = new Date().toISOString().slice(0, 10);
  const alreadySent = listDailyReports().some(
    (r) => r.reportDate === today && r.triggeredBy === "scheduler",
  );
  if (alreadySent) return null;
  return generateDailyStatusReport({
    reportDate: today,
    triggeredBy: "scheduler",
    sendEmail: true,
  });
}

/** Hourly check for long-running servers. Serverless hosts use /api/cron/daily-report instead. */
export function startDailyReportScheduler(): void {
  if (schedulerHandle || process.env["NODE_ENV"] === "test" || isServerlessRuntime()) return;
  const runCheck = async () => {
    const targetHourUtc = parseInt(process.env["DAILY_REPORT_HOUR_UTC"] || "18", 10);
    if (new Date().getUTCHours() < targetHourUtc) return;
    try {
      await withDurableState("/api/cron/daily-report", runScheduledDailyReport);
    } catch (error) {
      console.error("[reports] Scheduled daily report failed:", error);
    }
  };
  schedulerHandle = setInterval(
    () => {
      void runCheck();
    },
    60 * 60 * 1000,
  );
  if (typeof schedulerHandle.unref === "function") {
    schedulerHandle.unref();
  }
}
