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
    const payload = await created.json() as { workspace: { id: string; ownerId: string; files: Record<string, string> } };
    assert.equal(payload.workspace.ownerId, userA.id);
    assert.match(payload.workspace.files["README.md"], /Project Alpha/);
    assert.equal(JSON.parse(payload.workspace.files["package.json"]).scripts.start, "node src/index.js");
    assert.match(payload.workspace.files["src/index.js"], /Hello from your NEXUS workspace/);

    const filePath = "src/main.ts";
    const fileContent = "export const answer = 42;\n";
    const savedFile = await request(tokenA, `${base}/${payload.workspace.id}/files`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: filePath, content: fileContent }),
    });
    assert.equal(savedFile.status, 200);
    const savedCredential = await request(tokenA, `${base}/${payload.workspace.id}/files`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: ".env.local", content: "TOKEN=do-not-return" }),
    });
    assert.equal(savedCredential.status, 400);
    const loadedFiles = await request(tokenA, `${base}/${payload.workspace.id}/files`);
    const fileListing = await loadedFiles.json() as { files: Record<string, string>; excluded: { credentialFiles: number } };
    const publicFiles = fileListing.files;
    assert.equal(publicFiles[filePath], fileContent);
    assert.equal(publicFiles[".env.local"], undefined);
    assert.equal(fileListing.excluded.credentialFiles, 0);
    const publicWorkspaceList = await request(tokenA, base);
    const listedWorkspace = (await publicWorkspaceList.json() as { workspaces: Array<{ files: Record<string, string> }> }).workspaces
      .find((item) => item.files["README.md"] !== undefined);
    assert.equal(listedWorkspace?.files[".env.local"], undefined);
    const storedWorkspace = await prisma.iDEWorkspace.findUnique({ where: { id: payload.workspace.id }, select: { files: true } });
    assert.equal((storedWorkspace?.files as Record<string, string>)[".env.local"], undefined);
    const rootPage = await request(tokenA, `${base}/${payload.workspace.id}/tree?limit=1`);
    const rootPayload = await rootPage.json() as { entries: Array<{ path: string; type: string; content?: string }>; cursor: number | null; hasMore: boolean };
    assert.equal(rootPage.status, 200);
    assert.equal(rootPayload.entries.length, 1);
    assert.equal(rootPayload.entries[0].content, undefined);
    assert.equal(rootPayload.hasMore, true);
    const nestedPage = await request(tokenA, `${base}/${payload.workspace.id}/tree?path=src`);
    const nestedPayload = await nestedPage.json() as { entries: Array<{ path: string; type: string }> };
    assert.ok(nestedPayload.entries.some((entry) => entry.path === "src/index.js" && entry.type === "file"));
    const lazyFile = await request(tokenA, `${base}/${payload.workspace.id}/file?path=src%2Findex.js`);
    assert.match((await lazyFile.json() as { content: string }).content, /Hello from your NEXUS workspace/);
    const renamedFile = await request(tokenA, `${base}/${payload.workspace.id}/files/rename`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fromPath: filePath, toPath: "src/answer.ts" }),
    });
    assert.equal(renamedFile.status, 200);
    const secondWorkspaceResponse = await request(tokenA, base, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Project Beta" }),
    });
    assert.equal(secondWorkspaceResponse.status, 201);
    const secondWorkspace = (await secondWorkspaceResponse.json() as { workspace: { id: string; files: Record<string, string> } }).workspace;
    assert.notEqual(secondWorkspace.id, payload.workspace.id);
    assert.ok(secondWorkspace.files["src/index.js"]);
    const isolatedFiles = await request(tokenA, `${base}/${secondWorkspace.id}/files`);
    assert.equal((await isolatedFiles.json() as { files: Record<string, string> }).files["src/answer.ts"], undefined);
    assert.equal((await request(tokenA, `${base}/${payload.workspace.id}/files?path=src%2Fanswer.ts`, { method: "DELETE" })).status, 200);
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
    assert.deepEqual((await (await request(tokenA, base)).json() as { workspaces: Array<{ id: string }> }).workspaces.map(({ id }) => id), [secondWorkspace.id]);
    assert.equal((await request(tokenA, `${base}/${payload.workspace.id}/restore`, { method: "POST" })).status, 200);
    assert.equal((await (await request(tokenA, base)).json() as { workspaces: unknown[] }).workspaces.length, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id] } } });
    await prisma.$disconnect();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
});
