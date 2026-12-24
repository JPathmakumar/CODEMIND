import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { safeAuthenticatedPath } from "../auth-redirect.service.js";

export type GitHubOAuthIntent = "login" | "link";
export interface GitHubOAuthState {
  intent: GitHubOAuthIntent;
  expiresAt: number;
  userId?: string;
  returnTo?: string;
  client?: "mobile";
  redirectTo?: string;
  nonce: string;
}
export interface GitHubIdentity { id: number; login: string; email: string; verifiedEmail: string }

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function oauthSecret() {
  const secret = required("GITHUB_OAUTH_STATE_SECRET");
  if (Buffer.byteLength(secret, "utf8") < 32) throw new Error("GITHUB_OAUTH_STATE_SECRET must contain at least 32 bytes.");
  return secret;
}

export function githubCallbackUrl() {
  const raw = required("GITHUB_CALLBACK_URL");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("GITHUB_CALLBACK_URL must be an absolute URL."); }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && local && url.protocol === "http:")) ||
    url.username || url.password || url.search || url.hash) {
    throw new Error("GITHUB_CALLBACK_URL must be a secure callback URL without credentials, query, or fragment.");
  }
  return url.toString();
}

export function mobileGitHubRedirectUrl() {
  const raw = process.env.MOBILE_GITHUB_REDIRECT_URI?.trim() || "codemind:///github/connected";
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("MOBILE_GITHUB_REDIRECT_URI must be an absolute app URL."); }
  if (url.protocol !== "codemind:" || url.username || url.password || url.search || url.hash || !url.pathname.startsWith("/")) {
    throw new Error("MOBILE_GITHUB_REDIRECT_URI must be a CODEMIND app link without credentials, query, or fragment.");
  }
  return url.toString();
}

export function createGitHubOAuthState(
  intent: GitHubOAuthIntent,
  userId?: string,
  returnTo?: string,
  options?: { client: "mobile"; redirectTo: string },
) {
  if (intent === "link" && !userId) throw new Error("An authenticated user is required to link GitHub.");
  if (options && (intent !== "link" || options.redirectTo !== mobileGitHubRedirectUrl())) {
    throw new Error("Mobile GitHub linking requires the configured app redirect.");
  }
  const payload: GitHubOAuthState = {
    intent,
    userId,
    returnTo: intent === "login" ? safeAuthenticatedPath(returnTo) : undefined,
    ...(options ? { client: options.client, redirectTo: options.redirectTo } : {}),
    expiresAt: Date.now() + 10 * 60 * 1000,
    nonce: randomBytes(32).toString("base64url"),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", oauthSecret()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifyGitHubOAuthState(state: string): GitHubOAuthState | null {
  const [encoded, provided, extra] = state.split(".");
  if (!encoded || !provided || extra) return null;
  const expected = createHmac("sha256", oauthSecret()).update(encoded).digest();
  let supplied: Buffer;
  try { supplied = Buffer.from(provided, "base64url"); } catch { return null; }
  if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as GitHubOAuthState;
    if (!payload || !["login", "link"].includes(payload.intent) || typeof payload.expiresAt !== "number" || payload.expiresAt <= Date.now() ||
      typeof payload.nonce !== "string" || !/^[A-Za-z0-9_-]{40,}$/.test(payload.nonce) ||
      (payload.intent === "link" && typeof payload.userId !== "string") ||
      (payload.client !== undefined && payload.client !== "mobile") ||
      (payload.client === "mobile" && (payload.intent !== "link" || payload.redirectTo !== mobileGitHubRedirectUrl())) ||
      (payload.client === undefined && payload.redirectTo !== undefined) ||
      (payload.returnTo !== undefined && safeAuthenticatedPath(payload.returnTo) !== payload.returnTo)) return null;
    return payload;
  } catch { return null; }
}

export function createGitHubAuthorizationUrl(state: string) {
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", required("GITHUB_CLIENT_ID"));
  url.searchParams.set("redirect_uri", githubCallbackUrl());
  url.searchParams.set("scope", "repo read:user user:email");
  url.searchParams.set("state", state);
  return url.toString();
}

export function encryptGitHubToken(token: string) {
  const key = createHmac("sha256", oauthSecret()).update("codemind-github-token-encryption-v1").digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return { accessTokenCiphertext: ciphertext.toString("base64url"), accessTokenIv: iv.toString("base64url"), accessTokenAuthTag: cipher.getAuthTag().toString("base64url") };
}

export function decryptGitHubToken(connection: { accessTokenCiphertext: string; accessTokenIv: string; accessTokenAuthTag: string }) {
  const key = createHmac("sha256", oauthSecret()).update("codemind-github-token-encryption-v1").digest();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(connection.accessTokenIv, "base64url"));
  decipher.setAuthTag(Buffer.from(connection.accessTokenAuthTag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(connection.accessTokenCiphertext, "base64url")), decipher.final()]).toString("utf8");
}

export async function exchangeGitHubCode(code: string) {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: required("GITHUB_CLIENT_ID"), client_secret: required("GITHUB_CLIENT_SECRET"), code, redirect_uri: githubCallbackUrl() }),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json() as { access_token?: string; token_type?: string; error?: string };
  if (!response.ok || payload.error || !payload.access_token || payload.token_type?.toLowerCase() !== "bearer") throw new Error("GitHub authorization could not be completed.");
  return payload.access_token;
}

export async function revokeGitHubToken(token: string) {
  const clientId = required("GITHUB_CLIENT_ID");
  const clientSecret = required("GITHUB_CLIENT_SECRET");
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch(`https://api.github.com/applications/${encodeURIComponent(clientId)}/token`, {
    method: "DELETE",
    headers: { Accept: "application/vnd.github+json", Authorization: `Basic ${credentials}`, "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "CODEMIND" },
    body: JSON.stringify({ access_token: token }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok && response.status !== 404) throw new Error("GitHub did not confirm token revocation.");
}

export async function getGitHubIdentity(token: string): Promise<GitHubIdentity> {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "CODEMIND" };
  const [userResponse, emailResponse] = await Promise.all([
    fetch("https://api.github.com/user", { headers, signal: AbortSignal.timeout(15000) }),
    fetch("https://api.github.com/user/emails", { headers, signal: AbortSignal.timeout(15000) }),
  ]);
  if (!userResponse.ok || !emailResponse.ok) throw new Error("Unable to retrieve the authenticated GitHub identity.");
  const user = await userResponse.json() as { id?: number; login?: string; email?: string | null };
  const emails = await emailResponse.json() as Array<{ email?: string; primary?: boolean; verified?: boolean }>;
  const verifiedEmail = emails.find((entry) => entry.verified && entry.primary)?.email ?? emails.find((entry) => entry.verified)?.email ?? null;
  if (!Number.isSafeInteger(user.id) || !user.id || !user.login || user.login.length > 39 || !/^[A-Za-z0-9-]+$/.test(user.login) || !verifiedEmail) {
    throw new Error("A verified email address is required on the GitHub account to create a CODEMIND account.");
  }
  return { id: user.id, login: user.login, email: verifiedEmail.toLowerCase(), verifiedEmail };
}
