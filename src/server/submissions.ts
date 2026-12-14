import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { listVideos, getVideoById, updateVideo } from "./db";
import { generateSignedPlaybackToken } from "./storage";
import { syncReviewToGoogleSheets, syncSubmissionToGoogleSheets } from "./sheets";
import { getFileMtimeMs, writeJsonFileSync } from "./json-persistence";
import type {
  CmsSyncStatus,
  ReviewHistoryEntry,
  SubmissionRecord,
  SubmissionWorkflowStatus,
  VideoAuthor,
  VideoRecord,
} from "./types";

function getSubmissionsDbPath(): string {
  return (
    process.env["SUBMISSIONS_DATABASE_FILE"] ||
    path.join(process.cwd(), "data", "submissions-db.json")
  );
}

let cachedSubmissions: SubmissionRecord[] = [];
let loadedPath: string | null = null;
let loadedMtimeMs: number | null = null;

function ensureDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadSubmissionsDb(): void {
  const dbPath = getSubmissionsDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  ensureDir(dbPath);
  try {
    if (fs.existsSync(dbPath)) {
      const raw = fs.readFileSync(dbPath, "utf-8");
      const parsed = JSON.parse(raw);
      cachedSubmissions = Array.isArray(parsed) ? (parsed as SubmissionRecord[]) : [];
    } else {
      cachedSubmissions = [];
    }
  } catch {
    cachedSubmissions = [];
  }
  loadedPath = dbPath;
  loadedMtimeMs = currentMtime;
}

function saveSubmissionsDb(): void {
  const dbPath = getSubmissionsDbPath();
  loadedPath = dbPath;
  loadedMtimeMs = writeJsonFileSync(dbPath, cachedSubmissions, "submissions database");
}

function mapVideoStatusToWorkflow(v: VideoRecord): SubmissionWorkflowStatus {
  if (v.submissionStatus) return v.submissionStatus;
  switch (v.moderationStatus) {
    case "Approved":
      return "Approved";
    case "Rejected":
      return "Rejected";
    case "Resubmission Required":
    case "Reupload Required":
      return "Reupload Required";
    case "In Review":
      return "In Review";
    case "On Hold":
      return "On Hold";
    case "Escalated":
      return "Escalated";
    default:
      return "Pending Review";
  }
}

function mapWorkflowToModeration(
  status: SubmissionWorkflowStatus,
): VideoRecord["moderationStatus"] {
  switch (status) {
    case "Approved":
      return "Approved";
    case "Rejected":
      return "Rejected";
    case "Reupload Required":
      return "Resubmission Required";
    case "In Review":
      return "In Review";
    case "On Hold":
      return "On Hold";
    case "Escalated":
      return "Escalated";
    default:
      return "Pending";
  }
}

/**
 * Ensures any student videos uploaded via legacy /api/videos/upload also have a SubmissionRecord.
 */
function ensureVideosHydrated(): void {
  loadSubmissionsDb();
  const videos = listVideos().filter((v) => !v.isSample);
  let mutated = false;
  for (const v of videos) {
    if (!cachedSubmissions.some((s) => s.videoId === v.id || s.submissionId === v.id)) {
      cachedSubmissions.push({
        submissionId: v.id,
        videoId: v.id,
        studentId: v.ownerId,
        studentName: v.author?.name || "Student",
        studentEmail: v.author?.email || "",
        studentPhone: v.studentPhone || v.author?.phone || "",
        applicationNumber: v.applicationNumber || v.author?.applicationNumber || "",
        ...(v.assignmentId ? { assignmentId: v.assignmentId } : {}),
        ...(v.assignmentTitle ? { assignmentTitle: v.assignmentTitle } : {}),
        title: v.title,
        description: v.description || "",
        fileName: v.originalFilename,
        mimeType: v.mimeType,
        durationSec: v.durationSec || 0,
        fileSizeBytes: v.fileSize || 0,
        storagePath: v.storageKey,
        uploadTimestamp: v.createdAt,
        updatedAt: v.updatedAt,
        cmsUrl: v.cmsUrl || `/videos/${v.id}`,
        ...(v.cmsEntryId ? { cmsEntryId: v.cmsEntryId } : {}),
        ...(v.cmsMediaId ? { cmsMediaId: v.cmsMediaId } : {}),
        ...(v.cmsMediaUrl ? { cmsMediaUrl: v.cmsMediaUrl } : {}),
        cmsSyncStatus: v.cmsSyncStatus || (v.cmsEntryId ? "synced" : "pending"),
        ...(v.cmsSyncError ? { cmsSyncError: v.cmsSyncError } : {}),
        ...(v.cmsSyncedAt ? { cmsSyncedAt: v.cmsSyncedAt } : {}),
        reviewStatus: mapVideoStatusToWorkflow(v),
        ...(v.reviewerId ? { reviewerId: v.reviewerId } : {}),
        ...(v.reviewerName ? { reviewerName: v.reviewerName } : {}),
        ...(v.reviewDate ? { reviewDate: v.reviewDate } : {}),
        ...(v.reviewComments ? { comments: v.reviewComments } : {}),
        ...(v.rejectionReason ? { rejectionReason: v.rejectionReason } : {}),
        internalNotes: [],
        resubmissionCount: v.resubmissionCount || 0,
        reviewHistory: [],
      });
      mutated = true;
    }
  }
  if (mutated) saveSubmissionsDb();
}

export function createSubmissionRecord(input: {
  submissionId?: string | undefined;
  video: VideoRecord;
  studentPhone?: string | undefined;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber?: string | undefined;
  initialStatus?: SubmissionWorkflowStatus | undefined;
}): SubmissionRecord {
  loadSubmissionsDb();
  const now = new Date().toISOString();
  const submissionId = input.submissionId || input.video.id;
  const status = input.initialStatus || "Submitted";

  const record: SubmissionRecord = {
    submissionId,
    videoId: input.video.id,
    studentId: input.video.ownerId,
    studentName: input.video.author.name,
    studentEmail: input.video.author.email,
    studentPhone: input.studentPhone || input.video.studentPhone || input.video.author.phone || "",
    ...(input.year || input.video.year || input.video.author.year
      ? { year: input.year || input.video.year || input.video.author.year }
      : {}),
    ...(input.semester || input.video.semester || input.video.author.semester
      ? { semester: input.semester || input.video.semester || input.video.author.semester }
      : {}),
    applicationNumber:
      input.applicationNumber ||
      input.video.applicationNumber ||
      input.video.author.applicationNumber ||
      "",
    ...(input.video.assignmentId ? { assignmentId: input.video.assignmentId } : {}),
    ...(input.video.assignmentTitle ? { assignmentTitle: input.video.assignmentTitle } : {}),
    ...(input.video.submissionMethod ? { submissionMethod: input.video.submissionMethod } : {}),
    title: input.video.title,
    description: input.video.description || "",
    fileName: input.video.originalFilename,
    mimeType: input.video.mimeType,
    durationSec: input.video.durationSec,
    fileSizeBytes: input.video.fileSize,
    storagePath: input.video.storageKey,
    uploadTimestamp: input.video.createdAt || now,
    updatedAt: now,
    cmsUrl: input.video.cmsUrl || `/videos/${input.video.id}`,
    ...(input.video.cmsEntryId ? { cmsEntryId: input.video.cmsEntryId } : {}),
    ...(input.video.cmsMediaId ? { cmsMediaId: input.video.cmsMediaId } : {}),
    ...(input.video.cmsMediaUrl ? { cmsMediaUrl: input.video.cmsMediaUrl } : {}),
    cmsSyncStatus: input.video.cmsSyncStatus || "pending",
    reviewStatus: status,
    internalNotes: [],
    resubmissionCount: 0,
    reviewHistory: [
      {
        id: `rev-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        submissionId,
        videoId: input.video.id,
        reviewerId: input.video.ownerId,
        reviewerName: input.video.author.name,
        reviewerRole: "student",
        action: "start_review",
        previousStatus: "Submitted",
        newStatus: status,
        comments: "Video submitted by student.",
        createdAt: now,
      },
    ],
  };

  cachedSubmissions = cachedSubmissions.filter((s) => s.submissionId !== submissionId);
  cachedSubmissions.unshift(record);
  saveSubmissionsDb();

  void syncSubmissionToGoogleSheets("insert", record).catch(() => {});

  return record;
}

export function getSubmissionById(submissionId: string): SubmissionRecord | null {
  ensureVideosHydrated();
  return (
    cachedSubmissions.find((s) => s.submissionId === submissionId || s.videoId === submissionId) ||
    null
  );
}

export function updateSubmissionCmsStatus(
  submissionId: string,
  cms: {
    cmsSyncStatus: CmsSyncStatus;
    cmsUrl?: string | undefined;
    cmsEntryId?: string | undefined;
    cmsMediaId?: string | undefined;
    cmsMediaUrl?: string | undefined;
    cmsSyncError?: string | undefined;
    transitionToPendingReview?: boolean | undefined;
  },
): SubmissionRecord | null {
  loadSubmissionsDb();
  const idx = cachedSubmissions.findIndex(
    (s) => s.submissionId === submissionId || s.videoId === submissionId,
  );
  if (idx === -1) return null;

  const existing = cachedSubmissions[idx]!;
  const now = new Date().toISOString();
  const nextStatus: SubmissionWorkflowStatus =
    cms.transitionToPendingReview && existing.reviewStatus === "Submitted"
      ? "Pending Review"
      : existing.reviewStatus;

  const updated: SubmissionRecord = {
    ...existing,
    cmsSyncStatus: cms.cmsSyncStatus,
    ...(cms.cmsUrl ? { cmsUrl: cms.cmsUrl } : {}),
    ...(cms.cmsEntryId ? { cmsEntryId: cms.cmsEntryId } : {}),
    ...(cms.cmsMediaId ? { cmsMediaId: cms.cmsMediaId } : {}),
    ...(cms.cmsMediaUrl ? { cmsMediaUrl: cms.cmsMediaUrl } : {}),
    ...(cms.cmsSyncError !== undefined ? { cmsSyncError: cms.cmsSyncError } : {}),
    ...(cms.cmsSyncStatus === "synced" ? { cmsSyncedAt: now } : {}),
    reviewStatus: nextStatus,
    updatedAt: now,
  };
  if (cms.cmsSyncStatus === "synced") {
    delete updated.cmsSyncError;
  }

  cachedSubmissions[idx] = updated;
  saveSubmissionsDb();

  updateVideo(existing.videoId, {
    ...(cms.cmsUrl ? { cmsUrl: cms.cmsUrl } : {}),
    ...(cms.cmsEntryId ? { cmsEntryId: cms.cmsEntryId } : {}),
    ...(cms.cmsMediaId ? { cmsMediaId: cms.cmsMediaId } : {}),
    ...(cms.cmsMediaUrl ? { cmsMediaUrl: cms.cmsMediaUrl } : {}),
    cmsSyncStatus: cms.cmsSyncStatus,
    ...(cms.cmsSyncStatus === "synced"
      ? { cmsSyncError: undefined }
      : cms.cmsSyncError !== undefined
        ? { cmsSyncError: cms.cmsSyncError }
        : {}),
    ...(cms.cmsSyncStatus === "synced" ? { cmsSyncedAt: now } : {}),
    submissionStatus: nextStatus,
    moderationStatus: mapWorkflowToModeration(nextStatus),
  });

  void syncSubmissionToGoogleSheets("update", updated).catch(() => {});
  return updated;
}

export function resubmitSubmissionVideo(
  submissionId: string,
  newVideo: VideoRecord,
): SubmissionRecord | null {
  loadSubmissionsDb();
  const idx = cachedSubmissions.findIndex(
    (s) => s.submissionId === submissionId || s.videoId === submissionId,
  );
  if (idx === -1) return null;

  const existing = cachedSubmissions[idx]!;
  const now = new Date().toISOString();
  const previousStatus = existing.reviewStatus;
  // Workflow: Reupload Required -> Student Reuploads -> In Review
  const nextStatus: SubmissionWorkflowStatus = "In Review";
  const nextCount = (existing.resubmissionCount || 0) + 1;

  const historyEntry: ReviewHistoryEntry = {
    id: `rev-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    submissionId: existing.submissionId,
    videoId: newVideo.id,
    reviewerId: existing.studentId,
    reviewerName: existing.studentName,
    reviewerRole: "student",
    action: "resubmit",
    previousStatus,
    newStatus: nextStatus,
    comments: `Student submitted re-upload #${nextCount}.`,
    createdAt: now,
  };

  const updated: SubmissionRecord = {
    ...existing,
    videoId: newVideo.id,
    title: newVideo.title || existing.title,
    description: newVideo.description || existing.description,
    ...(newVideo.submissionMethod ? { submissionMethod: newVideo.submissionMethod } : {}),
    fileName: newVideo.originalFilename,
    mimeType: newVideo.mimeType,
    durationSec: newVideo.durationSec,
    fileSizeBytes: newVideo.fileSize,
    storagePath: newVideo.storageKey,
    uploadTimestamp: newVideo.createdAt || now,
    updatedAt: now,
    cmsUrl: newVideo.cmsUrl || existing.cmsUrl,
    cmsSyncStatus: newVideo.cmsSyncStatus || "pending",
    reviewStatus: nextStatus,
    resubmissionCount: nextCount,
    rejectionReason: undefined,
    reviewHistory: [historyEntry, ...existing.reviewHistory],
  };

  cachedSubmissions[idx] = updated;
  saveSubmissionsDb();

  updateVideo(newVideo.id, {
    resubmissionCount: nextCount,
    submissionStatus: nextStatus,
    moderationStatus: mapWorkflowToModeration(nextStatus),
    status: "Needs Review",
  });

  void syncSubmissionToGoogleSheets("update", updated).catch(() => {});
  return updated;
}

export type ReviewActionInput = {
  action: "start_review" | "approve" | "reject" | "request_reupload" | "hold" | "escalate" | "note";
  comments?: string | undefined;
  rejectionReason?: string | undefined;
  internalNote?: string | undefined;
};

export function applyReviewAction(
  submissionId: string,
  reviewer: VideoAuthor,
  input: ReviewActionInput,
): { submission?: SubmissionRecord; error?: string; statusCode?: number } {
  ensureVideosHydrated();
  const idx = cachedSubmissions.findIndex(
    (s) => s.submissionId === submissionId || s.videoId === submissionId,
  );
  if (idx === -1) {
    return { error: "Submission not found.", statusCode: 404 };
  }

  const existing = cachedSubmissions[idx]!;
  const now = new Date().toISOString();
  const prevStatus = existing.reviewStatus;

  if (input.action === "reject" && !input.rejectionReason?.trim() && !input.comments?.trim()) {
    return {
      error: "A rejection reason is required when rejecting a submission.",
      statusCode: 400,
    };
  }
  if (
    input.action === "request_reupload" &&
    !input.comments?.trim() &&
    !input.rejectionReason?.trim()
  ) {
    return {
      error: "Feedback explaining why a re-upload is required must be provided.",
      statusCode: 400,
    };
  }
  if (input.action === "note" && !input.internalNote?.trim()) {
    return { error: "Internal note text cannot be empty.", statusCode: 400 };
  }

  const actionStatusMap: Record<ReviewActionInput["action"], SubmissionWorkflowStatus> = {
    start_review: "In Review",
    approve: "Approved",
    reject: "Rejected",
    request_reupload: "Reupload Required",
    hold: "On Hold",
    escalate: "Escalated",
    note: existing.reviewStatus,
  };
  const nextStatus = actionStatusMap[input.action];

  const isTerminalReview =
    input.action === "approve" || input.action === "reject" || input.action === "request_reupload";
  const startedAt = existing.reviewStartedAt || existing.uploadTimestamp;
  const reviewDurationSec = isTerminalReview
    ? Math.max(1, Math.round((new Date(now).getTime() - new Date(startedAt).getTime()) / 1000))
    : existing.reviewDurationSec;

  const nextInternalNotes = [...(existing.internalNotes || [])];
  if (input.internalNote?.trim()) {
    nextInternalNotes.unshift({
      id: `note-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
      authorId: reviewer.id,
      authorName: reviewer.name,
      text: input.internalNote.trim(),
      createdAt: now,
    });
  }

  const historyEntry: ReviewHistoryEntry = {
    id: `rev-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    submissionId: existing.submissionId,
    videoId: existing.videoId,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reviewerRole: reviewer.role || "reviewer",
    action: input.action,
    previousStatus: prevStatus,
    newStatus: nextStatus,
    ...(input.comments?.trim() ? { comments: input.comments.trim() } : {}),
    ...(input.rejectionReason?.trim() ? { rejectionReason: input.rejectionReason.trim() } : {}),
    ...(input.internalNote?.trim() ? { internalNote: input.internalNote.trim() } : {}),
    createdAt: now,
  };

  const updated: SubmissionRecord = {
    ...existing,
    reviewStatus: nextStatus,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reviewStartedAt: input.action === "start_review" ? now : existing.reviewStartedAt || now,
    ...(isTerminalReview || input.action === "hold" || input.action === "escalate"
      ? { reviewDate: now }
      : {}),
    ...(reviewDurationSec !== undefined ? { reviewDurationSec } : {}),
    ...(input.comments !== undefined ? { comments: input.comments.trim() } : {}),
    ...(input.rejectionReason !== undefined
      ? { rejectionReason: input.rejectionReason.trim() }
      : {}),
    internalNotes: nextInternalNotes,
    updatedAt: now,
    reviewHistory: [historyEntry, ...existing.reviewHistory],
  };

  cachedSubmissions[idx] = updated;
  saveSubmissionsDb();

  // Keep linked VideoRecord in sync
  const videoStatus: VideoRecord["status"] =
    nextStatus === "Approved"
      ? "Published"
      : nextStatus === "Rejected"
        ? "Rejected"
        : "Needs Review";

  updateVideo(existing.videoId, {
    status: videoStatus,
    moderationStatus: mapWorkflowToModeration(nextStatus),
    submissionStatus: nextStatus,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reviewDate: updated.reviewDate,
    ...(updated.comments !== undefined ? { reviewComments: updated.comments } : {}),
    ...(updated.rejectionReason !== undefined ? { rejectionReason: updated.rejectionReason } : {}),
    internalNotes: nextInternalNotes.map((n) => `[${n.authorName}] ${n.text}`).join("\n"),
  });

  void syncSubmissionToGoogleSheets("update", updated).catch(() => {});
  void syncReviewToGoogleSheets({
    reviewId: historyEntry.id,
    submissionId: updated.submissionId,
    videoId: updated.videoId,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    status: nextStatus,
    comments: input.comments || "",
    rejectionReason: input.rejectionReason || "",
    createdAt: now,
    updatedAt: now,
  }).catch(() => {});

  return { submission: updated };
}

export type SubmissionFilterParams = {
  search?: string | undefined;
  status?: string | undefined;
  reviewerId?: string | undefined;
  studentId?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  submissionDate?: string | undefined;
  uploadDate?: string | undefined;
  minDurationSec?: number | undefined;
  maxDurationSec?: number | undefined;
  minResubmissions?: number | undefined;
};

export function searchAndFilterSubmissions(
  params: SubmissionFilterParams = {},
): Array<SubmissionRecord & { playbackUrl: string }> {
  ensureVideosHydrated();
  let rows = [...cachedSubmissions];

  if (params.studentId) {
    rows = rows.filter((s) => s.studentId === params.studentId);
  }

  if (params.search) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (s) =>
        s.studentName.toLowerCase().includes(q) ||
        s.studentEmail.toLowerCase().includes(q) ||
        (s.studentPhone || "").toLowerCase().includes(q) ||
        (s.year || "").toLowerCase().includes(q) ||
        (s.semester || "").toLowerCase().includes(q) ||
        s.applicationNumber.toLowerCase().includes(q) ||
        s.submissionId.toLowerCase().includes(q) ||
        s.videoId.toLowerCase().includes(q) ||
        s.cmsUrl.toLowerCase().includes(q) ||
        s.title.toLowerCase().includes(q),
    );
  }

  if (params.status && params.status !== "all") {
    const target = params.status.trim().toLowerCase();
    rows = rows.filter((s) => s.reviewStatus.toLowerCase() === target);
  }

  if (params.reviewerId && params.reviewerId !== "all") {
    rows = rows.filter((s) => s.reviewerId === params.reviewerId);
  }

  if (params.dateFrom) {
    const startMs = new Date(params.dateFrom).getTime();
    if (!Number.isNaN(startMs)) {
      rows = rows.filter((s) => new Date(s.uploadTimestamp).getTime() >= startMs);
    }
  }

  if (params.dateTo) {
    const endMs = new Date(params.dateTo).getTime() + 86_400_000;
    if (!Number.isNaN(endMs)) {
      rows = rows.filter((s) => new Date(s.uploadTimestamp).getTime() <= endMs);
    }
  }

  if (params.submissionDate) {
    rows = rows.filter((s) => s.uploadTimestamp.slice(0, 10) === params.submissionDate);
  }

  if (params.uploadDate) {
    rows = rows.filter((s) => s.uploadTimestamp.slice(0, 10) === params.uploadDate);
  }

  if (params.minDurationSec !== undefined && !Number.isNaN(params.minDurationSec)) {
    rows = rows.filter((s) => (s.durationSec || 0) >= params.minDurationSec!);
  }

  if (params.maxDurationSec !== undefined && !Number.isNaN(params.maxDurationSec)) {
    rows = rows.filter((s) => (s.durationSec || 0) <= params.maxDurationSec!);
  }

  if (params.minResubmissions !== undefined && !Number.isNaN(params.minResubmissions)) {
    rows = rows.filter((s) => (s.resubmissionCount || 0) >= params.minResubmissions!);
  }

  return rows
    .sort((a, b) => new Date(b.uploadTimestamp).getTime() - new Date(a.uploadTimestamp).getTime())
    .map((s) => {
      const token = generateSignedPlaybackToken(s.videoId);
      return {
        ...s,
        playbackUrl: `/api/videos/${s.videoId}/playback?token=${token}`,
      };
    });
}

/**
 * Strips internal reviewer notes and private review history notes before sending to Student Portal.
 */
export function sanitizeSubmissionForStudent(
  submission: SubmissionRecord & { playbackUrl?: string },
) {
  const { internalNotes: _hiddenNotes, ...rest } = submission;
  const linkedVideo = getVideoById(submission.videoId);
  return {
    ...rest,
    reviewHistory: submission.reviewHistory
      .filter((h) => h.action !== "note")
      .map(({ internalNote: _hidden, ...entry }) => entry),
    playbackUrl:
      submission.playbackUrl ||
      `/api/videos/${submission.videoId}/playback?token=${generateSignedPlaybackToken(submission.videoId)}`,
    transcriptionStatus: linkedVideo?.transcriptionStatus || "Not Started",
    transcript: linkedVideo?.transcript || [],
    speechAnalytics: linkedVideo?.speechAnalytics,
  };
}

export type TrendIndicator = {
  value: number;
  delta: number;
  trend: "up" | "down" | "flat";
  label: string;
};

export function computeAdminDashboardStats() {
  ensureVideosHydrated();
  const rows = cachedSubmissions;
  const todayStr = new Date().toISOString().slice(0, 10);
  const yesterdayStr = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

  const todayRows = rows.filter((s) => s.uploadTimestamp.slice(0, 10) === todayStr);
  const yesterdayRows = rows.filter((s) => s.uploadTimestamp.slice(0, 10) === yesterdayStr);

  const countStatus = (list: SubmissionRecord[], statuses: SubmissionWorkflowStatus[]) =>
    list.filter((s) => statuses.includes(s.reviewStatus)).length;

  const totalSubmitted = rows.length;
  const todaySubmissions = todayRows.length;
  const yesterdaySubmissions = yesterdayRows.length;

  const pendingReviews = countStatus(rows, ["Submitted", "Pending Review"]);
  const inProgressReviews = countStatus(rows, ["In Review", "On Hold", "Escalated"]);
  const approvedVideos = countStatus(rows, ["Approved"]);
  const rejectedVideos = countStatus(rows, ["Rejected"]);
  const resubmissionRequests = countStatus(rows, ["Reupload Required"]);

  const completedWithDuration = rows.filter((s) => typeof s.reviewDurationSec === "number");
  const averageReviewTimeSec =
    completedWithDuration.length > 0
      ? Math.round(
          completedWithDuration.reduce((sum, s) => sum + (s.reviewDurationSec || 0), 0) /
            completedWithDuration.length,
        )
      : 0;

  const makeTrend = (current: number, prev: number, context: string): TrendIndicator => {
    const delta = current - prev;
    return {
      value: current,
      delta,
      trend: delta > 0 ? "up" : delta < 0 ? "down" : "flat",
      label:
        delta === 0 ? `No change vs ${context}` : `${delta > 0 ? "+" : ""}${delta} vs ${context}`,
    };
  };

  return {
    cards: {
      totalVideosSubmitted: makeTrend(
        totalSubmitted,
        Math.max(0, totalSubmitted - todaySubmissions),
        "yesterday",
      ),
      todaysSubmissions: makeTrend(todaySubmissions, yesterdaySubmissions, "yesterday"),
      pendingReviews: makeTrend(
        pendingReviews,
        countStatus(
          rows.filter((s) => s.uploadTimestamp.slice(0, 10) !== todayStr),
          ["Submitted", "Pending Review"],
        ),
        "prior backlog",
      ),
      inProgressReviews: makeTrend(inProgressReviews, 0, "active queue"),
      approvedVideos: makeTrend(
        approvedVideos,
        approvedVideos - countStatus(todayRows, ["Approved"]),
        "yesterday",
      ),
      rejectedVideos: makeTrend(
        rejectedVideos,
        rejectedVideos - countStatus(todayRows, ["Rejected"]),
        "yesterday",
      ),
      resubmissionRequests: makeTrend(
        resubmissionRequests,
        resubmissionRequests - countStatus(todayRows, ["Reupload Required"]),
        "yesterday",
      ),
      averageReviewTimeSec: {
        value: averageReviewTimeSec,
        delta: 0,
        trend: "flat" as const,
        label:
          completedWithDuration.length > 0
            ? `Based on ${completedWithDuration.length} completed reviews`
            : "No completed reviews yet",
      },
    },
    cmsSummary: {
      synced: rows.filter((s) => s.cmsSyncStatus === "synced").length,
      failed: rows.filter((s) => s.cmsSyncStatus === "failed").length,
      pending: rows.filter(
        (s) => s.cmsSyncStatus === "pending" || s.cmsSyncStatus === "not_configured",
      ).length,
    },
  };
}

export function computeAnalyticsDashboardData() {
  ensureVideosHydrated();
  const rows = cachedSubmissions;
  const now = new Date();

  // 1. Daily Upload Trend (last 14 days)
  const dailyUploadTrend: Array<{
    date: string;
    label: string;
    uploads: number;
    approved: number;
    rejected: number;
    reuploadRequested: number;
    reviewsCompleted: number;
    cmsSuccess: number;
    cmsFailure: number;
  }> = [];

  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const isoDay = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const dayUploads = rows.filter((s) => s.uploadTimestamp.slice(0, 10) === isoDay);
    const dayReviews = rows.filter((s) => s.reviewDate && s.reviewDate.slice(0, 10) === isoDay);

    dailyUploadTrend.push({
      date: isoDay,
      label,
      uploads: dayUploads.length,
      approved: dayReviews.filter((s) => s.reviewStatus === "Approved").length,
      rejected: dayReviews.filter((s) => s.reviewStatus === "Rejected").length,
      reuploadRequested: dayReviews.filter((s) => s.reviewStatus === "Reupload Required").length,
      reviewsCompleted: dayReviews.filter((s) =>
        ["Approved", "Rejected", "Reupload Required"].includes(s.reviewStatus),
      ).length,
      cmsSuccess: dayUploads.filter((s) => s.cmsSyncStatus === "synced").length,
      cmsFailure: dayUploads.filter((s) => s.cmsSyncStatus === "failed").length,
    });
  }

  // 2. Weekly Upload Trend (last 8 weeks)
  const weeklyUploadTrend: Array<{ week: string; uploads: number; completed: number }> = [];
  for (let w = 7; w >= 0; w--) {
    const endMs = now.getTime() - w * 7 * 86_400_000;
    const startMs = endMs - 7 * 86_400_000;
    const startDate = new Date(startMs);
    const label = `Wk ${startDate.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    const inWeek = rows.filter((s) => {
      const t = new Date(s.uploadTimestamp).getTime();
      return t >= startMs && t < endMs;
    });
    weeklyUploadTrend.push({
      week: label,
      uploads: inWeek.length,
      completed: inWeek.filter((s) => ["Approved", "Rejected"].includes(s.reviewStatus)).length,
    });
  }

  // 3. Monthly Upload Trend (last 6 months)
  const monthlyUploadTrend: Array<{ month: string; uploads: number; approved: number }> = [];
  for (let m = 5; m >= 0; m--) {
    const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
    const inMonth = rows.filter((s) => s.uploadTimestamp.slice(0, 7) === ym);
    monthlyUploadTrend.push({
      month: label,
      uploads: inMonth.length,
      approved: inMonth.filter((s) => s.reviewStatus === "Approved").length,
    });
  }

  // Overall Rates
  const approvedCount = rows.filter((s) => s.reviewStatus === "Approved").length;
  const rejectedCount = rows.filter((s) => s.reviewStatus === "Rejected").length;
  const reuploadCount = rows.filter((s) => s.reviewStatus === "Reupload Required").length;
  const reviewedTotal = approvedCount + rejectedCount + reuploadCount;

  const approvalRatePct = reviewedTotal > 0 ? Math.round((approvedCount / reviewedTotal) * 100) : 0;
  const rejectionRatePct =
    reviewedTotal > 0 ? Math.round((rejectedCount / reviewedTotal) * 100) : 0;

  const cmsSynced = rows.filter((s) => s.cmsSyncStatus === "synced").length;
  const cmsFailed = rows.filter((s) => s.cmsSyncStatus === "failed").length;
  const cmsAttempted = cmsSynced + cmsFailed;
  const cmsSuccessRatePct = cmsAttempted > 0 ? Math.round((cmsSynced / cmsAttempted) * 100) : 100;

  // Reviewer performance breakdown
  const reviewerMap = new Map<
    string,
    {
      reviewerId: string;
      reviewerName: string;
      completed: number;
      approved: number;
      rejected: number;
      reupload: number;
      totalDurationSec: number;
    }
  >();

  for (const s of rows) {
    if (!s.reviewerId) continue;
    const cur = reviewerMap.get(s.reviewerId) || {
      reviewerId: s.reviewerId,
      reviewerName: s.reviewerName || "Reviewer",
      completed: 0,
      approved: 0,
      rejected: 0,
      reupload: 0,
      totalDurationSec: 0,
    };
    if (["Approved", "Rejected", "Reupload Required"].includes(s.reviewStatus)) {
      cur.completed++;
      cur.totalDurationSec += s.reviewDurationSec || 0;
    }
    if (s.reviewStatus === "Approved") cur.approved++;
    if (s.reviewStatus === "Rejected") cur.rejected++;
    if (s.reviewStatus === "Reupload Required") cur.reupload++;
    reviewerMap.set(s.reviewerId, cur);
  }

  const rateDistribution = [
    { name: "Approved", value: approvedCount, rate: approvalRatePct },
    { name: "Rejected", value: rejectedCount, rate: rejectionRatePct },
    {
      name: "Reupload Required",
      value: reuploadCount,
      rate: reviewedTotal > 0 ? Math.round((reuploadCount / reviewedTotal) * 100) : 0,
    },
    {
      name: "Pending / In Review",
      value: rows.filter((s) =>
        ["Submitted", "Pending Review", "In Review", "On Hold", "Escalated"].includes(
          s.reviewStatus,
        ),
      ).length,
      rate: 0,
    },
  ];

  const cmsTrend = dailyUploadTrend.map((d) => ({
    label: d.label,
    cmsSuccess: d.cmsSuccess,
    cmsFailure: d.cmsFailure,
    successRate:
      d.cmsSuccess + d.cmsFailure > 0
        ? Math.round((d.cmsSuccess / (d.cmsSuccess + d.cmsFailure)) * 100)
        : 100,
  }));

  return {
    summary: {
      totalSubmissions: rows.length,
      reviewedTotal,
      approvalRatePct,
      rejectionRatePct,
      cmsSuccessRatePct,
      cmsSynced,
      cmsFailed,
    },
    dailyUploadTrend,
    weeklyUploadTrend,
    monthlyUploadTrend,
    rateDistribution,
    cmsTrend,
    reviewerPerformance: Array.from(reviewerMap.values()).map((r) => ({
      ...r,
      avgReviewTimeSec: r.completed > 0 ? Math.round(r.totalDurationSec / r.completed) : 0,
    })),
  };
}
