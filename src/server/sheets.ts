import crypto from "node:crypto";
import { SCREENING_ASSIGNMENTS } from "../lib/assignments";
import { fetchWithTimeout } from "./background";
import { centralAuth, isCentralAuthEnabled } from "./central-auth";
import type { SubmissionRecord, VideoRecord } from "./types";

export const SHEET_SCHEMA = {
  Users: [
    "user_id",
    "full_name",
    "email",
    "phone",
    "year",
    "semester",
    "application_number",
    "organization",
    "designation",
    "role",
    "account_status",
    "completed_videos",
    "video_1_link",
    "video_2_link",
    "video_3_link",
    "video_4_link",
    "video_5_link",
    "all_video_links",
    "created_at",
    "updated_at",
    "wordpress_page_id",
    "wordpress_page_url",
    "candidate_id",
    "date_of_birth",
    "registration_date",
    "application_status",
    "last_updated",
    "video_1_status",
    "video_2_status",
    "video_3_status",
    "video_4_status",
    "video_5_status",
    "assessment_taken",
    "approved_videos",
    "pending_videos",
    "rejected_videos",
    "resubmission_videos",
    "completion_status",
    "completed_topics",
    "portal_student_page_url",
  ],
  Videos: [
    "video_id",
    "title",
    "description",
    "owner_id",
    "original_filename",
    "storage_key",
    "file_size",
    "mime_type",
    "duration",
    "category_id",
    "visibility",
    "status",
    "created_at",
    "author_name",
    "author_email",
    "author_phone",
    "application_number",
    "assignment_id",
    "assignment_title",
    "submission_method",
    "video_link",
    "portal_video_url",
    "cms_url",
    "cms_entry_id",
    "cms_media_id",
    "cms_media_url",
    "cms_sync_status",
    "review_status",
    "reviewer_id",
    "review_date",
    "review_comments",
    "rejection_reason",
    "resubmission_count",
    "updated_at",
    "candidate_id",
  ],
  Submissions: [
    "submission_id",
    "student_id",
    "student_name",
    "student_email",
    "student_phone",
    "year",
    "semester",
    "application_number",
    "video_id",
    "topic_id",
    "title",
    "submission_method",
    "file_name",
    "upload_timestamp",
    "duration_seconds",
    "file_size_bytes",
    "storage_path",
    "video_link",
    "portal_video_url",
    "cms_url",
    "cms_entry_id",
    "cms_media_id",
    "cms_media_url",
    "cms_sync_status",
    "review_status",
    "reviewer_id",
    "review_date",
    "comments",
    "rejection_reason",
    "resubmission_count",
    "candidate_id",
  ],
  VideoLinks: [
    "video_id",
    "submission_id",
    "student_id",
    "student_name",
    "student_email",
    "student_phone",
    "topic_id",
    "video_number",
    "topic_title",
    "video_link",
    "cms_media_url",
    "cms_post_url",
    "portal_video_url",
    "admin_review_url",
    "cms_media_id",
    "cms_entry_id",
    "cms_sync_status",
    "submission_method",
    "duration_seconds",
    "review_status",
    "submitted_at",
    "updated_at",
    "candidate_id",
  ],
  Reviews: [
    "review_id",
    "submission_id",
    "video_id",
    "reviewer_id",
    "reviewer_name",
    "status",
    "comments",
    "rejection_reason",
    "created_at",
    "updated_at",
  ],
  Notifications: [
    "notification_id",
    "user_id",
    "email",
    "event_type",
    "subject",
    "message",
    "submission_id",
    "cms_url",
    "status",
    "created_at",
  ],
  Categories: ["category_id", "category_name", "description", "created_at"],
  Tags: ["tag_id", "tag_name", "created_at"],
  VideoTags: ["video_id", "tag_id"],
  Channels: ["channel_id", "channel_name", "description", "owner_id", "visibility", "created_at"],
  Groups: ["group_id", "group_name", "description", "owner_id", "created_at"],
  Folders: ["folder_id", "folder_name", "parent_folder_id", "owner_id", "created_at"],
  VideoTranscripts: [
    "transcript_id",
    "video_id",
    "transcript_text",
    "language",
    "transcription_status",
    "created_at",
  ],
  ActivityLogs: [
    "log_id",
    "user_id",
    "action",
    "entity_type",
    "entity_id",
    "timestamp",
    "actor_name",
    "actor_email",
    "result",
    "ip_address",
    "details",
  ],
} as const;

export type SheetTabName = keyof typeof SHEET_SCHEMA;

export type SheetUserPayload = {
  id: string;
  candidateId?: string | undefined;
  name: string;
  email: string;
  phone?: string | undefined;
  dateOfBirth?: string | undefined;
  registrationDate?: string | undefined;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber?: string | undefined;
  organization?: string | undefined;
  designation?: string | undefined;
  role: string;
  accountStatus?: string | undefined;
  applicationStatus?: string | undefined;
  wordpressPageId?: string | undefined;
  wordpressPageUrl?: string | undefined;
  portalStudentPageUrl?: string | undefined;
  completedVideos?: number | undefined;
  video1Link?: string | undefined;
  video2Link?: string | undefined;
  video3Link?: string | undefined;
  video4Link?: string | undefined;
  video5Link?: string | undefined;
  allVideoLinks?: string | undefined;
  video1Status?: string | undefined;
  video2Status?: string | undefined;
  video3Status?: string | undefined;
  video4Status?: string | undefined;
  video5Status?: string | undefined;
  assessmentTaken?: string | undefined;
  approvedVideos?: number | undefined;
  pendingVideos?: number | undefined;
  rejectedVideos?: number | undefined;
  resubmissionVideos?: number | undefined;
  completionStatus?: string | undefined;
  completedTopics?: string | undefined;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
  lastUpdated?: string | undefined;
};

export type SheetVideoPayload = {
  id: string;
  candidateId?: string | undefined;
  submissionId?: string | undefined;
  title: string;
  description?: string | undefined;
  ownerId: string;
  originalFilename?: string | undefined;
  authorName: string;
  authorEmail: string;
  authorPhone?: string | undefined;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber?: string | undefined;
  cmsEntryId?: string | undefined;
  cmsMediaId?: string | undefined;
  cmsMediaUrl?: string | undefined;
  cmsSyncStatus?: string | undefined;
  submissionMethod?: "recorded" | "uploaded" | undefined;
  storageKey: string;
  mimeType: string;
  fileSize: number;
  durationSec: number;
  status: string;
  visibility: string;
  category: string;
  tags: string[];
  assignmentId?: string | undefined;
  assignmentTitle?: string | undefined;
  videoLink?: string | undefined;
  portalVideoUrl?: string | undefined;
  adminReviewUrl?: string | undefined;
  cmsUrl?: string | undefined;
  reviewStatus?: string | undefined;
  reviewerId?: string | undefined;
  reviewDate?: string | undefined;
  reviewComments?: string | undefined;
  rejectionReason?: string | undefined;
  resubmissionCount?: number | undefined;
  createdAt: string;
  updatedAt: string;
};

export function resolvePublicBaseUrl(appOrigin?: string): string {
  const candidate = (
    appOrigin ||
    process.env["APPLICATION_BASE_URL"] ||
    process.env["APP_BASE_URL"] ||
    ""
  ).trim();
  if (!candidate || !/^https?:\/\//i.test(candidate)) return "";
  return candidate.replace(/\/$/, "");
}

export function extractTopicNumber(topicId?: string, title?: string): string {
  const combined = `${topicId || ""} ${title || ""}`.trim();
  const explicit = combined.match(/(?:assignment|video)[-_ ]?(\d+)/i);
  if (explicit?.[1]) return explicit[1];

  const normalized = combined.toLowerCase();
  if (normalized.includes("personal introduction")) return "1";
  if (normalized.includes("technical") || normalized.includes("academic problem")) return "2";
  if (normalized.includes("adversity") || normalized.includes("resilience")) return "3";
  if (normalized.includes("career vision")) return "4";
  if (normalized.includes("social cause") || normalized.includes("tech-driven")) return "5";
  return "";
}

export function buildVideoLinks(input: {
  videoId: string;
  cmsUrl?: string | undefined;
  cmsMediaUrl?: string | undefined;
  portalVideoUrl?: string | undefined;
  adminReviewUrl?: string | undefined;
  appOrigin?: string | undefined;
}): {
  videoLink: string;
  cmsPostUrl: string;
  cmsMediaUrl: string;
  portalVideoUrl: string;
  adminReviewUrl: string;
} {
  const base = resolvePublicBaseUrl(input.appOrigin);
  const encodedId = encodeURIComponent(input.videoId);
  const portalVideoUrl =
    input.portalVideoUrl || (base ? `${base}/videos/${encodedId}` : `/videos/${encodedId}`);
  const adminReviewUrl =
    input.adminReviewUrl ||
    (base ? `${base}/admin/reviews/${encodedId}` : `/admin/reviews/${encodedId}`);
  const cmsMediaUrl = (input.cmsMediaUrl || "").trim();
  const cmsPostUrl = (input.cmsUrl || "").trim();
  const absoluteCmsPost = /^https?:\/\//i.test(cmsPostUrl) ? cmsPostUrl : "";
  const videoLink = cmsMediaUrl || absoluteCmsPost || portalVideoUrl;

  return {
    videoLink,
    cmsPostUrl,
    cmsMediaUrl,
    portalVideoUrl,
    adminReviewUrl,
  };
}

export function buildSheetVideoPayload(
  v: VideoRecord,
  appOrigin?: string,
  submissionId?: string,
): SheetVideoPayload {
  const links = buildVideoLinks({
    videoId: v.id,
    cmsUrl: v.cmsUrl,
    cmsMediaUrl: v.cmsMediaUrl,
    appOrigin,
  });

  return {
    id: v.id,
    ...(submissionId ? { submissionId } : {}),
    title: v.title,
    description: v.description,
    ownerId: v.ownerId,
    ...(v.candidateId || v.author.candidateId
      ? { candidateId: v.candidateId || v.author.candidateId }
      : {}),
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
    videoLink: links.videoLink,
    portalVideoUrl: links.portalVideoUrl,
    adminReviewUrl: links.adminReviewUrl,
    ...(v.cmsUrl ? { cmsUrl: v.cmsUrl } : {}),
    ...(v.cmsEntryId ? { cmsEntryId: v.cmsEntryId } : {}),
    ...(v.cmsMediaId ? { cmsMediaId: v.cmsMediaId } : {}),
    ...(v.cmsMediaUrl ? { cmsMediaUrl: v.cmsMediaUrl } : {}),
    ...(v.cmsSyncStatus ? { cmsSyncStatus: v.cmsSyncStatus } : {}),
    reviewStatus: v.submissionStatus || v.moderationStatus,
    ...(v.reviewerId ? { reviewerId: v.reviewerId } : {}),
    ...(v.reviewDate ? { reviewDate: v.reviewDate } : {}),
    ...(v.reviewComments ? { reviewComments: v.reviewComments } : {}),
    ...(v.rejectionReason ? { rejectionReason: v.rejectionReason } : {}),
    ...(v.resubmissionCount !== undefined ? { resubmissionCount: v.resubmissionCount } : {}),
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

export type SheetSyncResult = {
  synced: boolean;
  provider?: "webhook" | "sheets-api" | undefined;
  reason?: string | undefined;
};

export type SheetsConnectionStatus = {
  configured: boolean;
  connected: boolean;
  webhookConfigured?: boolean | undefined;
  webhookReachable?: boolean | undefined;
  spreadsheetIdMasked: string | null;
  missingTabs: SheetTabName[];
  existingTabs: string[];
  error?: string | undefined;
};

// In-memory OAuth token cache & per-tab concurrency mutexes
let cachedToken: { token: string; expiresAtMs: number } | null = null;
let schemaVerifiedForId: string | null = null;
const tabLocks = new Map<string, Promise<unknown>>();

export function generateUniqueId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
}

async function withTabLock<T>(tab: string, task: () => Promise<T>): Promise<T> {
  const previous = tabLocks.get(tab) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  tabLocks.set(
    tab,
    previous.then(() => current),
  );
  await previous;
  try {
    return await task();
  } finally {
    release();
  }
}

function getSheetsConfig(): {
  spreadsheetId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  const spreadsheetId = process.env["GOOGLE_SHEETS_SPREADSHEET_ID"]?.trim();
  const clientEmail = process.env["GOOGLE_SERVICE_ACCOUNT_EMAIL"]?.trim();
  const privateKey = process.env["GOOGLE_PRIVATE_KEY"]?.trim();
  if (!spreadsheetId || !clientEmail || !privateKey) return null;
  return { spreadsheetId, clientEmail, privateKey };
}

export function isSheetsConfigured(): boolean {
  return getSheetsConfig() !== null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

type WebhookPayload = Record<string, unknown> & {
  record?: Record<string, unknown>;
  user?: Record<string, unknown>;
  video?: Record<string, unknown>;
};

/** Saves the record in Supabase first, so a failed Google Sheets write is retried, not lost. */
async function postWebhook(payload: WebhookPayload): Promise<SheetSyncResult> {
  if (!isCentralAuthEnabled() || !process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim()) {
    return sendWebhook(payload);
  }
  const entity = String(payload["entity"]);
  const record = payload.user ?? payload.video ?? payload.record ?? {};
  const idColumn = SHEET_SCHEMA[entity as SheetTabName]?.[0];
  const recordId = record["id"] ?? (idColumn ? record[idColumn] : undefined);
  const candidateId = record["candidateId"] || record["candidate_id"];
  try {
    const outcome = await centralAuth.syncRecord(
      {
        recordType: entity,
        // Each payload is a full copy of the record, so only the latest one needs to be kept.
        recordKey: String(recordId ?? `${String(payload["action"])}:${crypto.randomUUID()}`),
        candidateId: typeof candidateId === "string" ? candidateId : null,
        payload,
      },
      sendWebhook,
    );
    return outcome.state === "synced"
      ? { synced: true, provider: "webhook" }
      : { synced: false, provider: "webhook", reason: outcome.error };
  } catch (error) {
    console.warn("[sheets] Supabase did not store the sync record; sending directly.", error);
    return sendWebhook(payload);
  }
}

/** Sends again what Google Sheets has not confirmed yet. Run by the daily cron. */
export function retryPendingSheetSyncs() {
  return centralAuth.retryPending(sendWebhook, 40);
}

async function sendWebhook(payload: Record<string, unknown>): Promise<SheetSyncResult> {
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim();
  if (!webhookUrl) return { synced: false, reason: "Webhook not configured" };
  const secret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"]?.trim();
  if (!secret) {
    return {
      synced: false,
      provider: "webhook",
      reason: "GOOGLE_SHEETS_WEBHOOK_SECRET is not configured",
    };
  }

  try {
    const res = await fetchWithTimeout(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, apiSecret: secret }),
    });
    if (!res.ok) {
      return { synced: false, provider: "webhook", reason: `Webhook returned HTTP ${res.status}` };
    }

    const result = (await res.json()) as { synced?: boolean; error?: string };
    if (result.synced !== true) {
      return {
        synced: false,
        provider: "webhook",
        reason: result.error || "Webhook rejected the sync request",
      };
    }
    return { synced: true, provider: "webhook" };
  } catch (err) {
    return {
      synced: false,
      provider: "webhook",
      reason: err instanceof Error ? err.message : "Webhook failed",
    };
  }
}

async function getGoogleAccessToken(clientEmail: string, privateKeyRaw: string): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAtMs - 60_000) {
    return cachedToken.token;
  }

  const privateKey = privateKeyRaw.replace(/\\n/g, "\n");
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    }),
  );

  const signInput = `${header}.${claim}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signInput);
  const signature = base64UrlEncode(signer.sign(privateKey));
  const assertion = `${signInput}.${signature}`;

  const tokenRes = await fetchWithTimeout("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`Google OAuth token exchange failed: HTTP ${tokenRes.status}`);
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenJson.access_token) {
    throw new Error("Google OAuth response did not include access_token");
  }

  cachedToken = {
    token: tokenJson.access_token,
    expiresAtMs: Date.now() + (tokenJson.expires_in ?? 3600) * 1000,
  };
  return cachedToken.token;
}

/**
 * Executes Google Sheets API calls with exponential backoff on 429 quota limits and 5xx errors.
 */
async function sheetsFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const cfg = getSheetsConfig();
  if (!cfg) {
    throw new Error("Google Sheets credentials are not configured in environment variables.");
  }

  const maxRetries = 3;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const accessToken = await getGoogleAccessToken(cfg.clientEmail, cfg.privateKey);
    const res = await fetchWithTimeout(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });

    if (res.ok) return res;

    if (res.status === 401) {
      cachedToken = null; // Force token refresh
    }

    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      const delayMs = Math.min(8000, 400 * Math.pow(2, attempt) + Math.random() * 250);
      await new Promise((r) => setTimeout(r, delayMs));
      continue;
    }

    const bodyText = await res.text().catch(() => "");
    lastError = new Error(
      `Google Sheets API error (HTTP ${res.status}): ${bodyText.slice(0, 300)}`,
    );
    break;
  }

  throw lastError instanceof Error ? lastError : new Error("Google Sheets API request failed");
}

type SpreadsheetMetadata = {
  sheets?: { properties?: { sheetId?: number; title?: string } }[];
};

function columnName(oneBasedIndex: number): string {
  let index = oneBasedIndex;
  let name = "";
  while (index > 0) {
    const remainder = (index - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    index = Math.floor((index - 1) / 26);
  }
  return name;
}

async function getSpreadsheetMetadata(spreadsheetId: string): Promise<Map<string, number>> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId,
  )}?fields=sheets.properties(sheetId,title)`;
  const res = await sheetsFetch(url, { method: "GET" });
  const meta = (await res.json()) as SpreadsheetMetadata;
  const map = new Map<string, number>();
  for (const s of meta.sheets ?? []) {
    if (s.properties?.title && typeof s.properties.sheetId === "number") {
      map.set(s.properties.title, s.properties.sheetId);
    }
  }
  return map;
}

/**
 * Safely creates any missing tabs from SHEET_SCHEMA and writes missing column headers.
 */
export async function ensureSpreadsheetSchema(force: boolean = false): Promise<{
  createdTabs: SheetTabName[];
  existingTabs: string[];
}> {
  const cfg = getSheetsConfig();
  if (!cfg) {
    throw new Error("Google Sheets credentials are not configured.");
  }

  if (!force && schemaVerifiedForId === cfg.spreadsheetId) {
    return { createdTabs: [], existingTabs: Object.keys(SHEET_SCHEMA) };
  }

  return withTabLock("__schema__", async () => {
    let existing = await getSpreadsheetMetadata(cfg.spreadsheetId);
    const originalTabs = Array.from(existing.keys());
    const missingTabs = (Object.keys(SHEET_SCHEMA) as SheetTabName[]).filter(
      (tab) => !existing.has(tab),
    );

    if (missingTabs.length > 0) {
      const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        cfg.spreadsheetId,
      )}:batchUpdate`;
      await sheetsFetch(batchUrl, {
        method: "POST",
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      });
      existing = await getSpreadsheetMetadata(cfg.spreadsheetId);
    }

    const userSheetId = existing.get("Users");
    if (userSheetId !== undefined) {
      const usersHeaderUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        cfg.spreadsheetId,
      )}/values/${encodeURIComponent("Users!A1:ZZ1")}`;
      const usersHeaderRes = await sheetsFetch(usersHeaderUrl, { method: "GET" });
      const usersHeaderData = (await usersHeaderRes.json()) as { values?: string[][] };
      const usersHeaders = usersHeaderData.values?.[0] ?? [];
      const passwordHashColumns = usersHeaders
        .map((header, index) => (header === "password_hash" ? index : -1))
        .filter((index) => index >= 0)
        .sort((a, b) => b - a);
      if (passwordHashColumns.length > 0) {
        const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          cfg.spreadsheetId,
        )}:batchUpdate`;
        await sheetsFetch(batchUrl, {
          method: "POST",
          body: JSON.stringify({
            requests: passwordHashColumns.map((index) => ({
              deleteDimension: {
                range: {
                  sheetId: userSheetId,
                  dimension: "COLUMNS",
                  startIndex: index,
                  endIndex: index + 1,
                },
              },
            })),
          }),
        });
      }
    }

    for (const tab of Object.keys(SHEET_SCHEMA) as SheetTabName[]) {
      const headers = SHEET_SCHEMA[tab];
      const headerRange = `${tab}!A1:ZZ1`;
      const checkRes = await sheetsFetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          cfg.spreadsheetId,
        )}/values/${encodeURIComponent(headerRange)}`,
        { method: "GET" },
      );
      const checkJson = (await checkRes.json()) as { values?: string[][] };
      const firstRow = [...(checkJson.values?.[0] ?? [])];
      while (firstRow.length > 0 && !firstRow[firstRow.length - 1]) firstRow.pop();
      if (firstRow.length === 0) {
        const writeRange = `${tab}!A1:${columnName(headers.length)}1`;
        await sheetsFetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            cfg.spreadsheetId,
          )}/values/${encodeURIComponent(writeRange)}?valueInputOption=RAW`,
          {
            method: "PUT",
            body: JSON.stringify({ values: [[...headers]] }),
          },
        );
        continue;
      }

      const prefixMatches = firstRow.every((header, index) => headers[index] === header);
      if (!prefixMatches || firstRow.length > headers.length) {
        throw new Error(
          `Google Sheets schema mismatch in "${tab}". Update or migrate its header row before syncing.`,
        );
      }

      if (firstRow.length < headers.length) {
        const startColumn = columnName(firstRow.length + 1);
        const endColumn = columnName(headers.length);
        const missingHeaders = headers.slice(firstRow.length);
        const appendRange = `${tab}!${startColumn}1:${endColumn}1`;
        await sheetsFetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            cfg.spreadsheetId,
          )}/values/${encodeURIComponent(appendRange)}?valueInputOption=RAW`,
          {
            method: "PUT",
            body: JSON.stringify({ values: [missingHeaders] }),
          },
        );
      }
    }

    schemaVerifiedForId = cfg.spreadsheetId;
    return {
      createdTabs: missingTabs,
      existingTabs: originalTabs,
    };
  });
}

function rowToRecord<T extends Record<string, string>>(
  headers: readonly string[],
  row: string[],
): T {
  const obj: Record<string, string> = {};
  headers.forEach((col, i) => {
    obj[col] = row[i] ?? "";
  });
  return obj as T;
}

function recordToRow(headers: readonly string[], record: Record<string, unknown>): string[] {
  return headers.map((col) => {
    const val = record[col];
    return val === undefined || val === null ? "" : String(val);
  });
}

/** Read all records from a spreadsheet tab */
export async function readRecords<T extends Record<string, string>>(
  tab: SheetTabName,
): Promise<T[]> {
  const cfg = getSheetsConfig();
  if (!cfg) return [];
  await ensureSpreadsheetSchema();

  const headers = SHEET_SCHEMA[tab];
  const range = `${tab}!A2:${columnName(headers.length)}`;
  const res = await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      cfg.spreadsheetId,
    )}/values/${encodeURIComponent(range)}`,
    { method: "GET" },
  );
  const data = (await res.json()) as { values?: string[][] };
  return (data.values ?? []).map((row) => rowToRecord<T>(headers, row));
}

/** Search records in a spreadsheet tab across all or specified columns */
export async function searchRecords<T extends Record<string, string>>(
  tab: SheetTabName,
  query: string,
  fields?: (keyof T)[],
): Promise<T[]> {
  const rows = await readRecords<T>(tab);
  const q = query.trim().toLowerCase();
  if (!q) return rows;

  return rows.filter((row) => {
    const keys = fields ?? (Object.keys(row) as (keyof T)[]);
    return keys.some((k) =>
      String(row[k] ?? "")
        .toLowerCase()
        .includes(q),
    );
  });
}

/**
 * Insert a record into a spreadsheet tab with duplicate prevention and tab locking.
 */
export async function insertRecord<T extends Record<string, unknown>>(
  tab: SheetTabName,
  record: T,
  uniqueKeys?: (keyof T)[],
): Promise<{ inserted: boolean; record: Record<string, string> }> {
  const cfg = getSheetsConfig();
  if (!cfg) {
    throw new Error("Google Sheets credentials are not configured.");
  }
  await ensureSpreadsheetSchema();

  return withTabLock(tab, async () => {
    const headers = SHEET_SCHEMA[tab];
    const existing = await readRecords<Record<string, string>>(tab);

    if (uniqueKeys && uniqueKeys.length > 0) {
      const duplicate = existing.find((row) =>
        uniqueKeys.every(
          (k) =>
            String(row[String(k)] ?? "")
              .trim()
              .toLowerCase() ===
            String(record[k] ?? "")
              .trim()
              .toLowerCase(),
        ),
      );
      if (duplicate) {
        return { inserted: false, record: duplicate };
      }
    }

    const rowValues = recordToRow(headers, record);
    const range = `${tab}!A:${columnName(headers.length)}`;
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        cfg.spreadsheetId,
      )}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW`,
      {
        method: "POST",
        body: JSON.stringify({ values: [rowValues] }),
      },
    );

    return { inserted: true, record: rowToRecord(headers, rowValues) };
  });
}

/** Update a record in place matching idColumn === idValue */
export async function updateRecord(
  tab: SheetTabName,
  idColumn: string,
  idValue: string,
  updates: Record<string, unknown>,
): Promise<Record<string, string> | null> {
  const cfg = getSheetsConfig();
  if (!cfg) return null;
  await ensureSpreadsheetSchema();

  return withTabLock(tab, async () => {
    const headers = SHEET_SCHEMA[tab];
    const rows = await readRecords<Record<string, string>>(tab);
    const idx = rows.findIndex((r) => r[idColumn] === idValue);
    if (idx === -1) return null;

    const current = rows[idx];
    if (!current) return null;

    const merged: Record<string, unknown> = { ...current, ...updates };
    const rowValues = recordToRow(headers, merged);
    const sheetRowNum = idx + 2; // 1-indexed, skipping header row 1
    const range = `${tab}!A${sheetRowNum}:${columnName(headers.length)}${sheetRowNum}`;

    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        cfg.spreadsheetId,
      )}/values/${encodeURIComponent(range)}?valueInputOption=RAW`,
      {
        method: "PUT",
        body: JSON.stringify({ values: [rowValues] }),
      },
    );

    return rowToRecord(headers, rowValues);
  });
}

/** Delete a record row cleanly via batchUpdate deleteDimension */
export async function deleteRecord(
  tab: SheetTabName,
  idColumn: string,
  idValue: string,
): Promise<boolean> {
  const cfg = getSheetsConfig();
  if (!cfg) return false;
  await ensureSpreadsheetSchema();

  return withTabLock(tab, async () => {
    const rows = await readRecords<Record<string, string>>(tab);
    const idx = rows.findIndex((r) => r[idColumn] === idValue);
    if (idx === -1) return false;

    const sheetMap = await getSpreadsheetMetadata(cfg.spreadsheetId);
    const sheetId = sheetMap.get(tab);
    if (sheetId === undefined) return false;

    const startIndex = idx + 1; // 0-based index (row 1 is header = 0)
    const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      cfg.spreadsheetId,
    )}:batchUpdate`;

    await sheetsFetch(batchUrl, {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: "ROWS",
                startIndex,
                endIndex: startIndex + 1,
              },
            },
          },
        ],
      }),
    });

    return true;
  });
}

/** Performs a real read check against the configured Google Sheet (never fakes success) */
export async function testSheetsConnection(): Promise<SheetsConnectionStatus> {
  const cfg = getSheetsConfig();
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim();
  const webhookSecret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"]?.trim();
  const webhookConfigured = Boolean(webhookUrl && webhookSecret);
  let webhookReachable = false;

  if (webhookUrl) {
    try {
      const res = await fetchWithTimeout(webhookUrl, { method: "GET" }, 8_000);
      webhookReachable = res.ok;
    } catch {
      webhookReachable = false;
    }
  }

  if (!cfg) {
    return {
      configured: false,
      connected: false,
      webhookConfigured,
      webhookReachable,
      spreadsheetIdMasked: process.env["GOOGLE_SHEETS_SPREADSHEET_ID"]?.trim()
        ? `${process.env["GOOGLE_SHEETS_SPREADSHEET_ID"]!.slice(0, 6)}…`
        : null,
      missingTabs: Object.keys(SHEET_SCHEMA) as SheetTabName[],
      existingTabs: [],
      error: webhookConfigured
        ? "Service account credentials omitted; using Apps Script Web App webhook mode."
        : "Missing GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, or GOOGLE_PRIVATE_KEY.",
    };
  }

  const masked =
    cfg.spreadsheetId.length > 10
      ? `${cfg.spreadsheetId.slice(0, 6)}…${cfg.spreadsheetId.slice(-4)}`
      : "***";

  try {
    const existing = await getSpreadsheetMetadata(cfg.spreadsheetId);
    const existingTabs = Array.from(existing.keys());
    const missingTabs = (Object.keys(SHEET_SCHEMA) as SheetTabName[]).filter(
      (t) => !existing.has(t),
    );
    return {
      configured: true,
      connected: true,
      webhookConfigured,
      webhookReachable,
      spreadsheetIdMasked: masked,
      missingTabs,
      existingTabs,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      webhookConfigured,
      webhookReachable,
      spreadsheetIdMasked: masked,
      missingTabs: Object.keys(SHEET_SCHEMA) as SheetTabName[],
      existingTabs: [],
      error: err instanceof Error ? err.message : "Failed to connect to Google Sheets API.",
    };
  }
}

/** Syncs user registration/profile updates or deletion to Google Sheets (Users + ActivityLogs tabs) */
export async function syncUserToGoogleSheets(
  action: "register" | "update_profile" | "delete",
  user: SheetUserPayload,
): Promise<SheetSyncResult> {
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
  const nowIso = new Date().toISOString();
  const webhookUser = {
    id: user.id,
    candidateId: user.candidateId || "",
    name: user.name,
    email: user.email,
    phone: user.phone,
    dateOfBirth: user.dateOfBirth || "",
    registrationDate: user.registrationDate || user.createdAt || nowIso,
    year: user.year,
    semester: user.semester,
    applicationNumber: user.applicationNumber,
    organization: user.organization,
    designation: user.designation,
    role: user.role,
    accountStatus: user.accountStatus || "active",
    applicationStatus: user.applicationStatus || "Registered",
    wordpressPageId: user.wordpressPageId || "",
    wordpressPageUrl: user.wordpressPageUrl || "",
    ...(user.portalStudentPageUrl !== undefined
      ? { portalStudentPageUrl: user.portalStudentPageUrl }
      : {}),
    ...(user.completedVideos !== undefined ? { completedVideos: user.completedVideos } : {}),
    ...(user.video1Link !== undefined ? { video1Link: user.video1Link } : {}),
    ...(user.video2Link !== undefined ? { video2Link: user.video2Link } : {}),
    ...(user.video3Link !== undefined ? { video3Link: user.video3Link } : {}),
    ...(user.video4Link !== undefined ? { video4Link: user.video4Link } : {}),
    ...(user.video5Link !== undefined ? { video5Link: user.video5Link } : {}),
    ...(user.allVideoLinks !== undefined ? { allVideoLinks: user.allVideoLinks } : {}),
    ...(user.video1Status !== undefined ? { video1Status: user.video1Status } : {}),
    ...(user.video2Status !== undefined ? { video2Status: user.video2Status } : {}),
    ...(user.video3Status !== undefined ? { video3Status: user.video3Status } : {}),
    ...(user.video4Status !== undefined ? { video4Status: user.video4Status } : {}),
    ...(user.video5Status !== undefined ? { video5Status: user.video5Status } : {}),
    ...(user.assessmentTaken !== undefined ? { assessmentTaken: user.assessmentTaken } : {}),
    ...(user.approvedVideos !== undefined ? { approvedVideos: user.approvedVideos } : {}),
    ...(user.pendingVideos !== undefined ? { pendingVideos: user.pendingVideos } : {}),
    ...(user.rejectedVideos !== undefined ? { rejectedVideos: user.rejectedVideos } : {}),
    ...(user.resubmissionVideos !== undefined
      ? { resubmissionVideos: user.resubmissionVideos }
      : {}),
    ...(user.completionStatus !== undefined ? { completionStatus: user.completionStatus } : {}),
    ...(user.completedTopics !== undefined ? { completedTopics: user.completedTopics } : {}),
    createdAt: user.createdAt || nowIso,
    lastUpdated: user.lastUpdated || user.updatedAt || nowIso,
  };
  if (webhookUrl && !isSheetsConfigured()) {
    return postWebhook({ entity: "user", action, user: webhookUser });
  }

  if (!isSheetsConfigured()) {
    return { synced: false, reason: "Google Sheets environment variables not configured" };
  }

  try {
    const fullRow: Record<string, unknown> = {
      user_id: user.id,
      candidate_id: user.candidateId || "",
      full_name: user.name,
      email: user.email,
      phone: user.phone || "",
      date_of_birth: user.dateOfBirth || "",
      registration_date: user.registrationDate || user.createdAt || nowIso,
      year: user.year || "",
      semester: user.semester || "",
      application_number: user.applicationNumber || "",
      organization: user.organization || "",
      designation: user.designation || "",
      role: user.role,
      account_status: user.accountStatus || "active",
      application_status: user.applicationStatus || "Registered",
      created_at: user.createdAt || nowIso,
      updated_at: user.updatedAt || nowIso,
      last_updated: user.lastUpdated || user.updatedAt || nowIso,
      wordpress_page_id: user.wordpressPageId || "",
      wordpress_page_url: user.wordpressPageUrl || "",
      portal_student_page_url: user.portalStudentPageUrl || "",
      completed_videos: user.completedVideos ?? 0,
      video_1_link: user.video1Link || "",
      video_2_link: user.video2Link || "",
      video_3_link: user.video3Link || "",
      video_4_link: user.video4Link || "",
      video_5_link: user.video5Link || "",
      all_video_links: user.allVideoLinks || "",
      video_1_status: user.video1Status || "",
      video_2_status: user.video2Status || "",
      video_3_status: user.video3Status || "",
      video_4_status: user.video4Status || "",
      video_5_status: user.video5Status || "",
      assessment_taken: user.assessmentTaken || "",
      approved_videos: user.approvedVideos ?? 0,
      pending_videos: user.pendingVideos ?? 0,
      rejected_videos: user.rejectedVideos ?? 0,
      resubmission_videos: user.resubmissionVideos ?? 0,
      completion_status: user.completionStatus || "",
      completed_topics: user.completedTopics || "",
    };

    if (action === "delete") {
      await deleteRecord("Users", "user_id", user.id);
    } else if (action === "register") {
      await insertRecord("Users", fullRow, ["email"]);
    } else {
      const updates: Record<string, unknown> = {
        ...(user.candidateId ? { candidate_id: user.candidateId } : {}),
        full_name: user.name,
        phone: user.phone || "",
        ...(user.dateOfBirth ? { date_of_birth: user.dateOfBirth } : {}),
        year: user.year || "",
        semester: user.semester || "",
        application_number: user.applicationNumber || "",
        organization: user.organization || "",
        designation: user.designation || "",
        role: user.role,
        account_status: user.accountStatus || "active",
        ...(user.applicationStatus ? { application_status: user.applicationStatus } : {}),
        updated_at: user.updatedAt || nowIso,
        last_updated: user.lastUpdated || user.updatedAt || nowIso,
        ...(user.wordpressPageId !== undefined ? { wordpress_page_id: user.wordpressPageId } : {}),
        ...(user.wordpressPageUrl !== undefined
          ? { wordpress_page_url: user.wordpressPageUrl }
          : {}),
        ...(user.portalStudentPageUrl !== undefined
          ? { portal_student_page_url: user.portalStudentPageUrl }
          : {}),
        ...(user.completedVideos !== undefined ? { completed_videos: user.completedVideos } : {}),
        ...(user.video1Link !== undefined ? { video_1_link: user.video1Link } : {}),
        ...(user.video2Link !== undefined ? { video_2_link: user.video2Link } : {}),
        ...(user.video3Link !== undefined ? { video_3_link: user.video3Link } : {}),
        ...(user.video4Link !== undefined ? { video_4_link: user.video4Link } : {}),
        ...(user.video5Link !== undefined ? { video_5_link: user.video5Link } : {}),
        ...(user.allVideoLinks !== undefined ? { all_video_links: user.allVideoLinks } : {}),
        ...(user.video1Status !== undefined ? { video_1_status: user.video1Status } : {}),
        ...(user.video2Status !== undefined ? { video_2_status: user.video2Status } : {}),
        ...(user.video3Status !== undefined ? { video_3_status: user.video3Status } : {}),
        ...(user.video4Status !== undefined ? { video_4_status: user.video4Status } : {}),
        ...(user.video5Status !== undefined ? { video_5_status: user.video5Status } : {}),
        ...(user.assessmentTaken !== undefined ? { assessment_taken: user.assessmentTaken } : {}),
        ...(user.approvedVideos !== undefined ? { approved_videos: user.approvedVideos } : {}),
        ...(user.pendingVideos !== undefined ? { pending_videos: user.pendingVideos } : {}),
        ...(user.rejectedVideos !== undefined ? { rejected_videos: user.rejectedVideos } : {}),
        ...(user.resubmissionVideos !== undefined
          ? { resubmission_videos: user.resubmissionVideos }
          : {}),
        ...(user.completionStatus !== undefined ? { completion_status: user.completionStatus } : {}),
        ...(user.completedTopics !== undefined ? { completed_topics: user.completedTopics } : {}),
      };
      const updated = await updateRecord("Users", "user_id", user.id, updates);
      if (!updated) {
        await insertRecord("Users", fullRow, ["email"]);
      }
    }

    await insertRecord("ActivityLogs", {
      log_id: generateUniqueId("log"),
      user_id: user.id,
      action: `user.${action}`,
      entity_type: "Users",
      entity_id: user.id,
      timestamp: new Date().toISOString(),
    });

    if (webhookUrl) {
      const webhookResult = await postWebhook({ entity: "user", action, user: webhookUser });
      if (!webhookResult.synced) return webhookResult;
    }
    return { synced: true, provider: "sheets-api" };
  } catch (err) {
    return {
      synced: false,
      provider: "sheets-api",
      reason: err instanceof Error ? err.message : "Google Sheets API sync failed",
    };
  }
}

/** Clears non-super-admin (or all) user rows in Google Sheets via Apps Script webhook or Sheets API */
export async function clearUsersInGoogleSheets(options?: {
  preserveSuperAdmins?: boolean | undefined;
  actorEmail?: string | undefined;
}): Promise<SheetSyncResult> {
  const preserveSuperAdmins = options?.preserveSuperAdmins !== false;
  const action = preserveSuperAdmins ? "clear_non_admin_users" : "clear_all_users";
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];

  if (isSheetsConfigured()) {
    try {
      const rows = await readRecords<Record<string, string>>("Users");
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (!row) continue;
        const role = (row["role"] || "").toLowerCase();
        if (preserveSuperAdmins && role === "super_admin") continue;
        if (row["user_id"]) {
          await deleteRecord("Users", "user_id", row["user_id"]);
        }
      }
    } catch {
      // Fallback to webhook below if direct Sheets API cleanup fails
    }
  }

  if (webhookUrl) {
    return postWebhook({
      entity: "Users",
      action,
      actorEmail: options?.actorEmail || "",
      preserveSuperAdmins,
    });
  }

  if (!isSheetsConfigured()) {
    return { synced: false, reason: "Google Sheets environment variables not configured" };
  }
  return { synced: true, provider: "sheets-api" };
}

/** Syncs ONLY video metadata & storage_key reference to Google Sheets (never video binaries) */
export async function syncVideoToGoogleSheets(
  action: "create" | "upload" | "update" | "delete",
  video: SheetVideoPayload,
): Promise<SheetSyncResult> {
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
  const links = buildVideoLinks({
    videoId: video.id,
    cmsUrl: video.cmsUrl,
    cmsMediaUrl: video.cmsMediaUrl,
    portalVideoUrl: video.portalVideoUrl,
    adminReviewUrl: video.adminReviewUrl,
  });
  const videoLink = video.videoLink || links.videoLink;
  const webhookVideo = {
    id: video.id,
    submissionId: video.submissionId,
    // The app emails reviewers itself; without this the script would send a second message.
    suppressEmails: true,
    title: video.title,
    description: video.description,
    ownerId: video.ownerId,
    candidateId: video.candidateId,
    authorName: video.authorName,
    authorEmail: video.authorEmail,
    authorPhone: video.authorPhone,
    year: video.year,
    semester: video.semester,
    applicationNumber: video.applicationNumber,
    originalFilename: video.originalFilename,
    storageKey: video.storageKey,
    mimeType: video.mimeType,
    fileSize: video.fileSize,
    durationSec: video.durationSec,
    status: video.status,
    visibility: video.visibility,
    category: video.category,
    assignmentId: video.assignmentId,
    assignmentTitle: video.assignmentTitle,
    submissionMethod: video.submissionMethod,
    videoLink,
    portalVideoUrl: links.portalVideoUrl,
    adminReviewUrl: links.adminReviewUrl,
    cmsUrl: video.cmsUrl,
    cmsEntryId: video.cmsEntryId,
    cmsMediaId: video.cmsMediaId,
    cmsMediaUrl: video.cmsMediaUrl,
    cmsSyncStatus: video.cmsSyncStatus,
    reviewStatus: video.reviewStatus,
    reviewerId: video.reviewerId,
    reviewDate: video.reviewDate,
    reviewComments: video.reviewComments,
    rejectionReason: video.rejectionReason,
    resubmissionCount: video.resubmissionCount,
    createdAt: video.createdAt,
    updatedAt: video.updatedAt,
  };
  if (webhookUrl && !isSheetsConfigured()) {
    return postWebhook({ entity: "video", action, video: webhookVideo });
  }

  if (!isSheetsConfigured()) {
    return { synced: false, reason: "Google Sheets environment variables not configured" };
  }

  try {
    const submissionId = video.submissionId || video.id;
    const videoLinksRow = {
      video_id: video.id,
      candidate_id: video.candidateId || "",
      submission_id: submissionId,
      student_id: video.ownerId,
      student_name: video.authorName,
      student_email: video.authorEmail,
      student_phone: video.authorPhone || "",
      topic_id: video.assignmentId || "",
      video_number: extractTopicNumber(video.assignmentId, video.assignmentTitle || video.title),
      topic_title: video.assignmentTitle || video.title,
      video_link: videoLink,
      cms_media_url: links.cmsMediaUrl,
      cms_post_url: links.cmsPostUrl,
      portal_video_url: links.portalVideoUrl,
      admin_review_url: links.adminReviewUrl,
      cms_media_id: video.cmsMediaId || "",
      cms_entry_id: video.cmsEntryId || "",
      cms_sync_status: video.cmsSyncStatus || "pending",
      submission_method: video.submissionMethod || "recorded",
      duration_seconds: video.durationSec,
      review_status: video.reviewStatus || "Pending Review",
      submitted_at: video.createdAt,
      updated_at: video.updatedAt,
    };

    if (action === "create" || action === "upload") {
      await insertRecord(
        "Videos",
        {
          video_id: video.id,
          candidate_id: video.candidateId || "",
          title: video.title,
          description: video.description || "",
          owner_id: video.ownerId,
          author_name: video.authorName,
          author_email: video.authorEmail,
          author_phone: video.authorPhone || "",
          application_number: video.applicationNumber || "",
          original_filename: video.originalFilename || `${video.id}.webm`,
          storage_key: video.storageKey,
          file_size: video.fileSize,
          mime_type: video.mimeType,
          duration: video.durationSec,
          category_id: video.category,
          visibility: video.visibility,
          status: video.status,
          assignment_id: video.assignmentId || "",
          assignment_title: video.assignmentTitle || "",
          submission_method: video.submissionMethod || "recorded",
          video_link: videoLink,
          portal_video_url: links.portalVideoUrl,
          cms_url: video.cmsUrl || "",
          cms_entry_id: video.cmsEntryId || "",
          cms_media_id: video.cmsMediaId || "",
          cms_media_url: video.cmsMediaUrl || "",
          cms_sync_status: video.cmsSyncStatus || "pending",
          review_status: video.reviewStatus || "Pending",
          reviewer_id: video.reviewerId || "",
          review_date: video.reviewDate || "",
          review_comments: video.reviewComments || "",
          rejection_reason: video.rejectionReason || "",
          resubmission_count: video.resubmissionCount || 0,
          created_at: video.createdAt,
          updated_at: video.updatedAt,
        },
        ["video_id"],
      );
      await insertRecord(
        "Submissions",
        {
          submission_id: submissionId,
          candidate_id: video.candidateId || "",
          student_id: video.ownerId,
          student_name: video.authorName,
          student_email: video.authorEmail,
          student_phone: video.authorPhone || "",
          year: video.year || "",
          semester: video.semester || "",
          application_number: video.applicationNumber || "",
          video_id: video.id,
          topic_id: video.assignmentId || "",
          title: video.title,
          submission_method: video.submissionMethod || "recorded",
          file_name: video.originalFilename || `${video.id}.webm`,
          upload_timestamp: video.createdAt,
          duration_seconds: video.durationSec,
          file_size_bytes: video.fileSize,
          storage_path: video.storageKey,
          video_link: videoLink,
          portal_video_url: links.portalVideoUrl,
          cms_url: video.cmsUrl || "",
          cms_entry_id: video.cmsEntryId || "",
          cms_media_id: video.cmsMediaId || "",
          cms_media_url: video.cmsMediaUrl || "",
          cms_sync_status: video.cmsSyncStatus || "pending",
          review_status: video.reviewStatus || "Pending",
          reviewer_id: video.reviewerId || "",
          review_date: video.reviewDate || "",
          comments: video.reviewComments || "",
          rejection_reason: video.rejectionReason || "",
          resubmission_count: video.resubmissionCount || 0,
        },
        ["submission_id"],
      );
      await insertRecord("VideoLinks", videoLinksRow, ["video_id"]);
    } else if (action === "update") {
      await updateRecord("Videos", "video_id", video.id, {
        candidate_id: video.candidateId || "",
        title: video.title,
        description: video.description || "",
        category_id: video.category,
        visibility: video.visibility,
        status: video.status,
        duration: video.durationSec,
        assignment_id: video.assignmentId || "",
        assignment_title: video.assignmentTitle || "",
        submission_method: video.submissionMethod || "",
        video_link: videoLink,
        portal_video_url: links.portalVideoUrl,
        cms_url: video.cmsUrl || "",
        cms_entry_id: video.cmsEntryId || "",
        cms_media_id: video.cmsMediaId || "",
        cms_media_url: video.cmsMediaUrl || "",
        cms_sync_status: video.cmsSyncStatus || "",
        review_status: video.reviewStatus || "",
        reviewer_id: video.reviewerId || "",
        review_date: video.reviewDate || "",
        review_comments: video.reviewComments || "",
        rejection_reason: video.rejectionReason || "",
        resubmission_count: video.resubmissionCount || 0,
        updated_at: video.updatedAt,
      });
      await updateRecord("Submissions", "submission_id", submissionId, {
        topic_id: video.assignmentId || "",
        title: video.title,
        submission_method: video.submissionMethod || "",
        video_link: videoLink,
        portal_video_url: links.portalVideoUrl,
        cms_url: video.cmsUrl || "",
        cms_entry_id: video.cmsEntryId || "",
        cms_media_id: video.cmsMediaId || "",
        cms_media_url: video.cmsMediaUrl || "",
        cms_sync_status: video.cmsSyncStatus || "",
        review_status: video.reviewStatus || "",
        reviewer_id: video.reviewerId || "",
        review_date: video.reviewDate || "",
        comments: video.reviewComments || "",
        rejection_reason: video.rejectionReason || "",
        resubmission_count: video.resubmissionCount || 0,
      });
      const updatedLink = await updateRecord("VideoLinks", "video_id", video.id, videoLinksRow);
      if (!updatedLink) {
        await insertRecord("VideoLinks", videoLinksRow, ["video_id"]);
      }
    } else if (action === "delete") {
      await deleteRecord("Videos", "video_id", video.id);
      await deleteRecord("Submissions", "submission_id", submissionId);
      await deleteRecord("VideoLinks", "video_id", video.id);
    }

    await insertRecord("ActivityLogs", {
      log_id: generateUniqueId("log"),
      user_id: video.ownerId,
      action: `video.${action}`,
      entity_type: "Videos",
      entity_id: video.id,
      timestamp: new Date().toISOString(),
    });

    if (webhookUrl) {
      const webhookResult = await postWebhook({
        entity: "video",
        action,
        video: webhookVideo,
      });
      if (!webhookResult.synced) return webhookResult;
    }
    return { synced: true, provider: "sheets-api" };
  } catch (err) {
    return {
      synced: false,
      provider: "sheets-api",
      reason: err instanceof Error ? err.message : "Google Sheets API sync failed",
    };
  }
}

/** Syncs generic CMS entity (Categories, Tags, Channels, Groups, Folders, etc.) to Webhook when configured */
export async function syncEntityToWebhook(
  tab: SheetTabName,
  action: "insert" | "update" | "delete",
  record: Record<string, unknown>,
): Promise<SheetSyncResult> {
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
  if (!webhookUrl) {
    return { synced: false, reason: "Webhook not configured" };
  }
  return postWebhook({ entity: tab, action, record });
}

export type SheetTranscriptPayload = {
  transcriptId: string;
  videoId: string;
  userId: string;
  transcriptText: string;
  language: string;
  transcriptionStatus: string;
  createdAt?: string | undefined;
};

/** Syncs video transcription status and transcript text to Google Sheets (VideoTranscripts + ActivityLogs) */
export async function syncTranscriptToGoogleSheets(
  action: "queued" | "processing" | "completed" | "failed",
  payload: SheetTranscriptPayload,
): Promise<SheetSyncResult> {
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
  const webhookPayload = {
    entity: "VideoTranscripts",
    action: action === "queued" ? "insert" : "update",
    record: {
      transcript_id: payload.transcriptId,
      video_id: payload.videoId,
      transcript_text: payload.transcriptText,
      language: payload.language,
      transcription_status: payload.transcriptionStatus,
      created_at: payload.createdAt || new Date().toISOString(),
    },
  };
  if (webhookUrl && !isSheetsConfigured()) {
    return postWebhook(webhookPayload);
  }

  if (!isSheetsConfigured()) {
    return { synced: false, reason: "Google Sheets environment variables not configured" };
  }

  try {
    const existing = await updateRecord("VideoTranscripts", "video_id", payload.videoId, {
      transcript_text: payload.transcriptText,
      language: payload.language,
      transcription_status: payload.transcriptionStatus,
    });

    if (!existing) {
      await insertRecord(
        "VideoTranscripts",
        {
          transcript_id: payload.transcriptId,
          video_id: payload.videoId,
          transcript_text: payload.transcriptText,
          language: payload.language,
          transcription_status: payload.transcriptionStatus,
          created_at: payload.createdAt || new Date().toISOString(),
        },
        ["video_id"],
      );
    }

    await insertRecord("ActivityLogs", {
      log_id: generateUniqueId("log"),
      user_id: payload.userId,
      action: `transcription.${action}`,
      entity_type: "VideoTranscripts",
      entity_id: payload.videoId,
      timestamp: new Date().toISOString(),
    });

    if (webhookUrl) {
      const webhookResult = await postWebhook(webhookPayload);
      if (!webhookResult.synced) return webhookResult;
    }
    return { synced: true, provider: "sheets-api" };
  } catch (err) {
    return {
      synced: false,
      provider: "sheets-api",
      reason: err instanceof Error ? err.message : "Google Sheets API sync failed",
    };
  }
}

export async function syncSubmissionToGoogleSheets(
  action: "insert" | "update",
  sub: {
    submissionId: string;
    studentId: string;
    candidateId?: string | undefined;
    studentName: string;
    studentEmail: string;
    studentPhone: string;
    year?: string | undefined;
    semester?: string | undefined;
    applicationNumber: string;
    videoId: string;
    assignmentId?: string | undefined;
    assignmentTitle?: string | undefined;
    title?: string | undefined;
    submissionMethod?: "recorded" | "uploaded" | undefined;
    fileName: string;
    uploadTimestamp: string;
    durationSec: number;
    fileSizeBytes: number;
    storagePath: string;
    videoLink?: string | undefined;
    portalVideoUrl?: string | undefined;
    cmsUrl: string;
    cmsEntryId?: string | undefined;
    cmsMediaId?: string | undefined;
    cmsMediaUrl?: string | undefined;
    cmsSyncStatus?: string | undefined;
    reviewStatus: string;
    reviewerId?: string | undefined;
    reviewDate?: string | undefined;
    comments?: string | undefined;
    rejectionReason?: string | undefined;
    resubmissionCount: number;
  },
): Promise<SheetSyncResult> {
  const links = buildVideoLinks({
    videoId: sub.videoId,
    cmsUrl: sub.cmsUrl,
    cmsMediaUrl: sub.cmsMediaUrl,
    portalVideoUrl: sub.portalVideoUrl,
  });
  const videoLink = sub.videoLink || links.videoLink;
  const row = {
    submission_id: sub.submissionId,
    candidate_id: sub.candidateId || "",
    student_id: sub.studentId,
    student_name: sub.studentName,
    student_email: sub.studentEmail,
    student_phone: sub.studentPhone,
    year: sub.year || "",
    semester: sub.semester || "",
    application_number: sub.applicationNumber,
    video_id: sub.videoId,
    topic_id: sub.assignmentId || "",
    title: sub.title || "",
    submission_method: sub.submissionMethod || "",
    file_name: sub.fileName,
    upload_timestamp: sub.uploadTimestamp,
    duration_seconds: sub.durationSec,
    file_size_bytes: sub.fileSizeBytes,
    storage_path: sub.storagePath,
    video_link: videoLink,
    portal_video_url: links.portalVideoUrl,
    admin_review_url: links.adminReviewUrl,
    topic_title: sub.assignmentTitle || sub.title || "",
    cms_url: sub.cmsUrl,
    cms_entry_id: sub.cmsEntryId || "",
    cms_media_id: sub.cmsMediaId || "",
    cms_media_url: sub.cmsMediaUrl || "",
    cms_sync_status: sub.cmsSyncStatus || "",
    review_status: sub.reviewStatus,
    reviewer_id: sub.reviewerId || "",
    review_date: sub.reviewDate || "",
    comments: sub.comments || "",
    rejection_reason: sub.rejectionReason || "",
    resubmission_count: sub.resubmissionCount,
  };

  if (isSheetsConfigured()) {
    try {
      const videoLinksRow = {
        video_id: sub.videoId,
        candidate_id: sub.candidateId || "",
        submission_id: sub.submissionId,
        student_id: sub.studentId,
        student_name: sub.studentName,
        student_email: sub.studentEmail,
        student_phone: sub.studentPhone,
        topic_id: sub.assignmentId || "",
        video_number: extractTopicNumber(sub.assignmentId, sub.assignmentTitle || sub.title),
        topic_title: sub.assignmentTitle || sub.title || "",
        video_link: videoLink,
        cms_media_url: links.cmsMediaUrl,
        cms_post_url: links.cmsPostUrl,
        portal_video_url: links.portalVideoUrl,
        admin_review_url: links.adminReviewUrl,
        cms_media_id: sub.cmsMediaId || "",
        cms_entry_id: sub.cmsEntryId || "",
        cms_sync_status: sub.cmsSyncStatus || "",
        submission_method: sub.submissionMethod || "",
        duration_seconds: sub.durationSec,
        review_status: sub.reviewStatus,
        submitted_at: sub.uploadTimestamp,
        updated_at: new Date().toISOString(),
      };
      if (action === "insert") {
        await insertRecord("Submissions", row, ["submission_id"]);
        await insertRecord("VideoLinks", videoLinksRow, ["video_id"]);
      } else {
        const updated = await updateRecord("Submissions", "submission_id", sub.submissionId, row);
        if (!updated) await insertRecord("Submissions", row, ["submission_id"]);
        const updatedLink = await updateRecord(
          "VideoLinks",
          "video_id",
          sub.videoId,
          videoLinksRow,
        );
        if (!updatedLink) await insertRecord("VideoLinks", videoLinksRow, ["video_id"]);
      }
    } catch {
      // Fallback to webhook below if configured
    }
  }
  return syncEntityToWebhook("Submissions", action, row);
}

export async function syncReviewToGoogleSheets(review: {
  reviewId: string;
  submissionId: string;
  videoId: string;
  reviewerId: string;
  reviewerName: string;
  status: string;
  comments: string;
  rejectionReason: string;
  createdAt: string;
  updatedAt: string;
}): Promise<SheetSyncResult> {
  const row = {
    review_id: review.reviewId,
    submission_id: review.submissionId,
    video_id: review.videoId,
    reviewer_id: review.reviewerId,
    reviewer_name: review.reviewerName,
    status: review.status,
    comments: review.comments,
    rejection_reason: review.rejectionReason,
    created_at: review.createdAt,
    updated_at: review.updatedAt,
  };
  if (isSheetsConfigured()) {
    try {
      await insertRecord("Reviews", row, ["review_id"]);
    } catch {
      // ignore
    }
  }
  return syncEntityToWebhook("Reviews", "insert", row);
}

export async function syncNotificationToGoogleSheets(notif: {
  id: string;
  recipientUserId?: string | undefined;
  recipientEmail?: string | undefined;
  eventType: string;
  title: string;
  message: string;
  submissionId?: string | undefined;
  cmsUrl?: string | undefined;
  emailStatus?: string | undefined;
  createdAt: string;
}): Promise<SheetSyncResult> {
  const row = {
    notification_id: notif.id,
    user_id: notif.recipientUserId || "",
    email: notif.recipientEmail || "",
    event_type: notif.eventType,
    subject: notif.title,
    message: notif.message,
    submission_id: notif.submissionId || "",
    cms_url: notif.cmsUrl || "",
    status: notif.emailStatus || "logged",
    created_at: notif.createdAt,
  };
  if (isSheetsConfigured()) {
    try {
      await insertRecord("Notifications", row, ["notification_id"]);
    } catch {
      // ignore
    }
  }
  return syncEntityToWebhook("Notifications", "insert", row);
}

export async function syncAuditLogToGoogleSheets(log: {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  timestamp: string;
  userName: string;
  userEmail: string;
  result: string;
  ipAddress: string;
  details: string;
}): Promise<SheetSyncResult> {
  const row = {
    log_id: log.id,
    user_id: log.userId,
    action: log.action,
    entity_type: log.entityType,
    entity_id: log.entityId,
    timestamp: log.timestamp,
    actor_name: log.userName,
    actor_email: log.userEmail,
    result: log.result,
    ip_address: log.ipAddress,
    details: log.details,
  };
  if (isSheetsConfigured()) {
    try {
      await insertRecord("ActivityLogs", row, ["log_id"]);
    } catch {
      // ignore
    }
  }
  return syncEntityToWebhook("ActivityLogs", "insert", row);
}

export async function syncDailyReportToGoogleSheets(report: {
  id: string;
  reportDate: string;
  generatedAt: string;
  triggeredBy: string;
  emailDeliveryStatus: string;
  submissionMetrics: Record<string, unknown>;
  reviewMetrics: Record<string, unknown>;
  cmsMetrics: Record<string, unknown>;
}): Promise<SheetSyncResult> {
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"];
  if (!webhookUrl) return { synced: false, reason: "Webhook not configured" };
  return postWebhook({
    entity: "DailyReports",
    action: "insert",
    record: {
      report_id: report.id,
      report_date: report.reportDate,
      generated_at: report.generatedAt,
      triggered_by: report.triggeredBy,
      email_status: report.emailDeliveryStatus,
      total_submitted: report.submissionMetrics["totalSubmitted"],
      today_submitted: report.submissionMetrics["todaySubmitted"],
      approved: report.submissionMetrics["approved"],
      rejected: report.submissionMetrics["rejected"],
      pending: report.submissionMetrics["pending"],
      in_progress: report.submissionMetrics["inProgress"],
      resubmission_requests: report.submissionMetrics["resubmissionRequests"],
      completed_reviews: report.reviewMetrics["completedReviews"],
      avg_review_time_sec: report.reviewMetrics["averageReviewTimeSec"],
      cms_upload_success: report.cmsMetrics["cmsUploadSuccess"],
      cms_upload_failure: report.cmsMetrics["cmsUploadFailure"],
      cms_links_generated: report.cmsMetrics["cmsLinksGenerated"],
    },
  });
}

export async function querySheetsViaAppsScript(
  entity: string,
  filters?: Record<string, string>,
): Promise<{ ok: boolean; records: Record<string, string>[]; error?: string }> {
  const webhookUrl = process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim();
  const secret = process.env["GOOGLE_SHEETS_WEBHOOK_SECRET"]?.trim();
  if (!webhookUrl || !secret) {
    return {
      ok: false,
      records: [],
      error:
        "Apps Script webhook URL or GOOGLE_SHEETS_WEBHOOK_SECRET is not configured in server .env.",
    };
  }
  try {
    const res = await fetchWithTimeout(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiSecret: secret,
        entity,
        action: "list",
        ...(filters ? { filters } : {}),
      }),
    });
    if (!res.ok) {
      return { ok: false, records: [], error: `Apps Script returned HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      synced?: boolean;
      records?: Record<string, string>[];
      error?: string;
    };
    return {
      ok: Boolean(data.synced),
      records: Array.isArray(data.records) ? data.records : [],
      ...(data.error ? { error: data.error } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      records: [],
      error: err instanceof Error ? err.message : "Apps Script query failed.",
    };
  }
}

function slotStatusText(submission?: SubmissionRecord, video?: VideoRecord): string {
  const reviewStatus = submission?.reviewStatus || video?.submissionStatus || "";
  if (reviewStatus) return reviewStatus;
  if (video?.cmsSyncStatus === "synced" || submission?.cmsSyncStatus === "synced") {
    return "Submitted (CMS Synced)";
  }
  return "Submitted";
}

export function buildRichSheetUserPayload(
  user: SheetUserPayload,
  videos: VideoRecord[],
  submissions: SubmissionRecord[],
  appOrigin?: string,
): SheetUserPayload {
  const base = resolvePublicBaseUrl(appOrigin);
  const portalStudentPageUrl = base
    ? `${base}/students/${encodeURIComponent(user.id)}`
    : `/students/${encodeURIComponent(user.id)}`;

  const activeVideos = videos.filter((v) => !v.isSample && !v.supersededBy);
  const slotLinks: string[] = [];
  const slotStatuses: string[] = [];
  const completedTopicNames: string[] = [];
  const allLinks: string[] = [];
  let completedVideos = 0;
  let approvedVideos = 0;
  let pendingVideos = 0;
  let rejectedVideos = 0;
  let resubmissionVideos = 0;

  for (const assignment of SCREENING_ASSIGNMENTS) {
    const matchedSub =
      submissions.find((s) => s.assignmentId === assignment.id) ??
      submissions.find(
        (s) =>
          !s.assignmentId &&
          extractTopicNumber(s.assignmentId, s.assignmentTitle || s.title) ===
            String(assignment.number),
      );
    const matchedVid =
      (matchedSub ? activeVideos.find((v) => v.id === matchedSub.videoId) : undefined) ??
      activeVideos.find((v) => v.assignmentId === assignment.id) ??
      activeVideos.find(
        (v) =>
          !v.assignmentId &&
          extractTopicNumber(v.assignmentId, v.assignmentTitle || v.title) ===
            String(assignment.number),
      );

    if (!matchedSub && !matchedVid) {
      slotLinks.push("");
      slotStatuses.push("Not Submitted");
      continue;
    }

    completedVideos++;
    completedTopicNames.push(`${assignment.number}. ${assignment.shortTitle}`);
    const videoId = matchedVid?.id || matchedSub!.videoId;
    const links = buildVideoLinks({
      videoId,
      cmsUrl: matchedVid?.cmsUrl || matchedSub?.cmsUrl,
      cmsMediaUrl: matchedVid?.cmsMediaUrl || matchedSub?.cmsMediaUrl,
      appOrigin,
    });
    const status = slotStatusText(matchedSub, matchedVid);
    slotLinks.push(links.videoLink);
    slotStatuses.push(status);
    allLinks.push(`Video ${assignment.number} (${assignment.shortTitle}) [${status}]: ${links.videoLink}`);

    if (status === "Approved") approvedVideos++;
    else if (status === "Rejected") rejectedVideos++;
    else if (status === "Reupload Required") resubmissionVideos++;
    else pendingVideos++;
  }

  const completionStatus =
    completedVideos >= SCREENING_ASSIGNMENTS.length
      ? `Completed (${completedVideos}/${SCREENING_ASSIGNMENTS.length})`
      : completedVideos > 0
        ? `In Progress (${completedVideos}/${SCREENING_ASSIGNMENTS.length})`
        : `Not Started (0/${SCREENING_ASSIGNMENTS.length})`;

  return {
    ...user,
    portalStudentPageUrl,
    completedVideos,
    video1Link: slotLinks[0] || "",
    video2Link: slotLinks[1] || "",
    video3Link: slotLinks[2] || "",
    video4Link: slotLinks[3] || "",
    video5Link: slotLinks[4] || "",
    video1Status: slotStatuses[0] || "Not Submitted",
    video2Status: slotStatuses[1] || "Not Submitted",
    video3Status: slotStatuses[2] || "Not Submitted",
    video4Status: slotStatuses[3] || "Not Submitted",
    video5Status: slotStatuses[4] || "Not Submitted",
    allVideoLinks: allLinks.join("\n"),
    assessmentTaken: completedVideos > 0 ? "Yes" : "No",
    approvedVideos,
    pendingVideos,
    rejectedVideos,
    resubmissionVideos,
    completionStatus,
    completedTopics: completedTopicNames.join(", "),
  };
}

export function buildSheetExportPayload(
  input: {
    users: SheetUserPayload[];
    videos: VideoRecord[];
    submissions: SubmissionRecord[];
    activityLogs?: Array<{
      id: string;
      userId: string;
      userName: string;
      userEmail: string;
      action: string;
      result: string;
      ipAddress: string;
      entityType: string;
      entityId: string;
      details: string;
      timestamp: string;
    }> | undefined;
  },
  appOrigin?: string,
) {
  const activeVideos = input.videos.filter((v) => !v.isSample && !v.supersededBy);
  const subByVideoId = new Map<string, SubmissionRecord>();
  for (const sub of input.submissions) subByVideoId.set(sub.videoId, sub);

  const richUsers = input.users.map((user) => {
    const email = (user.email || "").trim().toLowerCase();
    const userVideos = activeVideos.filter(
      (v) => v.ownerId === user.id || (email && (v.author.email || "").trim().toLowerCase() === email),
    );
    const userSubs = input.submissions.filter(
      (s) => s.studentId === user.id || (email && (s.studentEmail || "").trim().toLowerCase() === email),
    );
    return buildRichSheetUserPayload(user, userVideos, userSubs, appOrigin);
  });

  const videoPayloads = activeVideos.map((v) =>
    buildSheetVideoPayload(v, appOrigin, subByVideoId.get(v.id)?.submissionId),
  );

  const submissionRows = input.submissions.map((sub) => {
    const links = buildVideoLinks({
      videoId: sub.videoId,
      cmsUrl: sub.cmsUrl,
      cmsMediaUrl: sub.cmsMediaUrl,
      appOrigin,
    });
    return {
      submission_id: sub.submissionId,
      candidate_id: sub.candidateId || "",
      student_id: sub.studentId,
      student_name: sub.studentName,
      student_email: sub.studentEmail,
      student_phone: sub.studentPhone,
      year: sub.year || "",
      semester: sub.semester || "",
      application_number: sub.applicationNumber,
      video_id: sub.videoId,
      topic_id: sub.assignmentId || "",
      title: sub.assignmentTitle || sub.title,
      submission_method: sub.submissionMethod || "",
      file_name: sub.fileName,
      upload_timestamp: sub.uploadTimestamp,
      duration_seconds: sub.durationSec,
      file_size_bytes: sub.fileSizeBytes,
      storage_path: sub.storagePath,
      video_link: links.videoLink,
      portal_video_url: links.portalVideoUrl,
      cms_url: sub.cmsUrl || "",
      cms_entry_id: sub.cmsEntryId || "",
      cms_media_id: sub.cmsMediaId || "",
      cms_media_url: sub.cmsMediaUrl || "",
      cms_sync_status: sub.cmsSyncStatus,
      review_status: sub.reviewStatus,
      reviewer_id: sub.reviewerId || "",
      review_date: sub.reviewDate || "",
      comments: sub.comments || "",
      rejection_reason: sub.rejectionReason || "",
      resubmission_count: sub.resubmissionCount,
    };
  });

  const reviewRows: Array<Record<string, unknown>> = [];
  for (const sub of input.submissions) {
    for (const entry of sub.reviewHistory ?? []) {
      reviewRows.push({
        review_id: entry.id,
        submission_id: sub.submissionId,
        video_id: sub.videoId,
        reviewer_id: entry.reviewerId,
        reviewer_name: entry.reviewerName,
        status: entry.newStatus,
        comments: entry.comments || "",
        rejection_reason: entry.rejectionReason || "",
        created_at: entry.createdAt,
        updated_at: entry.createdAt,
      });
    }
  }

  const activityRows = (input.activityLogs ?? []).map((log) => ({
    log_id: log.id,
    user_id: log.userId,
    actor_name: log.userName,
    actor_email: log.userEmail,
    action: log.action,
    result: log.result,
    ip_address: log.ipAddress,
    entity_type: log.entityType,
    entity_id: log.entityId,
    details: log.details,
    timestamp: log.timestamp,
  }));

  return {
    users: richUsers,
    videos: videoPayloads,
    submissions: submissionRows,
    reviews: reviewRows,
    activityLogs: activityRows,
    generatedAt: new Date().toISOString(),
  };
}

export async function syncBulkToGoogleSheets(
  input: {
    users: SheetUserPayload[];
    videos: VideoRecord[];
    submissions: SubmissionRecord[];
    activityLogs?: Parameters<typeof buildSheetExportPayload>[0]["activityLogs"];
  },
  appOrigin?: string,
  options?: { clearFirst?: boolean },
): Promise<{
  synced: boolean;
  usersCount: number;
  videosCount: number;
  submissionsCount: number;
  reviewsCount: number;
  reason?: string;
}> {
  const exported = buildSheetExportPayload(input, appOrigin);

  let webhookOutcome: SheetSyncResult = {
    synced: false,
    reason: "Webhook not configured",
  };
  if (process.env["GOOGLE_SHEETS_WEBHOOK_URL"]?.trim()) {
    webhookOutcome = await sendWebhook({
      entity: "bulk",
      action: options?.clearFirst ? "reset_and_sync" : "bulk_sync",
      clearFirst: Boolean(options?.clearFirst),
      users: exported.users,
      videos: exported.videos,
      submissions: exported.submissions,
      reviews: exported.reviews,
      activityLogs: exported.activityLogs,
      generatedAt: exported.generatedAt,
    });
  }

  if (isSheetsConfigured()) {
    for (const u of exported.users) {
      await syncUserToGoogleSheets("update_profile", u).catch(() => {});
    }
    for (const vp of exported.videos) {
      await syncVideoToGoogleSheets("update", vp).catch(() => {});
    }
    return {
      synced: webhookOutcome.synced || isSheetsConfigured(),
      usersCount: exported.users.length,
      videosCount: exported.videos.length,
      submissionsCount: exported.submissions.length,
      reviewsCount: exported.reviews.length,
      ...(webhookOutcome.reason && !webhookOutcome.synced ? { reason: webhookOutcome.reason } : {}),
    };
  }

  return {
    synced: webhookOutcome.synced,
    usersCount: exported.users.length,
    videosCount: exported.videos.length,
    submissionsCount: exported.submissions.length,
    reviewsCount: exported.reviews.length,
    ...(webhookOutcome.reason ? { reason: webhookOutcome.reason } : {}),
  };
}
