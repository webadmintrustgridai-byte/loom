import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileVideo2,
  Upload,
  Video,
} from "lucide-react";
import { requestJson } from "../lib/csrf-fetch";
import { formatDuration } from "../lib/videos";
import { LoadingPanel, Notice } from "./feedback";
import { CmsLink, StatusBadge } from "./status-badge";

type PortfolioSlot = {
  assignmentId: string;
  number: number;
  shortTitle: string;
  title: string;
  submitted: boolean;
  videoId?: string;
  submissionId?: string;
  videoTitle?: string;
  durationSec?: number;
  submissionMethod?: "recorded" | "uploaded";
  playbackUrl?: string;
  portalVideoUrl?: string;
  cmsUrl?: string;
  cmsMediaUrl?: string;
  cmsSyncStatus?: string;
  reviewStatus: string;
  reviewerName?: string;
  reviewDate?: string;
  comments?: string;
  rejectionReason?: string;
  resubmissionCount?: number;
  createdAt?: string;
};

type PortfolioPayload = {
  student: {
    id: string;
    candidateId?: string;
    name: string;
    email: string;
    phone: string;
    applicationNumber?: string;
    year?: string;
    semester?: string;
    createdAt: string;
    wordpressPageUrl?: string;
  };
  viewerRole: "student" | "reviewer" | "super_admin";
  completedCount: number;
  totalAssignments: number;
  slots: PortfolioSlot[];
};

export function StudentPortfolioView({
  studentId,
  backTo,
  backLabel = "Back",
  standaloneHeader = false,
}: {
  studentId: string;
  backTo?: "/admin/dashboard" | "/admin/cms" | "/student/dashboard";
  backLabel?: string;
  standaloneHeader?: boolean;
}) {
  const [data, setData] = useState<PortfolioPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await requestJson<PortfolioPayload>(
      `/api/students/${encodeURIComponent(studentId)}/portfolio`,
    );
    if (res.ok) {
      setData(res.data);
    } else {
      setError(res.error);
    }
    setLoading(false);
  }, [studentId]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  const content = (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {backTo && (
            <Link
              to={backTo}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {backLabel}
            </Link>
          )}
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {data ? `${data.student.name} — 5-Video Assessment` : "Candidate 5-Video Page"}
            </h1>
            <p className="text-xs text-slate-600">
              DeepMind – Video Assessment · Dedicated candidate submission & review view
            </p>
          </div>
        </div>
      </div>

      {loading && <LoadingPanel label="Loading candidate video submissions…" />}

      {!loading && error && (
        <div className="space-y-3">
          <Notice onRetry={() => void loadPortfolio()}>{error}</Notice>
          {standaloneHeader && (
            <div className="flex flex-wrap gap-2">
              <Link
                to="/student/login"
                className="inline-flex items-center rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Candidate Sign In
              </Link>
              <Link
                to="/admin/login"
                className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Admin / Reviewer Sign In
              </Link>
            </div>
          )}
        </div>
      )}

      {!loading && data && (
        <>
          <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                    {data.completedCount === data.totalAssignments ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" />
                    )}
                    {data.completedCount} of {data.totalAssignments} Videos Submitted
                  </span>
                  {data.student.applicationNumber && (
                    <span className="rounded-full bg-slate-100 px-3 py-1 font-mono text-xs text-slate-700">
                      {data.student.applicationNumber}
                    </span>
                  )}
                </div>
                <p className="text-sm text-slate-700">
                  {[data.student.email, data.student.phone].filter(Boolean).join(" · ")}
                </p>
                <p className="text-xs text-slate-500">
                  Registered {new Date(data.student.createdAt).toLocaleDateString()}
                  {data.student.candidateId ? ` · Candidate ID: ${data.student.candidateId}` : ""}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {data.student.wordpressPageUrl && (
                  <a
                    href={data.student.wordpressPageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Open WordPress CMS Page
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </div>
          </section>

          <section className="grid gap-5 md:grid-cols-2">
            {data.slots.map((slot) => {
              const isStaff = data.viewerRole === "super_admin" || data.viewerRole === "reviewer";
              return (
                <article
                  key={slot.assignmentId}
                  className="flex flex-col justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                          Topic {slot.number} · {slot.shortTitle}
                        </span>
                        <h2 className="mt-0.5 text-base font-bold text-slate-900">{slot.title}</h2>
                      </div>
                      <StatusBadge status={slot.reviewStatus} />
                    </div>

                    {slot.submitted && slot.playbackUrl ? (
                      <>
                        <video
                          src={slot.playbackUrl}
                          controls
                          playsInline
                          preload="metadata"
                          aria-label={`${data.student.name} — Video ${slot.number}`}
                          className="aspect-video w-full rounded-2xl bg-slate-950"
                        />
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>{formatDuration(slot.durationSec ?? 0)}</span>
                          <span>
                            {slot.submissionMethod === "recorded" ? "Recorded Live" : "Uploaded File"}
                          </span>
                          {slot.createdAt && (
                            <span>{new Date(slot.createdAt).toLocaleString()}</span>
                          )}
                          {slot.cmsSyncStatus && <CmsLink url={slot.cmsUrl} status={slot.cmsSyncStatus} />}
                        </div>
                        {slot.comments && (
                          <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                            <span className="font-semibold text-slate-900">Reviewer Notes: </span>
                            {slot.comments}
                          </div>
                        )}
                        {slot.rejectionReason && (
                          <div className="rounded-xl bg-rose-50 p-3 text-xs text-rose-800">
                            <span className="font-semibold">Reason: </span>
                            {slot.rejectionReason}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex min-h-36 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center">
                        <FileVideo2 className="h-7 w-7 text-slate-400" />
                        <p className="mt-2 text-xs font-semibold text-slate-700">
                          Not submitted yet
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Awaiting Video {slot.number} submission from candidate.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    {slot.submitted && slot.videoId ? (
                      <>
                        <Link
                          to="/videos/$videoId"
                          params={{ videoId: slot.videoId }}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Open Player
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                        {isStaff && slot.submissionId && (
                          <Link
                            to="/admin/reviews/$submissionId"
                            params={{ submissionId: slot.submissionId }}
                            className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            Review Video
                          </Link>
                        )}
                        {isStaff && slot.cmsMediaUrl && (
                          <a
                            href={slot.cmsMediaUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            WordPress Media
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </>
                    ) : (
                      !isStaff && (
                        <>
                          <Link
                            to="/student/assignments/$assignmentId/record"
                            params={{ assignmentId: slot.assignmentId }}
                            className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            <Video className="h-3.5 w-3.5" />
                            Record Video
                          </Link>
                          <Link
                            to="/student/upload"
                            search={{ assignmentId: slot.assignmentId }}
                            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            Upload
                          </Link>
                        </>
                      )
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        </>
      )}
    </div>
  );

  if (standaloneHeader) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl space-y-6">
          <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5">
            <div className="flex items-center gap-3">
              <img
                src="/trustgrid-logo.png"
                alt="TRUSTGRID.AI"
                className="h-7 w-auto object-contain"
              />
              <span className="text-xs font-semibold text-slate-600">
                DeepMind – Video Assessment
              </span>
            </div>
            <Link
              to="/"
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Portal Home
            </Link>
          </header>
          {content}
        </div>
      </div>
    );
  }

  return content;
}
