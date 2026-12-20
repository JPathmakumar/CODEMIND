import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../src/services/password.service.js";

const testDatabaseUrl = process.env.CODEMIND_TEST_DATABASE_URL;

test("account settings enforce ownership, persist preferences, hide secrets, and export safe data", {
  skip: !testDatabaseUrl && "Set CODEMIND_TEST_DATABASE_URL to a dedicated migrated test database.",
}, async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = testDatabaseUrl!;
  const { prisma } = await import("../src/lib/prisma.js");
  const { app } = await import("../src/app.js");
  const { hashToken } = await import("../src/auth.js");
  const originalFetch = globalThis.fetch;
  const suffix = randomUUID();
  const userAId = randomUUID();
  const userBId = randomUUID();
  const sessionA = `session-a-${randomUUID()}`;
  const sessionB = `session-b-${randomUUID()}`;
  const password = "account-settings-test-password";
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api`;
  try {
    await prisma.user.createMany({ data: [
      { id: userAId, email: `settings-a-${suffix}@example.test`, passwordHash: await hashPassword(password), emailVerifiedAt: new Date() },
      { id: userBId, email: `settings-b-${suffix}@example.test`, passwordHash: await hashPassword(password), emailVerifiedAt: new Date() },
    ] });
    await prisma.session.createMany({ data: [
      { tokenHash: hashToken(sessionA), userId: userAId, expiresAt: new Date(Date.now() + 60_000) },
      { tokenHash: hashToken(sessionB), userId: userBId, expiresAt: new Date(Date.now() + 60_000) },
    ] });
    await prisma.iDEWorkspace.create({ data: {
      ownerId: userAId,
      name: "Settings export workspace",
      files: { "src/index.ts": "export const value = 1;", ".env": "MUST_NOT_EXPORT=secret", ".env.example": "SAFE_TEMPLATE=true" },
    } });
    await prisma.accountSettings.create({ data: {
      userId: userAId,
      aiProvider: "gemini",
      aiModel: "gemini-test",
      geminiApiKeyCiphertext: "opaque-ciphertext",
      geminiApiKeyIv: "opaque-iv",
      geminiApiKeyAuthTag: "opaque-tag",
    } });

    const request = (path: string, token: string, init?: RequestInit) => fetch(`${base}${path}`, {
      ...init,
      headers: { cookie: `codemind_session=${token}`, ...(init?.headers ?? {}) },
    });
    const profileUpdate = await request("/settings/profile", sessionA, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "A Settings User", username: `settings_${suffix.slice(0, 10)}`, avatarUrl: null, bio: "Private to this account." }),
    });
    assert.equal(profileUpdate.status, 200);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userAId } })).displayName, "A Settings User");
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userBId } })).displayName, null);

    const preferences = await request("/settings/preferences", sessionA, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ theme: "dark", editor: { fontSize: 17, tabSize: 4, wordWrap: "on" } }),
    });
    assert.equal(preferences.status, 200);
    const savedPreferences = await prisma.accountSettings.findUniqueOrThrow({ where: { userId: userAId } });
    assert.deepEqual(savedPreferences.preferences, { theme: "dark", editor: { fontSize: 17, tabSize: 4, wordWrap: "on" } });
    assert.equal(await prisma.accountSettings.findUnique({ where: { userId: userBId } }), null);

    const overview = await request("/settings", sessionA);
    assert.equal(overview.status, 200);
    const overviewText = await overview.text();
    assert.equal(overviewText.includes("opaque-ciphertext"), false);
    assert.equal(overviewText.includes("opaque-iv"), false);
    assert.equal(overviewText.includes("opaque-tag"), false);
    assert.equal(overviewText.includes("MUST_NOT_EXPORT"), false);
    assert.equal(overviewText.includes("geminiApiKey"), false);

    const sessions = await request("/settings/sessions", sessionA);
    const sessionPayload = await sessions.json() as { sessions: Array<Record<string, unknown>> };
    assert.equal(sessionPayload.sessions.length, 1);
    assert.equal(sessionPayload.sessions[0].current, true);
    assert.equal("tokenHash" in sessionPayload.sessions[0], false);

    const crossAccount = await request("/settings/profile", sessionB);
    assert.equal(crossAccount.status, 404);

    const exported = await request("/settings/export", sessionA);
    assert.equal(exported.status, 200);
    const exportData = await exported.json() as { workspaces: Array<{ files: Record<string, string> }> };
    assert.equal(exportData.workspaces[0].files["src/index.ts"], "export const value = 1;");
    assert.equal(".env" in exportData.workspaces[0].files, false);
    assert.equal(".env.example" in exportData.workspaces[0].files, true);
    assert.equal(JSON.stringify(exportData).includes("opaque-ciphertext"), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
    await prisma.$disconnect();
    globalThis.fetch = originalFetch;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
});
