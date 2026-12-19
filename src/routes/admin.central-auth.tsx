import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Download, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { EmptyPanel } from "../components/feedback";
import { useAdminStore } from "../lib/admin-store";
import { requestJson } from "../lib/csrf-fetch";

export const Route = createFileRoute("/admin/central-auth")({
  head: () => ({ meta: [{ title: "Candidate Auth — TRUSTGRID Admin" }] }),
  component: CentralAuthPage,
});

type Candidate = {
  candidateId: string;
  name: string;
  email: string;
  accountStatus: string;
  provisioningStatus: string;
  videoAccess: string;
  authLinked: boolean;
};

type DashboardResponse = {
  candidates: Candidate[];
  total: number;
  page: number;
  pageSize: number;
  stats: Record<string, unknown>;
};

const STAT_LABELS: Array<[string, string]> = [
  ["totalCandidates", "Total candidates"],
  ["accountsProvisioned", "Accounts provisioned"],
  ["pendingActivation", "Pending activation"],
  ["activeCandidates", "Active candidates"],
  ["suspendedCandidates", "Suspended candidates"],
  ["failedProvisioning", "Failed provisioning"],
];

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function CentralAuthPage() {
  const { isSuperAdmin } = useAdminStore();
  if (!isSuperAdmin) {
    return (
      <EmptyPanel icon={ShieldAlert} title="Super Admin access required">
        Candidate authentication management requires an active Super Admin session.
      </EmptyPanel>
    );
  }
  return <CentralAuthDashboard />;
}

function CentralAuthDashboard() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const query = new URLSearchParams({
      page: String(page),
      pageSize: "25",
      ...(search ? { search } : {}),
    });
    const result = await requestJson<DashboardResponse>(
      `/api/admin/central-auth/candidates?${query.toString()}`,
    );
    if (result.ok) {
      setData(result.data);
      setError(null);
    } else {
      setError(result.error);
    }
    setLoading(false);
  }, [page, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedRows = useMemo(
    () => data?.candidates.filter((candidate) => selected.includes(candidate.candidateId)) ?? [],
    [data, selected],
  );
  const stats = data?.stats ?? {};
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 25)));

  const runProvisioning = async (dryRun: boolean) => {
    if (!selected.length) {
      toast.error("Select one or more candidates first.");
      return;
    }
    if (!dryRun && selectedRows.some((candidate) => candidate.videoAccess !== "approved")) {
      toast.error("Approve Loom access for every selected candidate before sending invitations.");
      return;
    }
    if (
      !dryRun &&
      !window.confirm(
        `Send secure activation invitations to ${selected.length} selected candidate(s)?`,
      )
    ) {
      return;
    }
    const result = await requestJson<{
      counts: {
        requested: number;
        ready: number;
        invited: number;
        failed: number;
        needsReview: number;
      };
      results: Array<{ candidateId: string; status: string; errorCode?: string }>;
    }>("/api/admin/central-auth/provision", {
      method: "POST",
      body: { candidateIds: selected, dryRun },
    });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const counts = result.data.counts;
    toast.success(
      dryRun
        ? `Dry run complete: ${counts.ready} ready, ${counts.needsReview} need review.`
        : `Provisioning complete: ${counts.invited} invited, ${counts.failed} failed.`,
    );
    setSelected([]);
    await load();
  };

  const updateAccess = async (candidateId: string, status: string) => {
    const result = await requestJson(
      `/api/admin/central-auth/candidates/${encodeURIComponent(candidateId)}/video-access`,
      { method: "POST", body: { status } },
    );
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`Loom access set to ${status}.`);
    await load();
  };

  const exportCsv = () => {
    if (!data) return;
    const headers = [
      "Candidate ID",
      "Name",
      "Email",
      "Account Status",
      "Loom Access",
      "Video Status",
      "Test Status",
      "Hackathon Status",
      "Evaluation",
      "Provisioning Status",
    ];
    const rows = data.candidates.map((candidate) => [
      candidate.candidateId,
      candidate.name,
      candidate.email,
      candidate.accountStatus,
      candidate.videoAccess,
      "Not Integrated",
      "Not Integrated",
      "Not Integrated",
      "Not Integrated",
      candidate.provisioningStatus,
    ]);
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `central-auth-candidates-page-${page}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const runCandidateSync = async () => {
    setSyncing(true);
    const result = await requestJson<{
      summary: {
        sheetRowsAnalyzed: number;
        supabaseCandidates: number;
        accountsCreated: number;
        emailsConfirmed: number;
        localUsersHydrated: number;
        sheetsSynced: number;
        needsReview: number;
      };
    }>("/api/admin/central-auth/sync-candidates", { method: "POST" });
    setSyncing(false);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const s = result.data.summary;
    toast.success(
      `Synced ${s.supabaseCandidates} candidates (${s.accountsCreated} password accounts created, ${s.sheetsSynced} synced to Google Sheet).`,
    );
    await load();
  };

  const applySearch = () => {
    setPage(1);
    setSearch(searchInput.trim());
    setSelected([]);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-950">Central candidate authentication</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Manage Loom access and provision only selected, approved test candidates. Invitations
            are sent by Supabase Auth; no generated passwords are stored.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runCandidateSync()}
            disabled={loading || syncing}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
            {syncing ? "Syncing CSV & Sheet…" : "Sync CSV & Sheet Candidates"}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || syncing}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      <section
        aria-label="Authentication statistics"
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
      >
        {STAT_LABELS.map(([key, label]) => (
          <div key={key} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-bold text-slate-950">
              {typeof stats[key] === "number" ? String(stats[key]) : "—"}
            </p>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <label htmlFor="candidate-search" className="sr-only">
              Search candidates
            </label>
            <input
              id="candidate-search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applySearch();
              }}
              placeholder="Search name or email"
              className="min-w-52 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={applySearch}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              Search
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!data?.candidates.length}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export page CSV
            </button>
          </div>
          <span className="text-sm text-slate-500">{data?.total ?? 0} candidates</span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-y border-slate-100 py-3">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={Boolean(
                data?.candidates.length &&
                data.candidates.every((candidate) => selected.includes(candidate.candidateId)),
              )}
              onChange={(event) => {
                if (!data) return;
                const pageIds = data.candidates.map((candidate) => candidate.candidateId);
                setSelected((current) =>
                  event.target.checked
                    ? Array.from(new Set([...current, ...pageIds]))
                    : current.filter((id) => !pageIds.includes(id)),
                );
              }}
            />
            Select this page
          </label>
          <span className="mx-1 hidden h-5 border-l border-slate-200 sm:block" />
          <span className="text-xs text-slate-500">{selected.length} selected</span>
          <button
            type="button"
            onClick={() => void runProvisioning(true)}
            disabled={loading || selected.length === 0}
            className="rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-800 disabled:opacity-50"
          >
            Dry run
          </button>
          <button
            type="button"
            onClick={() => void runProvisioning(false)}
            disabled={loading || selected.length === 0}
            className="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            Send invitations
          </button>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[1150px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="p-2">Select</th>
                <th className="p-2">Candidate ID</th>
                <th className="p-2">Name / Email</th>
                <th className="p-2">Account</th>
                <th className="p-2">Loom access</th>
                <th className="p-2">Video</th>
                <th className="p-2">Test</th>
                <th className="p-2">Hackathon</th>
                <th className="p-2">Evaluation</th>
                <th className="p-2">Provisioning</th>
                <th className="p-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data?.candidates.map((candidate) => (
                <tr key={candidate.candidateId} className="border-b border-slate-100 align-top">
                  <td className="p-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${candidate.name || candidate.email}`}
                      checked={selected.includes(candidate.candidateId)}
                      onChange={(event) =>
                        setSelected((current) =>
                          event.target.checked
                            ? [...current, candidate.candidateId]
                            : current.filter((id) => id !== candidate.candidateId),
                        )
                      }
                    />
                  </td>
                  <td className="max-w-40 break-all p-2 font-mono">{candidate.candidateId}</td>
                  <td className="p-2">
                    <p className="font-semibold text-slate-900">
                      {candidate.name || "Name missing"}
                    </p>
                    <p className="mt-1 break-all text-slate-500">
                      {candidate.email || "Email missing"}
                    </p>
                  </td>
                  <td className="p-2">{candidate.accountStatus}</td>
                  <td className="p-2">{candidate.videoAccess.replaceAll("_", " ")}</td>
                  <td className="p-2">Not Integrated</td>
                  <td className="p-2">Not Integrated</td>
                  <td className="p-2">Not Integrated</td>
                  <td className="p-2">Not Integrated</td>
                  <td className="p-2">{candidate.provisioningStatus.replaceAll("_", " ")}</td>
                  <td className="p-2">
                    <select
                      aria-label={`Loom access for ${candidate.email}`}
                      value=""
                      onChange={(event) => {
                        if (event.target.value)
                          void updateAccess(candidate.candidateId, event.target.value);
                      }}
                      className="rounded border border-slate-300 bg-white p-1.5"
                    >
                      <option value="">Change access…</option>
                      <option value="approved">Approve</option>
                      <option value="active">Activate</option>
                      <option value="suspended">Suspend</option>
                      <option value="revoked">Revoke</option>
                    </select>
                  </td>
                </tr>
              ))}
              {data && data.candidates.length === 0 && (
                <tr>
                  <td colSpan={11} className="p-8 text-center text-sm text-slate-500">
                    No candidates match this search.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <footer className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => {
              setPage((current) => Math.max(1, current - 1));
              setSelected([]);
            }}
            disabled={page <= 1 || loading}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"
          >
            Previous
          </button>
          <span className="text-sm text-slate-500">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            onClick={() => {
              setPage((current) => Math.min(totalPages, current + 1));
              setSelected([]);
            }}
            disabled={page >= totalPages || loading}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"
          >
            Next
          </button>
        </footer>
        <p className="mt-3 text-xs text-slate-500">
          Video submissions, tests, hackathons, and evaluations remain marked Not Integrated until
          their existing sources are migrated and mapped safely. CSV export includes the current
          page.
        </p>
      </section>
    </div>
  );
}
