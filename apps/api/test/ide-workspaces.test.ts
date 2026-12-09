import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const testDatabaseUrl = process.env.CODEMIND_TEST_DATABASE_URL;

test("IDE workspaces validate input, enforce ownership, and archive without deleting", {
  skip: !testDatabaseUrl && "Set CODEMIND_TEST_DATABASE_URL to a dedicated migrated test database.",
}, async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = testDatabaseUrl!;
  const { prisma } = await import("../src/lib/prisma.js");
  const { app } = await import("../src/app.js");
  const { hashToken } = await import("../src/auth.js");
  const suffix = randomUUID();
  const userA = { id: randomUUID(), email: `ide-a-${suffix}@example.test` };
  const userB = { id: randomUUID(), email: `ide-b-${suffix}@example.test` };
  const tokenA = randomUUID();
  const tokenB = randomUUID();
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/ide/workspaces`;
  const request = (token: string, url: string, init?: RequestInit) => fetch(url, {
    ...init,
    headers: { cookie: `codemind_session=${token}`, ...(init?.headers ?? {}) },
  });

  try {
    await prisma.user.createMany({ data: [
      { ...userA, emailVerifiedAt: new Date() },
      { ...userB, emailVerifiedAt: new Date() },
    ] });
    await prisma.session.createMany({ data: [
      { tokenHash: hashToken(tokenA), userId: userA.id, expiresAt: new Date(Date.now() + 60_000) },
      { tokenHash: hashToken(tokenB), userId: userB.id, expiresAt: new Date(Date.now() + 60_000) },
    ] });

    assert.equal((await fetch(base)).status, 401);
    const invalid = await request(tokenA, base, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "   ", unexpected: true }),
    });
    assert.equal(invalid.status, 400);

    const created = await request(tokenA, base, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Project Alpha", layout: { tabs: ["src/main.tsx"] } }),
    });
    assert.equal(created.status, 201);
    const payload = await created.json() as { workspace: { id: string; ownerId: string } };
    assert.equal(payload.workspace.ownerId, userA.id);

    const filePath = "src/main.ts";
    const fileContent = "export const answer = 42;\n";
    const savedFile = await request(tokenA, `${base}/${payload.workspace.id}/files`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: filePath, content: fileContent }),
    });
    assert.equal(savedFile.status, 200);
    const loadedFiles = await request(tokenA, `${base}/${payload.workspace.id}/files`);
    assert.equal((await loadedFiles.json() as { files: Record<string, string> }).files[filePath], fileContent);
    assert.equal((await request(tokenB, `${base}/${payload.workspace.id}/files`)).status, 404);
    assert.equal((await request(tokenA, `${base}/${payload.workspace.id}/files`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "../secrets.txt", content: "no" }),
    })).status, 400);

    assert.equal((await request(tokenB, `${base}/${payload.workspace.id}`)).status, 404);
    assert.equal((await request(tokenB, `${base}/${payload.workspace.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Hijacked" }),
    })).status, 404);
    const otherList = await request(tokenB, base);
    assert.deepEqual((await otherList.json() as { workspaces: unknown[] }).workspaces, []);

    assert.equal((await request(tokenA, `${base}/${payload.workspace.id}/archive`, { method: "POST" })).status, 200);
    assert.deepEqual((await (await request(tokenA, base)).json() as { workspaces: unknown[] }).workspaces, []);
    assert.equal((await request(tokenA, `${base}/${payload.workspace.id}/restore`, { method: "POST" })).status, 200);
    assert.equal((await (await request(tokenA, base)).json() as { workspaces: unknown[] }).workspaces.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id] } } });
    await prisma.$disconnect();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
});
