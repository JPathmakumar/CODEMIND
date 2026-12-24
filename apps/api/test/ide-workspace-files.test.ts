import assert from "node:assert/strict";
import { test } from "node:test";
import { workspaceDirectoryPage } from "../src/services/workspaces/workspace-directory.service.js";

test("standalone workspace directory pages recursively expose safe files and count nested exclusions", () => {
  const files: Record<string, string> = {
    ".github/workflows/build.yml": "name: build",
    ".env.example": "API_URL=",
    ".env.local": "TOKEN=private",
    ".git/config": "private",
    ".config/editor settings.json": "{}",
    "src/index.ts": "export {};",
    "src/.env.local": "TOKEN=private",
    "src/node_modules/pkg/index.js": "ignored",
    ...Object.fromEntries(Array.from({ length: 113 }, (_, index) => [`src/generated-${index}.ts`, "export {};"])),
  };

  const root = workspaceDirectoryPage(files, "", 0, 2);
  assert.deepEqual(root.entries.map((entry) => entry.path), [".config", ".github"]);
  assert.equal(root.hasMore, true);
  assert.equal(root.excluded.credentialFiles, 1);
  assert.equal(root.excluded.generatedDirectories, 1);

  const rootRemainder = workspaceDirectoryPage(files, "", root.cursor!, 200);
  assert.deepEqual(rootRemainder.entries.map((entry) => entry.path), ["src", ".env.example"]);

  const sourceFirstPage = workspaceDirectoryPage(files, "src", 0, 40);
  assert.equal(sourceFirstPage.entries.length, 40);
  assert.equal(sourceFirstPage.hasMore, true);
  assert.equal(sourceFirstPage.excluded.credentialFiles, 1);
  assert.equal(sourceFirstPage.excluded.generatedDirectories, 1);
  const sourceSecondPage = workspaceDirectoryPage(files, "src", sourceFirstPage.cursor!, 200);
  assert.equal(sourceSecondPage.entries.length, 74);
  assert.equal(sourceSecondPage.hasMore, false);

  const configPage = workspaceDirectoryPage(files, ".config", 0, 10);
  assert.deepEqual(configPage.entries.map((entry) => entry.path), [".config/editor settings.json"]);
});
