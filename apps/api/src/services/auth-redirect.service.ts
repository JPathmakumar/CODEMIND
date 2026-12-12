const AUTHENTICATION_PATHS = new Set([
  "/",
  "/login",
  "/signup",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
]);

export function safeAuthenticatedPath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return undefined;
  try {
    const url = new URL(value, "https://codemind.invalid");
    if (url.origin !== "https://codemind.invalid" || AUTHENTICATION_PATHS.has(url.pathname)) return undefined;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return undefined;
  }
}
