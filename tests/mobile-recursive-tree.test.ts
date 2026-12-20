import assert from "node:assert/strict";
import { test } from "node:test";
import { collectRecursiveEntries, type RecursiveTreePage } from "../apps/mobile/src/api/recursive-tree.js";

test("recursive mobile file listing visits deeply nested folders and every pagination page", async () => {
  const tree: Record<string, Array<{ path: string; type: "directory" | "file" | "unsupported" }>> = {
    "": [
      { path: "package.json", type: "file" },
      { path: "src", type: "directory" },
      { path: "tsconfig.json", type: "file" },
    ],
    src: [
      { path: "src/components", type: "directory" },
      { path: "src/index.ts", type: "file" },
    ],
    "src/components": [
      { path: "src/components/deep", type: "directory" },
      { path: "src/components/Card.tsx", type: "file" },
    ],
    "src/components/deep": [{ path: "src/components/deep/config.json", type: "file" }],
  };
  const calls: string[] = [];

  const entries = await collectRecursiveEntries(async (directory, cursor) => {
    calls.push(`${directory}:${cursor}`);
    const all = tree[directory] ?? [];
    const page = all.slice(cursor, cursor + 2);
    const next = cursor + page.length;
    return {
      entries: page,
      cursor: next < all.length ? next : null,
      hasMore: next < all.length,
    } satisfies RecursiveTreePage<typeof page[number]>;
  });

  assert.deepEqual(entries.map((entry) => entry.path), [
    "package.json",
    "src",
    "src/components",
    "src/components/Card.tsx",
    "src/components/deep",
    "src/components/deep/config.json",
    "src/index.ts",
    "tsconfig.json",
  ]);
  assert.ok(calls.includes(":2"), "root pagination should request the second page");
  assert.ok(calls.includes("src/components/deep:0"), "nested folders should be listed recursively");
});

test("recursive mobile file listing fails explicitly for an incomplete pagination cursor", async () => {
  await assert.rejects(
    collectRecursiveEntries(async () => ({
      entries: [{ path: "more", type: "file" }],
      cursor: 0,
      hasMore: true,
    })),
    /invalid pagination cursor/,
  );
});
