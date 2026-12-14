import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  NotificationChannel,
  NotificationEventType,
  NotificationRecord,
  PortalRole,
  SubmissionRecord,
} from "./types";
import { escapeHtml } from "./security";
import { listRegisteredUsers, getEffectivePortalRole } from "./users";
import { syncNotificationToGoogleSheets } from "./sheets";
import { getFileMtimeMs, writeJsonFileSync } from "./json-persistence";

function getNotificationsDbPath(): string {
  return (
    process.env["NOTIFICATIONS_DATABASE_FILE"] ||
    path.join(process.cwd(), "data", "notifications-db.json")
  );
}

let cachedNotifications: NotificationRecord[] = [];
let loadedPath: string | null = null;
let loadedMtimeMs: number | null = null;

type NotificationListener = (notification: NotificationRecord) => void;
const realtimeListeners = new Set<NotificationListener>();

export function subscribeToNotifications(listener: NotificationListener): () => void {
  realtimeListeners.add(listener);
  return () => {
    realtimeListeners.delete(listener);
  };
}

function publishRealtime(record: NotificationRecord): void {
  for (const listener of realtimeListeners) {
    try {
      listener(record);
    } catch {
      // Ignore closed stream listener
    }
  }
}

function ensureDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadNotificationsDb(): void {
  const dbPath = getNotificationsDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  ensureDir(dbPath);
  try {
    if (fs.existsSync(dbPath)) {
      const raw = fs.readFileSync(dbPath, "utf-8");
      const parsed = JSON.parse(raw);
      cachedNotifications = Array.isArray(parsed) ? (parsed as NotificationRecord[]) : [];
    } else {
      cachedNotifications = [];
    }
  } catch {
    cachedNotifications = [];
  }
  loadedPath = dbPath;
  loadedMtimeMs = currentMtime;
}

function saveNotificationsDb(): void {
  const dbPath = getNotificationsDbPath();
  loadedPath = dbPath;
  loadedMtimeMs = writeJsonFileSync(dbPath, cachedNotifications, "notifications");
}

export function getAdminReviewerRecipientEmails(): string[] {
  const envRecipients = (process.env["REVIEWER_EMAILS"] || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));

  const registeredAdmins = listRegisteredUsers()
    .filter((u) => {
      const role = getEffectivePortalRole(u);
      return (role === "super_admin" || role === "reviewer") && u.accountStatus === "active";
    })
    .map((u) => u.email.toLowerCase());

  return Array.from(new Set([...envRecipients, ...registeredAdmins]));
}

export async function dispatchEmailMessage(params: {
  to: string[];
  subject: string;
  textBody: string;
  htmlBody: string;
}): Promise<{ status: "sent" | "queued" | "failed" | "not_configured"; error?: string }> {
  const recipients = params.to.filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (recipients.length === 0) {
    return { status: "not_configured", error: "No valid recipient email addresses configured." };
  }

  // Option 1: Resend HTTPS API (when RESEND_API_KEY is configured)
  const resendKey = process.env["RESEND_API_KEY"]?.trim();
  const fromEmail =
    process.env["EMAIL_FROM"]?.trim() || "TRUSTGRID Notifications <noreply@govenics.com>";
  if (resendKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromEmail,
          to: recipients,
          subject: params.subject,
          text: params.textBody,
          html: params.htmlBody,
        }),
      });
      if (res.ok) {
        return { status: "sent" };
      }
      return { status: "failed", error: `Email provider returned HTTP ${res.status}.` };
    } catch (err) {
      return {
        status: "failed",
        error: err instanceof Error ? err.message : "Email transport error.",
      };
    }
  }

  // Option 2: Google Apps Script Webhook MailApp relay
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim();
  const webhookSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"]?.trim();
  if (webhookUrl && webhookSecret) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiSecret: webhookSecret,
          entity: "EmailDispatch",
          action: "send_email",
          email: {
            to: recipients,
            subject: params.subject,
            textBody: params.textBody,
            htmlBody: params.htmlBody,
          },
        }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { synced?: boolean; sent?: boolean };
        if (data.synced || data.sent) return { status: "sent" };
      }
      return { status: "failed", error: `Apps Script mail relay returned HTTP ${res.status}.` };
    } catch (err) {
      return {
        status: "failed",
        error: err instanceof Error ? err.message : "Apps Script mail relay failed.",
      };
    }
  }

  return {
    status: "not_configured",
    error:
      "Configure RESEND_API_KEY or GOOGLE_SHEETS_WEBHOOK_URL + GOOGLE_SHEETS_WEBHOOK_SECRET for live email delivery.",
  };
}

export function createNotification(input: {
  recipientUserId?: string | undefined;
  recipientEmail?: string | undefined;
  targetRoles: PortalRole[];
  eventType: NotificationEventType;
  title: string;
  message: string;
  submissionId?: string | undefined;
  videoId?: string | undefined;
  studentName?: string | undefined;
  cmsUrl?: string | undefined;
  dashboardLink?: string | undefined;
  emailStatus?: NotificationRecord["emailStatus"];
  emailError?: string | undefined;
  channels?: NotificationChannel[] | undefined;
}): NotificationRecord {
  loadNotificationsDb();
  const record: NotificationRecord = {
    id: `notif-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    ...(input.recipientUserId ? { recipientUserId: input.recipientUserId } : {}),
    ...(input.recipientEmail ? { recipientEmail: input.recipientEmail } : {}),
    targetRoles: input.targetRoles,
    eventType: input.eventType,
    title: input.title,
    message: input.message,
    ...(input.submissionId ? { submissionId: input.submissionId } : {}),
    ...(input.videoId ? { videoId: input.videoId } : {}),
    ...(input.studentName ? { studentName: input.studentName } : {}),
    ...(input.cmsUrl ? { cmsUrl: input.cmsUrl } : {}),
    ...(input.dashboardLink ? { dashboardLink: input.dashboardLink } : {}),
    emailStatus: input.emailStatus ?? "not_configured",
    ...(input.emailError ? { emailError: input.emailError } : {}),
    channels: input.channels ?? ["dashboard", "notification_center", "realtime"],
    readBy: [],
    createdAt: new Date().toISOString(),
  };

  cachedNotifications.unshift(record);
  if (cachedNotifications.length > 2000) {
    cachedNotifications = cachedNotifications.slice(0, 2000);
  }
  saveNotificationsDb();
  publishRealtime(record);

  void syncNotificationToGoogleSheets(record).catch(() => {});

  return record;
}

function formatEmailHtml(
  title: string,
  lines: string[],
  actionLabel?: string,
  actionUrl?: string,
): string {
  const rows = lines
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:0 0 8px 0;color:#334155;font-size:14px;line-height:1.5;">${escapeHtml(line)}</p>`,
    )
    .join("");
  const button =
    actionLabel && actionUrl
      ? `<p style="margin:20px 0 0 0;"><a href="${escapeHtml(actionUrl)}" style="display:inline-block;background:#1b2438;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px;">${escapeHtml(actionLabel)}</a></p>`
      : "";
  return `
    <div style="font-family:'Plus Jakarta Sans',Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;border-radius:16px;">
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;">
        <p style="margin:0 0 6px 0;font-size:12px;font-weight:700;letter-spacing:0.08em;color:#2563eb;text-transform:uppercase;">TRUSTGRID Video Review Platform</p>
        <h2 style="margin:0 0 16px 0;font-size:20px;color:#0f172a;">${escapeHtml(title)}</h2>
        ${rows}
        ${button}
      </div>
    </div>
  `.trim();
}

export async function notifyOnSubmissionCreated(
  submission: SubmissionRecord,
  appBaseUrl: string,
): Promise<NotificationRecord> {
  const cleanBase = (appBaseUrl || process.env["APPLICATION_BASE_URL"] || "").replace(/\/$/, "");
  const dashboardLink = cleanBase
    ? `${cleanBase}/admin/reviews/${encodeURIComponent(submission.submissionId)}`
    : `/admin/reviews/${encodeURIComponent(submission.submissionId)}`;
  const cmsLinkDisplay = submission.cmsUrl || "Pending CMS generation";
  const subject = `New Video Submission: ${submission.studentName} (${submission.submissionId})`;
  const lines = [
    "A new student video submission has entered the review queue.",
    `Student Name: ${submission.studentName}`,
    `Application Number: ${submission.applicationNumber || "Not provided"}`,
    `Submission Time: ${submission.uploadTimestamp}`,
    `Submission ID: ${submission.submissionId}`,
    `CMS URL: ${cmsLinkDisplay}`,
    `Review Dashboard Link: ${dashboardLink}`,
  ];

  const recipients = getAdminReviewerRecipientEmails();
  const emailResult = await dispatchEmailMessage({
    to: recipients,
    subject,
    textBody: lines.join("\n"),
    htmlBody: formatEmailHtml(
      "New Video Submission Received",
      lines,
      "Open Review Queue",
      dashboardLink,
    ),
  });

  return createNotification({
    targetRoles: ["reviewer", "super_admin"],
    eventType: "new_submission",
    title: `New Submission from ${submission.studentName}`,
    message: `Submission ${submission.submissionId} (${submission.applicationNumber || "No App #"}) submitted at ${new Date(submission.uploadTimestamp).toLocaleString()}. CMS Link: ${cmsLinkDisplay}`,
    submissionId: submission.submissionId,
    videoId: submission.videoId,
    studentName: submission.studentName,
    cmsUrl: submission.cmsUrl,
    dashboardLink: `/admin/reviews/${submission.submissionId}`,
    emailStatus: emailResult.status,
    emailError: emailResult.error,
    channels: ["dashboard", "notification_center", "realtime", "email"],
  });
}

export async function notifyOnCmsLinkGenerated(
  submission: SubmissionRecord,
  appBaseUrl: string,
): Promise<NotificationRecord> {
  const cleanBase = (appBaseUrl || process.env["APPLICATION_BASE_URL"] || "").replace(/\/$/, "");
  const dashboardLink = cleanBase
    ? `${cleanBase}/admin/reviews/${encodeURIComponent(submission.submissionId)}`
    : `/admin/reviews/${encodeURIComponent(submission.submissionId)}`;

  const subject = `CMS Link Generated: ${submission.submissionId} (${submission.studentName})`;
  const lines = [
    "A WordPress CMS record and video link have been generated for a student submission.",
    `CMS Link: ${submission.cmsUrl}`,
    `CMS Entry ID: ${submission.cmsEntryId || "Internal"}`,
    `Submission Reference: ${submission.submissionId}`,
    `Student Name: ${submission.studentName}`,
    `Student Email: ${submission.studentEmail}`,
    `Application Number: ${submission.applicationNumber || "Not provided"}`,
    `Review Screen: ${dashboardLink}`,
  ];

  const recipients = getAdminReviewerRecipientEmails();
  const emailResult = await dispatchEmailMessage({
    to: recipients,
    subject,
    textBody: lines.join("\n"),
    htmlBody: formatEmailHtml(
      "CMS Video Link Generated",
      lines,
      "Review Submission",
      dashboardLink,
    ),
  });

  return createNotification({
    targetRoles: ["reviewer", "super_admin"],
    eventType: "cms_link_generated",
    title: `CMS Link Generated (${submission.submissionId})`,
    message: `CMS entry ready for ${submission.studentName} (${submission.applicationNumber || submission.studentEmail}): ${submission.cmsUrl}`,
    submissionId: submission.submissionId,
    videoId: submission.videoId,
    studentName: submission.studentName,
    cmsUrl: submission.cmsUrl,
    dashboardLink: `/admin/reviews/${submission.submissionId}`,
    emailStatus: emailResult.status,
    emailError: emailResult.error,
    channels: ["dashboard", "notification_center", "realtime", "email"],
  });
}

export async function notifyOnReviewCompleted(
  submission: SubmissionRecord,
  appBaseUrl: string,
): Promise<NotificationRecord | null> {
  const status = submission.reviewStatus;
  if (
    status !== "Approved" &&
    status !== "Rejected" &&
    status !== "Reupload Required" &&
    status !== "On Hold" &&
    status !== "Escalated"
  ) {
    return null;
  }

  const eventMap: Record<
    "Approved" | "Rejected" | "Reupload Required" | "On Hold" | "Escalated",
    { eventType: NotificationEventType; title: string; headline: string }
  > = {
    Approved: {
      eventType: "review_approved",
      title: "Video Submission Approved",
      headline: "Congratulations! Your video submission has been approved.",
    },
    Rejected: {
      eventType: "review_rejected",
      title: "Video Submission Rejected",
      headline: "Your video submission has been reviewed and was not approved.",
    },
    "Reupload Required": {
      eventType: "reupload_required",
      title: "Re-upload Requested for Your Video",
      headline: "A reviewer has requested that you re-upload your video submission.",
    },
    "On Hold": {
      eventType: "review_on_hold",
      title: "Video Submission Placed On Hold",
      headline: "Your video submission is currently on hold pending further verification.",
    },
    Escalated: {
      eventType: "review_escalated",
      title: "Video Submission Escalated for Senior Review",
      headline: "Your video submission has been escalated to a senior reviewer.",
    },
  };

  const meta = eventMap[status];
  const cleanBase = (appBaseUrl || process.env["APPLICATION_BASE_URL"] || "").replace(/\/$/, "");
  const studentLink = cleanBase
    ? `${cleanBase}/student/submissions/${encodeURIComponent(submission.submissionId)}`
    : `/student/submissions/${encodeURIComponent(submission.submissionId)}`;

  const lines = [
    meta.headline,
    `Submission ID: ${submission.submissionId}`,
    `Title: ${submission.title}`,
    `Review Status: ${submission.reviewStatus}`,
    submission.comments ? `Reviewer Feedback: ${submission.comments}` : "",
    submission.rejectionReason ? `Reason: ${submission.rejectionReason}` : "",
    `View in Student Portal: ${studentLink}`,
  ].filter(Boolean);

  const emailResult = submission.studentEmail
    ? await dispatchEmailMessage({
        to: [submission.studentEmail],
        subject: `${meta.title} — ${submission.submissionId}`,
        textBody: lines.join("\n"),
        htmlBody: formatEmailHtml(
          meta.title,
          lines,
          status === "Reupload Required" ? "Re-upload Video Now" : "View Submission Status",
          studentLink,
        ),
      })
    : { status: "not_configured" as const, error: "Student email missing." };

  return createNotification({
    recipientUserId: submission.studentId,
    recipientEmail: submission.studentEmail,
    targetRoles: ["student"],
    eventType: meta.eventType,
    title: meta.title,
    message:
      status === "Reupload Required"
        ? `Re-upload requested for "${submission.title}": ${submission.comments || submission.rejectionReason || "Please record or upload a new version."}`
        : status === "Rejected"
          ? `Your submission "${submission.title}" was rejected. Reason: ${submission.rejectionReason || submission.comments || "See reviewer feedback."}`
          : `Your submission "${submission.title}" status is now ${submission.reviewStatus}.${submission.comments ? ` Feedback: ${submission.comments}` : ""}`,
    submissionId: submission.submissionId,
    videoId: submission.videoId,
    studentName: submission.studentName,
    cmsUrl: submission.cmsUrl,
    dashboardLink: `/student/submissions/${submission.submissionId}`,
    emailStatus: emailResult.status,
    emailError: emailResult.error,
    channels: ["dashboard", "notification_center", "realtime", "email"],
  });
}

export function listNotificationsForUser(user: {
  id: string;
  email: string;
  role?: string | undefined;
  userCategory?:
    "super_admin" | "reviewer" | "organization" | "direct_user" | "student" | undefined;
  organizationId?: string | undefined;
}): Array<NotificationRecord & { read: boolean }> {
  loadNotificationsDb();
  const portalRole = getEffectivePortalRole(user);

  return cachedNotifications
    .filter((n) => {
      if (portalRole === "student") {
        if (!n.targetRoles.includes("student")) return false;
        if (n.recipientUserId && n.recipientUserId === user.id) return true;
        if (n.recipientEmail && n.recipientEmail.toLowerCase() === user.email.toLowerCase())
          return true;
        return false;
      }
      return n.targetRoles.includes(portalRole) || n.recipientUserId === user.id;
    })
    .map((n) => ({
      ...n,
      read: n.readBy.includes(user.id),
    }));
}

export function markNotificationReadForUser(notificationId: string, userId: string): boolean {
  loadNotificationsDb();
  const idx = cachedNotifications.findIndex((n) => n.id === notificationId);
  if (idx === -1) return false;
  const item = cachedNotifications[idx]!;
  if (!item.readBy.includes(userId)) {
    item.readBy.push(userId);
    saveNotificationsDb();
  }
  return true;
}

export function markAllNotificationsReadForUser(user: {
  id: string;
  email: string;
  role?: string | undefined;
  userCategory?:
    "super_admin" | "reviewer" | "organization" | "direct_user" | "student" | undefined;
  organizationId?: string | undefined;
}): number {
  loadNotificationsDb();
  const visible = listNotificationsForUser(user);
  let updatedCount = 0;
  for (const v of visible) {
    if (!v.read) {
      const target = cachedNotifications.find((n) => n.id === v.id);
      if (target && !target.readBy.includes(user.id)) {
        target.readBy.push(user.id);
        updatedCount++;
      }
    }
  }
  if (updatedCount > 0) saveNotificationsDb();
  return updatedCount;
}
