import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import {
  CheckCircle2,
  ExternalLink,
  FileVideo2,
  Globe,
  RefreshCw,
  Search,
  Users,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { LoadingPanel, Notice } from "../components/feedback";
import { StatusBadge } from "../components/status-badge";
import { useAdminStore } from "../lib/admin-store";
import { requestJson, type ApiResult } from "../lib/csrf-fetch";

export const Route = createFileRoute("/admin/cms-pages")({
  head: () => ({
    meta: [{ title: "CMS Pages Directory — DeepMind Admin — TRUSTGRID.AI" }],
  }),
  component: AdminCmsPagesDirectory,
});

type CmsSlotItem = {
  assignmentId: string;
  number: number;
  shortTitle: string;
  submitted: boolean;
  videoId?: string;
  submissionId?: string;
  reviewStatus: string;
  cmsSyncStatus?: string;
  cmsMediaUrl?: string;
  videoLink?: string;
  portalVideoUrl?: string;
};

type StudentCmsPageItem = {
  studentId: string;
  name: string;
  email: string;
  phone: string;
  applicationNumber: string;
  createdAt: string;
  wordpressPageId: string;
  wordpressPageUrl: string;
  cmsSyncStatus: "synced" | "pending";
  portalStudentPageUrl: string;
  submittedCount: number;
  totalAssignments: number;
  slots: CmsSlotItem[];
};

type CmsPagesPayload = {
  wordpress: {
    configured: boolean;
    connected: boolean;
    cmsOrigin: string | null;
    authenticatedUser?: string;
    parentPageId?: string | null;
    parentPageUrl?: string | null;
    wpAdminUrl?: string | null;
    error?: string;
  };
  pages: StudentCmsPageItem[];
};

type BatchSyncResponse = {
  results: Array<{ studentId: string; synced: boolean }>;
  totalStudents: number;
  next: string | null;
};

function AdminCmsPagesDirectory() {
  const { isSuperAdmin } = useAdminStore();
  const [data, setData] = useState<CmsPagesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"ALL" | "SYNCED" | "PENDING" | "WITH_VIDEOS" | "COMPLETE">(
    "ALL",
  );
  const [syncingAllProgress, setSyncingAllProgress] = useState<string | null>(null);
  const [syncingStudentId, setSyncingStudentId] = useState<string | null>(null);

  const loadPages = useCallback(async () => {
    setLoading(true);
    const res = await requestJson<CmsPagesPayload>("/api/admin/cms/pages");
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else {
      setError(res.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadPages();
  }, [loadPages]);

  const syncAllPages = async () => {
    let next: string | null = "";
    let count = 0;
    setSyncingAllProgress("Syncing WordPress CMS pages…");
    while (next !== null) {
      const batch: ApiResult<BatchSyncResponse> = await requestJson<BatchSyncResponse>(
        `/api/admin/cms/sync-student-pages?after=${encodeURIComponent(next)}`,
        { method: "POST" },
      );
      if (!batch.ok) {
        setSyncingAllProgress(null);
        toast.error(batch.error);
        return;
      }
      count += batch.data.results.length;
      next = batch.data.next;
      setSyncingAllProgress(`Synced ${count} of ${batch.data.totalStudents} candidate pages…`);
    }
    setSyncingAllProgress(null);
    toast.success("All candidate WordPress CMS pages are published and up to date.");
    await loadPages();
  };

  const syncSinglePage = async (student: StudentCmsPageItem) => {
    setSyncingStudentId(student.studentId);
    const res = await requestJson<BatchSyncResponse>(
      `/api/admin/cms/sync-student-pages?studentId=${encodeURIComponent(student.studentId)}`,
      { method: "POST" },
    );
    setSyncingStudentId(null);
    if (res.ok) {
      toast.success(`Published CMS page for ${student.name}.`);
      await loadPages();
    } else {
      toast.error(res.error);
    }
  };

  const pages = data?.pages ?? [];
  const filteredPages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pages.filter((item) => {
      if (filter === "SYNCED" && !item.wordpressPageUrl) return false;
      if (filter === "PENDING" && Boolean(item.wordpressPageUrl)) return false;
      if (filter === "WITH_VIDEOS" && item.submittedCount === 0) return false;
      if (filter === "COMPLETE" && item.submittedCount < item.totalAssignments) return false;
      if (!q) return true;
      return [item.name, item.email, item.phone, item.applicationNumber, item.wordpressPageUrl]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(q));
    });
  }, [pages, search, filter]);

  const stats = useMemo(() => {
    const published = pages.filter((p) => Boolean(p.wordpressPageUrl)).length;
    const totalVideos = pages.reduce((sum, p) => sum + p.submittedCount, 0);
    const completedAllFive = pages.filter((p) => p.submittedCount >= p.totalAssignments).length;
    return { total: pages.length, published, totalVideos, completedAllFive };
  }, [pages]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            CMS Pages Directory
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live candidate 5-video pages published on{" "}
            <span className="font-semibold text-slate-900">
              {data?.wordpress.cmsOrigin || "WordPress CMS"}
            </span>{" "}
            with clickable video media links and submission statuses.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.wordpress.parentPageUrl && (
            <a
              href={data.wordpress.parentPageUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Parent CMS Page
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {data?.wordpress.wpAdminUrl && (
            <a
              href={data.wordpress.wpAdminUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              WP Admin
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {isSuperAdmin && (
            <>
              <Link
                to="/admin/cms"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                CMS &amp; Sheets Settings
              </Link>
              <button
                type="button"
                disabled={syncingAllProgress !== null}
                onClick={() => void syncAllPages()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingAllProgress ? "animate-spin" : ""}`}
                />
                {syncingAllProgress ?? "Sync All Pages to CMS"}
              </button>
            </>
          )}
        </div>
      </div>

      {error && <Notice onRetry={() => void loadPages()}>{error}</Notice>}

      {data && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>WordPress Connection</span>
              {data.wordpress.connected ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-600" />
              )}
            </div>
            <p className="truncate text-sm font-bold text-slate-900">
              {data.wordpress.cmsOrigin || "Not configured"}
            </p>
            <p className="text-[11px] text-slate-500">
              {data.wordpress.connected
                ? `Authenticated: ${data.wordpress.authenticatedUser || "isiwebadmin"}`
                : data.wordpress.error || "Check CMS credentials"}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Published Student Pages</span>
              <Globe className="h-4 w-4 text-indigo-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900">
              {stats.published} <span className="text-sm font-normal text-slate-500">/ {stats.total}</span>
            </p>
            <p className="text-[11px] text-slate-500">Dedicated public URLs per candidate</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Submitted Videos Tracked</span>
              <FileVideo2 className="h-4 w-4 text-violet-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900">{stats.totalVideos}</p>
            <p className="text-[11px] text-slate-500">Across 5 screening topics</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Completed All 5 Videos</span>
              <Users className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900">{stats.completedAllFive}</p>
            <p className="text-[11px] text-slate-500">Candidates finishing full assessment</p>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search candidate name, email, phone, application number, or CMS URL…"
            className="h-9 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-500"
          />
        </div>
        <select
          aria-label="Filter CMS pages"
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
          className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700"
        >
          <option value="ALL">All candidates ({pages.length})</option>
          <option value="SYNCED">Published to CMS</option>
          <option value="PENDING">Pending CMS Publish</option>
          <option value="WITH_VIDEOS">With 1+ Video Submitted</option>
          <option value="COMPLETE">Completed 5 / 5</option>
        </select>
      </section>

      {loading && !data ? (
        <LoadingPanel label="Loading WordPress CMS pages…" />
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 font-semibold">Candidate</th>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold">Progress</th>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold">5 Assessment Videos</th>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold">CMS Status</th>
                  <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPages.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-600">
                      No candidates match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredPages.map((item) => (
                    <tr key={item.studentId} className="hover:bg-slate-50/80">
                      <td className="min-w-[230px] px-4 py-3.5 align-top">
                        <p className="whitespace-nowrap font-semibold text-slate-900">
                          {item.name}
                        </p>
                        <p className="whitespace-nowrap text-[11px] text-slate-600">{item.email}</p>
                        <p className="mt-0.5 whitespace-nowrap font-mono text-[11px] text-slate-500">
                          {[item.phone, item.applicationNumber].filter(Boolean).join(" · ")}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 align-top font-semibold tabular-nums text-slate-800">
                        {item.submittedCount} / {item.totalAssignments} Videos
                      </td>
                      <td className="px-3 py-3.5 align-top">
                        <div className="flex flex-wrap gap-1.5">
                          {item.slots.map((slot) =>
                            slot.submitted && slot.videoLink ? (
                              <a
                                key={slot.assignmentId}
                                href={slot.cmsMediaUrl || slot.videoLink}
                                target="_blank"
                                rel="noreferrer"
                                title={`Video ${slot.number}: ${slot.shortTitle} (${slot.reviewStatus})`}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                V{slot.number}: {slot.reviewStatus}
                                <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            ) : (
                              <span
                                key={slot.assignmentId}
                                className="whitespace-nowrap rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] text-slate-500"
                              >
                                V{slot.number}: Pending
                              </span>
                            ),
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 align-top">
                        <StatusBadge status={item.wordpressPageUrl ? "Completed" : "Pending"} />
                        {item.wordpressPageId && (
                          <p className="mt-1 text-[11px] text-slate-500">
                            WP Page #{item.wordpressPageId}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-right align-top">
                        <div className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                          {item.wordpressPageUrl ? (
                            <a
                              href={item.wordpressPageUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                            >
                              Open WordPress Page
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800">
                              Not Published
                            </span>
                          )}
                          <Link
                            to="/admin/students/$studentId"
                            params={{ studentId: item.studentId }}
                            className="whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            5-Video View
                          </Link>
                          {isSuperAdmin && (
                            <button
                              type="button"
                              disabled={syncingStudentId === item.studentId}
                              onClick={() => void syncSinglePage(item)}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${
                                  syncingStudentId === item.studentId ? "animate-spin" : ""
                                }`}
                              />
                              Sync
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
