import { useCallback, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Database, ExternalLink, Globe, RefreshCw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "../lib/csrf-fetch";

export const Route = createFileRoute("/admin/cms")({
  head: () => ({
    meta: [{ title: "CMS & Google Sheets — TRUSTGRID Super Admin" }],
  }),
  component: AdminCmsPage,
});

type CmsStatusPayload = {
  wordpress: {
    configured: boolean;
    connected: boolean;
    cmsOrigin: string | null;
    authenticatedUser?: string;
    postType: string;
    mediaUploadEnabled?: boolean;
    error?: string;
  };
  googleSheets: {
    configured: boolean;
    connected: boolean;
    webhookConfigured: boolean;
    webhookReachable: boolean;
    spreadsheetIdMasked?: string | null;
    error?: string;
  };
};

type FailedSubmission = {
  submissionId: string;
  title: string;
  studentName: string;
  cmsSyncStatus: string;
  cmsSyncError?: string;
};

type StudentPageSyncResult = {
  studentId: string;
  name: string;
  applicationNumber?: string;
  synced: boolean;
  wordpressPageId?: string;
  wordpressPageUrl?: string;
  videosSynced: number;
  error?: string;
};

const SHEET_TABS = [
  "VideoLinks",
  "Submissions",
  "Videos",
  "Users",
  "AssessmentTopics",
  "Reviews",
  "Notifications",
  "ActivityLogs",
  "DailyReports",
];

function AdminCmsPage() {
  const [status, setStatus] = useState<CmsStatusPayload | null>(null);
  const [failedRows, setFailedRows] = useState<FailedSubmission[]>([]);
  const [selectedTab, setSelectedTab] = useState("Submissions");
  const [sheetRows, setSheetRows] = useState<Array<Record<string, unknown>>>([]);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [inspectorView, setInspectorView] = useState<"table" | "json">("table");
  const [studentPageResults, setStudentPageResults] = useState<StudentPageSyncResult[]>([]);
  const [syncingPages, setSyncingPages] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    const [sRes, qRes] = await Promise.all([
      fetch("/api/admin/cms/status", { credentials: "include" }),
      fetch("/api/admin/submissions", { credentials: "include" }),
    ]);
    if (sRes.ok) {
      setStatus((await sRes.json()) as CmsStatusPayload);
    }
    if (qRes.ok) {
      const data = (await qRes.json()) as { submissions?: FailedSubmission[] };
      setFailedRows((data.submissions || []).filter((s) => s.cmsSyncStatus !== "synced"));
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleBootstrap = async () => {
    setBusy(true);
    try {
      const res = await apiFetch("/api/admin/cms/sheets-bootstrap", {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
      };
      if (!res.ok || !data.success) {
        toast.error(data.error || "Google Sheets initialization failed.");
        return;
      }
      toast.success("Google Sheets schema synchronized.");
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const inspectSheetTab = async (tab: string) => {
    setSelectedTab(tab);
    setLoadingSheet(true);
    setSheetError(null);
    try {
      const res = await fetch(`/api/admin/cms/sheets-query?tab=${encodeURIComponent(tab)}`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = (await res.json()) as {
          records?: Array<Record<string, unknown>>;
          rows?: Array<Record<string, unknown>>;
          error?: string;
        };
        if (data.error) {
          setSheetError(data.error);
          toast.warning(data.error);
        }
        const resolvedRows = Array.isArray(data.records)
          ? data.records
          : Array.isArray(data.rows)
            ? data.rows
            : [];
        setSheetRows(resolvedRows);
      }
    } finally {
      setLoadingSheet(false);
    }
  };

  const retrySync = async (id: string) => {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/admin/submissions/${encodeURIComponent(id)}/cms-sync`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        cmsUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.success) {
        toast.error(data.error || "CMS sync failed.");
      } else {
        toast.success("CMS link generated", { description: data.cmsUrl });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const syncAllStudentPages = async () => {
    setSyncingPages(true);
    try {
      const res = await apiFetch("/api/admin/cms/sync-student-pages", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        results?: StudentPageSyncResult[];
        error?: string;
      };
      if (!res.ok || !data.success) {
        toast.error(data.error || "Could not synchronize student WordPress pages.");
        return;
      }
      setStudentPageResults(Array.isArray(data.results) ? data.results : []);
      const syncedCount = (data.results || []).filter((r) => r.synced).length;
      toast.success(`Synchronized ${syncedCount} student WordPress page(s).`);
      await loadAll();
    } finally {
      setSyncingPages(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            CMS &amp; Google Sheets Integration
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Monitor WordPress CMS publishing, initialize Google Sheets database tabs, and retry
            pending synchronizations.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh Health
        </button>
      </div>

      {/* Health Cards */}
      {status && (
        <section className="grid gap-5 md:grid-cols-2">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Globe className="h-5 w-5 text-indigo-600" />
                WordPress CMS ({status.wordpress.cmsOrigin || "Not Configured"})
              </div>
              {status.wordpress.connected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  <XCircle className="h-3.5 w-3.5" /> Auth / Connection Attention
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              Configured: {status.wordpress.configured ? "Yes (Server Env)" : "No"} · Post Type:{" "}
              <code>{status.wordpress.postType}</code>
              {status.wordpress.authenticatedUser
                ? ` · Authenticated as ${status.wordpress.authenticatedUser}`
                : ""}
            </p>
            {status.wordpress.error && (
              <p className="rounded-xl bg-rose-50 p-2.5 text-xs text-rose-700">
                {status.wordpress.error}
              </p>
            )}
            <button
              type="button"
              disabled={syncingPages}
              onClick={() => void syncAllStudentPages()}
              className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {syncingPages ? "Syncing Student Pages..." : "Sync All Student WordPress Pages"}
            </button>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Database className="h-5 w-5 text-emerald-600" />
                Google Sheets + Apps Script DB
              </div>
              {(status.googleSheets.webhookConfigured && status.googleSheets.webhookReachable) ||
              status.googleSheets.configured ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                </span>
              ) : status.googleSheets.webhookReachable ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  <XCircle className="h-3.5 w-3.5" /> Needs Webhook Secret
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  Not Verified
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              Sheet ID: {status.googleSheets.spreadsheetIdMasked || "Not configured"} · Service
              Account: {status.googleSheets.configured ? "Yes" : "No"} · Apps Script Reachable:{" "}
              {status.googleSheets.webhookReachable ? "Yes" : "No"} · Webhook Secret:{" "}
              {status.googleSheets.webhookConfigured ? "Configured" : "Not configured"}
            </p>
            {status.googleSheets.webhookReachable &&
              !status.googleSheets.webhookConfigured &&
              !status.googleSheets.configured && (
                <p className="rounded-xl bg-amber-50 p-2.5 text-xs text-amber-800">
                  Set <code>GOOGLE_SHEETS_WEBHOOK_SECRET</code> in server <code>.env</code> matching{" "}
                  <code>API_SHARED_SECRET</code> in Google Apps Script Script Properties.
                </p>
              )}
            <button
              type="button"
              disabled={busy}
              onClick={handleBootstrap}
              className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Bootstrap / Sync Schema Tabs
            </button>
          </div>
        </section>
      )}

      {studentPageResults.length > 0 && (
        <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
          <h2 className="text-base font-bold text-slate-900">
            Dedicated WordPress Student Pages ({studentPageResults.length})
          </h2>
          <div className="divide-y divide-slate-100">
            {studentPageResults.map((student) => (
              <div
                key={student.studentId}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    {student.name}
                    {student.applicationNumber ? ` (${student.applicationNumber})` : ""}
                  </p>
                  <p className="text-slate-500">
                    Videos synced: {student.videosSynced}
                    {student.wordpressPageId ? ` · Page ID ${student.wordpressPageId}` : ""}
                    {student.error ? ` · ${student.error}` : ""}
                  </p>
                </div>
                {student.wordpressPageUrl ? (
                  <a
                    href={student.wordpressPageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Open Student Page
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : (
                  <span className="rounded-lg bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                    Pending Sync
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Pending / Failed CMS Syncs */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-base font-bold text-slate-900">
          Pending or Failed CMS Synchronizations ({failedRows.length})
        </h2>
        {failedRows.length === 0 ? (
          <p className="text-xs text-emerald-700 font-medium">
            All submissions are synchronized cleanly with CMS.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {failedRows.map((row) => (
              <div
                key={row.submissionId}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    {row.title} ({row.studentName})
                  </p>
                  <p className="text-slate-500">
                    Status: {row.cmsSyncStatus} {row.cmsSyncError ? `· ${row.cmsSyncError}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void retrySync(row.submissionId)}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700"
                >
                  Retry CMS Upload
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Google Sheets Live Data Inspector */}
      <section className="rounded-3xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">Google Sheets Live Inspector</h2>
            <p className="text-xs text-slate-500">
              Inspect rows directly from your Apps Script database tabs.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1.5">
              {SHEET_TABS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => void inspectSheetTab(tab)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    selectedTab === tab
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setInspectorView("table")}
                className={`rounded-md px-2.5 py-1 ${
                  inspectorView === "table" ? "bg-slate-900 text-white" : "text-slate-600"
                }`}
              >
                Table
              </button>
              <button
                type="button"
                onClick={() => setInspectorView("json")}
                className={`rounded-md px-2.5 py-1 ${
                  inspectorView === "json" ? "bg-slate-900 text-white" : "text-slate-600"
                }`}
              >
                JSON
              </button>
            </div>
          </div>
        </div>
        {sheetError && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            {sheetError}
          </div>
        )}
        {loadingSheet ? (
          <p className="text-xs text-slate-500">Querying Apps Script database...</p>
        ) : sheetRows.length === 0 ? (
          <p className="text-xs text-slate-500">
            Select a worksheet tab above to fetch live rows from your Google Apps Script Web App.
          </p>
        ) : inspectorView === "json" ? (
          <pre className="max-h-72 overflow-auto rounded-2xl bg-slate-950 p-4 text-[11px] text-emerald-300">
            {JSON.stringify(sheetRows.slice(0, 25), null, 2)}
          </pre>
        ) : (
          <div className="max-h-80 overflow-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  {Object.keys(sheetRows[0] || {}).map((col) => (
                    <th key={col} className="whitespace-nowrap border-b border-slate-200 px-3 py-2">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sheetRows.slice(0, 25).map((row, rowIndex) => (
                  <tr key={rowIndex} className="hover:bg-slate-50">
                    {Object.keys(sheetRows[0] || {}).map((col) => {
                      const cell = String(row[col] ?? "");
                      const isHttp = /^https?:\/\//i.test(cell);
                      return (
                        <td
                          key={col}
                          className="max-w-[260px] truncate whitespace-nowrap px-3 py-2 text-slate-700"
                          title={cell}
                        >
                          {isHttp ? (
                            <a
                              href={cell}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
                            >
                              Open Link
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ) : (
                            cell || "—"
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
