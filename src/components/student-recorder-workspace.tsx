import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  CameraOff,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  MonitorUp,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  SwitchCamera,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { MAX_ASSIGNMENT_DURATION_SEC } from "../lib/assignments";
import { useStudentStore } from "../lib/student-store";
import { useRecorder, type SourceMode } from "../lib/use-recorder";
import { formatDuration } from "../lib/videos";
import { StudentSubmissionForm, type SubmittableVideoAsset } from "./student-submission-form";

type Props = {
  assignmentId?: string | undefined;
  resubmitSubmissionId?: string | undefined;
};

export function StudentRecorderWorkspace({ assignmentId, resubmitSubmissionId }: Props) {
  const { user, assignments } = useStudentStore();
  const assignment = assignments.find((a) => a.id === assignmentId);

  const recorder = useRecorder(user?.name || "Student", user?.applicationNumber || "");

  const [mode, setMode] = useState<SourceMode>(() =>
    recorder.capabilities.getDisplayMediaSupported ? "camera" : "camera",
  );
  const [micWanted, setMicWanted] = useState(true);
  const [camWanted, setCamWanted] = useState(true);
  const [quality, setQuality] = useState<"720p" | "1080p">("720p");

  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const directCameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const playbackVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (
      mode !== "audio" &&
      mode !== "screen" &&
      camWanted &&
      recorder.status === "idle" &&
      recorder.capabilities.getUserMediaSupported &&
      !recorder.cameraStream
    ) {
      void recorder.enableCameraPreview(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, camWanted, recorder.status]);

  useEffect(() => {
    const vid = directCameraVideoRef.current;
    if (vid && recorder.cameraStream) {
      vid.srcObject = recorder.cameraStream;
      void vid.play().catch(() => {});
    }
  }, [recorder.cameraStream]);

  // Enforce 4-minute assignment cap automatically
  useEffect(() => {
    if (
      assignmentId &&
      recorder.status === "recording" &&
      recorder.elapsed >= MAX_ASSIGNMENT_DURATION_SEC
    ) {
      recorder.stop();
      toast.info("Maximum 4-minute assignment recording limit reached.");
    }
  }, [assignmentId, recorder]);

  const handleFullscreenPreview = async () => {
    const target = recorder.result ? playbackVideoRef.current : previewStageRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (typeof target.requestFullscreen === "function") {
        await target.requestFullscreen();
      } else {
        const webkitEl = target as unknown as { webkitEnterFullscreen?: () => void };
        webkitEl.webkitEnterFullscreen?.();
      }
    } catch {
      toast.error("Fullscreen preview is blocked by your browser settings.");
    }
  };

  const handleDeleteRecording = () => {
    recorder.reset();
    toast.success("Recording deleted. Ready to record again.");
  };

  const handleReRecord = () => {
    recorder.reset();
    if (mode !== "audio" && mode !== "screen" && camWanted) {
      void recorder.enableCameraPreview(undefined);
    }
  };

  const submittableAsset: SubmittableVideoAsset | null = useMemo(() => {
    if (!recorder.result) return null;
    const ext = recorder.result.mimeType.includes("mp4") ? "mp4" : "webm";
    return {
      file: recorder.result.blob,
      fileName: `recording-${Date.now()}.${ext}`,
      mimeType: recorder.result.mimeType || `video/${ext}`,
      durationSec: recorder.result.durationSec,
      sizeBytes: recorder.result.sizeBytes,
    };
  }, [recorder.result]);

  const statusBadge = (() => {
    if (recorder.status === "recording") {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white animate-pulse">
          <span className="h-2 w-2 rounded-full bg-white" />
          RECORDING
        </span>
      );
    }
    if (recorder.status === "paused") {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-3 py-1 text-xs font-bold text-white">
          PAUSED
        </span>
      );
    }
    if (recorder.status === "stopped" && recorder.result) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold text-white">
          PREVIEW READY
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-700 px-3 py-1 text-xs font-semibold text-white">
        STANDBY
      </span>
    );
  })();

  const modeButtons: Array<{
    id: SourceMode;
    label: string;
    icon: typeof Camera;
    disabled?: boolean;
  }> = [
    { id: "camera", label: "Webcam + Audio", icon: Camera },
    { id: "audio", label: "Audio Only", icon: Mic },
    {
      id: "screen-camera",
      label: "Screen + Cam",
      icon: MonitorUp,
      disabled: !recorder.capabilities.getDisplayMediaSupported,
    },
    {
      id: "screen",
      label: "Screen Only",
      icon: Monitor,
      disabled: !recorder.capabilities.getDisplayMediaSupported,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {assignment
              ? `Assignment ${assignment.number}: ${assignment.title}`
              : resubmitSubmissionId
                ? "Re-record Submission Video"
                : "Video Recording Studio"}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {assignment
              ? assignment.prompt
              : "Works across Desktop, Laptop, Android, iPhone, and Tablet browsers. Preview and verify before submitting."}
          </p>
        </div>
        {assignment && (
          <span className="self-start rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            Max {Math.round(MAX_ASSIGNMENT_DURATION_SEC / 60)} min · {assignment.shortTitle}
          </span>
        )}
      </div>

      {/* Mode Selector + Compatibility Alert */}
      {!recorder.capabilities.isSecureContext && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Camera and microphone recording require HTTPS or localhost secure context.</span>
        </div>
      )}

      {recorder.error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{recorder.error}</span>
        </div>
      )}

      {recorder.deviceNotice && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
          {recorder.deviceNotice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Stage & Recorder Controls */}
        <div className="lg:col-span-7 space-y-4">
          {/* Capture Mode Pills */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {modeButtons.map((btn) => {
              const Icon = btn.icon;
              const selected = mode === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  disabled={
                    btn.disabled || recorder.status === "recording" || recorder.status === "paused"
                  }
                  onClick={() => setMode(btn.id)}
                  className={`flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-semibold transition-all ${
                    selected
                      ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  } disabled:opacity-45 disabled:cursor-not-allowed`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{btn.label}</span>
                </button>
              );
            })}
          </div>

          {!recorder.capabilities.getDisplayMediaSupported && (
            <p className="text-[11px] text-slate-500">
              Mobile/iOS Safari supports Webcam + Audio and Audio-Only capture natively; Screen
              sharing is automatically disabled when unsupported by the device browser.
            </p>
          )}

          {/* Video / Canvas Stage */}
          <div
            ref={previewStageRef}
            className="relative overflow-hidden rounded-3xl bg-slate-950 aspect-video shadow-lg border border-slate-800"
          >
            {/* Top Status & Duration Bar */}
            <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent px-4 py-3">
              {statusBadge}
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-black/60 px-3 py-1 font-mono text-xs font-semibold text-white backdrop-blur">
                  {formatDuration(recorder.result ? recorder.result.durationSec : recorder.elapsed)}
                  {assignmentId ? ` / ${formatDuration(MAX_ASSIGNMENT_DURATION_SEC)}` : ""}
                </span>
                <button
                  type="button"
                  onClick={handleFullscreenPreview}
                  aria-label="Fullscreen preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                >
                  <Maximize2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {recorder.result ? (
              <video
                ref={playbackVideoRef}
                src={recorder.result.url}
                controls
                playsInline
                className="h-full w-full object-contain bg-black"
              />
            ) : recorder.status === "recording" || recorder.status === "paused" ? (
              recorder.capabilities.canvasCaptureSupported &&
              !(
                mode === "camera" &&
                recorder.capabilities.isSafariBrowser &&
                recorder.capabilities.isMobileDevice
              ) ? (
                <canvas
                  ref={recorder.previewCanvasRef}
                  className="h-full w-full object-contain bg-slate-950"
                />
              ) : (
                <video
                  ref={directCameraVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`h-full w-full object-cover ${
                    recorder.facingMode === "user" ? "-scale-x-100" : ""
                  }`}
                />
              )
            ) : mode === "audio" ? (
              <div className="flex h-full flex-col items-center justify-center text-white px-6 text-center">
                <div className="grid h-16 w-16 place-items-center rounded-full bg-indigo-600/30 border border-indigo-400/50">
                  <Mic className="h-8 w-8 text-indigo-300" />
                </div>
                <p className="mt-4 text-sm font-semibold">Audio Recording Mode Ready</p>
                <p className="mt-1 text-xs text-slate-400">
                  Press Start Recording to capture microphone audio into a submittable file.
                </p>
              </div>
            ) : recorder.cameraStream ? (
              <video
                ref={directCameraVideoRef}
                autoPlay
                muted
                playsInline
                className={`h-full w-full object-cover ${
                  recorder.facingMode === "user" ? "-scale-x-100" : ""
                }`}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center text-slate-300 px-6 text-center">
                <Camera className="h-10 w-10 text-slate-500" />
                <p className="mt-3 text-sm font-medium">
                  Live camera preview will appear once permission is granted.
                </p>
                <button
                  type="button"
                  onClick={() => recorder.enableCameraPreview(undefined)}
                  className="mt-3 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Enable Camera Preview
                </button>
              </div>
            )}
          </div>

          {/* Primary Recorder Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              {recorder.status === "idle" && (
                <button
                  type="button"
                  onClick={() =>
                    recorder.start({
                      mode,
                      micEnabled: micWanted,
                      cameraEnabled: mode !== "audio" && camWanted,
                      quality,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 transition-colors"
                >
                  <span className="h-2.5 w-2.5 rounded-full bg-white" />
                  Start Recording
                </button>
              )}

              {recorder.status === "recording" && (
                <>
                  {recorder.capabilities.pauseSupported && (
                    <button
                      type="button"
                      onClick={recorder.pause}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <Pause className="h-4 w-4" />
                      Pause
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={recorder.stop}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                  >
                    <Square className="h-4 w-4 fill-current" />
                    Stop Recording
                  </button>
                </>
              )}

              {recorder.status === "paused" && (
                <>
                  <button
                    type="button"
                    onClick={recorder.resume}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Resume
                  </button>
                  <button
                    type="button"
                    onClick={recorder.stop}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                  >
                    <Square className="h-4 w-4 fill-current" />
                    Finish
                  </button>
                </>
              )}

              {recorder.status === "stopped" && (
                <>
                  <button
                    type="button"
                    onClick={handleReRecord}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Re-record
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteRecording}
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Recording
                  </button>
                  <button
                    type="button"
                    onClick={handleFullscreenPreview}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Maximize2 className="h-4 w-4" />
                    Fullscreen
                  </button>
                </>
              )}
            </div>

            {/* Device Quick Toggles */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !micWanted;
                  setMicWanted(next);
                  if (recorder.status === "recording" || recorder.status === "paused") {
                    recorder.toggleMic();
                  }
                }}
                aria-label="Toggle microphone"
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                  (
                    recorder.status === "recording" || recorder.status === "paused"
                      ? recorder.micEnabled
                      : micWanted
                  )
                    ? "border-slate-200 bg-white text-slate-700"
                    : "border-rose-200 bg-rose-50 text-rose-700"
                }`}
              >
                {(
                  recorder.status === "recording" || recorder.status === "paused"
                    ? recorder.micEnabled
                    : micWanted
                ) ? (
                  <Mic className="h-4 w-4" />
                ) : (
                  <MicOff className="h-4 w-4" />
                )}
              </button>

              {mode !== "audio" && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !camWanted;
                    setCamWanted(next);
                    if (recorder.status === "recording" || recorder.status === "paused") {
                      recorder.toggleCamera();
                    }
                  }}
                  aria-label="Toggle camera"
                  className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                    camWanted
                      ? "border-slate-200 bg-white text-slate-700"
                      : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
                >
                  {camWanted ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
                </button>
              )}

              {recorder.capabilities.isMobileDevice && mode !== "audio" && (
                <button
                  type="button"
                  onClick={() => {
                    recorder.toggleFacingMode();
                    if (recorder.status === "idle") {
                      void recorder.enableCameraPreview(undefined);
                    }
                  }}
                  aria-label="Switch front or back camera"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <SwitchCamera className="h-4 w-4" />
                  Flip
                </button>
              )}

              {recorder.cameras.length > 1 && recorder.status === "idle" && (
                <select
                  aria-label="Select camera"
                  value={recorder.selectedCameraId}
                  onChange={(e) => {
                    void recorder.switchCamera(e.target.value);
                  }}
                  className="h-10 max-w-[140px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                >
                  {recorder.cameras.map((c) => (
                    <option key={c.deviceId} value={c.deviceId}>
                      {c.label}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Recording quality"
                value={quality}
                disabled={recorder.status === "recording" || recorder.status === "paused"}
                onChange={(e) => setQuality(e.target.value as "720p" | "1080p")}
                className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700"
              >
                <option value="720p">720p HD</option>
                <option value="1080p">1080p FHD</option>
              </select>
            </div>
          </div>

          {recorder.result && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
              <span>
                Captured {formatDuration(recorder.result.durationSec)} ·{" "}
                {(recorder.result.sizeBytes / (1024 * 1024)).toFixed(2)} MB ·{" "}
                {recorder.result.mimeType}
              </span>
              <button
                type="button"
                onClick={handleReRecord}
                className="inline-flex items-center gap-1 font-bold text-emerald-800 hover:underline"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Start Fresh
              </button>
            </div>
          )}
        </div>

        {/* Submission Form */}
        <div className="lg:col-span-5">
          <StudentSubmissionForm
            asset={submittableAsset}
            defaultAssignmentId={assignmentId}
            resubmitSubmissionId={resubmitSubmissionId}
          />
        </div>
      </div>
    </div>
  );
}
