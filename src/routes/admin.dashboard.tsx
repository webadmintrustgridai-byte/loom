import { useEffect, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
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
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/admin/dashboard")({
  head: () => ({
    meta: [{ title: "Super Admin Dashboard — TRUSTGRID" }],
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
  recentSubmissions: Array<{
    submissionId: string;
    title: string;
    studentName: string;
    studentEmail: string;
    studentPhone?: string;
    year?: string;
    semester?: string;
    applicationNumber: string;
    reviewStatus: string;
    cmsUrl?: string;
    cmsSyncStatus: string;
    durationSec: number;
    uploadTimestamp: string;
    resubmissionCount: number;
  }>;
};

const DASHBOARD_STATUS_FILTERS = [
  "",
  "Submitted",
  "Pending Review",
  "In Review",
  "Approved",
  "Reupload Required",
  "Rejected",
  "On Hold",
  "Escalated",
] as const;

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
    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-500">
      <Minus className="h-3 w-3" />
      {card.label}
    </span>
  );
}

function AdminDashboardPage() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [filteredRows, setFilteredRows] = useState<DashboardPayload["recentSubmissions"] | null>(
    null,
  );
  const [filtering, setFiltering] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/dashboard", { credentials: "include" });
        if (!active) return;
        if (res.ok) {
          setData((await res.json()) as DashboardPayload);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const hasFilter = Boolean(search.trim() || statusFilter);
    if (!hasFilter) {
      setFilteredRows(null);
      setFiltering(false);
      return;
    }

    let active = true;
    const timer = window.setTimeout(async () => {
      setFiltering(true);
      try {
        const qs = new URLSearchParams();
        if (search.trim()) qs.set("search", search.trim());
        if (statusFilter) qs.set("status", statusFilter);
        const res = await fetch(`/api/admin/submissions?${qs.toString()}`, {
          credentials: "include",
        });
        if (!active) return;
        if (res.ok) {
          const payload = (await res.json()) as {
            submissions?: DashboardPayload["recentSubmissions"];
          };
          setFilteredRows((payload.submissions || []).slice(0, 25));
        }
      } finally {
        if (active) setFiltering(false);
      }
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, statusFilter]);

  const activeRows = filteredRows !== null ? filteredRows : data?.recentSubmissions || [];
  const hasActiveFilter = Boolean(search.trim() || statusFilter);

  if (loading || !data) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
        Loading Review Command Center...
      </div>
    );
  }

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
      accent: "text-amber-600 bg-amber-50",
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
      accent: "text-emerald-600 bg-emerald-50",
    },
    {
      title: "Rejected Videos",
      card: data.cards.rejectedVideos,
      icon: XCircle,
      display: String(data.cards.rejectedVideos.value),
      accent: "text-rose-600 bg-rose-50",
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
          ? formatDuration(data.cards.averageReviewTimeSec.value)
          : "0:00",
      accent: "text-violet-600 bg-violet-50",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Review Operations Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live queue velocity, CMS synchronization health, and reviewer turnaround metrics.
          </p>
        </div>
        <div className="flex gap-2">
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
                <span className="text-xs font-semibold text-slate-500">{item.title}</span>
                <div className={`grid h-8 w-8 place-items-center rounded-xl ${item.accent}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <p className="text-3xl font-bold tracking-tight text-slate-900">{item.display}</p>
              <TrendIndicator card={item.card} />
            </div>
          );
        })}
      </section>

      {/* CMS Sync Status Strip */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-emerald-800">CMS Links Generated</p>
            <p className="text-2xl font-bold text-emerald-900">{data.cmsSummary.synced}</p>
          </div>
          <CheckCircle2 className="h-6 w-6 text-emerald-600" />
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-amber-800">CMS Sync Pending</p>
            <p className="text-2xl font-bold text-amber-900">{data.cmsSummary.pending}</p>
          </div>
          <Clock className="h-6 w-6 text-amber-600" />
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-rose-800">Failed Synchronizations</p>
            <p className="text-2xl font-bold text-rose-900">{data.cmsSummary.failed}</p>
          </div>
          <XCircle className="h-6 w-6 text-rose-600" />
        </div>
      </section>

      {/* Live Submission Tracking, Search & Status Filters */}
      <section className="rounded-3xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="space-y-3 border-b border-slate-100 px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {hasActiveFilter ? "Filtered Submissions" : "Latest Submissions"}
              </h2>
              <p className="text-xs text-slate-500">
                Search by student name, email, year/semester, reference #, or CMS link, or filter by
                review status.
              </p>
            </div>
            <Link
              to="/admin/reviews"
              className="text-xs font-semibold text-indigo-600 hover:underline"
            >
              Open Full Review Queue &amp; Advanced Filters
            </Link>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search student, email, year/semester, ref #, submission ID, or CMS URL..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white"
              />
            </div>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("");
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {DASHBOARD_STATUS_FILTERS.map((st) => {
              const selected = statusFilter === st;
              return (
                <button
                  key={st || "all"}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    selected
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {st || "All Statuses"}
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3 font-semibold">Student</th>
                <th className="px-5 py-3 font-semibold">Class / Ref #</th>
                <th className="px-5 py-3 font-semibold">Submission</th>
                <th className="px-5 py-3 font-semibold">Status</th>
                <th className="px-5 py-3 font-semibold">CMS Link</th>
                <th className="px-5 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtering ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    Searching submissions...
                  </td>
                </tr>
              ) : (
                activeRows.map((item) => (
                  <tr key={item.submissionId} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{item.studentName}</p>
                      <p className="text-[11px] text-slate-500">{item.studentEmail}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-800">
                        {item.year || "—"} · {item.semester || "—"}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {item.applicationNumber}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900">{item.title}</p>
                      <p className="text-[11px] text-slate-500">
                        {formatDuration(item.durationSec)} ·{" "}
                        {new Date(item.uploadTimestamp).toLocaleDateString()}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-800">
                        {item.reviewStatus}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      {item.cmsUrl ? (
                        <a
                          href={item.cmsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
                        >
                          Open
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-slate-400">{item.cmsSyncStatus}</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Link
                        to="/admin/reviews/$submissionId"
                        params={{ submissionId: item.submissionId }}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                      >
                        Review
                      </Link>
                    </td>
                  </tr>
                ))
              )}
              {!filtering && activeRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    {hasActiveFilter
                      ? "No submissions match your search or status filter."
                      : "No student submissions received yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
