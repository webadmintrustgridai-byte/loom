import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Database, ExternalLink, Globe, RefreshCw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { DataTable, type Column } from "../components/data-table";
import { LoadingPanel, Notice } from "../components/feedback";
import { requestJson, type ApiResult } from "../lib/csrf-fetch";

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
  portalStudentPageUrl?: string;
  videosSynced: number;
  error?: string;
};

type StudentPageBatch = {
  results: StudentPageSyncResult[];
  totalStudents: number;
  next: string | null;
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
  const [selectedTab, setSelectedTab] = useState<string | null>(null);
  const [sheetRows, setSheetRows] = useState<Array<Record<string, unknown>>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [studentPageResults, setStudentPageResults] = useState<StudentPageSyncResult[]>([]);
  const [pageProgress, setPageProgress] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    const [health, queue] = await Promise.all([
      requestJson<CmsStatusPayload>("/api/admin/cms/status"),
      requestJson<{ submissions: FailedSubmission[] }>("/api/admin/submissions"),
    ]);
    if (health.ok) setStatus(health.data);
    if (queue.ok) {
      setFailedRows(queue.data.submissions.filter((s) => s.cmsSyncStatus !== "synced"));
    }
    setLoadError(!health.ok ? health.error : !queue.ok ? queue.error : null);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleBootstrap = async () => {
    setBusy(true);
    const result = await requestJson<{ success: boolean; error?: string }>(
      "/api/admin/cms/sheets-bootstrap",
      { method: "POST" },
    );
    setBusy(false);
    if (result.ok && result.data.success) {
      toast.success("Google Sheets is set up.");
      await loadAll();
    } else {
      toast.error(
        (result.ok ? result.data.error : result.error) ?? "Google Sheets could not be set up.",
      );
    }
  };

  const handleSyncAllSheets = async (clearFirst = false) => {
    setBusy(true);
    const result = await requestJson<{
      success: boolean;
      usersCount?: number;
      videosCount?: number;
      submissionsCount?: number;
      reason?: string;
      error?: string;
    }>("/api/admin/cms/sheets-sync-all", {
      method: "POST",
      body: JSON.stringify({ clearFirst }),
    });
    setBusy(false);
    if (result.ok && result.data.success) {
      toast.success(
        `${clearFirst ? "Reset all tabs & captured" : "Synced"} ${result.data.usersCount ?? 0} users and ${result.data.videosCount ?? 0} videos to Google Sheets.`,
      );
      await loadAll();
    } else {
      toast.error(
        (result.ok ? result.data.reason || result.data.error : result.error) ??
          "Google Sheets full sync failed.",
      );
    }
  };

  const inspectSheetTab = async (tab: string) => {
    setSelectedTab(tab);
    setLoadingSheet(true);
    setSheetError(null);
    setSheetRows([]);
    const result = await requestJson<{
      records: Array<Record<string, unknown>>;
      error?: string;
    }>(`/api/admin/cms/sheets-query?tab=${encodeURIComponent(tab)}`);
    if (result.ok) setSheetRows(result.data.records);
    setSheetError((result.ok ? result.data.error : result.error) ?? null);
    setLoadingSheet(false);
  };
  const sheetColumns = useMemo<Column<Record<string, unknown>>[]>(
    () =>
      Object.keys(sheetRows[0] ?? {}).map((name, index) => ({
        id: name,
        header: name,
        required: index === 0,
        value: (row) => String(row[name] ?? ""),
        cell: (row) => <SheetCell value={String(row[name] ?? "")} />,
      })),
    [sheetRows],
  );

  const retrySync = async (id: string) => {
    setBusy(true);
    const result = await requestJson(`/api/admin/submissions/${encodeURIComponent(id)}/cms-sync`, {
      method: "POST",
    });
    setBusy(false);
    if (result.ok) toast.success("Published to the CMS.");
    else toast.error(result.error);
    await loadAll();
  };

  const syncAllStudentPages = async () => {
    const results: StudentPageSyncResult[] = [];
    let next: string | null = "";
    setPageProgress("Updating pages…");
    while (next !== null) {
      const batch: ApiResult<StudentPageBatch> = await requestJson<StudentPageBatch>(
        `/api/admin/cms/sync-student-pages?after=${encodeURIComponent(next)}`,
        { method: "POST" },
      );
      if (!batch.ok) {
        setPageProgress(null);
        toast.error(`Stopped after ${results.length} student pages. ${batch.error}`);
        return;
      }
      results.push(...batch.data.results);
      next = batch.data.next;
      setStudentPageResults([...results]);
      setPageProgress(`Updating pages… ${results.length} of ${batch.data.totalStudents}`);
    }
    setPageProgress(null);
    const synced = results.filter((r) => r.synced).length;
    toast[synced === results.length ? "success" : "warning"](
      `${synced} of ${results.length} student pages are up to date.`,
    );
    await loadAll();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            CMS and Google Sheets
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Check both connections and retry anything that did not go through.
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

      {loadError && <Notice onRetry={() => void loadAll()}>{loadError}</Notice>}
      {!status && !loadError && <LoadingPanel label="Checking connections…" />}
      {/* Health Cards */}
      {status && (
        <section className="grid gap-5 md:grid-cols-2">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 break-all font-bold text-slate-900">
                <Globe className="h-5 w-5 text-indigo-600" />
                WordPress CMS ({status.wordpress.cmsOrigin || "Not Configured"})
              </div>
              {status.wordpress.connected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Connected
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  <XCircle className="h-3.5 w-3.5" /> Needs attention
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              Configured: {status.wordpress.configured ? "Yes" : "No"} · Post Type:{" "}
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
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pageProgress !== null}
                onClick={() => void syncAllStudentPages()}
                className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {pageProgress ?? "Sync All Student WordPress Pages"}
              </button>
              <Link
                to="/admin/cms-pages"
                className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                Open CMS Pages Directory
              </Link>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 break-all font-bold text-slate-900">
                <Database className="h-5 w-5 text-emerald-700" />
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
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBootstrap()}
                className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                Bootstrap / Sync Schema Tabs
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncAllSheets(false)}
                className="rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                Sync All Users & 5 Videos to Sheet
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncAllSheets(true)}
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-60"
              >
                Reset Sheet Tabs & Re-Capture All
              </button>
            </div>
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
                  <p className="text-slate-600">
                    Videos synced: {student.videosSynced}
                    {student.wordpressPageId ? ` · Page ID ${student.wordpressPageId}` : ""}
                    {student.error ? ` · ${student.error}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to="/admin/students/$studentId"
                    params={{ studentId: student.studentId }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    In-App 5-Video Page
                  </Link>
                  {student.wordpressPageUrl ? (
                    <a
                      href={student.wordpressPageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      Open WordPress Page
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="rounded-lg bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                      Pending Sync
                    </span>
                  )}
                </div>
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
            Every submission is up to date in the CMS.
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
                  <p className="text-slate-600">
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
            <p className="text-xs text-slate-600">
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
          </div>
        </div>
        {sheetError && <Notice tone="warning">{sheetError}</Notice>}
        {selectedTab === null ? (
          <p className="text-xs text-slate-600">Choose a worksheet to see its rows.</p>
        ) : (
          !sheetError && (
            <DataTable
              key={selectedTab}
              name={`Sheet ${selectedTab}`}
              columns={sheetColumns}
              rows={sheetRows}
              rowKey={(row) => JSON.stringify(row)}
              loading={loadingSheet}
              emptyMessage="This worksheet is empty."
              searchPlaceholder="Search this worksheet"
            />
          )
        )}
      </section>
    </div>
  );
}

function SheetCell({ value }: { value: string }) {
  if (!/^https?:\/\//i.test(value)) {
    return <span className="block max-w-64 truncate @4xl:whitespace-nowrap">{value || "—"}</span>;
  }
  return (
    <a
      href={value}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-semibold text-indigo-700 hover:underline"
    >
      Open link
      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
    </a>
  );
}
