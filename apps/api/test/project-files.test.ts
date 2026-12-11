import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { listProjectFiles } from "../src/services/project-files.service.js";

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
