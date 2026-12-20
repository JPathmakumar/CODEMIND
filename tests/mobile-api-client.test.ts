import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, createApiClient } from "../apps/mobile/src/api/client.js";

test("mobile API client sends the configured origin and includes native fetch credentials", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const client = createApiClient("https://api.example.test/api/", "codemind://app", async (input, init) => {
    requestUrl = String(input);
    requestInit = init;
    return new Response(JSON.stringify({ success: true, user: { id: "u-1" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  const response = await client.request<{ id: string }>("auth/me");

  assert.equal(requestUrl, "https://api.example.test/api/auth/me");
  assert.equal(response.user?.id, "u-1");
  assert.equal(requestInit?.credentials, "include");
  assert.equal(new Headers(requestInit?.headers).get("origin"), "codemind://app");
});

test("mobile API client attaches its secure session token without logging or rewriting the token", async () => {
  let requestInit: RequestInit | undefined;
  const sessionToken = "A".repeat(43);
  const client = createApiClient(
    "https://api.example.test/api",
    "codemind://app",
    async (_input, init) => {
      requestInit = init;
      return new Response(JSON.stringify({ success: true, user: { id: "u-1" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    async () => sessionToken,
  );

  await client.request("/auth/me");

  assert.equal(new Headers(requestInit?.headers).get("authorization"), `Bearer ${sessionToken}`);
});

test("mobile API client surfaces API error messages and codes", async () => {
  const client = createApiClient("https://api.example.test/api", "codemind://app", async () =>
    new Response(JSON.stringify({ success: false, code: "EMAIL_NOT_VERIFIED", message: "Verify your email." }), {
      status: 403,
      headers: { "content-type": "application/json" },
    }));

  await assert.rejects(
    client.request("/auth/login"),
    (error: unknown) => error instanceof ApiError
      && error.status === 403
      && error.code === "EMAIL_NOT_VERIFIED"
      && error.message === "Verify your email.",
  );
});
