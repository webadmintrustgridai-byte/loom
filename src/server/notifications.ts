import crypto from "node:crypto";
import type {
  NotificationChannel,
  NotificationEventType,
  NotificationRecord,
  PortalRole,
  SubmissionRecord,
} from "./types";
import { fetchWithTimeout, runInBackground } from "./background";
import { escapeHtml } from "./security";
import { statusLabel } from "../lib/utils";
import { listRegisteredUsers, getEffectivePortalRole } from "./users";
import { syncNotificationToGoogleSheets } from "./sheets";
import {
  getDefaultDataFilePath,
  getFileMtimeMs,
  readJsonFileSync,
  writeJsonFileSync,
} from "./json-persistence";

function getNotificationsDbPath(): string {
  return (
    process.env["NOTIFICATIONS_DATABASE_FILE"] || getDefaultDataFilePath("notifications-db.json")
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

function loadNotificationsDb(): void {
  const dbPath = getNotificationsDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  const parsed = readJsonFileSync(dbPath, "notifications");
  cachedNotifications = Array.isArray(parsed) ? (parsed as NotificationRecord[]) : [];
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

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function extractEmailAddress(formatted: string): string {
  const match = formatted.match(/<([^>]+)>/);
  return (match?.[1] || formatted).trim();
}

function dotStuffBody(text: string): string {
  return text.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
}

function encodeHeaderUtf8(value: string): string {
  const clean = sanitizeHeaderValue(value);
  return /[^\x20-\x7E]/.test(clean)
    ? `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`
    : clean;
}

async function sendSmtpEmail(params: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  to: string[];
  subject: string;
  textBody: string;
  htmlBody: string;
}): Promise<{ status: "sent" | "failed"; error?: string }> {
  const net = await import("node:net");
  const tls = await import("node:tls");

  const socketTimeoutMs = 15_000;
  const fromAddress = extractEmailAddress(params.from);
  const boundary = `----=_TrustGrid_${crypto.randomBytes(8).toString("hex")}`;
  const dateHeader = new Date().toUTCString();
  const messageId = `<${crypto.randomUUID()}@${fromAddress.split("@")[1] || "trustgrid.ai"}>`;

  const mimeMessage = [
    `From: ${sanitizeHeaderValue(params.from)}`,
    `To: ${params.to.map(sanitizeHeaderValue).join(", ")}`,
    `Subject: ${encodeHeaderUtf8(params.subject)}`,
    `Date: ${dateHeader}`,
    `Message-ID: ${messageId}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    `Content-Transfer-Encoding: base64`,
    "",
    Buffer.from(params.textBody, "utf8").toString("base64"),
    "",
    `--${boundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    `Content-Transfer-Encoding: base64`,
    "",
    Buffer.from(params.htmlBody, "utf8").toString("base64"),
    "",
    `--${boundary}--`,
  ].join("\r\n");

  const createResponseReader = (sock: import("node:net").Socket) => {
    let buffer = "";
    const queue: Array<{ code: number; lines: string[] }> = [];
    let pending: {
      resolve: (res: { code: number; lines: string[] }) => void;
      reject: (err: Error) => void;
    } | null = null;
    let closedError: Error | null = null;
    let currentLines: string[] = [];

    const onData = (chunk: Buffer | string) => {
      buffer += chunk.toString("utf8");
      while (true) {
        const idx = buffer.indexOf("\n");
        if (idx === -1) break;
        const rawLine = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        if (!rawLine) continue;
        currentLines.push(rawLine);
        const match = rawLine.match(/^(\d{3})([ -])/);
        if (match && match[2] === " ") {
          const entry = { code: Number(match[1]), lines: currentLines };
          currentLines = [];
          if (pending) {
            const p = pending;
            pending = null;
            p.resolve(entry);
          } else {
            queue.push(entry);
          }
        }
      }
    };

    const onError = (err: Error) => {
      closedError = err;
      if (pending) {
        const p = pending;
        pending = null;
        p.reject(err);
      }
    };

    const onClose = () => {
      if (!closedError) closedError = new Error("SMTP connection closed unexpectedly.");
      if (pending) {
        const p = pending;
        pending = null;
        p.reject(closedError);
      }
    };

    sock.on("data", onData);
    sock.on("error", onError);
    sock.on("close", onClose);

    const read = () =>
      new Promise<{ code: number; lines: string[] }>((resolve, reject) => {
        if (queue.length > 0) {
          resolve(queue.shift()!);
          return;
        }
        if (closedError) {
          reject(closedError);
          return;
        }
        pending = { resolve, reject };
      });

    const detach = () => {
      sock.off("data", onData);
      sock.off("error", onError);
      sock.off("close", onClose);
    };

    return { read, detach };
  };

  let socket: import("node:net").Socket | null = null;
  try {
    socket = params.secure
      ? tls.connect({
          host: params.host,
          port: params.port,
          servername: params.host,
          rejectUnauthorized: true,
        })
      : net.connect({ host: params.host, port: params.port });
    socket.setTimeout(socketTimeoutMs);
    socket.on("timeout", () => {
      socket?.destroy(new Error(`SMTP connection timed out after ${socketTimeoutMs / 1000}s.`));
    });

    await new Promise<void>((resolve, reject) => {
      const event = params.secure ? "secureConnect" : "connect";
      const onReady = () => {
        socket?.off("error", onErr);
        resolve();
      };
      const onErr = (err: Error) => {
        socket?.off(event, onReady);
        reject(err);
      };
      socket!.once(event, onReady);
      socket!.once("error", onErr);
    });

    let reader = createResponseReader(socket);
    const sendCmd = async (cmd: string, expectedCodes: number[], label: string) => {
      socket!.write(`${cmd}\r\n`);
      const res = await reader.read();
      if (!expectedCodes.includes(res.code)) {
        const msg = res.lines.join(" ");
        if (res.code === 535 || res.code === 534) {
          throw new Error(
            `SMTP authentication rejected (${res.code}). For Gmail / Google Workspace, enable 2-Step Verification and use a 16-character App Password in SMTP_PASS. Details: ${msg}`,
          );
        }
        throw new Error(`SMTP ${label} failed (${res.code}): ${msg}`);
      }
      return res;
    };

    const greeting = await reader.read();
    if (greeting.code !== 220) {
      throw new Error(
        `SMTP server rejected connection (${greeting.code}): ${greeting.lines.join(" ")}`,
      );
    }

    await sendCmd("EHLO trustgrid.local", [250], "EHLO");

    if (!params.secure) {
      await sendCmd("STARTTLS", [220], "STARTTLS");
      reader.detach();
      const plainSock = socket;
      const upgraded = tls.connect({
        socket: plainSock,
        servername: params.host,
        rejectUnauthorized: true,
      });
      await new Promise<void>((resolve, reject) => {
        upgraded.once("secureConnect", resolve);
        upgraded.once("error", reject);
      });
      socket = upgraded;
      socket.setTimeout(socketTimeoutMs);
      reader = createResponseReader(socket);
      await sendCmd("EHLO trustgrid.local", [250], "EHLO (TLS)");
    }

    await sendCmd("AUTH LOGIN", [334], "AUTH LOGIN");
    await sendCmd(Buffer.from(params.user, "utf8").toString("base64"), [334], "AUTH user");
    await sendCmd(Buffer.from(params.pass, "utf8").toString("base64"), [235], "AUTH pass");
    await sendCmd(`MAIL FROM:<${fromAddress}>`, [250], "MAIL FROM");
    for (const rcpt of params.to) {
      await sendCmd(`RCPT TO:<${extractEmailAddress(rcpt)}>`, [250, 251], `RCPT TO ${rcpt}`);
    }
    await sendCmd("DATA", [354], "DATA");
    socket.write(`${dotStuffBody(mimeMessage)}\r\n.\r\n`);
    const dataAck = await reader.read();
    if (dataAck.code !== 250) {
      throw new Error(`SMTP DATA rejected (${dataAck.code}): ${dataAck.lines.join(" ")}`);
    }
    socket.write("QUIT\r\n");
    return { status: "sent" };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "SMTP email delivery failed.",
    };
  } finally {
    socket?.end();
    socket?.destroy();
  }
}

export async function dispatchEmailMessage(params: {
  to: string[];
  subject: string;
  textBody: string;
  htmlBody: string;
  /** Text version for the Apps Script relay, which also stores it in the spreadsheet. */
  relayTextBody?: string;
}): Promise<{ status: "sent" | "queued" | "failed" | "not_configured"; error?: string }> {
  const recipients = params.to.filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (recipients.length === 0) {
    return { status: "not_configured", error: "No valid recipient email addresses configured." };
  }

  // Option 1: Direct SMTP (e.g. poojasri@trustgrid.ai via Google Workspace / Gmail App Password)
  const smtpHost = process.env["SMTP_HOST"]?.trim();
  const smtpUser = process.env["SMTP_USER"]?.trim();
  const smtpPass = process.env["SMTP_PASS"]?.trim();
  const smtpPort = Number(process.env["SMTP_PORT"]?.trim() || "465");
  const smtpSecure =
    process.env["SMTP_SECURE"]?.trim().toLowerCase() === "false"
      ? false
      : process.env["SMTP_SECURE"]?.trim().toLowerCase() === "true" || smtpPort === 465;
  const fromEmail =
    process.env["EMAIL_FROM"]?.trim() ||
    (smtpUser
      ? `TRUSTGRID Assessment Team <${smtpUser}>`
      : "TRUSTGRID Notifications <noreply@govenics.com>");

  if (smtpHost && smtpUser && smtpPass) {
    return sendSmtpEmail({
      host: smtpHost,
      port: Number.isFinite(smtpPort) && smtpPort > 0 ? smtpPort : 465,
      secure: smtpSecure,
      user: smtpUser,
      pass: smtpPass,
      from: fromEmail,
      to: recipients,
      subject: params.subject,
      textBody: params.textBody,
      htmlBody: params.htmlBody,
    });
  }

  // Option 2: Resend HTTPS API (when RESEND_API_KEY is configured)
  const resendKey = process.env["RESEND_API_KEY"]?.trim();
  if (resendKey) {
    try {
      const res = await fetchWithTimeout("https://api.resend.com/emails", {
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

  // Option 3: Google Apps Script Webhook MailApp relay
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim();
  const webhookSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"]?.trim();
  if (webhookUrl && webhookSecret) {
    try {
      const res = await fetchWithTimeout(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiSecret: webhookSecret,
          entity: "EmailDispatch",
          action: "send_email",
          email: {
            to: recipients,
            subject: params.subject,
            textBody: params.relayTextBody ?? params.textBody,
            htmlBody: params.htmlBody,
          },
        }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          synced?: boolean;
          sent?: boolean;
          error?: string;
        };
        if (data.synced || data.sent) return { status: "sent" };
        if (data.error) {
          return { status: "failed", error: `Apps Script mail relay error: ${data.error}` };
        }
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
      "Configure SMTP_HOST + SMTP_USER + SMTP_PASS, RESEND_API_KEY, or GOOGLE_SHEETS_WEBHOOK_URL + GOOGLE_SHEETS_WEBHOOK_SECRET for live email delivery.",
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

  runInBackground("notification row", () => syncNotificationToGoogleSheets(record));

  return record;
}

export function formatEmailHtml(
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
    message: `${submission.title} (${submission.applicationNumber || "no application number"}) is ready for review.`,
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
      title: "Video Submission Sent for Senior Review",
      headline: "Your video submission has been passed to a senior reviewer.",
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
    `Review Status: ${statusLabel(submission.reviewStatus)}`,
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

export async function notifyOnAssessmentCompleted(params: {
  studentId: string;
  studentName: string;
  studentEmail: string;
  totalAssignments: number;
  appBaseUrl: string;
}): Promise<NotificationRecord | null> {
  loadNotificationsDb();
  const alreadySent = cachedNotifications.some(
    (n) =>
      n.eventType === "assessment_completed" &&
      n.recipientUserId === params.studentId &&
      n.emailStatus === "sent",
  );
  if (alreadySent) return null;

  const cleanBase = (params.appBaseUrl || process.env["APPLICATION_BASE_URL"] || "").replace(
    /\/$/,
    "",
  );
  const dashboardLink = cleanBase ? `${cleanBase}/student/dashboard` : "/student/dashboard";
  const subject = "Thank You for Completing Your Video Assessment — TRUSTGRID";
  const lines = [
    `Dear ${params.studentName || "Student"},`,
    `Thank you for completing and submitting all ${params.totalAssignments} video assessments for the TRUSTGRID screening process.`,
    "All five videos have been received and verified successfully. Our review team will evaluate your submissions and reach out with updates.",
    "You can track your submission status anytime in your Student Portal.",
    "Best regards,",
    "Poojasri",
    "TRUSTGRID Team (poojasri@trustgrid.ai)",
  ];

  const emailResult = params.studentEmail
    ? await dispatchEmailMessage({
        to: [params.studentEmail],
        subject,
        textBody: lines.join("\n\n"),
        htmlBody: formatEmailHtml(
          "Thank You for Completing All 5 Video Assessments!",
          lines,
          "Open Student Dashboard",
          dashboardLink,
        ),
      })
    : { status: "not_configured" as const, error: "Student email missing." };

  return createNotification({
    recipientUserId: params.studentId,
    recipientEmail: params.studentEmail,
    targetRoles: ["student"],
    eventType: "assessment_completed",
    title: "Assessment Completed — Thank You!",
    message: `All ${params.totalAssignments} video assessments have been received. Thank you for completing your assessment!`,
    studentName: params.studentName,
    dashboardLink: "/student/dashboard",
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

export function markNotificationReadForUser(
  notificationId: string,
  user: Parameters<typeof listNotificationsForUser>[0],
): boolean {
  // Someone else's notification is reported as missing, and its state is left alone.
  const visible = listNotificationsForUser(user).some((n) => n.id === notificationId);
  const item = visible ? cachedNotifications.find((n) => n.id === notificationId) : undefined;
  if (!item) return false;
  if (!item.readBy.includes(user.id)) {
    item.readBy.push(user.id);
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
