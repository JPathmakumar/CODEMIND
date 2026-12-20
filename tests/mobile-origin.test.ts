import assert from "node:assert/strict";
import { test } from "node:test";
import { createAllowedOrigins } from "../apps/api/src/utils/allowed-origins.js";

test("configured mobile origin joins the API allowlist without changing web origin normalization", () => {
  const origins = createAllowedOrigins({
    WEB_ORIGIN: "https://web.example.test/",
    MOBILE_ORIGIN: "codemind://app/",
  });

  assert.ok(origins.has("https://web.example.test"));
  assert.ok(origins.has("codemind://app"));
  assert.ok(origins.has("http://localhost:5173"));
});
