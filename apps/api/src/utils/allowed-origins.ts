export interface ApiOriginEnvironment {
  WEB_ORIGIN?: string;
  MOBILE_ORIGIN?: string;
  NETLIFY_SITE_URL?: string;
  URL?: string;
}

export function createAllowedOrigins(environment: ApiOriginEnvironment = process.env) {
  return new Set([
    "http://localhost:5173",
    "http://localhost:5174",
    "codemind://app",
    environment.WEB_ORIGIN,
    environment.MOBILE_ORIGIN,
    environment.NETLIFY_SITE_URL,
    environment.URL,
  ].filter((value): value is string => Boolean(value)).map((value) => value.replace(/\/$/, "")));
}
