import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Circle,
  Video as VideoIcon,
  Eye,
  HardDrive,
  Clock,
  Upload,
  Compass,
  ArrowRight,
  ShieldAlert,
  Users,
  Server,
  Sparkles,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Loader2,
  FileVideo,
  AlertCircle,
  Link2,
  Check,
  Award,
} from "lucide-react";
import { useState, useRef } from "react";
import { useVideos } from "@/lib/video-store";
import { EmptyState, VideoGrid } from "@/components/video-card";
import { filterAndSort } from "@/lib/videos";
import { SCREENING_ASSIGNMENTS } from "@/lib/assignments";

export const Route = createFileRoute("/_shell/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — TRUSTGRID" },
      {
        name: "description",
        content: "Overview of your recordings, stats, and CMS platform tools.",
      },
    ],
  }),
  component: DashboardPage,
});

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return "0 MB";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function DashboardPage() {
  const { videos, user, stats, uploadVideoFile } = useVideos();
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDesc, setUploadDesc] = useState("");
  const [uploadCategory, setUploadCategory] = useState("Product Walkthroughs");
  const [uploadVisibility, setUploadVisibility] = useState<"public" | "unlisted" | "private">(
    "public",
  );
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAdminUser =
    user?.role === "super_admin" || user?.userCategory === "super_admin" || user?.role === "admin";
  const myVideos = user
    ? videos.filter((v) => v.ownerId === user.id || v.author?.id === user.id)
    : [];
  const scopedVideos = isAdminUser ? videos : myVideos;
  const recent = filterAndSort(scopedVideos, "", "newest").slice(0, 6);

  // Compute live backend/client metrics
  const totalVideos = stats?.totalVideos ?? videos.length;
  const publishedVideos =
    stats?.publishedVideos ??
    videos.filter(
      (v) => (v.status || "Published").toLowerCase() === "published" || v.status === "ready",
    ).length;
  const processingVideos =
    stats?.processingVideos ??
    videos.filter((v) => (v.status || "").toLowerCase() === "processing").length;
  const needsReviewVideos =
    stats?.needsReviewVideos ??
    videos.filter(
      (v) => (v.status || "").toLowerCase() === "needs review" || v.status === "flagged",
    ).length;
  const failedVideos =
    stats?.failedVideos ??
    videos.filter((v) => ["failed", "rejected"].includes((v.status || "").toLowerCase())).length;

  const totalViews = stats?.totalViews ?? videos.reduce((acc, v) => acc + (v.views || 0), 0);
  const totalDurationSec =
    stats?.totalDurationSec ?? videos.reduce((acc, v) => acc + (v.durationSec || 0), 0);
  const totalMinutes = Math.round(totalDurationSec / 60);
  const computedBytes =
    stats?.storageUsedBytes ?? videos.reduce((acc, v) => acc + (v.fileSize || 0), 0);
  const storageUsed = formatBytes(computedBytes);

  const currentRole = user?.role || "creator";

  const applySelectedFile = (file: File | undefined) => {
    if (!file) return;

    // Validate video MIME type
    if (!file.type.startsWith("video/") && !/\.(mp4|webm|mov|mkv|ogg)$/i.test(file.name)) {
      setUploadError("Invalid file type: Please choose a valid video file (MP4, WebM, MOV, MKV).");
      setSelectedFile(null);
      return;
    }

    // Configurable size limit: 500 MB
    const maxSizeBytes = 500 * 1024 * 1024;
    if (file.size > maxSizeBytes) {
      setUploadError(
        `File too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Limit is 500 MB.`,
      );
      setSelectedFile(null);
      return;
    }

    setUploadError(null);
    setSelectedFile(file);
    if (!uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.[^/.]+$/, ""));
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    applySelectedFile(e.target.files?.[0]);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (uploading) return;
    applySelectedFile(e.dataTransfer.files?.[0]);
  };

  const handleRealUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setUploadError("Please select a video file from your computer to upload.");
      return;
    }
    if (!uploadTitle.trim()) {
      setUploadError("Video title is required.");
      return;
    }

    setUploading(true);
    setUploadProgress(0);
    setUploadError(null);
    setUploadSuccess(false);

    try {
      await uploadVideoFile(
        selectedFile,
        {
          title: uploadTitle.trim(),
          description: uploadDesc.trim(),
          category: uploadCategory,
          visibility: uploadVisibility,
          status: "Published",
          filename: selectedFile.name,
        },
        (pct) => {
          setUploadProgress(pct);
        },
      );

      setUploadSuccess(true);
      setTimeout(() => {
        setUploading(false);
        setUploadProgress(0);
        setSelectedFile(null);
        setUploadTitle("");
        setUploadDesc("");
        setUploadSuccess(false);
        setUploadModalOpen(false);
      }, 900);
    } catch (err) {
      console.error("Upload error:", err);
      setUploading(false);
      setUploadError(err instanceof Error ? err.message : "Failed to upload video to CMS");
    }
  };

  return (
    <div className="space-y-8">
      {/* Welcome Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-brand-gradient p-6 text-primary-foreground shadow-glow sm:p-8 lg:p-10">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex flex-wrap items-center gap-3">
              <div className="rounded-xl bg-white/95 p-1.5 shadow-sm">
                <img
                  src="/rit-logo.png"
                  alt="Ramco Institute of Technology"
                  className="h-9 w-auto object-contain"
                />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-black tracking-wider text-white">TRUSTGRID</span>
                <span className="text-xs font-semibold text-amber-200">
                  AI SDE/FDE Internship 2028 G3
                </span>
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur-md">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                <span>
                  {user?.userCategory === "organization" && user?.organization
                    ? `${user.organization} (${currentRole.replace("_", " ")})`
                    : user?.userCategory === "direct_user"
                      ? "Direct Personal Workspace"
                      : "Platform Role"}
                  : <strong className="capitalize">{currentRole.replace("_", " ")}</strong>
                </span>
              </div>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-4xl">
              Welcome back, {user?.name.split(" ")[0] ?? "Ruba"}!
            </h1>
            <p className="text-primary-foreground/80 text-sm sm:text-base leading-relaxed">
              {user?.userCategory === "organization"
                ? `Isolated organization workspace for ${user.organization || "your team"}. Record videos, manage enrolled members, and view team analytics.`
                : user?.userCategory === "direct_user"
                  ? "Your Personal Dashboard — record screen/camera videos, manage your personal media library, merge clips, and track personal analytics."
                  : "Capture high-fidelity screen and camera recordings, manage organizations & subscriptions, and review platform moderation queues."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {(currentRole === "super_admin" ||
              currentRole === "org_admin" ||
              currentRole === "admin" ||
              currentRole === "creator") && (
              <Link
                to="/record"
                className="btn bg-background text-primary hover:bg-background/90 px-5 py-3 font-bold shadow-card"
              >
                <Circle className="h-4 w-4 fill-recording text-recording animate-pulse" />
                <span>Start Recording</span>
              </Link>
            )}
            {isAdminUser && (
              <Link
                to="/admin/videos"
                className="btn bg-white/20 hover:bg-white/30 text-white backdrop-blur-md px-4 py-3 font-semibold"
              >
                <Award className="h-4 w-4" />
                <span>Super Admin Dashboard</span>
              </Link>
            )}
            <Link
              to="/videos"
              className="btn bg-black/20 hover:bg-black/30 text-white backdrop-blur-md px-4 py-3 font-semibold"
            >
              <VideoIcon className="h-4 w-4" />
              <span>My CMS Videos</span>
            </Link>
          </div>
        </div>

        {/* Ambient background blur elements */}
        <div className="absolute -right-10 -bottom-10 h-64 w-64 rounded-full bg-white/10 blur-3xl pointer-events-none" />
      </section>

      {/* Five Video Screening Assignments */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-black uppercase tracking-wider text-foreground flex items-center gap-2">
              <Award className="h-4 w-4 text-primary" />
              Student Video App — 5 Screening Video Assignments
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Record each assignment directly in the studio (maximum 4 minutes per recording).
              Submissions save automatically to CMS and trigger Speech Analytics.
            </p>
          </div>
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
            {
              SCREENING_ASSIGNMENTS.filter((a) =>
                myVideos.some(
                  (v) =>
                    v.assignmentId === a.id ||
                    v.title.toLowerCase().includes(a.title.toLowerCase()),
                ),
              ).length
            }{" "}
            / {SCREENING_ASSIGNMENTS.length} videos submitted
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {SCREENING_ASSIGNMENTS.map((assignment) => {
            const submission = myVideos.find(
              (v) =>
                v.assignmentId === assignment.id ||
                v.title.toLowerCase().includes(assignment.title.toLowerCase()) ||
                (v.category || "").toLowerCase() === assignment.title.toLowerCase(),
            );
            const locallyRecorded =
              typeof window !== "undefined" &&
              window.localStorage.getItem(`trustgrid_recorded_${assignment.id}`) === "1";
            const locallyRecording =
              typeof window !== "undefined" &&
              window.localStorage.getItem(`trustgrid_recording_${assignment.id}`) === "1";
            const isFailed =
              submission &&
              (["failed", "rejected"].includes((submission.status || "").toLowerCase()) ||
                submission.transcriptionStatus === "Failed");
            const isProcessing =
              submission &&
              (["processing", "uploading"].includes((submission.status || "").toLowerCase()) ||
                submission.transcriptionStatus === "Processing" ||
                submission.transcriptionStatus === "Queued");
            const statusLabel = submission
              ? isFailed
                ? "Failed"
                : isProcessing
                  ? "Processing"
                  : "Submitted"
              : locallyRecording
                ? "Recording"
                : locallyRecorded
                  ? "Recorded"
                  : "Not Started";

            return (
              <div
                key={assignment.id}
                className="rounded-2xl border bg-card p-5 shadow-card flex flex-col justify-between gap-4 hover:border-primary/40 transition"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-primary">
                      Video {assignment.number} of 5 · Duration: 4 Minutes
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        statusLabel === "Submitted"
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20"
                          : statusLabel === "Processing" || statusLabel === "Recording"
                            ? "bg-amber-500/10 text-amber-700 border border-amber-500/20"
                            : statusLabel === "Recorded"
                              ? "bg-blue-500/10 text-blue-700 border border-blue-500/20"
                              : statusLabel === "Failed"
                                ? "bg-destructive/10 text-destructive border border-destructive/20"
                                : "bg-muted text-muted-foreground border"
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <h3 className="text-base font-black text-foreground">{assignment.title}</h3>
                  <p className="text-xs font-medium text-foreground/80">
                    Focus: {assignment.focus}
                  </p>
                  <div className="rounded-xl bg-muted/30 p-3 space-y-1.5 border">
                    {assignment.sections.map((sec) => (
                      <div key={sec.title} className="text-[11px]">
                        <span className="font-bold text-foreground">
                          {sec.title} ({sec.durationLabel})
                        </span>
                        <span className="text-muted-foreground"> — {sec.points.join(" · ")}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t">
                  <Link
                    to="/assignments/$assignmentId/record"
                    params={{ assignmentId: assignment.id }}
                    className="btn btn-primary py-2 px-3.5 text-xs font-bold"
                  >
                    <Circle className="h-3.5 w-3.5 fill-current" />
                    <span>
                      {submission
                        ? "Retake / Re-record"
                        : statusLabel === "Recorded"
                          ? "Preview & Submit"
                          : "Start Recording"}
                    </span>
                  </Link>

                  {submission && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          if (typeof window !== "undefined") {
                            await navigator.clipboard?.writeText(
                              `${window.location.origin}/videos/${submission.id}`,
                            );
                            setCopiedId(submission.id);
                            setTimeout(() => setCopiedId(null), 2000);
                          }
                        }}
                        className="btn btn-outline py-1.5 px-2.5 text-xs"
                      >
                        {copiedId === submission.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedId === submission.id ? "Copied" : "Copy URL"}</span>
                      </button>
                      <Link
                        to="/videos/$videoId"
                        params={{ videoId: submission.id }}
                        className="btn btn-outline py-1.5 px-3 text-xs font-semibold"
                      >
                        Watch CMS
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Primary CMS Status Metrics Grid (Module 1 CMS Dashboard Requirements) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <VideoIcon className="h-3.5 w-3.5 text-primary" />
            CMS Video Catalog & Status Overview
          </h2>
          <span className="text-[11px] text-muted-foreground">Live backend data</span>
        </div>

        <div className="grid gap-4 grid-cols-2 lg:grid-cols-5">
          {/* Total Videos */}
          <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-semibold uppercase tracking-wider">Total Videos</span>
              <VideoIcon className="h-4 w-4 text-primary" />
            </div>
            <p className="text-2xl sm:text-3xl font-black text-foreground">{totalVideos}</p>
            <p className="text-[11px] text-muted-foreground">Across all libraries</p>
          </div>

          {/* Published Videos */}
          <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1 border-emerald-500/20">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Published
              </span>
              <CheckCircle className="h-4 w-4 text-emerald-500" />
            </div>
            <p className="text-2xl sm:text-3xl font-black text-emerald-600 dark:text-emerald-400">
              {publishedVideos}
            </p>
            <p className="text-[11px] text-muted-foreground">Live & streamable</p>
          </div>

          {/* Videos Being Processed */}
          <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1 border-blue-500/20">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                Processing
              </span>
              <Server className="h-4 w-4 text-blue-500" />
            </div>
            <p className="text-2xl sm:text-3xl font-black text-blue-600 dark:text-blue-400">
              {processingVideos}
            </p>
            <p className="text-[11px] text-muted-foreground">Ingest / transcode queue</p>
          </div>

          {/* Videos Requiring Review */}
          <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1 border-amber-500/20">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                Needs Review
              </span>
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            </div>
            <p className="text-2xl sm:text-3xl font-black text-amber-600 dark:text-amber-400">
              {needsReviewVideos}
            </p>
            <p className="text-[11px] text-muted-foreground">Pending moderation</p>
          </div>

          {/* Failed / Rejected Uploads */}
          <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1 border-destructive/20">
            <div className="flex items-center justify-between text-muted-foreground">
              <span className="text-xs font-semibold uppercase tracking-wider text-destructive">
                Failed Uploads
              </span>
              <XCircle className="h-4 w-4 text-destructive" />
            </div>
            <p className="text-2xl sm:text-3xl font-black text-destructive">{failedVideos}</p>
            <p className="text-[11px] text-muted-foreground">Requires attention</p>
          </div>
        </div>
      </section>

      {/* Secondary Engagement & Storage Stats */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-semibold uppercase tracking-wider">Total Views</span>
            <Eye className="h-4 w-4 text-blue-500" />
          </div>
          <p className="text-2xl font-black text-foreground">{totalViews.toLocaleString()}</p>
          <p className="text-[11px] text-emerald-600 font-medium">↑ Platform engagement active</p>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-semibold uppercase tracking-wider">Total Duration</span>
            <Clock className="h-4 w-4 text-purple-500" />
          </div>
          <p className="text-2xl font-black text-foreground">{totalMinutes}m</p>
          <p className="text-[11px] text-muted-foreground">Across all workspace media</p>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-card space-y-1">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-semibold uppercase tracking-wider">Private Storage</span>
            <HardDrive className="h-4 w-4 text-amber-500" />
          </div>
          <p className="text-2xl font-black text-foreground">{storageUsed}</p>
          <p className="text-[11px] text-muted-foreground">Secure local / S3 object store</p>
        </div>
      </section>

      {/* Role-Specific Quick Shortcuts for Admin & Moderator */}
      {(currentRole === "admin" || currentRole === "moderator") && (
        <section className="rounded-2xl border bg-gradient-to-r from-card to-muted/50 p-5 shadow-card">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              Quick Management Shortcuts ({currentRole.toUpperCase()})
            </h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Link
              to="/admin/moderation"
              className="flex items-center justify-between p-3.5 rounded-xl border bg-card hover:border-primary transition group"
            >
              <div className="flex items-center gap-3">
                <ShieldAlert className="h-5 w-5 text-amber-600" />
                <div>
                  <p className="text-sm font-bold">Review Queue</p>
                  <p className="text-xs text-muted-foreground">
                    Inspect reported videos ({needsReviewVideos})
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition" />
            </Link>

            {currentRole === "admin" && (
              <>
                <Link
                  to="/admin/videos"
                  className="flex items-center justify-between p-3.5 rounded-xl border bg-card hover:border-primary transition group"
                >
                  <div className="flex items-center gap-3">
                    <VideoIcon className="h-5 w-5 text-purple-600" />
                    <div>
                      <p className="text-sm font-bold">Video Management</p>
                      <p className="text-xs text-muted-foreground">
                        Search, filter & manage catalog
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition" />
                </Link>

                <Link
                  to="/admin/jobs"
                  className="flex items-center justify-between p-3.5 rounded-xl border bg-card hover:border-primary transition group"
                >
                  <div className="flex items-center gap-3">
                    <Server className="h-5 w-5 text-blue-600" />
                    <div>
                      <p className="text-sm font-bold">Processing Jobs</p>
                      <p className="text-xs text-muted-foreground">
                        Transcoder & AI tasks ({processingVideos})
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition" />
                </Link>
              </>
            )}
          </div>
        </section>
      )}

      {/* Recently Uploaded / Recorded Videos Section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold text-foreground">Recently uploaded videos</h2>
            <p className="text-xs text-muted-foreground">Latest recordings stored in CMS catalog</p>
          </div>
          <Link
            to="/videos"
            className="text-sm font-bold text-primary hover:underline flex items-center gap-1"
          >
            <span>View all in My Videos ({videos.length})</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {recent.length ? (
          <VideoGrid videos={recent} />
        ) : (
          <EmptyState
            title="No videos found"
            text="Record or upload your first video to start managing content."
            action={
              <Link to="/record" className="btn btn-primary">
                Record a video
              </Link>
            }
          />
        )}
      </section>

      {/* Real Video Upload Modal (Direct Browser to Backend Storage) */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-overlay backdrop-blur-xs"
            onClick={() => !uploading && setUploadModalOpen(false)}
          />
          <div className="relative w-full max-w-lg rounded-3xl border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-150">
            <h3 className="text-lg font-bold">Upload video file to CMS</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Upload video directly from your computer to private backend storage with automatic
              metadata indexing.
            </p>

            <form onSubmit={handleRealUpload} className="mt-5 space-y-4">
              {/* File Dropzone / Picker */}
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/x-matroska,video/*"
                onChange={handleFileSelect}
                className="hidden"
                disabled={uploading}
              />

              <div
                onClick={() => !uploading && fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!uploading) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition ${
                  isDragging
                    ? "border-primary bg-primary/10 scale-[1.01]"
                    : selectedFile
                      ? "border-primary bg-primary/5"
                      : "border-muted-foreground/30 bg-muted/20 hover:border-primary/60 hover:bg-muted/30"
                }`}
              >
                {selectedFile ? (
                  <div className="space-y-1">
                    <FileVideo className="mx-auto h-8 w-8 text-primary" />
                    <p className="text-xs font-bold text-foreground truncate max-w-xs mx-auto">
                      {selectedFile.name}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Size: {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB •{" "}
                      {selectedFile.type || "video"}
                    </p>
                    <p className="text-[10px] text-primary font-semibold underline pt-1">
                      Click to choose a different file
                    </p>
                  </div>
                ) : (
                  <>
                    <Upload className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
                    <p className="text-xs font-medium text-foreground">
                      Click to browse or choose video from computer
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-1">
                      Supports WebM, MP4, QuickTime (MOV), MKV (max 500 MB)
                    </p>
                  </>
                )}
              </div>

              {/* Title Input */}
              <label className="block space-y-1.5 text-xs font-semibold">
                <span>Video Title *</span>
                <input
                  required
                  placeholder="e.g. Q3 Architecture Walkthrough"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  className="input-field"
                  disabled={uploading}
                />
              </label>

              {/* Description Input */}
              <label className="block space-y-1.5 text-xs font-semibold">
                <span>Description</span>
                <textarea
                  placeholder="Provide context or summary for this recording…"
                  value={uploadDesc}
                  onChange={(e) => setUploadDesc(e.target.value)}
                  className="input-field h-16 resize-none"
                  disabled={uploading}
                />
              </label>

              {/* Category & Visibility */}
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-semibold">
                  <span>Category</span>
                  <select
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value)}
                    className="input-field text-xs py-1.5"
                    disabled={uploading}
                  >
                    <option>Product Walkthroughs</option>
                    <option>Engineering & Code</option>
                    <option>Design Reviews</option>
                    <option>Bug Reports</option>
                    <option>Company Updates</option>
                  </select>
                </label>

                <label className="block space-y-1 text-xs font-semibold">
                  <span>Access Permissions</span>
                  <select
                    value={uploadVisibility}
                    onChange={(e) =>
                      setUploadVisibility(e.target.value as "public" | "unlisted" | "private")
                    }
                    className="input-field text-xs py-1.5"
                    disabled={uploading}
                  >
                    <option value="public">Public (Shared)</option>
                    <option value="unlisted">Unlisted (Link only)</option>
                    <option value="private">Private (Restricted)</option>
                  </select>
                </label>
              </div>

              {/* Upload Progress Bar */}
              {uploading && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between text-xs font-medium">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      <span>Uploading to backend storage…</span>
                    </span>
                    <span className="font-bold">{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all duration-200"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Error Message with Retry */}
              {uploadError && (
                <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1.5">
                  <p className="font-bold flex items-center gap-1">
                    <AlertCircle className="h-4 w-4" /> Upload Failed
                  </p>
                  <p className="text-[11px]">{uploadError}</p>
                </div>
              )}

              {/* Success Message */}
              {uploadSuccess && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span>Upload confirmed by backend! Added to CMS catalog.</span>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => setUploadModalOpen(false)}
                  className="btn btn-outline flex-1"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading || !selectedFile || !uploadTitle.trim()}
                  className="btn btn-primary flex-1 font-bold"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Uploading ({uploadProgress}%)
                    </>
                  ) : uploadError ? (
                    "Retry Upload"
                  ) : (
                    "Upload to CMS"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
