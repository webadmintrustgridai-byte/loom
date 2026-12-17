import crypto from "node:crypto";

/**
 * Minimal client for any S3-compatible bucket (Cloudflare R2, AWS S3, Backblaze B2, MinIO).
 * All access uses short-lived presigned URLs, so the bucket stays private and browsers can
 * upload large videos directly instead of through a size-limited serverless function.
 */

type ObjectStorageConfig = {
  endpoint: URL;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

function getConfig(): ObjectStorageConfig | null {
  const bucket = process.env["S3_BUCKET"]?.trim();
  const accessKeyId = process.env["S3_ACCESS_KEY_ID"]?.trim();
  const secretAccessKey = process.env["S3_SECRET_ACCESS_KEY"]?.trim();
  if (!bucket || !accessKeyId || !secretAccessKey) return null;
  const endpoint = process.env["S3_ENDPOINT"]?.trim();
  const region = process.env["S3_REGION"]?.trim() || (endpoint ? "auto" : "us-east-1");
  return {
    endpoint: new URL(endpoint || `https://s3.${region}.amazonaws.com`),
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
  };
}

export function isObjectStorageConfigured(): boolean {
  return getConfig() !== null;
}

/** Origin the browser must be allowed to reach, or null when videos are stored on disk. */
export function getObjectStorageOrigin(): string | null {
  try {
    return getConfig()?.endpoint.origin ?? null;
  } catch {
    return null;
  }
}

function hmac(key: crypto.BinaryLike, value: string): Buffer {
  return crypto.createHmac("sha256", key).update(value).digest();
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

type PresignOptions = {
  expiresInSec?: number;
  /** Headers the caller must send exactly as signed. */
  headers?: Record<string, string>;
  query?: Record<string, string>;
  now?: Date;
};

/** Creates an AWS Signature Version 4 presigned URL. */
export function presignObjectUrl(
  method: "GET" | "PUT" | "HEAD" | "DELETE",
  key: string,
  options: PresignOptions = {},
): string {
  const config = getConfig();
  if (!config) throw new Error("Object storage is not configured.");

  const timestamp = (options.now ?? new Date()).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const date = timestamp.slice(0, 8);
  const scope = `${date}/${config.region}/s3/aws4_request`;
  const basePath = config.endpoint.pathname.replace(/\/$/, "");
  const objectPath = `${basePath}/${[config.bucket, ...key.split("/")].map(encodeRfc3986).join("/")}`;

  const signedHeaders: Record<string, string> = { host: config.endpoint.host };
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    signedHeaders[name.toLowerCase()] = value.trim();
  }
  const headerNames = Object.keys(signedHeaders).sort();

  const query: Record<string, string> = {
    ...options.query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.accessKeyId}/${scope}`,
    "X-Amz-Date": timestamp,
    "X-Amz-Expires": String(options.expiresInSec ?? 900),
    "X-Amz-SignedHeaders": headerNames.join(";"),
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name]!)}`)
    .join("&");

  const canonicalRequest = [
    method,
    objectPath,
    canonicalQuery,
    ...headerNames.map((name) => `${name}:${signedHeaders[name]}`),
    "",
    headerNames.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    timestamp,
    scope,
    crypto.createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");

  const dateKey = hmac(`AWS4${config.secretAccessKey}`, date);
  const signingKey = hmac(hmac(hmac(dateKey, config.region), "s3"), "aws4_request");
  const signature = hmac(signingKey, stringToSign).toString("hex");

  return `${config.endpoint.origin}${objectPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function request(
  method: "GET" | "PUT" | "HEAD" | "DELETE",
  key: string,
  init: RequestInit = {},
  timeoutMs = 30_000,
): Promise<Response> {
  return fetch(presignObjectUrl(method, key, { expiresInSec: 300 }), {
    ...init,
    method,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Size in bytes, or null when the object does not exist. */
export async function getObjectSize(key: string): Promise<number | null> {
  const response = await request("HEAD", key);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Object storage HEAD failed with HTTP ${response.status}.`);
  return Number(response.headers.get("content-length") ?? 0);
}

export async function readObject(
  key: string,
  range?: { start: number; end: number },
): Promise<Buffer> {
  const response = await request(
    "GET",
    key,
    range ? { headers: { Range: `bytes=${range.start}-${range.end}` } } : {},
    range ? 30_000 : 180_000,
  );
  if (!response.ok) throw new Error(`Object storage GET failed with HTTP ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

export async function writeObject(key: string, data: Buffer, mimeType: string): Promise<void> {
  const response = await request(
    "PUT",
    key,
    { body: new Uint8Array(data), headers: { "Content-Type": mimeType } },
    180_000,
  );
  if (!response.ok) throw new Error(`Object storage PUT failed with HTTP ${response.status}.`);
}

export async function removeObject(key: string): Promise<void> {
  const response = await request("DELETE", key);
  if (!response.ok && response.status !== 404) {
    throw new Error(`Object storage DELETE failed with HTTP ${response.status}.`);
  }
}
