import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  Clapperboard,
  Search,
  Trash2,
  Eye,
  Play,
  CheckSquare,
  Square,
  LayoutGrid,
  List,
  Edit3,
  AlertCircle,
  CheckCircle,
  Loader2,
  Filter,
  X,
  Save,
  Upload,
  FileVideo,
  Link2,
  Check,
  Shield,
  Users,
} from "lucide-react";
import { useVideos } from "@/lib/video-store";
import { formatDuration, formatDate, type Video } from "@/lib/videos";
import { VideoCard, EmptyState, Thumbnail } from "@/components/video-card";
import { SCREENING_ASSIGNMENTS } from "@/lib/assignments";

export const Route = createFileRoute("/_shell/admin/videos")({
  head: () => ({
    meta: [
      { title: "Video Management — TRUSTGRID" },
      {
        name: "description",
        content:
          "Search, filter, edit metadata, and manage video recordings across your organization.",
      },
    ],
  }),
  component: VideoManagementPage,
});

export function StatusBadge({ status }: { status?: string | undefined }) {
  const s = (status || "Published").toLowerCase();

  if (s === "published" || s === "ready") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
        Published
      </span>
    );
  }
  if (s === "processing" || s === "uploading") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400 border border-blue-500/20 animate-pulse">
        <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
        Processing
      </span>
    );
  }
  if (s === "needs review" || s === "flagged") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400 border border-amber-500/20">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        Needs Review
      </span>
    );
  }
  if (s === "failed" || s === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-bold text-destructive border border-destructive/20">
        <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
        {s === "rejected" ? "Rejected" : "Failed"}
      </span>
    );
  }
  if (s === "draft") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground border">
        <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
        Draft
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold text-foreground capitalize">
      {status}
    </span>
  );
}

function VideoManagementPage() {
  const { videos, remove, updateVideo, uploadVideoFile, user, loading, error } = useVideos();
  const isSuperAdminUser =
    user?.role === "super_admin" || user?.userCategory === "super_admin" || user?.role === "admin";

  type ScreeningAssignmentSlot = {
    assignmentId: string;
    assignmentTitle: string;
    status: "Submitted" | "Completed" | "Processing" | "Failed" | "Pending";
    videoId?: string;
    cmsUrl?: string;
    playbackUrl?: string;
    durationSec?: number;
    createdAt?: string;
    transcriptionStatus?: string;
    speechAnalytics?: Video["speechAnalytics"];
  };
  type StudentSummaryRow = {
    id: string;
    name: string;
    email: string;
    accountStatus: string;
    createdAt?: string;
    completedCount: number;
    totalAssignments: number;
    overallStatus: string;
    assignments: Record<string, ScreeningAssignmentSlot>;
  };
  type ScreeningSummaryResponse = {
    stats: {
      totalStudents: number;
      totalExpectedSubmissions: number;
      totalSubmissions: number;
      completedAssignments: number;
      completedStudents: number;
      pendingAssignments: number;
      processingVideos: number;
      failedSubmissions: number;
    };
    students: StudentSummaryRow[];
  };

  const [screeningSummary, setScreeningSummary] = useState<ScreeningSummaryResponse | null>(null);
  const [selectedStudent, setSelectedStudent] = useState<StudentSummaryRow | null>(null);
  const [assignmentFilter, setAssignmentFilter] = useState("all");

  useEffect(() => {
    if (!isSuperAdminUser || !user?.id) return;
    fetch("/api/admin/screening-summary", {
      credentials: "include",
      headers: { "x-user-id": user.id },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.stats && Array.isArray(data.students)) {
          setScreeningSummary(data as ScreeningSummaryResponse);
        }
      })
      .catch(() => {});
  }, [isSuperAdminUser, user?.id, videos.length]);

  const [search, setSearch] = useState("");
  const [userFilter, setUserFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [visibilityFilter, setVisibilityFilter] = useState("all");
  const [copiedVideoId, setCopiedVideoId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  // Upload Video Modal state (file picker + drag-and-drop)
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Edit Video Modal state
  const [editingVideo, setEditingVideo] = useState<Video | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editCategory, setEditCategory] = useState("Product Walkthroughs");
  const [editTags, setEditTags] = useState("");
  const [editVisibility, setEditVisibility] = useState<"public" | "unlisted" | "private">("public");
  const [editStatus, setEditStatus] = useState<string>("Published");
  const [savingEdit, setSavingEdit] = useState(false);
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);

  // Delete confirmation modal state
  const [deleteModalVideo, setDeleteModalVideo] = useState<Video | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const applyUploadFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("video/") && !/\.(mp4|webm|mov|mkv|ogg)$/i.test(file.name)) {
      setUploadError("Invalid file format. Please upload MP4, WebM, MOV, MKV, or OGG.");
      setSelectedFile(null);
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      setUploadError("File exceeds 500 MB upload limit.");
      setSelectedFile(null);
      return;
    }
    setUploadError(null);
    setSelectedFile(file);
    if (!uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.[^/.]+$/, ""));
    }
  };

  const handleUploadSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedFile) {
      setUploadError("Please select or drop a video file to upload.");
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
        (pct) => setUploadProgress(pct),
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
      }, 800);
    } catch (err) {
      setUploading(false);
      setUploadError(err instanceof Error ? err.message : "Upload failed. Please retry.");
    }
  };

  const uploaderOptions = Array.from(
    new Map(
      videos
        .filter((v) => v.author?.name || v.ownerId)
        .map((v) => [
          v.ownerId || v.author?.id || "unknown",
          v.author?.name || v.author?.email || v.ownerId || "Unknown",
        ]),
    ).entries(),
  );

  const filtered = videos.filter((v) => {
    const matchesSearch =
      v.title.toLowerCase().includes(search.toLowerCase()) ||
      v.id.toLowerCase().includes(search.toLowerCase()) ||
      (v.author?.name && v.author.name.toLowerCase().includes(search.toLowerCase())) ||
      (v.tags && v.tags.some((t) => t.toLowerCase().includes(search.toLowerCase())));

    const matchesUser =
      userFilter === "all" || v.ownerId === userFilter || v.author?.id === userFilter;

    const matchesAssignment =
      assignmentFilter === "all" ||
      v.assignmentId === assignmentFilter ||
      (v.assignmentTitle || "").toLowerCase() ===
        (SCREENING_ASSIGNMENTS.find((a) => a.id === assignmentFilter)?.title || "").toLowerCase();

    const vStatus = (v.status || "Published").toLowerCase();
    const matchesStatus =
      statusFilter === "all" ||
      vStatus === statusFilter.toLowerCase() ||
      (statusFilter === "Published" && (vStatus === "published" || vStatus === "ready")) ||
      (statusFilter === "Needs Review" && (vStatus === "needs review" || vStatus === "flagged"));

    const matchesVisibility = visibilityFilter === "all" || v.visibility === visibilityFilter;

    return matchesSearch && matchesUser && matchesAssignment && matchesStatus && matchesVisibility;
  });

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  const selectAll = () => {
    if (selectedIds.length === filtered.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((v) => v.id));
    }
  };

  const openEditModal = (v: Video) => {
    const canEdit =
      user?.role === "super_admin" ||
      user?.role === "admin" ||
      v.ownerId === user?.id ||
      v.author?.id === user?.id;
    if (!canEdit) {
      setPageNotice(
        "Unauthorized: You can only edit videos you own or with administrator permissions.",
      );
      return;
    }
    setPageNotice(null);
    setEditingVideo(v);
    setEditTitle(v.title);
    setEditDesc(v.description || "");
    setEditCategory(v.category || "Product Walkthroughs");
    setEditTags((v.tags || []).join(", "));
    setEditVisibility(v.visibility || "public");
    setEditStatus(v.status || "Published");
    setEditSuccessMsg(null);
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVideo) return;
    setSavingEdit(true);
    setEditSuccessMsg(null);

    try {
      const parsedTags = editTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      await updateVideo(editingVideo.id, {
        title: editTitle.trim() || editingVideo.title,
        description: editDesc.trim(),
        category: editCategory,
        tags: parsedTags,
        visibility: editVisibility,
        shared: editVisibility !== "private",
        status: editStatus as Video["status"],
      });
      setEditSuccessMsg("Video metadata updated successfully!");
      setTimeout(() => {
        setSavingEdit(false);
        setEditingVideo(null);
        setEditSuccessMsg(null);
      }, 700);
    } catch (err) {
      console.error(err);
      setSavingEdit(false);
      setPageNotice("Failed to update video metadata.");
    }
  };

  const requestDelete = (v: Video) => {
    const canDel = user?.role === "admin" || v.ownerId === user?.id || v.author?.id === user?.id;
    if (!canDel) {
      setPageNotice("Unauthorized: You do not have permission to delete this video.");
      return;
    }
    setPageNotice(null);
    setDeleteModalVideo(v);
    setAuthError(null);
  };

  const confirmDelete = async () => {
    if (!deleteModalVideo) return;
    setDeleting(true);

    try {
      const ok = await remove(deleteModalVideo.id);
      if (ok) {
        setDeleteModalVideo(null);
        setSelectedIds((prev) => prev.filter((id) => id !== deleteModalVideo.id));
      } else {
        setAuthError("Failed to delete video. Check permissions.");
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Error deleting video.");
    } finally {
      setDeleting(false);
    }
  };

  const deleteBatchSelected = async () => {
    if (!confirm(`Permanently take down ${selectedIds.length} video(s)?`)) return;
    for (const id of selectedIds) {
      await remove(id);
    }
    setSelectedIds([]);
  };

  if (!isSuperAdminUser) {
    return (
      <EmptyState
        title="Access Denied — Super Admin Only"
        text="Students cannot access the Super Admin Screening Dashboard or view other students' private submissions."
        action={
          <Link to="/dashboard" className="btn btn-primary">
            Back to Student Dashboard
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary mb-1">
            <Clapperboard className="h-3.5 w-3.5" />
            <span>Platform Content Management System</span>
          </div>
          <h1 className="text-2xl font-black text-foreground sm:text-3xl tracking-tight">
            Video Management
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Search, filter by status, inspect details, edit metadata, and manage storage catalog.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setUploadError(null);
              setUploadSuccess(false);
              setUploadModalOpen(true);
            }}
            className="btn btn-primary text-xs font-bold shadow-glow"
          >
            <Upload className="h-4 w-4" /> Upload Video
          </button>
          <button
            onClick={() => setViewMode("table")}
            className={`btn p-2 text-xs rounded-xl ${
              viewMode === "table" ? "bg-card shadow-xs border font-bold" : "btn-ghost"
            }`}
            title="Table layout"
          >
            <List className="h-4 w-4" />
          </button>
          <button
            onClick={() => setViewMode("grid")}
            className={`btn p-2 text-xs rounded-xl ${
              viewMode === "grid" ? "bg-card shadow-xs border font-bold" : "btn-ghost"
            }`}
            title="Card grid layout"
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
        </div>
      </div>

      {pageNotice && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-destructive/30 bg-destructive/10 p-3 text-xs font-semibold text-destructive">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {pageNotice}
          </span>
          <button
            type="button"
            onClick={() => setPageNotice(null)}
            className="underline text-[11px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Super Admin Screening Dashboard KPI Stats (7 Metrics) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        <div className="p-4 rounded-2xl border bg-card shadow-card space-y-1">
          <span className="text-[11px] font-semibold text-muted-foreground">Total Students</span>
          <p className="text-2xl font-black text-foreground">
            {screeningSummary?.stats.totalStudents ?? uploaderOptions.length}
          </p>
        </div>
        <div className="p-4 rounded-2xl border bg-card shadow-card space-y-1">
          <span className="text-[11px] font-semibold text-muted-foreground">Expected Videos</span>
          <p className="text-2xl font-black text-foreground">
            {screeningSummary?.stats.totalExpectedSubmissions ?? uploaderOptions.length * 5}
          </p>
        </div>
        <div className="p-4 rounded-2xl border bg-card shadow-card space-y-1">
          <span className="text-[11px] font-semibold text-muted-foreground">Submitted Videos</span>
          <p className="text-2xl font-black text-foreground">
            {screeningSummary?.stats.totalSubmissions ?? videos.length}
          </p>
        </div>
        <div className="p-4 rounded-2xl border bg-card shadow-card space-y-1">
          <span className="text-[11px] font-semibold text-muted-foreground">Pending Videos</span>
          <p className="text-2xl font-black text-amber-600">
            {screeningSummary?.stats.pendingAssignments ?? 0}
          </p>
        </div>
        <div className="p-4 rounded-2xl border bg-card shadow-card space-y-1">
          <span className="text-[11px] font-semibold text-muted-foreground">Processing</span>
          <p className="text-2xl font-black text-blue-600">
            {screeningSummary?.stats.processingVideos ??
              videos.filter((v) => (v.status || "").toLowerCase() === "processing").length}
          </p>
        </div>
        <div className="p-4 rounded-2xl border bg-card shadow-card space-y-1">
          <span className="text-[11px] font-semibold text-muted-foreground">Failed</span>
          <p className="text-2xl font-black text-destructive">
            {screeningSummary?.stats.failedSubmissions ?? 0}
          </p>
        </div>
        <div className="p-4 rounded-2xl border bg-card shadow-card space-y-1">
          <span className="text-[11px] font-semibold text-muted-foreground">
            Completed Students
          </span>
          <p className="text-2xl font-black text-emerald-600">
            {screeningSummary?.stats.completedStudents ?? 0}
          </p>
        </div>
      </div>

      {/* Student-Wise Summary Table */}
      {screeningSummary && screeningSummary.students.length > 0 && (
        <section className="rounded-3xl border bg-card overflow-hidden shadow-card">
          <div className="flex items-center justify-between border-b bg-muted/30 px-4 py-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-black text-foreground">Student-Wise Screening Summary</h2>
            </div>
            <span className="text-xs text-muted-foreground">
              Select a student to review all 5 recordings & Speech Analytics
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/20 font-semibold text-muted-foreground">
                <tr>
                  <th className="p-3">Student Name</th>
                  <th className="p-3">1. Personal Intro</th>
                  <th className="p-3">2. Problem & Solution</th>
                  <th className="p-3">3. Adversity</th>
                  <th className="p-3">4. Career Vision</th>
                  <th className="p-3">5. Social Impact</th>
                  <th className="p-3">Overall Status</th>
                  <th className="p-3 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {screeningSummary.students.map((st) => (
                  <tr key={st.id} className="hover:bg-muted/20 transition">
                    <td className="p-3">
                      <p className="font-bold text-foreground">{st.name}</p>
                      <p className="text-[10px] text-muted-foreground">{st.email}</p>
                    </td>
                    {SCREENING_ASSIGNMENTS.map((a) => {
                      const slot = st.assignments[a.id];
                      const status = slot?.status || "Pending";
                      return (
                        <td key={a.id} className="p-3">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              status === "Submitted" || status === "Completed"
                                ? "bg-emerald-500/10 text-emerald-700"
                                : status === "Processing"
                                  ? "bg-blue-500/10 text-blue-700"
                                  : status === "Failed"
                                    ? "bg-destructive/10 text-destructive"
                                    : "bg-amber-500/10 text-amber-700"
                            }`}
                          >
                            {status}
                          </span>
                        </td>
                      );
                    })}
                    <td className="p-3 font-semibold">
                      {st.overallStatus} ({st.completedCount}/5)
                    </td>
                    <td className="p-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedStudent(st);
                          setUserFilter(st.id);
                        }}
                        className="btn btn-outline py-1 px-2.5 text-[11px] font-bold"
                      >
                        Review All 5
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Selected Student 4-Recording & Speech Analytics Inspector */}
      {selectedStudent && (
        <section className="rounded-3xl border border-primary/30 bg-card p-5 shadow-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <div>
              <h3 className="text-base font-black text-foreground">
                Student Review: {selectedStudent.name} ({selectedStudent.email})
              </h3>
              <p className="text-xs text-muted-foreground">
                Account Status: {selectedStudent.accountStatus} ·{" "}
                {selectedStudent.createdAt
                  ? `Registered: ${formatDate(selectedStudent.createdAt)} · `
                  : ""}
                Progress: {selectedStudent.completedCount}/5 Assignments
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedStudent(null);
                setUserFilter("all");
              }}
              className="btn btn-outline py-1 px-3 text-xs"
            >
              Close Student Review
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {SCREENING_ASSIGNMENTS.map((a) => {
              const slot = selectedStudent.assignments[a.id];
              const sa = slot?.speechAnalytics;
              return (
                <div key={a.id} className="rounded-2xl border bg-muted/20 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-foreground">
                      {a.number}. {a.title}
                    </span>
                    <span className="text-[11px] font-bold text-primary">
                      {slot?.status || "Pending"}
                    </span>
                  </div>
                  {slot?.videoId ? (
                    <>
                      {slot.playbackUrl && (
                        <video
                          controls
                          preload="metadata"
                          src={slot.playbackUrl}
                          className="w-full aspect-video rounded-xl bg-black"
                        />
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-muted-foreground">
                          Duration: {formatDuration(slot.durationSec || 0)}
                          {slot.createdAt ? ` · Submitted: ${formatDate(slot.createdAt)}` : ""} ·
                          STT: {slot.transcriptionStatus || "Not Started"}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              if (typeof window !== "undefined") {
                                await navigator.clipboard?.writeText(
                                  `${window.location.origin}/videos/${slot.videoId}`,
                                );
                                setCopiedVideoId(slot.videoId!);
                                setTimeout(() => setCopiedVideoId(null), 2000);
                              }
                            }}
                            className="btn btn-outline py-1 px-2 text-[10px]"
                          >
                            {copiedVideoId === slot.videoId ? "Copied!" : "Copy URL"}
                          </button>
                          <Link
                            to="/videos/$videoId"
                            params={{ videoId: slot.videoId }}
                            className="btn btn-primary py-1 px-2 text-[10px]"
                          >
                            Open CMS
                          </Link>
                        </div>
                      </div>
                      {sa ? (
                        <div className="rounded-xl border bg-card p-3 space-y-1.5 text-[11px]">
                          <div className="grid grid-cols-4 gap-1.5 text-center font-semibold">
                            <div>
                              <span className="block text-[10px] text-muted-foreground">Words</span>
                              {sa.totalWords}
                            </div>
                            <div>
                              <span className="block text-[10px] text-muted-foreground">
                                Sentences
                              </span>
                              {sa.totalSentences}
                            </div>
                            <div>
                              <span className="block text-[10px] text-muted-foreground">
                                Avg W/S
                              </span>
                              {sa.avgWordsPerSentence}
                            </div>
                            <div>
                              <span className="block text-[10px] text-muted-foreground">WPM</span>
                              {sa.wordsPerMinute}
                            </div>
                          </div>
                          <p className="text-muted-foreground line-clamp-3">
                            <strong>Transcript:</strong> {sa.transcriptText || "[Empty transcript]"}
                          </p>
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          Speech Analytics Status: {slot.transcriptionStatus || "Not Started"}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Not submitted yet by {selectedStudent.name}.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Toolbar: Search & Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Search */}
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search by title, creator, ID, tags…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field pl-8 py-1.5 text-xs"
          />
        </div>

        {/* Filter by User, Status & Visibility */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5 text-muted-foreground" />
            <select
              aria-label="Filter by user"
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              className="input-field text-xs py-1.5 sm:w-40 font-medium"
            >
              <option value="all">All Users</option>
              {uploaderOptions.map(([uid, uname]) => (
                <option key={uid} value={uid}>
                  {uname}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by assignment"
              value={assignmentFilter}
              onChange={(e) => setAssignmentFilter(e.target.value)}
              className="input-field text-xs py-1.5 sm:w-44 font-medium"
            >
              <option value="all">All Assignments</option>
              {SCREENING_ASSIGNMENTS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.number}. {a.title}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="input-field text-xs py-1.5 sm:w-36 font-medium"
            >
              <option value="all">All Statuses</option>
              <option value="Published">Published</option>
              <option value="Processing">Processing</option>
              <option value="Needs Review">Needs Review</option>
              <option value="Draft">Draft</option>
              <option value="Failed">Failed</option>
              <option value="Rejected">Rejected</option>
            </select>
          </div>

          <select
            value={visibilityFilter}
            onChange={(e) => setVisibilityFilter(e.target.value)}
            className="input-field text-xs py-1.5 sm:w-32"
          >
            <option value="all">All Visibility</option>
            <option value="public">Public</option>
            <option value="unlisted">Unlisted</option>
            <option value="private">Private</option>
          </select>
        </div>
      </div>

      {/* Batch Action Bar */}
      {selectedIds.length > 0 && (
        <div className="flex items-center justify-between rounded-2xl bg-primary/10 border border-primary/20 px-4 py-2.5 text-xs text-primary font-semibold animate-in slide-in-from-top-2 duration-150">
          <div className="flex items-center gap-2">
            <CheckSquare className="h-4 w-4" />
            <span>{selectedIds.length} video(s) selected</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                selectedIds.forEach((id) => updateVideo(id, { visibility: "public" }));
                setSelectedIds([]);
              }}
              className="btn btn-outline py-1 px-2.5 text-xs bg-card"
            >
              Set Public
            </button>
            <button
              onClick={() => {
                selectedIds.forEach((id) => updateVideo(id, { visibility: "private" }));
                setSelectedIds([]);
              }}
              className="btn btn-outline py-1 px-2.5 text-xs bg-card"
            >
              Set Private
            </button>
            <button onClick={deleteBatchSelected} className="btn btn-danger py-1 px-3 text-xs">
              <Trash2 className="h-3.5 w-3.5" /> Delete Selected
            </button>
          </div>
        </div>
      )}

      {/* Loading & Error States */}
      {loading && (
        <div className="p-12 text-center space-y-2">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-primary" />
          <p className="text-xs text-muted-foreground font-medium">Loading CMS catalog…</p>
        </div>
      )}

      {error && !loading && (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Error loading videos from server: {error}</span>
        </div>
      )}

      {/* Empty State */}
      {!loading && filtered.length === 0 && (
        <EmptyState
          title="No videos match your criteria"
          text="Try adjusting your search query or status filters to view catalog items."
          action={
            <button
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
                setVisibilityFilter("all");
              }}
              className="btn btn-outline text-xs"
            >
              Clear filters
            </button>
          }
        />
      )}

      {/* Card Grid Layout */}
      {!loading && filtered.length > 0 && viewMode === "grid" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((v) => (
            <div key={v.id} className="relative">
              <VideoCard video={v} />
              <div className="absolute top-5 left-5 z-10">
                <StatusBadge status={v.status} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Table Layout */}
      {!loading && filtered.length > 0 && viewMode === "table" && (
        <div className="rounded-3xl border bg-card overflow-hidden shadow-card">
          <table className="w-full text-left text-xs">
            <thead className="border-b bg-muted/40 font-semibold text-muted-foreground">
              <tr>
                <th className="p-3.5 w-10">
                  <button
                    onClick={selectAll}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    {selectedIds.length === filtered.length && filtered.length > 0 ? (
                      <CheckSquare className="h-4 w-4 text-primary" />
                    ) : (
                      <Square className="h-4 w-4" />
                    )}
                  </button>
                </th>
                <th className="p-3.5">Video Title & ID</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5">Owner / Creator</th>
                <th className="p-3.5">Duration</th>
                <th className="p-3.5">Access</th>
                <th className="p-3.5">Upload Date</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map((v) => (
                <tr key={v.id} className="hover:bg-muted/30 transition">
                  <td className="p-3.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(v.id)}
                      onChange={() => toggleSelect(v.id)}
                      className="rounded border-input accent-primary"
                    />
                  </td>
                  <td className="p-3.5">
                    <div className="flex items-center gap-3">
                      <Link to="/videos/$videoId" params={{ videoId: v.id }} className="shrink-0">
                        <div
                          className="h-10 w-16 rounded-lg grid place-items-center text-white overflow-hidden shadow-xs relative"
                          style={{
                            background: `linear-gradient(135deg, oklch(0.6 0.18 ${v.hue}), oklch(0.45 0.2 ${v.hue + 30}))`,
                          }}
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                        </div>
                      </Link>
                      <div>
                        <Link
                          to="/videos/$videoId"
                          params={{ videoId: v.id }}
                          className="font-bold text-foreground hover:text-primary transition line-clamp-1"
                        >
                          {v.title}
                        </Link>
                        <span className="text-[10px] font-mono text-muted-foreground">{v.id}</span>
                      </div>
                    </div>
                  </td>
                  <td className="p-3.5">
                    <StatusBadge status={v.status} />
                  </td>
                  <td className="p-3.5">
                    <p className="font-semibold">{v.author?.name || "Workspace Member"}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {v.author?.email || "internal"}
                    </p>
                  </td>
                  <td className="p-3.5 font-mono">{formatDuration(v.durationSec)}</td>
                  <td className="p-3.5">
                    <span className="rounded bg-muted px-2 py-0.5 text-[10px] font-bold capitalize text-foreground">
                      {v.visibility || "public"}
                    </span>
                  </td>
                  <td className="p-3.5 text-muted-foreground">{formatDate(v.createdAt)}</td>
                  <td className="p-3.5 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          if (typeof window !== "undefined") {
                            const url = `${window.location.origin}/videos/${v.id}`;
                            await navigator.clipboard?.writeText(url);
                            setCopiedVideoId(v.id);
                            setTimeout(() => setCopiedVideoId(null), 2000);
                          }
                        }}
                        className="btn btn-ghost p-1.5 text-foreground hover:text-primary"
                        title="Copy CMS URL"
                      >
                        {copiedVideoId === v.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Link2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <Link
                        to="/videos/$videoId"
                        params={{ videoId: v.id }}
                        className="btn btn-ghost p-1.5"
                        title="Open CMS video URL & player"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </Link>
                      <button
                        onClick={() => openEditModal(v)}
                        className="btn btn-ghost p-1.5 text-foreground hover:text-primary"
                        title="Edit title & description"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => requestDelete(v)}
                        className="btn btn-ghost p-1.5 text-destructive hover:bg-destructive/10"
                        title="Delete video (requires confirmation)"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Edit Video Details Modal */}
      {editingVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-overlay backdrop-blur-xs"
            onClick={() => setEditingVideo(null)}
          />
          <div className="relative w-full max-w-lg rounded-3xl border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b">
              <h3 className="text-base font-bold text-foreground">Edit Video Details</h3>
              <button onClick={() => setEditingVideo(null)} className="btn btn-ghost p-1">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={saveEdit} className="mt-4 space-y-4">
              <label className="block space-y-1 text-xs font-semibold">
                <span>Title *</span>
                <input
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="input-field"
                  disabled={savingEdit}
                />
              </label>

              <label className="block space-y-1 text-xs font-semibold">
                <span>Description</span>
                <textarea
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="input-field h-20 resize-none"
                  disabled={savingEdit}
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-semibold">
                  <span>Category</span>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value)}
                    className="input-field text-xs py-1.5"
                    disabled={savingEdit}
                  >
                    <option>Product Walkthroughs</option>
                    <option>Engineering & Code</option>
                    <option>Design Reviews</option>
                    <option>Bug Reports</option>
                    <option>Company Updates</option>
                    <option>General</option>
                  </select>
                </label>

                <label className="block space-y-1 text-xs font-semibold">
                  <span>Visibility</span>
                  <select
                    value={editVisibility}
                    onChange={(e) =>
                      setEditVisibility(e.target.value as "public" | "unlisted" | "private")
                    }
                    className="input-field text-xs py-1.5"
                    disabled={savingEdit}
                  >
                    <option value="public">Public</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="private">Private</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1 text-xs font-semibold">
                <span>Tags (comma-separated)</span>
                <input
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  placeholder="Demo, Walkthrough, Q3"
                  className="input-field text-xs"
                  disabled={savingEdit}
                />
              </label>

              <label className="block space-y-1 text-xs font-semibold">
                <span>Status</span>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="input-field text-xs py-1.5"
                  disabled={savingEdit}
                >
                  <option value="Published">Published</option>
                  <option value="Processing">Processing</option>
                  <option value="Needs Review">Needs Review</option>
                  <option value="Draft">Draft</option>
                  <option value="Failed">Failed</option>
                  <option value="Rejected">Rejected</option>
                </select>
              </label>

              {editSuccessMsg && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
                  <CheckCircle className="h-4 w-4 text-emerald-500" />
                  <span>{editSuccessMsg}</span>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditingVideo(null)}
                  className="btn btn-outline flex-1 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || !editTitle.trim()}
                  className="btn btn-primary flex-1 font-bold text-xs"
                >
                  {savingEdit ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…
                    </>
                  ) : (
                    <>
                      <Save className="h-3.5 w-3.5" /> Save Changes
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload Video Modal (File Picker + Drag-and-Drop + Progress + Retry) */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-overlay backdrop-blur-xs"
            onClick={() => !uploading && setUploadModalOpen(false)}
          />
          <div className="relative w-full max-w-lg rounded-3xl border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b">
              <div>
                <h3 className="text-base font-bold text-foreground">Upload Video to CMS</h3>
                <p className="text-[11px] text-muted-foreground">
                  Drag and drop a video file or browse from your computer.
                </p>
              </div>
              <button
                type="button"
                disabled={uploading}
                onClick={() => setUploadModalOpen(false)}
                className="btn btn-ghost p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="mt-4 space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/x-matroska,video/*"
                onChange={(e) => applyUploadFile(e.target.files?.[0])}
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
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (!uploading) applyUploadFile(e.dataTransfer.files?.[0]);
                }}
                className={`rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition ${
                  isDragging
                    ? "border-primary bg-primary/10 scale-[1.01]"
                    : selectedFile
                      ? "border-primary bg-primary/5"
                      : "border-muted-foreground/30 bg-muted/20 hover:border-primary/60"
                }`}
              >
                {selectedFile ? (
                  <div className="space-y-1">
                    <FileVideo className="mx-auto h-8 w-8 text-primary" />
                    <p className="text-xs font-bold text-foreground truncate max-w-xs mx-auto">
                      {selectedFile.name}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB •{" "}
                      {selectedFile.type || "video"}
                    </p>
                    <p className="text-[10px] text-primary font-semibold underline pt-1">
                      Click or drop another file to replace
                    </p>
                  </div>
                ) : (
                  <>
                    <Upload className="mx-auto h-8 w-8 text-muted-foreground mb-2" />
                    <p className="text-xs font-semibold text-foreground">
                      Drag & drop video here, or click to browse
                    </p>
                    <p className="text-[10px] text-muted-foreground mt-1">
                      MP4, WebM, MOV, MKV, OGG (max 500 MB)
                    </p>
                  </>
                )}
              </div>

              <label className="block space-y-1 text-xs font-semibold">
                <span>Title *</span>
                <input
                  required
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="e.g. Product Release Walkthrough"
                  className="input-field text-xs"
                  disabled={uploading}
                />
              </label>

              <label className="block space-y-1 text-xs font-semibold">
                <span>Description</span>
                <textarea
                  value={uploadDesc}
                  onChange={(e) => setUploadDesc(e.target.value)}
                  placeholder="Optional summary…"
                  className="input-field h-16 resize-none text-xs"
                  disabled={uploading}
                />
              </label>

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
                  <span>Visibility</span>
                  <select
                    value={uploadVisibility}
                    onChange={(e) =>
                      setUploadVisibility(e.target.value as "public" | "unlisted" | "private")
                    }
                    className="input-field text-xs py-1.5"
                    disabled={uploading}
                  >
                    <option value="public">Public</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="private">Private</option>
                  </select>
                </label>
              </div>

              {uploading && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-semibold">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> Uploading…
                    </span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all duration-200"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {uploadError && (
                <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1">
                  <p className="font-bold flex items-center gap-1">
                    <AlertCircle className="h-4 w-4" /> Upload Failed
                  </p>
                  <p>{uploadError}</p>
                </div>
              )}

              {uploadSuccess && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 font-semibold flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-emerald-600" />
                  <span>Video uploaded and saved to CMS storage!</span>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => setUploadModalOpen(false)}
                  className="btn btn-outline flex-1 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading || !selectedFile || !uploadTitle.trim()}
                  className="btn btn-primary flex-1 text-xs font-bold"
                >
                  {uploading
                    ? `Uploading (${uploadProgress}%)`
                    : uploadError
                      ? "Retry Upload"
                      : "Upload Video"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation & Authorization Modal */}
      {deleteModalVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-overlay backdrop-blur-xs"
            onClick={() => !deleting && setDeleteModalVideo(null)}
          />
          <div className="relative w-full max-w-md rounded-3xl border bg-card p-6 shadow-2xl animate-in zoom-in-95 duration-150 space-y-4">
            <div className="flex items-center gap-3 text-destructive">
              <div className="h-10 w-10 rounded-full bg-destructive/10 grid place-items-center shrink-0">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">Confirm Permanent Deletion</h3>
                <p className="text-xs text-muted-foreground">
                  This action requires authorization and cannot be undone.
                </p>
              </div>
            </div>

            <div className="rounded-2xl border bg-muted/30 p-3 space-y-1 text-xs">
              <p className="font-bold text-foreground truncate">{deleteModalVideo.title}</p>
              <p className="text-[11px] text-muted-foreground font-mono">
                ID: {deleteModalVideo.id}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Author: {deleteModalVideo.author?.name || "Workspace Member"}
              </p>
            </div>

            {authError && (
              <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                {authError}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                disabled={deleting}
                onClick={() => setDeleteModalVideo(null)}
                className="btn btn-outline flex-1 text-xs"
              >
                Cancel
              </button>
              <button
                disabled={deleting}
                onClick={confirmDelete}
                className="btn btn-danger flex-1 font-bold text-xs"
              >
                {deleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Deleting…
                  </>
                ) : (
                  "Confirm & Delete"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
