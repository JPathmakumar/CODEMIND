export type ApiEnvelope<T extends object = Record<string, unknown>> = { success: true } & T;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function createApiClient(
  baseUrl: string,
  mobileOrigin: string,
  fetcher: typeof fetch = globalThis.fetch,
  getSessionToken: () => Promise<string | null> = async () => null,
) {
  const base = baseUrl.replace(/\/+$/, "");

  return {
    async request<T extends object = Record<string, unknown>>(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<ApiEnvelope<T>> {
      const headers = new Headers(init.headers);
      headers.set("Content-Type", "application/json");
      headers.set("Origin", mobileOrigin);
      const sessionToken = await getSessionToken();
      if (sessionToken) headers.set("Authorization", `Bearer ${sessionToken}`);

      let response: Response;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      if (init.signal) {
        if (init.signal.aborted) controller.abort();
        else init.signal.addEventListener("abort", () => controller.abort(), { once: true });
      }
      try {
        response = await fetcher(`${base}${path.startsWith("/") ? path : `/${path}`}`, {
          ...init,
          signal: controller.signal,
          credentials: "include",
          headers,
        });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw new ApiError(`The CODEMIND API request timed out after ${Math.round(timeoutMs / 1000)} seconds at ${base}.`, 408);
        }
        throw new ApiError(`Could not reach the CODEMIND API at ${base}. Check the API URL and network connection.`, 0);
      } finally {
        clearTimeout(timeout);
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new ApiError(`The CODEMIND API returned an unreadable response (${response.status}).`, response.status);
      }

      const success = isRecord(payload) && payload.success === true;
      if (!response.ok || !success) {
        const message = isRecord(payload) && typeof payload.message === "string"
          ? payload.message
          : `The CODEMIND API request failed (${response.status}).`;
        const code = isRecord(payload) && typeof payload.code === "string" ? payload.code : undefined;
        throw new ApiError(message, response.status, code);
      }

      return payload as ApiEnvelope<T>;
    },
  };
}
