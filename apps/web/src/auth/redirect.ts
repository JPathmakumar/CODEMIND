const AUTHENTICATION_PATHS = new Set([
  "/",
  "/login",
  "/signup",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
]);

export function authenticatedDestination(value: string | null | undefined, origin = "http://localhost"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/dashboard";
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || AUTHENTICATION_PATHS.has(url.pathname)) return "/dashboard";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/dashboard";
  }
}
