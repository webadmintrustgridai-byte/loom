import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileVideo2,
  Hourglass,
  Minus,
  RefreshCw,
  RotateCcw,
  Search,
  Timer,
  XCircle,
} from "lucide-react";
import { DataTable, type Column } from "../components/data-table";
import { LoadingPanel, Notice } from "../components/feedback";
import { CmsLink, StatusBadge } from "../components/status-badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { useAdminStore } from "../lib/admin-store";
import { SCREENING_ASSIGNMENTS } from "../lib/assignments";
import { requestJson } from "../lib/csrf-fetch";
import { formatDuration, formatElapsed } from "../lib/videos";
import type { SubmissionRow } from "./admin.reviews.index";
import { CANDIDATE_CSV_FILENAME } from "../lib/csv";

export const Route = createFileRoute("/admin/dashboard")({
  head: () => ({
    meta: [{ title: "DeepMind – Video Assessment | Admin — TRUSTGRID.AI" }],
  }),
  component: AdminDashboardPage,
});

type TrendCard = {
  value: number;
  delta: number;
  trend: "up" | "down" | "flat";
  label: string;
};

type DashboardPayload = {
  cards: {
    totalVideosSubmitted: TrendCard;
    todaysSubmissions: TrendCard;
    pendingReviews: TrendCard;
    inProgressReviews: TrendCard;
    approvedVideos: TrendCard;
    rejectedVideos: TrendCard;
    resubmissionRequests: TrendCard;
    averageReviewTimeSec: TrendCard;
  };
  cmsSummary: {
    synced: number;
    failed: number;
    pending: number;
  };
  recentSubmissions: SubmissionRow[];
};

type StudentRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  applicationNumber?: string;
  wordpressPageUrl?: string;
  createdAt: string;
  completedCount: number;
  totalAssignments: number;
  overallStatus: string;
  /** Only topics the student has sent a video for. */
  assignments: Partial<
    Record<
      string,
      {
        status: string;
        videoId: string;
        durationSec: number;
        createdAt: string;
        submissionMethod?: "recorded" | "uploaded";
      }
    >
  >;
};

type ProgressPayload = {
  stats: {
    totalStudents: number;
    totalExpectedSubmissions: number;
    completedAssignments: number;
    completedStudents: number;
  };
  students: StudentRow[];
};

function TrendIndicator({ card }: { card: TrendCard }) {
  if (card.trend === "up") {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700">
        <ArrowUpRight className="h-3.5 w-3.5" />
        {card.label}
      </span>
    );
  }
  if (card.trend === "down") {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-rose-700">
        <ArrowDownRight className="h-3.5 w-3.5" />
        {card.label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-600">
      <Minus className="h-3 w-3" />
      {card.label}
    </span>
  );
}

const hasNotStarted = (student: StudentRow) => student.overallStatus === "Pending";
const studentStatus = (student: StudentRow) =>
  hasNotStarted(student) ? "Not Started" : student.overallStatus;

async function downloadCandidateCsvFile(): Promise<void> {
  const response = await fetch("/api/admin/candidates/export-csv", {
    credentials: "include",
  });
  if (!response.ok) {
    throw new Error(`CSV download failed (HTTP ${response.status}).`);
  }
  const csvText = await response.text();
  const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = CANDIDATE_CSV_FILENAME;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(blobUrl);
}

function AdminDashboardPage() {
  const { isSuperAdmin } = useAdminStore();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await requestJson<DashboardPayload>("/api/admin/dashboard");
    if (result.ok) setData(result.data);
    setLoadError(result.ok ? null : result.error);
  }, []);
  const [downloadingCsv, setDownloadingCsv] = useState(false);

  const handleDownloadCandidateCsv = useCallback(async () => {
    setDownloadingCsv(true);
    try {
      await downloadCandidateCsvFile();
    } catch (downloadErr) {
      setLoadError(
        downloadErr instanceof Error ? downloadErr.message : "Could not download candidate CSV.",
      );
    } finally {
      setDownloadingCsv(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) return <Notice onRetry={() => void load()}>{loadError}</Notice>;
  if (!data) return <LoadingPanel label="Loading overview…" />;

  const statCards = [
    {
      title: "Total Videos Submitted",
      card: data.cards.totalVideosSubmitted,
      icon: FileVideo2,
      display: String(data.cards.totalVideosSubmitted.value),
      accent: "text-indigo-600 bg-indigo-50",
    },
    {
      title: "Today's Submissions",
      card: data.cards.todaysSubmissions,
      icon: Clock,
      display: String(data.cards.todaysSubmissions.value),
      accent: "text-blue-600 bg-blue-50",
    },
    {
      title: "Pending Reviews",
      card: data.cards.pendingReviews,
      icon: Hourglass,
      display: String(data.cards.pendingReviews.value),
      accent: "text-amber-700 bg-amber-50",
    },
    {
      title: "In Progress Reviews",
      card: data.cards.inProgressReviews,
      icon: RefreshCw,
      display: String(data.cards.inProgressReviews.value),
      accent: "text-sky-600 bg-sky-50",
    },
    {
      title: "Approved Videos",
      card: data.cards.approvedVideos,
      icon: CheckCircle2,
      display: String(data.cards.approvedVideos.value),
      accent: "text-emerald-700 bg-emerald-50",
    },
    {
      title: "Rejected Videos",
      card: data.cards.rejectedVideos,
      icon: XCircle,
      display: String(data.cards.rejectedVideos.value),
      accent: "text-rose-700 bg-rose-50",
    },
    {
      title: "Resubmission Requests",
      card: data.cards.resubmissionRequests,
      icon: RefreshCw,
      display: String(data.cards.resubmissionRequests.value),
      accent: "text-orange-600 bg-orange-50",
    },
    {
      title: "Average Review Time",
      card: data.cards.averageReviewTimeSec,
      icon: Timer,
      display:
        data.cards.averageReviewTimeSec.value > 0
          ? formatElapsed(data.cards.averageReviewTimeSec.value)
          : "—",
      accent: "text-violet-600 bg-violet-50",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Overview</h1>
          <p className="mt-1 text-sm text-slate-600">
            What has arrived, what is waiting for review, and how far each student is.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadCandidateCsv()}
            disabled={downloadingCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {downloadingCsv ? "Downloading CSV..." : "Download CSV"}
          </button>
          <Link
            to="/admin/reviews"
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Open Review Queue
          </Link>
          <Link
            to="/admin/reports"
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Daily Report
          </Link>
        </div>
      </div>

      {/* 8 Stat Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-600">{item.title}</span>
                <div className={`grid h-8 w-8 place-items-center rounded-xl ${item.accent}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <p
                className={`font-bold tracking-tight text-slate-900 ${item.display.length > 6 ? "text-2xl" : "text-3xl"}`}
              >
                {item.display}
              </p>
              <TrendIndicator card={item.card} />
            </div>
          );
        })}
      </section>

      {isSuperAdmin && <StudentProgress />}

      {/* CMS Sync Status Strip */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-emerald-800">CMS Links Generated</p>
            <p className="text-2xl font-bold text-emerald-900">{data.cmsSummary.synced}</p>
          </div>
          <CheckCircle2 className="h-6 w-6 text-emerald-700" />
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-amber-800">CMS Sync Pending</p>
            <p className="text-2xl font-bold text-amber-900">{data.cmsSummary.pending}</p>
          </div>
          <Clock className="h-6 w-6 text-amber-700" />
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-rose-800">Failed Synchronizations</p>
            <p className="text-2xl font-bold text-rose-900">{data.cmsSummary.failed}</p>
          </div>
          <XCircle className="h-6 w-6 text-rose-700" />
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">Latest submissions</h2>
          <Link
            to="/admin/reviews"
            className="text-xs font-semibold text-indigo-700 hover:underline"
          >
            Open the review queue
          </Link>
        </div>
        {data.recentSubmissions.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
            No student has submitted a video yet.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
            {data.recentSubmissions.map((item) => (
              <li
                key={item.submissionId}
                className="flex flex-col gap-2 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{item.title}</p>
                  <p className="mt-0.5 text-slate-600">
                    {item.studentName} · {formatDuration(item.durationSec)} ·{" "}
                    {new Date(item.uploadTimestamp).toLocaleString()}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <StatusBadge status={item.reviewStatus} />
                  <Link
                    to="/admin/reviews/$submissionId"
                    params={{ submissionId: item.submissionId }}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
                  >
                    Review
                    <span className="sr-only">
                      {" "}
                      {item.title} by {item.studentName}
                    </span>
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Progress of every student across the five topics. Super Admins only, as in the API. */
function StudentProgress() {
  const [summary, setSummary] = useState<ProgressPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [registeredOn, setRegisteredOn] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [downloadingCsv, setDownloadingCsv] = useState(false);

  const handleDownloadCandidateCsv = useCallback(async () => {
    setDownloadingCsv(true);
    try {
      await downloadCandidateCsvFile();
    } catch (downloadErr) {
      setError(
        downloadErr instanceof Error ? downloadErr.message : "Could not download candidate CSV.",
      );
    } finally {
      setDownloadingCsv(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const result = await requestJson<ProgressPayload>("/api/admin/screening-summary");
    if (result.ok) setSummary(result.data);
    setError(result.ok ? null : result.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const columns = useMemo<Column<StudentRow>[]>(
    () => [
      {
        id: "student",
        header: "Student",
        required: true,
        className: "min-w-[220px]",
        value: (student) => student.name,
        cell: (student) => (
          <div className="space-y-0.5">
            <p className="whitespace-nowrap font-semibold text-slate-900">{student.name}</p>
            <p className="whitespace-nowrap text-[11px] text-slate-600">{student.email}</p>
          </div>
        ),
      },
      {
        id: "email",
        header: "Email",
        hiddenByDefault: true,
        value: (student) => student.email,
        cell: (student) => student.email,
      },
      {
        id: "phone",
        header: "Phone",
        className: "whitespace-nowrap tabular-nums text-slate-700",
        value: (student) => student.phone,
        cell: (student) => student.phone || "—",
      },
      {
        id: "application",
        header: "Application number",
        hiddenByDefault: true,
        value: (student) => student.applicationNumber,
        cell: (student) => student.applicationNumber || "—",
      },
      {
        id: "registered",
        header: "Registered",
        className: "whitespace-nowrap tabular-nums text-slate-700",
        value: (student) => student.createdAt,
        cell: (student) => new Date(student.createdAt).toLocaleDateString(),
      },
      ...SCREENING_ASSIGNMENTS.map<Column<StudentRow>>((assignment) => ({
        id: assignment.id,
        header: `Video ${assignment.number}`,
        className: "whitespace-nowrap px-2 text-center",
        value: (student) => student.assignments[assignment.id]?.status ?? "Pending",
        cell: (student) => (
          <StatusBadge status={student.assignments[assignment.id]?.status ?? "Pending"} />
        ),
      })),
      {
        id: "progress",
        header: "Done",
        className: "whitespace-nowrap text-center tabular-nums font-medium text-slate-700",
        value: (student) => student.completedCount,
        cell: (student) => `${student.completedCount} / ${student.totalAssignments}`,
      },
      {
        id: "status",
        header: "Status",
        className: "whitespace-nowrap text-center",
        value: studentStatus,
        cell: (student) => <StatusBadge status={studentStatus(student)} />,
      },
      {
        id: "cms",
        header: "CMS page",
        hiddenByDefault: true,
        value: (student) => student.wordpressPageUrl,
        cell: (student) => <CmsLink url={student.wordpressPageUrl} status="pending" />,
      },
      {
        id: "actions",
        header: "Details",
        required: true,
        className: "whitespace-nowrap text-right",
        cell: (student) => (
          <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <button
              type="button"
              onClick={() => setSelectedId(student.id)}
              className="whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              View
              <span className="sr-only"> {student.name}</span>
            </button>
            <Link
              to="/admin/students/$studentId"
              params={{ studentId: student.id }}
              className="whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              5-Video Page
            </Link>
          </div>
        ),
      },
    ],
    [],
  );

  const students = useMemo(() => summary?.students ?? [], [summary]);
  const shown = useMemo(
    () =>
      students.filter(
        (student) =>
          (!status || studentStatus(student) === status) &&
          (!registeredOn || student.createdAt.slice(0, 10) === registeredOn),
      ),
    [students, status, registeredOn],
  );
  const selected = students.find((student) => student.id === selectedId);
  const expected = summary?.stats.totalExpectedSubmissions ?? 0;
  const completed = summary?.stats.completedAssignments ?? 0;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Student progress</h2>
          <p className="mt-1 text-xs text-slate-600">
            A video counts as completed once WordPress has confirmed it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleDownloadCandidateCsv()}
          disabled={downloadingCsv}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
        >
          <Download className="h-3.5 w-3.5" />
          {downloadingCsv ? "Downloading CSV..." : "Download CSV"}
        </button>
      </div>
      {summary && (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {[
            ["Students", summary.stats.totalStudents],
            ["Not started", students.filter(hasNotStarted).length],
            ["In progress", students.filter((s) => s.overallStatus === "In Progress").length],
            ["Finished all five", summary.stats.completedStudents],
            [
              "Videos completed",
              expected > 0 ? `${Math.round((completed / expected) * 100)}%` : "—",
            ],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-3">
              <dt className="text-[11px] font-semibold text-slate-600">{label}</dt>
              <dd className="mt-1 text-xl font-bold text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <DataTable
        name="Student progress"
        columns={columns}
        rows={shown}
        rowKey={(student) => student.id}
        loading={loading}
        error={error}
        onRetry={() => void load()}
        emptyMessage="No students have registered yet."
        searchPlaceholder="Name, email, phone or application number"
        filtersActive={Boolean(status || registeredOn)}
        onReset={() => {
          setStatus("");
          setRegisteredOn("");
        }}
        initialSort={{ column: "registered", direction: "desc" }}
        filters={
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              aria-label="Progress"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs sm:w-44"
            >
              <option value="">Any progress</option>
              <option>Not Started</option>
              <option>In Progress</option>
              <option>Completed</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              Registered on
              <input
                type="date"
                value={registeredOn}
                onChange={(event) => setRegisteredOn(event.target.value)}
                className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
              />
            </label>
          </div>
        }
      />
      <Dialog open={selected !== undefined} onOpenChange={(open) => !open && setSelectedId(null)}>
        {selected && <StudentDetails student={selected} />}
      </Dialog>
    </section>
  );
}

function StudentDetails({ student }: { student: StudentRow }) {
  return (
    <DialogContent className="max-h-[90dvh] max-w-4xl overflow-y-auto rounded-2xl">
      <div className="pr-8">
        <DialogTitle className="text-xl font-bold text-slate-900">{student.name}</DialogTitle>
        <DialogDescription className="mt-1 break-words text-sm text-slate-600">
          {[student.email, student.phone, student.applicationNumber].filter(Boolean).join(" · ")}
          <br />
          {student.completedCount} of {student.totalAssignments} videos completed, registered{" "}
          {new Date(student.createdAt).toLocaleDateString()}
        </DialogDescription>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <Link
          to="/admin/students/$studentId"
          params={{ studentId: student.id }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-100"
        >
          Open Dedicated 5-Video Page
          <ExternalLink className="h-3 w-3" />
        </Link>
        {student.wordpressPageUrl && (
          <span>
            WordPress page: <CmsLink url={student.wordpressPageUrl} status="pending" />
          </span>
        )}
      </div>
      <ul className="grid gap-4 md:grid-cols-2">
        {SCREENING_ASSIGNMENTS.map((assignment) => {
          const video = student.assignments[assignment.id];
          return (
            <li key={assignment.id} className="space-y-2 rounded-2xl border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Video {assignment.number}: {assignment.title}
                </h3>
                <StatusBadge status={video?.status ?? "Pending"} />
              </div>
              {video ? (
                <>
                  <video
                    src={`/api/videos/${encodeURIComponent(video.videoId)}/playback`}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={`${student.name}, video ${assignment.number}`}
                    className="aspect-video w-full rounded-xl bg-black"
                  />
                  <p className="text-xs text-slate-600">
                    {formatDuration(video.durationSec)} ·{" "}
                    {video.submissionMethod === "recorded" ? "Recorded here" : "Uploaded file"} ·{" "}
                    {new Date(video.createdAt).toLocaleString()}
                  </p>
                  <Link
                    to="/admin/reviews/$submissionId"
                    params={{ submissionId: video.videoId }}
                    className="inline-block rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Review
                  </Link>
                </>
              ) : (
                <p className="text-xs text-slate-600">No video yet.</p>
              )}
            </li>
          );
        })}
      </ul>
    </DialogContent>
  );
}
