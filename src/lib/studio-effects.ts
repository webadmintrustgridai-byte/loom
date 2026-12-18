export type BackgroundMode = "original" | "default" | "preset" | "custom" | "blur";

export type NameOverlayStyle = "glass-pill" | "accent-bar" | "minimal" | "gradient";

export type SegmentationEngineStatus = "idle" | "loading" | "ml-ready" | "fallback" | "unsupported";

export type PresetBackground = {
  id: string;
  label: string;
  dataUrl: string;
  imageUrl?: string | undefined;
  accentColor: string;
};

export type BackgroundSettings = {
  mode: BackgroundMode;
  presetId: string;
  customImageUrl?: string | undefined;
  customImageName?: string | undefined;
  blurPx: number;
  defaultMode: BackgroundMode;
  defaultPresetId: string;
  defaultCustomImageUrl?: string | undefined;
  defaultCustomImageName?: string | undefined;
};

export type OverlayPosition = "bottom-left" | "bottom-right" | "top-left" | "top-right";
export type OverlaySize = "sm" | "md" | "lg";

export type NameOverlaySettings = {
  enabled: boolean;
  name: string;
  subtitle: string;
  style: NameOverlayStyle;
  position?: OverlayPosition | undefined;
  size?: OverlaySize | undefined;
};

export type AttirePreset = "none" | "formal" | "corporate" | "casual" | "traditional" | "custom";

export type AttireSettings = {
  preset: AttirePreset;
  consentVerified: boolean;
  customLabel: string;
};

export const ATTIRE_PRESETS: Array<{ id: AttirePreset; label: string; description: string }> = [
  { id: "none", label: "Original Attire", description: "Use real camera clothing as-is" },
  { id: "formal", label: "Formal", description: "Executive blazer & crisp collar framing" },
  { id: "corporate", label: "Corporate", description: "Smart business studio styling" },
  { id: "casual", label: "Casual", description: "Relaxed creator crewneck look" },
  { id: "traditional", label: "Traditional", description: "Cultural & ceremonial studio attire" },
  { id: "custom", label: "Custom Approved", description: "Organization-approved custom attire" },
];

export type BrandingOverlaySettings = {
  logoEnabled: boolean;
  logoText: string;
  logoImageUrl?: string | undefined;
  watermarkText: string;
  watermarkOpacity: number;
  position: OverlayPosition;
  size: OverlaySize;
};

export function createInitialAttireSettings(): AttireSettings {
  return { preset: "none", consentVerified: false, customLabel: "" };
}

export function createInitialBrandingSettings(): BrandingOverlaySettings {
  return {
    logoEnabled: false,
    logoText: "TRUSTGRID",
    watermarkText: "",
    watermarkOpacity: 0.35,
    position: "top-right",
    size: "md",
  };
}

function makeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

export const PRESET_BACKGROUNDS: PresetBackground[] = [
  {
    id: "glacier-studio",
    label: "Modern Studio",
    imageUrl: "/backgrounds/professional-studio.jpg",
    accentColor: "#10b981",
    dataUrl: makeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
        <defs>
          <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#071e1c"/>
            <stop offset="50%" stop-color="#0d3b36"/>
            <stop offset="100%" stop-color="#134e4a"/>
          </linearGradient>
          <radialGradient id="glow1" cx="20%" cy="25%" r="55%">
            <stop offset="0%" stop-color="#34d399" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#34d399" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="glow2" cx="85%" cy="80%" r="50%">
            <stop offset="0%" stop-color="#2dd4bf" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#2dd4bf" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1920" height="1080" fill="url(#bg)"/>
        <rect width="1920" height="1080" fill="url(#glow1)"/>
        <rect width="1920" height="1080" fill="url(#glow2)"/>
        <g stroke="#5eead4" stroke-opacity="0.08" stroke-width="1.5" fill="none">
          <circle cx="1520" cy="240" r="240"/>
          <circle cx="1520" cy="240" r="360"/>
          <path d="M0 860 Q 480 760 960 850 T 1920 820"/>
          <path d="M0 920 Q 480 820 960 910 T 1920 880"/>
        </g>
      </svg>
    `),
  },
  {
    id: "modern-office",
    label: "Professional Office",
    imageUrl: "/backgrounds/corporate-office.jpg",
    accentColor: "#38bdf8",
    dataUrl: makeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
        <defs>
          <linearGradient id="wall" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#e2e8f0"/>
            <stop offset="60%" stop-color="#cbd5e1"/>
            <stop offset="100%" stop-color="#94a3b8"/>
          </linearGradient>
          <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#bae6fd" stop-opacity="0.65"/>
            <stop offset="100%" stop-color="#e0f2fe" stop-opacity="0.25"/>
          </linearGradient>
        </defs>
        <rect width="1920" height="1080" fill="url(#wall)"/>
        <rect x="90" y="70" width="520" height="760" rx="18" fill="url(#glass)" stroke="#ffffff" stroke-opacity="0.7" stroke-width="4"/>
        <rect x="1310" y="70" width="520" height="760" rx="18" fill="url(#glass)" stroke="#ffffff" stroke-opacity="0.7" stroke-width="4"/>
        <rect x="0" y="840" width="1920" height="240" fill="#475569" fill-opacity="0.22"/>
        <rect x="160" y="180" width="220" height="12" rx="6" fill="#ffffff" fill-opacity="0.4"/>
        <rect x="1420" y="210" width="260" height="12" rx="6" fill="#ffffff" fill-opacity="0.4"/>
        <circle cx="310" cy="680" r="85" fill="#10b981" fill-opacity="0.25"/>
        <circle cx="1580" cy="700" r="95" fill="#0ea5e9" fill-opacity="0.2"/>
      </svg>
    `),
  },
  {
    id: "corporate-trustgrid",
    label: "Neutral Background",
    imageUrl: "/backgrounds/neutral-background.jpg",
    accentColor: "#64748b",
    dataUrl: makeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
        <defs>
          <linearGradient id="corpBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0f172a"/>
            <stop offset="55%" stop-color="#1e293b"/>
            <stop offset="100%" stop-color="#1e3a5f"/>
          </linearGradient>
          <radialGradient id="corpGlow" cx="78%" cy="22%" r="55%">
            <stop offset="0%" stop-color="#d9a74a" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#d9a74a" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1920" height="1080" fill="url(#corpBg)"/>
        <rect width="1920" height="1080" fill="url(#corpGlow)"/>
        <rect x="0" y="0" width="1920" height="12" fill="#d9a74a" fill-opacity="0.7"/>
        <g stroke="#94a3b8" stroke-opacity="0.1" stroke-width="1.5" fill="none">
          <line x1="120" y1="0" x2="120" y2="1080"/>
          <line x1="1800" y1="0" x2="1800" y2="1080"/>
          <rect x="1340" y="130" width="420" height="240" rx="18"/>
        </g>
      </svg>
    `),
  },
  {
    id: "minimal-desk",
    label: "Home Office",
    imageUrl: "/backgrounds/home-office.jpg",
    accentColor: "#f59e0b",
    dataUrl: makeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
        <defs>
          <linearGradient id="warm" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#f5f0e8"/>
            <stop offset="55%" stop-color="#e7dfd3"/>
            <stop offset="100%" stop-color="#d6cbbd"/>
          </linearGradient>
          <radialGradient id="sun" cx="75%" cy="20%" r="55%">
            <stop offset="0%" stop-color="#fef3c7" stop-opacity="0.8"/>
            <stop offset="100%" stop-color="#fef3c7" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1920" height="1080" fill="url(#warm)"/>
        <rect width="1920" height="1080" fill="url(#sun)"/>
        <rect x="120" y="130" width="380" height="480" rx="16" fill="#faf7f2" stroke="#d6cbbd" stroke-width="8"/>
        <circle cx="310" cy="370" r="105" fill="#10b981" fill-opacity="0.22"/>
        <rect x="1400" y="160" width="360" height="440" rx="16" fill="#faf7f2" stroke="#d6cbbd" stroke-width="8"/>
        <path d="M1480 480 L1580 310 L1690 480 Z" fill="#0f766e" fill-opacity="0.22"/>
        <rect x="0" y="870" width="1920" height="210" fill="#a89984" fill-opacity="0.28"/>
      </svg>
    `),
  },
  {
    id: "midnight-grid",
    label: "Dark Tech Studio",
    accentColor: "#8b5cf6",
    dataUrl: makeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
        <defs>
          <linearGradient id="dark" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#09090b"/>
            <stop offset="50%" stop-color="#18181b"/>
            <stop offset="100%" stop-color="#0f172a"/>
          </linearGradient>
          <radialGradient id="accent" cx="50%" cy="35%" r="60%">
            <stop offset="0%" stop-color="#6366f1" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="#6366f1" stop-opacity="0"/>
          </radialGradient>
          <pattern id="grid" width="80" height="80" patternUnits="userSpaceOnUse">
            <path d="M 80 0 L 0 0 0 80" fill="none" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1"/>
          </pattern>
        </defs>
        <rect width="1920" height="1080" fill="url(#dark)"/>
        <rect width="1920" height="1080" fill="url(#grid)"/>
        <rect width="1920" height="1080" fill="url(#accent)"/>
      </svg>
    `),
  },
  {
    id: "aurora-calm",
    label: "Corporate Office",
    imageUrl: "/backgrounds/corporate-office.jpg",
    accentColor: "#2dd4bf",
    dataUrl: makeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#042f2e"/>
            <stop offset="50%" stop-color="#1e1b4b"/>
            <stop offset="100%" stop-color="#0f172a"/>
          </linearGradient>
          <radialGradient id="a1" cx="25%" cy="25%" r="50%">
            <stop offset="0%" stop-color="#10b981" stop-opacity="0.45"/>
            <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="a2" cx="80%" cy="65%" r="55%">
            <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.38"/>
            <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1920" height="1080" fill="url(#sky)"/>
        <rect width="1920" height="1080" fill="url(#a1)"/>
        <rect width="1920" height="1080" fill="url(#a2)"/>
      </svg>
    `),
  },
];

const DEFAULT_BG_STORAGE_KEY = "loom_studio_default_bg_v1";

type PersistedDefaultBg = {
  defaultMode: BackgroundMode;
  defaultPresetId: string;
  defaultCustomImageUrl?: string | undefined;
  defaultCustomImageName?: string | undefined;
};

export function createInitialBackgroundSettings(): BackgroundSettings {
  const base: BackgroundSettings = {
    mode: "default",
    presetId: "glacier-studio",
    blurPx: 14,
    defaultMode: "default",
    defaultPresetId: "glacier-studio",
  };

  if (typeof window === "undefined" || !window.localStorage) return base;
  try {
    const raw = window.localStorage.getItem(DEFAULT_BG_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<PersistedDefaultBg>;
    const defaultMode = parsed.defaultMode ?? "default";
    const defaultPresetId = parsed.defaultPresetId ?? "glacier-studio";
    return {
      ...base,
      mode: defaultMode,
      presetId: defaultPresetId,
      customImageUrl: parsed.defaultCustomImageUrl,
      customImageName: parsed.defaultCustomImageName,
      defaultMode,
      defaultPresetId,
      defaultCustomImageUrl: parsed.defaultCustomImageUrl,
      defaultCustomImageName: parsed.defaultCustomImageName,
    };
  } catch {
    return base;
  }
}

export function persistDefaultBackgroundSettings(settings: BackgroundSettings): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const payload: PersistedDefaultBg = {
      defaultMode: settings.defaultMode,
      defaultPresetId: settings.defaultPresetId,
      ...(settings.defaultCustomImageUrl
        ? { defaultCustomImageUrl: settings.defaultCustomImageUrl }
        : {}),
      ...(settings.defaultCustomImageName
        ? { defaultCustomImageName: settings.defaultCustomImageName }
        : {}),
    };
    window.localStorage.setItem(DEFAULT_BG_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors (e.g., very large custom image)
  }
}

export function supportsCanvasFilterBlur(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    return !!ctx && "filter" in ctx;
  } catch {
    return false;
  }
}

/**
 * Lightweight browser-only person segmentation wrapper.
 * Loads MediaPipe ImageSegmenter lazily when available and falls back cleanly
 * to a studio portrait mask if WebGL/WASM or CDN is unavailable.
 */
export class PersonSegmenter {
  private status: SegmentationEngineStatus = "idle";
  private segmenter: {
    segmentForVideo: (
      video: HTMLVideoElement,
      timestampMs: number,
    ) => {
      confidenceMasks?: { getAsFloat32Array: () => Float32Array; width: number; height: number }[];
    } | null;
    close?: () => void;
  } | null = null;
  private initPromise: Promise<void> | null = null;
  private maskCanvas: HTMLCanvasElement | null = null;
  private maskCtx: CanvasRenderingContext2D | null = null;
  private maskImageData: ImageData | null = null;
  private personCanvas: HTMLCanvasElement | null = null;
  private personCtx: CanvasRenderingContext2D | null = null;
  private lastTimestampMs = -1;

  getStatus(): SegmentationEngineStatus {
    return this.status;
  }

  async ensureInitialized(): Promise<SegmentationEngineStatus> {
    if (this.status === "ml-ready" || this.status === "fallback" || this.status === "unsupported") {
      return this.status;
    }
    if (this.initPromise) {
      await this.initPromise;
      return this.status;
    }

    if (typeof window === "undefined" || typeof WebAssembly === "undefined") {
      this.status = "fallback";
      return this.status;
    }

    this.status = "loading";
    this.initPromise = (async () => {
      try {
        const mediaPipeUrl = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm";
        const visionMod = (await import(/* @vite-ignore */ mediaPipeUrl)) as {
          FilesetResolver: {
            forVisionTasks: (baseUrl: string) => Promise<unknown>;
          };
          ImageSegmenter: {
            createFromOptions: (
              fileset: unknown,
              options: Record<string, unknown>,
            ) => Promise<{
              segmentForVideo: (
                video: HTMLVideoElement,
                timestampMs: number,
              ) => {
                confidenceMasks?: {
                  getAsFloat32Array: () => Float32Array;
                  width: number;
                  height: number;
                }[];
              } | null;
              close?: () => void;
            }>;
          };
        };

        const fileset = await visionMod.FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
        );
        this.segmenter = await visionMod.ImageSegmenter.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
        this.status = "ml-ready";
      } catch {
        this.status = "fallback";
      }
    })();

    await this.initPromise;
    return this.status;
  }

  /**
   * Produces a foreground-only canvas containing the segmented person,
   * or null if ML segmentation is unavailable (caller uses studio fallback).
   */
  extractForegroundCanvas(
    camVid: HTMLVideoElement,
    sx: number,
    sy: number,
    sWidth: number,
    sHeight: number,
    destW: number,
    destH: number,
    timestampMs: number,
  ): HTMLCanvasElement | null {
    if (this.status !== "ml-ready" || !this.segmenter) return null;
    if (camVid.readyState < 2 || camVid.videoWidth <= 0 || camVid.videoHeight <= 0) return null;

    try {
      const safeTs = timestampMs > this.lastTimestampMs ? timestampMs : this.lastTimestampMs + 1;
      this.lastTimestampMs = safeTs;
      const segResult = this.segmenter.segmentForVideo(camVid, safeTs);
      const mask = segResult?.confidenceMasks?.[0];
      if (!mask) return null;

      const mw = mask.width;
      const mh = mask.height;
      const floats = mask.getAsFloat32Array();

      if (!this.maskCanvas || this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
        this.maskCanvas = document.createElement("canvas");
        this.maskCanvas.width = mw;
        this.maskCanvas.height = mh;
        this.maskCtx = this.maskCanvas.getContext("2d");
        this.maskImageData = this.maskCtx ? this.maskCtx.createImageData(mw, mh) : null;
      }
      if (!this.maskCtx || !this.maskImageData) return null;

      const data = this.maskImageData.data;
      for (let i = 0; i < floats.length; i++) {
        const conf = floats[i] ?? 0;
        // Smooth sigmoid-like threshold around 0.48 for crisp hair/shoulder edges
        const alpha = conf <= 0.3 ? 0 : conf >= 0.7 ? 255 : Math.round(((conf - 0.3) / 0.4) * 255);
        const idx = i * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = alpha;
      }
      this.maskCtx.putImageData(this.maskImageData, 0, 0);

      if (
        !this.personCanvas ||
        this.personCanvas.width !== destW ||
        this.personCanvas.height !== destH
      ) {
        this.personCanvas = document.createElement("canvas");
        this.personCanvas.width = destW;
        this.personCanvas.height = destH;
        this.personCtx = this.personCanvas.getContext("2d");
      }
      if (!this.personCtx) return null;

      const pCtx = this.personCtx;
      pCtx.imageSmoothingEnabled = true;
      pCtx.imageSmoothingQuality = "high";
      pCtx.clearRect(0, 0, destW, destH);
      pCtx.save();
      // Draw soft-feathered alpha mask aligned to the cover-crop region
      const scaleX = mw / camVid.videoWidth;
      const scaleY = mh / camVid.videoHeight;
      if ("filter" in pCtx) {
        pCtx.filter = "blur(2px)";
      }
      pCtx.drawImage(
        this.maskCanvas,
        sx * scaleX,
        sy * scaleY,
        sWidth * scaleX,
        sHeight * scaleY,
        0,
        0,
        destW,
        destH,
      );
      pCtx.filter = "none";
      pCtx.globalCompositeOperation = "source-in";
      pCtx.drawImage(camVid, sx, sy, sWidth, sHeight, 0, 0, destW, destH);
      pCtx.restore();

      return this.personCanvas;
    } catch {
      return null;
    }
  }

  dispose(): void {
    try {
      this.segmenter?.close?.();
    } catch {
      // Ignore close errors
    }
    this.segmenter = null;
    this.maskCanvas = null;
    this.maskCtx = null;
    this.maskImageData = null;
    this.personCanvas = null;
    this.personCtx = null;
  }
}

/** Draw an image onto ctx using aspect-ratio cover fit */
export function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  imgW: number,
  imgH: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  if (imgW <= 0 || imgH <= 0) return;
  const targetAspect = dw / dh;
  const srcAspect = imgW / imgH;
  let sx = 0;
  let sy = 0;
  let sw = imgW;
  let sh = imgH;
  if (srcAspect > targetAspect) {
    sw = imgH * targetAspect;
    sx = (imgW - sw) / 2;
  } else {
    sh = imgW / targetAspect;
    sy = (imgH - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

/**
 * Renders the camera feed into (destX, destY, destW, destH) with active Video Background Settings:
 * original, default, preset image, custom uploaded image, or background blur.
 */
export function drawCameraWithEffects(
  ctx: CanvasRenderingContext2D,
  camVid: HTMLVideoElement,
  destX: number,
  destY: number,
  destW: number,
  destH: number,
  bgSettings: BackgroundSettings,
  bgImage: HTMLImageElement | null,
  segmenter: PersonSegmenter | null,
  timestampMs: number,
): void {
  const cw = camVid.videoWidth || destW;
  const ch = camVid.videoHeight || destH;
  const targetAspect = destW / destH;
  const camAspect = cw / ch;
  let sx = 0;
  let sy = 0;
  let sWidth = cw;
  let sHeight = ch;
  if (camAspect > targetAspect) {
    sWidth = ch * targetAspect;
    sx = (cw - sWidth) / 2;
  } else {
    sHeight = cw / targetAspect;
    sy = (ch - sHeight) / 2;
  }

  // 1. Original camera background: direct draw
  if (bgSettings.mode === "original") {
    ctx.drawImage(camVid, sx, sy, sWidth, sHeight, destX, destY, destW, destH);
    return;
  }

  // 2. Render background layer (blur OR default/preset/custom image)
  if (bgSettings.mode === "blur") {
    ctx.save();
    if ("filter" in ctx) {
      ctx.filter = `blur(${Math.max(4, bgSettings.blurPx)}px)`;
    }
    // Slight overscan avoids dark blur edges
    const pad = Math.round(destW * 0.04);
    ctx.drawImage(
      camVid,
      sx,
      sy,
      sWidth,
      sHeight,
      destX - pad,
      destY - pad,
      destW + pad * 2,
      destH + pad * 2,
    );
    ctx.restore();
  } else {
    // Draw replacement background image or matching light/studio fallback gradient
    if (bgImage && bgImage.complete && bgImage.naturalWidth > 0) {
      drawImageCover(
        ctx,
        bgImage,
        bgImage.naturalWidth,
        bgImage.naturalHeight,
        destX,
        destY,
        destW,
        destH,
      );
    } else if (bgSettings.mode === "custom") {
      const grad = ctx.createLinearGradient(destX, destY, destX + destW, destY + destH);
      grad.addColorStop(0, "#f8fafc");
      grad.addColorStop(0.55, "#eef2ff");
      grad.addColorStop(1, "#e2e8f0");
      ctx.fillStyle = grad;
      ctx.fillRect(destX, destY, destW, destH);
    } else {
      const grad = ctx.createLinearGradient(destX, destY, destX + destW, destY + destH);
      grad.addColorStop(0, "#071e1c");
      grad.addColorStop(0.55, "#0d3b36");
      grad.addColorStop(1, "#134e4a");
      ctx.fillStyle = grad;
      ctx.fillRect(destX, destY, destW, destH);
    }
  }

  // 3. Composite foreground person using ML segmentation when ready
  const fgCanvas = segmenter?.extractForegroundCanvas(
    camVid,
    sx,
    sy,
    sWidth,
    sHeight,
    Math.max(1, Math.round(destW)),
    Math.max(1, Math.round(destH)),
    timestampMs,
  );

  if (fgCanvas) {
    ctx.drawImage(fgCanvas, destX, destY, destW, destH);
    return;
  }

  // 4. Studio portrait cutout fallback (ensures real visual effect in exported video when ML WASM is unavailable)
  ctx.save();
  const centerX = destX + destW / 2;
  const centerY = destY + destH * 0.54;
  const rx = destW * 0.34;
  const ry = destH * 0.48;
  ctx.beginPath();
  ctx.ellipse(centerX, centerY, rx, ry, 0, 0, Math.PI * 2);
  ctx.closePath();
  if ("filter" in ctx) {
    // Subtle soft portrait framing suited for light or dark studio backgrounds
    ctx.shadowColor =
      bgSettings.mode === "custom" ? "rgba(15, 23, 42, 0.16)" : "rgba(0, 0, 0, 0.35)";
    ctx.shadowBlur = Math.max(8, Math.round(destW * 0.02));
  }
  ctx.clip();
  ctx.drawImage(camVid, sx, sy, sWidth, sHeight, destX, destY, destW, destH);
  ctx.restore();
}

/**
 * Draws a professional lower-third Presenter Name Overlay onto the canvas
 * so it appears identically in both live preview and the final exported video.
 */
export function drawLowerThirdOverlay(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  overlay: NameOverlaySettings,
): void {
  if (!overlay.enabled) return;
  const name = overlay.name.trim();
  const subtitle = overlay.subtitle.trim();
  if (!name && !subtitle) return;

  const sizeMultiplier = overlay.size === "sm" ? 0.82 : overlay.size === "lg" ? 1.22 : 1;
  const scale = (canvasW / 1280) * sizeMultiplier;
  const padX = Math.round(20 * scale);
  const padY = Math.round(12 * scale);
  const marginX = Math.round(32 * (canvasW / 1280));
  const marginY = Math.round(30 * (canvasW / 1280));

  const nameFontSize = Math.max(12, Math.round(24 * scale));
  const subFontSize = Math.max(10, Math.round(14 * scale));
  const lineGap = subtitle ? Math.round(4 * scale) : 0;

  ctx.save();
  ctx.font = `700 ${nameFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const nameW = name ? ctx.measureText(name).width : 0;

  ctx.font = `500 ${subFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  const subW = subtitle ? ctx.measureText(subtitle).width : 0;

  const accentOffset = overlay.style === "accent-bar" ? Math.round(12 * scale) : 0;
  const dotOffset = overlay.style === "glass-pill" ? Math.round(22 * scale) : 0;
  const boxW = Math.min(
    canvasW - marginX * 2,
    Math.ceil(Math.max(nameW, subW) + padX * 2 + accentOffset + dotOffset),
  );
  const boxH = Math.ceil(padY * 2 + nameFontSize + (subtitle ? subFontSize + lineGap : 0));

  const pos = overlay.position || "bottom-left";
  const x = pos.endsWith("right") ? canvasW - marginX - boxW : marginX;
  const y = pos.startsWith("top") ? marginY : canvasH - marginY - boxH;
  const radius =
    overlay.style === "glass-pill"
      ? Math.round(boxH / 2)
      : overlay.style === "minimal"
        ? Math.round(10 * scale)
        : Math.round(12 * scale);

  // Backdrop & Style Rendering
  ctx.shadowColor = "rgba(0, 0, 0, 0.38)";
  ctx.shadowBlur = Math.round(18 * scale);
  ctx.shadowOffsetY = Math.round(6 * scale);

  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, radius);

  if (overlay.style === "gradient") {
    const grad = ctx.createLinearGradient(x, y, x + boxW, y + boxH);
    grad.addColorStop(0, "rgba(6, 78, 59, 0.94)");
    grad.addColorStop(1, "rgba(16, 185, 129, 0.92)");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    ctx.strokeStyle = "rgba(167, 243, 208, 0.45)";
    ctx.stroke();
  } else if (overlay.style === "minimal") {
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = Math.max(1, 1 * scale);
    ctx.strokeStyle = "rgba(15, 23, 42, 0.12)";
    ctx.stroke();
  } else {
    // "glass-pill" or "accent-bar"
    ctx.fillStyle = "rgba(10, 15, 24, 0.82)";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
    ctx.stroke();
  }

  // Style-specific accent element
  let textStartX = x + padX;
  if (overlay.style === "accent-bar") {
    const barW = Math.max(4, Math.round(6 * scale));
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.roundRect(
      x + Math.round(8 * scale),
      y + Math.round(8 * scale),
      barW,
      boxH - Math.round(16 * scale),
      barW / 2,
    );
    ctx.fill();
    textStartX += accentOffset;
  } else if (overlay.style === "glass-pill") {
    const dotR = Math.max(4, Math.round(6 * scale));
    ctx.fillStyle = "#10b981";
    ctx.beginPath();
    ctx.arc(x + padX + dotR, y + boxH / 2, dotR, 0, Math.PI * 2);
    ctx.fill();
    textStartX += dotOffset;
  }

  // Typography
  ctx.textBaseline = "top";
  const textColor = overlay.style === "minimal" ? "#0f172a" : "#ffffff";
  const subColor =
    overlay.style === "minimal"
      ? "#047857"
      : overlay.style === "gradient"
        ? "rgba(236, 253, 245, 0.92)"
        : "#6ee7b7";

  if (name) {
    ctx.font = `700 ${nameFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillStyle = textColor;
    ctx.fillText(name, textStartX, y + padY, boxW - (textStartX - x) - padX);
  }

  if (subtitle) {
    ctx.font = `600 ${subFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillStyle = subColor;
    ctx.fillText(
      subtitle,
      textStartX,
      y + padY + nameFontSize + lineGap,
      boxW - (textStartX - x) - padX,
    );
  }

  ctx.restore();
}

/**
 * Draws Logo Overlay and Brand Watermark onto the exported video canvas.
 */
export function drawBrandingOverlay(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  branding: BrandingOverlaySettings,
  logoImg?: HTMLImageElement | null,
): void {
  const sizeMultiplier = branding.size === "sm" ? 0.8 : branding.size === "lg" ? 1.25 : 1;
  const scale = (canvasW / 1280) * sizeMultiplier;
  const margin = Math.round(28 * (canvasW / 1280));

  if (branding.logoEnabled) {
    ctx.save();
    const boxH = Math.round(44 * scale);
    const padX = Math.round(14 * scale);
    const fontSize = Math.max(11, Math.round(16 * scale));
    ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
    const label = branding.logoText.trim() || "TRUSTGRID";
    const textW = ctx.measureText(label).width;
    const imgSize =
      logoImg && logoImg.complete && logoImg.naturalWidth > 0 ? Math.round(28 * scale) : 0;
    const boxW = Math.round(padX * 2 + textW + (imgSize ? imgSize + 8 * scale : 0));

    const x = branding.position.endsWith("right") ? canvasW - margin - boxW : margin;
    const y = branding.position.startsWith("top") ? margin : canvasH - margin - boxH;

    ctx.fillStyle = "rgba(10, 15, 24, 0.72)";
    ctx.beginPath();
    ctx.roundRect(x, y, boxW, boxH, Math.round(10 * scale));
    ctx.fill();
    ctx.strokeStyle = "rgba(16, 185, 129, 0.5)";
    ctx.lineWidth = Math.max(1, scale);
    ctx.stroke();

    let textX = x + padX;
    if (imgSize && logoImg) {
      ctx.drawImage(logoImg, x + padX, y + (boxH - imgSize) / 2, imgSize, imgSize);
      textX += imgSize + Math.round(8 * scale);
    }
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "middle";
    ctx.fillText(label, textX, y + boxH / 2);
    ctx.restore();
  }

  const wm = branding.watermarkText.trim();
  if (wm) {
    ctx.save();
    const wmFont = Math.max(12, Math.round(18 * scale));
    ctx.font = `700 ${wmFont}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.globalAlpha = Math.max(0.08, Math.min(0.9, branding.watermarkOpacity));
    ctx.fillStyle = "#ffffff";
    ctx.textBaseline = "bottom";
    const w = ctx.measureText(wm).width;
    ctx.fillText(wm, canvasW - margin - w, canvasH - Math.round(18 * (canvasW / 1280)));
    ctx.restore();
  }
}
