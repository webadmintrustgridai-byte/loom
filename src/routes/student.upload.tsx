import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileVideo2,
  Maximize2,
  Trash2,
  Upload,
} from "lucide-react";
import {
  StudentSubmissionForm,
  type SubmittableVideoAsset,
} from "../components/student-submission-form";
import { VideoRecordingInstructions } from "../components/video-recording-instructions";
import {
  getAssignmentById,
  MAX_ASSIGNMENT_DURATION_SEC,
  MIN_ASSIGNMENT_DURATION_SEC,
} from "../lib/assignments";
import {
  ALLOWED_VIDEO_EXTENSIONS,
  detectVideoMagicBytes,
  MAX_VIDEO_FILE_SIZE_BYTES,
  MIN_VIDEO_FILE_SIZE_BYTES,
} from "../lib/validation";
import { captureVideoThumbnail } from "../lib/video-thumbnail";
import { formatDuration } from "../lib/videos";

type UploadSearch = {
  resubmit?: string;
  assignmentId?: string;
};

export const Route = createFileRoute("/student/upload")({
  validateSearch: (search: Record<string, unknown>): UploadSearch => {
    const out: UploadSearch = {};
    if (typeof search["resubmit"] === "string") out.resubmit = search["resubmit"];
    if (typeof search["assignmentId"] === "string") out.assignmentId = search["assignmentId"];
    return out;
  },
  head: () => ({
    meta: [{ title: "Upload Video — TRUSTGRID Student Portal" }],
  }),
  component: StudentUploadPage,
});

async function probeVideoFile(
  file: File,
  assignmentId?: string,
): Promise<{
  ok: boolean;
  error?: string;
  durationSec?: number;
  previewUrl?: string;
  thumbnailUrl?: string;
}> {
  const lower = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const mime = (file.type || "").toLowerCase();
  const allowedMimes = [
    "video/mp4",
    "video/quicktime",
    "video/x-msvideo",
    "video/avi",
    "video/msvideo",
    "video/webm",
  ];
  const hasAllowedMime = allowedMimes.some((m) => mime.startsWith(m));

  if (!hasAllowedExt && !hasAllowedMime) {
    return {
      ok: false,
      error: "Unsupported video format. Please upload MP4, MOV, AVI, or WEBM.",
    };
  }

  if (file.size < MIN_VIDEO_FILE_SIZE_BYTES) {
    return {
      ok: false,
      error: `File is too small (${file.size} bytes). Minimum size is 10 KB.`,
    };
  }
  if (file.size > MAX_VIDEO_FILE_SIZE_BYTES) {
    return {
      ok: false,
      error: "File exceeds maximum allowed size of 500 MB.",
    };
  }

  // Corrupted file detection using file magic bytes
  const headBuffer = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const detectedContainer = detectVideoMagicBytes(headBuffer, file.name, file.type);
  if (!detectedContainer.valid) {
    return {
      ok: false,
      error:
        detectedContainer.error ||
        "File failed integrity verification (corrupted container or invalid MP4/MOV/AVI/WEBM header).",
    };
  }

  const previewUrl = URL.createObjectURL(file);
  // AVI files often do not decode inside HTMLVideoElement in Chrome/Safari even when valid;
  // allow AVI after magic-byte check if browser metadata probe skips codec decoding, while strictly failing corrupt MP4/MOV/WEBM.
  const probeDuration = await new Promise<{ durationSec: number; playable: boolean }>((resolve) => {
    const videoEl = document.createElement("video");
    videoEl.preload = "metadata";
    videoEl.muted = true;
    const cleanup = () => {
      videoEl.onloadedmetadata = null;
      videoEl.onerror = null;
    };
    videoEl.onloadedmetadata = () => {
      const d = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
      cleanup();
      resolve({ durationSec: d, playable: true });
    };
    videoEl.onerror = () => {
      cleanup();
      resolve({ durationSec: 0, playable: false });
    };
    videoEl.src = previewUrl;
  });

  if (!probeDuration.playable && detectedContainer.detectedFormat !== "avi") {
    URL.revokeObjectURL(previewUrl);
    return {
      ok: false,
      error: "This video file appears corrupted or unreadable by the browser decoder.",
    };
  }

  const durationSec = Math.max(
    detectedContainer.detectedFormat === "avi" && !probeDuration.playable
      ? 10
      : probeDuration.durationSec,
    0,
  );

  const assignment = getAssignmentById(assignmentId);
  const minDuration = assignment?.minDurationSec ?? MIN_ASSIGNMENT_DURATION_SEC;
  const maxDuration = assignment?.maxDurationSec ?? MAX_ASSIGNMENT_DURATION_SEC;
  if (durationSec < minDuration) {
    URL.revokeObjectURL(previewUrl);
    return {
      ok: false,
      error: `Video duration (${durationSec}s) is below the required ${minDuration} seconds (2 minutes).`,
    };
  }
  if (durationSec > maxDuration) {
    URL.revokeObjectURL(previewUrl);
    return {
      ok: false,
      error: `Video duration (${durationSec}s) exceeds maximum allowed ${maxDuration} seconds (3 minutes).`,
    };
  }

  const thumbnailUrl = await captureVideoThumbnail(previewUrl);

  return {
    ok: true,
    durationSec,
    previewUrl,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  };
}

function StudentUploadPage() {
  const { resubmit, assignmentId } = Route.useSearch();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  const [selectedAssignmentId, setSelectedAssignmentId] = useState(assignmentId || "");
  useEffect(() => {
    if (assignmentId) setSelectedAssignmentId(assignmentId);
  }, [assignmentId]);

  const [dragOver, setDragOver] = useState(false);
  const [checking, setChecking] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [asset, setAsset] = useState<SubmittableVideoAsset | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleSelectedFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setChecking(true);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }

    const result = await probeVideoFile(file, selectedAssignmentId);
    setChecking(false);

    if (!result.ok || !result.previewUrl || !result.durationSec) {
      setAsset(null);
      setUploadError(result.error || "Invalid video file.");
      return;
    }

    setPreviewUrl(result.previewUrl);
    setAsset({
      file,
      fileName: file.name,
      mimeType: file.type || "video/mp4",
      durationSec: result.durationSec,
      sizeBytes: file.size,
      submissionMethod: "uploaded",
      ...(result.thumbnailUrl ? { thumbnailUrl: result.thumbnailUrl } : {}),
    });
  };

  const onFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    void handleSelectedFile(e.target.files?.[0]);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    void handleSelectedFile(e.dataTransfer.files?.[0]);
  };

  const clearSelectedFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setAsset(null);
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFullscreen = async () => {
    const el = previewVideoRef.current;
    if (!el) return;
    if (typeof el.requestFullscreen === "function") {
      await el.requestFullscreen().catch(() => {});
    }
  };

  const selectedTopic = getAssignmentById(selectedAssignmentId || assignmentId);

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/student/dashboard"
          className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Assessment Dashboard
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {resubmit
            ? "Upload Replacement Assessment Video"
            : selectedTopic
              ? `Upload Video ${selectedTopic.number}: ${selectedTopic.title}`
              : "Upload Pre-recorded Assessment Video"}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          MP4, WebM, or MOV · 2–3 minutes (120–180 seconds)
        </p>
      </div>

      {selectedTopic && (
        <details open className="rounded-2xl border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-bold text-slate-900">
            Topic Focus &amp; Guiding Questions
          </summary>
          <p className="mt-2 text-xs text-slate-600">{selectedTopic.focus}</p>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {selectedTopic.sections.map((section) => (
              <div key={section.title} className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs font-bold text-slate-900">{section.title}</p>
                <p className="mt-1 text-[11px] font-semibold text-indigo-700">
                  {section.durationLabel}
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-slate-600">
                  {section.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}

      <VideoRecordingInstructions />

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          {!asset ? (
            <div
              role="button"
              tabIndex={0}
              aria-label="Upload assessment video file"
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`cursor-pointer rounded-3xl border-2 border-dashed p-10 text-center transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
                dragOver
                  ? "border-indigo-600 bg-indigo-50"
                  : "border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/70"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.mov,.avi,.webm,video/mp4,video/quicktime,video/x-msvideo,video/avi,video/webm"
                onChange={onFileInputChange}
                className="hidden"
              />
              <div className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-[11px] font-semibold text-indigo-700">
                {selectedTopic
                  ? `Selected Topic: Video ${selectedTopic.number} — ${selectedTopic.title}`
                  : "Step 1: Pick any Video 1–5 button on the right, or select a file below"}
              </div>
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-indigo-50 text-indigo-600">
                <Upload className="h-7 w-7" />
              </div>
              <h2 className="mt-4 text-base font-bold text-slate-900">
                {checking
                  ? "Inspecting video container & duration..."
                  : "Drag & drop your video here, or click to browse"}
              </h2>
              <p className="mt-1.5 text-xs text-slate-500">
                Automatic checks validate file format, 2–3 minute duration (120–180s), file size,
                and container integrity.
              </p>
              <div className="mt-4 inline-flex flex-wrap justify-center gap-2 text-[11px] font-semibold text-slate-600">
                <span className="rounded-lg bg-slate-100 px-2.5 py-1">MP4</span>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1">MOV</span>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1">AVI</span>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1">WEBM</span>
              </div>
            </div>
          ) : (
            <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-4">
              {previewUrl && (
                <div className="overflow-hidden rounded-2xl bg-black aspect-video relative">
                  <video
                    ref={previewVideoRef}
                    src={previewUrl}
                    controls
                    playsInline
                    className="h-full w-full object-contain"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 shrink-0">
                    <FileVideo2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{asset.fileName}</p>
                    <p className="text-xs text-slate-500">
                      Duration: {formatDuration(asset.durationSec)} ·{" "}
                      {(asset.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleFullscreen}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Fullscreen
                  </button>
                  <button
                    type="button"
                    onClick={clearSelectedFile}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Replace
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <span className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Format Valid
                </span>
                <span className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Size Valid
                </span>
                <span className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Duration Valid
                </span>
                <span className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" /> File Intact
                </span>
              </div>
            </div>
          )}

          {uploadError && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}
        </div>

        <div className="lg:col-span-5">
          <StudentSubmissionForm
            asset={asset}
            defaultAssignmentId={selectedAssignmentId || assignmentId}
            resubmitSubmissionId={resubmit}
            onAssignmentChange={setSelectedAssignmentId}
          />
        </div>
      </div>
    </div>
  );
}
