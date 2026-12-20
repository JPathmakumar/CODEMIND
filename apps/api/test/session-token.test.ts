import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionTokenFromHeaders } from "../src/utils/session-token.js";

test("session token extraction supports existing cookies and native bearer sessions", () => {
  const token = "A".repeat(43);
  assert.equal(sessionTokenFromHeaders(`other=value; codemind_session=${token}`), token);
  assert.equal(sessionTokenFromHeaders(undefined, `Bearer ${token}`), token);
});

test("session token extraction rejects malformed or oversized credentials", () => {
  assert.equal(sessionTokenFromHeaders(undefined, "Basic credential"), undefined);
  assert.equal(sessionTokenFromHeaders(undefined, `Bearer ${"A".repeat(257)}`), undefined);
  assert.equal(sessionTokenFromHeaders(`codemind_session=${"A".repeat(257)}`), undefined);
});
