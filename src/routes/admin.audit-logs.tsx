import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { DataTable, type Column } from "../components/data-table";
import { StatusBadge } from "../components/status-badge";
import { requestJson } from "../lib/csrf-fetch";

export const Route = createFileRoute("/admin/audit-logs")({
  head: () => ({
    meta: [{ title: "Audit Logs — TRUSTGRID Admin" }],
  }),
  component: AdminAuditLogsPage,
});

type AuditRow = {
  id: string;
  userName: string;
  userEmail: string;
  userRole: string;
  timestamp: string;
  ipAddress: string;
  action: string;
  result: "success" | "failure" | "denied";
  details: string;
};

const COLUMNS: Column<AuditRow>[] = [
  {
    id: "time",
    header: "Time",
    required: true,
    value: (row) => row.timestamp,
    cell: (row) => (
      <time dateTime={row.timestamp} className="whitespace-nowrap">
        {new Date(row.timestamp).toLocaleString()}
      </time>
    ),
  },
  {
    id: "person",
    header: "Person",
    value: (row) => row.userName,
    cell: (row) => (
      <>
        <p className="font-semibold text-slate-900">{row.userName}</p>
        <p className="break-all text-[11px] text-slate-600">{row.userEmail}</p>
      </>
    ),
  },
  {
    id: "email",
    header: "Email",
    hiddenByDefault: true,
    value: (row) => row.userEmail,
    cell: (row) => row.userEmail,
  },
  {
    id: "role",
    header: "Role",
    hiddenByDefault: true,
    value: (row) => row.userRole,
    cell: (row) => row.userRole,
  },
  {
    id: "address",
    header: "IP address",
    value: (row) => row.ipAddress,
    cell: (row) => <span className="font-mono">{row.ipAddress}</span>,
  },
  {
    id: "action",
    header: "Action",
    value: (row) => row.action,
    cell: (row) => <span className="font-mono">{row.action}</span>,
  },
  {
    id: "result",
    header: "Result",
    value: (row) => row.result,
    cell: (row) => <StatusBadge status={row.result} />,
  },
  {
    id: "details",
    header: "Details",
    value: (row) => row.details,
    cell: (row) => <span className="block max-w-md break-words">{row.details}</span>,
  },
];

const ACTION_GROUPS = [
  { label: "All actions", value: "" },
  { label: "Sign-ins and passwords", value: "auth." },
  { label: "Submissions", value: "submission." },
  { label: "Reviews", value: "review." },
  { label: "CMS", value: "cms." },
  { label: "User management", value: "admin.user" },
];

const NO_FILTERS = { action: "", result: "", startDate: "", endDate: "" };
const controlClass = "h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs";

function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  const [reloads, setReloads] = useState(0);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries({ search: search.trim(), ...filters })) {
      if (value) params.set(name, value);
    }
    return params.toString();
  }, [search, filters]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      requestJson<{ logs: AuditRow[] }>(`/api/admin/audit-logs?${query}`, {
        signal: controller.signal,
      })
        .then((result) => {
          if (result.ok) setLogs(result.data.logs);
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

  const set = (name: keyof typeof NO_FILTERS) => (event: { target: { value: string } }) =>
    setFilters((current) => ({ ...current, [name]: event.target.value }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Audit logs</h1>
          <p className="mt-1 text-sm text-slate-600">
            Who signed in, submitted, reviewed or changed something. The latest 500 matches are
            shown.
          </p>
        </div>
        <a
          href={`/api/admin/audit-logs/export?${query}`}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Export all matches
        </a>
      </div>

      <DataTable
        name="Audit logs"
        columns={COLUMNS}
        rows={logs}
        rowKey={(row) => row.id}
        loading={loading}
        error={error}
        onRetry={() => setReloads((count) => count + 1)}
        emptyMessage="Nothing has been recorded yet."
        searchPlaceholder="Person, IP address, action or details"
        search={{ value: search, onChange: setSearch }}
        filtersActive={Object.values(filters).some(Boolean)}
        onReset={() => setFilters(NO_FILTERS)}
        initialSort={{ column: "time", direction: "desc" }}
        filters={
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <select
              aria-label="Action"
              value={filters.action}
              onChange={set("action")}
              className={controlClass}
            >
              {ACTION_GROUPS.map((group) => (
                <option key={group.value} value={group.value}>
                  {group.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Result"
              value={filters.result}
              onChange={set("result")}
              className={controlClass}
            >
              <option value="">Any result</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
              <option value="denied">Denied</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              From
              <input
                type="date"
                value={filters.startDate}
                max={filters.endDate || undefined}
                onChange={set("startDate")}
                className={controlClass}
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              Until
              <input
                type="date"
                value={filters.endDate}
                min={filters.startDate || undefined}
                onChange={set("endDate")}
                className={controlClass}
              />
            </label>
          </div>
        }
      />
    </div>
  );
}
