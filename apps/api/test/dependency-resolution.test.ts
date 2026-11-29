
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  resolveDependencies,
} from "../src/services/dependency-resolution.service.js";

import type {
  ImportInfo,
} from "../src/services/import-analysis.service.js";

async function runFixture(
  files: Record<string, string>,
  importSource: string
) {
  const repositoryRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "codemind-dependency-test-")
  );

  try {
    for (const [fileName, contents] of Object.entries(files)) {
      const filePath = path.join(repositoryRoot, fileName);

      await fs.mkdir(path.dirname(filePath), {
        recursive: true,
      });

      await fs.writeFile(filePath, contents, "utf8");
    }

    const imports: ImportInfo[] = [
      {
        source: importSource,
        type: "side-effect",
        symbols: [],
        line: 1,
      },
    ];

    const result = await resolveDependencies(
      repositoryRoot,
      "src/importer.ts",
      imports
    );

    return result.dependencies[0];
  } finally {
    await fs.rm(repositoryRoot, {
      recursive: true,
      force: true,
    });
  }
}

test(
  "resolves a .js import to a physical .ts file",
  async () => {
    const dependency = await runFixture(
      {
        "src/importer.ts": "",
        "src/target.ts": "export const value = 1;",
      },
      "./target.js"
    );

    assert.equal(dependency?.type, "resolved");

    assert.ok(
      dependency?.resolvedPath
        ?.replace(/\\/g, "/")
        .endsWith("target.ts")
    );
  }
);

test(
  "resolves a .js import to a physical .tsx file",
  async () => {
    const dependency = await runFixture(
      {
        "src/importer.ts": "",
        "src/component.tsx":
          "export default function Component() {}",
      },
      "./component.js"
    );

    assert.equal(dependency?.type, "resolved");

    assert.ok(
      dependency?.resolvedPath
        ?.replace(/\\/g, "/")
        .endsWith("component.tsx")
    );
  }
);

test(
  "prefers a real .js file when both .js and .ts exist",
  async () => {
    const dependency = await runFixture(
      {
        "src/importer.ts": "",
        "src/target.js": "module.exports = {};",
        "src/target.ts": "export const value = 1;",
      },
      "./target.js"
    );

    assert.equal(dependency?.type, "resolved");

    assert.ok(
      dependency?.resolvedPath
        ?.replace(/\\/g, "/")
        .endsWith("target.js")
    );
  }
);

test(
  "resolves an extensionless import to a .ts file",
  async () => {
    const dependency = await runFixture(
      {
        "src/importer.ts": "",
        "src/target.ts": "export const value = 1;",
      },
      "./target"
    );

    assert.equal(dependency?.type, "resolved");

    assert.ok(
      dependency?.resolvedPath
        ?.replace(/\\/g, "/")
        .endsWith("target.ts")
    );
  }
);

test(
  "resolves a directory import to its index.ts file",
  async () => {
    const dependency = await runFixture(
      {
        "src/importer.ts": "",
        "src/feature/index.ts":
          "export const feature = true;",
      },
      "./feature"
    );

    assert.equal(dependency?.type, "resolved");

    const normalizedPath =
      dependency?.resolvedPath?.replace(/\\/g, "/");

    assert.ok(
      normalizedPath?.endsWith("feature/index.ts"),
      `Expected feature/index.ts, received: ${dependency?.resolvedPath}`
    );
  }
);
