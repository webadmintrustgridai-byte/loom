import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getVideoById, createVideo } from "./db";
import { saveVideoFile, videoFileExists, withLocalVideoFile } from "./storage";
import type { VideoAuthor, VideoRecord } from "./types";

const execFileAsync = promisify(execFile);

export async function isFfmpegAvailable(): Promise<{ available: boolean; bin: string }> {
  const bin = process.env["FFMPEG_PATH"]?.trim() || "ffmpeg";
  try {
    await execFileAsync(bin, ["-version"], { timeout: 5000 });
    return { available: true, bin };
  } catch {
    return { available: false, bin };
  }
}

export type FfmpegProcessOperation =
  | {
      op: "trim";
      videoId: string;
      startSec: number;
      endSec: number;
      title?: string;
    }
  | {
      op: "extract_audio";
      videoId: string;
      normalize?: boolean;
    };

export async function runServerFfmpegOperation(
  payload: FfmpegProcessOperation,
  user: VideoAuthor,
): Promise<
  | { processed: true; outputKind: "video" | "audio"; video?: VideoRecord; storageKey: string }
  | { processed: false; ffmpegAvailable: boolean; reason: string }
> {
  const ff = await isFfmpegAvailable();
  if (!ff.available) {
    return {
      processed: false,
      ffmpegAvailable: false,
      reason: "Server FFmpeg binary is not installed; use the browser WebAudio + Canvas exporter.",
    };
  }

  const source = getVideoById(payload.videoId);
  if (!source || source.isSample || !(await videoFileExists(source.storageKey))) {
    return {
      processed: false,
      ffmpegAvailable: true,
      reason: "Source media binary not found in storage.",
    };
  }

  const { storageKey, mimeType } = source;
  const outId = `edit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const runFfmpeg = async (outKey: string, options: string[], output: string[], type: string) => {
    const outDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "trustgrid-edit-"));
    try {
      const outPath = path.join(outDir, outKey);
      await withLocalVideoFile(storageKey, (inputPath) =>
        execFileAsync(ff.bin, ["-y", ...options, "-i", inputPath, ...output, outPath], {
          timeout: 120_000,
        }),
      );
      const data = await fs.promises.readFile(outPath);
      await saveVideoFile(outKey, data, type);
      return data.length;
    } finally {
      await fs.promises.rm(outDir, { recursive: true, force: true });
    }
  };

  if (payload.op === "extract_audio") {
    const outKey = `${outId}.mp3`;
    const normalize = payload.normalize ? ["-af", "loudnorm"] : [];
    await runFfmpeg(outKey, [], ["-vn", ...normalize, "-b:a", "192k"], "audio/mpeg");
    return { processed: true, outputKind: "audio", storageKey: outKey };
  }

  const start = Number.isFinite(payload.startSec) ? Math.max(0, payload.startSec) : 0;
  const end = Number.isFinite(payload.endSec) ? payload.endSec : source.durationSec;
  const dur = Math.max(0.5, end - start);
  const outKey = `${outId}${path.extname(storageKey) || ".webm"}`;
  const fileSize = await runFfmpeg(
    outKey,
    ["-ss", String(start)],
    ["-t", String(dur), "-c", "copy"],
    mimeType,
  );

  // A trimmed copy is a new personal video. It must not inherit the assessment topic, review
  // decision or CMS links of the original, or it would count as a second reviewed submission.
  const now = new Date().toISOString();
  const newRecord: VideoRecord = {
    id: outId,
    title: payload.title?.trim().slice(0, 160) || `${source.title} (Trimmed)`,
    description: source.description,
    ownerId: user.id,
    ...(user.organizationId ? { organizationId: user.organizationId } : {}),
    author: user,
    originalFilename: source.originalFilename,
    storageKey: outKey,
    fileSize,
    mimeType,
    durationSec: Math.round(dur),
    hue: source.hue,
    createdAt: now,
    updatedAt: now,
    status: "Draft",
    moderationStatus: "Pending",
    visibility: "private",
    views: 0,
    favorite: false,
    shared: false,
    isSample: false,
    category: source.category,
    tags: [],
  };
  createVideo(newRecord);
  return { processed: true, outputKind: "video", video: newRecord, storageKey: outKey };
}
