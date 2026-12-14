let cachedCsrfToken: string | null = null;

export function getCsrfCookieToken(): string | null {
  if (typeof document === "undefined") return null;
  const cookies = document.cookie.split(";");
  for (const part of cookies) {
    const trimmed = part.trim();
    if (trimmed.startsWith("trustgrid_csrf=")) {
      const value = trimmed.slice("trustgrid_csrf=".length);
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export async function ensureCsrfToken(): Promise<string | null> {
  const fromCookie = getCsrfCookieToken();
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  if (cachedCsrfToken) return cachedCsrfToken;
  try {
    const res = await fetch("/api/csrf", {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { csrfToken?: string } | null;
    if (data?.csrfToken) {
      cachedCsrfToken = data.csrfToken;
      return data.csrfToken;
    }
  } catch {
    return null;
  }
  return getCsrfCookieToken();
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers);

  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const csrf = await ensureCsrfToken();
    if (csrf && !headers.has("x-csrf-token")) {
      headers.set("x-csrf-token", csrf);
    }
  }

  return fetch(input, {
    ...init,
    headers,
    credentials: init.credentials ?? "include",
  });
}

export async function apiUpload(
  input: string | URL,
  body: FormData,
  onProgress: (percentage: number) => void,
): Promise<Response> {
  const csrf = await ensureCsrfToken();
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", input.toString());
    request.withCredentials = true;
    if (csrf) request.setRequestHeader("x-csrf-token", csrf);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    request.onload = () => {
      resolve(
        new Response(request.responseText, {
          status: request.status,
          headers: {
            "Content-Type": request.getResponseHeader("Content-Type") || "application/json",
          },
        }),
      );
    };
    request.onerror = () => reject(new TypeError("Network error while uploading video."));
    request.onabort = () => reject(new DOMException("Video upload was cancelled.", "AbortError"));
    request.send(body);
  });
}
