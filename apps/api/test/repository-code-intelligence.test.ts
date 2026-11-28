
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  analyzeRepositoryCodeIntelligence,
} from "../src/services/repository-code-intelligence.service.js";

test(
  "analyzes repository files and aggregates intelligence statistics",
  async () => {
    const repositoryRoot = await mkdtemp(
      path.join(tmpdir(), "codemind-intelligence-")
    );

    try {
      await mkdir(
        path.join(repositoryRoot, "src"),
        { recursive: true }
      );

      await writeFile(
        path.join(repositoryRoot, "src", "valid.ts"),
        `
export function greet(name: string) {
  return "Hello " + name;
}
`,
        "utf8"
      );

      await writeFile(
        path.join(repositoryRoot, "src", "invalid.ts"),
        `
export function broken( {
`,
        "utf8"
      );

      const result =
        await analyzeRepositoryCodeIntelligence(
          repositoryRoot
        );

      assert.equal(result.statistics.scannedFiles, 2);
      assert.equal(result.statistics.analyzedFiles, 1);
      assert.equal(result.statistics.failedFiles, 1);

      assert.equal(result.statistics.totalFunctions, 1);
      assert.equal(result.statistics.totalSymbols, 1);
      assert.equal(result.statistics.totalExports, 1);

      assert.equal(result.files.length, 2);

      const validFile = result.files.find(
  (file) =>
    file.path.split(/[\\/]/).pop() === "valid.ts"
);

const invalidFile = result.files.find(
  (file) =>
    file.path.split(/[\\/]/).pop() === "invalid.ts"
);

      assert.ok(validFile);
      assert.equal(
  validFile.success,
  true,
  `Valid file analysis failed: ${validFile.error}`
);

      assert.ok(invalidFile);
      assert.equal(invalidFile.success, false);
      assert.ok(invalidFile.error);
    } finally {
      await rm(repositoryRoot, {
        recursive: true,
        force: true,
      });
    }
  }
);
