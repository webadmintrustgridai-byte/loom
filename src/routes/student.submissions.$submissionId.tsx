import { useEffect, useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, Clock, Maximize2, RefreshCw, Upload, Video } from "lucide-react";
import { toast } from "sonner";
import { LoadingPanel } from "../components/feedback";
import { requestJson } from "../lib/csrf-fetch";
import { useStudentStore, type StudentSubmission } from "../lib/student-store";
import { statusLabel } from "../lib/utils";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/student/submissions/$submissionId")({
  head: () => ({
    meta: [{ title: "Submission Details — TRUSTGRID Student Portal" }],
  }),
  component: StudentSubmissionDetailPage,
});

function StudentSubmissionDetailPage() {
  const { submissionId } = Route.useParams();
  const { refreshSubmissions } = useStudentStore();
  const [submission, setSubmission] = useState<StudentSubmission | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setSubmission(null);
    requestJson<{ submission: StudentSubmission }>(
      `/api/student/submissions/${encodeURIComponent(submissionId)}`,
      { signal: controller.signal },
    )
      .then((result) => {
        if (result.ok) setSubmission(result.data.submission);
        else setError(result.error);
        setLoading(false);
      })
      .catch(() => {
        // The page moved on to another submission before this one arrived.
      });
    return () => controller.abort();
  }, [submissionId]);

  const handleFullscreen = async () => {
    const el = videoRef.current;
    if (!el) return;
    if (typeof el.requestFullscreen === "function") {
      await el.requestFullscreen().catch(() => {});
    }
  };

  const handleRetryCmsUpload = async () => {
    if (!submission) return;
    setRetrying(true);
    const result = await requestJson<{ submission: StudentSubmission }>(
      `/api/student/submissions/${encodeURIComponent(submission.submissionId)}/cms-sync`,
      { method: "POST" },
    );
    setRetrying(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    setSubmission(result.data.submission);
    void refreshSubmissions();
    toast.success("Video submitted.");
  };

  if (loading) {
    return <LoadingPanel label="Loading submission…" />;
  }

  if (error || !submission) {
    return (
      <div className="rounded-3xl border border-rose-200 bg-rose-50 p-8 text-center space-y-3">
        <p className="text-sm font-semibold text-rose-800">{error || "Not found"}</p>
        <Link
          to="/student/submissions"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Submissions
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/student/submissions"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          All Submissions
        </Link>
        <span className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
          {statusLabel(submission.reviewStatus)}
        </span>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          <div className="overflow-hidden rounded-3xl bg-black aspect-video relative shadow-lg">
            <video
              ref={videoRef}
              src={submission.playbackUrl}
              controls
              playsInline
              className="h-full w-full object-contain"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div>
              <h1 className="text-lg font-bold text-slate-900">{submission.title}</h1>
              <p className="text-xs text-slate-600">
                File: {submission.fileName} · {formatDuration(submission.durationSec)} ·{" "}
                {(submission.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
              </p>
            </div>
            <button
              type="button"
              onClick={handleFullscreen}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Fullscreen
            </button>
          </div>

          {Array.isArray(submission.transcript) && submission.transcript.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
              <h2 className="text-sm font-bold text-slate-900">Speech Transcript</h2>
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                {submission.transcript.map((seg) => seg.text).join(" ")}
              </p>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          {/* Workflow Status & CMS Card */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">
              Submission & Review Tracking
            </h2>

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="text-slate-600">Submission ID</dt>
                <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                  {submission.submissionId}
                </dd>
              </div>
              <div>
                <dt className="text-slate-600">Application number</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {submission.applicationNumber}
                </dd>
              </div>
              <div>
                <dt className="text-slate-600">Uploaded At</dt>
                <dd className="mt-0.5 text-slate-900">
                  {new Date(submission.uploadTimestamp).toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-slate-600">Resubmissions</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {submission.resubmissionCount}
                </dd>
              </div>
            </dl>

            <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">Submission Verification</span>
                <span
                  className={`font-bold uppercase ${
                    submission.cmsSyncStatus === "synced"
                      ? "text-emerald-700"
                      : submission.cmsSyncStatus === "failed"
                        ? "text-rose-700"
                        : "text-amber-700"
                  }`}
                >
                  {submission.cmsSyncStatus === "synced"
                    ? "Verified"
                    : submission.cmsSyncStatus === "failed"
                      ? "Retry Required"
                      : submission.cmsSyncStatus === "not_configured"
                        ? "Retry Required"
                        : "Processing"}
                </span>
              </div>
              <p className="text-slate-600">
                {submission.cmsSyncStatus === "synced"
                  ? "Your video has been received and checked."
                  : "Upload verification did not complete yet. Please select Retry Upload below."}
              </p>
              {submission.cmsSyncStatus !== "synced" && (
                <button
                  type="button"
                  disabled={retrying}
                  onClick={() => void handleRetryCmsUpload()}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {retrying ? "Retrying Upload…" : "Retry Upload"}
                </button>
              )}
            </div>

            {(submission.comments || submission.rejectionReason || submission.reviewerName) && (
              <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4 text-xs space-y-1.5">
                <p className="font-bold text-slate-900">Review Decision & Feedback</p>
                {submission.reviewerName && (
                  <p className="text-slate-600">Reviewer: {submission.reviewerName}</p>
                )}
                {submission.rejectionReason && (
                  <p className="font-semibold text-rose-700">
                    Reason: {submission.rejectionReason}
                  </p>
                )}
                {submission.comments && (
                  <p className="text-slate-800 whitespace-pre-wrap">{submission.comments}</p>
                )}
              </div>
            )}

            {submission.canReplaceVideo && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                  <RefreshCw className="h-4 w-4" />
                  {submission.reviewStatus === "Reupload Required"
                    ? "A new video is required"
                    : "You can also send a new video"}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to="/student/record"
                    search={{
                      resubmit: submission.submissionId,
                      ...(submission.assignmentId ? { assignmentId: submission.assignmentId } : {}),
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    <Video className="h-3.5 w-3.5" />
                    Record Replacement
                  </Link>
                  <Link
                    to="/student/upload"
                    search={{
                      resubmit: submission.submissionId,
                      ...(submission.assignmentId ? { assignmentId: submission.assignmentId } : {}),
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload File
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* Status Timeline */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-600">
              Workflow Timeline
            </h2>
            <div className="space-y-3">
              {submission.reviewHistory.map((h) => (
                <div key={h.id} className="flex items-start gap-2.5 text-xs">
                  {h.newStatus === "Approved" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-700 shrink-0" />
                  ) : (
                    <Clock className="mt-0.5 h-4 w-4 text-indigo-500 shrink-0" />
                  )}
                  <div>
                    <p className="font-semibold text-slate-900">
                      {statusLabel(h.newStatus)} ·{" "}
                      <span className="text-slate-600 font-normal">{h.reviewerName}</span>
                    </p>
                    {h.rejectionReason && (
                      <p className="mt-0.5 text-slate-600">Reason: {h.rejectionReason}</p>
                    )}
                    {h.comments && <p className="mt-0.5 text-slate-600">{h.comments}</p>}
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      {new Date(h.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
