import { useEffect, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  CheckCircle2,
  Clock,
  Code2,
  Compass,
  FileVideo2,
  Globe2,
  RefreshCw,
  ShieldAlert,
  Upload,
  UserCheck,
  Video,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/csrf-fetch";
import { useStudentStore } from "../lib/student-store";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/student/dashboard")({
  head: () => ({
    meta: [{ title: "Student Assessment Dashboard — TRUSTGRID" }],
  }),
  component: StudentDashboardPage,
});

type AssessmentStatus = "To Do" | "Recording" | "Uploading" | "Completed" | "Failed";

const TOPIC_ICONS = [UserCheck, Code2, ShieldAlert, Compass, Globe2];

function statusBadgeClass(status: AssessmentStatus) {
  switch (status) {
    case "Completed":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "Failed":
      return "bg-rose-50 text-rose-700 border-rose-200";
    case "Uploading":
      return "bg-orange-50 text-orange-800 border-orange-200";
    case "Recording":
      return "bg-blue-50 text-blue-700 border-blue-200";
    case "To Do":
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

function StudentDashboardPage() {
  const { user, submissions, reuploadRequests, assignments, loadingData, refreshSubmissions } =
    useStudentStore();
  const [recordingAssignmentId, setRecordingAssignmentId] = useState<string | null>(null);
  const [retryingSubmissionId, setRetryingSubmissionId] = useState<string | null>(null);
  const [revealedQuestions, setRevealedQuestions] = useState<string[]>([]);

  useEffect(() => {
    setRecordingAssignmentId(window.sessionStorage.getItem("assessment-recording"));
  }, []);

  const assessmentSubmissions = assignments.map((assignment) =>
    submissions.find((submission) => submission.assignmentId === assignment.id),
  );
  const completedCount = assessmentSubmissions.filter(
    (submission) => submission?.cmsSyncStatus === "synced" && Boolean(submission.cmsMediaId),
  ).length;
  const failedCount = assessmentSubmissions.filter(
    (submission) =>
      submission &&
      (submission.cmsSyncStatus === "failed" ||
        submission.cmsSyncStatus === "not_configured" ||
        (submission.cmsSyncStatus === "synced" && !submission.cmsMediaId)),
  ).length;
  const pendingCount = assignments.length - completedCount;
  const completionPercentage = Math.round((completedCount / assignments.length) * 100);
  const totalRecordingDuration = assessmentSubmissions.reduce(
    (total, submission) => total + (submission?.durationSec || 0),
    0,
  );

  const getAssessmentStatus = (
    assignmentId: string,
    submission: (typeof submissions)[number] | undefined,
  ): AssessmentStatus => {
    if (submission?.cmsSyncStatus === "synced" && submission.cmsMediaId) return "Completed";
    if (
      submission &&
      (submission.cmsSyncStatus === "failed" ||
        submission.cmsSyncStatus === "not_configured" ||
        (submission.cmsSyncStatus === "synced" && !submission.cmsMediaId))
    ) {
      return "Failed";
    }
    if (submission?.cmsSyncStatus === "pending") return "Uploading";
    if (recordingAssignmentId === assignmentId) return "Recording";
    return "To Do";
  };

  const retryUpload = async (submissionId: string) => {
    setRetryingSubmissionId(submissionId);
    try {
      const response = await apiFetch(
        `/api/student/submissions/${encodeURIComponent(submissionId)}/cms-sync`,
        { method: "POST" },
      );
      const result = (await response.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };
      if (!response.ok || !result.success) {
        toast.error(result.error || "Upload retry failed.");
        return;
      }
      toast.success("Video uploaded successfully.");
      await refreshSubmissions();
    } catch {
      toast.error("Network error while retrying upload.");
    } finally {
      setRetryingSubmissionId(null);
    }
  };

  const nextPendingAssignment = assignments.find((assignment, index) => {
    const sub = assessmentSubmissions[index];
    return !(sub?.cmsSyncStatus === "synced" && Boolean(sub.cmsMediaId));
  });

  const currentDateLabel = new Date().toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  return (
    <div className="space-y-6">
      {/* Student Profile & Assessment Progress Header */}
      <section className="rounded-3xl bg-gradient-to-br from-indigo-600 via-indigo-700 to-slate-900 p-6 text-white shadow-lg sm:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div>
            <span className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
              Five-Video Student Assessment · {currentDateLabel}
            </span>
            <h1 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
              Hello, {user?.name || "Student"}
            </h1>
            <p className="mt-1.5 text-sm text-indigo-100">
              Phone: {user?.phone || "Not set"} · Total Videos Required: {assignments.length} ·
              Completed Videos: {completedCount} · Pending Videos: {pendingCount}
            </p>
            {nextPendingAssignment && (
              <div className="mt-4 flex flex-wrap gap-2.5">
                <Link
                  to="/student/assignments/$assignmentId/record"
                  params={{ assignmentId: nextPendingAssignment.id }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-bold text-indigo-700 shadow-xs transition-colors hover:bg-indigo-50"
                >
                  <Video className="h-3.5 w-3.5" />
                  Continue: Video {nextPendingAssignment.number}
                </Link>
                <Link
                  to="/student/upload"
                  search={{ assignmentId: nextPendingAssignment.id }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload File
                </Link>
              </div>
            )}
          </div>
          <div className="min-w-60 rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Overall Completion</span>
              <span>{completionPercentage}%</span>
            </div>
            <div
              className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/20"
              role="progressbar"
              aria-valuenow={completionPercentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Overall assessment completion percentage"
            >
              <div
                className="h-full rounded-full bg-emerald-300 transition-all"
                style={{ width: `${completionPercentage}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-indigo-100">
              {completedCount} of {assignments.length} mandatory videos completed
            </p>
          </div>
        </div>
      </section>

      {/* Progress Statistics Grid */}
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-colors hover:border-indigo-200">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-semibold uppercase tracking-wide">
              Total Assessments
            </span>
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
              <FileVideo2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{assignments.length}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-colors hover:border-emerald-200">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-semibold uppercase tracking-wide">
              Completed Assessments
            </span>
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{completedCount}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-colors hover:border-slate-300">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-semibold uppercase tracking-wide">
              Pending Assessments
            </span>
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-100 text-slate-600">
              <Clock className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{pendingCount}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-colors hover:border-rose-200">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-semibold uppercase tracking-wide">
              Failed Uploads
            </span>
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-rose-50 text-rose-600">
              <XCircle className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{failedCount}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-colors hover:border-indigo-200">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-semibold uppercase tracking-wide">
              Total Recording Duration
            </span>
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-indigo-50 text-indigo-600">
              <Clock className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {formatDuration(totalRecordingDuration)}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition-colors hover:border-emerald-200">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[11px] font-semibold uppercase tracking-wide">
              Overall Completion
            </span>
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{completionPercentage}%</p>
        </div>
      </section>

      {completedCount === assignments.length && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-sm font-semibold text-emerald-900">
          Congratulations! You have successfully completed all five video assessments.
        </div>
      )}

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
                      <strong>Reviewer Notes:</strong> {item.comments}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-slate-500">
                    Resubmissions so far: {item.resubmissionCount}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to="/student/record"
                    search={{
                      resubmit: item.submissionId,
                      ...(item.assignmentId ? { assignmentId: item.assignmentId } : {}),
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    <Video className="h-3.5 w-3.5" />
                    Re-record Video
                  </Link>
                  <Link
                    to="/student/upload"
                    search={{
                      resubmit: item.submissionId,
                      ...(item.assignmentId ? { assignmentId: item.assignmentId } : {}),
                    }}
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

      {/* JIRA-Style Five Video Assessments To-Do List */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Assessment Video Checklist</h2>
            <p className="text-xs text-slate-500">
              Complete all five 2–3 minute video assessments.
            </p>
          </div>
          {loadingData && <span className="text-xs text-slate-500">Syncing status...</span>}
        </div>

        <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xs">
          {assignments.map((assignment, index) => {
            const matched = submissions.find((s) => s.assignmentId === assignment.id);
            const status = getAssessmentStatus(assignment.id, matched);
            const questionsVisible = revealedQuestions.includes(assignment.id);
            const TopicIcon = TOPIC_ICONS[index] || Video;
            return (
              <article
                key={assignment.id}
                className="border-b border-slate-100 p-4 transition-colors last:border-b-0 hover:bg-slate-50/40 sm:p-5"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${
                        status === "Completed"
                          ? "bg-emerald-50 text-emerald-600"
                          : status === "Failed"
                            ? "bg-rose-50 text-rose-600"
                            : "bg-indigo-50 text-indigo-700"
                      }`}
                    >
                      <TopicIcon className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700">
                          Video {assignment.number}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900">{assignment.title}</h3>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(status)}`}
                        >
                          {status}
                        </span>
                        {matched && (
                          <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                            {matched.reviewStatus}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        <strong>Focus:</strong> {assignment.focus}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-500">
                        <span>Recommended duration: 2–3 minutes</span>
                        {matched && (
                          <span>
                            Captured: {formatDuration(matched.durationSec)} (
                            {matched.submissionMethod === "recorded" ? "Recorded" : "Uploaded"})
                          </span>
                        )}
                        <span>
                          Submission Date:{" "}
                          {matched
                            ? new Date(matched.uploadTimestamp).toLocaleString()
                            : "Not submitted yet"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedQuestions((current) =>
                          questionsVisible
                            ? current.filter((id) => id !== assignment.id)
                            : [...current, assignment.id],
                        )
                      }
                      className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {questionsVisible ? "Hide Questions" : "View Questions"}
                    </button>

                    {matched ? (
                      <Link
                        to="/student/submissions/$submissionId"
                        params={{ submissionId: matched.submissionId }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <FileVideo2 className="h-3.5 w-3.5" />
                        Preview Video
                      </Link>
                    ) : (
                      <button
                        type="button"
                        disabled
                        title="Record or upload a video first to preview"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-400 cursor-not-allowed"
                      >
                        <FileVideo2 className="h-3.5 w-3.5" />
                        Preview Video
                      </button>
                    )}

                    {status === "Failed" && matched ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void retryUpload(matched.submissionId)}
                          disabled={retryingSubmissionId === matched.submissionId}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {retryingSubmissionId === matched.submissionId
                            ? "Retrying..."
                            : "Retry Upload"}
                        </button>
                        <Link
                          to="/student/record"
                          search={{ resubmit: matched.submissionId, assignmentId: assignment.id }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          <Video className="h-3.5 w-3.5" />
                          Record Video
                        </Link>
                        <Link
                          to="/student/upload"
                          search={{ resubmit: matched.submissionId, assignmentId: assignment.id }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Upload Video
                        </Link>
                      </>
                    ) : !matched ? (
                      <>
                        <Link
                          to="/student/assignments/$assignmentId/record"
                          params={{ assignmentId: assignment.id }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                        >
                          <Video className="h-3.5 w-3.5" />
                          Record Video
                        </Link>
                        <Link
                          to="/student/upload"
                          search={{ assignmentId: assignment.id }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Upload Video
                        </Link>
                      </>
                    ) : null}
                  </div>
                </div>

                {questionsVisible && (
                  <div className="mt-4 rounded-2xl bg-slate-50 p-4">
                    <p className="mb-3 text-xs leading-relaxed text-slate-600">
                      {assignment.prompt}
                    </p>
                    <div className="grid gap-3 md:grid-cols-3">
                      {assignment.sections.map((section) => (
                        <div
                          key={section.title}
                          className="rounded-xl border border-slate-200 bg-white p-3"
                        >
                          <p className="text-xs font-bold text-slate-900">{section.title}</p>
                          <p className="mt-1 text-[11px] font-semibold text-indigo-700">
                            {section.durationLabel}
                          </p>
                          <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-slate-600">
                            {section.points.map((point) => (
                              <li key={point}>{point}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
