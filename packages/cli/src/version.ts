import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

let cached: string | undefined;

export function getVersion(): string {
  if (cached) return cached;
  try {
    const packagePath = fileURLToPath(new URL("../package.json", import.meta.url));
    const manifest = JSON.parse(readFileSync(packagePath, "utf8")) as { version?: string };
    cached = manifest.version || "0.0.0";
  } catch {
    cached = "0.0.0";
  }
  return cached;
}
