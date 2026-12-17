import { createHash } from "node:crypto";
import type { ByteSource } from "../lib/video-container";

const VIDEOS_BUCKET = "loom-videos";
const STATE_BUCKET = "loom-state";
const STORAGE_TIMEOUT_MS = 30_000;

export const SUPABASE_ALLOWED_VIDEO_MIMES = [
  "video/webm",
  "video/mp4",
  "video/quicktime",
  "video/x-msvideo",
  "video/avi",
  "video/msvideo",
  "video/x-matroska",
  "video/ogg",
];

type SupabaseStorageConfig = {
  origin: string;
  serviceRoleKey: string;
};

function getConfig(): SupabaseStorageConfig | null {
  if (
    process.env["NODE_ENV"] === "test" &&
    process.env["LOOM_ENABLE_SUPABASE_STORAGE_IN_TEST"] !== "true"
  ) {
    return null;
  }
  const rawUrl = process.env["SUPABASE_URL"]?.trim();
  const serviceRoleKey = (
    process.env["SUPABASE_SERVICE_ROLE_KEY"] || process.env["SUPABASE_SECRET_KEY"]
  )?.trim();
  if (!rawUrl || !serviceRoleKey) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && process.env["NODE_ENV"] === "production") return null;
    return { origin: parsed.origin, serviceRoleKey };
  } catch {
    return null;
  }
}

export function isSupabaseStorageConfigured(): boolean {
  return getConfig() !== null;
}

export function getSupabaseStorageOrigin(): string | null {
  return getConfig()?.origin ?? null;
}

function authHeaders(cfg: SupabaseStorageConfig, extra?: Record<string, string>): Headers {
  const headers = new Headers({
    apikey: cfg.serviceRoleKey,
    Authorization: `Bearer ${cfg.serviceRoleKey}`,
  });
  for (const [k, v] of Object.entries(extra ?? {})) headers.set(k, v);
  return headers;
}

const verifiedBuckets = new Set<string>();

export async function ensureSupabaseBucket(bucket: string): Promise<void> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  const cacheKey = `${cfg.origin}:${bucket}`;
  if (verifiedBuckets.has(cacheKey)) return;

  const check = await fetch(`${cfg.origin}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
    method: "GET",
    headers: authHeaders(cfg),
    signal: AbortSignal.timeout(10_000),
  });
  if (check.ok) {
    verifiedBuckets.add(cacheKey);
    return;
  }

  const spec =
    bucket === VIDEOS_BUCKET
      ? {
          id: VIDEOS_BUCKET,
          name: VIDEOS_BUCKET,
          public: false,
          allowed_mime_types: SUPABASE_ALLOWED_VIDEO_MIMES,
        }
      : {
          id: STATE_BUCKET,
          name: STATE_BUCKET,
          public: false,
          file_size_limit: 10_485_760,
          allowed_mime_types: ["application/json"],
        };

  const created = await fetch(`${cfg.origin}/storage/v1/bucket`, {
    method: "POST",
    headers: authHeaders(cfg, { "Content-Type": "application/json" }),
    body: JSON.stringify(spec),
    signal: AbortSignal.timeout(10_000),
  });
  if (created.ok || created.status === 409) {
    verifiedBuckets.add(cacheKey);
    return;
  }
  const msg = await created.text().catch(() => "");
  throw new Error(`Could not initialize Supabase bucket '${bucket}' (${created.status}): ${msg}`);
}

export async function checkSupabaseStateBucket(): Promise<boolean> {
  try {
    await ensureSupabaseBucket(STATE_BUCKET);
    return true;
  } catch (error) {
    console.error("[supabase-storage] Health check failed:", error);
    return false;
  }
}

export function resetSupabaseBucketCacheForTests(): void {
  verifiedBuckets.clear();
}

function encodeObjectPath(objectPath: string): string {
  return objectPath.split("/").map(encodeURIComponent).join("/");
}

/* ----------------------------------------------------------- video objects */

export async function createSupabaseDirectVideoUploadUrl(
  objectPath: string,
  mimeType: string,
): Promise<{ url: string; headers: Record<string, string> }> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  await ensureSupabaseBucket(VIDEOS_BUCKET);

  const res = await fetch(
    `${cfg.origin}/storage/v1/object/upload/sign/${VIDEOS_BUCKET}/${encodeObjectPath(objectPath)}`,
    {
      method: "POST",
      headers: authHeaders(cfg, { "Content-Type": "application/json" }),
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(15_000),
    },
  );
  const body = (await res.json().catch(() => ({}))) as { url?: string; message?: string };
  if (!res.ok || typeof body.url !== "string" || !body.url) {
    throw new Error(`Failed to create signed upload URL (${res.status}): ${body.message ?? ""}`);
  }
  const fullUrl = body.url.startsWith("http") ? body.url : `${cfg.origin}/storage/v1${body.url}`;
  return {
    url: fullUrl,
    headers: { "Content-Type": mimeType || "video/webm" },
  };
}

export async function writeSupabaseVideoObject(
  objectPath: string,
  data: Buffer,
  mimeType: string,
): Promise<void> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  await ensureSupabaseBucket(VIDEOS_BUCKET);

  const res = await fetch(
    `${cfg.origin}/storage/v1/object/${VIDEOS_BUCKET}/${encodeObjectPath(objectPath)}`,
    {
      method: "POST",
      headers: authHeaders(cfg, {
        "Content-Type": mimeType || "video/webm",
        "x-upsert": "true",
      }),
      body: new Uint8Array(data),
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!res.ok) {
    throw new Error(`Supabase video upload failed (${res.status}): ${await res.text()}`);
  }
}

export async function getSupabaseVideoObjectSize(objectPath: string): Promise<number | null> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  await ensureSupabaseBucket(VIDEOS_BUCKET);

  const res = await fetch(
    `${cfg.origin}/storage/v1/object/info/${VIDEOS_BUCKET}/${encodeObjectPath(objectPath)}`,
    {
      method: "GET",
      headers: authHeaders(cfg),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) {
    throw new Error(`Supabase object info failed (${res.status}): ${await res.text()}`);
  }
  const info = (await res.json().catch(() => null)) as { size?: unknown } | null;
  const size = Number(info?.size);
  return Number.isFinite(size) ? size : null;
}

export async function readSupabaseVideoObject(
  objectPath: string,
  range?: { start: number; end: number },
): Promise<Buffer> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  const extra: Record<string, string> = {};
  if (range) extra["Range"] = `bytes=${range.start}-${range.end}`;
  const res = await fetch(
    `${cfg.origin}/storage/v1/object/${VIDEOS_BUCKET}/${encodeObjectPath(objectPath)}`,
    {
      method: "GET",
      headers: authHeaders(cfg, extra),
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!res.ok) {
    throw new Error(`Supabase video download failed (${res.status}): ${await res.text()}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export function storedSupabaseVideoSource(objectPath: string, size: number): ByteSource {
  return {
    size,
    read: async (start: number, length: number): Promise<Uint8Array> => {
      const end = Math.min(size, start + length) - 1;
      if (end < start) return new Uint8Array(0);
      return readSupabaseVideoObject(objectPath, { start, end });
    },
  };
}

export async function createSupabaseSignedVideoUrl(
  objectPath: string,
  expiresInSec = 3600,
): Promise<string> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  const res = await fetch(
    `${cfg.origin}/storage/v1/object/sign/${VIDEOS_BUCKET}/${encodeObjectPath(objectPath)}`,
    {
      method: "POST",
      headers: authHeaders(cfg, { "Content-Type": "application/json" }),
      body: JSON.stringify({ expiresIn: expiresInSec }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  const body = (await res.json().catch(() => ({}))) as { signedURL?: string; message?: string };
  if (!res.ok || typeof body.signedURL !== "string" || !body.signedURL) {
    throw new Error(`Failed to sign playback URL (${res.status}): ${body.message ?? ""}`);
  }
  return body.signedURL.startsWith("http")
    ? body.signedURL
    : `${cfg.origin}/storage/v1${body.signedURL}`;
}

export async function deleteSupabaseVideoObject(objectPath: string): Promise<void> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  const res = await fetch(`${cfg.origin}/storage/v1/object/${VIDEOS_BUCKET}`, {
    method: "DELETE",
    headers: authHeaders(cfg, { "Content-Type": "application/json" }),
    body: JSON.stringify({ prefixes: [objectPath] }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Supabase video delete failed (${res.status}): ${await res.text()}`);
  }
}

/* ----------------------------------------------------- state JSON objects */

export type SupabaseListedObject = {
  name: string;
  id: string | null;
  updated_at?: string;
  metadata?: { eTag?: string; size?: number } | null;
};

export function encodeStateObjectId(recordId: string): string {
  const b64 = Buffer.from(recordId, "utf8").toString("base64url");
  // Keep names bounded & unambiguous; fall back only if extremely long id.
  if (b64.length <= 200) return `${b64}.json`;
  return `h_${createHash("sha256").update(recordId).digest("hex")}.json`;
}

export function decodeStateObjectId(fileName: string): string | null {
  if (!fileName.endsWith(".json") || fileName.startsWith("h_")) return null;
  try {
    return Buffer.from(fileName.slice(0, -5), "base64url").toString("utf8");
  } catch {
    return null;
  }
}

export async function listSupabaseStateObjects(collection: string): Promise<SupabaseListedObject[]> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  await ensureSupabaseBucket(STATE_BUCKET);

  const all: SupabaseListedObject[] = [];
  let offset = 0;
  const limit = 1000;
  while (true) {
    const res = await fetch(`${cfg.origin}/storage/v1/object/list/${STATE_BUCKET}`, {
      method: "POST",
      headers: authHeaders(cfg, { "Content-Type": "application/json" }),
      body: JSON.stringify({ prefix: `${collection}/`, limit, offset }),
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Failed to list Supabase state '${collection}' (${res.status})`);
    }
    const page = (await res.json()) as SupabaseListedObject[];
    if (!Array.isArray(page) || page.length === 0) break;
    for (const item of page) {
      if (item.name && item.name.endsWith(".json")) all.push(item);
    }
    if (page.length < limit) break;
    offset += limit;
  }
  return all;
}

export async function readSupabaseStateObject(objectPath: string): Promise<string | null> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  const res = await fetch(
    `${cfg.origin}/storage/v1/object/${STATE_BUCKET}/${encodeObjectPath(objectPath)}`,
    {
      method: "GET",
      headers: authHeaders(cfg),
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    },
  );
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) {
    throw new Error(`Failed to read Supabase state '${objectPath}' (${res.status})`);
  }
  return res.text();
}

export async function writeSupabaseStateObject(objectPath: string, jsonText: string): Promise<void> {
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  await ensureSupabaseBucket(STATE_BUCKET);
  const res = await fetch(
    `${cfg.origin}/storage/v1/object/${STATE_BUCKET}/${encodeObjectPath(objectPath)}`,
    {
      method: "POST",
      headers: authHeaders(cfg, {
        "Content-Type": "application/json",
        "x-upsert": "true",
      }),
      body: jsonText,
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to write Supabase state '${objectPath}' (${res.status}): ${await res.text()}`);
  }
}

export async function deleteSupabaseStateObjects(objectPaths: string[]): Promise<void> {
  if (objectPaths.length === 0) return;
  const cfg = getConfig();
  if (!cfg) throw new Error("Supabase Storage is not configured.");
  await ensureSupabaseBucket(STATE_BUCKET);
  const res = await fetch(`${cfg.origin}/storage/v1/object/${STATE_BUCKET}`, {
    method: "DELETE",
    headers: authHeaders(cfg, { "Content-Type": "application/json" }),
    body: JSON.stringify({ prefixes: objectPaths }),
    signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to delete Supabase state (${res.status}): ${await res.text()}`);
  }
}
