/**
 * Client-side video frame & motion analyzer for Module 4: Body Language Presentation Guidance.
 * Samples frames from a playable video onto an offscreen canvas to measure visual framing,
 * upper-body / head-zone contrast, and frame-to-frame motion.
 *
 * Ethical guardrail: Never infers personality, honesty, or psychological traits from body movements.
 */

export interface MeasuredBodyLanguageMetrics {
  cameraFraming: "centered" | "off_center" | "tight" | "wide" | "not_measured";
  postureVisibility: "clear_upper_body" | "partial_framing" | "low_contrast" | "not_measured";
  gestureFrequency: "minimal" | "moderate" | "active" | "not_measured";
  headPositioning: "eye_level_zone" | "low_in_frame" | "high_in_frame" | "not_measured";
  movementWithinFramePct: number;
  sampledFrames: number;
  resolution: { width: number; height: number } | null;
  guidanceNotes: string[];
  disclaimer: string;
}

const ETHICAL_BODY_LANGUAGE_DISCLAIMER =
  "Body-language metrics only measure pixel-level framing, head-zone position, and frame-to-frame visual movement for presentation coaching. They do not infer personality, honesty, or psychological traits.";

export async function analyzePlayableVideoMotion(
  videoUrl: string,
  maxSamples = 6,
): Promise<MeasuredBodyLanguageMetrics> {
  if (typeof document === "undefined" || !videoUrl) {
    return {
      cameraFraming: "not_measured",
      postureVisibility: "not_measured",
      gestureFrequency: "not_measured",
      headPositioning: "not_measured",
      movementWithinFramePct: 0,
      sampledFrames: 0,
      resolution: null,
      guidanceNotes: [
        "Open a playable video in the browser to run client-side frame and motion analysis.",
      ],
      disclaimer: ETHICAL_BODY_LANGUAGE_DISCLAIMER,
    };
  }

  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = videoUrl;

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Unable to load video metadata for frame analysis."));
    };
    const cleanup = () => {
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("error", onError);
  });

  const width = video.videoWidth || 320;
  const height = video.videoHeight || 180;
  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;

  const sampleW = 96;
  const sampleH = 54;
  const canvas = document.createElement("canvas");
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable for frame analysis.");
  }

  const timestamps: number[] = [];
  const count = Math.max(2, Math.min(maxSamples, 10));
  for (let i = 0; i < count; i++) {
    timestamps.push(Math.min(duration * 0.95, (duration * (i + 0.5)) / count));
  }

  let prevFrame: Uint8ClampedArray | null = null;
  let totalMotion = 0;
  let motionSamples = 0;
  let centerEnergy = 0;
  let edgeEnergy = 0;
  let topBandEnergy = 0;
  let midBandEnergy = 0;
  let lowBandEnergy = 0;

  for (const t of timestamps) {
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        video.removeEventListener("seeked", onSeeked);
        resolve();
      };
      video.addEventListener("seeked", onSeeked);
      video.currentTime = t;
    });

    ctx.drawImage(video, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

    let frameCenter = 0;
    let frameEdge = 0;
    let frameTop = 0;
    let frameMid = 0;
    let frameLow = 0;
    let diffSum = 0;

    for (let y = 0; y < sampleH; y++) {
      for (let x = 0; x < sampleW; x++) {
        const idx = (y * sampleW + x) * 4;
        const lum =
          0.299 * (data[idx] ?? 0) + 0.587 * (data[idx + 1] ?? 0) + 0.114 * (data[idx + 2] ?? 0);

        const inCenterX = x >= sampleW * 0.25 && x <= sampleW * 0.75;
        const inCenterY = y >= sampleH * 0.15 && y <= sampleH * 0.85;
        if (inCenterX && inCenterY) {
          frameCenter += lum;
        } else {
          frameEdge += lum;
        }

        if (y < sampleH * 0.3) frameTop += lum;
        else if (y < sampleH * 0.7) frameMid += lum;
        else frameLow += lum;

        if (prevFrame) {
          const prevLum =
            0.299 * (prevFrame[idx] ?? 0) +
            0.587 * (prevFrame[idx + 1] ?? 0) +
            0.114 * (prevFrame[idx + 2] ?? 0);
          diffSum += Math.abs(lum - prevLum);
        }
      }
    }

    centerEnergy += frameCenter / (sampleW * sampleH * 0.35);
    edgeEnergy += frameEdge / (sampleW * sampleH * 0.65);
    topBandEnergy += frameTop / (sampleW * sampleH * 0.3);
    midBandEnergy += frameMid / (sampleW * sampleH * 0.4);
    lowBandEnergy += frameLow / (sampleW * sampleH * 0.3);

    if (prevFrame) {
      const avgDiffPct = (diffSum / (sampleW * sampleH * 255)) * 100;
      totalMotion += avgDiffPct;
      motionSamples++;
    }
    prevFrame = new Uint8ClampedArray(data);
  }

  const movementWithinFramePct =
    motionSamples > 0 ? Number((totalMotion / motionSamples).toFixed(2)) : 0;

  const centerRatio = edgeEnergy > 0 ? centerEnergy / edgeEnergy : 1;
  const cameraFraming: MeasuredBodyLanguageMetrics["cameraFraming"] =
    centerRatio > 1.08
      ? "centered"
      : centerRatio < 0.88
        ? "off_center"
        : width < 640
          ? "tight"
          : "wide";

  const avgTop = topBandEnergy / timestamps.length;
  const avgMid = midBandEnergy / timestamps.length;
  const avgLow = lowBandEnergy / timestamps.length;

  const headPositioning: MeasuredBodyLanguageMetrics["headPositioning"] =
    avgTop > avgLow * 1.15
      ? "eye_level_zone"
      : avgLow > avgTop * 1.15
        ? "low_in_frame"
        : "high_in_frame";

  const postureVisibility: MeasuredBodyLanguageMetrics["postureVisibility"] =
    avgMid > 45 && avgTop > 35
      ? "clear_upper_body"
      : avgMid > 25
        ? "partial_framing"
        : "low_contrast";

  const gestureFrequency: MeasuredBodyLanguageMetrics["gestureFrequency"] =
    movementWithinFramePct < 1.2 ? "minimal" : movementWithinFramePct < 4.5 ? "moderate" : "active";

  const guidanceNotes: string[] = [];
  if (cameraFraming === "off_center") {
    guidanceNotes.push("Center your shoulders and torso in the middle 50% of the camera frame.");
  } else {
    guidanceNotes.push("Camera framing is balanced around the center presentation zone.");
  }

  if (headPositioning === "low_in_frame") {
    guidanceNotes.push(
      "Raise the camera slightly so your eye line sits in the upper third of the frame.",
    );
  } else if (headPositioning === "high_in_frame") {
    guidanceNotes.push("Leave a small headroom margin above your head for comfortable framing.");
  } else {
    guidanceNotes.push("Head positioning sits comfortably in the eye-level upper-third zone.");
  }

  if (gestureFrequency === "minimal") {
    guidanceNotes.push("Consider natural hand gestures at chest height to emphasize key points.");
  } else if (gestureFrequency === "active") {
    guidanceNotes.push(
      "Visual motion is high; keep camera steady and pause briefly between key slides.",
    );
  } else {
    guidanceNotes.push("Measured frame-to-frame movement indicates steady, moderate delivery.");
  }

  if (postureVisibility === "low_contrast") {
    guidanceNotes.push(
      "Increase front lighting so upper-body posture and facial framing remain clear.",
    );
  }

  return {
    cameraFraming,
    postureVisibility,
    gestureFrequency,
    headPositioning,
    movementWithinFramePct,
    sampledFrames: timestamps.length,
    resolution: { width, height },
    guidanceNotes,
    disclaimer: ETHICAL_BODY_LANGUAGE_DISCLAIMER,
  };
}
