#!/usr/bin/env node
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const compiledEntry = path.resolve(here, "..", "dist", "index.js");

if (!existsSync(compiledEntry)) {
  console.error(
    [
      "CODEMIND CLI has not been built yet.",
      "Build it first:",
      "  node_modules/.bin/tsc -p packages/cli/tsconfig.json",
      "",
      "Or run it directly from source:",
      "  node --import tsx packages/cli/src/index.ts",
    ].join("\n"),
  );
  process.exit(1);
}

await import(pathToFileURL(compiledEntry).href);
