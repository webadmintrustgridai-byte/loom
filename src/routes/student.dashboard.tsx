import { Link, createFileRoute } from "@tanstack/react-router";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileVideo2,
  RefreshCw,
  Upload,
  Video,
  XCircle,
} from "lucide-react";
import { useStudentStore, type StudentSubmissionStatus } from "../lib/student-store";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/student/dashboard")({
  head: () => ({
    meta: [{ title: "Student Dashboard — TRUSTGRID" }],
  }),
  component: StudentDashboardPage,
});

function statusBadgeClass(status: StudentSubmissionStatus) {
  switch (status) {
    case "Approved":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "Rejected":
      return "bg-rose-50 text-rose-700 border-rose-200";
    case "Reupload Required":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "In Review":
      return "bg-blue-50 text-blue-700 border-blue-200";
    case "On Hold":
    case "Escalated":
      return "bg-purple-50 text-purple-700 border-purple-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

function StudentDashboardPage() {
  const { user, submissions, reuploadRequests, assignments, loadingData } = useStudentStore();

  const approvedCount = submissions.filter((s) => s.reviewStatus === "Approved").length;
  const pendingCount = submissions.filter((s) =>
    ["Submitted", "Pending Review", "In Review", "On Hold", "Escalated"].includes(s.reviewStatus),
  ).length;

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <section className="rounded-3xl bg-gradient-to-br from-indigo-600 via-indigo-700 to-slate-900 p-6 sm:p-8 text-white shadow-lg">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div>
            <span className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
              {user?.year && user?.semester
                ? `${user.year} · ${user.semester}`
                : user?.applicationNumber || "Student Session"}
            </span>
            <h1 className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight">
              Hello, {user?.name || "Student"}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-indigo-100">
              Record webcam/screen assessments or upload existing videos directly to our review
              workflow. Track CMS link status and reviewer feedback in real time.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/student/record"
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50 transition-colors"
            >
              <Video className="h-4 w-4" />
              Record Video
            </Link>
            <Link
              to="/student/upload"
              className="inline-flex items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/20 transition-colors"
            >
              <Upload className="h-4 w-4" />
              Upload Video
            </Link>
          </div>
        </div>
      </section>

      {/* Summary Cards */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wide">Total Submitted</span>
            <FileVideo2 className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{submissions.length}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wide">In Review</span>
            <Clock className="h-4 w-4 text-blue-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{pendingCount}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wide">Approved</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{approvedCount}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wide">
              Re-upload Requests
            </span>
            <RefreshCw className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{reuploadRequests.length}</p>
        </div>
      </section>

      {/* Action Required: Re-upload Requests */}
      {reuploadRequests.length > 0 && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5 space-y-3">
          <div className="flex items-center gap-2 text-amber-900">
            <RefreshCw className="h-5 w-5" />
            <h2 className="text-base font-bold">Action Required: Re-upload Requested</h2>
          </div>
          <div className="space-y-3">
            {reuploadRequests.map((item) => (
              <div
                key={item.submissionId}
                className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">{item.title}</p>
                  {item.comments && (
                    <p className="mt-1 text-xs text-slate-700">
                      <strong>Reviewer Feedback:</strong> {item.comments}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-slate-500">
                    Resubmissions so far: {item.resubmissionCount}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to="/student/record"
                    search={{ resubmit: item.submissionId }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    <Video className="h-3.5 w-3.5" />
                    Re-record Video
                  </Link>
                  <Link
                    to="/student/upload"
                    search={{ resubmit: item.submissionId }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload New File
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Screening Assignments */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Screening Assignments</h2>
            <p className="text-xs text-slate-500">
              Complete each assignment up to 4 minutes using webcam, screen, or upload.
            </p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {assignments.map((assignment) => {
            const matched = submissions.find((s) => s.assignmentId === assignment.id);
            return (
              <div
                key={assignment.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700">
                      Assignment {assignment.number} · {assignment.shortTitle}
                    </span>
                    {matched ? (
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                          matched.reviewStatus,
                        )}`}
                      >
                        {matched.reviewStatus}
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-slate-400">Not Submitted</span>
                    )}
                  </div>
                  <h3 className="mt-2.5 text-base font-bold text-slate-900">{assignment.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{assignment.prompt}</p>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <span className="text-[11px] font-medium text-slate-500">
                    Max {Math.round(assignment.maxDurationSec / 60)} min
                  </span>
                  <div className="flex gap-2">
                    {matched ? (
                      <Link
                        to="/student/submissions/$submissionId"
                        params={{ submissionId: matched.submissionId }}
                        className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        View Submission
                      </Link>
                    ) : null}
                    <Link
                      to="/student/assignments/$assignmentId/record"
                      params={{ assignmentId: assignment.id }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                    >
                      <Video className="h-3.5 w-3.5" />
                      {matched ? "Re-record" : "Record"}
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Recent Submissions */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Recent Submissions</h2>
            <p className="text-xs text-slate-500">
              Latest submission status, CMS links, and reviewer feedback.
            </p>
          </div>
          <Link
            to="/student/submissions"
            className="text-xs font-semibold text-indigo-600 hover:underline"
          >
            View all ({submissions.length})
          </Link>
        </div>

        {loadingData ? (
          <p className="py-8 text-center text-sm text-slate-500">Loading submissions...</p>
        ) : submissions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center">
            <FileVideo2 className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-2 text-sm font-semibold text-slate-800">No submissions yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Record a new video or upload an existing MP4, MOV, AVI, or WEBM file.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {submissions.slice(0, 6).map((item) => (
              <div
                key={item.submissionId}
                className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to="/student/submissions/$submissionId"
                      params={{ submissionId: item.submissionId }}
                      className="text-sm font-bold text-slate-900 hover:text-indigo-600 truncate"
                    >
                      {item.title}
                    </Link>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                        item.reviewStatus,
                      )}`}
                    >
                      {item.reviewStatus}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatDuration(item.durationSec)} · Uploaded{" "}
                    {new Date(item.uploadTimestamp).toLocaleString()}
                    {item.reviewerName ? ` · Reviewer: ${item.reviewerName}` : ""}
                  </p>
                  {item.rejectionReason && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-rose-700">
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                      Reason: {item.rejectionReason}
                    </p>
                  )}
                  {item.comments && !item.rejectionReason && (
                    <p className="mt-1 text-xs text-slate-700">Feedback: {item.comments}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {item.cmsUrl && (
                    <a
                      href={item.cmsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      CMS Link
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <Link
                    to="/student/submissions/$submissionId"
                    params={{ submissionId: item.submissionId }}
                    className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Details
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
