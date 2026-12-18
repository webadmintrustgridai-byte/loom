import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useBlocker } from "@tanstack/react-router";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CameraOff,
  Lock,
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
import {
  isWithinAssignmentDuration,
  MAX_ASSIGNMENT_DURATION_SEC,
  type ScreeningAssignment,
} from "../lib/assignments";
import { useStudentStore } from "../lib/student-store";
import { useRecorder, type SourceMode } from "../lib/use-recorder";
import { captureVideoThumbnail } from "../lib/video-thumbnail";
import { formatDuration } from "../lib/videos";
import { EmptyPanel, LoadingPanel, Notice } from "./feedback";
import { StudentSubmissionForm, type SubmittableVideoAsset } from "./student-submission-form";
import { VideoRecordingInstructions } from "./video-recording-instructions";

type Props = {
  assignmentId?: string | undefined;
  resubmitSubmissionId?: string | undefined;
};

/** Checks that a topic can be recorded before asking anyone to speak for three minutes. */
export function StudentRecorderWorkspace({ assignmentId, resubmitSubmissionId }: Props) {
  const { assignments, submissions, loadingData } = useStudentStore();
  const submission = submissions.find((s) =>
    resubmitSubmissionId
      ? s.submissionId === resubmitSubmissionId
      : s.assignmentId === assignmentId,
  );
  const assignment = assignments.find((a) => a.id === (submission?.assignmentId ?? assignmentId));

  if (loadingData && submissions.length === 0) return <LoadingPanel label="Loading your topic…" />;

  const problem = !assignment
    ? "This assessment topic does not exist."
    : submission && !submission.canReplaceVideo
      ? "You have already submitted a video for this topic."
      : null;
  if (!assignment || problem) {
    return (
      <EmptyPanel icon={Camera} title={problem ?? ""}>
        <Link
          to="/student/dashboard"
          className="mt-3 inline-flex rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Back to dashboard
        </Link>
      </EmptyPanel>
    );
  }
  return <RecorderStudio assignment={assignment} resubmitSubmissionId={submission?.submissionId} />;
}

function RecorderStudio({
  assignment,
  resubmitSubmissionId,
}: {
  assignment: ScreeningAssignment;
  resubmitSubmissionId?: string | undefined;
}) {
  const { user } = useStudentStore();
  const effectiveAssignmentId = assignment.id;

  const recorder = useRecorder(user?.name || "Student", user?.applicationNumber || "", {
    fixedBackgroundImageUrl: "/RIT_background.png",
  });

  const [mode, setMode] = useState<SourceMode>("camera");
  const [micWanted, setMicWanted] = useState(true);
  const [camWanted, setCamWanted] = useState(true);
  const [quality, setQuality] = useState<"720p" | "1080p">("1080p");
  const [isUploading, setIsUploading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"discard" | "retake" | null>(null);
  const [preparationCountdown, setPreparationCountdown] = useState<number | null>(null);
  const [recordingConsent, setRecordingConsent] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | undefined>(undefined);
  const [countdownNotice, setCountdownNotice] = useState<string | null>(null);

  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const directCameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const playbackVideoRef = useRef<HTMLVideoElement | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);
  const preparationTimerRef = useRef<number | null>(null);
  const triggeredThresholdsRef = useRef(new Set<number>());

  const { status: recorderStatus, elapsed: recorderElapsed, stop: stopRecorder } = recorder;

  useEffect(() => {
    if (
      (mode === "audio" || mode === "screen" || !camWanted) &&
      recorder.status === "idle" &&
      recorder.cameraStream
    ) {
      recorder.disableCameraPreview();
      return;
    }
    if (
      mode !== "audio" &&
      mode !== "screen" &&
      camWanted &&
      recordingConsent &&
      recorder.status === "idle" &&
      recorder.capabilities.getUserMediaSupported &&
      !recorder.cameraStream
    ) {
      void recorder.enableCameraPreview(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, camWanted, recordingConsent, recorder.status]);

  useEffect(() => {
    const vid = directCameraVideoRef.current;
    if (vid && recorder.cameraStream) {
      vid.srcObject = recorder.cameraStream;
      void vid.play().catch(() => {});
    }
  }, [recorder.cameraStream, recorder.status, mode]);

  useEffect(() => {
    if (!effectiveAssignmentId) return;
    if (recorderStatus === "recording" || recorderStatus === "paused") {
      window.sessionStorage.setItem("assessment-recording", effectiveAssignmentId);
    } else {
      window.sessionStorage.removeItem("assessment-recording");
    }
    return () => {
      window.sessionStorage.removeItem("assessment-recording");
    };
  }, [effectiveAssignmentId, recorderStatus]);

  // A refresh or closed tab would lose the recording, because it only exists in this page.
  const hasUnsavedRecording =
    recorderStatus === "recording" || recorderStatus === "paused" || (recorder.result !== null && !submitted);
  const modesLocked =
    recorderStatus === "recording" || recorderStatus === "paused" || (recorder.result !== null && !submitted) || isUploading;

  useEffect(() => {
    if (!hasUnsavedRecording) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsavedRecording]);

  const navBlocker = useBlocker({
    shouldBlockFn: () => hasUnsavedRecording && !isUploading,
    enableBeforeUnload: false,
    withResolver: true,
  });

  const dialogKind: "discard" | "retake" | "leave" | null =
    confirmAction ?? (navBlocker.status === "blocked" ? "leave" : null);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (dialogKind) {
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [dialogKind]);

  useEffect(() => {
    if (
      effectiveAssignmentId &&
      recorderStatus === "recording" &&
      recorderElapsed >= MAX_ASSIGNMENT_DURATION_SEC
    ) {
      stopRecorder();
      toast.info(
        "Maximum 3-minute assessment recording limit reached. Recording stopped automatically.",
      );
    }
  }, [effectiveAssignmentId, recorderStatus, recorderElapsed, stopRecorder]);

  useEffect(() => {
    if (!effectiveAssignmentId || recorderStatus !== "recording") {
      setCountdownNotice(null);
      return;
    }
    const remaining = Math.max(0, MAX_ASSIGNMENT_DURATION_SEC - recorderElapsed);
    if (remaining <= 60 && remaining > 30 && !triggeredThresholdsRef.current.has(60)) {
      triggeredThresholdsRef.current.add(60);
      toast.info("60 seconds remaining in this assessment video.");
      setCountdownNotice("60 seconds remaining — begin summarizing your key points.");
    } else if (remaining <= 30 && remaining > 10 && !triggeredThresholdsRef.current.has(30)) {
      triggeredThresholdsRef.current.add(30);
      toast.warning("Warning: 30 seconds remaining before automatic stop.");
      setCountdownNotice("Warning: 30 seconds remaining.");
    } else if (remaining <= 10) {
      setCountdownNotice(`Final ${remaining}s remaining — wrap up now.`);
    }
  }, [effectiveAssignmentId, recorderStatus, recorderElapsed]);

  useEffect(() => {
    let active = true;
    const resultUrl = recorder.result?.url;
    if (!resultUrl) {
      setThumbnailUrl(undefined);
      return;
    }
    void captureVideoThumbnail(resultUrl).then((dataUrl) => {
      if (active) setThumbnailUrl(dataUrl);
    });
    return () => {
      active = false;
    };
  }, [recorder.result?.url]);

  useEffect(
    () => () => {
      if (preparationTimerRef.current !== null) {
        window.clearTimeout(preparationTimerRef.current);
      }
    },
    [],
  );

  const startRecording = () => {
    if (!recordingConsent) {
      toast.error("Consent is required before recording.");
      return;
    }
    if (preparationTimerRef.current !== null) return;
    triggeredThresholdsRef.current.clear();
    setCountdownNotice(null);
    let remaining = 3;
    const tick = () => {
      if (remaining === 0) {
        preparationTimerRef.current = null;
        setPreparationCountdown(null);
        void recorder.start({
          mode,
          micEnabled: micWanted,
          cameraEnabled: mode !== "audio" && camWanted,
          quality,
        });
        return;
      }
      setPreparationCountdown(remaining);
      remaining -= 1;
      preparationTimerRef.current = window.setTimeout(tick, 1000);
    };
    tick();
  };

  const handlePreviewPlayback = () => {
    const el = playbackVideoRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.currentTime = 0;
    void el.play().catch(() => {});
  };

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

  const handleCancelDialog = () => {
    setConfirmAction(null);
    confirmDialogRef.current?.close();
    if (navBlocker.status === "blocked") {
      navBlocker.reset();
    }
  };

  const handleConfirmDialog = () => {
    const kind = dialogKind;
    setConfirmAction(null);
    confirmDialogRef.current?.close();
    recorder.reset();
    setSubmitted(false);
    if (kind === "leave") {
      if (navBlocker.status === "blocked") {
        navBlocker.proceed();
      }
      return;
    }
    if (mode !== "audio" && mode !== "screen" && camWanted && recordingConsent) {
      void recorder.enableCameraPreview(undefined);
    }
    toast.success(
      kind === "retake"
        ? "Previous recording cleared. Ready for a new take."
        : "Recording discarded. Capture modes unlocked.",
    );
  };

  const handleDeleteRecording = () => {
    if (!recorder.result || submitted || isUploading) return;
    setConfirmAction("discard");
  };

  const handleReRecord = () => {
    if (isUploading) return;
    if (recorder.result && !submitted) {
      setConfirmAction("retake");
      return;
    }
    recorder.reset();
    setSubmitted(false);
    if (mode !== "audio" && mode !== "screen" && camWanted && recordingConsent) {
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
      submissionMethod: "recorded",
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
    };
  }, [recorder.result, thumbnailUrl]);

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
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-700 px-3 py-1 text-xs font-bold text-white">
          PAUSED
        </span>
      );
    }
    if (recorder.status === "stopped" && recorder.result) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-700 px-3 py-1 text-xs font-bold text-white">
          PREVIEW READY
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/95 px-3 py-1 text-xs font-semibold text-slate-700 shadow-xs">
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
    { id: "camera", label: "Camera", icon: Camera },
    {
      id: "screen",
      label: "Screen",
      icon: Monitor,
      disabled: !recorder.capabilities.getDisplayMediaSupported,
    },
    {
      id: "screen-camera",
      label: "Camera + Screen",
      icon: MonitorUp,
      disabled: !recorder.capabilities.getDisplayMediaSupported,
    },
    { id: "audio", label: "Audio Only", icon: Mic },
  ];

  const micActive =
    recorder.status === "recording" || recorder.status === "paused"
      ? recorder.micEnabled
      : micWanted;

  return (
    <section
      aria-label="DeepMind Video Assessment Recorder"
      className="relative overflow-hidden rounded-3xl border border-slate-200/90 shadow-sm"
      style={{
        backgroundImage: "url('/RIT_background.png')",
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
      }}
    >
      <div className="space-y-5 bg-white/75 p-4 backdrop-blur-[1px] sm:p-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white/90 p-4 shadow-xs backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <img
              src="/trustgrid-logo.png"
              alt="TRUSTGRID.AI"
              className="h-7 w-auto object-contain"
            />
            <span className="h-4 w-px bg-slate-200" aria-hidden="true" />
            <Link
              to="/student/dashboard"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to dashboard
            </Link>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Video {assignment.number}: {assignment.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600">{assignment.prompt}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
              micActive ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
            }`}
          >
            {micActive ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
            {micActive ? "Microphone Active" : "Microphone Muted"}
          </span>
          {assignment && (
            <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              Duration: 2–3 min · Video {assignment.number}
            </span>
          )}
        </div>
      </div>

      {assignment && (
        <details open className="rounded-2xl border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-bold text-slate-900">
            Guiding questions and recommended speaking times
          </summary>
          <p className="mt-2 text-xs text-slate-600">{assignment.focus}</p>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {assignment.sections.map((section) => (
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

      {assignment && (
        <label
          className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3.5 text-xs leading-relaxed transition-colors ${
            recordingConsent
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
              : "border-indigo-200 bg-indigo-50/70 text-indigo-950"
          }`}
        >
          <input
            type="checkbox"
            checked={recordingConsent}
            onChange={(event) => setRecordingConsent(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
          />
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Recording and storage consent:</strong> I agree to capture and store this
              assessment video for evaluation. Access is limited to authorized reviewers. Camera and
              microphone permissions are requested only after I agree.
            </span>
            <span
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                recordingConsent ? "bg-emerald-700 text-white" : "bg-indigo-600 text-white"
              }`}
            >
              {recordingConsent ? "Camera Unlocked" : "Step 1 · Required"}
            </span>
          </div>
        </label>
      )}

      {/* Mode Selector + Compatibility Alert */}
      {!recorder.capabilities.isSecureContext && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Recording only works on a secure (https) address.</span>
        </div>
      )}

      {recorder.error && <Notice>{recorder.error}</Notice>}
      {recorder.deviceNotice && <Notice tone="warning">{recorder.deviceNotice}</Notice>}

      <VideoRecordingInstructions />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Stage & Recorder Controls */}
        <div className="lg:col-span-7 space-y-4">
          {/* Capture Mode Pills */}
          <div className="space-y-2 rounded-2xl border border-slate-200/90 bg-white/90 p-3 shadow-xs backdrop-blur-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-disabled={modesLocked}>
              {modeButtons.map((btn) => {
                const Icon = btn.icon;
                const selected = mode === btn.id;
                const isDisabled = Boolean(btn.disabled || modesLocked);
                return (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      if (submitted && recorder.result) {
                        recorder.reset();
                        setSubmitted(false);
                      }
                      setMode(btn.id);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-xs font-semibold transition-all ${
                      selected
                        ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                        : "border-slate-200 bg-slate-50/90 text-slate-800 hover:bg-white"
                    } ${modesLocked ? "blur-[1.5px] opacity-45 cursor-not-allowed" : "disabled:opacity-45 disabled:cursor-not-allowed"}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{btn.label}</span>
                  </button>
                );
              })}
            </div>
            {modesLocked && (
              <p className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/95 px-3 py-2 text-xs font-medium text-amber-900">
                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                {recorder.result && !submitted
                  ? "Recording modes are locked until you submit or discard your recorded video."
                  : isUploading
                    ? "Upload in progress. Recording modes will unlock once submission finishes."
                    : "Recording modes are locked while recording is active."}
              </p>
            )}
          </div>

          {!recorder.capabilities.getDisplayMediaSupported && (
            <p className="rounded-xl bg-white/85 px-3 py-1.5 text-[11px] font-medium text-slate-700">
              Screen sharing is not available in this browser. You can record with your camera or
              with audio only.
            </p>
          )}

          {/* Video / Canvas Stage */}
          <div
            ref={previewStageRef}
            className="relative overflow-hidden rounded-3xl border border-slate-200/90 bg-gradient-to-br from-white/95 via-slate-50/95 to-indigo-50/90 aspect-video shadow-md"
          >
            {/* Top Status & Duration Bar */}
            <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-white/95 via-white/80 to-transparent px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                {statusBadge}
                {(mode === "camera" || mode === "screen-camera") && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 shadow-xs">
                    {recorder.segmentationStatus === "loading"
                      ? "Loading RIT Background…"
                      : "RIT Background Active"}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-3 py-1 font-mono text-xs font-semibold shadow-xs ${
                    effectiveAssignmentId &&
                    !recorder.result &&
                    recorder.status === "recording" &&
                    MAX_ASSIGNMENT_DURATION_SEC - recorder.elapsed <= 10
                      ? "animate-pulse bg-rose-600 text-white"
                      : "border border-slate-200 bg-white/95 text-slate-900"
                  }`}
                >
                  {formatDuration(
                    recorder.result
                      ? recorder.result.durationSec
                      : effectiveAssignmentId
                        ? Math.max(0, MAX_ASSIGNMENT_DURATION_SEC - recorder.elapsed)
                        : recorder.elapsed,
                  )}
                  {effectiveAssignmentId && !recorder.result
                    ? ` / ${formatDuration(MAX_ASSIGNMENT_DURATION_SEC)}`
                    : ""}
                </span>
                <button
                  type="button"
                  onClick={handleFullscreenPreview}
                  aria-label="Fullscreen preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-700 shadow-xs hover:bg-slate-50"
                >
                  <Maximize2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {preparationCountdown !== null && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white/85 text-slate-900 backdrop-blur-md">
                <span className="text-xs font-bold uppercase tracking-widest text-indigo-700">
                  Starting Assessment Recording
                </span>
                <span className="mt-2 text-6xl font-black tabular-nums text-slate-900">
                  {preparationCountdown}
                </span>
                <span className="mt-2 text-xs text-slate-600">Prepare to speak clearly</span>
              </div>
            )}

            {countdownNotice && recorder.status === "recording" && (
              <div
                className={`absolute inset-x-4 bottom-3 z-20 rounded-xl px-3.5 py-2 text-center text-xs font-bold shadow-md ${
                  MAX_ASSIGNMENT_DURATION_SEC - recorder.elapsed <= 10
                    ? "bg-rose-600/95 text-white"
                    : "bg-amber-500/95 text-slate-950"
                }`}
              >
                {countdownNotice}
              </div>
            )}

            {recorder.result ? (
              <video
                ref={playbackVideoRef}
                src={recorder.result.url}
                controls
                playsInline
                className="h-full w-full object-contain bg-white"
              />
            ) : recorder.status === "recording" || recorder.status === "paused" ? (
              recorder.capabilities.canvasCaptureSupported ? (
                <canvas
                  ref={recorder.previewCanvasRef}
                  className="h-full w-full object-contain bg-white"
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
              <div className="flex h-full flex-col items-center justify-center px-6 text-center text-slate-800">
                <div className="grid h-16 w-16 place-items-center rounded-full border border-indigo-200 bg-indigo-50">
                  <Mic className="h-8 w-8 text-indigo-600" />
                </div>
                <p className="mt-4 text-sm font-semibold text-slate-900">
                  Audio Recording Mode Ready
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Press Start Recording to record with your microphone.
                </p>
              </div>
            ) : mode === "screen" ? (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center text-slate-800">
                <div className="grid h-16 w-16 place-items-center rounded-full border border-indigo-200 bg-indigo-50">
                  <Monitor className="h-8 w-8 text-indigo-600" />
                </div>
                <p className="mt-4 text-sm font-semibold text-slate-900">
                  Screen Recording Mode Ready
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Press Start Recording and choose the screen or window to share.
                </p>
              </div>
            ) : recorder.cameraStream ? (
              recorder.capabilities.canvasCaptureSupported ? (
                <canvas
                  ref={recorder.previewCanvasRef}
                  className="h-full w-full object-contain bg-white"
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
            ) : (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center text-slate-700">
                <Camera className="h-10 w-10 text-slate-400" />
                <p className="mt-3 text-sm font-medium text-slate-700">
                  {recordingConsent
                    ? "Live camera preview will appear once permission is granted."
                    : "Agree to the recording and storage notice before enabling the camera."}
                </p>
                {recordingConsent && (
                  <button
                    type="button"
                    onClick={() => recorder.enableCameraPreview(undefined)}
                    className="mt-3 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Enable Camera Preview
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Primary Recorder Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white/95 p-4 shadow-xs backdrop-blur-sm">
            <div className="flex flex-wrap items-center gap-2">
              {recorder.status === "idle" && (
                <button
                  type="button"
                  onClick={startRecording}
                  disabled={!recordingConsent || preparationCountdown !== null}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 transition-colors"
                >
                  <span className="h-2.5 w-2.5 rounded-full bg-white" />
                  {!recordingConsent
                    ? "Consent Required"
                    : preparationCountdown !== null
                      ? `Get ready: ${preparationCountdown}`
                      : "Start Recording"}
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
                    onClick={handlePreviewPlayback}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Preview Video
                  </button>
                  <button
                    type="button"
                    onClick={handleReRecord}
                    disabled={isUploading}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Retake Video
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteRecording}
                    disabled={isUploading}
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    Discard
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
                disabled={modesLocked}
                onChange={(e) => setQuality(e.target.value as "720p" | "1080p")}
                className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                <option value="1080p">1080p FHD</option>
                <option value="720p">720p HD</option>
              </select>
            </div>
          </div>

          {recorder.result && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs ${
                !isWithinAssignmentDuration(recorder.result.durationSec, assignment)
                  ? "border-rose-200 bg-rose-50 text-rose-900"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              <span>
                Captured {formatDuration(recorder.result.durationSec)} ·{" "}
                {(recorder.result.sizeBytes / (1024 * 1024)).toFixed(2)} MB ·{" "}
                {recorder.result.mimeType.split(";")[0]}
                {isWithinAssignmentDuration(recorder.result.durationSec, assignment)
                  ? ""
                  : ". Videos must be between 2:00 and 3:00, so please retake it."}
              </span>
              <button
                type="button"
                onClick={handleReRecord}
                disabled={isUploading}
                className="inline-flex items-center gap-1 font-bold hover:underline disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retake Video
              </button>
            </div>
          )}
        </div>

        {/* Submission Form */}
        <div className="lg:col-span-5">
          <StudentSubmissionForm
            asset={submittableAsset}
            defaultAssignmentId={effectiveAssignmentId}
            resubmitSubmissionId={resubmitSubmissionId}
            lockTopicSelection
            onUploadingChange={setIsUploading}
            onSuccess={() => setSubmitted(true)}
          />
        </div>
      </div>
      </div>

      <dialog
        ref={confirmDialogRef}
        className="tg-confirm-dialog"
        aria-labelledby="recorder-confirm-title"
        aria-describedby="recorder-confirm-desc"
        onCancel={(event) => {
          event.preventDefault();
          handleCancelDialog();
        }}
      >
        <div className="p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-50 border border-amber-200 text-amber-700">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <h2 id="recorder-confirm-title" className="text-base font-bold text-slate-900">
                {dialogKind === "leave"
                  ? "Leave without submitting?"
                  : dialogKind === "retake"
                    ? "Retake this recording?"
                    : "Discard unsaved recording?"}
              </h2>
              <p id="recorder-confirm-desc" className="text-xs leading-relaxed text-slate-600">
                {dialogKind === "leave"
                  ? "Your recorded video has not been submitted yet. Leaving this page will discard it."
                  : dialogKind === "retake"
                    ? "Your current recorded preview will be discarded so you can record a fresh take."
                    : "This will clear the recorded preview and unlock all capture modes."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button
              type="button"
              autoFocus
              onClick={handleCancelDialog}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Keep Recording
            </button>
            <button
              type="button"
              onClick={handleConfirmDialog}
              className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
            >
              {dialogKind === "leave"
                ? "Discard & Leave"
                : dialogKind === "retake"
                  ? "Discard & Retake"
                  : "Discard Recording"}
            </button>
          </div>
        </div>
      </dialog>
    </section>
  );
}
