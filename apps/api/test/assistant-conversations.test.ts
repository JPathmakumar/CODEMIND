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
  const repositoryId = randomUUID();
  let createdConversationId: string | undefined;
  let server: Server | undefined;

  try {
    await prisma.repository.create({
      data: {
        id: repositoryId,
        githubId: BigInt(Date.now()),
        name: "nexus-test",
        fullName: "codemind-test/nexus-test",
        url: `https://github.com/codemind-test/nexus-test-${repositoryId}`,
        defaultBranch: "main",
      },
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}/api/assistant`;

    const createResponse = await fetch(`${baseUrl}/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repositoryId }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json() as { conversation: { id: string } };
    const conversationId = created.conversation.id;
    createdConversationId = conversationId;

    const listResponse = await fetch(`${baseUrl}/conversations`);
    assert.equal(listResponse.status, 200);
    const listPayload = await listResponse.json() as { conversations: Array<{ id: string }> };
    assert.ok(listPayload.conversations.some((item) => item.id === conversationId));

    const repositoryUpdate = await fetch(`${baseUrl}/conversations/${conversationId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repositoryId: null }),
    });
    assert.equal(repositoryUpdate.status, 200);
    await prisma.conversation.update({ where: { id: conversationId }, data: { repositoryId } });

    const userId = randomUUID();
    const userMessage = await prisma.message.create({
      data: {
        conversationId,
        role: "USER",
        content: "Where is the test evidence?",
        clientMessageId: userId,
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

    const duplicateResponse = await fetch(`${baseUrl}/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Where is the test evidence?", clientMessageId: userId }),
    });
    assert.equal(duplicateResponse.status, 200);
    const duplicatePayload = await duplicateResponse.json() as {
      duplicate: boolean;
      assistantMessage: { evidence: typeof evidence };
    };
    assert.equal(duplicatePayload.duplicate, true);
    assert.deepEqual(duplicatePayload.assistantMessage.evidence, evidence);

    const conversationResponse = await fetch(`${baseUrl}/conversations/${conversationId}`);
    assert.equal(conversationResponse.status, 200);
    const conversationPayload = await conversationResponse.json() as {
      conversation: { repositoryId: string; messages: Array<{ role: string; evidence: unknown }> };
    };
    assert.equal(conversationPayload.conversation.repositoryId, repositoryId);
    assert.equal(conversationPayload.conversation.messages.length, 2);
    assert.deepEqual(conversationPayload.conversation.messages[1].evidence, evidence);

    const clearResponse = await fetch(`${baseUrl}/conversations/${conversationId}/messages`, { method: "DELETE" });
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
    await prisma.$disconnect();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
});
