import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";

const testDatabaseUrl = process.env.CODEMIND_TEST_DATABASE_URL;

test("NEXUS conversation persistence, evidence, duplicate retry, and clear", {
  skip: !testDatabaseUrl && "Set CODEMIND_TEST_DATABASE_URL to a dedicated migrated test database.",
}, async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = testDatabaseUrl!;

  const { prisma } = await import("../src/lib/prisma.js");
  const { app } = await import("../src/app.js");
  const { hashPassword } = await import("../src/services/password.service.js");
  const repositoryId = randomUUID();
  const userId = randomUUID();
  let createdConversationId: string | undefined;
  let server: Server | undefined;

  try {
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, passwordHash: await hashPassword("test-password-123"), emailVerifiedAt: new Date() } });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}/api`;
    const login = await fetch(`${baseUrl}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `${userId}@example.test`, password: "test-password-123" }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const apiFetch = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { cookie, ...init?.headers } });
    await prisma.repository.create({
      data: {
        id: repositoryId,
        ownerId: userId,
        githubId: BigInt(Date.now()),
        name: "nexus-test",
        fullName: "codemind-test/nexus-test",
        url: `https://github.com/codemind-test/nexus-test-${repositoryId}`,
        defaultBranch: "main",
      },
    });
    const assistantUrl = `${baseUrl}/assistant`;

    const createResponse = await apiFetch(`${assistantUrl}/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repositoryId }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json() as { conversation: { id: string } };
    const conversationId = created.conversation.id;
    createdConversationId = conversationId;

    const listResponse = await apiFetch(`${assistantUrl}/conversations`);
    assert.equal(listResponse.status, 200);
    const listPayload = await listResponse.json() as { conversations: Array<{ id: string }> };
    assert.ok(listPayload.conversations.some((item) => item.id === conversationId));

    const repositoryUpdate = await apiFetch(`${assistantUrl}/conversations/${conversationId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repositoryId: null }),
    });
    assert.equal(repositoryUpdate.status, 200);
    await prisma.conversation.update({ where: { id: conversationId }, data: { repositoryId } });

    const messageRequestId = randomUUID();
    const userMessage = await prisma.message.create({
      data: {
        conversationId,
        role: "USER",
        content: "Where is the test evidence?",
        clientMessageId: messageRequestId,
      },
    });
    const evidence = [{
      path: "src/example.ts",
      startLine: 4,
      endLine: 6,
      score: 100,
      content: "4: export function example() {\n5:   return true;\n6: }",
    }];
    await prisma.message.create({
      data: {
        conversationId,
        role: "ASSISTANT",
        content: "The function is in `src/example.ts`.",
        evidence,
        replyToId: userMessage.id,
      },
    });

    const duplicateResponse = await apiFetch(`${assistantUrl}/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Where is the test evidence?", clientMessageId: messageRequestId }),
    });
    assert.equal(duplicateResponse.status, 200);
    const duplicatePayload = await duplicateResponse.json() as {
      duplicate: boolean;
      assistantMessage: { evidence: typeof evidence };
    };
    assert.equal(duplicatePayload.duplicate, true);
    assert.deepEqual(duplicatePayload.assistantMessage.evidence, evidence);

    const conversationResponse = await apiFetch(`${assistantUrl}/conversations/${conversationId}`);
    assert.equal(conversationResponse.status, 200);
    const conversationPayload = await conversationResponse.json() as {
      conversation: { repositoryId: string; messages: Array<{ role: string; evidence: unknown }> };
    };
    assert.equal(conversationPayload.conversation.repositoryId, repositoryId);
    assert.equal(conversationPayload.conversation.messages.length, 2);
    assert.deepEqual(conversationPayload.conversation.messages[1].evidence, evidence);

    const clearResponse = await apiFetch(`${assistantUrl}/conversations/${conversationId}/messages`, { method: "DELETE" });
    assert.equal(clearResponse.status, 200);
    const cleared = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { messages: true },
    });
    assert.equal(cleared?.title, "New chat");
    assert.equal(cleared?.repositoryId, repositoryId);
    assert.equal(cleared?.messages.length, 0);
  } finally {
    if (server) {
      const closed = once(server, "close");
      server.close();
      await closed;
    }
    if (createdConversationId) await prisma.conversation.deleteMany({ where: { id: createdConversationId } });
    await prisma.repository.deleteMany({ where: { id: repositoryId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
});
