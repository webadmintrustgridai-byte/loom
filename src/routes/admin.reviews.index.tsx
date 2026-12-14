import { useCallback, useEffect, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ExternalLink, Filter, RotateCcw, Search } from "lucide-react";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/admin/reviews/")({
  head: () => ({
    meta: [{ title: "Review Queue — TRUSTGRID Admin" }],
  }),
  component: AdminReviewsQueuePage,
});

type AdminSubmissionRow = {
  submissionId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  year?: string;
  semester?: string;
  applicationNumber: string;
  title: string;
  uploadTimestamp: string;
  durationSec: number;
  fileSizeBytes: number;
  cmsUrl?: string;
  cmsSyncStatus: string;
  reviewStatus: string;
  reviewerId?: string;
  reviewerName?: string;
  resubmissionCount: number;
};

type ReviewerOption = {
  id: string;
  name: string;
  email: string;
};

const STATUS_OPTIONS = [
  "",
  "Submitted",
  "Pending Review",
  "In Review",
  "Approved",
  "Rejected",
  "Reupload Required",
  "On Hold",
  "Escalated",
];

function AdminReviewsQueuePage() {
  const [rows, setRows] = useState<AdminSubmissionRow[]>([]);
  const [reviewers, setReviewers] = useState<ReviewerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [reviewerId, setReviewerId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [submissionDate, setSubmissionDate] = useState("");
  const [uploadDate, setUploadDate] = useState("");
  const [minDurationSec, setMinDurationSec] = useState("");
  const [maxDurationSec, setMaxDurationSec] = useState("");
  const [minResubmissions, setMinResubmissions] = useState("");

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      if (reviewerId) params.set("reviewerId", reviewerId);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      if (submissionDate) params.set("submissionDate", submissionDate);
      if (uploadDate) params.set("uploadDate", uploadDate);
      if (minDurationSec) params.set("minDurationSec", minDurationSec);
      if (maxDurationSec) params.set("maxDurationSec", maxDurationSec);
      if (minResubmissions) params.set("minResubmissions", minResubmissions);

      const res = await fetch(`/api/admin/submissions?${params.toString()}`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = (await res.json()) as { submissions?: AdminSubmissionRow[] };
        setRows(data.submissions || []);
      }
    } finally {
      setLoading(false);
    }
  }, [
    search,
    status,
    reviewerId,
    dateFrom,
    dateTo,
    submissionDate,
    uploadDate,
    minDurationSec,
    maxDurationSec,
    minResubmissions,
  ]);

  useEffect(() => {
    void fetchQueue();
  }, [fetchQueue]);

  useEffect(() => {
    fetch("/api/admin/dashboard", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { reviewers?: ReviewerOption[] } | null) => {
        if (d?.reviewers) setReviewers(d.reviewers);
      })
      .catch(() => {});
  }, []);

  const resetFilters = () => {
    setSearch("");
    setStatus("");
    setReviewerId("");
    setDateFrom("");
    setDateTo("");
    setSubmissionDate("");
    setUploadDate("");
    setMinDurationSec("");
    setMaxDurationSec("");
    setMinResubmissions("");
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Submission Review Queue
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Search candidates, filter review stages, inspect CMS links, and open detailed video
            reviews.
          </p>
        </div>
        <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
          {rows.length} Matching Submissions
        </span>
      </div>

      {/* Search + Advanced Filter Bar */}
      <div className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Student Name, Email, Year/Semester, Ref #, Submission ID, or CMS Link..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm outline-none focus:border-indigo-500 focus:bg-white"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt || "all"} value={opt}>
                {opt || "All Statuses"}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by reviewer"
            value={reviewerId}
            onChange={(e) => setReviewerId(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700"
          >
            <option value="">All Reviewers</option>
            {reviewers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Filter className="h-4 w-4" />
            {showAdvanced ? "Hide Filters" : "More Filters"}
          </button>

          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" />
            Reset
          </button>
        </div>

        {showAdvanced && (
          <div className="grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-600">Date Range Start</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600">Date Range End</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600">Submission Date</label>
              <input
                type="date"
                value={submissionDate}
                onChange={(e) => setSubmissionDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600">Upload Date</label>
              <input
                type="date"
                value={uploadDate}
                onChange={(e) => setUploadDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600">Min Duration (sec)</label>
              <input
                type="number"
                min={0}
                value={minDurationSec}
                onChange={(e) => setMinDurationSec(e.target.value)}
                placeholder="e.g. 10"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600">Max Duration (sec)</label>
              <input
                type="number"
                min={0}
                value={maxDurationSec}
                onChange={(e) => setMaxDurationSec(e.target.value)}
                placeholder="e.g. 240"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600">Min Resubmissions</label>
              <input
                type="number"
                min={0}
                value={minResubmissions}
                onChange={(e) => setMinResubmissions(e.target.value)}
                placeholder="e.g. 1"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
          </div>
        )}
      </div>

      {/* Table */}
      <div className="rounded-3xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3 font-semibold">Student</th>
                <th className="px-5 py-3 font-semibold">Class / Ref #</th>
                <th className="px-5 py-3 font-semibold">Video &amp; Duration</th>
                <th className="px-5 py-3 font-semibold">Reviewer</th>
                <th className="px-5 py-3 font-semibold">Status</th>
                <th className="px-5 py-3 font-semibold">CMS</th>
                <th className="px-5 py-3 font-semibold text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    Filtering review queue...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-slate-500">
                    No submissions match your search and filter criteria.
                  </td>
                </tr>
              ) : (
                rows.map((item) => (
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
                        {item.applicationNumber} · {item.submissionId}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="font-semibold text-slate-900 max-w-[220px] truncate">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatDuration(item.durationSec)} · Resubmissions: {item.resubmissionCount}
                      </p>
                    </td>
                    <td className="px-5 py-3.5 text-slate-700">
                      {item.reviewerName || "Unassigned"}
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
                          CMS Link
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
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
                      >
                        Evaluate
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
