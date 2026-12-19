import { useCallback, useEffect, useRef, useState } from "react";
import { blobSource, readContainerDuration, withWebmDuration } from "./video-container";
import {
  createInitialAttireSettings,
  createInitialBackgroundSettings,
  createInitialBrandingSettings,
  drawBrandingOverlay,
  drawCameraWithEffects,
  drawImageCover,
  drawLowerThirdOverlay,
  persistDefaultBackgroundSettings,
  PersonSegmenter,
  PRESET_BACKGROUNDS,
  supportsCanvasFilterBlur,
  type AttireSettings,
  type BackgroundMode,
  type BackgroundSettings,
  type BrandingOverlaySettings,
  type NameOverlaySettings,
  type SegmentationEngineStatus,
} from "./studio-effects";

/**
 * VideoZoom-style browser recording engine powered by getDisplayMedia, getUserMedia,
 * Web Audio mixing, background segmentation, lower-third name overlay, and MediaRecorder.
 */
export type SourceMode = "screen" | "camera" | "screen-camera" | "audio";
export type RecorderStatus = "idle" | "recording" | "paused" | "stopped";
export type RecordingQuality = "720p" | "1080p" | "4K";
export type PipShape = "circle" | "rounded";
export type CameraFacingMode = "user" | "environment";

export type PipLayout = {
  /** Normalized X coordinate (0..1 of stage width) */
  x: number;
  /** Normalized Y coordinate (0..1 of stage height) */
  y: number;
  /** Normalized width relative to stage width (0.12..0.44) */
  size: number;
  shape: PipShape;
};

export type MediaDeviceOption = {
  deviceId: string;
  label: string;
};

export type RecordingResult = {
  url: string;
  blob: Blob;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
};

export type DevicePermissions = {
  camera: "prompt" | "granted" | "denied" | "unsupported";
  microphone: "prompt" | "granted" | "denied" | "unsupported";
  screenSupported: boolean;
};

export type BrowserCapabilities = {
  isSecureContext: boolean;
  mediaDevicesSupported: boolean;
  getDisplayMediaSupported: boolean;
  getUserMediaSupported: boolean;
  mediaRecorderSupported: boolean;
  canvasCaptureSupported: boolean;
  blurSupported: boolean;
  isMobileDevice: boolean;
  isSafariBrowser: boolean;
  pauseSupported: boolean;
};

export type StartRecordingOptions = {
  mode: SourceMode;
  micEnabled: boolean;
  cameraEnabled?: boolean | undefined;
  cameraDeviceId?: string | undefined;
  facingMode?: CameraFacingMode | undefined;
  quality?: RecordingQuality | undefined;
};

export const DEFAULT_PIP_LAYOUT: PipLayout = {
  x: 0.03,
  y: 0.68,
  size: 0.22,
  shape: "circle",
};

export type UseRecorderOptions = {
  /** Keep the real camera background untouched (no virtual background replacement or cutout). */
  preserveOriginalBackground?: boolean;
  /** Lock recording & live camera preview to a fixed custom background image (e.g. "/RIT_background.png"). */
  fixedBackgroundImageUrl?: string;
};

const QUALITY_DIMENSIONS: Record<RecordingQuality, { width: number; height: number; fps: number }> =
  {
    "720p": { width: 1280, height: 720, fps: 30 },
    "1080p": { width: 1920, height: 1080, fps: 30 },
    "4K": { width: 3840, height: 2160, fps: 30 },
  };

/** Target encoding bitrates (4-8 Mbps for 1080p, 2.5-5 Mbps for 720p, ~128 Kbps audio). */
export function getTargetBitrates(height: number): {
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
} {
  return {
    videoBitsPerSecond: height >= 1000 ? 6_000_000 : 3_500_000,
    audioBitsPerSecond: 128_000,
  };
}

export function pickSupportedRecorderMimeType(isSafariBrowser: boolean): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  const supportedMimes = isSafariBrowser
    ? [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4;codecs=avc1,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ]
    : [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=h264,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4;codecs=avc1,mp4a.40.2",
        "video/mp4",
      ];
  return supportedMimes.find((m) => MediaRecorder.isTypeSupported(m)) || "";
}

export function fitAspectDimensions(
  srcW: number,
  srcH: number,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  if (srcW <= 0 || srcH <= 0) return { width: maxW, height: maxH };
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  // H.264/VP9 encoders expect even frame dimensions.
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(srcW * scale), height: even(srcH * scale) };
}

async function acquireCameraWithFallback(params: {
  deviceId?: string | undefined;
  facingMode: CameraFacingMode;
  dims: { width: number; height: number; fps: number };
  includeAudio: boolean;
}): Promise<MediaStream> {
  const audioConstraint: MediaTrackConstraints | boolean = params.includeAudio
    ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    : false;
  const tiers: Array<{ width: number; height: number; fps: number }> =
    params.dims.height > 720
      ? [params.dims, QUALITY_DIMENSIONS["720p"]]
      : [params.dims];

  let lastErr: unknown;
  for (const tier of tiers) {
    const video: MediaTrackConstraints = params.deviceId
      ? {
          deviceId: { exact: params.deviceId },
          width: { ideal: tier.width },
          height: { ideal: tier.height },
          frameRate: { ideal: tier.fps, max: 30 },
        }
      : {
          facingMode: { ideal: params.facingMode },
          width: { ideal: tier.width },
          height: { ideal: tier.height },
          frameRate: { ideal: tier.fps, max: 30 },
        };
    try {
      return await navigator.mediaDevices.getUserMedia({ video, audio: audioConstraint });
    } catch (err) {
      lastErr = err;
      const errName =
        err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
      if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
        throw err;
      }
    }
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      video: params.deviceId ? { deviceId: { exact: params.deviceId } } : { facingMode: { ideal: params.facingMode } },
      audio: false,
    });
  } catch (fallbackErr) {
    throw fallbackErr ?? lastErr;
  }
}

function hasDisplayMediaApi(): boolean {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return false;
  const md = navigator.mediaDevices as unknown as Record<string, unknown>;
  return typeof md["getDisplayMedia"] === "function";
}

function hasUserMediaApi(): boolean {
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return false;
  const md = navigator.mediaDevices as unknown as Record<string, unknown>;
  return typeof md["getUserMedia"] === "function";
}

function getCapabilities(): BrowserCapabilities {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      isSecureContext: true,
      mediaDevicesSupported: false,
      getDisplayMediaSupported: false,
      getUserMediaSupported: false,
      mediaRecorderSupported: false,
      canvasCaptureSupported: false,
      blurSupported: false,
      isMobileDevice: false,
      isSafariBrowser: false,
      pauseSupported: false,
    };
  }
  const ua = navigator.userAgent || "";
  const isMobileDevice = /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua);
  const isSafariBrowser = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox|FxiOS/i.test(ua);
  return {
    isSecureContext: window.isSecureContext,
    mediaDevicesSupported: !!navigator.mediaDevices,
    getDisplayMediaSupported: hasDisplayMediaApi(),
    getUserMediaSupported: hasUserMediaApi(),
    mediaRecorderSupported: typeof MediaRecorder !== "undefined",
    canvasCaptureSupported:
      typeof document !== "undefined" &&
      typeof HTMLCanvasElement !== "undefined" &&
      typeof HTMLCanvasElement.prototype.captureStream === "function",
    blurSupported: supportsCanvasFilterBlur(),
    isMobileDevice,
    isSafariBrowser,
    pauseSupported:
      typeof MediaRecorder !== "undefined" && typeof MediaRecorder.prototype.pause === "function",
  };
}

function formatMediaError(err: unknown, context: "screen" | "camera" | "mic" | "general"): string {
  if (err && typeof err === "object" && "name" in err) {
    const name = String((err as { name: unknown }).name);
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      if (context === "screen") {
        return "Screen capture permission was denied or cancelled. Allow screen sharing to record.";
      }
      if (context === "camera") {
        return "Camera permission was denied. Enable camera access in your browser site settings and retry.";
      }
      if (context === "mic") {
        return "Microphone permission was denied. Enable microphone access in your browser site settings.";
      }
      return "Media permission was denied by the browser.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      if (context === "camera") return "No camera was found on this device.";
      if (context === "mic") return "No microphone was found on this device.";
      return "The selected camera or microphone was not found.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "Camera or microphone is already in use by another application or browser tab.";
    }
    if (name === "OverconstrainedError") {
      return "Your camera does not support the selected quality. Choose a lower quality or another camera.";
    }
    if (name === "AbortError") {
      return "Recording was cancelled before it started.";
    }
  }
  return err instanceof Error ? err.message : "We could not access your camera or microphone.";
}

function clampPipLayout(layout: PipLayout): PipLayout {
  const size = Math.min(0.44, Math.max(0.12, layout.size));
  const boxHeightRatio = layout.shape === "circle" ? size * (16 / 9) : size;
  const maxX = Math.max(0.01, 1 - size - 0.01);
  const maxY = Math.max(0.01, 1 - boxHeightRatio - 0.01);
  return {
    x: Math.min(maxX, Math.max(0.01, layout.x)),
    y: Math.min(maxY, Math.max(0.01, layout.y)),
    size,
    shape: layout.shape,
  };
}

function resolveBackgroundImageUrl(bg: BackgroundSettings): string | null {
  if (bg.mode === "default") {
    if (bg.defaultMode === "custom" && bg.defaultCustomImageUrl) {
      return bg.defaultCustomImageUrl;
    }
    const preset =
      PRESET_BACKGROUNDS.find((p) => p.id === bg.defaultPresetId) ?? PRESET_BACKGROUNDS[0];
    return preset?.imageUrl ?? preset?.dataUrl ?? null;
  }
  if (bg.mode === "preset") {
    const preset = PRESET_BACKGROUNDS.find((p) => p.id === bg.presetId) ?? PRESET_BACKGROUNDS[0];
    return preset?.imageUrl ?? preset?.dataUrl ?? null;
  }
  if (bg.mode === "custom") {
    return bg.customImageUrl ?? null;
  }
  return null;
}

export function useRecorder(
  initialDisplayName: string = "Presenter",
  initialSubtitle: string = "",
  options: UseRecorderOptions = {},
) {
  const fixedBackgroundImageUrl = options.fixedBackgroundImageUrl?.trim() || undefined;
  const preserveOriginalBackground =
    !fixedBackgroundImageUrl && Boolean(options.preserveOriginalBackground);
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [deviceNotice, setDeviceNotice] = useState<string | null>(null);
  const [result, setResult] = useState<RecordingResult | null>(null);

  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [micEnabled, setMicEnabled] = useState(true);

  const [cameras, setCameras] = useState<MediaDeviceOption[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>("");
  const [facingMode, setFacingMode] = useState<CameraFacingMode>("user");
  const [pipLayout, setPipLayoutState] = useState<PipLayout>(DEFAULT_PIP_LAYOUT);

  // Background settings & segmentation engine state
  const [backgroundSettings, setBackgroundSettingsState] = useState<BackgroundSettings>(() => {
    const initial = createInitialBackgroundSettings();
    if (fixedBackgroundImageUrl) {
      return {
        ...initial,
        mode: "custom",
        customImageUrl: fixedBackgroundImageUrl,
        customImageName: "RIT Background",
        defaultMode: "custom",
        defaultCustomImageUrl: fixedBackgroundImageUrl,
        defaultCustomImageName: "RIT Background",
      };
    }
    return preserveOriginalBackground
      ? { ...initial, mode: "original", defaultMode: "original" }
      : initial;
  });
  const [segmentationStatus, setSegmentationStatus] = useState<SegmentationEngineStatus>("idle");

  // Presenter Name, Attire & Branding Overlay state
  const [nameOverlay, setNameOverlayState] = useState<NameOverlaySettings>({
    enabled: !preserveOriginalBackground && !fixedBackgroundImageUrl,
    name: initialDisplayName,
    subtitle: initialSubtitle,
    style: "glass-pill",
    position: "bottom-left",
    size: "md",
  });
  const [brandingOverlay, setBrandingOverlayState] = useState<BrandingOverlaySettings>(() =>
    createInitialBrandingSettings(),
  );
  const [attireSettings, setAttireSettings] = useState<AttireSettings>(() =>
    createInitialAttireSettings(),
  );

  const [capabilities] = useState<BrowserCapabilities>(() => getCapabilities());
  const [permissions, setPermissions] = useState<DevicePermissions>(() => ({
    camera: "prompt",
    microphone: "prompt",
    screenSupported: hasDisplayMediaApi(),
  }));

  const recorderRef = useRef<MediaRecorder | null>(null);
  const activeModeRef = useRef<SourceMode>("screen-camera");
  const statusRef = useRef<RecorderStatus>("idle");
  const chunksRef = useRef<Blob[]>([]);
  const activeStreamsRef = useRef<MediaStream[]>([]);
  const camPreviewStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const micGainNodeRef = useRef<GainNode | null>(null);
  const audioDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);

  const pipLayoutRef = useRef<PipLayout>(DEFAULT_PIP_LAYOUT);
  const cameraEnabledRef = useRef(true);
  const micEnabledRef = useRef(true);
  const backgroundSettingsRef = useRef<BackgroundSettings>(backgroundSettings);
  const nameOverlayRef = useRef<NameOverlaySettings>(nameOverlay);
  const brandingOverlayRef = useRef<BrandingOverlaySettings>(brandingOverlay);
  const brandingLogoImgRef = useRef<HTMLImageElement | null>(null);
  const resultUrlRef = useRef<string | null>(null);

  const segmenterRef = useRef<PersonSegmenter | null>(null);
  const bgImageCacheRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);

  // Preview canvases attached by Studio UI
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCamVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewLoopRef = useRef<number | null>(null);

  const timerIntervalRef = useRef<number | null>(null);
  const accumulatedMsRef = useRef(0);
  const segmentStartMsRef = useRef<number | null>(null);

  const animFrameRef = useRef<number | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerUrlRef = useRef<string | null>(null);
  const fallbackIntervalRef = useRef<number | null>(null);

  const hiddenElementsRef = useRef<{
    canvas?: HTMLCanvasElement | undefined;
    screenVideo?: HTMLVideoElement | undefined;
    camVideo?: HTMLVideoElement | undefined;
  }>({});

  const updateStatus = useCallback((next: RecorderStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const getLoadedBgImage = useCallback((bg: BackgroundSettings): HTMLImageElement | null => {
    const url = resolveBackgroundImageUrl(bg);
    if (!url) return null;
    if (bgImageCacheRef.current?.url === url) {
      return bgImageCacheRef.current.img;
    }
    if (typeof Image === "undefined") return null;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url;
    bgImageCacheRef.current = { url, img };
    return img;
  }, []);

  const ensureSegmenterForBg = useCallback(async (bg: BackgroundSettings) => {
    if (bg.mode === "original") return;
    if (!segmenterRef.current) {
      segmenterRef.current = new PersonSegmenter();
    }
    const st = segmenterRef.current.getStatus();
    if (st === "idle") {
      setSegmentationStatus("loading");
      const finalSt = await segmenterRef.current.ensureInitialized();
      setSegmentationStatus(finalSt);
    } else {
      setSegmentationStatus(st);
    }
  }, []);

  // Preload active background image & segmenter when needed
  useEffect(() => {
    backgroundSettingsRef.current = backgroundSettings;
    getLoadedBgImage(backgroundSettings);
    if (backgroundSettings.mode !== "original") {
      ensureSegmenterForBg(backgroundSettings);
    }
  }, [backgroundSettings, ensureSegmenterForBg, getLoadedBgImage]);

  const setBackgroundSettings = useCallback(
    (updater: BackgroundSettings | ((prev: BackgroundSettings) => BackgroundSettings)) => {
      setBackgroundSettingsState((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        backgroundSettingsRef.current = next;
        return next;
      });
    },
    [],
  );

  const saveAsDefaultBackground = useCallback(() => {
    setBackgroundSettingsState((prev) => {
      const effectiveMode: BackgroundMode = prev.mode === "default" ? prev.defaultMode : prev.mode;
      const next: BackgroundSettings = {
        ...prev,
        defaultMode: effectiveMode,
        defaultPresetId: effectiveMode === "preset" ? prev.presetId : prev.defaultPresetId,
        defaultCustomImageUrl:
          effectiveMode === "custom" ? prev.customImageUrl : prev.defaultCustomImageUrl,
        defaultCustomImageName:
          effectiveMode === "custom" ? prev.customImageName : prev.defaultCustomImageName,
      };
      backgroundSettingsRef.current = next;
      persistDefaultBackgroundSettings(next);
      return next;
    });
  }, []);

  const setNameOverlay = useCallback(
    (updater: NameOverlaySettings | ((prev: NameOverlaySettings) => NameOverlaySettings)) => {
      setNameOverlayState((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        nameOverlayRef.current = next;
        return next;
      });
    },
    [],
  );

  const setBrandingOverlay = useCallback(
    (
      updater:
        BrandingOverlaySettings | ((prev: BrandingOverlaySettings) => BrandingOverlaySettings),
    ) => {
      setBrandingOverlayState((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        brandingOverlayRef.current = next;
        if (next.logoImageUrl && typeof Image !== "undefined") {
          const img = new Image();
          img.src = next.logoImageUrl;
          brandingLogoImgRef.current = img;
        } else if (!next.logoImageUrl) {
          brandingLogoImgRef.current = null;
        }
        return next;
      });
    },
    [],
  );

  const setPipLayout = useCallback((updater: PipLayout | ((prev: PipLayout) => PipLayout)) => {
    setPipLayoutState((prev) => {
      const next = clampPipLayout(typeof updater === "function" ? updater(prev) : updater);
      pipLayoutRef.current = next;
      return next;
    });
  }, []);

  const clearTimer = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const syncElapsed = useCallback(() => {
    const runningMs =
      segmentStartMsRef.current !== null ? Date.now() - segmentStartMsRef.current : 0;
    const totalSec = Math.floor((accumulatedMsRef.current + runningMs) / 1000);
    setElapsed(totalSec);
    return totalSec;
  }, []);

  const startTimer = useCallback(() => {
    clearTimer();
    segmentStartMsRef.current = Date.now();
    timerIntervalRef.current = window.setInterval(() => {
      const elapsedSec = syncElapsed();
      const activeRecorder = recorderRef.current;
      if (elapsedSec >= 180 && activeRecorder && activeRecorder.state !== "inactive") {
        activeRecorder.stop();
        clearTimer();
      }
    }, 250);
  }, [clearTimer, syncElapsed]);

  const pauseTimer = useCallback(() => {
    if (segmentStartMsRef.current !== null) {
      accumulatedMsRef.current += Date.now() - segmentStartMsRef.current;
      segmentStartMsRef.current = null;
    }
    clearTimer();
    syncElapsed();
  }, [clearTimer, syncElapsed]);

  const refreshDevices = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = all
        .filter((d) => d.kind === "videoinput")
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }));
      setCameras(videoInputs);
      setSelectedCameraId((prev) => {
        if (prev && videoInputs.some((c) => c.deviceId === prev)) return prev;
        return videoInputs[0]?.deviceId ?? "";
      });
    } catch {
      // Ignore enumeration errors
    }
  }, []);

  const checkPermissions = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices) return;
    const screenSupported = hasDisplayMediaApi();
    const userMediaSupported = hasUserMediaApi();
    let cameraStatus: DevicePermissions["camera"] = userMediaSupported ? "prompt" : "unsupported";
    let micStatus: DevicePermissions["microphone"] = userMediaSupported ? "prompt" : "unsupported";

    try {
      if (navigator.permissions?.query) {
        try {
          const camPerm = await navigator.permissions.query({ name: "camera" as PermissionName });
          cameraStatus = camPerm.state;
          camPerm.onchange = () => {
            setPermissions((p) => ({ ...p, camera: camPerm.state }));
          };
        } catch {
          // Not supported in Firefox / Safari
        }

        try {
          const micPerm = await navigator.permissions.query({
            name: "microphone" as PermissionName,
          });
          micStatus = micPerm.state;
          micPerm.onchange = () => {
            setPermissions((p) => ({ ...p, microphone: micPerm.state }));
          };
        } catch {
          // Not supported in Firefox / Safari
        }
      }
    } catch {
      // Ignore query errors
    }

    setPermissions({
      camera: cameraStatus,
      microphone: micStatus,
      screenSupported,
    });
  }, []);

  useEffect(() => {
    checkPermissions();
    refreshDevices();

    if (typeof navigator !== "undefined" && navigator.mediaDevices?.addEventListener) {
      const handleDeviceChange = () => {
        refreshDevices();
      };
      navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange);
      return () => {
        navigator.mediaDevices.removeEventListener("devicechange", handleDeviceChange);
      };
    }
    return undefined;
  }, [checkPermissions, refreshDevices]);

  // Idle Preview Compositor Loop: renders live segmented camera + lower-third name overlay onto preview canvases
  useEffect(() => {
    if (status !== "idle" || !cameraStream || !cameraEnabled) {
      if (previewLoopRef.current !== null) {
        cancelAnimationFrame(previewLoopRef.current);
        previewLoopRef.current = null;
      }
      if (previewCamVideoRef.current) {
        previewCamVideoRef.current.srcObject = null;
      }
      return;
    }

    if (typeof document === "undefined") return;
    if (!previewCamVideoRef.current) {
      const v = document.createElement("video");
      v.autoplay = true;
      v.muted = true;
      v.playsInline = true;
      previewCamVideoRef.current = v;
    }

    const vid = previewCamVideoRef.current;
    vid.srcObject = cameraStream;
    vid.play().catch(() => {});

    let active = true;
    const renderPreview = () => {
      if (!active) return;
      const now = performance.now();
      const bg = backgroundSettingsRef.current;
      const bgImg = getLoadedBgImage(bg);
      const seg = segmenterRef.current;

      // Full-frame Camera Only preview canvas
      const mainCanvas = previewCanvasRef.current;
      if (mainCanvas && vid.readyState >= 2 && vid.videoWidth > 0) {
        const targetPreview = fitAspectDimensions(vid.videoWidth, vid.videoHeight, 1920, 1080);
        if (
          mainCanvas.width !== targetPreview.width ||
          mainCanvas.height !== targetPreview.height
        ) {
          mainCanvas.width = targetPreview.width;
          mainCanvas.height = targetPreview.height;
        }
        const ctx = mainCanvas.getContext("2d");
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          drawCameraWithEffects(
            ctx,
            vid,
            0,
            0,
            mainCanvas.width,
            mainCanvas.height,
            bg,
            bgImg,
            seg,
            now,
          );
          drawLowerThirdOverlay(ctx, mainCanvas.width, mainCanvas.height, nameOverlayRef.current);
          drawBrandingOverlay(
            ctx,
            mainCanvas.width,
            mainCanvas.height,
            brandingOverlayRef.current,
            brandingLogoImgRef.current,
          );
        }
      }

      // Presentation Mode PiP preview canvas
      const pipCanvas = pipPreviewCanvasRef.current;
      if (pipCanvas && vid.readyState >= 2 && vid.videoWidth > 0) {
        const pipShape = pipLayoutRef.current.shape;
        const targetW = 480;
        const targetH = pipShape === "circle" ? 480 : 270;
        if (pipCanvas.width !== targetW || pipCanvas.height !== targetH) {
          pipCanvas.width = targetW;
          pipCanvas.height = targetH;
        }
        const pCtx = pipCanvas.getContext("2d");
        if (pCtx) {
          pCtx.imageSmoothingEnabled = true;
          pCtx.imageSmoothingQuality = "high";
          drawCameraWithEffects(pCtx, vid, 0, 0, targetW, targetH, bg, bgImg, seg, now);
        }
      }

      previewLoopRef.current = requestAnimationFrame(renderPreview);
    };

    previewLoopRef.current = requestAnimationFrame(renderPreview);
    return () => {
      active = false;
      if (previewLoopRef.current !== null) {
        cancelAnimationFrame(previewLoopRef.current);
        previewLoopRef.current = null;
      }
    };
  }, [cameraEnabled, cameraStream, getLoadedBgImage, status]);

  const stopCompositorLoop = useCallback(() => {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (fallbackIntervalRef.current !== null) {
      window.clearInterval(fallbackIntervalRef.current);
      fallbackIntervalRef.current = null;
    }
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    if (workerUrlRef.current) {
      URL.revokeObjectURL(workerUrlRef.current);
      workerUrlRef.current = null;
    }
  }, []);

  const stopTracks = useCallback(() => {
    stopCompositorLoop();

    activeStreamsRef.current.forEach((s) => {
      s.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
    });
    activeStreamsRef.current = [];
    micStreamRef.current = null;
    setScreenStream(null);

    if (camPreviewStreamRef.current) {
      camPreviewStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      camPreviewStreamRef.current = null;
      setCameraStream(null);
    }

    if (hiddenElementsRef.current.screenVideo) {
      hiddenElementsRef.current.screenVideo.srcObject = null;
      hiddenElementsRef.current.screenVideo.remove();
      hiddenElementsRef.current.screenVideo = undefined;
    }
    if (hiddenElementsRef.current.camVideo) {
      hiddenElementsRef.current.camVideo.srcObject = null;
      hiddenElementsRef.current.camVideo.remove();
      hiddenElementsRef.current.camVideo = undefined;
    }

    micGainNodeRef.current = null;
    audioDestRef.current = null;
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
  }, [stopCompositorLoop]);

  const attachCameraDisconnectHandler = useCallback(
    (camTrack: MediaStreamTrack | undefined, duringRecording: boolean) => {
      if (!camTrack) return;
      camTrack.onended = () => {
        refreshDevices();
        if (!duringRecording) {
          camPreviewStreamRef.current = null;
          setCameraStream(null);
          setCameraEnabled(false);
          cameraEnabledRef.current = false;
          setDeviceNotice("Camera disconnected. Connect a webcam and re-enable preview.");
          return;
        }

        if (activeModeRef.current === "camera") {
          setDeviceNotice("Webcam was disconnected. Recording stopped and saved.");
          if (recorderRef.current && recorderRef.current.state !== "inactive") {
            recorderRef.current.stop();
          }
        } else if (activeModeRef.current === "screen-camera") {
          setDeviceNotice(
            "Webcam disconnected — continuing Presentation Mode with screen & audio.",
          );
          cameraEnabledRef.current = false;
          setCameraEnabled(false);
          setCameraStream(null);
          if (hiddenElementsRef.current.camVideo) {
            hiddenElementsRef.current.camVideo.srcObject = null;
          }
        }
      };
    },
    [refreshDevices],
  );

  /** Live webcam preview before recording */
  const enableCameraPreview = useCallback(
    async (deviceId?: string) => {
      if (!hasUserMediaApi()) {
        const msg =
          "This browser cannot use your camera. Please use an up-to-date version of Chrome, Edge, Firefox or Safari.";
        setPermissions((p) => ({ ...p, camera: "unsupported" }));
        setError(msg);
        return null;
      }

      try {
        const targetId = deviceId ?? selectedCameraId;
        const stream = await acquireCameraWithFallback({
          deviceId: targetId || undefined,
          facingMode,
          dims: QUALITY_DIMENSIONS["1080p"],
          includeAudio: false,
        });

        if (camPreviewStreamRef.current) {
          camPreviewStreamRef.current.getTracks().forEach((t) => {
            t.onended = null;
            t.stop();
          });
        }

        camPreviewStreamRef.current = stream;
        setCameraStream(stream);
        setCameraEnabled(true);
        cameraEnabledRef.current = true;
        setPermissions((p) => ({ ...p, camera: "granted" }));
        setError(null);

        const activeTrack = stream.getVideoTracks()[0];
        const actualId = activeTrack?.getSettings().deviceId;
        if (actualId) setSelectedCameraId(actualId);
        attachCameraDisconnectHandler(activeTrack, false);
        await refreshDevices();
        return stream;
      } catch (e) {
        const msg = formatMediaError(e, "camera");
        if (
          e &&
          typeof e === "object" &&
          "name" in e &&
          String((e as { name: unknown }).name) === "NotAllowedError"
        ) {
          setPermissions((p) => ({ ...p, camera: "denied" }));
        }
        setError(msg);
        return null;
      }
    },
    [attachCameraDisconnectHandler, facingMode, refreshDevices, selectedCameraId],
  );

  const disableCameraPreview = useCallback(() => {
    if (camPreviewStreamRef.current) {
      camPreviewStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      camPreviewStreamRef.current = null;
    }
    setCameraStream(null);
    setCameraEnabled(false);
    cameraEnabledRef.current = false;
  }, []);

  /** Toggle camera on/off during preview or live during recording */
  const toggleCamera = useCallback(async () => {
    const isBusy = statusRef.current === "recording" || statusRef.current === "paused";
    if (isBusy) {
      const next = !cameraEnabledRef.current;
      cameraEnabledRef.current = next;
      setCameraEnabled(next);
      camPreviewStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = next;
      });
      return;
    }

    if (cameraStream && cameraEnabledRef.current) {
      disableCameraPreview();
    } else {
      await enableCameraPreview();
    }
  }, [cameraStream, disableCameraPreview, enableCameraPreview]);

  /** Switch camera seamlessly in preview OR mid-recording (Canvas compositor swaps camVideo.srcObject!) */
  const switchCamera = useCallback(
    async (explicitDeviceId?: string) => {
      if (cameras.length === 0) return;
      const currentIdx = cameras.findIndex((c) => c.deviceId === selectedCameraId);
      const nextCam = explicitDeviceId
        ? cameras.find((c) => c.deviceId === explicitDeviceId)
        : cameras[(currentIdx + 1) % cameras.length];
      if (!nextCam) return;

      setSelectedCameraId(nextCam.deviceId);
      const isBusy = statusRef.current === "recording" || statusRef.current === "paused";

      if (!isBusy) {
        if (cameraStream || cameraEnabledRef.current) {
          await enableCameraPreview(nextCam.deviceId);
        }
        return;
      }

      if (
        (activeModeRef.current === "camera" || activeModeRef.current === "screen-camera") &&
        hasUserMediaApi()
      ) {
        try {
          const newCam = await acquireCameraWithFallback({
            deviceId: nextCam.deviceId,
            facingMode,
            dims: QUALITY_DIMENSIONS["1080p"],
            includeAudio: false,
          });
          if (camPreviewStreamRef.current) {
            camPreviewStreamRef.current.getVideoTracks().forEach((t) => {
              t.onended = null;
              t.stop();
            });
          }
          camPreviewStreamRef.current = newCam;
          activeStreamsRef.current.push(newCam);
          setCameraStream(newCam);
          setCameraEnabled(true);
          cameraEnabledRef.current = true;

          const activeTrack = newCam.getVideoTracks()[0];
          attachCameraDisconnectHandler(activeTrack, true);

          if (hiddenElementsRef.current.camVideo) {
            hiddenElementsRef.current.camVideo.srcObject = newCam;
            await hiddenElementsRef.current.camVideo.play().catch(() => {});
          }
        } catch (e) {
          setDeviceNotice(formatMediaError(e, "camera"));
        }
      }
    },
    [
      attachCameraDisconnectHandler,
      cameraStream,
      cameras,
      enableCameraPreview,
      facingMode,
      selectedCameraId,
    ],
  );

  /** Live microphone mute/unmute before and during recording */
  const setMicMuted = useCallback((nextEnabled: boolean) => {
    micEnabledRef.current = nextEnabled;
    setMicEnabled(nextEnabled);

    if (micGainNodeRef.current && audioContextRef.current) {
      micGainNodeRef.current.gain.setValueAtTime(
        nextEnabled ? 1 : 0,
        audioContextRef.current.currentTime,
      );
    }
    micStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = nextEnabled;
    });
  }, []);

  const toggleMic = useCallback(() => {
    setMicMuted(!micEnabledRef.current);
  }, [setMicMuted]);

  const start = useCallback(
    async (options: StartRecordingOptions) => {
      const {
        mode,
        micEnabled: startMic,
        cameraEnabled: startCam = true,
        cameraDeviceId,
        facingMode: requestedFacingMode,
        quality = "1080p",
      } = options;
      const activeFacingMode = requestedFacingMode ?? facingMode;

      setError(null);
      setDeviceNotice(null);
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
      setResult(null);

      try {
        if (!window.isSecureContext) {
          throw new Error("Recording only works on a secure (https) address.");
        }
        if (typeof MediaRecorder === "undefined") {
          throw new Error(
            "This browser cannot record video. Please use an up-to-date version of Chrome, Edge, Firefox or Safari.",
          );
        }
        if (!navigator.mediaDevices) {
          throw new Error(
            "This browser cannot record video. Please use an up-to-date version of Chrome, Edge, Firefox or Safari.",
          );
        }

        // Ensure configured background image & ML segmenter are ready before frame 1 records
        const activeBg = backgroundSettingsRef.current;
        const loadedBgImg = getLoadedBgImage(activeBg);
        if (loadedBgImg && (!loadedBgImg.complete || loadedBgImg.naturalWidth === 0)) {
          await new Promise<void>((resolve) => {
            const done = () => resolve();
            const timer = window.setTimeout(done, 2000);
            loadedBgImg.addEventListener(
              "load",
              () => {
                window.clearTimeout(timer);
                done();
              },
              { once: true },
            );
            loadedBgImg.addEventListener(
              "error",
              () => {
                window.clearTimeout(timer);
                done();
              },
              { once: true },
            );
          });
        }
        if (mode !== "screen" && mode !== "audio" && activeBg.mode !== "original") {
          await ensureSegmenterForBg(activeBg);
        }

        stopTracks();
        activeModeRef.current = mode;
        micEnabledRef.current = startMic;
        setMicEnabled(startMic);
        cameraEnabledRef.current = startCam;
        setCameraEnabled(startCam);

        const dims = QUALITY_DIMENSIONS[quality];
        const targetCamId = cameraDeviceId ?? selectedCameraId;
        let finalVideoTracks: MediaStreamTrack[] = [];
        let micStream: MediaStream | null = null;
        let screenAudioTracks: MediaStreamTrack[] = [];
        let targetBitrateHeight = dims.height;

        // Setup Web Audio mixer when multiple audio streams need synchronized mixing
        const needsAudioMixing = mode === "screen" || mode === "screen-camera";
        const AudioCtx =
          needsAudioMixing
            ? window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
            : undefined;
        const audioCtx = AudioCtx ? new AudioCtx() : null;
        if (audioCtx) {
          if (audioCtx.state === "suspended") {
            await audioCtx.resume().catch(() => {});
          }
          audioContextRef.current = audioCtx;
          audioDestRef.current = audioCtx.createMediaStreamDestination();
        }

        const acquireMic = async () => {
          if (!hasUserMediaApi()) return null;
          try {
            const ms = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
            });
            ms.getAudioTracks().forEach((t) => {
              t.enabled = micEnabledRef.current;
              t.onended = () => {
                setDeviceNotice("Microphone disconnected — continuing video recording.");
              };
            });
            activeStreamsRef.current.push(ms);
            micStreamRef.current = ms;
            setPermissions((p) => ({ ...p, microphone: "granted" }));
            return ms;
          } catch (micErr) {
            if (startMic) {
              setDeviceNotice(
                `${formatMediaError(micErr, "mic")} Continuing without microphone audio.`,
              );
              if (
                micErr &&
                typeof micErr === "object" &&
                "name" in micErr &&
                String((micErr as { name: unknown }).name) === "NotAllowedError"
              ) {
                setPermissions((p) => ({ ...p, microphone: "denied" }));
              }
            }
            return null;
          }
        };

        // Helper to start background-safe compositor loop and mirror to preview canvas
        const startCompositorTicker = (
          recCanvas: HTMLCanvasElement,
          renderFrame: (now: number) => void,
        ) => {
          const runTick = () => {
            const now = performance.now();
            renderFrame(now);

            // Mirror composited recording frame into visible live preview canvas
            const pCanvas = previewCanvasRef.current;
            if (pCanvas) {
              if (pCanvas.width !== recCanvas.width || pCanvas.height !== recCanvas.height) {
                pCanvas.width = recCanvas.width;
                pCanvas.height = recCanvas.height;
              }
              const pCtx = pCanvas.getContext("2d");
              if (pCtx) {
                pCtx.imageSmoothingEnabled = true;
                pCtx.imageSmoothingQuality = "high";
                pCtx.drawImage(recCanvas, 0, 0, pCanvas.width, pCanvas.height);
              }
            }
          };

          runTick();
          try {
            const code = `setInterval(() => postMessage(0), ${Math.round(1000 / dims.fps)});`;
            const blobUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
            workerUrlRef.current = blobUrl;
            const worker = new Worker(blobUrl);
            worker.onmessage = () => runTick();
            workerRef.current = worker;
          } catch {
            const tick = () => {
              runTick();
              animFrameRef.current = requestAnimationFrame(tick);
            };
            animFrameRef.current = requestAnimationFrame(tick);
            fallbackIntervalRef.current = window.setInterval(
              () => {
                if (document.hidden) runTick();
              },
              Math.round(1000 / dims.fps),
            );
          }
        };

        // 1. CAMERA ONLY MODE (Direct native capture when original background is preserved; compositor when effects/overlays enabled)
        if (mode === "camera") {
          if (!hasUserMediaApi()) {
            throw new Error(
              "This browser cannot use your camera. Please use an up-to-date version of Chrome, Edge, Firefox or Safari.",
            );
          }

          let camStream: MediaStream;
          try {
            camStream = await acquireCameraWithFallback({
              deviceId: targetCamId || undefined,
              facingMode: activeFacingMode,
              dims,
              includeAudio: true,
            });
            if (camStream.getAudioTracks().length === 0 && startMic) {
              const micOnly = await acquireMic();
              if (micOnly) {
                micOnly.getAudioTracks().forEach((t) => camStream.addTrack(t));
              } else {
                setDeviceNotice("Microphone unavailable; recording camera video only.");
              }
            }
          } catch (camErr) {
            throw new Error(formatMediaError(camErr, "camera"));
          }

          camStream.getVideoTracks().forEach((t) => {
            t.enabled = startCam;
          });
          camStream.getAudioTracks().forEach((t) => {
            t.enabled = startMic;
            t.onended = () => setDeviceNotice("Microphone disconnected.");
          });

          activeStreamsRef.current.push(camStream);
          camPreviewStreamRef.current = camStream;
          micStreamRef.current = camStream;
          setCameraStream(camStream);
          setPermissions((p) => ({
            ...p,
            camera: "granted",
            microphone: camStream.getAudioTracks().length > 0 ? "granted" : p.microphone,
          }));

          const camTrack = camStream.getVideoTracks()[0];
          const camSettings = camTrack?.getSettings();
          const actualId = camSettings?.deviceId;
          if (actualId) setSelectedCameraId(actualId);
          targetBitrateHeight = camSettings?.height || dims.height;
          attachCameraDisconnectHandler(camTrack, true);
          await refreshDevices();

          micStream = camStream;

          const needsCameraCanvasCompositing =
            !preserveOriginalBackground &&
            (activeBg.mode !== "original" ||
              nameOverlayRef.current.enabled ||
              brandingOverlayRef.current.logoEnabled ||
              Boolean(brandingOverlayRef.current.watermarkText.trim()));

          if (
            needsCameraCanvasCompositing &&
            capabilities.canvasCaptureSupported &&
            !(
              capabilities.isSafariBrowser &&
              capabilities.isMobileDevice &&
              activeBg.mode === "original"
            )
          ) {
            const camVid = document.createElement("video");
            camVid.autoplay = true;
            camVid.muted = true;
            camVid.playsInline = true;
            camVid.srcObject = camStream;
            await camVid.play();

            const canvasSize = fitAspectDimensions(
              camSettings?.width || camVid.videoWidth || dims.width,
              camSettings?.height || camVid.videoHeight || dims.height,
              dims.width,
              dims.height,
            );
            const canvas = document.createElement("canvas");
            canvas.width = canvasSize.width;
            canvas.height = canvasSize.height;
            targetBitrateHeight = canvas.height;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("The recording could not start. Please try again.");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";

            hiddenElementsRef.current = { canvas, camVideo: camVid };

            startCompositorTicker(canvas, (now) => {
              ctx.fillStyle = "#f8fafc";
              ctx.fillRect(0, 0, canvas.width, canvas.height);

              if (
                cameraEnabledRef.current &&
                camVid.readyState >= 2 &&
                camVid.videoWidth > 0 &&
                camVid.videoHeight > 0
              ) {
                const bg = backgroundSettingsRef.current;
                drawCameraWithEffects(
                  ctx,
                  camVid,
                  0,
                  0,
                  canvas.width,
                  canvas.height,
                  bg,
                  getLoadedBgImage(bg),
                  segmenterRef.current,
                  now,
                );
              } else {
                const bg = backgroundSettingsRef.current;
                const bgImg = getLoadedBgImage(bg);
                if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
                  drawImageCover(
                    ctx,
                    bgImg,
                    bgImg.naturalWidth,
                    bgImg.naturalHeight,
                    0,
                    0,
                    canvas.width,
                    canvas.height,
                  );
                } else {
                  ctx.fillStyle = "#f8fafc";
                  ctx.fillRect(0, 0, canvas.width, canvas.height);
                }
                ctx.fillStyle = "#334155";
                ctx.font = `700 ${Math.round(canvas.width * 0.025)}px "Plus Jakarta Sans", sans-serif`;
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText("Camera Paused / Off", canvas.width / 2, canvas.height / 2);
                ctx.textAlign = "start";
              }

              drawLowerThirdOverlay(ctx, canvas.width, canvas.height, nameOverlayRef.current);
              drawBrandingOverlay(
                ctx,
                canvas.width,
                canvas.height,
                brandingOverlayRef.current,
                brandingLogoImgRef.current,
              );
            });

            const canvasStream = canvas.captureStream(dims.fps);
            finalVideoTracks = [...canvasStream.getVideoTracks()];
          } else {
            // Direct track capture: preserves native resolution, aspect ratio, original background, and hardware A/V sync.
            finalVideoTracks = [...camStream.getVideoTracks()];
          }
        }
        // 1B. AUDIO-ONLY RECORDING MODE (Microphone stream + Studio Visualizer canvas track when supported)
        else if (mode === "audio") {
          if (!hasUserMediaApi()) {
            throw new Error(
              "This browser cannot use your microphone. Please use an up-to-date version of Chrome, Edge, Firefox or Safari.",
            );
          }
          micStream = await acquireMic();
          if (!micStream || micStream.getAudioTracks().length === 0) {
            throw new Error("Microphone access is required for Audio Recording mode.");
          }
          setCameraEnabled(false);
          cameraEnabledRef.current = false;

          if (capabilities.canvasCaptureSupported) {
            const canvas = document.createElement("canvas");
            canvas.width = 1280;
            canvas.height = 720;
            targetBitrateHeight = 720;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("The recording could not start. Please try again.");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            hiddenElementsRef.current = { canvas };

            startCompositorTicker(canvas, (now) => {
              const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
              grad.addColorStop(0, "#f8fafc");
              grad.addColorStop(1, "#eef2ff");
              ctx.fillStyle = grad;
              ctx.fillRect(0, 0, canvas.width, canvas.height);

              // Subtle animated voice bars
              const bars = 28;
              const barW = 14;
              const gap = 12;
              const startX = canvas.width / 2 - (bars * (barW + gap)) / 2;
              const t = now / 220;
              for (let i = 0; i < bars; i++) {
                const amp = micEnabledRef.current ? 22 + Math.abs(Math.sin(t + i * 0.45)) * 96 : 10;
                ctx.fillStyle = micEnabledRef.current
                  ? "rgba(79, 70, 229, 0.88)"
                  : "rgba(148, 163, 184, 0.45)";
                ctx.beginPath();
                if (ctx.roundRect) {
                  ctx.roundRect(
                    startX + i * (barW + gap),
                    canvas.height / 2 - amp / 2,
                    barW,
                    amp,
                    7,
                  );
                } else {
                  ctx.rect(startX + i * (barW + gap), canvas.height / 2 - amp / 2, barW, amp);
                }
                ctx.fill();
              }

              ctx.fillStyle = "#0f172a";
              ctx.font = '700 28px "Plus Jakarta Sans", sans-serif';
              ctx.textAlign = "center";
              ctx.fillText(
                micEnabledRef.current ? "Audio Recording Active" : "Microphone Muted",
                canvas.width / 2,
                canvas.height * 0.28,
              );
              ctx.textAlign = "start";

              drawLowerThirdOverlay(ctx, canvas.width, canvas.height, nameOverlayRef.current);
              drawBrandingOverlay(
                ctx,
                canvas.width,
                canvas.height,
                brandingOverlayRef.current,
                brandingLogoImgRef.current,
              );
            });

            const canvasStream = canvas.captureStream(30);
            finalVideoTracks = [...canvasStream.getVideoTracks()];
          }
        }
        // 2. FULL SCREEN VIDEO MODE (Direct crisp capture when no overlays; aspect-preserving canvas when overlays active)
        else if (mode === "screen") {
          if (!hasDisplayMediaApi()) {
            throw new Error(
              "This browser cannot record your screen. Please record with your camera instead.",
            );
          }

          let dispStream: MediaStream;
          try {
            dispStream = await navigator.mediaDevices.getDisplayMedia({
              video: {
                width: { ideal: dims.width },
                height: { ideal: dims.height },
                frameRate: { ideal: dims.fps },
              },
              audio: true,
            });
          } catch (screenErr) {
            throw new Error(formatMediaError(screenErr, "screen"));
          }

          activeStreamsRef.current.push(dispStream);
          setScreenStream(dispStream);
          const dispSettings = dispStream.getVideoTracks()[0]?.getSettings();
          targetBitrateHeight = dispSettings?.height || dims.height;

          dispStream.getVideoTracks()[0]?.addEventListener("ended", () => {
            setDeviceNotice("Screen sharing ended. Finalizing recording…");
            if (recorderRef.current && recorderRef.current.state !== "inactive") {
              if (recorderRef.current.state === "recording") {
                try {
                  recorderRef.current.requestData();
                } catch {
                  // Ignore browsers without mid-stop requestData
                }
              }
              recorderRef.current.stop();
            }
          });

          screenAudioTracks = dispStream.getAudioTracks();
          micStream = await acquireMic();

          const needsScreenCanvas =
            !preserveOriginalBackground &&
            capabilities.canvasCaptureSupported &&
            (nameOverlayRef.current.enabled ||
              brandingOverlayRef.current.logoEnabled ||
              Boolean(brandingOverlayRef.current.watermarkText.trim()));

          if (
            needsScreenCanvas &&
            !(
              capabilities.isSafariBrowser &&
              capabilities.isMobileDevice &&
              activeBg.mode === "original"
            )
          ) {
            const screenVid = document.createElement("video");
            screenVid.autoplay = true;
            screenVid.muted = true;
            screenVid.playsInline = true;
            screenVid.srcObject = dispStream;
            await screenVid.play();

            const canvasSize = fitAspectDimensions(
              dispSettings?.width || screenVid.videoWidth || dims.width,
              dispSettings?.height || screenVid.videoHeight || dims.height,
              dims.width,
              dims.height,
            );
            const canvas = document.createElement("canvas");
            canvas.width = canvasSize.width;
            canvas.height = canvasSize.height;
            targetBitrateHeight = canvas.height;
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("The recording could not start. Please try again.");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";

            hiddenElementsRef.current = { canvas, screenVideo: screenVid };

            startCompositorTicker(canvas, () => {
              ctx.fillStyle = "#f8fafc";
              ctx.fillRect(0, 0, canvas.width, canvas.height);

              if (
                screenVid.readyState >= 2 &&
                screenVid.videoWidth > 0 &&
                screenVid.videoHeight > 0
              ) {
                const sw = screenVid.videoWidth;
                const sh = screenVid.videoHeight;
                const scale = Math.min(canvas.width / sw, canvas.height / sh);
                const dw = sw * scale;
                const dh = sh * scale;
                const dx = (canvas.width - dw) / 2;
                const dy = (canvas.height - dh) / 2;
                ctx.drawImage(screenVid, dx, dy, dw, dh);
              }

              drawLowerThirdOverlay(ctx, canvas.width, canvas.height, nameOverlayRef.current);
              drawBrandingOverlay(
                ctx,
                canvas.width,
                canvas.height,
                brandingOverlayRef.current,
                brandingLogoImgRef.current,
              );
            });

            const canvasStream = canvas.captureStream(dims.fps);
            finalVideoTracks = [...canvasStream.getVideoTracks()];
          } else {
            finalVideoTracks = [...dispStream.getVideoTracks()];
          }
        }
        // 3. PRESENTATION MODE (Screen + Camera PiP, aspect-preserving & lossless smoothing)
        else {
          if (!hasDisplayMediaApi()) {
            throw new Error(
              "This browser cannot record your screen. Please record with your camera instead.",
            );
          }
          if (!capabilities.canvasCaptureSupported) {
            throw new Error(
              "This browser cannot record your screen and camera together. Please record with your camera instead.",
            );
          }

          let dispStream: MediaStream;
          try {
            dispStream = await navigator.mediaDevices.getDisplayMedia({
              video: {
                width: { ideal: dims.width },
                height: { ideal: dims.height },
                frameRate: { ideal: dims.fps },
              },
              audio: true,
            });
          } catch (screenErr) {
            throw new Error(formatMediaError(screenErr, "screen"));
          }

          activeStreamsRef.current.push(dispStream);
          setScreenStream(dispStream);
          const dispSettings = dispStream.getVideoTracks()[0]?.getSettings();

          dispStream.getVideoTracks()[0]?.addEventListener("ended", () => {
            setDeviceNotice("Presentation screen sharing stopped. Finalizing recording…");
            if (recorderRef.current && recorderRef.current.state !== "inactive") {
              if (recorderRef.current.state === "recording") {
                try {
                  recorderRef.current.requestData();
                } catch {
                  // Ignore browsers without mid-stop requestData
                }
              }
              recorderRef.current.stop();
            }
          });

          screenAudioTracks = dispStream.getAudioTracks();

          let camStream: MediaStream | null = null;
          if (hasUserMediaApi()) {
            try {
              camStream = await acquireCameraWithFallback({
                deviceId: targetCamId || undefined,
                facingMode: activeFacingMode,
                dims: QUALITY_DIMENSIONS["720p"],
                includeAudio: false,
              });
              camStream.getVideoTracks().forEach((t) => {
                t.enabled = startCam;
              });
              activeStreamsRef.current.push(camStream);
              camPreviewStreamRef.current = camStream;
              setCameraStream(camStream);
              setPermissions((p) => ({ ...p, camera: "granted" }));
              const camTrack = camStream.getVideoTracks()[0];
              const actualId = camTrack?.getSettings().deviceId;
              if (actualId) setSelectedCameraId(actualId);
              attachCameraDisconnectHandler(camTrack, true);
              await refreshDevices();
            } catch (camErr) {
              setCameraEnabled(false);
              cameraEnabledRef.current = false;
              setDeviceNotice(
                `${formatMediaError(camErr, "camera")} Recording presentation screen & audio only.`,
              );
            }
          }

          micStream = await acquireMic();

          const screenVid = document.createElement("video");
          screenVid.autoplay = true;
          screenVid.muted = true;
          screenVid.playsInline = true;
          screenVid.srcObject = dispStream;
          await screenVid.play();

          const camVid = document.createElement("video");
          camVid.autoplay = true;
          camVid.muted = true;
          camVid.playsInline = true;
          if (camStream) {
            camVid.srcObject = camStream;
            await camVid.play().catch(() => {});
          }

          const canvasSize = fitAspectDimensions(
            dispSettings?.width || screenVid.videoWidth || dims.width,
            dispSettings?.height || screenVid.videoHeight || dims.height,
            dims.width,
            dims.height,
          );
          const canvas = document.createElement("canvas");
          canvas.width = canvasSize.width;
          canvas.height = canvasSize.height;
          targetBitrateHeight = canvas.height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("Screen and camera recording could not start. Please try again.");
          }
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";

          hiddenElementsRef.current = { canvas, screenVideo: screenVid, camVideo: camVid };

          startCompositorTicker(canvas, (now) => {
            ctx.fillStyle = "#f8fafc";
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            // 1. Screen feed aspect-preserved
            if (
              screenVid.readyState >= 2 &&
              screenVid.videoWidth > 0 &&
              screenVid.videoHeight > 0
            ) {
              const sw = screenVid.videoWidth;
              const sh = screenVid.videoHeight;
              const scale = Math.min(canvas.width / sw, canvas.height / sh);
              const dw = sw * scale;
              const dh = sh * scale;
              const dx = (canvas.width - dw) / 2;
              const dy = (canvas.height - dh) / 2;
              ctx.drawImage(screenVid, dx, dy, dw, dh);
            }

            // 2. Movable & resizable PiP camera (real camera background preserved when requested)
            const pip = pipLayoutRef.current;
            const hasLiveCam =
              cameraEnabledRef.current &&
              camVid.srcObject !== null &&
              camVid.readyState >= 2 &&
              camVid.videoWidth > 0 &&
              camVid.videoHeight > 0;

            if (hasLiveCam) {
              const boxW = Math.round(canvas.width * pip.size);
              const boxH = pip.shape === "circle" ? boxW : Math.round(boxW * (9 / 16));
              const rawX = Math.round(pip.x * canvas.width);
              const rawY = Math.round(pip.y * canvas.height);
              const drawX = Math.max(8, Math.min(canvas.width - boxW - 8, rawX));
              const drawY = Math.max(8, Math.min(canvas.height - boxH - 8, rawY));
              const strokeW = Math.max(4, Math.round(canvas.width * 0.003));

              ctx.save();
              ctx.beginPath();
              if (pip.shape === "circle") {
                const r = boxW / 2;
                ctx.arc(drawX + r, drawY + r, r, 0, Math.PI * 2);
              } else {
                const rad = Math.round(boxW * 0.08);
                ctx.roundRect(drawX, drawY, boxW, boxH, rad);
              }
              ctx.closePath();
              ctx.clip();

              const bg = preserveOriginalBackground
                ? { ...backgroundSettingsRef.current, mode: "original" as const }
                : backgroundSettingsRef.current;
              drawCameraWithEffects(
                ctx,
                camVid,
                drawX,
                drawY,
                boxW,
                boxH,
                bg,
                getLoadedBgImage(bg),
                preserveOriginalBackground ? null : segmenterRef.current,
                now,
              );
              ctx.restore();

              ctx.save();
              ctx.beginPath();
              if (pip.shape === "circle") {
                const r = boxW / 2;
                ctx.arc(drawX + r, drawY + r, r, 0, Math.PI * 2);
              } else {
                const rad = Math.round(boxW * 0.08);
                ctx.roundRect(drawX, drawY, boxW, boxH, rad);
              }
              ctx.lineWidth = strokeW;
              ctx.strokeStyle = "#4f46e5";
              ctx.stroke();
              ctx.restore();
            }

            if (!preserveOriginalBackground) {
              drawLowerThirdOverlay(ctx, canvas.width, canvas.height, nameOverlayRef.current);
            }
          });

          const canvasStream = canvas.captureStream(dims.fps);
          finalVideoTracks = [...canvasStream.getVideoTracks()];
        }

        // Mix audio tracks into a single synchronized audio track when needed
        const finalAudioTracks: MediaStreamTrack[] = [];
        const hasMicAudio = micStream && micStream.getAudioTracks().length > 0;
        const hasScreenAudio = screenAudioTracks.length > 0;

        if (audioCtx && audioDestRef.current && (hasMicAudio || hasScreenAudio)) {
          if (hasMicAudio && micStream) {
            const micOnlyStream = new MediaStream(micStream.getAudioTracks());
            const micSrc = audioCtx.createMediaStreamSource(micOnlyStream);
            const gain = audioCtx.createGain();
            gain.gain.value = micEnabledRef.current ? 1 : 0;
            micSrc.connect(gain);
            gain.connect(audioDestRef.current);
            micGainNodeRef.current = gain;
          }
          if (hasScreenAudio) {
            const sysOnlyStream = new MediaStream(screenAudioTracks);
            const sysSrc = audioCtx.createMediaStreamSource(sysOnlyStream);
            sysSrc.connect(audioDestRef.current);
          }
          finalAudioTracks.push(...audioDestRef.current.stream.getAudioTracks());
        } else {
          if (hasMicAudio && micStream) {
            finalAudioTracks.push(...micStream.getAudioTracks());
          } else if (hasScreenAudio) {
            finalAudioTracks.push(...screenAudioTracks);
          }
        }

        const recordStream = new MediaStream([...finalVideoTracks, ...finalAudioTracks]);
        const selectedMime = pickSupportedRecorderMimeType(capabilities.isSafariBrowser);
        const bitrates = getTargetBitrates(targetBitrateHeight);

        let rec: MediaRecorder;
        try {
          rec = new MediaRecorder(recordStream, {
            ...(selectedMime ? { mimeType: selectedMime } : {}),
            videoBitsPerSecond: bitrates.videoBitsPerSecond,
            audioBitsPerSecond: bitrates.audioBitsPerSecond,
          });
        } catch {
          rec = selectedMime
            ? new MediaRecorder(recordStream, { mimeType: selectedMime })
            : new MediaRecorder(recordStream);
        }

        chunksRef.current = [];
        rec.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            chunksRef.current.push(e.data);
          }
        };

        rec.onerror = () => {
          setError("Something went wrong while recording. Please record your video again.");
        };

        rec.onstop = () => {
          pauseTimer();
          const finalDuration = syncElapsed();
          stopTracks();

          const finalMime = rec.mimeType || selectedMime || "video/webm";
          const recorded = new Blob(chunksRef.current, { type: finalMime });
          void (async () => {
            // The clock keeps running when the browser stops sending frames (for example in a
            // background tab), so report what was actually saved.
            const savedDuration =
              (await readContainerDuration(blobSource(recorded))) ?? Math.max(1, finalDuration);
            const blob = await withWebmDuration(recorded, savedDuration);
            const url = URL.createObjectURL(blob);
            resultUrlRef.current = url;
            if (finalDuration - savedDuration > 5) {
              setDeviceNotice(
                "Part of this recording was not captured, usually because this tab was in the background. Check the preview before you submit.",
              );
            }
            setResult({
              url,
              blob,
              mimeType: finalMime,
              durationSec: savedDuration,
              sizeBytes: blob.size,
            });
            updateStatus("stopped");
          })();
        };

        recorderRef.current = rec;
        accumulatedMsRef.current = 0;
        segmentStartMsRef.current = null;
        setElapsed(0);
        rec.start(1000);
        startTimer();
        updateStatus("recording");
      } catch (e) {
        stopTracks();
        clearTimer();
        updateStatus("idle");
        setError(formatMediaError(e, "general"));
      }
    },
    [
      attachCameraDisconnectHandler,
      capabilities.canvasCaptureSupported,
      capabilities.isMobileDevice,
      capabilities.isSafariBrowser,
      clearTimer,
      ensureSegmenterForBg,
      facingMode,
      getLoadedBgImage,
      pauseTimer,
      preserveOriginalBackground,
      refreshDevices,
      selectedCameraId,
      startTimer,
      stopTracks,
      syncElapsed,
      updateStatus,
    ],
  );

  const pause = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      if (typeof recorderRef.current.pause === "function") {
        try {
          recorderRef.current.pause();
          pauseTimer();
          updateStatus("paused");
        } catch {
          setDeviceNotice("This browser cannot pause a recording.");
        }
      } else {
        setDeviceNotice("This browser cannot pause a recording.");
      }
    }
  }, [pauseTimer, updateStatus]);

  const resume = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state === "paused") {
      if (typeof recorderRef.current.resume === "function") {
        try {
          recorderRef.current.resume();
          startTimer();
          updateStatus("recording");
        } catch {
          setDeviceNotice("This browser could not resume the recording.");
        }
      }
    }
  }, [startTimer, updateStatus]);

  const toggleFacingMode = useCallback(() => {
    setFacingMode((prev) => (prev === "user" ? "environment" : "user"));
    setSelectedCameraId("");
  }, []);

  useEffect(() => {
    const warnWhenHidden = () => {
      if (document.hidden && statusRef.current === "recording") {
        setDeviceNotice(
          "Keep this tab visible while you record. The browser stops capturing video when it is hidden.",
        );
      }
    };
    document.addEventListener("visibilitychange", warnWhenHidden);
    return () => document.removeEventListener("visibilitychange", warnWhenHidden);
  }, []);

  const stop = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      if (recorderRef.current.state === "recording") {
        try {
          recorderRef.current.requestData();
        } catch {
          // Ignore browsers that throw on manual requestData before stop
        }
      }
      recorderRef.current.stop();
    }
  }, []);

  const reset = useCallback(() => {
    clearTimer();
    stopTracks();
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    setResult(null);
    accumulatedMsRef.current = 0;
    segmentStartMsRef.current = null;
    setElapsed(0);
    updateStatus("idle");
    setError(null);
    setDeviceNotice(null);
  }, [clearTimer, stopTracks, updateStatus]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore stop errors on unmount
        }
      }
      clearTimer();
      stopTracks();
      segmenterRef.current?.dispose();
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
    };
  }, [clearTimer, stopTracks]);

  return {
    status,
    elapsed,
    error,
    deviceNotice,
    setDeviceNotice,
    result,
    cameraStream,
    screenStream,
    cameraEnabled,
    micEnabled,
    cameras,
    selectedCameraId,
    facingMode,
    toggleFacingMode,
    pipLayout,
    setPipLayout,
    backgroundSettings,
    setBackgroundSettings,
    saveAsDefaultBackground,
    segmentationStatus,
    nameOverlay,
    setNameOverlay,
    brandingOverlay,
    setBrandingOverlay,
    attireSettings,
    setAttireSettings,
    previewCanvasRef,
    pipPreviewCanvasRef,
    permissions,
    capabilities,
    start,
    pause,
    resume,
    stop,
    reset,
    enableCameraPreview,
    disableCameraPreview,
    toggleCamera,
    switchCamera,
    toggleMic,
    setMicMuted,
  };
}
