import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { SlidersHorizontal } from "lucide-react";
import { DataTable, type Column } from "../components/data-table";
import { CmsLink, StatusBadge } from "../components/status-badge";
import { statusLabel } from "../lib/utils";
import { requestJson } from "../lib/csrf-fetch";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/admin/reviews/")({
  head: () => ({
    meta: [{ title: "Review Queue — TRUSTGRID Admin" }],
  }),
  component: AdminReviewsQueuePage,
});

export type SubmissionRow = {
  submissionId: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  year?: string;
  semester?: string;
  applicationNumber: string;
  title: string;
  uploadTimestamp: string;
  durationSec: number;
  cmsUrl?: string;
  cmsSyncStatus: string;
  reviewStatus: string;
  reviewerName?: string;
  resubmissionCount: number;
};

type ReviewerOption = { id: string; name: string };

const STATUS_OPTIONS = [
  "Submitted",
  "Pending Review",
  "In Review",
  "Approved",
  "Rejected",
  "Reupload Required",
  "On Hold",
  "Escalated",
];

const NO_FILTERS = {
  status: "",
  reviewerId: "",
  dateFrom: "",
  dateTo: "",
  minDurationSec: "",
  maxDurationSec: "",
  minResubmissions: "",
};
type Filters = typeof NO_FILTERS;

const controlClass = "h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs";

const COLUMNS: Column<SubmissionRow>[] = [
  {
    id: "student",
    header: "Student",
    required: true,
    value: (row) => row.studentName,
    cell: (row) => (
      <>
        <p className="font-semibold text-slate-900">{row.studentName}</p>
        <p className="break-all text-[11px] text-slate-600">{row.studentEmail}</p>
      </>
    ),
  },
  {
    id: "email",
    header: "Email",
    hiddenByDefault: true,
    value: (row) => row.studentEmail,
    cell: (row) => row.studentEmail,
  },
  {
    id: "phone",
    header: "Phone",
    hiddenByDefault: true,
    value: (row) => row.studentPhone,
    cell: (row) => row.studentPhone || "—",
  },
  {
    id: "application",
    header: "Application number",
    value: (row) => row.applicationNumber,
    cell: (row) => <span className="font-mono">{row.applicationNumber || "—"}</span>,
  },
  {
    id: "topic",
    header: "Topic",
    value: (row) => row.title,
    cell: (row) => <span className="font-medium text-slate-900">{row.title}</span>,
  },
  {
    id: "length",
    header: "Length",
    value: (row) => row.durationSec,
    cell: (row) => formatDuration(row.durationSec),
  },
  {
    id: "submitted",
    header: "Submitted",
    value: (row) => row.uploadTimestamp,
    cell: (row) => (
      <time dateTime={row.uploadTimestamp}>{new Date(row.uploadTimestamp).toLocaleString()}</time>
    ),
  },
  {
    id: "resubmissions",
    header: "Replacements",
    hiddenByDefault: true,
    value: (row) => row.resubmissionCount,
    cell: (row) => row.resubmissionCount,
  },
  {
    id: "reviewer",
    header: "Reviewer",
    value: (row) => row.reviewerName,
    cell: (row) => row.reviewerName || "Unassigned",
  },
  {
    id: "status",
    header: "Status",
    value: (row) => statusLabel(row.reviewStatus),
    cell: (row) => <StatusBadge status={row.reviewStatus} />,
  },
  {
    id: "cms",
    header: "CMS",
    value: (row) => (row.cmsUrl?.startsWith("http") ? row.cmsUrl : row.cmsSyncStatus),
    cell: (row) => <CmsLink url={row.cmsUrl} status={row.cmsSyncStatus} />,
  },
  {
    id: "actions",
    header: "Review",
    required: true,
    cell: (row) => (
      <Link
        to="/admin/reviews/$submissionId"
        params={{ submissionId: row.submissionId }}
        className="inline-block rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
      >
        Review
        <span className="sr-only">
          {" "}
          {row.title} by {row.studentName}
        </span>
      </Link>
    ),
  },
];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-xs font-semibold text-slate-700">
      {label}
      <span className="mt-1 block font-normal">{children}</span>
    </label>
  );
}

function AdminReviewsQueuePage() {
  const [rows, setRows] = useState<SubmissionRow[]>([]);
  const [reviewers, setReviewers] = useState<ReviewerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [showMore, setShowMore] = useState(false);
  const [reloads, setReloads] = useState(0);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries({ search: search.trim(), ...filters })) {
      if (value) params.set(name, value);
    }
    return params.toString();
  }, [search, filters]);

  useEffect(() => {
    // Wait for a pause in typing, and drop answers to searches that have been replaced.
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      requestJson<{ submissions: SubmissionRow[] }>(`/api/admin/submissions?${query}`, {
        signal: controller.signal,
      })
        .then((result) => {
          if (result.ok) setRows(result.data.submissions);
          setError(result.ok ? null : result.error);
          setLoading(false);
        })
        .catch(() => {});
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, reloads]);

  useEffect(() => {
    void requestJson<{ reviewers: ReviewerOption[] }>("/api/admin/reviewers").then((result) => {
      if (result.ok) setReviewers(result.data.reviewers);
    });
  }, []);

  const set = useCallback(
    (name: keyof Filters) => (event: { target: { value: string } }) =>
      setFilters((current) => ({ ...current, [name]: event.target.value })),
    [],
  );
  const rangeError =
    filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo
      ? "The start date is after the end date."
      : filters.minDurationSec &&
          filters.maxDurationSec &&
          Number(filters.minDurationSec) > Number(filters.maxDurationSec)
        ? "The shortest length is longer than the longest length."
        : null;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Review queue</h1>
        <p className="mt-1 text-sm text-slate-600">Find a submission and open it to review.</p>
      </div>

      <DataTable
        name="Submissions"
        columns={COLUMNS}
        rows={rows}
        rowKey={(row) => row.submissionId}
        loading={loading}
        error={error}
        onRetry={() => setReloads((count) => count + 1)}
        emptyMessage="No student has submitted a video yet."
        searchPlaceholder="Name, email, phone, application number or topic"
        search={{ value: search, onChange: setSearch }}
        filtersActive={Object.values(filters).some(Boolean)}
        onReset={() => setFilters(NO_FILTERS)}
        initialSort={{ column: "submitted", direction: "desc" }}
        filters={
          <div className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="Status"
                value={filters.status}
                onChange={set("status")}
                className={controlClass}
              >
                <option value="">All statuses</option>
                {STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Reviewer"
                value={filters.reviewerId}
                onChange={set("reviewerId")}
                className={controlClass}
              >
                <option value="">All reviewers</option>
                {reviewers.map((reviewer) => (
                  <option key={reviewer.id} value={reviewer.id}>
                    {reviewer.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-expanded={showMore}
                onClick={() => setShowMore((current) => !current)}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                {showMore ? "Fewer filters" : "More filters"}
              </button>
            </div>
            {showMore && (
              <div className="grid items-end gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-5">
                <Field label="Submitted from">
                  <input
                    type="date"
                    value={filters.dateFrom}
                    onChange={set("dateFrom")}
                    className={controlClass}
                  />
                </Field>
                <Field label="Submitted until">
                  <input
                    type="date"
                    value={filters.dateTo}
                    onChange={set("dateTo")}
                    className={controlClass}
                  />
                </Field>
                <Field label="Shortest length (sec)">
                  <input
                    type="number"
                    min={0}
                    value={filters.minDurationSec}
                    onChange={set("minDurationSec")}
                    className={controlClass}
                  />
                </Field>
                <Field label="Longest length (sec)">
                  <input
                    type="number"
                    min={0}
                    value={filters.maxDurationSec}
                    onChange={set("maxDurationSec")}
                    className={controlClass}
                  />
                </Field>
                <Field label="Replaced at least (times)">
                  <input
                    type="number"
                    min={0}
                    value={filters.minResubmissions}
                    onChange={set("minResubmissions")}
                    className={controlClass}
                  />
                </Field>
              </div>
            )}
            {rangeError && (
              <p role="alert" className="text-xs font-medium text-rose-700">
                {rangeError}
              </p>
            )}
          </div>
        }
      />
    </div>
  );
}
