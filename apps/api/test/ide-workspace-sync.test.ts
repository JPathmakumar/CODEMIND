import assert from "node:assert/strict";
import { test } from "node:test";
import { isWorkspaceCredentialPath, reconcileEmptyStandaloneWorkspace } from "../src/utils/ide-workspace-sync.js";

test("standalone sync records final-file deletions without exposing credential files", () => {
  const result = reconcileEmptyStandaloneWorkspace({
    "README.md": "# Project",
    "src/index.js": "console.log('hello');",
    ".env": "API_KEY=private",
    "config/.npmrc": "//registry.example/:_authToken=private",
  }, ["src/previously-deleted.js"]);

  assert.deepEqual(result, {
    files: { ".env": "API_KEY=private", "config/.npmrc": "//registry.example/:_authToken=private" },
    deletedFiles: ["src/previously-deleted.js", "README.md", "src/index.js"],
  });
  assert.equal(isWorkspaceCredentialPath("nested/.ENV.local"), true);
  assert.equal(isWorkspaceCredentialPath(".env.development.example"), false);
  assert.equal(isWorkspaceCredentialPath("service-account.json"), true);
  assert.equal(isWorkspaceCredentialPath("src/index.js"), false);
});

test("standalone empty sync handles missing or invalid saved file data", () => {
  assert.deepEqual(reconcileEmptyStandaloneWorkspace(null, ["src/removed.js"]), {
    files: {},
    deletedFiles: ["src/removed.js"],
  });
});
