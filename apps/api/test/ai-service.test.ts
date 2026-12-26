import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";

import { askNexus, NexusProviderError } from "../src/services/ai/ai-provider.service.js";

test("reports a helpful error when the configured Ollama model is missing", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "model 'qwen2.5-coder:3b' not found, try pulling it first" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const previous = {
    provider: process.env.AI_PROVIDER,
    baseUrl: process.env.OLLAMA_BASE_URL,
    model: process.env.OLLAMA_MODEL,
  };
  process.env.AI_PROVIDER = "ollama";
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${address.port}/`;
  process.env.OLLAMA_MODEL = "qwen2.5-coder:3b";

  try {
    await assert.rejects(
      askNexus("Explain this code"),
      (error: unknown) => error instanceof NexusProviderError
        && error.code === "OLLAMA_MODEL_MISSING"
        && error.message.includes("ollama pull qwen2.5-coder:3b"),
    );
  } finally {
    if (previous.provider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = previous.provider;
    if (previous.baseUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = previous.baseUrl;
    if (previous.model === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = previous.model;
    server.close();
    await once(server, "close");
  }
});

test("reports when the local Ollama service cannot be reached", async () => {
  const previous = {
    provider: process.env.AI_PROVIDER,
    baseUrl: process.env.OLLAMA_BASE_URL,
    model: process.env.OLLAMA_MODEL,
  };
  process.env.AI_PROVIDER = "ollama";
  process.env.OLLAMA_BASE_URL = "http://127.0.0.1:1";
  process.env.OLLAMA_MODEL = "qwen2.5-coder:3b";

  try {
    await assert.rejects(
      askNexus("Explain this code"),
      (error: unknown) => error instanceof NexusProviderError
        && error.code === "OLLAMA_UNAVAILABLE"
        && error.message.includes("Start Ollama"),
    );
  } finally {
    if (previous.provider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = previous.provider;
    if (previous.baseUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = previous.baseUrl;
    if (previous.model === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = previous.model;
  }
});

test("uses the account-selected Ollama provider and model instead of the server defaults", async () => {
  let requestBody: { model?: string } | undefined;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => { body += chunk.toString(); });
    request.on("end", () => {
      requestBody = JSON.parse(body) as { model?: string };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: { content: "Account model response." } }));
    });

    test("proxies NEXUS through the configured remote AI service without exposing provider secrets", async () => {
      let receivedSecret: string | undefined;
      let receivedBody: unknown;
      const server = createServer((request, response) => {
        receivedSecret = request.headers["x-codemind-ai-secret"] as string | undefined;
        let body = "";
        request.on("data", (chunk: Buffer) => { body += chunk.toString(); });
        request.on("end", () => {
          receivedBody = JSON.parse(body);
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ success: true, reply: "Remote response.", provider: "ollama", model: "qwen2.5-coder:3b" }));
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const previous = {
        serviceUrl: process.env.AI_SERVICE_URL,
        secret: process.env.AI_SERVICE_SECRET,
      };
      process.env.AI_SERVICE_URL = `http://127.0.0.1:${address.port}`;
      process.env.AI_SERVICE_SECRET = "server-only-test-secret";
      try {
        const reply = await askNexus("Explain the remote architecture.", "evidence", [], { provider: "ollama", model: "qwen2.5-coder:3b" });
        assert.equal(reply, "Remote response.");
        assert.equal(receivedSecret, "server-only-test-secret");
        assert.equal((receivedBody as { provider?: string }).provider, "ollama");
      } finally {
        if (previous.serviceUrl === undefined) delete process.env.AI_SERVICE_URL;
        else process.env.AI_SERVICE_URL = previous.serviceUrl;
        if (previous.secret === undefined) delete process.env.AI_SERVICE_SECRET;
        else process.env.AI_SERVICE_SECRET = previous.secret;
        server.close();
        await once(server, "close");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const previous = {
    provider: process.env.AI_PROVIDER,
    baseUrl: process.env.OLLAMA_BASE_URL,
    model: process.env.OLLAMA_MODEL,
  };
  process.env.AI_PROVIDER = "gemini";
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.OLLAMA_MODEL = "server-default-model";

  try {
    const reply = await askNexus("Test account AI preferences.", undefined, [], {
      provider: "ollama",
      model: "account-selected-model",
    });
    assert.equal(reply, "Account model response.");
    assert.equal(requestBody?.model, "account-selected-model");
  } finally {
    if (previous.provider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = previous.provider;
    if (previous.baseUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = previous.baseUrl;
    if (previous.model === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = previous.model;
    server.close();
    await once(server, "close");
  }
});
