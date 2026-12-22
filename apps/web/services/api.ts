import { apiEvents } from "@/lib/apiEvents";
import { clearDriverLegsCache } from "@/lib/pwa";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

// A stalled API request must surface an error instead of leaving a button on
// "Saving…" forever. The backend cancels stuck queries at 30 s, so 45 s here is
// a second guard for a connection that stops answering altogether.
const REQUEST_TIMEOUT_MS = 45000;

// Global fetch wrapper: cookie-based auth, silent token refresh, and a single
// 401 → login redirect. Every screen calls raw fetch, so this is the one place
// that guarantees an expired session never leaves stale data on the page.
const REFRESH_URL = `${API_URL}/auth/refresh`;
const origFetch = typeof window !== "undefined" ? window.fetch.bind(window) : null;
let refreshPromise: Promise<boolean> | null = null;

function isAuthEndpoint(url: string) {
  return url.includes("/auth/login") || url.includes("/auth/refresh") || url.includes("/auth/logout");
}

function redirectToLogin() {
  if (typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/login")) return;
  try {
    localStorage.removeItem("seum_user");
    localStorage.removeItem("seum_access_token");
    clearDriverLegsCache();
  } catch {
    /* storage unavailable */
  }
  window.location.href = "/login";
}

async function refreshSession(): Promise<boolean> {
  if (!origFetch) return false;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await origFetch(REFRESH_URL, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

function normalizeInit(init?: RequestInit): RequestInit {
  const next: RequestInit = { ...(init || {}), credentials: "include" };
  const headers = new Headers(next.headers as HeadersInit | undefined);
  const auth = headers.get("Authorization") || headers.get("authorization");
  if (auth && (auth.includes("null") || auth.includes("undefined"))) {
    headers.delete("Authorization");
    headers.delete("authorization");
  }
  next.headers = headers;
  return next;
}

if (origFetch) {
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const normalized = normalizeInit(init);
    const exec = () => origFetch(input instanceof Request ? input.clone() : input, normalized);

    const res = await exec();
    if (res.status !== 401 || isAuthEndpoint(url) || !url.startsWith(API_URL)) return res;

    if (await refreshSession()) {
      return exec();
    }
    redirectToLogin();
    return res;
  };
}

interface ApiOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

async function request<T = unknown>(endpoint: string, options: ApiOptions = {}): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers: Record<string, string> = {
    // Multipart bodies must keep the browser-generated boundary header.
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...options.headers,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${endpoint}`, {
      method: options.method || "GET",
      headers,
      credentials: "include",
      signal: controller.signal,
      body: options.body ? (isFormData ? (options.body as FormData) : JSON.stringify(options.body)) : undefined,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      throw new ApiError("The request timed out. Please try again.", [], 408);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401) {
    localStorage.removeItem("seum_user");
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
    throw new ApiError("Session expired. Please log in again.", [], 401);
  }

  const data = await res.json();

  if (!data.success) {
    const errMsg = data.error?.message || data.message || "Request failed";
    apiEvents.emitError({ message: errMsg, status: res.status, details: data.error?.details || data.errors });
    throw new ApiError(
      errMsg,
      data.error?.details || data.errors,
      res.status
    );
  }

  return data.data as T;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public details?: unknown[],
    public status?: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function download(endpoint: string, fallbackName: string): Promise<void> {
  const res = await fetch(`${API_URL}${endpoint}`, { credentials: "include" });
  if (res.status === 401) {
    localStorage.removeItem("seum_user");
    if (typeof window !== "undefined") window.location.href = "/login";
    throw new ApiError("Session expired. Please log in again.", [], 401);
  }
  if (!res.ok) {
    throw new ApiError("Download failed", [], res.status);
  }
  const blob = await res.blob();
  const disposition = res.headers?.get?.("content-disposition") || "";
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match?.[1] || fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const api = {
  get: <T>(endpoint: string) => request<T>(endpoint),
  post: <T>(endpoint: string, body: unknown) => request<T>(endpoint, { method: "POST", body }),
  put: <T>(endpoint: string, body: unknown) => request<T>(endpoint, { method: "PUT", body }),
  patch: <T>(endpoint: string, body: unknown) => request<T>(endpoint, { method: "PATCH", body }),
  delete: <T>(endpoint: string) => request<T>(endpoint, { method: "DELETE" }),
  upload: <T>(endpoint: string, body: FormData) => request<T>(endpoint, { method: "POST", body }),
  download,
};

export { API_URL };

/**
 * Uploaded files are stored as `/uploads/<file>` paths and served by the
 * authenticated API origin, not by the web app. Resolve them against the API
 * origin so images and links hit the endpoint that checks the session cookie.
 */
export function uploadUrl(url?: string | null): string {
  if (!url) return "";
  if (/^(?:https?:)?\/\//i.test(url) || url.startsWith("blob:") || url.startsWith("data:")) return url;
  if (url.startsWith("/uploads/")) {
    const origin = API_URL.replace(/\/api\/v1\/?$/, "").replace(/\/$/, "");
    return `${origin}${url}`;
  }
  return url;
}
