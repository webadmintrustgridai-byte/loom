import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { DataTable, type Column } from "../components/data-table";
import { LoadingPanel, Notice } from "../components/feedback";
import { requestJson } from "../lib/csrf-fetch";
import { formatElapsed } from "../lib/videos";

export const Route = createFileRoute("/admin/analytics")({
  head: () => ({
    meta: [{ title: "Analytics Dashboard — TRUSTGRID Admin" }],
  }),
  component: AdminAnalyticsPage,
});

type AnalyticsPayload = {
  summary: {
    totalSubmissions: number;
    reviewedTotal: number;
    approvalRatePct: number;
    rejectionRatePct: number;
    /** Null until something has been sent to the CMS. */
    cmsSuccessRatePct: number | null;
    cmsSynced: number;
    cmsFailed: number;
  };
  dailyUploadTrend: Array<{
    date: string;
    label: string;
    uploads: number;
    approved: number;
    rejected: number;
    reuploadRequested: number;
    reviewsCompleted: number;
    cmsSuccess: number;
    cmsFailure: number;
  }>;
  weeklyUploadTrend: Array<{ week: string; uploads: number; completed: number }>;
  monthlyUploadTrend: Array<{ month: string; uploads: number; approved: number }>;
  rateDistribution: Array<{ name: string; value: number; rate: number }>;
  cmsTrend: Array<{
    label: string;
    cmsSuccess: number;
    cmsFailure: number;
    successRate: number;
  }>;
  reviewerPerformance: Array<{
    reviewerId: string;
    reviewerName: string;
    completed: number;
    approved: number;
    rejected: number;
    reupload: number;
    avgReviewTimeSec: number;
  }>;
};

const PIE_COLORS = ["#10b981", "#e11d48", "#f59e0b", "#6366f1"];

type ReviewerRow = AnalyticsPayload["reviewerPerformance"][number];

const REVIEWER_COLUMNS: Column<ReviewerRow>[] = [
  {
    id: "name",
    header: "Reviewer",
    required: true,
    value: (row) => row.reviewerName,
    cell: (row) => <span className="font-semibold text-slate-900">{row.reviewerName}</span>,
  },
  ...(
    [
      ["completed", "Completed"],
      ["approved", "Approved"],
      ["rejected", "Rejected"],
      ["reupload", "New video requested"],
    ] as const
  ).map(([id, header]) => ({
    id,
    header,
    value: (row: ReviewerRow) => row[id],
    cell: (row: ReviewerRow) => row[id],
  })),
  {
    id: "time",
    header: "Average review time",
    value: (row) => row.avgReviewTimeSec,
    cell: (row) => (row.completed > 0 ? formatElapsed(row.avgReviewTimeSec) : "—"),
  },
];

function AdminAnalyticsPage() {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await requestJson<AnalyticsPayload>("/api/admin/analytics");
    if (result.ok) setData(result.data);
    setLoadError(result.ok ? null : result.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) return <Notice onRetry={() => void load()}>{loadError}</Notice>;
  if (!data) return <LoadingPanel label="Loading analytics…" />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Analytics</h1>
        <p className="mt-1 text-sm text-slate-600">
          How many videos arrive, how reviews turn out, and how reliably they reach the CMS.
        </p>
      </div>

      {/* Top Rate KPIs */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold text-slate-600">Total Submissions</p>
          <p className="mt-1 text-3xl font-bold text-slate-900">{data.summary.totalSubmissions}</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5">
          <p className="text-xs font-semibold text-emerald-700">Approval Rate</p>
          <p className="mt-1 text-3xl font-bold text-emerald-900">
            {data.summary.approvalRatePct}%
          </p>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-5">
          <p className="text-xs font-semibold text-rose-700">Rejection Rate</p>
          <p className="mt-1 text-3xl font-bold text-rose-900">{data.summary.rejectionRatePct}%</p>
        </div>
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-5">
          <p className="text-xs font-semibold text-indigo-700">CMS Upload Success Rate</p>
          <p className="mt-1 text-3xl font-bold text-indigo-900">
            {data.summary.cmsSuccessRatePct === null ? "—" : `${data.summary.cmsSuccessRatePct}%`}
          </p>
        </div>
      </section>

      {data.summary.totalSubmissions === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-600">
          Charts appear once the first video has been submitted.
        </p>
      ) : (
        <section className="grid gap-6 lg:grid-cols-2">
          {/* Daily Upload Trend */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-4">Daily Upload Trend (14 Days)</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.dailyUploadTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="uploads"
                    name="Uploads"
                    stroke="#4f46e5"
                    fill="#c7d2fe"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Weekly Upload Trend */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-4">
              Weekly Upload &amp; Completion Trend
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.weeklyUploadTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="uploads" name="Uploads" fill="#4f46e5" radius={[6, 6, 0, 0]} />
                  <Bar
                    dataKey="completed"
                    name="Reviews Completed"
                    fill="#10b981"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Monthly Upload Trend */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-4">
              Monthly Upload &amp; Approval Trend
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.monthlyUploadTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="uploads" name="Uploads" fill="#6366f1" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="approved" name="Approved" fill="#059669" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Approval vs Rejection Rate Breakdown */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-4">
              Approval / Rejection Outcome Distribution
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data.rateDistribution}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={86}
                    paddingAngle={3}
                  >
                    {data.rateDistribution.map((entry, idx) => (
                      <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Review Completion Trend */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-4">
              Review Completion Trend (Approved vs Rejected vs Re-upload)
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.dailyUploadTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="reviewsCompleted"
                    name="Completed"
                    stroke="#0f172a"
                    strokeWidth={2}
                  />
                  <Line
                    type="monotone"
                    dataKey="approved"
                    name="Approved"
                    stroke="#10b981"
                    strokeWidth={2}
                  />
                  <Line
                    type="monotone"
                    dataKey="rejected"
                    name="Rejected"
                    stroke="#e11d48"
                    strokeWidth={2}
                  />
                  <Line
                    type="monotone"
                    dataKey="reuploadRequested"
                    name="Re-upload"
                    stroke="#f59e0b"
                    strokeWidth={2}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* CMS Upload Success Trend */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs">
            <h2 className="text-sm font-bold text-slate-900 mb-4">
              CMS Upload Success vs Failure Trend
            </h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.cmsTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="cmsSuccess" name="CMS Synced" stackId="cms" fill="#10b981" />
                  <Bar dataKey="cmsFailure" name="CMS Failed" stackId="cms" fill="#e11d48" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-bold text-slate-900">Reviewers</h2>
        <DataTable
          name="Reviewer performance"
          columns={REVIEWER_COLUMNS}
          rows={data.reviewerPerformance}
          rowKey={(row) => row.reviewerId}
          emptyMessage="No one has reviewed a submission yet."
          searchPlaceholder="Reviewer name"
          initialSort={{ column: "completed", direction: "desc" }}
        />
      </section>
    </div>
  );
}
