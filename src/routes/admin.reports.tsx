import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Calendar, Download, FileBarChart2, Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/csrf-fetch";
import { formatDuration } from "../lib/videos";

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
  triggeredBy: "scheduled" | "manual";
  recipients: string[];
  emailDeliveryStatus: "sent" | "failed" | "not_configured";
  emailError?: string;
};

function AdminReportsPage() {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [live, setLive] = useState<DailyMetricsSnapshot | null>(null);
  const [history, setHistory] = useState<SavedReport[]>([]);
  const [recipientsInput, setRecipientsInput] = useState("");
  const [sending, setSending] = useState(false);

  const loadReports = useCallback(async () => {
    const res = await fetch(`/api/admin/reports/daily?date=${encodeURIComponent(date)}`, {
      credentials: "include",
    });
    if (res.ok) {
      const data = (await res.json()) as {
        liveSnapshot?: DailyMetricsSnapshot;
        reports?: SavedReport[];
      };
      if (data.liveSnapshot) setLive(data.liveSnapshot);
      if (Array.isArray(data.reports)) setHistory(data.reports);
    }
  }, [date]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const generateReport = async (sendEmail: boolean) => {
    setSending(true);
    try {
      const recipients = recipientsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiFetch("/api/admin/reports/daily/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportDate: date,
          sendEmail,
          ...(recipients.length > 0 ? { recipients } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        report?: SavedReport;
        error?: string;
      };
      if (!res.ok || !data.success || !data.report) {
        toast.error(data.error || "Could not generate daily report.");
        return;
      }
      toast.success(
        sendEmail
          ? `Report generated (Email: ${data.report.emailDeliveryStatus}${data.report.emailError ? ` — ${data.report.emailError}` : ""})`
          : "Daily report snapshot saved.",
      );
      await loadReports();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Automated Daily Status Reporting
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Submission, review velocity, and CMS sync metrics in Dashboard, downloadable PDF, and
            Email summary formats.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs">
            <Calendar className="h-4 w-4 text-slate-500" />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="outline-none font-semibold text-slate-700"
            />
          </div>
          <a
            href={`/api/admin/reports/daily/pdf?date=${encodeURIComponent(date)}`}
            target="_blank"
            rel="noreferrer"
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
          <label className="block text-xs font-semibold text-slate-700">
            Email Summary Recipients (optional override, comma-separated)
          </label>
          <div className="relative mt-1.5">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={recipientsInput}
              onChange={(e) => setRecipientsInput(e.target.value)}
              placeholder="Defaults to all active Super Admins and Reviewers"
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
            Save Snapshot
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => void generateReport(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <Send className="h-4 w-4" />
            Send Email Summary
          </button>
        </div>
      </div>

      {/* Live Metrics Grid */}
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
                <dd className="font-bold font-mono text-slate-900">
                  {formatDuration(live.reviewMetrics.averageReviewTimeSec)}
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

      {/* Report Dispatch History */}
      <section className="rounded-3xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-bold text-slate-900">Generated Daily Reports</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3 font-semibold">Date</th>
                <th className="px-5 py-3 font-semibold">Trigger</th>
                <th className="px-5 py-3 font-semibold">Total / Approved / Rejected</th>
                <th className="px-5 py-3 font-semibold">Email Delivery</th>
                <th className="px-5 py-3 font-semibold text-right">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3 font-semibold text-slate-900">{r.reportDate}</td>
                  <td className="px-5 py-3 uppercase text-slate-600">{r.triggeredBy}</td>
                  <td className="px-5 py-3">
                    {r.submissionMetrics.totalSubmitted} /{" "}
                    <span className="text-emerald-700">{r.submissionMetrics.approved}</span> /{" "}
                    <span className="text-rose-700">{r.submissionMetrics.rejected}</span>
                  </td>
                  <td className="px-5 py-3">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 font-semibold ${
                        r.emailDeliveryStatus === "sent"
                          ? "bg-emerald-50 text-emerald-700"
                          : r.emailDeliveryStatus === "failed"
                            ? "bg-rose-50 text-rose-700"
                            : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {r.emailDeliveryStatus}
                    </span>
                    {r.emailError && (
                      <p className="mt-1 max-w-xs text-[11px] text-rose-600">{r.emailError}</p>
                    )}
                  </td>
                  <td className="px-5 py-3 text-right">
                    <a
                      href={`/api/admin/reports/daily/pdf?date=${encodeURIComponent(r.reportDate)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-indigo-600 hover:underline"
                    >
                      Download PDF
                    </a>
                  </td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    No saved report snapshots yet. Click Save Snapshot or wait for the scheduled
                    daily run.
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
