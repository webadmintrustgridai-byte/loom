import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Calendar, Download, FileBarChart2, Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type Column } from "../components/data-table";
import { LoadingPanel, Notice } from "../components/feedback";
import { StatusBadge } from "../components/status-badge";
import { requestJson } from "../lib/csrf-fetch";
import { validateEmail } from "../lib/validation";
import { formatElapsed } from "../lib/videos";

export const Route = createFileRoute("/admin/reports")({
  head: () => ({
    meta: [{ title: "Daily Status Reports — TRUSTGRID Admin" }],
  }),
  component: AdminReportsPage,
});

type DailyMetricsSnapshot = {
  reportDate: string;
  submissionMetrics: {
    totalSubmitted: number;
    todaySubmitted: number;
    approved: number;
    rejected: number;
    pending: number;
    inProgress: number;
    resubmissionRequests: number;
    onHold: number;
    escalated: number;
  };
  reviewMetrics: {
    completedReviews: number;
    averageReviewTimeSec: number;
    approvalRatePct: number;
    rejectionRatePct: number;
    reviewerPerformance: Array<{
      reviewerId: string;
      reviewerName: string;
      reviewsCompleted: number;
      approvedCount: number;
      rejectedCount: number;
      reuploadRequestedCount: number;
      avgReviewTimeSec: number;
    }>;
  };
  cmsMetrics: {
    cmsUploadSuccess: number;
    cmsUploadFailure: number;
    cmsLinksGenerated: number;
    failedSynchronization: number;
  };
};

type SavedReport = DailyMetricsSnapshot & {
  id: string;
  generatedAt: string;
  triggeredBy: "scheduler" | "manual";
  recipients: string[];
  emailDeliveryStatus: "sent" | "failed" | "not_configured";
  emailError?: string;
};

const COLUMNS: Column<SavedReport>[] = [
  {
    id: "date",
    header: "Report date",
    required: true,
    value: (report) => report.reportDate,
    cell: (report) => <span className="font-semibold text-slate-900">{report.reportDate}</span>,
  },
  {
    id: "generated",
    header: "Created",
    value: (report) => report.generatedAt,
    cell: (report) => new Date(report.generatedAt).toLocaleString(),
  },
  {
    id: "trigger",
    header: "Created by",
    value: (report) => (report.triggeredBy === "scheduler" ? "Schedule" : "Staff"),
    cell: (report) => (report.triggeredBy === "scheduler" ? "Schedule" : "Staff"),
  },
  {
    id: "total",
    header: "Submitted",
    value: (report) => report.submissionMetrics.totalSubmitted,
    cell: (report) => report.submissionMetrics.totalSubmitted,
  },
  {
    id: "approved",
    header: "Approved",
    value: (report) => report.submissionMetrics.approved,
    cell: (report) => report.submissionMetrics.approved,
  },
  {
    id: "rejected",
    header: "Rejected",
    value: (report) => report.submissionMetrics.rejected,
    cell: (report) => report.submissionMetrics.rejected,
  },
  {
    id: "email",
    header: "Email",
    value: (report) => report.emailDeliveryStatus,
    cell: (report) => (
      <>
        <StatusBadge status={report.emailDeliveryStatus} />
        {report.emailError && (
          <p className="mt-1 max-w-xs break-words text-[11px] text-rose-800">{report.emailError}</p>
        )}
      </>
    ),
  },
  {
    id: "pdf",
    header: "PDF",
    required: true,
    cell: (report) => (
      <a
        href={`/api/admin/reports/daily/pdf?date=${encodeURIComponent(report.reportDate)}`}
        className="font-semibold text-indigo-700 hover:underline"
      >
        Download
        <span className="sr-only"> report for {report.reportDate}</span>
      </a>
    ),
  },
];

function AdminReportsPage() {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [live, setLive] = useState<DailyMetricsSnapshot | null>(null);
  const [history, setHistory] = useState<SavedReport[]>([]);
  const [recipientsInput, setRecipientsInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    const result = await requestJson<{
      liveSnapshot: DailyMetricsSnapshot;
      reports: SavedReport[];
    }>(`/api/admin/reports/daily?date=${encodeURIComponent(date)}`);
    if (result.ok) {
      setLive(result.data.liveSnapshot);
      setHistory(result.data.reports);
    }
    setLoadError(result.ok ? null : result.error);
    setLoading(false);
  }, [date]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const generateReport = async (sendEmail: boolean) => {
    const recipients = recipientsInput
      .split(/[,;\s]+/)
      .map((email) => email.trim())
      .filter(Boolean);
    const invalid = recipients.filter((email) => !validateEmail(email).valid);
    if (sendEmail && invalid.length > 0) {
      toast.error(`Check these email addresses: ${invalid.join(", ")}`);
      return;
    }
    setSending(true);
    const result = await requestJson<{ report: SavedReport }>("/api/admin/reports/daily/send", {
      method: "POST",
      body: { reportDate: date, sendEmail, ...(sendEmail ? { recipients } : {}) },
    });
    setSending(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const { report } = result.data;
    if (!sendEmail) toast.success("Report saved.");
    else if (report.emailDeliveryStatus === "sent") toast.success("Report emailed.");
    else toast.warning(`Report saved, but not emailed. ${report.emailError ?? ""}`);
    await loadReports();
  };

  return (
    <div className="space-y-6">
      {loadError && <Notice onRetry={() => void loadReports()}>{loadError}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Daily reports</h1>
          <p className="mt-1 text-sm text-slate-600">
            Submission and review figures for one day, as a PDF or by email.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs">
            <Calendar className="h-4 w-4 text-slate-600" aria-hidden="true" />
            <input
              type="date"
              aria-label="Report date"
              required
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              className="outline-none font-semibold text-slate-700"
            />
          </div>
          <a
            href={`/api/admin/reports/daily/pdf?date=${encodeURIComponent(date)}`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Download className="h-4 w-4" />
            Download PDF Report
          </a>
        </div>
      </div>

      {/* Email Summary Controls */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor="report-recipients" className="block text-xs font-semibold text-slate-700">
            Send to (optional, separate addresses with commas)
          </label>
          <div className="relative mt-1.5">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-600" />
            <input
              id="report-recipients"
              type="text"
              value={recipientsInput}
              onChange={(e) => setRecipientsInput(e.target.value)}
              placeholder="All active admins and reviewers"
              className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-xs outline-none focus:border-indigo-500"
            />
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={sending}
            onClick={() => void generateReport(false)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <FileBarChart2 className="h-4 w-4" />
            Save only
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => void generateReport(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Send className="h-4 w-4" />
            Send by email
          </button>
        </div>
      </div>

      {/* Live Metrics Grid */}
      {loading && !live && <LoadingPanel label="Loading report…" />}
      {live && (
        <section className="grid gap-5 lg:grid-cols-3">
          <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-indigo-700">
              Submission Metrics ({live.reportDate})
            </h2>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-600">Total Submitted</dt>
                <dd className="font-bold text-slate-900">
                  {live.submissionMetrics.totalSubmitted}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Submitted on Selected Date</dt>
                <dd className="font-bold text-slate-900">
                  {live.submissionMetrics.todaySubmitted}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Approved</dt>
                <dd className="font-bold text-emerald-700">{live.submissionMetrics.approved}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Rejected</dt>
                <dd className="font-bold text-rose-700">{live.submissionMetrics.rejected}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Pending Review</dt>
                <dd className="font-bold text-amber-700">{live.submissionMetrics.pending}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">In Progress Review</dt>
                <dd className="font-bold text-blue-700">{live.submissionMetrics.inProgress}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">On Hold or Escalated</dt>
                <dd className="font-bold text-purple-700">
                  {live.submissionMetrics.onHold + live.submissionMetrics.escalated}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Resubmission Requests</dt>
                <dd className="font-bold text-orange-700">
                  {live.submissionMetrics.resubmissionRequests}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Review Metrics
            </h2>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-600">Completed Reviews</dt>
                <dd className="font-bold text-slate-900">{live.reviewMetrics.completedReviews}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Average Review Time</dt>
                <dd className="whitespace-nowrap font-bold text-slate-900">
                  {live.reviewMetrics.averageReviewTimeSec > 0
                    ? formatElapsed(live.reviewMetrics.averageReviewTimeSec)
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Approval Rate</dt>
                <dd className="font-bold text-emerald-700">
                  {live.reviewMetrics.approvalRatePct}%
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Rejection Rate</dt>
                <dd className="font-bold text-rose-700">{live.reviewMetrics.rejectionRatePct}%</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-violet-700">
              CMS Sync Metrics
            </h2>
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-slate-600">CMS Upload Success</dt>
                <dd className="font-bold text-emerald-700">{live.cmsMetrics.cmsUploadSuccess}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">CMS Upload Failure</dt>
                <dd className="font-bold text-rose-700">{live.cmsMetrics.cmsUploadFailure}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">CMS Links Generated</dt>
                <dd className="font-bold text-indigo-700">{live.cmsMetrics.cmsLinksGenerated}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Failed Synchronizations</dt>
                <dd className="font-bold text-rose-700">{live.cmsMetrics.failedSynchronization}</dd>
              </div>
            </dl>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-bold text-slate-900">Saved reports</h2>
        <DataTable
          name="Saved reports"
          columns={COLUMNS}
          rows={history}
          rowKey={(report) => report.id}
          loading={loading}
          emptyMessage="No reports have been saved yet. One is created automatically every day."
          searchPlaceholder="Date or email status"
          initialSort={{ column: "generated", direction: "desc" }}
        />
      </section>
    </div>
  );
}
