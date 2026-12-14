import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function getStorageDir(): string {
  return process.env["VIDEO_STORAGE_DIR"] || path.join(process.cwd(), "data", "storage", "videos");
}
const SIGNING_SECRET =
  process.env["PLAYBACK_SIGNING_SECRET"] || "loom-studio-secure-signing-key-2026";
export const MAX_VIDEO_FILE_SIZE = parseInt(
  process.env["MAX_VIDEO_FILE_SIZE"] || `${500 * 1024 * 1024}`,
  10,
); // 500MB default

export const ALLOWED_MIME_TYPES = new Set([
  "video/webm",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/mp4",
  "video/quicktime",
  "video/x-msvideo",
  "video/avi",
  "video/msvideo",
  "video/x-matroska",
  "video/ogg",
]);

// Ensure storage directory exists
export function ensureStorageDir(): void {
  const dir = getStorageDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Save binary video buffer to local private media storage.
 */
export async function saveVideoFile(
  storageKey: string,
  data: Buffer | Uint8Array | ArrayBuffer,
  _mimeType = "video/webm",
): Promise<{ storageKey: string; size: number }> {
  ensureStorageDir();
  const safeKey = path.basename(storageKey).replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = getVideoStoragePath(safeKey);
  const buffer = Buffer.isBuffer(data)
    ? data
    : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : Buffer.from(data.buffer, data.byteOffset, data.byteLength);

  await fs.promises.writeFile(filePath, buffer);

  return {
    storageKey: safeKey,
    size: buffer.length,
  };
}

/**
 * Resolve the local filesystem path for a stored video key safely.
 */
export function getVideoStoragePath(storageKey: string): string {
  const safeKey = path.basename(storageKey);
  return path.join(getStorageDir(), safeKey);
}

/**
 * Check if a video file exists in storage.
 */
export function videoFileExists(storageKey: string): boolean {
  const filePath = getVideoStoragePath(storageKey);
  return fs.existsSync(filePath);
}

/**
 * Delete a video file from storage.
 */
export async function deleteVideoFile(storageKey: string): Promise<boolean> {
  try {
    const filePath = getVideoStoragePath(storageKey);
    if (fs.existsSync(filePath)) {
      await fs.promises.unlink(filePath);
      return true;
    }
    return false;
  } catch (err) {
    console.error("Failed to delete video file:", err);
    return false;
  }
}

/**
 * Generate a secure signed playback token with expiration.
 */
export function generateSignedPlaybackToken(videoId: string, expiresInSec: number = 3600): string {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresInSec;
  const payload = `${videoId}:${expiresAt}`;
  const hmac = crypto.createHmac("sha256", SIGNING_SECRET).update(payload).digest("hex");
  return `${expiresAt}.${hmac}`;
}

/**
 * Verify a signed playback token for a given video ID.
 */
export function verifySignedPlaybackToken(videoId: string, token: string | null): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const expiresAtStr = parts[0];
  const signature = parts[1];
  if (!expiresAtStr || !signature) return false;

  const expiresAt = parseInt(expiresAtStr, 10);
  if (isNaN(expiresAt) || Math.floor(Date.now() / 1000) > expiresAt) {
    return false; // Expired or invalid
  }

  const payload = `${videoId}:${expiresAt}`;
  const expectedSignature = crypto
    .createHmac("sha256", SIGNING_SECRET)
    .update(payload)
    .digest("hex");

  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
  } catch {
    return false;
  }
}

/**
 * Stream video file with HTTP 206 Partial Content support for smooth seeking.
 */
export function streamVideoFile(
  storageKey: string,
  mimeType: string,
  rangeHeader: string | null,
): Response {
  const filePath = getVideoStoragePath(storageKey);
  if (!fs.existsSync(filePath)) {
    return new Response(JSON.stringify({ error: "Video file not found in storage" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;

  if (rangeHeader) {
    const parts = rangeHeader.replace(/bytes=/, "").split("-");
    const part0 = parts[0];
    const part1 = parts[1];
    const start = part0 ? parseInt(part0, 10) : 0;
    const end = part1 ? parseInt(part1, 10) : fileSize - 1;

    if (isNaN(start) || isNaN(end) || start >= fileSize || end >= fileSize || start > end) {
      return new Response(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${fileSize}`,
        },
      });
    }

    const chunksize = end - start + 1;
    const stream = fs.createReadStream(filePath, { start, end });

    // Node.js ReadStream to Web ReadableStream
    const readable = new ReadableStream({
      start(controller) {
        stream.on("data", (chunk) => controller.enqueue(chunk));
        stream.on("end", () => controller.close());
        stream.on("error", (err) => controller.error(err));
      },
      cancel() {
        stream.destroy();
      },
    });

    return new Response(readable, {
      status: 206,
      headers: {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": `${chunksize}`,
        "Content-Type": mimeType || "video/webm",
        "Cache-Control": "private, max-age=3600",
      },
    });
  }

  // Full file stream
  const stream = fs.createReadStream(filePath);
  const readable = new ReadableStream({
    start(controller) {
      stream.on("data", (chunk) => controller.enqueue(chunk));
      stream.on("end", () => controller.close());
      stream.on("error", (err) => controller.error(err));
    },
    cancel() {
      stream.destroy();
    },
  });

  return new Response(readable, {
    status: 200,
    headers: {
      "Content-Length": `${fileSize}`,
      "Content-Type": mimeType || "video/webm",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
