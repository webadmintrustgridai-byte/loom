import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, Clock, FileVideo2, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { isWithinAssignmentDuration } from "../lib/assignments";
import { requestJson, submitVideo } from "../lib/csrf-fetch";
import { isDelivered, useStudentStore, type StudentSubmission } from "../lib/student-store";
import { MAX_VIDEO_FILE_SIZE_BYTES, MIN_VIDEO_FILE_SIZE_BYTES } from "../lib/validation";
import { formatDuration } from "../lib/videos";
import { Notice } from "./feedback";

export type SubmittableVideoAsset = {
  file: Blob;
  fileName: string;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
  submissionMethod?: "recorded" | "uploaded";
  thumbnailUrl?: string | undefined;
};

type Props = {
  asset: SubmittableVideoAsset | null;
  defaultAssignmentId?: string | undefined;
  resubmitSubmissionId?: string | undefined;
  lockTopicSelection?: boolean | undefined;
  onAssignmentChange?: ((assignmentId: string) => void) | undefined;
  onSuccess?: ((submissionId: string) => void) | undefined;
  /** Told when an upload starts and ends, so the page can lock its controls meanwhile. */
  onUploadingChange?: ((uploading: boolean) => void) | undefined;
};

type SubmitResult = {
  submissionId: string;
  cmsSynced: boolean;
};

export function StudentSubmissionForm({
  asset,
  defaultAssignmentId = "",
  resubmitSubmissionId,
  lockTopicSelection = false,
  onAssignmentChange,
  onSuccess,
  onUploadingChange,
}: Props) {
  const { user, assignments, submissions, refreshSubmissions, upsertSubmission, uploadLimitBytes } =
    useStudentStore();
  // State updates arrive a render late; this blocks a second click in the meantime.
  const submittingRef = useRef(false);
  const navigate = useNavigate();
  const existingSubmission = resubmitSubmissionId
    ? submissions.find((submission) => submission.submissionId === resubmitSubmissionId)
    : undefined;
  const [assignmentId, setAssignmentId] = useState(
    defaultAssignmentId || existingSubmission?.assignmentId || "",
  );
  useEffect(() => {
    const next = defaultAssignmentId || existingSubmission?.assignmentId;
    if (next) setAssignmentId(next);
  }, [defaultAssignmentId, existingSubmission?.assignmentId]);

  const handleSelectAssignment = (nextId: string) => {
    if (resubmitSubmissionId || lockTopicSelection) return;
    setAssignmentId(nextId);
    setFieldErrors((prev) => {
      if (!prev["assessment"]) return prev;
      const { assessment: _cleared, ...rest } = prev;
      return rest;
    });
    onAssignmentChange?.(nextId);
  };
  const [storageConsent, setStorageConsent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  const selectedAssignment = assignments.find((assignment) => assignment.id === assignmentId);
  const submittedForTopic = submissions.find((s) => s.assignmentId === assignmentId);
  // Choosing a topic whose upload failed replaces that video rather than adding a second one.
  const replacing =
    existingSubmission ?? (submittedForTopic?.canReplaceVideo ? submittedForTopic : undefined);

  useEffect(() => {
    onUploadingChange?.(uploading);
  }, [uploading, onUploadingChange]);

  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploading]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (uploading || submittingRef.current || result) return;
    setFormError(null);
    const errors: Record<string, string> = {};

    if (!asset) {
      errors["video"] = "Select or record a video before submitting.";
    } else {
      if (asset.sizeBytes < MIN_VIDEO_FILE_SIZE_BYTES) {
        errors["video"] = "This file is too small to be a video.";
      } else if (asset.sizeBytes > Math.min(MAX_VIDEO_FILE_SIZE_BYTES, uploadLimitBytes)) {
        errors["video"] =
          `This video is ${(asset.sizeBytes / 1048576).toFixed(1)} MB; the largest that can be stored is ${Math.floor(Math.min(MAX_VIDEO_FILE_SIZE_BYTES, uploadLimitBytes) / 1048576)} MB.`;
      }
      if (
        selectedAssignment &&
        !isWithinAssignmentDuration(asset.durationSec, selectedAssignment)
      ) {
        errors["video"] =
          `This video is ${formatDuration(asset.durationSec)} long. It must be between 2:00 and 3:00.`;
      }
    }

    if (!selectedAssignment) {
      errors["assessment"] = "Choose one of the five assessment topics.";
    } else if (submittedForTopic && !replacing) {
      errors["assessment"] = "You have already submitted a video for this topic.";
    }
    if (!storageConsent) {
      errors["consent"] = "Please tick the consent box before submitting.";
    }
    if (!user?.id) {
      errors["auth"] = "Sign in again before submitting your assessment.";
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError("Please complete the highlighted items before submitting.");
      return;
    }

    setFieldErrors({});
    submittingRef.current = true;
    setUploading(true);
    setUploadProgress(0);

    const file =
      asset!.file instanceof File
        ? asset!.file
        : new File([asset!.file], asset!.fileName, { type: asset!.mimeType || "video/webm" });
    const uploadOutcome = await submitVideo<{ submission: StudentSubmission; cmsSynced: boolean }>(
      replacing
        ? `/api/student/submissions/${encodeURIComponent(replacing.submissionId)}/reupload`
        : "/api/student/submissions",
      file,
      {
        title: selectedAssignment!.title,
        assignmentId: selectedAssignment!.id,
        submissionMethod: asset!.submissionMethod || "uploaded",
        consent: "true",
        ...(asset!.thumbnailUrl ? { thumbnailUrl: asset!.thumbnailUrl } : {}),
      },
      setUploadProgress,
    );

    if (!uploadOutcome.ok) {
      // A repeated request or interrupted response after a save may already exist in the DB;
      // verify against the server before telling the student it failed.
      const shouldVerifyServerState =
        !replacing &&
        (uploadOutcome.status === 409 || uploadOutcome.status === 0 || uploadOutcome.status >= 500);
      const latest = shouldVerifyServerState ? await refreshSubmissions() : null;
      const saved = latest?.find((s) => s.assignmentId === selectedAssignment!.id);
      submittingRef.current = false;
      setUploading(false);
      if (saved) {
        upsertSubmission(saved);
        setResult({ submissionId: saved.submissionId, cmsSynced: isDelivered(saved) });
        onSuccess?.(saved.submissionId);
        return;
      }
      setFieldErrors(uploadOutcome.fieldErrors);
      setFormError(uploadOutcome.error);
      return;
    }
    const { submission, cmsSynced } = uploadOutcome.data;
    submittingRef.current = false;
    setUploading(false);
    upsertSubmission(submission);
    setResult({ submissionId: submission.submissionId, cmsSynced });
    onSuccess?.(submission.submissionId);
    void refreshSubmissions();
    if (cmsSynced) toast.success("Video submitted.");
  };

  const handleRetryCms = async () => {
    if (!result) return;
    setRetrying(true);
    const retried = await requestJson(
      `/api/student/submissions/${encodeURIComponent(result.submissionId)}/cms-sync`,
      { method: "POST" },
    );
    setRetrying(false);
    if (!retried.ok) {
      toast.error(retried.error);
      return;
    }
    setResult({ ...result, cmsSynced: true });
    void refreshSubmissions();
    toast.success("Video submitted.");
  };

  if (result) {
    return (
      <section
        role="status"
        className={`space-y-4 rounded-3xl border p-6 ${
          result.cmsSynced ? "border-emerald-200 bg-emerald-50/70" : "border-rose-200 bg-rose-50/70"
        }`}
      >
        <div className="flex items-start gap-3">
          {result.cmsSynced ? (
            <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-700" />
          ) : (
            <AlertCircle className="h-7 w-7 shrink-0 text-rose-700" />
          )}
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {result.cmsSynced ? "Video submitted" : "Video saved, one step left"}
            </h2>
            <p className="mt-1 text-sm text-slate-700">
              {result.cmsSynced
                ? "Your video has been received and is waiting for review."
                : "Your video is saved on our server, but final verification did not finish. Try again now or later from your dashboard."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {!result.cmsSynced && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetryCms()}
              className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
            >
              {retrying ? "Retrying…" : "Retry"}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              navigate({
                to: "/student/submissions/$submissionId",
                params: { submissionId: result.submissionId },
              })
            }
            className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            View submission
          </button>
          <button
            type="button"
            onClick={() => navigate({ to: "/student/dashboard" })}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Back to dashboard
          </button>
        </div>
      </section>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-5 rounded-3xl border border-slate-200/90 bg-white p-5 shadow-sm sm:p-6"
      noValidate
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100">
            <FileVideo2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900">
              {replacing ? "Submit replacement video" : "Submit assessment video"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">{user?.name}</p>
          </div>
        </div>
        {selectedAssignment && (
          <span className="shrink-0 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
            Video {selectedAssignment.number}/5
          </span>
        )}
      </div>

      {formError && <Notice>{formError}</Notice>}
      {fieldErrors["video"] && <Notice tone="warning">{fieldErrors["video"]}</Notice>}
      {fieldErrors["auth"] && <Notice>{fieldErrors["auth"]}</Notice>}

      <fieldset className="space-y-2.5">
        <legend className="flex w-full items-center justify-between gap-2 text-xs font-bold text-slate-700">
          Assessment topic
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
            <Clock className="h-3 w-3" aria-hidden="true" />
            2–3 min each
          </span>
        </legend>

        <div className="grid grid-cols-1 gap-2">
          {assignments.map((assignment) => {
            const isSelected = assignmentId === assignment.id;
            const matchedSubmission = submissions.find((s) => s.assignmentId === assignment.id);
            const canReplace = Boolean(matchedSubmission?.canReplaceVideo);
            const isUploaded = isDelivered(matchedSubmission) && !canReplace;
            const isLockedOther =
              !isSelected &&
              (Boolean(resubmitSubmissionId || lockTopicSelection) ||
                Boolean(matchedSubmission && !canReplace));

            return (
              <label
                key={assignment.id}
                className={`group flex w-full items-center gap-3 rounded-2xl border p-3 text-left has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-indigo-700 ${
                  isSelected
                    ? "border-indigo-600 bg-indigo-50"
                    : isLockedOther
                      ? "cursor-not-allowed border-slate-200 bg-slate-50"
                      : "cursor-pointer border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/30"
                }`}
              >
                <input
                  type="radio"
                  name="assessment-topic"
                  value={assignment.id}
                  checked={isSelected}
                  disabled={isLockedOther}
                  onChange={() => handleSelectAssignment(assignment.id)}
                  className="sr-only"
                />
                <span
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl text-xs font-bold transition-colors ${
                    isSelected
                      ? "bg-indigo-600 text-white shadow-xs"
                      : isUploaded
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-slate-100 text-slate-700 group-hover:bg-indigo-100 group-hover:text-indigo-700"
                  }`}
                >
                  {assignment.number}
                </span>

                <div className="min-w-0 flex-1">
                  <p
                    className={`truncate text-xs font-bold sm:text-[13px] ${
                      isSelected ? "text-indigo-950" : "text-slate-900"
                    }`}
                  >
                    Video {assignment.number}: {assignment.title}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-600">{assignment.focus}</p>
                </div>

                <div className="shrink-0">
                  {isSelected ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white">
                      <CheckCircle2 className="h-3 w-3" />
                      Selected
                    </span>
                  ) : isUploaded ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                      <CheckCircle2 className="h-3 w-3" />
                      Submitted
                    </span>
                  ) : canReplace ? (
                    <span className="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-rose-200">
                      Replace
                    </span>
                  ) : null}
                </div>
              </label>
            );
          })}
        </div>

        {fieldErrors["assessment"] && (
          <p role="alert" className="text-xs font-medium text-rose-700">
            {fieldErrors["assessment"]}
          </p>
        )}
      </fieldset>

      {asset && (
        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
          <p className="truncate font-semibold">{asset.fileName}</p>
          <p className="mt-1">
            {formatDuration(asset.durationSec)} · {(asset.sizeBytes / (1024 * 1024)).toFixed(1)} MB
          </p>
        </div>
      )}

      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs leading-relaxed text-sky-900">
        <input
          type="checkbox"
          checked={storageConsent}
          onChange={(event) => setStorageConsent(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-sky-300 text-indigo-600 focus:ring-indigo-500"
        />
        <span>
          I consent to securely storing this assessment video for evaluation by authorized
          reviewers. The video is private and will not be shared publicly.
        </span>
      </label>
      {fieldErrors["consent"] && (
        <p role="alert" className="text-xs font-medium text-rose-700">
          {fieldErrors["consent"]}
        </p>
      )}

      {uploading && (
        <div className="space-y-1.5" aria-live="polite">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>
              {uploadProgress < 100 ? "Uploading your video" : "Checking your video, almost done"}
            </span>
            <span>{uploadProgress}%</span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={uploadProgress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Video upload progress"
          >
            <div
              className="h-full rounded-full bg-indigo-600 transition-all"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      <button
        type="submit"
        disabled={uploading || !asset}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
      >
        {uploading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Uploading…
          </>
        ) : (
          <>
            <Send className="h-4 w-4" />
            {replacing ? "Submit replacement" : "Submit video"}
          </>
        )}
      </button>
    </form>
  );
}
