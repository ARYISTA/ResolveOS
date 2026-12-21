/**
 * client.ts — HTTP client and session for Live mode.
 *
 * The access token is held in memory only (never localStorage). The backend also sets an
 * httpOnly refresh cookie on login and rotates it on every /api/auth/refresh call, so
 * concurrent failures must share one refresh: a second call would present a used cookie.
 *
 * Components never call fetch directly; they use the functions in lib/api.
 */

import type { Mode } from "@/lib/schemas";

let _mode: Mode = "mock";
let _baseUrl = "http://localhost:8080";

/** status 0 = the backend could not be reached. */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly traceId?: string;

  constructor(status: number, message: string, opts: { code?: string; traceId?: string } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = opts.code;
    this.traceId = opts.traceId;
  }
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function configureClient(mode: Mode, baseUrl: string): void {
  _mode = mode;
  const next = baseUrl.replace(/\/+$/, "");
  if (next && next !== _baseUrl) {
    _baseUrl = next;
    // A token issued by one backend must not be sent to another.
    endSession();
  }
}

export function getBaseUrl(): string {
  return _baseUrl;
}

export function getMode(): Mode {
  return _mode;
}

// ─── Session (in memory) ──────────────────────────────────────────────────────

export interface Session {
  /** "expired" = signed in earlier, but the refresh token is no longer accepted. */
  status: "signed-out" | "active" | "expired";
  user: string | null;
  /** Changes when a different session starts; stays the same across refresh and re-login. */
  key: number;
}

let _authToken: string | null = null;
let _session: Session = { status: "signed-out", user: null, key: 0 };
/** Changes on login and sign-out, so that a refresh started before either is discarded. */
let _generation = 0;
let _refresh: Promise<string> | null = null;

const _sessionListeners = new Set<() => void>();

function updateSession(token: string | null, session: Session): void {
  _authToken = token;
  _session = session;
  _sessionListeners.forEach((listener) => listener());
}

function endSession(expired = false): void {
  _generation++;
  _refresh = null;
  updateSession(
    null,
    expired
      ? { ..._session, status: "expired" }
      : { status: "signed-out", user: null, key: _session.key + 1 }
  );
}

export function getSession(): Session {
  return _session;
}

export function hasSession(): boolean {
  return _authToken !== null;
}

/** Called whenever the session starts, is refreshed, or ends. */
export function subscribeSession(listener: () => void): () => void {
  _sessionListeners.add(listener);
  return () => {
    _sessionListeners.delete(listener);
  };
}

function notSignedIn(): ApiError {
  return new ApiError(
    401,
    _session.status === "expired"
      ? "Your session has expired. Sign in again."
      : "You are not signed in. Sign in to load live data.",
    { code: "unauthorized" }
  );
}

export async function login(username: string, password: string): Promise<void> {
  const res = await send("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
    credentials: "include", // stores the httpOnly refresh cookie
  });
  if (res.status === 401) {
    throw new ApiError(401, "Incorrect email or password.", { code: "unauthorized" });
  }
  if (!res.ok) throw await toApiError(res);
  const token = await readToken(res);
  const resumed = _session.status !== "signed-out" && _session.user === username;
  _generation++;
  _refresh = null;
  updateSession(token, {
    status: "active",
    user: username,
    key: resumed ? _session.key : _session.key + 1,
  });
}

/**
 * Ends the session in this page. The backend has no logout endpoint, so its refresh cookie
 * stays valid until it expires; this client never uses it again without a new login.
 */
export function logout(): void {
  endSession();
}

async function readToken(res: Response): Promise<string> {
  const data = (await readJson(res)) as { token?: unknown } | null;
  if (typeof data?.token !== "string" || !data.token) {
    throw new ApiError(502, "The backend accepted the sign-in but returned no access token.");
  }
  return data.token;
}

/** Refreshes the access token. Concurrent callers share one request. */
function refreshSession(): Promise<string> {
  if (_refresh) return _refresh;
  const generation = _generation;

  const run = (async () => {
    const res = await send("/api/auth/refresh", { method: "POST", credentials: "include" });
    if (generation !== _generation) throw notSignedIn();
    if (res.status === 401 || res.status === 403) {
      endSession(true);
      throw notSignedIn();
    }
    if (!res.ok) throw await toApiError(res);
    const token = await readToken(res);
    if (generation !== _generation) throw notSignedIn();
    updateSession(token, _session);
    return token;
  })();

  _refresh = run;
  const clear = () => {
    if (_refresh === run) _refresh = null;
  };
  run.then(clear, clear);
  return run;
}

/** True when the JWT's `exp` has passed or is about to. Unreadable tokens count as valid. */
function isExpired(token: string): boolean {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(payload)) as { exp?: unknown };
    return typeof exp === "number" && exp * 1000 <= Date.now() + 10_000;
  } catch {
    return false;
  }
}

/** The access token, refreshed first if it has expired. Throws ApiError 401 without one. */
export async function getFreshToken(): Promise<string> {
  if (!_authToken) throw notSignedIn();
  return isExpired(_authToken) ? refreshSession() : _authToken;
}

// ─── Requests ─────────────────────────────────────────────────────────────────

async function send(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-Request-Id", crypto.randomUUID());
  try {
    return await fetch(`${_baseUrl}${path}`, { ...init, headers });
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new ApiError(0, `Could not reach the backend at ${_baseUrl}.`, { code: "network" });
  }
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(502, "The backend returned a response that is not valid JSON.");
  }
}

const STATUS_TEXT: Record<number, string> = {
  401: "You are not signed in.",
  403: "Your account does not have access to this.",
  404: "Not found.",
  409: "This was changed by someone else. Refresh and try again.",
};

/** Maps the backend's RFC 7807 ProblemDetail (GlobalExceptionHandler) to an ApiError. */
async function toApiError(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await res.text());
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    // Empty or non-JSON body: fall back to the status text below.
  }
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

  const errors = Array.isArray(body.errors)
    ? body.errors.filter((e): e is string => typeof e === "string")
    : [];
  const detail =
    errors.length > 0
      ? errors.join("; ")
      : (text(body.detail) ??
        text(body.title) ??
        STATUS_TEXT[res.status] ??
        `The backend returned HTTP ${res.status}.`);

  return new ApiError(res.status, detail, {
    code: text(body.type)?.split(":").pop(),
    traceId: text(body.traceId),
  });
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  /** JSON value, or FormData for multipart uploads. */
  body?: unknown;
  signal?: AbortSignal;
}

async function authorizedFetch(path: string, options: RequestOptions): Promise<Response> {
  const { method = "GET", body, signal } = options;
  const isForm = body instanceof FormData;
  const attempt = (token: string) =>
    send(path, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(isForm || body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
    });

  const token = await getFreshToken();
  let res = await attempt(token);

  // The backend answers an unaccepted token with an empty 403 (Spring Security's default
  // entry point); a role or tenant refusal is a 403 with a ProblemDetail body.
  const tokenRefused =
    res.status === 401 || (res.status === 403 && (await res.clone().text()) === "");
  if (tokenRefused) {
    if (!_authToken) throw notSignedIn();
    // Another request may have refreshed the token while this one was in flight.
    res = await attempt(_authToken !== token ? _authToken : await refreshSession());
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return (await readJson(await authorizedFetch(path, options))) as T;
}

// ─── Connection health ────────────────────────────────────────────────────────

/** Uses the public health endpoint; sends no credentials to a URL that is only being tested. */
export async function testConnection(
  urlToCheck?: string
): Promise<{ ok: boolean; status: number; message: string }> {
  const targetBase = (urlToCheck || _baseUrl).replace(/\/+$/, "");
  try {
    const res = await fetch(`${targetBase}/actuator/health`, {
      signal: AbortSignal.timeout(5000),
    });
    return res.ok
      ? { ok: true, status: res.status, message: "Connected successfully" }
      : { ok: false, status: res.status, message: `Backend health check returned HTTP ${res.status}.` };
  } catch {
    return { ok: false, status: 0, message: `Could not reach the backend at ${targetBase}.` };
  }
}

/** Fetches a file through a signed URL (the URL itself is the credential). */
export async function fetchSignedFile(path: string): Promise<Blob> {
  const res = await send(path, {});
  if (!res.ok) throw await toApiError(res);
  return res.blob();
}
