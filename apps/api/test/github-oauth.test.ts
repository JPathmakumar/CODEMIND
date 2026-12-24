import { test } from "node:test";
import assert from "node:assert/strict";
import { createGitHubOAuthState, decryptGitHubToken, encryptGitHubToken, exchangeGitHubCode, getGitHubIdentity, verifyGitHubOAuthState } from "../src/services/github/github-oauth.service.js";
import { safeAuthenticatedPath } from "../src/services/auth-redirect.service.js";

test("GitHub OAuth state is signed, expiring, and bound to intent, user, and safe return path", () => {
  const previousSecret = process.env.GITHUB_OAUTH_STATE_SECRET;
  process.env.GITHUB_OAUTH_STATE_SECRET = "a-test-state-secret-that-is-at-least-32-bytes-long";
  try {
    const state = createGitHubOAuthState("link", "user-a");
    assert.equal(verifyGitHubOAuthState(state)?.userId, "user-a");
    assert.equal(verifyGitHubOAuthState(`${state}x`), null);
    assert.equal(verifyGitHubOAuthState("broken"), null);
    assert.throws(() => createGitHubOAuthState("link"));
    const mobileState = createGitHubOAuthState("link", "user-a", undefined, {
      client: "mobile",
      redirectTo: "codemind:///github/connected",
    });
    assert.equal(verifyGitHubOAuthState(mobileState)?.client, "mobile");
    assert.equal(verifyGitHubOAuthState(mobileState)?.redirectTo, "codemind:///github/connected");
    assert.throws(() => createGitHubOAuthState("link", "user-a", undefined, {
      client: "mobile",
      redirectTo: "https://attacker.example/callback",
    }));
    const loginState = createGitHubOAuthState("login", undefined, "/ide?file=src%2Fapp.ts#editor");
    assert.equal(verifyGitHubOAuthState(loginState)?.returnTo, "/ide?file=src%2Fapp.ts#editor");
    assert.equal(verifyGitHubOAuthState(createGitHubOAuthState("login", undefined, "//example.com"))?.returnTo, undefined);
    assert.equal(safeAuthenticatedPath("/"), undefined);
    assert.equal(safeAuthenticatedPath("/login?next=/ide"), undefined);
    assert.equal(safeAuthenticatedPath("//example.com"), undefined);
    assert.equal(safeAuthenticatedPath("/\\example.com"), undefined);
    assert.equal(safeAuthenticatedPath("/ide?file=src%2Fapp.ts#editor"), "/ide?file=src%2Fapp.ts#editor");
  } finally {
    if (previousSecret === undefined) delete process.env.GITHUB_OAUTH_STATE_SECRET;
    else process.env.GITHUB_OAUTH_STATE_SECRET = previousSecret;
  }
});

test("GitHub access tokens are encrypted and authenticated at rest", () => {
  const previousSecret = process.env.GITHUB_OAUTH_STATE_SECRET;
  process.env.GITHUB_OAUTH_STATE_SECRET = "a-test-state-secret-that-is-at-least-32-bytes-long";
  try {
    const token = "gho_test_access_token_never_returned_to_client";
    const encrypted = encryptGitHubToken(token);
    assert.notEqual(encrypted.accessTokenCiphertext, Buffer.from(token).toString("base64url"));
    assert.equal(decryptGitHubToken(encrypted), token);
    assert.throws(() => decryptGitHubToken({ ...encrypted, accessTokenCiphertext: "tampered" }));
  } finally {
    if (previousSecret === undefined) delete process.env.GITHUB_OAUTH_STATE_SECRET;
    else process.env.GITHUB_OAUTH_STATE_SECRET = previousSecret;
  }
});

test("GitHub authorization code exchange and identity lookup stay on the server", async () => {
  const names = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_CALLBACK_URL"] as const;
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  process.env.GITHUB_CLIENT_ID = "server-client-id";
  process.env.GITHUB_CLIENT_SECRET = "server-client-secret";
  process.env.GITHUB_CALLBACK_URL = "https://api.example.test/api/auth/github/callback";
  const seen: Array<{ url: string; body: unknown; authorization: string | null }> = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined, authorization: headers.get("authorization") });
    if (url === "https://github.com/login/oauth/access_token") return new Response(JSON.stringify({ access_token: "gho-server-only-token", token_type: "bearer" }), { status: 200 });
    if (url === "https://api.github.com/user") return new Response(JSON.stringify({ id: 998877, login: "code-mind-user", email: null }), { status: 200 });
    if (url === "https://api.github.com/user/emails") return new Response(JSON.stringify([{ email: "person@example.test", primary: true, verified: true }]), { status: 200 });
    throw new Error(`Unexpected request ${url}`);
  };
  try {
    const accessToken = await exchangeGitHubCode("one-time-code");
    assert.equal(accessToken, "gho-server-only-token");
    assert.deepEqual(seen[0].body, { client_id: "server-client-id", client_secret: "server-client-secret", code: "one-time-code", redirect_uri: "https://api.example.test/api/auth/github/callback" });
    assert.equal(seen.some((request) => request.url.includes("client_secret") || request.url.includes("gho-server-only-token")), false);
    const identity = await getGitHubIdentity(accessToken);
    assert.deepEqual(identity, { id: 998877, login: "code-mind-user", email: "person@example.test", verifiedEmail: "person@example.test" });
    assert.equal(seen.filter((request) => request.url.startsWith("https://api.github.com/")).every((request) => request.authorization === "Bearer gho-server-only-token"), true);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
