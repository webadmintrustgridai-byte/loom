import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  Monitor,
  Camera,
  CameraOff,
  Presentation,
  Mic,
  MicOff,
  Pause,
  Play,
  Square,
  Circle,
  Download,
  UploadCloud,
  Trash2,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Sliders,
  Loader2,
  RefreshCw,
  Move,
  Maximize2,
  RotateCcw,
  Sparkles,
  Image as ImageIcon,
  Upload,
  UserCheck,
  BookmarkCheck,
  ScrollText,
  Shirt,
  Stamp,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FloatingTeleprompter } from "@/components/teleprompter";
import {
  DEFAULT_PIP_LAYOUT,
  useRecorder,
  type RecordingQuality,
  type SourceMode,
} from "@/lib/use-recorder";
import {
  ATTIRE_PRESETS,
  PRESET_BACKGROUNDS,
  type AttirePreset,
  type BackgroundMode,
  type NameOverlayStyle,
  type OverlayPosition,
  type OverlaySize,
} from "@/lib/studio-effects";
import { useVideos } from "@/lib/video-store";
import { formatDuration } from "@/lib/videos";
import {
  MAX_ASSIGNMENT_DURATION_SEC,
  SCREENING_ASSIGNMENTS,
  getAssignmentById,
} from "@/lib/assignments";

export const Route = createFileRoute("/_shell/record")({
  head: () => ({
    meta: [
      { title: "Recording Studio — TRUSTGRID" },
      {
        name: "description",
        content:
          "TRUSTGRID AI SDE/FDE Internship 2028 G3 — Screen and camera recording studio with live virtual backgrounds and presenter overlays.",
      },
    ],
  }),
  component: StudioPage,
});

const MODE_OPTIONS: {
  id: SourceMode;
  title: string;
  subtitle: string;
  icon: typeof Monitor;
}[] = [
    {
      id: "screen",
      title: "FULL SCREEN VIDEO",
      subtitle: "Screen, window or tab + audio",
      icon: Monitor,
    },
    {
      id: "camera",
      title: "CAMERA ONLY",
      subtitle: "Full-frame webcam & microphone",
      icon: Camera,
    },
    {
      id: "screen-camera",
      title: "PRESENTATION MODE",
      subtitle: "Screen + movable & resizable camera",
      icon: Presentation,
    },
  ];

const OVERLAY_STYLES: { id: NameOverlayStyle; label: string }[] = [
  { id: "glass-pill", label: "Broadcast Pill" },
  { id: "accent-bar", label: "Editorial Bar" },
  { id: "minimal", label: "Clean Light" },
  { id: "gradient", label: "Glacier Ribbon" },
];

export function StudioPage({
  initialAssignmentId,
}: { initialAssignmentId?: string | undefined } = {}) {
  const { uploadVideoFile, user } = useVideos();
  const profileName = user?.name || "Presenter";
  const profileSubtitle = user?.title || "";

  const urlAssignmentId =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("assignmentId") || undefined
      : undefined;
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string>(
    getAssignmentById(initialAssignmentId)?.id ||
    getAssignmentById(urlAssignmentId)?.id ||
    "assignment-1",
  );
  const activeAssignment = getAssignmentById(selectedAssignmentId) || SCREENING_ASSIGNMENTS[0]!;
  const [durationLimitNotice, setDurationLimitNotice] = useState(false);

  const r = useRecorder(profileName, profileSubtitle);
  const {
    cameraStream,
    capabilities,
    permissions,
    enableCameraPreview,
    disableCameraPreview,
    setNameOverlay,
  } = r;
  const nav = useNavigate();

  const [mode, setMode] = useState<SourceMode>("screen-camera");
  const [micPref, setMicPref] = useState(true);
  const [quality, setQuality] = useState<RecordingQuality>("1080p");
  const [countdownEnabled, setCountdownEnabled] = useState(true);
  const [countdownVal, setCountdownVal] = useState<number | null>(null);
  const [camAutoAttempted, setCamAutoAttempted] = useState(false);
  const [editedOverlayName, setEditedOverlayName] = useState(false);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [savedDefaultToast, setSavedDefaultToast] = useState(false);
  const [bgUploadError, setBgUploadError] = useState<string | null>(null);

  // Post-recording CMS metadata
  const [title, setTitle] = useState(`${activeAssignment.title} — ${profileName}`);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState(activeAssignment.title);
  const [visibility, setVisibility] = useState<"public" | "unlisted" | "private">("public");

  // Upload to CMS state
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadedVideoId, setUploadedVideoId] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const bgFileInputRef = useRef<HTMLInputElement>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const busy = r.status === "recording" || r.status === "paused";
  const wantsCam = mode === "camera" || mode === "screen-camera";

  // Keep default title/category synced when switching assignments before recording
  useEffect(() => {
    if (r.status === "idle") {
      setTitle(`${activeAssignment.title} — ${profileName}`);
      setCategory(activeAssignment.title);
    }
  }, [activeAssignment.id, activeAssignment.title, profileName, r.status]);

  // Enforce 3-minute (180s) maximum assignment recording duration
  useEffect(() => {
    if (r.status === "recording" && r.durationSec >= MAX_ASSIGNMENT_DURATION_SEC) {
      setDurationLimitNotice(true);
      r.stop();
    }
  }, [r.status, r.durationSec, r]);

  // Track Recording & Recorded statuses locally until submitted to CMS
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (r.status === "recording" || r.status === "paused") {
      window.localStorage.setItem(`trustgrid_recording_${activeAssignment.id}`, "1");
    } else {
      window.localStorage.removeItem(`trustgrid_recording_${activeAssignment.id}`);
    }
    if (r.status === "stopped" && r.result && !uploadedVideoId) {
      window.localStorage.setItem(`trustgrid_recorded_${activeAssignment.id}`, "1");
    }
  }, [r.status, r.result, uploadedVideoId, activeAssignment.id]);

  // Keep Presenter Name Overlay synced with user profile unless manually customized
  useEffect(() => {
    if (!editedOverlayName && user?.name) {
      setNameOverlay((prev) => ({
        ...prev,
        name: user.name,
        subtitle: prev.subtitle || user.title || "",
      }));
    }
  }, [editedOverlayName, setNameOverlay, user?.name, user?.title]);

  // Auto-manage live camera preview when switching modes in idle state
  useEffect(() => {
    if (busy || r.status === "stopped") return;

    if (!wantsCam) {
      disableCameraPreview();
      setCamAutoAttempted(false);
      return;
    }

    if (
      !cameraStream &&
      !camAutoAttempted &&
      permissions.camera !== "denied" &&
      capabilities.getUserMediaSupported
    ) {
      setCamAutoAttempted(true);
      enableCameraPreview().catch(() => { });
    }
  }, [
    busy,
    camAutoAttempted,
    cameraStream,
    capabilities.getUserMediaSupported,
    disableCameraPreview,
    enableCameraPreview,
    permissions.camera,
    r.status,
    wantsCam,
  ]);

  // Cleanup countdown timer on unmount
  useEffect(() => {
    return () => {
      if (countdownTimerRef.current !== null) {
        window.clearInterval(countdownTimerRef.current);
      }
    };
  }, []);

  const handleSelectMode = (nextMode: SourceMode) => {
    if (busy || countdownVal !== null) return;
    setMode(nextMode);
    if (nextMode !== "screen") {
      setCamAutoAttempted(false);
    }
  };

  const handleToggleMic = () => {
    if (busy) {
      r.toggleMic();
      setMicPref(!r.micEnabled);
    } else {
      const next = !micPref;
      setMicPref(next);
      r.setMicMuted(next);
    }
  };

  const effectiveMicOn = busy ? r.micEnabled : micPref;

  const startCaptureNow = () => {
    r.start({
      mode,
      micEnabled: micPref,
      cameraEnabled: mode === "screen" ? false : r.cameraEnabled,
      cameraDeviceId: r.selectedCameraId || undefined,
      quality,
    });
  };

  const initiateRecording = () => {
    setUploadError(null);
    setUploadedVideoId(null);

    if (!countdownEnabled) {
      startCaptureNow();
      return;
    }

    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
    }

    setCountdownVal(3);
    countdownTimerRef.current = window.setInterval(() => {
      setCountdownVal((v) => {
        if (v === null || v <= 1) {
          if (countdownTimerRef.current !== null) {
            window.clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          startCaptureNow();
          return null;
        }
        return v - 1;
      });
    }, 850);
  };

  const handleSelectBackgroundMode = (bgMode: BackgroundMode) => {
    setBgUploadError(null);
    if (bgMode === "custom" && !r.backgroundSettings.customImageUrl) {
      bgFileInputRef.current?.click();
      return;
    }
    r.setBackgroundSettings((prev) => ({
      ...prev,
      mode: bgMode,
    }));
  };

  const handleCustomBgUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBgUploadError(null);

    if (!file.type.startsWith("image/")) {
      setBgUploadError("Please select a valid image file (PNG, JPG, WebP, SVG).");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setBgUploadError("Custom background image must be under 5 MB.");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        const dataUrl = reader.result;
        r.setBackgroundSettings((prev) => ({
          ...prev,
          mode: "custom",
          customImageUrl: dataUrl,
          customImageName: file.name,
        }));
      }
    };
    reader.onerror = () => {
      setBgUploadError("Could not read the selected image file.");
    };
    reader.readAsDataURL(file);
  };

  const handleSaveAsDefault = () => {
    r.saveAsDefaultBackground();
    setSavedDefaultToast(true);
    setTimeout(() => setSavedDefaultToast(false), 2000);
  };

  // Drag-to-move PiP overlay in Presentation Mode
  const handlePipDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-pip-resize]")) return;
    const stage = stageRef.current;
    if (!stage) return;

    e.preventDefault();
    const rect = stage.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const initX = r.pipLayout.x;
    const initY = r.pipLayout.y;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / rect.width;
      const dy = (ev.clientY - startY) / rect.height;
      r.setPipLayout((prev) => ({
        ...prev,
        x: initX + dx,
        y: initY + dy,
      }));
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Drag corner handle to resize PiP overlay in Presentation Mode
  const handlePipResizeStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const startX = e.clientX;
    const initSize = r.pipLayout.size;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / rect.width;
      r.setPipLayout((prev) => ({
        ...prev,
        size: initSize + dx,
      }));
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleUploadToCms = async () => {
    if (!r.result?.blob) return;

    setUploading(true);
    setUploadProgress(0);
    setUploadError(null);

    try {
      const ext = r.result.mimeType.includes("mp4") ? "mp4" : "webm";
      const safeSlug = (title.trim() || "recording").toLowerCase().replace(/[^a-z0-9_-]/g, "_");
      const filename = `${safeSlug}.${ext}`;

      const savedVideo = await uploadVideoFile(
        r.result.blob,
        {
          title: title.trim() || `${activeAssignment.title} — ${profileName}`,
          description:
            description.trim() ||
            `Assignment ${activeAssignment.number}: ${activeAssignment.title} — Recorded in TRUSTGRID Studio.`,
          category: activeAssignment.title,
          assignmentId: activeAssignment.id,
          assignmentTitle: activeAssignment.title,
          durationSec: r.result.durationSec,
          visibility,
          status: "Published",
          filename,
        },
        (percent) => setUploadProgress(percent),
      );

      setUploadedVideoId(savedVideo.id);
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(`trustgrid_recorded_${activeAssignment.id}`);
        window.localStorage.removeItem(`trustgrid_recording_${activeAssignment.id}`);
      }
      r.disableCameraPreview();

      setTimeout(() => {
        nav({ to: "/videos/$videoId", params: { videoId: savedVideo.id } });
      }, 700);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to upload recording to CMS.");
    } finally {
      setUploading(false);
    }
  };

  const handleDiscard = () => {
    setUploadError(null);
    setUploadedVideoId(null);
    setUploadProgress(0);
    setCamAutoAttempted(false);
    r.reset();
  };

  const screenModeUnsupported = mode !== "camera" && !r.capabilities.getDisplayMediaSupported;

  // Idle lower-third HTML preview helper (for Screen / Presentation idle stage before recording starts)
  const renderIdleLowerThirdBadge = () => {
    if (!r.nameOverlay.enabled) return null;
    const name = r.nameOverlay.name.trim();
    const sub = r.nameOverlay.subtitle.trim();
    if (!name && !sub) return null;

    const style = r.nameOverlay.style;
    const containerClass =
      style === "gradient"
        ? "bg-gradient-to-r from-emerald-950/95 to-emerald-600/90 text-white border-emerald-300/40 rounded-xl"
        : style === "minimal"
          ? "bg-white/95 text-slate-900 border-slate-900/10 rounded-xl"
          : style === "glass-pill"
            ? "bg-slate-950/85 text-white border-white/20 rounded-full"
            : "bg-slate-950/85 text-white border-white/20 rounded-xl";

    return (
      <div
        className={`pointer-events-none absolute left-4 bottom-4 z-10 flex items-center gap-2.5 border px-3.5 py-2 shadow-xl backdrop-blur-md ${containerClass}`}
      >
        {style === "accent-bar" && <span className="h-7 w-1.5 rounded-full bg-emerald-500" />}
        {style === "glass-pill" && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
        <div className="leading-tight">
          {name && <p className="text-xs sm:text-sm font-bold">{name}</p>}
          {sub && (
            <p
              className={`text-[10px] sm:text-xs font-semibold ${style === "minimal"
                ? "text-emerald-700"
                : style === "gradient"
                  ? "text-emerald-50"
                  : "text-emerald-300"
                }`}
            >
              {sub}
            </p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Studio Header with TRUSTGRID & Ramco Institute of Technology Branding */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-3xl border bg-card p-5 shadow-card">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="rounded-xl border bg-white p-1.5 shadow-xs shrink-0">
            <img
              src="/rit-logo.png"
              alt="Ramco Institute of Technology"
              className="h-10 w-auto object-contain"
            />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-black tracking-wider text-primary uppercase">
                TRUSTGRID
              </span>
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                AI SDE/FDE Internship 2028 G3
              </span>
            </div>
            <h1 className="text-xl font-black tracking-tight sm:text-2xl text-foreground mt-0.5">
              TRUSTGRID Recording Studio
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
              Record Full Screen, Camera Only, or Presentation Mode with live virtual backgrounds
              and presenter overlays.
            </p>
          </div>
        </div>

        {/* Hardware & Permission Badges */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTeleprompterOpen((o) => !o)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition ${teleprompterOpen
              ? "border-primary bg-primary text-primary-foreground"
              : "bg-card hover:bg-muted"
              }`}
          >
            <ScrollText className="h-3.5 w-3.5" />
            Teleprompter
          </button>
          <div className="flex items-center gap-1.5 rounded-xl border bg-card px-2.5 py-1 text-xs font-semibold shadow-xs">
            <span
              className={`h-2 w-2 rounded-full ${r.permissions.camera === "granted"
                ? "bg-emerald-500"
                : r.permissions.camera === "denied" || r.permissions.camera === "unsupported"
                  ? "bg-destructive"
                  : "bg-amber-500"
                }`}
            />
            <span className="text-[11px] text-muted-foreground">Cam: {r.permissions.camera}</span>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl border bg-card px-2.5 py-1 text-xs font-semibold shadow-xs">
            <span
              className={`h-2 w-2 rounded-full ${effectiveMicOn ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground"
                }`}
            />
            <span className="text-[11px]">Mic: {effectiveMicOn ? "On" : "Muted"}</span>
          </div>

          <div className="flex items-center gap-1.5 rounded-xl border bg-card px-2.5 py-1 text-xs font-semibold shadow-xs">
            <Sliders className="h-3.5 w-3.5 text-primary" />
            <span className="text-[11px]">{quality}</span>
          </div>
        </div>
      </div>

      {/* Assignment Prompt, Sections & 4-Minute Timer Banner */}
      <div className="rounded-3xl border border-primary/25 bg-primary/5 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground">
              Video {activeAssignment.number} of {SCREENING_ASSIGNMENTS.length}
            </span>
            <h2 className="text-base font-black text-foreground">{activeAssignment.title}</h2>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${uploadedVideoId
                ? "bg-emerald-500/10 text-emerald-700"
                : r.status === "recording" || r.status === "paused"
                  ? "bg-amber-500/10 text-amber-700"
                  : r.status === "stopped" && r.result
                    ? "bg-blue-500/10 text-blue-700"
                    : "bg-muted text-muted-foreground"
                }`}
            >
              {uploadedVideoId
                ? "Submitted"
                : r.status === "recording" || r.status === "paused"
                  ? "Recording"
                  : r.status === "stopped" && r.result
                    ? "Recorded"
                    : "Not Started"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-xl border bg-card px-3 py-1 text-xs font-bold text-foreground">
              Timer: {formatDuration(r.durationSec)} / 04:00 Max
            </span>
            <select
              aria-label="Select assignment"
              disabled={busy || r.status === "stopped"}
              value={activeAssignment.id}
              onChange={(e) => setSelectedAssignmentId(e.target.value)}
              className="input-field py-1 text-xs font-semibold w-60"
            >
              {SCREENING_ASSIGNMENTS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.number}. {a.title}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-xs sm:text-sm text-foreground/85">
          <strong>Focus:</strong> {activeAssignment.focus}
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {activeAssignment.sections.map((sec) => (
            <div key={sec.title} className="rounded-xl border bg-card/80 p-2.5 text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-1 font-bold text-foreground">
                <span>{sec.title}</span>
                <span className="text-primary">{sec.durationLabel}</span>
              </div>
              <ul className="list-disc pl-4 text-muted-foreground space-y-0.5">
                {sec.points.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {durationLimitNotice && (
          <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
            Maximum recording duration of 4 minutes reached. Preview your recording below and submit
            to CMS.
          </p>
        )}
      </div>

      {/* Three Prominent VideoZoom Mode Toggle Buttons */}
      <div
        role="tablist"
        aria-label="Recording mode"
        className="grid grid-cols-1 sm:grid-cols-3 gap-3"
      >
        {MODE_OPTIONS.map((m) => {
          const active = mode === m.id;
          const unsupported = m.id !== "camera" && !r.capabilities.getDisplayMediaSupported;
          return (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={busy || countdownVal !== null || r.status === "stopped"}
              onClick={() => handleSelectMode(m.id)}
              className={`flex items-center gap-3.5 rounded-2xl border p-4 text-left transition shadow-card disabled:opacity-50 ${active
                ? "border-primary bg-primary/10 ring-2 ring-primary/30"
                : "bg-card hover:border-primary/40 hover:bg-muted/40"
                }`}
            >
              <div
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl transition ${active
                  ? "bg-brand-gradient text-primary-foreground shadow-glow"
                  : "bg-muted text-muted-foreground"
                  }`}
              >
                <m.icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-xs font-black tracking-wide ${active ? "text-primary" : "text-foreground"
                    }`}
                >
                  {m.title}
                </p>
                <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                  {unsupported ? "Screen capture unsupported on this device" : m.subtitle}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Browser Compatibility & Device Alerts */}
      {(!r.capabilities.isSecureContext || !r.capabilities.mediaRecorderSupported) && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-bold">Browser Compatibility Notice</p>
            <p className="mt-0.5">
              {!r.capabilities.isSecureContext
                ? "Screen and camera recording requires HTTPS or localhost."
                : "MediaRecorder API is not supported in this browser. Please use a modern desktop Chrome, Edge, Firefox, or Safari browser."}
            </p>
          </div>
        </div>
      )}

      {r.deviceNotice && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="font-medium">{r.deviceNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => r.setDeviceNotice(null)}
            className="text-[11px] font-bold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {r.error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-bold">Recording Notice</p>
            <p className="text-xs mt-0.5">{r.error}</p>
          </div>
        </div>
      )}

      {/* Main Studio Workspace Grid */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Left Column: Large Preview Stage + Quick Visual Bar */}
        <div className="space-y-4">
          <div
            ref={stageRef}
            className="relative aspect-video w-full overflow-hidden rounded-3xl border bg-zinc-950 shadow-2xl select-none"
          >
            {/* Countdown Overlay */}
            {countdownVal !== null && (
              <div className="absolute inset-0 z-40 grid place-items-center bg-black/80 backdrop-blur-sm">
                <div className="text-center space-y-2">
                  <span className="text-8xl font-black text-white animate-pulse">
                    {countdownVal}
                  </span>
                  <p className="text-sm uppercase tracking-widest text-primary font-bold">
                    Starting {MODE_OPTIONS.find((m) => m.id === mode)?.title}…
                  </p>
                </div>
              </div>
            )}

            {/* 1. STOPPED PLAYBACK PREVIEW (actual exported blob with all effects baked in) */}
            {r.status === "stopped" && r.result ? (
              <video
                src={r.result.url}
                controls
                playsInline
                className="h-full w-full object-contain bg-black"
              />
            ) : busy ? (
              /* 2. ACTIVE RECORDING / PAUSED STAGE: Mirrors the exact composited recording canvas */
              <div className="relative h-full w-full bg-black">
                <canvas
                  ref={r.previewCanvasRef}
                  className={`h-full w-full ${mode === "camera" ? "object-cover" : "object-contain"
                    }`}
                />

                {/* Transparent Interactive PiP Drag/Resize Hit-Box in Presentation Mode */}
                {mode === "screen-camera" && r.cameraStream && r.cameraEnabled && (
                  <div
                    onPointerDown={handlePipDragStart}
                    style={{
                      left: `${r.pipLayout.x * 100}%`,
                      top: `${r.pipLayout.y * 100}%`,
                      width: `${r.pipLayout.size * 100}%`,
                    }}
                    className={`group absolute z-20 cursor-grab active:cursor-grabbing border-2 border-transparent hover:border-white/70 transition touch-none ${r.pipLayout.shape === "circle"
                      ? "aspect-square rounded-full"
                      : "aspect-video rounded-2xl"
                      }`}
                  >
                    <button
                      type="button"
                      data-pip-resize="true"
                      onPointerDown={handlePipResizeStart}
                      aria-label="Resize camera overlay"
                      className="absolute bottom-1.5 right-1.5 z-30 grid h-6 w-6 place-items-center rounded-full bg-primary text-primary-foreground shadow-md opacity-0 group-hover:opacity-100 transition cursor-nwse-resize"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            ) : mode === "camera" ? (
              /* 3. IDLE CAMERA ONLY: Full Rectangular Responsive Composited Preview */
              <div className="relative h-full w-full bg-zinc-950">
                {r.cameraStream && r.cameraEnabled ? (
                  <canvas ref={r.previewCanvasRef} className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full w-full place-items-center p-6 text-center text-white/75">
                    <div className="space-y-3 max-w-sm">
                      <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-white/10">
                        <CameraOff className="h-8 w-8 text-white/60" />
                      </div>
                      <p className="text-base font-bold text-white">
                        {r.cameraEnabled ? "Waiting for camera preview…" : "Camera is turned off"}
                      </p>
                      <p className="text-xs text-white/60">
                        Turn on your camera to preview virtual backgrounds and your presenter
                        overlay.
                      </p>
                      <button
                        type="button"
                        onClick={() => r.toggleCamera()}
                        className="btn btn-primary text-xs"
                      >
                        <Camera className="h-4 w-4" /> Turn Camera On
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom Quick-Action Floating Bar in Camera Mode */}
                <div className="absolute bottom-4 right-4 flex items-center gap-2 rounded-2xl bg-black/70 px-3 py-2 backdrop-blur-md border border-white/15 text-white">
                  <button
                    type="button"
                    onClick={() => r.toggleCamera()}
                    className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${r.cameraEnabled
                      ? "bg-white/15 hover:bg-white/25"
                      : "bg-destructive/80 hover:bg-destructive"
                      }`}
                  >
                    {r.cameraEnabled ? (
                      <Camera className="h-3.5 w-3.5" />
                    ) : (
                      <CameraOff className="h-3.5 w-3.5" />
                    )}
                    <span>{r.cameraEnabled ? "Cam On" : "Cam Off"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleMic}
                    className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${effectiveMicOn
                      ? "bg-white/15 hover:bg-white/25"
                      : "bg-destructive/80 hover:bg-destructive"
                      }`}
                  >
                    {effectiveMicOn ? (
                      <Mic className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <MicOff className="h-3.5 w-3.5" />
                    )}
                    <span>{effectiveMicOn ? "Mic On" : "Muted"}</span>
                  </button>

                  {r.cameras.length > 1 && (
                    <button
                      type="button"
                      onClick={() => r.switchCamera()}
                      className="flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold transition"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Switch Cam</span>
                    </button>
                  )}
                </div>
              </div>
            ) : mode === "screen" ? (
              /* 4. IDLE FULL SCREEN VIDEO STAGE */
              <div className="relative h-full w-full bg-zinc-950">
                <div className="grid h-full w-full place-items-center p-6 text-center text-white/75">
                  <div className="space-y-3 max-w-md">
                    <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-white/10">
                      <Monitor className="h-8 w-8 text-primary" />
                    </div>
                    <p className="text-base font-bold text-white">Full Screen Video Ready</p>
                    <p className="text-xs text-white/60">
                      Click <strong>Start Recording</strong> to select your entire screen,
                      application window, or browser tab with system and microphone audio.
                    </p>
                  </div>
                </div>
                {renderIdleLowerThirdBadge()}
              </div>
            ) : (
              /* 5. IDLE PRESENTATION MODE: Stage + Movable & Resizable Segmented PiP Camera + Lower-Third */
              <div className="relative h-full w-full bg-zinc-950">
                <div className="grid h-full w-full place-items-center p-6 text-center text-white/75 bg-gradient-to-br from-zinc-900 via-zinc-950 to-black">
                  <div className="space-y-3 max-w-md">
                    <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-white/10">
                      <Presentation className="h-8 w-8 text-primary" />
                    </div>
                    <p className="text-base font-bold text-white">Presentation Mode Ready</p>
                    <p className="text-xs text-white/60">
                      Drag and resize your presenter camera overlay. Virtual background and
                      lower-third name overlay are baked into the exported video.
                    </p>
                  </div>
                </div>

                {renderIdleLowerThirdBadge()}

                {r.cameraStream && r.cameraEnabled && (
                  <div
                    onPointerDown={handlePipDragStart}
                    style={{
                      left: `${r.pipLayout.x * 100}%`,
                      top: `${r.pipLayout.y * 100}%`,
                      width: `${r.pipLayout.size * 100}%`,
                    }}
                    className={`group absolute z-20 cursor-grab active:cursor-grabbing shadow-2xl ring-4 ring-black/40 border-4 border-emerald-500 overflow-hidden bg-black touch-none ${r.pipLayout.shape === "circle"
                      ? "aspect-square rounded-full"
                      : "aspect-video rounded-2xl"
                      }`}
                  >
                    <canvas
                      ref={r.pipPreviewCanvasRef}
                      className="h-full w-full object-cover pointer-events-none"
                    />

                    <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center opacity-0 group-hover:opacity-100 transition">
                      <span className="inline-flex items-center gap-1 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-bold text-white">
                        <Move className="h-2.5 w-2.5" /> Drag
                      </span>
                    </div>

                    <button
                      type="button"
                      data-pip-resize="true"
                      onPointerDown={handlePipResizeStart}
                      aria-label="Resize camera overlay"
                      title="Drag to resize camera overlay"
                      className="absolute bottom-1.5 right-1.5 z-30 grid h-6 w-6 place-items-center rounded-full bg-emerald-500 text-white shadow-md opacity-90 hover:scale-110 transition cursor-nwse-resize"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Live Recording Timer & Status Badge */}
            {busy && (
              <div className="absolute left-4 top-4 z-30 flex items-center gap-2.5 rounded-full bg-black/75 px-3.5 py-1.5 text-xs font-mono font-bold text-white backdrop-blur-md border border-white/20">
                <span
                  className={`h-2.5 w-2.5 rounded-full bg-recording ${r.status === "recording" ? "animate-ping" : ""
                    }`}
                />
                <span>{formatDuration(r.elapsed)}</span>
                {r.status === "paused" && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                    PAUSED
                  </span>
                )}
              </div>
            )}

            {/* Stopped File Metadata Badge */}
            {r.status === "stopped" && r.result && (
              <div className="pointer-events-none absolute left-4 top-4 z-20 flex items-center gap-2 rounded-full bg-black/75 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-md border border-white/15">
                <span>{formatDuration(r.result.durationSec)}</span>
                <span>•</span>
                <span>{(r.result.sizeBytes / (1024 * 1024)).toFixed(2)} MB</span>
                <span>•</span>
                <span className="text-emerald-300">Effects Baked In</span>
              </div>
            )}
          </div>

          {/* Video Background Settings Card (below preview stage for spacious selection) */}
          {wantsCam && r.status !== "stopped" && (
            <section className="rounded-3xl border bg-card p-5 shadow-card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    Virtual Background Studio
                  </h2>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Preview live before recording — applied seamlessly to your webcam feed and baked
                    into the exported video.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-muted px-2.5 py-1 text-[10px] font-bold text-muted-foreground">
                    {r.segmentationStatus === "ml-ready"
                      ? "AI Segmentation Active"
                      : r.segmentationStatus === "loading"
                        ? "Loading Segmentation…"
                        : r.backgroundSettings.mode === "original"
                          ? "Original Feed"
                          : "Studio Portrait Framing"}
                  </span>

                  <button
                    type="button"
                    onClick={handleSaveAsDefault}
                    className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-semibold hover:bg-muted transition"
                  >
                    <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600" />
                    <span>{savedDefaultToast ? "Default Saved!" : "Set as Default"}</span>
                  </button>
                </div>
              </div>

              {/* Quick 7-Option Virtual Background Selection Panel */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                {(
                  [
                    {
                      id: "original",
                      label: "Original",
                      mode: "original" as BackgroundMode,
                      presetId: undefined,
                    },
                    {
                      id: "blur",
                      label: "Blur",
                      mode: "blur" as BackgroundMode,
                      presetId: undefined,
                    },
                    {
                      id: "modern-office",
                      label: "Corporate Office",
                      mode: "preset" as BackgroundMode,
                      presetId: "modern-office",
                    },
                    {
                      id: "minimal-desk",
                      label: "Home Office",
                      mode: "preset" as BackgroundMode,
                      presetId: "minimal-desk",
                    },
                    {
                      id: "glacier-studio",
                      label: "Professional Studio",
                      mode: "preset" as BackgroundMode,
                      presetId: "glacier-studio",
                    },
                    {
                      id: "corporate-trustgrid",
                      label: "Neutral",
                      mode: "preset" as BackgroundMode,
                      presetId: "corporate-trustgrid",
                    },
                    {
                      id: "custom",
                      label: "Custom Upload",
                      mode: "custom" as BackgroundMode,
                      presetId: undefined,
                    },
                  ] as const
                ).map((opt) => {
                  const active =
                    opt.mode === "preset"
                      ? r.backgroundSettings.mode === "preset" &&
                      r.backgroundSettings.presetId === opt.presetId
                      : r.backgroundSettings.mode === opt.mode;
                  const disabled = opt.mode === "blur" && !r.capabilities.blurSupported;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        setBgUploadError(null);
                        if (opt.mode === "custom" && !r.backgroundSettings.customImageUrl) {
                          bgFileInputRef.current?.click();
                          return;
                        }
                        if (opt.mode === "preset" && opt.presetId) {
                          r.setBackgroundSettings((prev) => ({
                            ...prev,
                            mode: "preset",
                            presetId: opt.presetId,
                          }));
                          return;
                        }
                        handleSelectBackgroundMode(opt.mode);
                      }}
                      className={`rounded-xl border px-3 py-2 text-xs font-bold transition disabled:opacity-40 ${active
                        ? "border-primary bg-primary/10 text-primary shadow-xs ring-1 ring-primary/30"
                        : "hover:bg-muted text-foreground"
                        }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* Preset Backgrounds Grid */}
              {(r.backgroundSettings.mode === "preset" ||
                r.backgroundSettings.mode === "default") && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-muted-foreground">
                      {r.backgroundSettings.mode === "default"
                        ? `Default background (${r.backgroundSettings.defaultMode === "custom" ? r.backgroundSettings.defaultCustomImageName || "Custom" : PRESET_BACKGROUNDS.find((p) => p.id === r.backgroundSettings.defaultPresetId)?.label || "Modern Studio"}) is automatically applied when recording starts.`
                        : "Or choose from all studio background themes:"}
                    </p>
                    {r.backgroundSettings.mode === "preset" && (
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                        {PRESET_BACKGROUNDS.map((preset) => {
                          const selected = r.backgroundSettings.presetId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() =>
                                r.setBackgroundSettings((prev) => ({
                                  ...prev,
                                  mode: "preset",
                                  presetId: preset.id,
                                }))
                              }
                              className={`group overflow-hidden rounded-xl border text-left transition ${selected
                                ? "border-primary ring-2 ring-primary/30"
                                : "hover:border-primary/50"
                                }`}
                            >
                              <img
                                src={preset.imageUrl || preset.dataUrl}
                                alt={preset.label}
                                className="aspect-video w-full object-cover"
                              />
                              <p className="truncate px-2 py-1 text-[10px] font-semibold">
                                {preset.label}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

              {/* Custom Background Uploader */}
              <input
                ref={bgFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml,image/*"
                onChange={handleCustomBgUpload}
                className="hidden"
              />

              {r.backgroundSettings.mode === "custom" && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-muted/30 p-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {r.backgroundSettings.customImageUrl ? (
                      <img
                        src={r.backgroundSettings.customImageUrl}
                        alt="Custom background"
                        className="h-12 w-20 rounded-lg object-cover border shrink-0"
                      />
                    ) : (
                      <div className="grid h-12 w-20 place-items-center rounded-lg border bg-muted shrink-0">
                        <ImageIcon className="h-5 w-5 text-muted-foreground" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">
                        {r.backgroundSettings.customImageName || "No image selected"}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        PNG, JPG, WebP or SVG (max 5 MB)
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => bgFileInputRef.current?.click()}
                    className="btn btn-outline text-xs py-1.5 px-3"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Image</span>
                  </button>
                </div>
              )}

              {/* Blur Intensity Slider */}
              {r.backgroundSettings.mode === "blur" && (
                <div className="flex items-center gap-4 rounded-2xl border bg-muted/30 p-3">
                  <span className="text-xs font-semibold whitespace-nowrap">
                    Blur Strength ({r.backgroundSettings.blurPx}px)
                  </span>
                  <input
                    type="range"
                    min={6}
                    max={26}
                    value={r.backgroundSettings.blurPx}
                    onChange={(e) =>
                      r.setBackgroundSettings((prev) => ({
                        ...prev,
                        blurPx: Number(e.target.value),
                      }))
                    }
                    className="flex-1 accent-primary cursor-pointer"
                  />
                </div>
              )}

              {bgUploadError && (
                <p className="text-xs font-semibold text-destructive">{bgUploadError}</p>
              )}
            </section>
          )}
        </div>

        {/* Right Controls, Overlay Settings & CMS Export Sidebar */}
        <div className="space-y-5 rounded-3xl border bg-card p-6 shadow-card flex flex-col justify-between">
          <div className="space-y-5">
            {/* Audio & Camera Controls */}
            <div className="space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Audio & Camera Controls
              </p>

              <button
                type="button"
                onClick={handleToggleMic}
                disabled={r.status === "stopped"}
                className="btn btn-outline w-full justify-start text-xs font-semibold"
              >
                {effectiveMicOn ? (
                  <Mic className="h-4 w-4 text-emerald-600" />
                ) : (
                  <MicOff className="h-4 w-4 text-destructive" />
                )}
                <span>Microphone: {effectiveMicOn ? "Active (Click to Mute)" : "Muted"}</span>
              </button>

              {wantsCam && (
                <>
                  <button
                    type="button"
                    disabled={r.status === "stopped"}
                    onClick={() => r.toggleCamera()}
                    className="btn btn-outline w-full justify-start text-xs font-semibold"
                  >
                    {r.cameraEnabled && r.cameraStream ? (
                      <Camera className="h-4 w-4 text-primary" />
                    ) : (
                      <CameraOff className="h-4 w-4 text-muted-foreground" />
                    )}
                    <span>
                      Camera: {r.cameraEnabled && r.cameraStream ? "On (Click to Turn Off)" : "Off"}
                    </span>
                  </button>

                  {r.cameras.length > 0 && (
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-muted-foreground">
                        Camera Device ({r.cameras.length} detected)
                      </label>
                      <div className="flex gap-2">
                        <select
                          disabled={r.status === "stopped"}
                          value={r.selectedCameraId}
                          onChange={(e) => r.switchCamera(e.target.value)}
                          className="input-field text-xs py-1.5 flex-1 min-w-0"
                        >
                          {r.cameras.map((cam) => (
                            <option key={cam.deviceId} value={cam.deviceId}>
                              {cam.label}
                            </option>
                          ))}
                        </select>
                        {r.cameras.length > 1 && (
                          <button
                            type="button"
                            disabled={r.status === "stopped"}
                            onClick={() => r.switchCamera()}
                            title="Switch to next camera"
                            className="btn btn-outline px-2.5 py-1.5"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Presenter Name Overlay (Lower-Third) */}
            {r.status !== "stopped" && (
              <div className="space-y-3 border-t pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <UserCheck className="h-3.5 w-3.5 text-primary" />
                    Presenter Name Overlay
                  </p>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={r.nameOverlay.enabled}
                      onChange={(e) =>
                        r.setNameOverlay((prev) => ({ ...prev, enabled: e.target.checked }))
                      }
                      className="rounded border-input accent-primary h-3.5 w-3.5"
                    />
                    <span>{r.nameOverlay.enabled ? "Enabled" : "Off"}</span>
                  </label>
                </div>

                {r.nameOverlay.enabled && (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-muted-foreground">
                          Display Name
                        </span>
                        {editedOverlayName && user?.name && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditedOverlayName(false);
                              r.setNameOverlay((prev) => ({
                                ...prev,
                                name: user.name,
                                subtitle: user.title || "",
                              }));
                            }}
                            className="text-[10px] font-semibold text-primary hover:underline"
                          >
                            Use Profile Name
                          </button>
                        )}
                      </div>
                      <input
                        value={r.nameOverlay.name}
                        onChange={(e) => {
                          setEditedOverlayName(true);
                          r.setNameOverlay((prev) => ({ ...prev, name: e.target.value }));
                        }}
                        placeholder="Presenter display name"
                        className="input-field text-xs py-1.5"
                      />
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        Title / Role (Optional)
                      </span>
                      <input
                        value={r.nameOverlay.subtitle}
                        onChange={(e) => {
                          setEditedOverlayName(true);
                          r.setNameOverlay((prev) => ({ ...prev, subtitle: e.target.value }));
                        }}
                        placeholder="e.g. Product Lead"
                        className="input-field text-xs py-1.5"
                      />
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-semibold text-muted-foreground">
                        Lower-Third Style
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {OVERLAY_STYLES.map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => r.setNameOverlay((prev) => ({ ...prev, style: st.id }))}
                            className={`rounded-xl border py-1.5 px-2 text-[11px] font-semibold transition ${r.nameOverlay.style === st.id
                              ? "border-primary bg-primary/10 text-primary"
                              : "hover:bg-muted"
                              }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-muted-foreground">
                          Position
                        </span>
                        <select
                          value={r.nameOverlay.position || "bottom-left"}
                          onChange={(e) =>
                            r.setNameOverlay((prev) => ({
                              ...prev,
                              position: e.target.value as OverlayPosition,
                            }))
                          }
                          className="input-field py-1 text-[11px]"
                        >
                          <option value="bottom-left">Bottom Left</option>
                          <option value="bottom-right">Bottom Right</option>
                          <option value="top-left">Top Left</option>
                          <option value="top-right">Top Right</option>
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-muted-foreground">Size</span>
                        <select
                          value={r.nameOverlay.size || "md"}
                          onChange={(e) =>
                            r.setNameOverlay((prev) => ({
                              ...prev,
                              size: e.target.value as OverlaySize,
                            }))
                          }
                          className="input-field py-1 text-[11px]"
                        >
                          <option value="sm">Compact</option>
                          <option value="md">Medium</option>
                          <option value="lg">Large</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                {/* Module E: Logo & Brand Watermark Overlay */}
                <div className="space-y-2.5 border-t pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Stamp className="h-3.5 w-3.5 text-primary" />
                      Logo & Watermark
                    </span>
                    <input
                      type="checkbox"
                      checked={r.brandingOverlay.logoEnabled}
                      onChange={(e) =>
                        r.setBrandingOverlay((prev) => ({
                          ...prev,
                          logoEnabled: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-emerald-600 rounded"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Brand label"
                      value={r.brandingOverlay.logoText}
                      onChange={(e) =>
                        r.setBrandingOverlay((prev) => ({ ...prev, logoText: e.target.value }))
                      }
                      className="input-field py-1 text-[11px]"
                    />
                    <input
                      type="text"
                      placeholder="Watermark text"
                      value={r.brandingOverlay.watermarkText}
                      onChange={(e) =>
                        r.setBrandingOverlay((prev) => ({ ...prev, watermarkText: e.target.value }))
                      }
                      className="input-field py-1 text-[11px]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="Logo position"
                      value={r.brandingOverlay.position}
                      onChange={(e) =>
                        r.setBrandingOverlay((prev) => ({
                          ...prev,
                          position: e.target.value as OverlayPosition,
                        }))
                      }
                      className="input-field py-1 text-[11px]"
                    >
                      <option value="top-right">Top Right</option>
                      <option value="top-left">Top Left</option>
                      <option value="bottom-right">Bottom Right</option>
                      <option value="bottom-left">Bottom Left</option>
                    </select>
                    <label className="btn btn-outline py-1 text-[11px] cursor-pointer text-center">
                      Upload Logo
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === "string") {
                              r.setBrandingOverlay((prev) => ({
                                ...prev,
                                logoEnabled: true,
                                logoImageUrl: reader.result as string,
                              }));
                            }
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                  </div>
                </div>

                {/* Module D: Authorized AI-Avatar Attire Settings */}
                <div className="space-y-2 border-t pt-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Shirt className="h-3.5 w-3.5 text-primary" />
                      AI Avatar Attire
                    </span>
                    <label className="flex items-center gap-1 text-[10px] font-semibold">
                      <input
                        type="checkbox"
                        checked={r.attireSettings.consentVerified}
                        onChange={(e) =>
                          r.setAttireSettings((prev) => ({
                            ...prev,
                            consentVerified: e.target.checked,
                          }))
                        }
                        className="accent-emerald-600"
                      />
                      Consent Approved
                    </label>
                  </div>
                  <select
                    aria-label="AI Avatar attire preset"
                    value={r.attireSettings.preset}
                    onChange={(e) =>
                      r.setAttireSettings((prev) => ({
                        ...prev,
                        preset: e.target.value as AttirePreset,
                      }))
                    }
                    className="input-field py-1.5 text-xs"
                  >
                    {ATTIRE_PRESETS.map((ap) => (
                      <option key={ap.id} value={ap.id}>
                        {ap.label} — {ap.description}
                      </option>
                    ))}
                  </select>
                  {r.attireSettings.preset === "custom" && (
                    <input
                      type="text"
                      placeholder="Custom approved attire name"
                      value={r.attireSettings.customLabel}
                      onChange={(e) =>
                        r.setAttireSettings((prev) => ({ ...prev, customLabel: e.target.value }))
                      }
                      className="input-field py-1 text-xs"
                    />
                  )}
                </div>
              </div>
            )}

            {/* Presentation Mode Overlay Controls */}
            {mode === "screen-camera" && r.status !== "stopped" && (
              <div className="space-y-2.5 border-t pt-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Camera Overlay (PiP)
                  </p>
                  <button
                    type="button"
                    onClick={() => r.setPipLayout(DEFAULT_PIP_LAYOUT)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" /> Reset
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { label: "Small", size: 0.16 },
                    { label: "Medium", size: 0.22 },
                    { label: "Large", size: 0.32 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => r.setPipLayout((p) => ({ ...p, size: preset.size }))}
                      className={`rounded-xl border py-1.5 text-xs font-semibold transition ${Math.abs(r.pipLayout.size - preset.size) < 0.03
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:bg-muted"
                        }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: "circle", label: "Circle" },
                      { id: "rounded", label: "Rectangle" },
                    ] as const
                  ).map((shapeOpt) => (
                    <button
                      key={shapeOpt.id}
                      type="button"
                      onClick={() => r.setPipLayout((p) => ({ ...p, shape: shapeOpt.id }))}
                      className={`rounded-xl border py-1.5 text-xs font-semibold transition ${r.pipLayout.shape === shapeOpt.id
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:bg-muted"
                        }`}
                    >
                      {shapeOpt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Resolution & Countdown Preferences */}
            {r.status !== "stopped" && (
              <div className="space-y-2.5 border-t pt-4">
                <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Recording Quality
                </label>
                <select
                  disabled={busy}
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as RecordingQuality)}
                  className="input-field text-xs py-1.5"
                >
                  <option value="1080p">1080p (Full HD 30fps)</option>
                  <option value="720p">720p (HD 30fps)</option>
                  <option value="4K">4K (Ultra HD 30fps)</option>
                </select>

                <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={countdownEnabled}
                    onChange={(e) => setCountdownEnabled(e.target.checked)}
                    disabled={busy}
                    className="rounded border-input accent-primary h-3.5 w-3.5"
                  />
                  <span>3-second countdown before recording</span>
                </label>
              </div>
            )}
          </div>

          {/* Primary Recording Controls & Post-Recording Actions */}
          <div className="border-t pt-5">
            {r.status === "idle" && (
              <button
                type="button"
                disabled={
                  screenModeUnsupported ||
                  !r.capabilities.mediaRecorderSupported ||
                  countdownVal !== null
                }
                onClick={initiateRecording}
                className="btn btn-danger w-full py-3.5 text-sm font-bold shadow-glow"
              >
                <Circle className="h-4 w-4 fill-current animate-pulse" />
                <span>Start Recording</span>
              </button>
            )}

            {busy && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground px-1">
                  <span>{r.status === "paused" ? "Recording Paused" : "Recording Active"}</span>
                  <span className="font-mono font-bold text-foreground">
                    {formatDuration(r.elapsed)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {r.status === "recording" ? (
                    <button
                      type="button"
                      onClick={r.pause}
                      className="btn btn-outline font-semibold"
                    >
                      <Pause className="h-4 w-4" /> Pause
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={r.resume}
                      className="btn btn-primary font-semibold"
                    >
                      <Play className="h-4 w-4" /> Resume
                    </button>
                  )}
                  <button type="button" onClick={r.stop} className="btn btn-danger font-bold">
                    <Square className="h-4 w-4 fill-current" /> Stop
                  </button>
                </div>
              </div>
            )}

            {/* Stopped State: Preview, Metadata, Upload to CMS, Download, Discard */}
            {r.status === "stopped" && r.result && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-muted-foreground">Title</span>
                  <input
                    disabled={uploading}
                    className="input-field text-xs"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Recording title"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-muted-foreground">Description</span>
                  <textarea
                    disabled={uploading}
                    className="input-field text-xs h-16 resize-none"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Brief description of this recording…"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">
                      Category
                    </span>
                    <select
                      disabled={uploading}
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="input-field text-xs py-1"
                    >
                      <option>Product Walkthroughs</option>
                      <option>Engineering & Code</option>
                      <option>Design Reviews</option>
                      <option>Bug Reports</option>
                      <option>Company Updates</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-muted-foreground">Access</span>
                    <select
                      disabled={uploading}
                      value={visibility}
                      onChange={(e) =>
                        setVisibility(e.target.value as "public" | "unlisted" | "private")
                      }
                      className="input-field text-xs py-1"
                    >
                      <option value="public">Public</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="private">Private</option>
                    </select>
                  </div>
                </div>

                {uploading && (
                  <div className="space-y-1.5 rounded-xl border bg-muted/30 p-2.5">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span className="flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                        <span>Uploading to CMS Storage…</span>
                      </span>
                      <span>{uploadProgress}%</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary transition-all duration-200"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {uploadError && (
                  <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive space-y-1.5">
                    <p className="font-bold flex items-center gap-1">
                      <AlertCircle className="h-3.5 w-3.5" /> Upload Failed
                    </p>
                    <p className="text-[11px]">{uploadError}</p>
                    <button
                      type="button"
                      onClick={handleUploadToCms}
                      className="btn btn-outline text-xs py-1 w-full font-bold border-destructive/30 hover:bg-destructive/20"
                    >
                      Retry Upload
                    </button>
                  </div>
                )}

                {uploadedVideoId && (
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                    <span>Upload complete! Saved to CMS & My Videos.</span>
                  </div>
                )}

                {!uploadedVideoId && (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={handleUploadToCms}
                    className="btn btn-primary w-full py-2.5 font-bold shadow-glow"
                  >
                    {uploading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Uploading ({uploadProgress}%)
                      </>
                    ) : (
                      <>
                        <UploadCloud className="h-4 w-4" /> Upload to CMS
                      </>
                    )}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={r.result.url}
                    download={`${title.trim() || "recording"}.${r.result.mimeType.includes("mp4") ? "mp4" : "webm"}`}
                    className="btn btn-outline py-2 text-xs font-semibold"
                  >
                    <Download className="h-4 w-4" /> Download
                  </a>

                  <button
                    type="button"
                    disabled={uploading}
                    onClick={handleDiscard}
                    className="btn btn-ghost py-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
                  >
                    <Trash2 className="h-4 w-4" /> Discard
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <FloatingTeleprompter open={teleprompterOpen} onClose={() => setTeleprompterOpen(false)} />
    </div>
  );
}
