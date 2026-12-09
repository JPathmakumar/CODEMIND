import { getVersion } from "../version.js";
import { ApiError, NetworkError } from "../util/errors.js";

export interface ApiClientOptions {
  apiUrl: string;
  origin: string;
  sessionToken?: string;
  timeoutMs?: number;
  userAgent?: string;
}

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

export interface SessionCookie {
  token: string;
  expiresAt?: string;
}

const SESSION_COOKIE = "codemind_session";
const DEFAULT_TIMEOUT_MS = 30_000;

function parseSetCookieExpiry(cookie: string): string | undefined {
  const maxAge = /(?:^|;)\s*Max-Age=(\d+)/i.exec(cookie);
  if (maxAge && maxAge[1]) {
    return new Date(Date.now() + Number(maxAge[1]) * 1000).toISOString();
  }
  const expires = /(?:^|;)\s*Expires=([^;]+)/i.exec(cookie);
  if (expires && expires[1]) {
    const date = new Date(expires[1]);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return undefined;
}

function collectSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === "function") {
    return withGetSetCookie.getSetCookie();
  }
  const combined = headers.get("set-cookie");
  if (!combined) return [];
  return combined.split(/,(?=\s*[^;,]+=)/g);
}

export function readSessionCookie(headers: Headers, name = SESSION_COOKIE): SessionCookie | null {
  for (const cookie of collectSetCookies(headers)) {
    const trimmed = cookie.trim();
    const prefix = `${name}=`;
    if (!trimmed.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    const value = trimmed.slice(prefix.length).split(";")[0]?.trim();
    if (!value) continue;
    return { token: value, expiresAt: parseSetCookieExpiry(trimmed) };
  }
  return null;
}

export class ApiClient {
  readonly apiUrl: string;
  readonly origin: string;
  readonly timeoutMs: number;
  private readonly userAgent: string;
  private sessionToken?: string;

  constructor(options: ApiClientOptions) {
    this.apiUrl = options.apiUrl.replace(/\/+$/, "");
    this.origin = options.origin;
    this.sessionToken = options.sessionToken;
    this.timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
    this.userAgent = options.userAgent ?? `codemind-cli/${getVersion()} (node/${process.version})`;
  }

  get hasSession(): boolean {
    return Boolean(this.sessionToken);
  }

  get session(): string | undefined {
    return this.sessionToken;
  }

  setSessionToken(token: string | undefined): void {
    this.sessionToken = token;
  }

  buildUrl(path: string, query?: RequestOptions["query"]): string {
    const base = this.apiUrl.endsWith("/") ? this.apiUrl : `${this.apiUrl}/`;
    const relative = path.replace(/^\/+/, "");
    const url = new URL(relative, base);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        url.searchParams.set(key, String(value));
      }
    }
    return url.toString();
  }

  async send(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const url = this.buildUrl(path, options.query);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": this.userAgent,
      Origin: this.origin,
      ...options.headers,
    };
    if (this.sessionToken) headers.Cookie = `${SESSION_COOKIE}=${this.sessionToken}`;
    let body: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      return await fetch(url, { method, headers, body, signal: controller.signal });
    } catch (error) {
      if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
        throw new NetworkError(`Request to ${url} timed out after ${Math.round(timeoutMs / 1000)}s.`, error);
      }
      throw new NetworkError(
        `Unable to reach the CODEMIND API at ${this.apiUrl}.`,
        error,
      );
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async parse<T>(response: Response): Promise<T> {
    const text = await response.text();
    let payload: unknown = {};
    if (text.trim()) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { message: text.trim().slice(0, 2000) };
      }
    }
    const envelope = (payload && typeof payload === "object" ? payload : {}) as {
      success?: boolean;
      message?: string;
      code?: string;
    };
    if (!response.ok || envelope.success === false) {
      const message = envelope.message || `CODEMIND API request failed (${response.status} ${response.statusText}).`;
      throw new ApiError(message, {
        status: response.status,
        code: envelope.code,
        details: payload,
      });
    }
    return payload as T;
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const response = await this.send(method, path, options);
    return this.parse<T>(response);
  }

  async get<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return this.request<T>("GET", path, options);
  }

  async post<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.request<T>("POST", path, { ...options, body });
  }

  async patch<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.request<T>("PATCH", path, { ...options, body });
  }

  async put<T>(path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    return this.request<T>("PUT", path, { ...options, body });
  }

  async delete<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return this.request<T>("DELETE", path, options);
  }
}
