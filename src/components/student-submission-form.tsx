import { useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { apiFetch, apiUpload } from "../lib/csrf-fetch";
import { useStudentStore } from "../lib/student-store";
import { MAX_VIDEO_FILE_SIZE_BYTES, MIN_VIDEO_FILE_SIZE_BYTES } from "../lib/validation";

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
  onSuccess?: ((submissionId: string) => void) | undefined;
};

type SubmitResult = {
  submissionId: string;
  cmsUrl?: string;
  cmsSynced: boolean;
};

export function StudentSubmissionForm({
  asset,
  defaultAssignmentId = "",
  resubmitSubmissionId,
  onSuccess,
}: Props) {
  const { user, assignments, submissions, refreshSubmissions } = useStudentStore();
  const navigate = useNavigate();
  const existingSubmission = resubmitSubmissionId
    ? submissions.find((submission) => submission.submissionId === resubmitSubmissionId)
    : undefined;
  const [assignmentId, setAssignmentId] = useState(
    defaultAssignmentId || existingSubmission?.assignmentId || "",
  );
  const [storageConsent, setStorageConsent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [result, setResult] = useState<SubmitResult | null>(null);

  const selectedAssignment = assignments.find((assignment) => assignment.id === assignmentId);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const errors: Record<string, string> = {};

    if (!asset) {
      errors["video"] = "Select or record a video before submitting.";
    } else {
      if (asset.sizeBytes < MIN_VIDEO_FILE_SIZE_BYTES) {
        errors["video"] = "The video file is smaller than the minimum supported size.";
      } else if (asset.sizeBytes > MAX_VIDEO_FILE_SIZE_BYTES) {
        errors["video"] = "The video exceeds the 500 MB size limit.";
      }
      if (
        selectedAssignment &&
        (!Number.isFinite(asset.durationSec) ||
          asset.durationSec < selectedAssignment.minDurationSec ||
          asset.durationSec > selectedAssignment.maxDurationSec)
      ) {
        errors["video"] =
          `Video duration must be between ${selectedAssignment.minDurationSec} and ${selectedAssignment.maxDurationSec} seconds.`;
      }
    }

    if (!selectedAssignment) {
      errors["assessment"] = "Choose one of the five assessment topics.";
    }
    if (!storageConsent) {
      errors["consent"] = "Consent to assessment video storage before submitting.";
    }
    if (!user?.id) {
      errors["auth"] = "Sign in again before submitting your assessment.";
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError("Resolve the highlighted requirements before submitting.");
      return;
    }

    setFieldErrors({});
    setUploading(true);
    setUploadProgress(0);

    try {
      const formData = new FormData();
      const file =
        asset!.file instanceof File
          ? asset!.file
          : new File([asset!.file], asset!.fileName, {
              type: asset!.mimeType || "video/webm",
            });
      formData.append("file", file);
      formData.append("title", selectedAssignment!.title);
      formData.append("durationSec", String(asset!.durationSec));
      formData.append("submissionMethod", asset!.submissionMethod || "uploaded");
      if (asset!.thumbnailUrl) {
        formData.append("thumbnailUrl", asset!.thumbnailUrl);
      }
      formData.append("consent", "true");
      formData.append("assignmentId", selectedAssignment!.id);
      formData.append("assignmentTitle", selectedAssignment!.title);

      const endpoint = resubmitSubmissionId
        ? `/api/student/submissions/${encodeURIComponent(resubmitSubmissionId)}/reupload`
        : "/api/student/submissions";
      const response = await apiUpload(endpoint, formData, setUploadProgress);
      const payload = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        fieldErrors?: Record<string, string>;
        submission?: {
          submissionId: string;
          cmsUrl?: string;
          cmsSyncStatus?: string;
        };
        cmsSynced?: boolean;
        cmsUrl?: string;
      };

      if (!response.ok || !payload.success || !payload.submission) {
        setFieldErrors(payload.fieldErrors || {});
        setFormError(payload.error || "Video submission failed.");
        return;
      }

      const cmsSynced = Boolean(payload.cmsSynced || payload.submission.cmsSyncStatus === "synced");
      const submitted: SubmitResult = {
        submissionId: payload.submission.submissionId,
        ...(payload.cmsUrl || payload.submission.cmsUrl
          ? { cmsUrl: payload.cmsUrl || payload.submission.cmsUrl }
          : {}),
        cmsSynced,
      };
      setResult(submitted);
      await refreshSubmissions();
      onSuccess?.(submitted.submissionId);
      if (cmsSynced) {
        toast.success("Assessment video uploaded to the CMS.");
      } else {
        toast.error("CMS video upload failed.", {
          description: "Use Retry Upload on your assessment dashboard.",
        });
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Network error during upload.");
    } finally {
      setUploading(false);
    }
  };

  const handleRetryCms = async () => {
    if (!result) return;
    setRetrying(true);
    try {
      const response = await apiFetch(
        `/api/student/submissions/${encodeURIComponent(result.submissionId)}/cms-sync`,
        { method: "POST" },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        submission?: { cmsUrl?: string };
      };
      if (!response.ok || !payload.success) {
        toast.error(payload.error || "CMS upload retry failed.");
        return;
      }
      setResult((prev) =>
        prev
          ? {
              ...prev,
              cmsSynced: true,
              ...(payload.submission?.cmsUrl ? { cmsUrl: payload.submission.cmsUrl } : {}),
            }
          : prev,
      );
      await refreshSubmissions();
      toast.success("Assessment video uploaded to the CMS.");
    } catch {
      toast.error("Network error while retrying CMS upload.");
    } finally {
      setRetrying(false);
    }
  };

  if (result) {
    return (
      <section
        className={`space-y-4 rounded-3xl border p-6 ${
          result.cmsSynced ? "border-emerald-200 bg-emerald-50/70" : "border-rose-200 bg-rose-50/70"
        }`}
      >
        <div className="flex items-start gap-3">
          {result.cmsSynced ? (
            <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-7 w-7 shrink-0 text-rose-600" />
          )}
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {result.cmsSynced ? "Assessment Complete" : "Video Saved · CMS Upload Failed"}
            </h2>
            <p className="mt-1 text-sm text-slate-700">
              {result.cmsSynced
                ? "The CMS confirmed the video media asset."
                : "This assessment is not complete until the CMS upload succeeds. Retry below or from your dashboard."}
            </p>
            {result.cmsUrl && result.cmsSynced && (
              <a
                href={result.cmsUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-emerald-800 underline"
              >
                Open CMS record <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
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
              {retrying ? "Retrying CMS Upload..." : "Retry Upload"}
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
            Preview Video
          </button>
          <button
            type="button"
            onClick={() => navigate({ to: "/student/dashboard" })}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Back to Dashboard
          </button>
        </div>
      </section>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"
      noValidate
    >
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          {resubmitSubmissionId ? "Submit Replacement Video" : "Submit Assessment Video"}
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Signed in as {user?.name || "Student"} · {user?.phone || "Phone unavailable"}
        </p>
      </div>

      {formError && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      )}
      {fieldErrors["video"] && (
        <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{fieldErrors["video"]}</p>
      )}
      {fieldErrors["auth"] && (
        <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-800">{fieldErrors["auth"]}</p>
      )}

      <div>
        <label className="block text-xs font-semibold text-slate-700">Assessment Topic *</label>
        {defaultAssignmentId || resubmitSubmissionId ? (
          <p className="mt-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-800">
            {selectedAssignment
              ? `Video ${selectedAssignment.number}: ${selectedAssignment.title}`
              : existingSubmission?.assignmentTitle || "Assessment topic"}
          </p>
        ) : (
          <select
            value={assignmentId}
            onChange={(event) => setAssignmentId(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
          >
            <option value="">Choose an assessment topic</option>
            {assignments.map((assignment) => (
              <option key={assignment.id} value={assignment.id}>
                Video {assignment.number}: {assignment.title}
              </option>
            ))}
          </select>
        )}
        {fieldErrors["assessment"] && (
          <p className="mt-1 text-xs text-rose-600">{fieldErrors["assessment"]}</p>
        )}
      </div>

      {asset && (
        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
          <p className="truncate font-semibold">{asset.fileName}</p>
          <p className="mt-1">
            {Math.floor(asset.durationSec / 60)}:
            {String(Math.floor(asset.durationSec % 60)).padStart(2, "0")} ·{" "}
            {(asset.sizeBytes / (1024 * 1024)).toFixed(2)} MB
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
      {fieldErrors["consent"] && <p className="text-xs text-rose-600">{fieldErrors["consent"]}</p>}

      {uploading && (
        <div className="space-y-1.5" aria-live="polite">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600">
            <span>Uploading video securely</span>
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
            Uploading and syncing with CMS...
          </>
        ) : (
          <>
            <Send className="h-4 w-4" />
            {resubmitSubmissionId ? "Submit Replacement Video" : "Submit Video"}
          </>
        )}
      </button>
    </form>
  );
}
