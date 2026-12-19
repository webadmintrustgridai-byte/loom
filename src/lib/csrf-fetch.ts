/** Sent on window when the server no longer accepts the current session. */
export const SESSION_EXPIRED_EVENT = "trustgrid:session-expired";

export const NETWORK_ERROR = "We could not reach the server. Check your connection and try again.";
const SERVER_ERROR = "Something went wrong on our side. Please try again in a moment.";

let cachedCsrfToken: string | null = null;

function getCsrfCookieToken(): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("trustgrid_csrf=")) {
      const value = trimmed.slice("trustgrid_csrf=".length);
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

async function ensureCsrfToken(): Promise<string | null> {
  // The cookie is checked every time, because signing in from another tab replaces it.
  const fromCookie = getCsrfCookieToken();
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  if (cachedCsrfToken) return cachedCsrfToken;
  try {
    const res = await fetch("/api/csrf", { credentials: "include" });
    if (!res.ok) return null;
    const data = (await res.json()) as { csrfToken?: string };
    cachedCsrfToken = data.csrfToken ?? null;
    return cachedCsrfToken;
  } catch {
    return null;
  }
}

function reportIfSessionExpired(status: number): void {
  if (status === 401) window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== "GET" && method !== "HEAD" && !headers.has("x-csrf-token")) {
    const csrf = await ensureCsrfToken();
    if (csrf) headers.set("x-csrf-token", csrf);
  }
  return fetch(input, { ...init, headers, credentials: init.credentials ?? "include" });
}

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      error: string;
      fieldErrors: Record<string, string>;
      data: Partial<T>;
    };

function readResult<T>(status: number, text: string): ApiResult<T> {
  type Failure = Partial<T> & { error?: string; fieldErrors?: Record<string, string> };
  const body = parseJson(text) as Failure | null;
  if (status >= 200 && status < 300 && body) return { ok: true, status, data: body as T };
  const fallback =
    status === 413
      ? "This file is too large for the server to accept."
      : status === 429
        ? "Too many requests. Please wait a moment and try again."
        : SERVER_ERROR;
  return {
    ok: false,
    status,
    error: body?.error || fallback,
    fieldErrors: body?.fieldErrors ?? {},
    data: body ?? {},
  };
}

/** Null for the host's own error pages, such as "413 Request Entity Too Large". */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const inFlight = new Map<string, Promise<unknown>>();

/** Joins an identical call that is still running, so a double click changes things only once. */
function joinInFlight<T>(key: string, start: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key);
  if (running) return running as Promise<T>;
  const started = start().finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  isSignIn?: boolean;
};

/**
 * Calls the API and always resolves with either data or a message that can be shown as is.
 * A 401 also signals that the session ended, unless the call is itself a sign-in attempt.
 */
export function requestJson<T>(url: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  const method = options.method ?? "GET";
  if (method === "GET") return sendJson<T>(url, options);
  return joinInFlight(JSON.stringify([method, url, options.body]), () => sendJson<T>(url, options));
}

async function sendJson<T>(url: string, options: RequestOptions): Promise<ApiResult<T>> {
  try {
    const response = await apiFetch(url, {
      method: options.method ?? "GET",
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.body === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(options.body),
          }),
    });
    const result = readResult<T>(response.status, await response.text());
    if (!options.isSignIn) reportIfSessionExpired(response.status);
    return result;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { ok: false, status: 0, error: NETWORK_ERROR, fieldErrors: {}, data: {} };
  }
}

const UPLOAD_TIMEOUT_MS = 240_000;
const MAX_UPLOAD_ATTEMPTS = 3;

function isTransientUploadStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/** Sends a file with upload progress, which fetch() cannot report. */
function sendWithProgress(
  method: "POST" | "PUT",
  url: string,
  body: XMLHttpRequestBodyInit,
  headers: Record<string, string>,
  onProgress: (percentage: number) => void,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, url);
    request.timeout = UPLOAD_TIMEOUT_MS;
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => resolve({ status: request.status, text: request.responseText });
    request.onerror = () => reject(new TypeError(NETWORK_ERROR));
    request.ontimeout = () =>
      reject(new TypeError("The upload timed out. Please check your connection and try again."));
    request.onabort = () => reject(new DOMException("Upload cancelled.", "AbortError"));
    request.send(body);
  });
}

type UploadPlan =
  | { mode: "inline" }
  | {
      mode: "direct";
      upload: { url: string; headers: Record<string, string> };
      uploadTicket: string;
    };

/**
 * Submits a video. Where file storage is configured the file goes straight to it, so its size is
 * not limited by the web server; otherwise it is sent along with the form.
 */
export function submitVideo<T>(
  endpoint: string,
  file: File,
  fields: Record<string, string>,
  onProgress: (percentage: number) => void,
): Promise<ApiResult<T>> {
  return joinInFlight(JSON.stringify(["video", endpoint, file.name, file.size]), () =>
    sendVideo<T>(endpoint, file, fields, onProgress),
  );
}

async function sendVideo<T>(
  endpoint: string,
  file: File,
  fields: Record<string, string>,
  onProgress: (percentage: number) => void,
): Promise<ApiResult<T>> {
  for (let attempt = 1; attempt <= MAX_UPLOAD_ATTEMPTS; attempt++) {
    const plan = await requestJson<UploadPlan>("/api/student/uploads", {
      method: "POST",
      body: { fileName: file.name, mimeType: file.type, sizeBytes: file.size },
    });
    if (!plan.ok) {
      if (attempt < MAX_UPLOAD_ATTEMPTS && isTransientUploadStatus(plan.status)) {
        await new Promise((r) => setTimeout(r, 900 * attempt));
        continue;
      }
      return { ...plan, data: {} };
    }

    try {
      if (plan.data.mode === "direct") {
        const { upload, uploadTicket } = plan.data;
        const stored = await sendWithProgress("PUT", upload.url, file, upload.headers, onProgress);
        if (stored.status < 200 || stored.status >= 300) {
          if (attempt < MAX_UPLOAD_ATTEMPTS && isTransientUploadStatus(stored.status)) {
            onProgress(0);
            await new Promise((r) => setTimeout(r, 1000 * attempt));
            continue;
          }
          return {
            ok: false,
            status: stored.status,
            error: "The video could not be uploaded. Please try again.",
            fieldErrors: {},
            data: {},
          };
        }
        return requestJson<T>(endpoint, { method: "POST", body: { ...fields, uploadTicket } });
      }

      const form = new FormData();
      form.append("file", file);
      for (const [name, value] of Object.entries(fields)) form.append(name, value);
      const csrf = await ensureCsrfToken();
      const sent = await sendWithProgress(
        "POST",
        endpoint,
        form,
        csrf ? { "x-csrf-token": csrf } : {},
        onProgress,
      );
      reportIfSessionExpired(sent.status);
      if (sent.status >= 500 && attempt < MAX_UPLOAD_ATTEMPTS) {
        onProgress(0);
        await new Promise((r) => setTimeout(r, 1000 * attempt));
        continue;
      }
      return readResult<T>(sent.status, sent.text);
    } catch {
      if (attempt < MAX_UPLOAD_ATTEMPTS) {
        onProgress(0);
        await new Promise((r) => setTimeout(r, 1000 * attempt));
        continue;
      }
      return { ok: false, status: 0, error: NETWORK_ERROR, fieldErrors: {}, data: {} };
    }
  }

  return { ok: false, status: 0, error: NETWORK_ERROR, fieldErrors: {}, data: {} };
}
