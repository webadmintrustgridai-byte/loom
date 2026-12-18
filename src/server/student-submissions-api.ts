import crypto from "node:crypto";
import {
  getAssignmentById,
  isWithinAssignmentDuration,
  SCREENING_ASSIGNMENTS,
  type ScreeningAssignment,
} from "../lib/assignments";
import {
  getExtensionFromFilename,
  isSupportedVideoFormat,
  validateAcademicYear,
  validateApplicationNumber,
  validatePhone,
  validateSemester,
  validateVideoSubmissionFile,
} from "../lib/validation";
import { bytesSource, readContainerDuration, type ByteSource } from "../lib/video-container";
import { writeAuditLog } from "./audit-logs";
import { requireStudentPortalUser } from "./auth";
import { runInBackground } from "./background";
import { createVideo, deleteVideo, getVideoById, listVideos, updateVideo } from "./db";
import { commitChanges, DurableConflictError } from "./durable-store";
import { err, getAppOrigin, json, readJsonObject, text, tooManyRequests } from "./http";
import {
  notifyOnAssessmentCompleted,
  notifyOnCmsLinkGenerated,
  notifyOnSubmissionCreated,
} from "./notifications";
import { isObjectStorageConfigured } from "./object-storage";
import { isSupabaseStorageConfigured } from "./supabase-storage";
import { checkRateLimit, extractClientIp, sanitizePlainText } from "./security";
import {
  buildRichSheetUserPayload,
  buildSheetVideoPayload,
  syncUserToGoogleSheets,
  syncVideoToGoogleSheets,
} from "./sheets";
import {
  createDirectUploadUrl,
  createUploadTicket,
  deleteVideoFile,
  getMaxInlineUploadBytes,
  getVideoFileSize,
  MAX_VIDEO_FILE_SIZE,
  readUploadTicket,
  readVideoFile,
  saveVideoFile,
  storedVideoSource,
  videoFileExists,
} from "./storage";
import {
  canReplaceVideo,
  createSubmissionRecord,
  doesSubmissionBelongToUser,
  DuplicateSubmissionError,
  getSubmissionById,
  resubmitSubmissionVideo,
  sanitizeSubmissionForStudent,
  searchAndFilterSubmissions,
  updateSubmissionCmsStatus,
} from "./submissions";
import { enqueueTranscriptionJob, getDefaultTranscriptionLanguage } from "./transcription";
import type { SubmissionRecord, VideoAuthor, VideoRecord } from "./types";
import {
  findStudentByApplicationNumber,
  findStudentByPhone,
  findUserById,
  toSafeUser,
  updateRegisteredUser,
} from "./users";
import { isVideoSyncedToCurrentWordPress, syncWordPressSubmission } from "./wordpress";

const MAX_THUMBNAIL_LENGTH = 180_000;
const DUPLICATE_MESSAGE =
  "You have already submitted a video for this topic. Open it from your dashboard to retry or replace it.";
const CMS_FAILED_MESSAGE =
  "Your video is saved, but final verification did not finish. Please try again in a moment.";

function sanitizeThumbnail(raw: string): string | undefined {
  const value = raw.trim();
  return value.length <= MAX_THUMBNAIL_LENGTH &&
    /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
    ? value
    : undefined;
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
}

// ---------------------------------------------------------------------------
// Receiving a video: sent through the API, or uploaded straight to the bucket
// ---------------------------------------------------------------------------

type ReceivedVideo = {
  field: (name: string) => string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  source: ByteSource;
  /** Stores the file permanently, if it is not already in the bucket. */
  persist: () => Promise<void>;
  readAll: () => Promise<Buffer>;
};

async function receiveVideo(request: Request, userId: string): Promise<ReceivedVideo | Response> {
  if ((request.headers.get("content-type") ?? "").includes("application/json")) {
    const body = await readJsonObject(request, 400_000);
    const ticket = readUploadTicket(text(body["uploadTicket"]), userId);
    if (!ticket) return err("This upload has expired. Please upload the video again.", 400);
    const size = await getVideoFileSize(ticket.storageKey);
    if (size === null || size !== ticket.sizeBytes) {
      return err("The video did not finish uploading. Please try again.", 400);
    }
    return {
      field: (name) => (body[name] === undefined ? "" : String(body[name])),
      fileName: ticket.fileName,
      mimeType: ticket.mimeType,
      sizeBytes: size,
      storageKey: ticket.storageKey,
      source: storedVideoSource(ticket.storageKey, size),
      persist: async () => undefined,
      readAll: () => readVideoFile(ticket.storageKey),
    };
  }

  const declaredSize = Number(request.headers.get("content-length") ?? 0);
  if (declaredSize > MAX_VIDEO_FILE_SIZE + 1_000_000) {
    return err("The video exceeds the 500 MB size limit.", 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return err("The upload was incomplete. Please try again.", 400);
  }
  const file = form.get("file");
  if (!file || typeof file === "string") {
    return err("A video recording or uploaded video file is required.", 400);
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const fileName = file.name || "recording.webm";
  const mimeType = file.type || "video/webm";
  const storageKey = createStorageKey(fileName, mimeType);
  return {
    field: (name) => text(form.get(name)),
    fileName,
    mimeType,
    sizeBytes: buffer.length,
    storageKey,
    source: bytesSource(buffer),
    persist: async () => {
      await saveVideoFile(storageKey, buffer, mimeType);
    },
    readAll: async () => buffer,
  };
}

function createStorageKey(fileName: string, mimeType: string): string {
  const extension = getExtensionFromFilename(fileName).replace(/[^a-z0-9.]/g, "");
  return `${createId("vid")}${extension || (mimeType.includes("mp4") ? ".mp4" : ".webm")}`;
}

/** Checks format, size and the length recorded inside the file itself. */
async function inspectVideo(
  video: ReceivedVideo,
  assignment: ScreeningAssignment | undefined,
): Promise<{ durationSec: number } | Response> {
  const basics = validateVideoSubmissionFile({
    filename: video.fileName,
    mimeType: video.mimeType,
    fileSize: video.sizeBytes,
    headerBytes: await video.source.read(0, 16),
  });
  if (!basics.valid) {
    return err(Object.values(basics.errors)[0] ?? "The video file is not valid.", 400, {
      fieldErrors: basics.errors,
    });
  }
  const durationSec = await readContainerDuration(video.source);
  if (durationSec === null) {
    const message = "We could not read this video. The file may be damaged or incomplete.";
    return err(message, 400, { fieldErrors: { corrupted: message } });
  }
  if (assignment && !isWithinAssignmentDuration(durationSec, assignment)) {
    const actual = `${Math.floor(durationSec / 60)}:${String(Math.floor(durationSec % 60)).padStart(2, "0")}`;
    const message = `This video is ${actual} long. Assessment videos must be between ${assignment.minDurationSec} and ${assignment.maxDurationSec} seconds.`;
    return err(message, 400, { fieldErrors: { duration: message } });
  }
  return { durationSec: Math.max(1, Math.round(durationSec)) };
}

async function handleCreateUpload(request: Request): Promise<Response> {
  const user = requireStudentPortalUser(request);
  const limit = checkRateLimit(request, "student_upload", 60, 60_000);
  if (!limit.allowed) {
    return tooManyRequests("Too many uploads. Please wait a moment.", limit.retryAfterSec);
  }
  const body = await readJsonObject(request);
  const fileName = sanitizePlainText(body["fileName"], 200) || "recording.webm";
  const mimeType = text(body["mimeType"]).split(";")[0]?.trim().toLowerCase() || "video/webm";
  const sizeBytes = Number(body["sizeBytes"]);

  if (!isSupportedVideoFormat(fileName, mimeType) || !/^video\/[a-z0-9.+-]+$/.test(mimeType)) {
    return err("Unsupported video format. Please use MP4, MOV, AVI or WebM.", 415);
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    return err("The video file is empty.", 400);
  }
  if (sizeBytes > MAX_VIDEO_FILE_SIZE) {
    return err("The video exceeds the 500 MB size limit.", 413);
  }

  if (!isObjectStorageConfigured() && !isSupabaseStorageConfigured()) {
    const maxInlineBytes = getMaxInlineUploadBytes();
    if (sizeBytes > maxInlineBytes) {
      console.error(
        `[storage] Refused a ${sizeBytes}-byte upload: this host accepts ${maxInlineBytes} bytes per request. Configure S3_BUCKET to accept full-length videos.`,
      );
      return err(
        "This site is not set up to receive videos of this size yet. Your recording was not uploaded; please contact your program administrator.",
        503,
      );
    }
    return json({ success: true, mode: "inline" });
  }

  const storageKey = createStorageKey(fileName, mimeType);
  return json({
    success: true,
    mode: "direct",
    upload: await createDirectUploadUrl(storageKey, sizeBytes, mimeType),
    uploadTicket: createUploadTicket({
      userId: user.id,
      storageKey,
      fileName,
      mimeType,
      sizeBytes,
    }),
  });
}

// ---------------------------------------------------------------------------
// Publishing to the CMS and telling people about it
// ---------------------------------------------------------------------------

type CmsOutcome = { published: boolean; submission: SubmissionRecord };

/**
 * Sends a video to WordPress and records the result. Detailed failure reasons stay on the
 * submission for staff; students only ever see a general message.
 */
export async function publishSubmission(
  submission: SubmissionRecord,
  video: VideoRecord,
  actor: { id: string; name: string; email: string; role: string; ipAddress: string },
  readAll?: () => Promise<Buffer>,
): Promise<CmsOutcome> {
  let result: Awaited<ReturnType<typeof syncWordPressSubmission>>;
  try {
    const fileBuffer =
      !isVideoSyncedToCurrentWordPress(video) && readAll ? await readAll() : undefined;
    result = await syncWordPressSubmission(video, fileBuffer ? { fileBuffer } : undefined);
  } catch (error) {
    console.error(`[cms] Publishing ${submission.submissionId} failed:`, error);
    result = { synced: false, reason: "The stored video file could not be read." };
  }

  const published = Boolean(result.synced && result.cmsUrl && result.cmsMediaId);
  const notConfigured = !result.synced && (result.reason ?? "").includes("not configured");
  const reason =
    result.synced && !result.cmsMediaId
      ? "The CMS page was updated, but WordPress did not return a video media ID. Check that CMS_WORDPRESS_UPLOAD_MEDIA is enabled."
      : result.reason;

  const updated = updateSubmissionCmsStatus(submission.submissionId, {
    cmsSyncStatus: published ? "synced" : notConfigured ? "not_configured" : "failed",
    cmsUrl: result.cmsUrl,
    cmsEntryId: result.cmsEntryId,
    cmsMediaId: result.cmsMediaId,
    cmsMediaUrl: result.cmsMediaUrl,
    ...(published ? {} : { cmsSyncError: reason ?? "WordPress synchronization failed." }),
    transitionToPendingReview: true,
  });
  writeAuditLog({
    userId: actor.id,
    userName: actor.name,
    userEmail: actor.email,
    userRole: actor.role,
    ipAddress: actor.ipAddress,
    action: published ? "cms.sync_success" : "cms.sync_failed",
    result: published ? "success" : "failure",
    entityType: "CMS",
    entityId: submission.submissionId,
    details: published
      ? `Published to WordPress entry ${result.cmsEntryId}: ${result.cmsUrl}`
      : (reason ?? "WordPress synchronization failed."),
  });
  return { published, submission: updated ?? submission };
}

async function thankStudentWhenComplete(
  submission: SubmissionRecord,
  appOrigin: string,
): Promise<void> {
  const mine = searchAndFilterSubmissions({ studentId: submission.studentId });
  const complete = SCREENING_ASSIGNMENTS.every((assignment) =>
    mine.some(
      (s) => s.assignmentId === assignment.id && s.cmsSyncStatus === "synced" && s.cmsMediaId,
    ),
  );
  if (!complete) return;
  await notifyOnAssessmentCompleted({
    studentId: submission.studentId,
    studentName: submission.studentName,
    studentEmail: submission.studentEmail,
    totalAssignments: SCREENING_ASSIGNMENTS.length,
    appBaseUrl: appOrigin,
  });
}

/** Syncs a student's latest profile, all 5 video links, per-video statuses, and completion analytics to Sheets. */
export async function syncStudentSummaryToGoogleSheets(
  studentId: string,
  appOrigin: string,
): Promise<void> {
  const user = findUserById(studentId);
  if (!user) return;
  const studentVideos = listVideos({ authorId: studentId });
  const studentSubs = searchAndFilterSubmissions({ studentId });
  const richUser = buildRichSheetUserPayload(
    toSafeUser(user),
    studentVideos,
    studentSubs,
    appOrigin,
  );
  const res = await syncUserToGoogleSheets("update_profile", richUser);
  if (!res.synced) {
    console.warn(`[sheets] Student summary row not synced for ${user.email}: ${res.reason}`);
  }
}

/** Spreadsheet updates and emails, which a student should not have to wait for. */
export function announceSubmission(
  submission: SubmissionRecord,
  appOrigin: string,
  options: { isNew: boolean; published: boolean },
): void {
  runInBackground("submission notifications", async () => {
    const video = getVideoById(submission.videoId);
    if (video) {
      const result = await syncVideoToGoogleSheets(
        options.isNew ? "upload" : "update",
        buildSheetVideoPayload(video, appOrigin, submission.submissionId),
      );
      if (!result.synced) console.warn(`[sheets] Video row not synced: ${result.reason}`);
    }
    await syncStudentSummaryToGoogleSheets(submission.studentId, appOrigin);
    if (options.isNew) await notifyOnSubmissionCreated(submission, appOrigin);
    if (options.published) {
      await notifyOnCmsLinkGenerated(submission, appOrigin);
      await thankStudentWhenComplete(submission, appOrigin);
    }
  });
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

/** Validates optional academic details sent with a submission and returns the profile changes. */
function readProfileChanges(
  video: ReceivedVideo,
  userId: string,
): { changes: Record<string, string> } | Response {
  const changes: Record<string, string> = {};
  const fieldErrors: Record<string, string> = {};
  const read = (
    name: string,
    key: string,
    check: (raw: string) => { valid: boolean; normalized: string; error?: string },
  ) => {
    const raw = sanitizePlainText(video.field(name), 60);
    if (!raw) return;
    const result = check(raw);
    if (result.valid) changes[key] = result.normalized;
    else fieldErrors[name] = result.error ?? "This value is not valid.";
  };
  read("studentPhone", "phone", validatePhone);
  read("year", "year", validateAcademicYear);
  read("semester", "semester", validateSemester);
  read("applicationNumber", "applicationNumber", validateApplicationNumber);
  if (changes["phone"] && findStudentByPhone(changes["phone"], userId)) {
    fieldErrors["studentPhone"] = "Another student account already uses this phone number.";
  }
  if (
    changes["applicationNumber"] &&
    findStudentByApplicationNumber(changes["applicationNumber"], userId)
  ) {
    fieldErrors["applicationNumber"] =
      "Another student account already uses this application number.";
  }
  const firstError = Object.values(fieldErrors)[0];
  return firstError ? err(firstError, 400, { fieldErrors }) : { changes };
}

function buildVideoRecord(
  id: string,
  user: VideoAuthor,
  received: ReceivedVideo,
  details: Partial<VideoRecord> & Pick<VideoRecord, "title" | "description" | "durationSec">,
): VideoRecord {
  const now = new Date().toISOString();
  const thumbnailUrl = sanitizeThumbnail(received.field("thumbnailUrl"));
  return {
    id,
    candidateId: user.candidateId || user.id,
    ownerId: user.id,
    ...(user.organizationId ? { organizationId: user.organizationId } : {}),
    author: user,
    originalFilename: sanitizePlainText(received.fileName, 200) || received.storageKey,
    storageKey: received.storageKey,
    fileSize: received.sizeBytes,
    mimeType: received.mimeType,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    hue: Math.floor(Math.random() * 360),
    createdAt: now,
    updatedAt: now,
    status: "Needs Review",
    moderationStatus: "Pending",
    visibility: "private",
    views: 0,
    favorite: false,
    shared: false,
    isSample: false,
    category: "Student Submission",
    submissionMethod: received.field("submissionMethod") === "recorded" ? "recorded" : "uploaded",
    videoUrl: `/api/videos/${id}/playback`,
    cmsUrl: `/videos/${id}`,
    cmsSyncStatus: "pending",
    tags: [],
    chapters: [],
    transcript: [],
    transcriptionStatus: "Queued",
    transcriptionLanguage: getDefaultTranscriptionLanguage(),
    comments: [],
    ...details,
  };
}

async function handleSubmit(request: Request): Promise<Response> {
  const limit = checkRateLimit(request, "student_submit", 60, 60_000);
  if (!limit.allowed) {
    return tooManyRequests("Too many submissions. Please wait a moment.", limit.retryAfterSec);
  }
  const user = requireStudentPortalUser(request);
  const received = await receiveVideo(request, user.id);
  if (received instanceof Response) return received;

  const assignmentId = received.field("assignmentId").trim();
  if (!assignmentId) {
    return err("Choose one of the five assessment topics before submitting a video.", 400);
  }
  const assignment = getAssignmentById(assignmentId);
  if (!assignment) return err("The selected assessment topic is invalid.", 400);
  if (received.field("consent") !== "true") {
    return err("Student consent is required before assessment video storage.", 400);
  }
  const alreadySubmitted = searchAndFilterSubmissions({
    studentId: user.id,
    candidateId: user.candidateId,
    studentEmail: user.email,
  }).some((submission) => submission.assignmentId === assignment.id);
  if (alreadySubmitted) return err(DUPLICATE_MESSAGE, 409);

  const profile = readProfileChanges(received, user.id);
  if (profile instanceof Response) return profile;
  const inspected = await inspectVideo(received, assignment);
  if (inspected instanceof Response) return inspected;

  await received.persist();
  const account =
    (Object.keys(profile.changes).length > 0
      ? updateRegisteredUser(user.id, profile.changes)
      : findUserById(user.id)) ?? null;
  const applicationNumber = account?.applicationNumber ?? "";
  const resolvedCandidateId = user.candidateId || account?.candidateId || user.id;

  const videoId = createId("vid");
  const video = buildVideoRecord(
    videoId,
    {
      ...user,
      candidateId: resolvedCandidateId,
      phone: account?.phone || user.phone,
      ...(account?.year ? { year: account.year } : {}),
      ...(account?.semester ? { semester: account.semester } : {}),
      applicationNumber,
    },
    received,
    {
      title: sanitizePlainText(received.field("title"), 160) || assignment.title,
      description: sanitizePlainText(received.field("description"), 1000),
      durationSec: inspected.durationSec,
      category: assignment.title,
      assignmentId: assignment.id,
      assignmentTitle: assignment.title,
      applicationNumber,
      studentPhone: account?.phone || user.phone || "",
      ...(account?.year ? { year: account.year } : {}),
      ...(account?.semester ? { semester: account.semester } : {}),
      submissionStatus: "Submitted",
      resubmissionCount: 0,
      tags: ["Assignment", assignment.id],
    },
  );

  let submission: SubmissionRecord;
  try {
    createVideo(video);
    submission = createSubmissionRecord({ submissionId: createId("sub"), video });
    // Saved before anything leaves the server, so a rejected save cannot leave a CMS page behind.
    await commitChanges();
  } catch (error) {
    deleteVideo(videoId);
    await deleteVideoFile(received.storageKey);
    if (error instanceof DuplicateSubmissionError || error instanceof DurableConflictError) {
      return err(DUPLICATE_MESSAGE, 409);
    }
    throw error;
  }

  const ipAddress = extractClientIp(request);
  writeAuditLog({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    userRole: "student",
    ipAddress,
    action: "submission.created",
    result: "success",
    entityType: "Submissions",
    entityId: submission.submissionId,
    details: `Submitted "${video.title}" (${video.fileSize} bytes, ${video.durationSec}s, ${video.mimeType})`,
  });

  const outcome = await publishSubmission(
    submission,
    video,
    { ...user, role: "student", ipAddress },
    received.readAll,
  );
  if (received.field("autoTranscribe") !== "false") {
    enqueueTranscriptionJob(videoId, { language: getDefaultTranscriptionLanguage() });
  }
  await commitChanges();
  announceSubmission(outcome.submission, getAppOrigin(request), {
    isNew: true,
    published: outcome.published,
  });

  return json(
    {
      success: true,
      submission: sanitizeSubmissionForStudent(outcome.submission),
      cmsSynced: outcome.published,
      message: outcome.published ? "Video submitted successfully." : CMS_FAILED_MESSAGE,
    },
    201,
  );
}

async function handleReplace(request: Request, existing: SubmissionRecord): Promise<Response> {
  const user = requireStudentPortalUser(request);
  if (!canReplaceVideo(existing)) {
    return err(
      "This video can only be replaced when a reviewer asks for a new one or its upload failed.",
      409,
    );
  }
  const received = await receiveVideo(request, user.id);
  if (received instanceof Response) return received;
  if (received.field("consent") !== "true") {
    return err("Student consent is required before replacement video storage.", 400);
  }
  const assignment = getAssignmentById(existing.assignmentId);
  const inspected = await inspectVideo(received, assignment);
  if (inspected instanceof Response) return inspected;

  await received.persist();
  const videoId = createId("vid");
  const video = buildVideoRecord(
    videoId,
    { ...user, phone: existing.studentPhone, applicationNumber: existing.applicationNumber },
    received,
    {
      title: sanitizePlainText(received.field("title"), 160) || existing.title,
      description: sanitizePlainText(received.field("description"), 1000) || existing.description,
      durationSec: inspected.durationSec,
      category: existing.assignmentTitle || "Student Submission",
      ...(existing.assignmentId ? { assignmentId: existing.assignmentId } : {}),
      ...(existing.assignmentTitle ? { assignmentTitle: existing.assignmentTitle } : {}),
      applicationNumber: existing.applicationNumber,
      studentPhone: existing.studentPhone,
      ...(existing.year ? { year: existing.year } : {}),
      ...(existing.semester ? { semester: existing.semester } : {}),
      moderationStatus: "In Review",
      submissionStatus: "In Review",
      resubmissionCount: existing.resubmissionCount + 1,
      tags: ["Resubmission"],
    },
  );

  let submission: SubmissionRecord;
  try {
    createVideo(video);
    submission = resubmitSubmissionVideo(existing.submissionId, video) ?? existing;
    updateVideo(existing.videoId, { supersededBy: videoId });
    await commitChanges();
  } catch (error) {
    deleteVideo(videoId);
    await deleteVideoFile(received.storageKey);
    throw error;
  }

  const ipAddress = extractClientIp(request);
  writeAuditLog({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    userRole: "student",
    ipAddress,
    action: "submission.resubmitted",
    result: "success",
    entityType: "Submissions",
    entityId: existing.submissionId,
    details: `Replaced video ${existing.videoId} with ${videoId} (replacement #${submission.resubmissionCount})`,
  });

  const outcome = await publishSubmission(
    submission,
    video,
    { ...user, role: "student", ipAddress },
    received.readAll,
  );
  enqueueTranscriptionJob(videoId, { language: getDefaultTranscriptionLanguage() });
  await commitChanges();
  announceSubmission(outcome.submission, getAppOrigin(request), {
    isNew: true,
    published: outcome.published,
  });

  return json({
    success: true,
    submission: sanitizeSubmissionForStudent(outcome.submission),
    cmsSynced: outcome.published,
    message: outcome.published ? "Replacement video submitted for review." : CMS_FAILED_MESSAGE,
  });
}

async function handleRetry(request: Request, submission: SubmissionRecord): Promise<Response> {
  const user = requireStudentPortalUser(request);
  const limit = checkRateLimit(request, "student_retry", 20, 60_000);
  if (!limit.allowed) {
    return tooManyRequests("Please wait a moment before retrying.", limit.retryAfterSec);
  }
  const video = getVideoById(submission.videoId);
  if (!video || !(await videoFileExists(video.storageKey))) {
    return err(
      "Your original file is no longer available. Please record or upload the video again.",
      410,
      { submission: sanitizeSubmissionForStudent(submission) },
    );
  }
  const outcome = await publishSubmission(
    submission,
    video,
    { ...user, role: "student", ipAddress: extractClientIp(request) },
    () => readVideoFile(video.storageKey),
  );
  await commitChanges();
  if (!outcome.published) {
    return err(CMS_FAILED_MESSAGE, 502, {
      submission: sanitizeSubmissionForStudent(outcome.submission),
    });
  }
  announceSubmission(outcome.submission, getAppOrigin(request), { isNew: false, published: true });
  return json({ success: true, submission: sanitizeSubmissionForStudent(outcome.submission) });
}

function handleList(request: Request, url: URL): Response {
  const user = requireStudentPortalUser(request);
  const submissions = searchAndFilterSubmissions({
    studentId: user.id,
    candidateId: user.candidateId,
    studentEmail: user.email,
    search: url.searchParams.get("search") || undefined,
    status: url.searchParams.get("status") || undefined,
  }).map(sanitizeSubmissionForStudent);
  return json({
    submissions,
    assignments: SCREENING_ASSIGNMENTS,
    uploadLimitBytes: MAX_VIDEO_FILE_SIZE,
    reuploadRequests: submissions.filter((s) => s.reviewStatus === "Reupload Required"),
  });
}

/** Handles /api/student/uploads and /api/student/submissions. */
export async function handleStudentSubmissionsRequest(
  request: Request,
  url: URL,
  method: string,
): Promise<Response | null> {
  if (url.pathname === "/api/student/uploads" && method === "POST") {
    return handleCreateUpload(request);
  }
  if (url.pathname === "/api/student/submissions") {
    if (method === "GET") return handleList(request, url);
    if (method === "POST") return handleSubmit(request);
    return null;
  }

  const match = url.pathname.match(
    /^\/api\/student\/submissions\/([^/]+)(?:\/(reupload|cms-sync))?$/,
  );
  if (!match?.[1]) return null;
  const user = requireStudentPortalUser(request);
  const submission = getSubmissionById(decodeURIComponent(match[1]));
  // The same answer for "missing" and "someone else's" avoids confirming other students' IDs.
  if (!submission || !doesSubmissionBelongToUser(submission, user)) {
    return err("Submission not found.", 404);
  }

  if (!match[2] && method === "GET") {
    return json({ submission: sanitizeSubmissionForStudent(submission) });
  }
  if (match[2] === "reupload" && method === "POST") return handleReplace(request, submission);
  if (match[2] === "cms-sync" && method === "POST") return handleRetry(request, submission);
  return null;
}
