import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  listProjectDirectory,
  listProjectFiles,
  projectDirectoryLimits,
  searchProjectFiles,
} from "../src/services/storage/file-access.service.js";

test("recursive project listing includes nested and hidden configuration files", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codemind-project-files-"));
  try {
    await mkdir(path.join(root, "src", "features", "deep"), { recursive: true });
    await mkdir(path.join(root, ".config"), { recursive: true });
    await mkdir(path.join(root, "node_modules", "package"), { recursive: true });
    await mkdir(path.join(root, "dist"), { recursive: true });
    await writeFile(path.join(root, "package.json"), "{}");
    await writeFile(path.join(root, "tsconfig.json"), "{}");
    await writeFile(path.join(root, ".gitignore"), "node_modules\n");
    await writeFile(path.join(root, ".env.example"), "API_URL=\n");
    await writeFile(path.join(root, ".config", "settings.json"), "{}");
    await writeFile(path.join(root, "src", "features", "deep", "module.ts"), "export {};");
    await writeFile(path.join(root, "node_modules", "package", "index.js"), "ignored");
    await writeFile(path.join(root, "dist", "bundle.js"), "ignored");
    await writeFile(path.join(root, ".env.local"), "TOKEN=private");
    await writeFile(path.join(root, "image.bin"), Buffer.from([0, 1, 2]));

    const result = await listProjectFiles(root);
    const listedPaths = new Set(result.entries.map(({ path: relativePath }) => relativePath));

    assert.ok(listedPaths.has("package.json"));
    assert.ok(listedPaths.has("tsconfig.json"));
    assert.ok(listedPaths.has(".gitignore"));
    assert.ok(listedPaths.has(".env.example"));
    assert.ok(listedPaths.has(".config/settings.json"));
    assert.ok(listedPaths.has("src/features/deep/module.ts"));
    assert.ok(listedPaths.has("src/features/deep"));
    assert.ok(!listedPaths.has("node_modules/package/index.js"));
    assert.ok(!listedPaths.has("dist/bundle.js"));
    assert.ok(!listedPaths.has(".env.local"));
    assert.ok(!listedPaths.has("image.bin"));
    assert.equal(result.fileCount, 6);
    assert.equal(result.excluded.credentialFiles, 1);
    assert.equal(result.excluded.generatedDirectories, 2);
    assert.equal(result.excluded.nonTextFiles, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("directory pages discover hidden folders and spaced paths without reading file contents", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codemind-project-pages-"));
  try {
    await mkdir(path.join(root, ".github", "workflows"), { recursive: true });
    await mkdir(path.join(root, ".config"), { recursive: true });
    await mkdir(path.join(root, "folder with spaces", "deep"), { recursive: true });
    await writeFile(path.join(root, ".env.example"), "API_URL=\n");
    await writeFile(path.join(root, ".env.local"), "TOKEN=private");
    await writeFile(path.join(root, "file.with.dots-and-hyphens.ts"), "export const ok = true;");
    await writeFile(path.join(root, "large-source.ts"), Buffer.alloc(projectDirectoryLimits.maxFileBytes + 1, 32));
    await writeFile(path.join(root, "folder with spaces", "deep", "special [name].tsx"), "export {};");

    const rootPaths: string[] = [];
    let cursor = 0;
    do {
      const page = await listProjectDirectory(root, "", cursor, 2);
      rootPaths.push(...page.entries.map((entry) => entry.path));
      cursor = page.cursor ?? -1;
    } while (cursor >= 0);

    assert.ok(rootPaths.includes(".github"));
    assert.ok(rootPaths.includes(".config"));
    assert.ok(rootPaths.includes(".env.example"));
    assert.ok(rootPaths.includes("file.with.dots-and-hyphens.ts"));
    assert.ok(rootPaths.includes("large-source.ts"));
    assert.ok(!rootPaths.includes(".env.local"));
    const nested = await listProjectDirectory(root, "folder with spaces/deep", 0, 10);
    assert.deepEqual(nested.entries.map((entry) => entry.path), ["folder with spaces/deep/special [name].tsx"]);

    const search = await searchProjectFiles(root, "special [name]", 0, 10);
    assert.deepEqual(search.entries.map((entry) => entry.path), ["folder with spaces/deep/special [name].tsx"]);
    assert.equal(search.hasMore, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("project filename search paginates results without imposing a repository-wide file cap", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codemind-project-search-"));
  try {
    for (let index = 0; index < 17; index += 1) {
      await writeFile(path.join(root, `source-${String(index).padStart(2, "0")}.ts`), "export {};");
    }
    const results: string[] = [];
    let cursor = 0;
    do {
      const page = await searchProjectFiles(root, "source-", cursor, 5);
      results.push(...page.entries.map((entry) => entry.path));
      cursor = page.cursor ?? -1;
    } while (cursor >= 0);
    assert.equal(results.length, 17);
    assert.equal(new Set(results).size, 17);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("recursive directory pagination keeps every entry across large root and nested folders", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "codemind-project-recursive-pages-"));
  try {
    const nested = path.join(root, "src", "nested");
    await mkdir(nested, { recursive: true });
    for (let index = 0; index < 213; index += 1) {
      await writeFile(path.join(root, `root-${String(index).padStart(3, "0")}.ts`), "export {};");
      await writeFile(path.join(nested, `nested-${String(index).padStart(3, "0")}.ts`), "export {};");
    }

    const discovered: string[] = [];
    async function visit(directory: string) {
      const entries: Awaited<ReturnType<typeof listProjectDirectory>>["entries"] = [];
      let cursor = 0;
      do {
        const page = await listProjectDirectory(root, directory, cursor, 40);
        entries.push(...page.entries);
        cursor = page.cursor ?? -1;
      } while (cursor >= 0);
      discovered.push(...entries.map((entry) => entry.path));
      for (const entry of entries) if (entry.type === "directory") await visit(entry.path);
    }
    await visit("");

    assert.equal(discovered.length, 428);
    assert.equal(new Set(discovered).size, discovered.length);
    assert.ok(discovered.includes("root-212.ts"));
    assert.ok(discovered.includes("src/nested/nested-212.ts"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
