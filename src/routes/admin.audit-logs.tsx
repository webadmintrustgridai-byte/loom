import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Search } from "lucide-react";

export const Route = createFileRoute("/admin/audit-logs")({
  head: () => ({
    meta: [{ title: "Audit Logs — TRUSTGRID Admin" }],
  }),
  component: AdminAuditLogsPage,
});

type AuditRow = {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  userRole: string;
  timestamp: string;
  ipAddress: string;
  action: string;
  result: "success" | "failure" | "denied";
  entityType: string;
  entityId: string;
  details: string;
};

function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [resultFilter, setResultFilter] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (actionFilter) params.set("action", actionFilter);
      if (resultFilter) params.set("result", resultFilter);
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);

      const res = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = (await res.json()) as { logs?: AuditRow[] };
        setLogs(data.logs || []);
      }
    } finally {
      setLoading(false);
    }
  }, [search, actionFilter, resultFilter, startDate, endDate]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Security &amp; Activity Audit Logs
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Immutable audit trail tracking logins, submissions, CMS syncs, review decisions, and
            status changes.
          </p>
        </div>

        <a
          href="/api/admin/audit-logs/export"
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <Download className="h-4 w-4" />
          Export CSV
        </a>
      </div>

      {/* Filter Bar */}
      <div className="rounded-3xl border border-slate-200 bg-white p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search user, IP, action, or details..."
            className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3"
          />
        </div>
        <select
          value={resultFilter}
          onChange={(e) => setResultFilter(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2.5 font-medium"
        >
          <option value="">All Results</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
          <option value="denied">Denied / Blocked</option>
        </select>
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          aria-label="Start date"
          className="rounded-xl border border-slate-200 px-3 py-2.5"
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          aria-label="End date"
          className="rounded-xl border border-slate-200 px-3 py-2.5"
        />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {[
          { label: "All Actions", val: "" },
          { label: "Auth Login", val: "auth.login" },
          { label: "Video Submissions", val: "submission." },
          { label: "CMS Sync", val: "cms." },
          { label: "Review Actions", val: "review." },
          { label: "User Admin", val: "admin." },
        ].map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => setActionFilter(chip.val)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              actionFilter === chip.val
                ? "bg-indigo-600 text-white"
                : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider">
              <tr>
                <th className="px-5 py-3 font-semibold">Timestamp</th>
                <th className="px-5 py-3 font-semibold">Actor</th>
                <th className="px-5 py-3 font-semibold">IP Address</th>
                <th className="px-5 py-3 font-semibold">Action</th>
                <th className="px-5 py-3 font-semibold">Result</th>
                <th className="px-5 py-3 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    Loading audit log...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-500">
                    No matching audit log events recorded.
                  </td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(row.timestamp).toLocaleString()}
                    </td>
                    <td className="px-5 py-3">
                      <p className="font-semibold text-slate-900">{row.userName}</p>
                      <p className="text-[11px] text-slate-500">
                        {row.userEmail} ({row.userRole})
                      </p>
                    </td>
                    <td className="px-5 py-3 font-mono text-slate-600">{row.ipAddress}</td>
                    <td className="px-5 py-3 font-mono font-semibold text-slate-800">
                      {row.action}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-semibold ${
                          row.result === "success"
                            ? "bg-emerald-50 text-emerald-700"
                            : row.result === "denied"
                              ? "bg-amber-50 text-amber-800"
                              : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {row.result}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-700 max-w-md">{row.details}</td>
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
