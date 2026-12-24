import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { extractRepositoryArchive } from "../src/services/archive-extraction.service.js";
import {
  downloadRepositoryArchiveToFile,
  GitHubDownloadError,
} from "../src/services/github-download.service.js";
import {
  RepositorySyncManager,
  synchronizeRepository,
  type RepositorySyncInput,
} from "../src/services/github/repository-sync.service.js";

function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipBuffer(files: Array<[string, string]>) {
  const localRecords: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(content);
    const compressed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    localRecords.push(local, compressed);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centralRecords.push(central);
    offset += local.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralRecords);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localRecords, centralDirectory, end]);
}

const syncInput: RepositorySyncInput = {
  repositoryId: "2f7c7d27-14e5-4e31-a021-606872f02001",
  fullName: "octocat/hello-world",
  owner: "octocat",
  name: "hello-world",
  branch: "main",
  isPrivate: true,
  token: "server-only-token",
};

test("GitHub repository archives stream to a private temporary file and report byte progress", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "codemind-download-"));
  const archive = Buffer.from("streamed-archive");
  const progress: Array<{ downloadedBytes: number; totalBytes: number | null }> = [];
  let authorization = "";
  try {
    const result = await downloadRepositoryArchiveToFile({
      owner: "octocat",
      repository: "hello-world",
      commit: "a".repeat(40),
      token: syncInput.token,
      isPrivate: true,
      storageDirectory: directory,
      fetcher: async (_url, init) => {
        authorization = new Headers(init?.headers).get("authorization") ?? "";
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(archive.subarray(0, 7));
            controller.enqueue(archive.subarray(7));
            controller.close();
          },
        }), { headers: { "content-length": String(archive.length) } });
      },
      onProgress: (item) => progress.push(item),
    });

    assert.equal(authorization, `Bearer ${syncInput.token}`);
    assert.equal(result.size, archive.length);
    assert.deepEqual(await readFile(result.archivePath), archive);
    assert.ok(progress.length > 0);
    assert.equal(progress.at(-1)?.downloadedBytes, archive.length);
    assert.equal(progress.at(-1)?.totalBytes, archive.length);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("public repository archives can be streamed without a GitHub access token", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "codemind-public-download-"));
  let authorization: string | null = "unexpected";
  try {
    const result = await downloadRepositoryArchiveToFile({
      owner: "octocat",
      repository: "hello-world",
      commit: "c".repeat(40),
      isPrivate: false,
      storageDirectory: directory,
      fetcher: async (_url, init) => {
        authorization = new Headers(init?.headers).get("authorization");
        return new Response("public archive");
      },
    });
    assert.equal(authorization, null);
    assert.equal(await readFile(result.archivePath, "utf8"), "public archive");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("GitHub download failures distinguish rate limits, private access, and network interruptions", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "codemind-download-errors-"));
  const request = (fetcher: typeof fetch, isPrivate = true) => downloadRepositoryArchiveToFile({
    owner: "octocat",
    repository: "hello-world",
    commit: "b".repeat(40),
    token: syncInput.token,
    isPrivate,
    storageDirectory: directory,
    fetcher,
  });
  try {
    await assert.rejects(request(async () => new Response(null, {
      status: 403,
      headers: { "x-ratelimit-remaining": "0" },
    })), /rate limit/i);
    await assert.rejects(request(async () => new Response(null, { status: 403 })), /read permission/i);
    await assert.rejects(request(async () => new Response(null, { status: 401 })), /reconnect/i);
    await assert.rejects(request(async () => new Response(null, { status: 404 })), /private repository/i);
    await assert.rejects(request(async () => { throw new Error("socket reset"); }), /interrupted/i);
    await assert.rejects(request(async () => new Response(null, { status: 404 }), false), /not found/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("repository extraction streams GitHub archives, strips their wrapper folder, and preserves safe hidden configuration", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "codemind-extract-"));
  const archivePath = path.join(directory, "repository.zip");
  const destination = path.join(directory, "workspace");
  const archive = zipBuffer([
    ["hello-world-main/.gitignore", "node_modules\n"],
    ["hello-world-main/.github/workflows/ci.yml", "name: CI\n"],
    ["hello-world-main/.vscode/settings.json", "{}\n"],
    ["hello-world-main/.config/tool.json", "{}\n"],
    ["hello-world-main/.env.example", "PUBLIC_SETTING=example\n"],
    ["hello-world-main/.env.production", "TOKEN=must-not-extract\n"],
    ["hello-world-main/src/deep/index.ts", "export const answer = 42;\n"],
    ["hello-world-main/node_modules/pkg/index.js", "generated\n"],
  ]);
  try {
    await writeFile(archivePath, archive);
    const extraction = await extractRepositoryArchive(archivePath, destination, { stripRootDirectory: true });
    assert.equal(extraction.extractedFiles, 6);
    assert.equal(extraction.skippedFiles, 2);
    assert.equal(await readFile(path.join(destination, ".gitignore"), "utf8"), "node_modules\n");
    assert.equal(await readFile(path.join(destination, ".github", "workflows", "ci.yml"), "utf8"), "name: CI\n");
    assert.equal(await readFile(path.join(destination, ".vscode", "settings.json"), "utf8"), "{}\n");
    assert.equal(await readFile(path.join(destination, ".config", "tool.json"), "utf8"), "{}\n");
    assert.equal(await readFile(path.join(destination, ".env.example"), "utf8"), "PUBLIC_SETTING=example\n");
    assert.equal(await readFile(path.join(destination, "src", "deep", "index.ts"), "utf8"), "export const answer = 42;\n");
    await assert.rejects(readFile(path.join(destination, ".env.production")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("repository sync skips unchanged commits, keeps the previous copy after extraction failure, and syncs changes", async () => {
  const storageDirectory = await mkdtemp(path.join(os.tmpdir(), "codemind-sync-"));
  let remoteCommit = "a".repeat(40);
  let downloadCount = 0;
  let failExtraction = false;
  const dependencies = {
    storageDirectory,
    getRemoteCommit: async () => remoteCommit,
    download: async (input: { storageDirectory: string }) => {
      downloadCount += 1;
      const archivePath = path.join(input.storageDirectory, `archive-${downloadCount}.zip`);
      await writeFile(archivePath, "archive");
      return { archivePath, size: 7, fileName: "repo.zip" };
    },
    extract: async (_archive: Buffer | string, destination: string) => {
      if (failExtraction) throw new Error("Invalid archive entry.");
      await mkdir(destination, { recursive: true });
      await writeFile(path.join(destination, "src.js"), `commit=${remoteCommit}`);
      return { extractedFiles: 1, skippedFiles: 0, totalBytes: 48, rootDirectory: destination };
    },
  };
  try {
    const first = await synchronizeRepository(syncInput, () => undefined, dependencies);
    assert.equal(first.alreadySynchronized, false);
    assert.equal(downloadCount, 1);
    const unchanged = await synchronizeRepository(syncInput, () => undefined, dependencies);
    assert.equal(unchanged.alreadySynchronized, true);
    assert.equal(downloadCount, 1);

    remoteCommit = "b".repeat(40);
    failExtraction = true;
    await assert.rejects(synchronizeRepository(syncInput, () => undefined, dependencies), /Invalid archive entry/);
    assert.equal(await readFile(path.join(storageDirectory, syncInput.repositoryId, "src.js"), "utf8"), `commit=${"a".repeat(40)}`);

    failExtraction = false;
    const updated = await synchronizeRepository(syncInput, () => undefined, dependencies);
    assert.equal(updated.alreadySynchronized, false);
    assert.equal(downloadCount, 3);
    assert.equal(await readFile(path.join(storageDirectory, syncInput.repositoryId, "src.js"), "utf8"), `commit=${remoteCommit}`);
  } finally {
    await rm(storageDirectory, { recursive: true, force: true });
  }
});

test("repository sync manager shares an active synchronization and reports safe errors", async () => {
  let runCount = 0;
  const manager = new RepositorySyncManager(async (_input, report) => {
    runCount += 1;
    report({ stage: "downloading", message: "Downloading octocat/hello-world.", downloadedBytes: 16 });
    await new Promise((resolve) => setTimeout(resolve, 10));
    throw new GitHubDownloadError("GitHub rate limit reached. Try again later.", 429);
  });
  const first = manager.start(syncInput);
  const second = manager.start(syncInput);
  assert.equal(first, second);
  const observed: string[] = [];
  const unsubscribe = first.subscribe((progress) => observed.push(progress.stage));
  const outcome = await first.outcome;
  unsubscribe();
  assert.equal(runCount, 1);
  assert.deepEqual(outcome, {
    success: false,
    statusCode: 429,
    code: "GITHUB_RATE_LIMITED",
    message: "GitHub rate limit reached. Try again later.",
  });
  assert.ok(observed.includes("downloading"));
  assert.equal(first.progress.stage, "failed");
});
