import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseConnectionErrorCode, isDatabaseConnectionError } from "../src/utils/database-connection-error.js";

test("recognizes connection failures without exposing the underlying error", () => {
  const error = Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
  assert.equal(isDatabaseConnectionError(error), true);
  assert.equal(databaseConnectionErrorCode(error), "ECONNREFUSED");
});

test("recognizes Prisma connection errors nested in a cause", () => {
  const cause = Object.assign(new Error("unreachable"), { code: "P1001" });
  const error = new Error("database operation failed", { cause });
  assert.equal(databaseConnectionErrorCode(error), "P1001");
});

test("does not classify unrelated or malformed errors as database connection failures", () => {
  assert.equal(isDatabaseConnectionError(new Error("invalid credentials")), false);
  assert.equal(databaseConnectionErrorCode({ code: 123 }), null);
});
