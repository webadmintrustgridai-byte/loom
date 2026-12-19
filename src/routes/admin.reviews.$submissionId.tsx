import { useCallback, useEffect, useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Hash,
  Mail,
  Maximize2,
  MessageSquarePlus,
  PauseCircle,
  Phone,
  Play,
  RefreshCw,
  ShieldAlert,
  User,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { LoadingPanel, Notice } from "../components/feedback";
import { CmsLink, StatusBadge } from "../components/status-badge";
import { statusLabel } from "../lib/utils";
import { requestJson } from "../lib/csrf-fetch";
import type { ReviewHistoryItem } from "../lib/student-store";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/admin/reviews/$submissionId")({
  head: () => ({
    meta: [{ title: "Evaluate Submission — TRUSTGRID Admin" }],
  }),
  component: AdminSubmissionReviewDetailPage,
});

type AdminSubmissionDetail = {
  submissionId: string;
  videoId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  year?: string;
  semester?: string;
  applicationNumber: string;
  title: string;
  description: string;
  fileName: string;
  uploadTimestamp: string;
  updatedAt: string;
  durationSec: number;
  fileSizeBytes: number;
  playbackUrl: string;
  cmsUrl?: string;
  cmsEntryId?: string;
  cmsSyncStatus: string;
  cmsSyncError?: string;
  reviewStatus: string;
  reviewerName?: string;
  reviewDate?: string;
  comments?: string;
  rejectionReason?: string;
  resubmissionCount: number;
  internalNotes?: Array<{
    id: string;
    authorId: string;
    authorName: string;
    text: string;
    createdAt: string;
  }>;
  reviewHistory: ReviewHistoryItem[];
  transcript?: Array<{ time: number; text: string }>;
};

const ACTION_DONE = {
  start_review: "Review started.",
  approve: "Submission approved. The student is being notified.",
  reject: "Submission rejected. The student is being notified.",
  request_reupload: "New video requested. The student is being notified.",
  hold: "Submission put on hold.",
  escalate: "Submission escalated.",
  note: "Note added.",
} as const;

function AdminSubmissionReviewDetailPage() {
  const { submissionId } = Route.useParams();
  const [sub, setSub] = useState<AdminSubmissionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [comments, setComments] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [acting, setActing] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadDetail = useCallback(async () => {
    const result = await requestJson<{ submission: AdminSubmissionDetail }>(
      `/api/admin/submissions/${encodeURIComponent(submissionId)}`,
    );
    if (result.ok) setSub(result.data.submission);
    setLoadError(result.ok ? null : result.error);
    setLoading(false);
  }, [submissionId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const performReviewAction = async (
    action:
      "start_review" | "approve" | "reject" | "request_reupload" | "hold" | "escalate" | "note",
  ) => {
    if (action === "reject" && !rejectionReason.trim() && !comments.trim()) {
      toast.error("Please provide a clear rejection reason before rejecting.");
      return;
    }
    if (action === "request_reupload" && !comments.trim()) {
      toast.error("Please specify what the candidate must fix before requesting re-upload.");
      return;
    }
    if (action === "note" && !internalNote.trim()) {
      toast.error("Enter an internal note before saving.");
      return;
    }

    setActing(true);
    const result = await requestJson(
      `/api/admin/submissions/${encodeURIComponent(submissionId)}/review`,
      {
        method: "POST",
        body: {
          action,
          ...(action === "note" ? {} : { comments: comments.trim() || undefined }),
          ...(action === "reject" ? { rejectionReason: rejectionReason.trim() || undefined } : {}),
          ...(action === "note" ? { internalNote: internalNote.trim() } : {}),
        },
      },
    );
    setActing(false);
    if (!result.ok) {
      toast.error(result.error);
      if (result.status === 409) void loadDetail();
      return;
    }
    toast.success(ACTION_DONE[action]);
    if (action === "note") setInternalNote("");
    else {
      setComments("");
      setRejectionReason("");
    }
    await loadDetail();
  };

  const retryCmsSync = async () => {
    setActing(true);
    const result = await requestJson(
      `/api/admin/submissions/${encodeURIComponent(submissionId)}/cms-sync`,
      { method: "POST" },
    );
    setActing(false);
    if (result.ok) toast.success("Published to the CMS.");
    else toast.error(result.error);
    await loadDetail();
  };

  if (loading) return <LoadingPanel label="Loading submission…" />;
  if (!sub) {
    return (
      <Notice onRetry={() => void loadDetail()}>{loadError ?? "Submission not found."}</Notice>
    );
  }
  const decided = ["Approved", "Rejected", "Reupload Required"].includes(sub.reviewStatus);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/admin/reviews"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Review Queue
        </Link>
        <StatusBadge status={sub.reviewStatus} />
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Video Player + Transcript */}
        <div className="lg:col-span-7 space-y-5">
          <div className="overflow-hidden rounded-3xl bg-black aspect-video shadow-lg">
            <video
              ref={videoRef}
              src={sub.playbackUrl}
              controls
              playsInline
              className="h-full w-full object-contain"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-xl font-bold text-slate-900">{sub.title}</h1>
                <p className="mt-1 text-xs text-slate-600">
                  File: {sub.fileName} · {formatDuration(sub.durationSec)} ·{" "}
                  {(sub.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB · Uploaded{" "}
                  {new Date(sub.uploadTimestamp).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void videoRef.current?.requestFullscreen?.().catch(() => {})}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fullscreen
              </button>
            </div>

            {sub.description && (
              <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">{sub.description}</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <span className="font-semibold text-slate-700">WordPress page: </span>
                <CmsLink url={sub.cmsEntryId ? sub.cmsUrl : undefined} status={sub.cmsSyncStatus} />
                {sub.cmsSyncError && (
                  <p className="mt-1 break-words text-amber-900">{sub.cmsSyncError}</p>
                )}
              </div>
              <button
                type="button"
                disabled={acting}
                onClick={retryCmsSync}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <RefreshCw className="h-3 w-3" />
                Sync CMS
              </button>
            </div>
          </div>

          {sub.transcript && sub.transcript.length > 0 && (
            <details className="rounded-2xl border border-slate-200 bg-white p-5">
              <summary className="cursor-pointer text-sm font-bold text-slate-900">
                Transcript
              </summary>
              <ol className="mt-3 max-h-64 space-y-1.5 overflow-y-auto text-xs text-slate-700">
                {sub.transcript.map((segment, index) => (
                  <li key={index} className="flex gap-3">
                    <span className="font-mono text-slate-600">{formatDuration(segment.time)}</span>
                    {segment.text}
                  </li>
                ))}
              </ol>
            </details>
          )}

          {/* Review History */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Audit &amp; Review Timeline</h2>
            <div className="space-y-2.5">
              {sub.reviewHistory.map((h) => (
                <div
                  key={h.id}
                  className="flex items-start justify-between gap-2 border-l-2 border-indigo-200 pl-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {h.action === "note"
                        ? "Internal note"
                        : h.previousStatus === h.newStatus
                          ? statusLabel(h.newStatus)
                          : `${statusLabel(h.previousStatus)} → ${statusLabel(h.newStatus)}`}{" "}
                      <span className="font-normal text-slate-600">by {h.reviewerName}</span>
                    </p>
                    {h.rejectionReason && (
                      <p className="mt-0.5 text-slate-600">Reason: {h.rejectionReason}</p>
                    )}
                    {h.comments && <p className="mt-0.5 text-slate-600">{h.comments}</p>}
                  </div>
                  <span className="text-[11px] text-slate-600 shrink-0">
                    {new Date(h.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Student Card + Review Controls + Internal Notes */}
        <div className="lg:col-span-5 space-y-5">
          {/* Student Details */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Candidate Details
            </h2>
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-2 text-slate-900 font-semibold">
                <User className="h-4 w-4 text-slate-600" />
                {sub.studentName}
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Hash className="h-4 w-4 text-slate-600" />
                {sub.year && sub.semester ? `${sub.year} · ${sub.semester} · ` : ""}
                Ref #{sub.applicationNumber} · Resubmissions: {sub.resubmissionCount}
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Mail className="h-4 w-4 text-slate-600" />
                {sub.studentEmail}
              </div>
              <div className="flex items-center gap-2 text-slate-700">
                <Phone className="h-4 w-4 text-slate-600" />
                {sub.studentPhone || "Not provided"}
              </div>
            </div>
          </div>

          {/* Review Action Studio */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Review Actions
            </h2>

            <div>
              <label
                htmlFor="review-comments"
                className="block text-xs font-semibold text-slate-700"
              >
                Feedback for the student
              </label>
              <textarea
                id="review-comments"
                maxLength={5000}
                rows={3}
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                placeholder="Required when you request a new video"
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="review-rejection"
                className="block text-xs font-semibold text-slate-700"
              >
                Reason, if you reject it
              </label>
              <input
                id="review-rejection"
                maxLength={2000}
                type="text"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="e.g. the audio is unclear or the wrong topic was covered"
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-rose-500"
              />
            </div>

            {decided && (
              <p className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                This submission is already decided. Choose “In Review” to reopen it first.
              </p>
            )}
            <div className="grid grid-cols-2 gap-2 [&>button:disabled]:cursor-not-allowed [&>button:disabled]:opacity-50">
              <button
                type="button"
                disabled={acting || sub.reviewStatus === "In Review"}
                onClick={() => void performReviewAction("start_review")}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
              >
                <Play className="h-3.5 w-3.5" />
                In Review
              </button>
              <button
                type="button"
                disabled={acting || decided}
                onClick={() => void performReviewAction("approve")}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve
              </button>
              <button
                type="button"
                disabled={acting || decided}
                onClick={() => void performReviewAction("request_reupload")}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-700 px-3 py-2.5 text-xs font-semibold text-white hover:bg-amber-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Request Re-upload
              </button>
              <button
                type="button"
                disabled={acting || decided}
                onClick={() => void performReviewAction("reject")}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject
              </button>
              <button
                type="button"
                disabled={acting || decided}
                onClick={() => void performReviewAction("hold")}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <PauseCircle className="h-3.5 w-3.5" />
                Hold Review
              </button>
              <button
                type="button"
                disabled={acting || decided}
                onClick={() => void performReviewAction("escalate")}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-700 hover:bg-purple-100"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Escalate
              </button>
            </div>
          </div>

          {/* Internal Notes (Never shown to students) */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Internal Reviewer Notes
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                <AlertTriangle className="h-3 w-3" />
                Staff Only
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                aria-label="Internal note"
                maxLength={5000}
                value={internalNote}
                onChange={(e) => setInternalNote(e.target.value)}
                placeholder="Add a private evaluation note…"
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                disabled={acting}
                onClick={() => void performReviewAction("note")}
                className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            {!sub.internalNotes || sub.internalNotes.length === 0 ? (
              <p className="text-xs text-slate-600">No internal notes recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {sub.internalNotes.map((n) => (
                  <div key={n.id} className="rounded-xl bg-amber-50/70 p-2.5 text-xs">
                    <p className="font-semibold text-slate-900">
                      {n.authorName}{" "}
                      <span className="font-normal text-slate-600">
                        · {new Date(n.createdAt).toLocaleString()}
                      </span>
                    </p>
                    <p className="mt-0.5 text-slate-700">{n.text}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
