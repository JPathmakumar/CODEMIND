const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

export async function authRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error("CODEMIND API URL is not configured. Set VITE_API_URL in the frontend deployment environment.");
  const response = await fetch(`${API_URL}/auth${path}`, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const payload = await response.json().catch(() => ({})) as { success?: boolean; message?: string; user?: T };
  if (!response.ok || !payload.success) {
    const error = new Error(payload.message || `Authentication request failed (${response.status}).`);
    Object.assign(error, { status: response.status, code: (payload as { code?: string }).code });
    throw error;
  }
  return (payload.user ?? payload) as T;
}
