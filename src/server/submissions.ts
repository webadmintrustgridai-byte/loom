import crypto from "node:crypto";
import { listVideos, getVideoById, updateVideo } from "./db";
import { generateSignedPlaybackToken } from "./storage";
import { runInBackground } from "./background";
import { syncReviewToGoogleSheets, syncSubmissionToGoogleSheets } from "./sheets";
import {
  getDefaultDataFilePath,
  getFileMtimeMs,
  readJsonFileSync,
  writeJsonFileSync,
} from "./json-persistence";
import type {
  CmsSyncStatus,
  ReviewHistoryEntry,
  SubmissionRecord,
  SubmissionWorkflowStatus,
  VideoAuthor,
  VideoRecord,
} from "./types";

function getSubmissionsDbPath(): string {
  return process.env["SUBMISSIONS_DATABASE_FILE"] || getDefaultDataFilePath("submissions-db.json");
}

export function doesSubmissionBelongToUser(
  submission: Pick<SubmissionRecord, "studentId" | "candidateId" | "studentEmail">,
  user: { id: string; candidateId?: string | undefined; email?: string | undefined },
): boolean {
  if (submission.studentId === user.id) return true;
  if (user.candidateId && (submission.candidateId === user.candidateId || submission.studentId === user.candidateId)) {
    return true;
  }
  const userEmail = (user.email || "").trim().toLowerCase();
  const subEmail = (submission.studentEmail || "").trim().toLowerCase();
  return Boolean(userEmail && subEmail && userEmail === subEmail);
}

export class DuplicateSubmissionError extends Error {
  constructor() {
    super("A submission already exists for this assessment.");
    this.name = "DuplicateSubmissionError";
  }
}

const REVIEWED_STATUSES: readonly SubmissionWorkflowStatus[] = [
  "Approved",
  "Rejected",
  "Reupload Required",
];

let cachedSubmissions: SubmissionRecord[] = [];
let loadedPath: string | null = null;
let loadedMtimeMs: number | null = null;

function loadSubmissionsDb(): void {
  const dbPath = getSubmissionsDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  const parsed = readJsonFileSync(dbPath, "submissions database");
  cachedSubmissions = Array.isArray(parsed) ? (parsed as SubmissionRecord[]) : [];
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
  const videos = listVideos().filter((v) => !v.isSample && !v.supersededBy);
  const knownIds = new Set(cachedSubmissions.flatMap((s) => [s.videoId, s.submissionId]));
  // A replaced video has no submission of its own; its topic is already covered by the new one.
  const coveredTopics = new Set(
    cachedSubmissions.filter((s) => s.assignmentId).map((s) => `${s.studentId}:${s.assignmentId}`),
  );
  let mutated = false;
  for (const v of videos) {
    const topic = v.assignmentId ? `${v.ownerId}:${v.assignmentId}` : null;
    if (!knownIds.has(v.id) && !(topic && coveredTopics.has(topic))) {
      if (topic) coveredTopics.add(topic);
      cachedSubmissions.push({
        submissionId: v.id,
        videoId: v.id,
        studentId: v.ownerId,
        ...(v.candidateId || v.author?.candidateId
          ? { candidateId: v.candidateId || v.author.candidateId }
          : {}),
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
  if (input.video.assignmentId) {
    const duplicate = cachedSubmissions.find(
      (submission) =>
        submission.studentId === input.video.ownerId &&
        submission.assignmentId === input.video.assignmentId,
    );
    if (duplicate) throw new DuplicateSubmissionError();
  }
  const now = new Date().toISOString();
  const submissionId = input.submissionId || input.video.id;
  const status = input.initialStatus || "Submitted";

  const record: SubmissionRecord = {
    submissionId,
    videoId: input.video.id,
    studentId: input.video.ownerId,
    ...(input.video.candidateId || input.video.author.candidateId
      ? { candidateId: input.video.candidateId || input.video.author.candidateId }
      : {}),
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
    videoUrl:
      input.video.videoUrl ||
      input.video.cmsMediaUrl ||
      `/api/videos/${input.video.id}/playback`,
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

  runInBackground("submission row", () => syncSubmissionToGoogleSheets("insert", record));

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
    ...(cms.cmsMediaUrl || existing.videoUrl
      ? { videoUrl: cms.cmsMediaUrl || existing.videoUrl }
      : {}),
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
    ...(cms.cmsMediaUrl ? { videoUrl: cms.cmsMediaUrl } : {}),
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

  runInBackground("submission row", () => syncSubmissionToGoogleSheets("update", updated));
  return updated;
}

/** A student may send a new file when a reviewer asks for one, or when theirs never arrived. */
export function canReplaceVideo(submission: SubmissionRecord): boolean {
  if (submission.reviewStatus === "Reupload Required") return true;
  const delivered = submission.cmsSyncStatus === "synced" && Boolean(submission.cmsMediaId);
  return !delivered && !["Approved", "Rejected"].includes(submission.reviewStatus);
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
    ...(newVideo.candidateId || newVideo.author.candidateId
      ? { candidateId: newVideo.candidateId || newVideo.author.candidateId }
      : {}),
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
    reviewHistory: [historyEntry, ...existing.reviewHistory],
  };
  // The new video starts a new review, and the old file's CMS media must not count as delivered.
  delete updated.cmsMediaId;
  delete updated.cmsMediaUrl;
  delete updated.cmsSyncError;
  delete updated.cmsSyncedAt;
  delete updated.rejectionReason;
  delete updated.comments;
  delete updated.reviewStartedAt;
  delete updated.reviewDate;
  delete updated.reviewDurationSec;

  cachedSubmissions[idx] = updated;
  saveSubmissionsDb();

  updateVideo(newVideo.id, {
    resubmissionCount: nextCount,
    submissionStatus: nextStatus,
    moderationStatus: mapWorkflowToModeration(nextStatus),
    status: "Needs Review",
  });

  runInBackground("submission row", () => syncSubmissionToGoogleSheets("update", updated));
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

  if (
    (input.action === "approve" ||
      input.action === "reject" ||
      input.action === "request_reupload") &&
    ["Approved", "Rejected", "Reupload Required"].includes(existing.reviewStatus)
  ) {
    return {
      error: "This submission has already been decided. Reopen it to change the decision.",
      statusCode: 409,
    };
  }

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
      error: "Explain to the student why a new video is needed.",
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

  // A decision is shown with its own feedback, never with what an earlier decision said.
  const feedback =
    input.action === "note"
      ? { comments: existing.comments, rejectionReason: existing.rejectionReason }
      : {
          comments: input.comments?.trim() || undefined,
          rejectionReason: input.rejectionReason?.trim() || undefined,
        };

  const updated: SubmissionRecord = {
    ...existing,
    ...feedback,
    reviewStatus: nextStatus,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reviewStartedAt: input.action === "start_review" ? now : existing.reviewStartedAt || now,
    ...(isTerminalReview || input.action === "hold" || input.action === "escalate"
      ? { reviewDate: now }
      : {}),
    ...(reviewDurationSec !== undefined ? { reviewDurationSec } : {}),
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
    reviewComments: feedback.comments,
    rejectionReason: feedback.rejectionReason,
    internalNotes: nextInternalNotes.map((n) => `[${n.authorName}] ${n.text}`).join("\n"),
  });

  runInBackground("submission row", () => syncSubmissionToGoogleSheets("update", updated));
  const reviewRow = {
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
  };
  runInBackground("review row", () => syncReviewToGoogleSheets(reviewRow));

  return { submission: updated };
}

/** Applies a decision recorded on a video (the older /api/videos route) to its submission. */
export function syncReviewFromVideo(
  video: VideoRecord,
  reviewer: VideoAuthor,
): SubmissionRecord | null {
  ensureVideosHydrated();
  const idx = cachedSubmissions.findIndex((s) => s.videoId === video.id);
  const existing = cachedSubmissions[idx];
  if (!existing) return null;
  const nextStatus = mapVideoStatusToWorkflow({ ...video, submissionStatus: undefined });
  const now = new Date().toISOString();
  const updated: SubmissionRecord = {
    ...existing,
    reviewStatus: nextStatus,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    ...(REVIEWED_STATUSES.includes(nextStatus) ? { reviewDate: now } : {}),
    ...(video.reviewComments ? { comments: video.reviewComments } : {}),
    ...(video.rejectionReason ? { rejectionReason: video.rejectionReason } : {}),
    updatedAt: now,
  };
  cachedSubmissions[idx] = updated;
  saveSubmissionsDb();
  updateVideo(video.id, { submissionStatus: nextStatus, reviewerName: reviewer.name });
  return updated;
}

/** Removes the submission that belongs to a deleted video and returns its ID. */
export function deleteSubmissionForVideo(videoId: string): string | null {
  loadSubmissionsDb();
  const submission = cachedSubmissions.find((s) => s.videoId === videoId);
  if (!submission) return null;
  cachedSubmissions = cachedSubmissions.filter((s) => s !== submission);
  saveSubmissionsDb();
  return submission.submissionId;
}

export type SubmissionFilterParams = {
  search?: string | undefined;
  status?: string | undefined;
  reviewerId?: string | undefined;
  studentId?: string | undefined;
  candidateId?: string | undefined;
  studentEmail?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
  submissionDate?: string | undefined;
  minDurationSec?: number | undefined;
  maxDurationSec?: number | undefined;
  minResubmissions?: number | undefined;
};

export function searchAndFilterSubmissions(
  params: SubmissionFilterParams = {},
): Array<SubmissionRecord & { playbackUrl: string }> {
  ensureVideosHydrated();
  let rows = [...cachedSubmissions];

  if (params.studentId || params.candidateId || params.studentEmail) {
    rows = rows.filter((s) =>
      doesSubmissionBelongToUser(s, {
        id: params.studentId ?? "",
        candidateId: params.candidateId,
        email: params.studentEmail,
      }),
    );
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
      rows = rows.filter((s) => new Date(s.uploadTimestamp).getTime() < endMs);
    }
  }

  if (params.submissionDate) {
    rows = rows.filter((s) => s.uploadTimestamp.slice(0, 10) === params.submissionDate);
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
    .filter((row, index, list) => {
      if (!row.assignmentId) return true;
      const email = (row.studentEmail || "").trim().toLowerCase();
      return (
        list.findIndex(
          (candidate) =>
            candidate.assignmentId === row.assignmentId &&
            (candidate.studentId === row.studentId ||
              (email && (candidate.studentEmail || "").trim().toLowerCase() === email)),
        ) === index
      );
    })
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
  // Students see the outcome, not staff notes, storage paths or integration errors.
  const {
    internalNotes: _notes,
    storagePath: _path,
    videoUrl: _internalVideoUrl,
    cmsUrl: _cmsUrl,
    cmsEntryId: _cmsEntryId,
    cmsMediaUrl: _cmsMediaUrl,
    cmsSyncError: _cmsSyncError,
    reviewerId: _reviewerId,
    ...rest
  } = submission;
  const linkedVideo = getVideoById(submission.videoId);
  const playbackUrl =
    submission.playbackUrl ||
    `/api/videos/${submission.videoId}/playback?token=${generateSignedPlaybackToken(submission.videoId)}`;
  return {
    ...rest,
    canReplaceVideo: canReplaceVideo(submission),
    reviewHistory: submission.reviewHistory
      .filter((h) => h.action !== "note")
      .map(({ internalNote: _hidden, reviewerId: _id, ...entry }) => entry),
    playbackUrl,
    videoUrl: playbackUrl,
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

function utcDay(timestamp: string | undefined): string {
  return (timestamp ?? "").slice(0, 10);
}

export function computeAdminDashboardStats() {
  ensureVideosHydrated();
  const rows = cachedSubmissions;
  const today = utcDay(new Date().toISOString());
  const yesterday = utcDay(new Date(Date.now() - 86_400_000).toISOString());

  const uploadedOn = (day: string) => rows.filter((s) => utcDay(s.uploadTimestamp) === day).length;
  const withStatus = (...statuses: SubmissionWorkflowStatus[]) =>
    rows.filter((s) => statuses.includes(s.reviewStatus));
  /** Decisions are counted on the day they were made, not the day the video was uploaded. */
  const decidedToday = (status: SubmissionWorkflowStatus) =>
    withStatus(status).filter((s) => utcDay(s.reviewDate) === today).length;

  const change = (value: number, delta: number, context: string): TrendIndicator => ({
    value,
    delta,
    trend: delta > 0 ? "up" : delta < 0 ? "down" : "flat",
    label: delta === 0 ? `No change ${context}` : `${delta > 0 ? "+" : ""}${delta} ${context}`,
  });
  const total = (value: number, label: string): TrendIndicator => ({
    value,
    delta: 0,
    trend: "flat",
    label,
  });

  const pending = withStatus("Submitted", "Pending Review");
  const active = withStatus("In Review", "On Hold", "Escalated");
  const timed = rows.filter(
    (s) => REVIEWED_STATUSES.includes(s.reviewStatus) && typeof s.reviewDurationSec === "number",
  );
  const averageReviewTimeSec = timed.length
    ? Math.round(timed.reduce((sum, s) => sum + (s.reviewDurationSec ?? 0), 0) / timed.length)
    : 0;

  return {
    cards: {
      totalVideosSubmitted: change(rows.length, uploadedOn(today), "today"),
      todaysSubmissions: change(
        uploadedOn(today),
        uploadedOn(today) - uploadedOn(yesterday),
        "vs yesterday",
      ),
      pendingReviews: total(
        pending.length,
        `${pending.filter((s) => utcDay(s.uploadTimestamp) === today).length} received today`,
      ),
      inProgressReviews: total(
        active.length,
        `${withStatus("On Hold", "Escalated").length} on hold or escalated`,
      ),
      approvedVideos: change(withStatus("Approved").length, decidedToday("Approved"), "today"),
      rejectedVideos: change(withStatus("Rejected").length, decidedToday("Rejected"), "today"),
      resubmissionRequests: change(
        withStatus("Reupload Required").length,
        decidedToday("Reupload Required"),
        "today",
      ),
      averageReviewTimeSec: total(
        averageReviewTimeSec,
        timed.length ? `Based on ${timed.length} completed reviews` : "No completed reviews yet",
      ),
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
    const label = d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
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
      completed: rows.filter((s) => {
        const decided = s.reviewDate ? new Date(s.reviewDate).getTime() : 0;
        return REVIEWED_STATUSES.includes(s.reviewStatus) && decided >= startMs && decided < endMs;
      }).length,
    });
  }

  // 3. Monthly Upload Trend (last 6 months)
  const monthlyUploadTrend: Array<{ month: string; uploads: number; approved: number }> = [];
  for (let m = 5; m >= 0; m--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - m, 1));
    const ym = d.toISOString().slice(0, 7);
    const label = d.toLocaleDateString("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    const inMonth = rows.filter((s) => s.uploadTimestamp.slice(0, 7) === ym);
    monthlyUploadTrend.push({
      month: label,
      uploads: inMonth.length,
      approved: rows.filter(
        (s) => s.reviewStatus === "Approved" && (s.reviewDate ?? "").startsWith(ym),
      ).length,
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
  // Null means nothing has been sent yet; "100%" would claim a success that never happened.
  const cmsSuccessRatePct = cmsAttempted > 0 ? Math.round((cmsSynced / cmsAttempted) * 100) : null;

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
      name: "Re-upload Required",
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
