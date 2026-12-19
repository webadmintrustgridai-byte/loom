import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { ByteSource } from "../lib/video-container";
import { isServerlessRuntime } from "./json-persistence";
import {
  getObjectSize,
  getObjectStorageOrigin,
  isObjectStorageConfigured,
  presignObjectUrl,
  readObject,
  removeObject,
  writeObject,
} from "./object-storage";
import {
  createSupabaseDirectVideoUploadUrl,
  createSupabaseSignedVideoUrl,
  deleteSupabaseVideoObject,
  getSupabaseStorageOrigin,
  getSupabaseVideoObjectSize,
  isSupabaseStorageConfigured,
  readSupabaseVideoObject,
  storedSupabaseVideoSource,
  writeSupabaseVideoObject,
} from "./supabase-storage";
import { getDevelopmentSecret, SecuritySecretError } from "./security";

/**
 * Private video storage: an S3-compatible bucket when configured, otherwise a local directory.
 * On serverless hosting the local directory is temporary and is not shared between instances.
 */

function getStorageDir(): string {
  if (process.env["VIDEO_STORAGE_DIR"]) return process.env["VIDEO_STORAGE_DIR"];
  return isServerlessRuntime()
    ? path.join(os.tmpdir(), "loom-studio", "storage", "videos")
    : path.join(process.cwd(), "data", "storage", "videos");
}

function getSigningSecret(): string {
  const secret = process.env["PLAYBACK_SIGNING_SECRET"];
  if (process.env["NODE_ENV"] === "production") {
    if (!secret || secret.length < 32) throw new SecuritySecretError("PLAYBACK_SIGNING_SECRET");
    return secret;
  }
  return secret || getDevelopmentSecret("playback");
}

export const MAX_VIDEO_FILE_SIZE = parseInt(
  process.env["MAX_VIDEO_FILE_SIZE"] || `${500 * 1024 * 1024}`,
  10,
); // 500MB default

// Vercel rejects larger request bodies before they reach the app; leave room for form fields.
const SERVERLESS_BODY_LIMIT = 4_200_000;

export const ALLOWED_MIME_TYPES = new Set([
  "video/webm",
  "video/mp4",
  "video/quicktime",
  "video/x-msvideo",
  "video/avi",
  "video/msvideo",
  "video/x-matroska",
  "video/ogg",
]);

/** Where videos live: survives restarts ("bucket", "disk") or is lost with the instance. */
export function getMediaStorageMode(): "bucket" | "disk" | "ephemeral" {
  if (isObjectStorageConfigured() || isSupabaseStorageConfigured()) return "bucket";
  return isServerlessRuntime() ? "ephemeral" : "disk";
}

export function getVideoStorageOrigin(): string | null {
  if (isObjectStorageConfigured()) return getObjectStorageOrigin();
  if (isSupabaseStorageConfigured()) return getSupabaseStorageOrigin();
  return null;
}

/** Largest video that can be sent through the API itself rather than directly to the bucket. */
export function getMaxInlineUploadBytes(): number {
  return isServerlessRuntime() ? SERVERLESS_BODY_LIMIT : MAX_VIDEO_FILE_SIZE;
}

function toSafeKey(storageKey: string): string {
  return path.basename(storageKey).replace(/[^a-zA-Z0-9._-]/g, "_");
}

function localPath(storageKey: string): string {
  return path.join(getStorageDir(), toSafeKey(storageKey));
}

function objectKey(storageKey: string): string {
  return `videos/${toSafeKey(storageKey)}`;
}

export async function saveVideoFile(
  storageKey: string,
  data: Buffer,
  mimeType = "video/webm",
): Promise<{ storageKey: string; size: number }> {
  if (isObjectStorageConfigured()) {
    await writeObject(objectKey(storageKey), data, mimeType);
  } else if (isSupabaseStorageConfigured()) {
    await writeSupabaseVideoObject(objectKey(storageKey), data, mimeType);
  } else {
    await fs.promises.mkdir(getStorageDir(), { recursive: true });
    await fs.promises.writeFile(localPath(storageKey), data);
  }
  return { storageKey: toSafeKey(storageKey), size: data.length };
}

/** Size in bytes, or null when no file is stored under this key. */
export async function getVideoFileSize(storageKey: string): Promise<number | null> {
  if (!storageKey) return null;
  if (isObjectStorageConfigured()) return getObjectSize(objectKey(storageKey));
  if (isSupabaseStorageConfigured()) return getSupabaseVideoObjectSize(objectKey(storageKey));
  try {
    return (await fs.promises.stat(localPath(storageKey))).size;
  } catch {
    return null;
  }
}

export async function videoFileExists(storageKey: string): Promise<boolean> {
  try {
    return (await getVideoFileSize(storageKey)) !== null;
  } catch (error) {
    console.error("[storage] Could not check for a video file:", error);
    return false;
  }
}

export async function readVideoFile(storageKey: string): Promise<Buffer> {
  if (isObjectStorageConfigured()) return readObject(objectKey(storageKey));
  if (isSupabaseStorageConfigured()) return readSupabaseVideoObject(objectKey(storageKey));
  return fs.promises.readFile(localPath(storageKey));
}

/** Random access to a stored video, so large files can be inspected without loading them. */
export function storedVideoSource(storageKey: string, size: number): ByteSource {
  const readRange = async (start: number, length: number): Promise<Uint8Array> => {
    const end = Math.min(size, start + length) - 1;
    if (end < start) return new Uint8Array(0);
    if (isObjectStorageConfigured()) return readObject(objectKey(storageKey), { start, end });
    if (isSupabaseStorageConfigured()) {
      return readSupabaseVideoObject(objectKey(storageKey), { start, end });
    }
    const handle = await fs.promises.open(localPath(storageKey), "r");
    try {
      const buffer = Buffer.alloc(end - start + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  };
  return isSupabaseStorageConfigured() && !isObjectStorageConfigured()
    ? storedSupabaseVideoSource(objectKey(storageKey), size)
    : { size, read: readRange };
}

/** Gives a command-line tool a local copy of a stored video, removing temporary copies after. */
export async function withLocalVideoFile<T>(
  storageKey: string,
  run: (filePath: string) => Promise<T>,
): Promise<T> {
  if (!isObjectStorageConfigured() && !isSupabaseStorageConfigured()) {
    return run(localPath(storageKey));
  }
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "trustgrid-video-"));
  try {
    const filePath = path.join(dir, toSafeKey(storageKey));
    await fs.promises.writeFile(filePath, await readVideoFile(storageKey));
    return await run(filePath);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

export async function deleteVideoFile(storageKey: string): Promise<boolean> {
  try {
    if (isObjectStorageConfigured()) await removeObject(objectKey(storageKey));
    else if (isSupabaseStorageConfigured()) await deleteSupabaseVideoObject(objectKey(storageKey));
    else await fs.promises.unlink(localPath(storageKey));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("[storage] Failed to delete a video file:", error);
    }
    return false;
  }
}

/** Presigned URL that accepts exactly one file of this size and type for a short time. */
export async function createDirectUploadUrl(
  storageKey: string,
  sizeBytes: number,
  mimeType: string,
): Promise<{ url: string; headers: Record<string, string> }> {
  if (!isObjectStorageConfigured() && isSupabaseStorageConfigured()) {
    return createSupabaseDirectVideoUploadUrl(objectKey(storageKey), mimeType);
  }
  return {
    url: presignObjectUrl("PUT", objectKey(storageKey), {
      expiresInSec: 3600,
      headers: { "content-type": mimeType, "content-length": String(sizeBytes) },
    }),
    headers: { "Content-Type": mimeType },
  };
}

// ---------------------------------------------------------------------------
// Signed tokens
// ---------------------------------------------------------------------------

function sign(payload: string): string {
  return crypto.createHmac("sha256", getSigningSecret()).update(payload).digest("hex");
}

function signatureMatches(payload: string, signature: string): boolean {
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function generateSignedPlaybackToken(videoId: string, expiresInSec: number = 3600): string {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresInSec;
  return `${expiresAt}.${sign(`${videoId}:${expiresAt}`)}`;
}

export function verifySignedPlaybackToken(videoId: string, token: string | null): boolean {
  const [expiresAtText, signature, ...rest] = (token ?? "").split(".");
  if (!expiresAtText || !signature || rest.length > 0) return false;
  const expiresAt = Number(expiresAtText);
  if (!Number.isInteger(expiresAt) || Math.floor(Date.now() / 1000) > expiresAt) return false;
  return signatureMatches(`${videoId}:${expiresAt}`, signature);
}

export type UploadTicket = {
  userId: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt: number;
};

/** Proves that a file in the bucket was uploaded by this user through this app. */
export function createUploadTicket(ticket: Omit<UploadTicket, "expiresAt">): string {
  const payload = Buffer.from(
    JSON.stringify({ ...ticket, expiresAt: Date.now() + 2 * 3600 * 1000 }),
  ).toString("base64url");
  return `${payload}.${sign(`upload:${payload}`)}`;
}

export function readUploadTicket(token: string, userId: string): UploadTicket | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !signatureMatches(`upload:${payload}`, signature)) return null;
  const ticket = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as UploadTicket;
  return ticket.userId === userId && ticket.expiresAt > Date.now() ? ticket : null;
}

// ---------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------

/** Parses a single byte range. Returns null when the header should be ignored. */
function parseRange(
  header: string | null,
  fileSize: number,
): { start: number; end: number } | "unsatisfiable" | null {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end = fileSize - 1;
  if (!match[1]) {
    // "bytes=-500" asks for the last 500 bytes; players use it to find an MP4's index.
    start = Math.max(0, fileSize - Number(match[2]));
  } else {
    start = Number(match[1]);
    if (match[2]) end = Math.min(end, Number(match[2]));
  }
  return start > end || start >= fileSize ? "unsatisfiable" : { start, end };
}

/** Streams a stored video with support for seeking. */
export async function streamVideoFile(
  storageKey: string,
  mimeType: string,
  rangeHeader: string | null,
): Promise<Response> {
  if (isObjectStorageConfigured()) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: presignObjectUrl("GET", objectKey(storageKey), {
          expiresInSec: 3600,
          query: { "response-content-type": mimeType || "video/webm" },
        }),
        "Cache-Control": "private, no-store",
      },
    });
  }

  if (isSupabaseStorageConfigured()) {
    try {
      const signed = await createSupabaseSignedVideoUrl(objectKey(storageKey), 3600);
      return new Response(null, {
        status: 302,
        headers: {
          Location: signed,
          "Cache-Control": "private, no-store",
        },
      });
    } catch {
      return Response.json({ error: "Video file not found in storage" }, { status: 404 });
    }
  }

  const fileSize = await getVideoFileSize(storageKey);
  if (fileSize === null) {
    return Response.json({ error: "Video file not found in storage" }, { status: 404 });
  }
  const range = parseRange(rangeHeader, fileSize);
  if (range === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${fileSize}` },
    });
  }

  // toWeb() respects backpressure, so a slow viewer does not pull the whole file into memory.
  const stream = fs.createReadStream(localPath(storageKey), range ?? {});
  const headers: Record<string, string> = {
    "Accept-Ranges": "bytes",
    "Content-Type": mimeType || "video/webm",
    "Content-Length": String(range ? range.end - range.start + 1 : fileSize),
    "Cache-Control": "private, max-age=3600",
    ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${fileSize}` } : {}),
  };
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream, {
    status: range ? 206 : 200,
    headers,
  });
}
