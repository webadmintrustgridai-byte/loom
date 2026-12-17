import { isServerlessRuntime } from "./json-persistence";

export function json(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string> | Headers,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}

export function err(message: string, status = 400, details?: Record<string, unknown>): Response {
  return json({ success: false, error: message, ...details }, status);
}

export function tooManyRequests(message: string, retryAfterSec: number): Response {
  return json({ success: false, error: message }, 429, { "Retry-After": String(retryAfterSec) });
}

/** Error whose message is written for the person using the app and is safe to show them. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "RequestError";
  }
}

const DEFAULT_JSON_LIMIT = 100_000;

/** Reads a JSON object body. Rejects other JSON types and bodies over the limit. */
export async function readJsonObject(
  request: Request,
  maxBytes = DEFAULT_JSON_LIMIT,
): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
    throw new RequestError("The request is too large.", 413);
  }
  const text = await request.text();
  if (text.length > maxBytes) throw new RequestError("The request is too large.", 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new RequestError("Invalid JSON payload.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new RequestError("Invalid JSON payload.");
  }
  return body as Record<string, unknown>;
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Address of this deployment for links shown in the app, WordPress and Google Sheets. */
export function getAppOrigin(request: Request): string {
  const configured = process.env["APPLICATION_BASE_URL"]?.trim();
  return configured ? configured.replace(/\/$/, "") : new URL(request.url).origin;
}

/**
 * Address for links that carry a secret, such as password resets. The Host header is only used
 * where the platform or a loopback address guarantees it; otherwise a forged Host could send a
 * working reset link to another site.
 */
export function getTrustedOrigin(request: Request): string | null {
  if (process.env["APPLICATION_BASE_URL"]?.trim()) return getAppOrigin(request);
  const url = new URL(request.url);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return loopback || isServerlessRuntime() ? url.origin : null;
}

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
