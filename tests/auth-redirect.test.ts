import { test } from "node:test";
import assert from "node:assert/strict";
import { authenticatedDestination } from "../apps/web/src/auth/redirect.ts";

test("authentication redirects retain safe deep links and fall back to the dashboard", () => {
  assert.equal(authenticatedDestination("/ide?file=src%2Fapp.ts#editor"), "/ide?file=src%2Fapp.ts#editor");
  assert.equal(authenticatedDestination("/dashboard"), "/dashboard");
  assert.equal(authenticatedDestination(null), "/dashboard");
  assert.equal(authenticatedDestination("/"), "/dashboard");
  assert.equal(authenticatedDestination("/login?next=/ide"), "/dashboard");
  assert.equal(authenticatedDestination("//example.com"), "/dashboard");
  assert.equal(authenticatedDestination("/\\example.com"), "/dashboard");
  assert.equal(authenticatedDestination("https://example.com/ide"), "/dashboard");
});
