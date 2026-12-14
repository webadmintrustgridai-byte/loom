import { useEffect, useState } from "react";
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
import { formatDuration } from "../lib/videos";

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
    cmsSuccessRatePct: number;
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

function AdminAnalyticsPage() {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    fetch("/api/admin/analytics", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AnalyticsPayload | null) => {
        if (d) setData(d);
      })
      .catch(() => {});
  }, []);

  if (!data) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
        Loading analytics telemetry...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Analytics &amp; Performance Trends
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Daily, weekly, and monthly upload volume alongside review outcome rates and CMS sync
          reliability.
        </p>
      </div>

      {/* Top Rate KPIs */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-semibold text-slate-500">Total Submissions</p>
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
            {data.summary.cmsSuccessRatePct}%
          </p>
        </div>
      </section>

      {mounted && (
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

      {/* Reviewer Performance Table */}
      <section className="rounded-3xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-bold text-slate-900">Reviewer Performance</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3 font-semibold">Reviewer</th>
                <th className="px-5 py-3 font-semibold">Completed</th>
                <th className="px-5 py-3 font-semibold">Approved</th>
                <th className="px-5 py-3 font-semibold">Rejected</th>
                <th className="px-5 py-3 font-semibold">Re-upload Requested</th>
                <th className="px-5 py-3 font-semibold">Avg Review Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.reviewerPerformance.map((r) => (
                <tr key={r.reviewerId}>
                  <td className="px-5 py-3 font-semibold text-slate-900">{r.reviewerName}</td>
                  <td className="px-5 py-3">{r.completed}</td>
                  <td className="px-5 py-3 text-emerald-700 font-semibold">{r.approved}</td>
                  <td className="px-5 py-3 text-rose-700 font-semibold">{r.rejected}</td>
                  <td className="px-5 py-3 text-amber-700 font-semibold">{r.reupload}</td>
                  <td className="px-5 py-3 font-mono">{formatDuration(r.avgReviewTimeSec)}</td>
                </tr>
              ))}
              {data.reviewerPerformance.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-500">
                    No reviewer activity recorded yet.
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
