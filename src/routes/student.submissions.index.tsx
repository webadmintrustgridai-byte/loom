import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { FileVideo2, RefreshCw, Search, Upload, Video } from "lucide-react";
import { LoadingPanel, Notice } from "../components/feedback";
import { useStudentStore, type StudentSubmissionStatus } from "../lib/student-store";
import { statusLabel } from "../lib/utils";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/student/submissions/")({
  head: () => ({
    meta: [{ title: "My Submissions — TRUSTGRID Student Portal" }],
  }),
  component: StudentSubmissionsPage,
});

const STATUS_TABS: Array<"All" | StudentSubmissionStatus> = [
  "All",
  "Submitted",
  "Pending Review",
  "In Review",
  "Reupload Required",
  "Approved",
  "Rejected",
  "On Hold",
  "Escalated",
];

function badgeStyle(status: StudentSubmissionStatus) {
  switch (status) {
    case "Approved":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "Rejected":
      return "bg-rose-50 text-rose-700 border-rose-200";
    case "Reupload Required":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "In Review":
      return "bg-blue-50 text-blue-700 border-blue-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

function StudentSubmissionsPage() {
  const { assignments, submissions, loadingData, dataError, refreshSubmissions } = useStudentStore();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | StudentSubmissionStatus>("All");
  const [refreshing, setRefreshing] = useState(false);

  const assignmentNumberById = useMemo(
    () => new Map<string, number>(assignments.map((a) => [a.id as string, a.number])),
    [assignments],
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshSubmissions();
    setRefreshing(false);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return submissions.filter((s) => {
      if (statusFilter !== "All" && s.reviewStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.submissionId.toLowerCase().includes(q) ||
        s.applicationNumber.toLowerCase().includes(q) ||
        (s.comments || "").toLowerCase().includes(q)
      );
    });
  }, [submissions, search, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            My Assessment Submissions
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track your submission status, verification progress, and preview your five assessment
            videos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={refreshing || loadingData}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <Link
            to="/student/dashboard"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Video className="h-3.5 w-3.5" />
            Assessment Dashboard
          </Link>
          <Link
            to="/student/upload"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Video
          </Link>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3 shadow-xs">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600" />
          <input
            type="search"
            aria-label="Search your submissions"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by submission title, ID, application number, or feedback…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2.5 pl-10 pr-4 text-sm outline-none focus:border-indigo-500 focus:bg-white"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={statusFilter === tab}
              onClick={() => setStatusFilter(tab)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                statusFilter === tab
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {statusLabel(tab)}
            </button>
          ))}
        </div>
      </div>

      {dataError && <Notice onRetry={() => void refreshSubmissions()}>{dataError}</Notice>}
      {loadingData && submissions.length === 0 ? (
        <LoadingPanel label="Loading submissions…" />
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-200 bg-white p-12 text-center">
          <FileVideo2 className="mx-auto h-9 w-9 text-slate-600" />
          <p className="mt-3 text-sm font-bold text-slate-900">
            {submissions.length === 0 ? "You have not submitted a video yet" : "Nothing matches"}
          </p>
          <p className="mt-1 text-xs text-slate-600">
            {submissions.length === 0
              ? "Choose a topic on your dashboard to record or upload your first video."
              : "Try a different search or status."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => {
            const topicNumber = item.assignmentId
              ? assignmentNumberById.get(item.assignmentId)
              : undefined;
            return (
              <div
                key={item.submissionId}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      {topicNumber && (
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-bold text-indigo-700">
                          Video {topicNumber}/5
                        </span>
                      )}
                      <Link
                        to="/student/submissions/$submissionId"
                        params={{ submissionId: item.submissionId }}
                        className="text-base font-bold text-slate-900 hover:text-indigo-600"
                      >
                        {item.title}
                      </Link>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badgeStyle(
                          item.reviewStatus,
                        )}`}
                      >
                        {statusLabel(item.reviewStatus)}
                      </span>
                      {item.resubmissionCount > 0 && (
                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                          Resubmissions: {item.resubmissionCount}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      ID: <code>{item.submissionId}</code> · Submitted{" "}
                      {new Date(item.uploadTimestamp).toLocaleString()} ·{" "}
                      {item.submissionMethod === "recorded" ? "Recorded" : "Uploaded"} ·{" "}
                      {formatDuration(item.durationSec)} ·{" "}
                      {(item.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/student/submissions/$submissionId"
                      params={{ submissionId: item.submissionId }}
                      className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      View submission
                    </Link>
                  </div>
                </div>

                {item.playbackUrl && (
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                    <video
                      src={item.playbackUrl}
                      controls
                      playsInline
                      preload="metadata"
                      aria-label={item.title}
                      className="aspect-video max-h-64 w-full object-contain bg-slate-900/5"
                    />
                  </div>
                )}

              {(item.comments || item.rejectionReason) && (
                <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
                  {item.rejectionReason && (
                    <p className="font-semibold text-rose-700">
                      Rejection Reason: {item.rejectionReason}
                    </p>
                  )}
                  {item.comments && (
                    <p className="mt-0.5">
                      <strong>Reviewer Feedback:</strong> {item.comments}
                    </p>
                  )}
                </div>
              )}

              {item.reviewStatus === "Reupload Required" && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Reviewer requested a replacement video upload.
                  </span>
                  <div className="flex gap-2">
                    <Link
                      to="/student/record"
                      search={{
                        resubmit: item.submissionId,
                        ...(item.assignmentId ? { assignmentId: item.assignmentId } : {}),
                      }}
                      className="rounded-lg bg-amber-700 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800"
                    >
                      Re-record
                    </Link>
                    <Link
                      to="/student/upload"
                      search={{
                        resubmit: item.submissionId,
                        ...(item.assignmentId ? { assignmentId: item.assignmentId } : {}),
                      }}
                      className="rounded-lg border border-amber-300 bg-white px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Upload New File
                    </Link>
                  </div>
                </div>
              )}
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
