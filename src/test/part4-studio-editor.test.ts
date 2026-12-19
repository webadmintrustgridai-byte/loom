import { describe, it, expect } from "vitest";
import {
  ATTIRE_PRESETS,
  drawBrandingOverlay,
  drawLowerThirdOverlay,
  type BrandingOverlaySettings,
} from "../lib/studio-effects";
import {
  buildCanvasFilterString,
  computeAudioWaveform,
  computeProjectDuration,
  encodePcmToWavBlob,
  getCanvasDimensions,
  normalizePcmChannels,
  reorderVideoClips,
  splitVideoClipAtTime,
  trimVideoClip,
  type EditorProjectState,
  type VideoTrackClip,
} from "../lib/video-editor-engine";
import { asUser } from "./helpers";

function makeClip(id: string, durationSec: number, startSec = 0): VideoTrackClip {
  return {
    id,
    title: id,
    srcUrl: `blob:${id}`,
    durationSec,
    startSec,
    trimStartSec: 0,
    trimEndSec: durationSec,
    crop: { x: 0, y: 0, w: 100, h: 100 },
    rotateDeg: 0,
    filter: "none",
    brightness: 100,
    blurPx: 0,
    vignette: false,
    transition: "none",
    volume: 1,
    muted: false,
    fadeInSec: 0,
    fadeOutSec: 0,
    noiseReduction: false,
    normalizeAudio: false,
    waveform: [0.5, 0.8],
  };
}

describe("Part 4: Studio Overlays, Attire & Multitrack Video/Audio Editor", () => {
  it("supports Formal, Corporate, Casual, Traditional, and Custom attire presets", () => {
    const ids = ATTIRE_PRESETS.map((a) => a.id);
    expect(ids).toEqual(["none", "formal", "corporate", "casual", "traditional", "custom"]);
  });

  it("draws name overlay with position/size and branding/watermark overlay onto canvas", () => {
    const textCalls: string[] = [];
    const mockCtx = {
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      shadowColor: "",
      shadowBlur: 0,
      shadowOffsetY: 0,
      textBaseline: "top",
      globalAlpha: 1,
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      roundRect: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      measureText: (txt: string) => ({ width: txt.length * 10 }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      fillText: (txt: string) => {
        textCalls.push(txt);
      },
    } as unknown as CanvasRenderingContext2D;

    drawLowerThirdOverlay(mockCtx, 1280, 720, {
      enabled: true,
      name: "Ruba",
      subtitle: "Product Lead",
      style: "gradient",
      position: "top-left",
      size: "lg",
    });

    const branding: BrandingOverlaySettings = {
      logoEnabled: true,
      logoText: "Loom Studio",
      watermarkText: "CONFIDENTIAL",
      watermarkOpacity: 0.4,
      position: "top-right",
      size: "md",
    };
    drawBrandingOverlay(mockCtx, 1280, 720, branding, null);

    expect(textCalls).toContain("Ruba");
    expect(textCalls).toContain("Loom Studio");
    expect(textCalls).toContain("CONFIDENTIAL");
  });

  it("performs real timeline split, trim, reorder, aspect sizing, and filter compilation", () => {
    const c1 = makeClip("clip-1", 10, 0);
    const c2 = makeClip("clip-2", 8, 10);

    const split = splitVideoClipAtTime([c1, c2], "clip-1", 4);
    expect(split.length).toBe(3);
    expect(split[0]?.trimEndSec).toBe(4);
    expect(split[1]?.trimStartSec).toBe(4);
    expect(split[1]?.startSec).toBe(4);

    const trimmed = trimVideoClip([c1, c2], "clip-1", 2, 7);
    expect(trimmed[0]?.trimEndSec).toBe(7);
    expect(trimmed[1]?.startSec).toBe(5);

    const reordered = reorderVideoClips([c1, c2], 1, 0);
    expect(reordered[0]?.id).toBe("clip-2");
    expect(reordered[0]?.startSec).toBe(0);
    expect(reordered[1]?.startSec).toBe(8);

    expect(getCanvasDimensions("9:16")).toEqual({ width: 720, height: 1280 });
    expect(buildCanvasFilterString("vivid", 110, 2)).toContain("brightness(110%)");
    expect(buildCanvasFilterString("vivid", 110, 2)).toContain("saturate(155%)");

    const project: EditorProjectState = {
      title: "Test",
      aspectRatio: "16:9",
      videoClips: reordered,
      audioClips: [],
      imageTracks: [],
      textTracks: [
        {
          id: "t1",
          text: "Hi",
          startSec: 0,
          endSec: 22,
          xPct: 10,
          yPct: 10,
          fontSize: 32,
          color: "#fff",
          bgColor: "#000",
          animation: "pop",
        },
      ],
      subtitleTracks: [],
    };
    expect(computeProjectDuration(project)).toBe(22);
  });

  it("computes real audio waveforms, normalizes PCM samples, and encodes valid WAV binary", async () => {
    const pcm = new Float32Array(4410);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = Math.sin(i * 0.05) * 0.25;
    }

    const { waveform, peakAmplitude } = computeAudioWaveform([pcm], 32);
    expect(waveform.length).toBe(32);
    expect(peakAmplitude).toBeGreaterThan(0.2);

    const normalized = normalizePcmChannels([pcm], 0.9);
    const normMax = Math.max(...Array.from(normalized[0] || []).map(Math.abs));
    expect(normMax).toBeCloseTo(0.9, 2);

    const wavBlob = encodePcmToWavBlob(normalized, 44100);
    expect(wavBlob.type).toBe("audio/wav");
    expect(wavBlob.size).toBe(44 + pcm.length * 2);

    const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(wavBlob);
    });
    const headerBytes = new Uint8Array(buf).slice(0, 12);
    const riff = String.fromCharCode(...headerBytes.slice(0, 4));
    const wave = String.fromCharCode(...headerBytes.slice(8, 12));
    expect(riff).toBe("RIFF");
    expect(wave).toBe("WAVE");
  });

  it("reports FFmpeg availability cleanly and enforces edit permissions on /api/editor/process", async () => {
    const { handleApiRequest } = await import("../server/api");

    const statusRes = await handleApiRequest(
      new Request("http://localhost/api/editor/ffmpeg-status", { headers: asUser("u-1") }),
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { ffmpegAvailable: boolean };
    expect(typeof statusJson.ffmpegAvailable).toBe("boolean");

    const createRes = await handleApiRequest(
      new Request("http://localhost/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser("u-1") },
        body: JSON.stringify({ title: "FFmpeg Auth Test", durationSec: 12 }),
      }),
    );
    const { video } = (await createRes.json()) as { video: { id: string } };

    const forbiddenRes = await handleApiRequest(
      new Request("http://localhost/api/editor/process", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser("u-4") },
        body: JSON.stringify({ videoId: video.id, op: "trim", startSec: 0, endSec: 5 }),
      }),
    );
    expect(forbiddenRes.status).toBe(403);
  });
});
