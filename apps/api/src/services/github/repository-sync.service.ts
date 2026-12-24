import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Octokit } from "octokit";
import { extractRepositoryArchive, type ExtractionProgress, type ExtractionResult } from "../archive-extraction.service.js";
import { downloadRepositoryArchiveToFile, GitHubDownloadError } from "../github-download.service.js";

export const repositoryStorageDirectory = new URL("../../../storage/repositories/", import.meta.url);
const storagePath = fileURLToPath(repositoryStorageDirectory);

export type RepositorySyncProgress = {
  syncId: string;
  repositoryId: string;
  repository: string;
  status: "running" | "complete" | "failed";
  stage: "checking" | "downloading" | "extracting" | "complete" | "failed";
  message: string;
  downloadedBytes: number;
  totalDownloadBytes: number | null;
  extractedFiles: number;
  totalEntries: number;
  extractedBytes: number;
  skippedFiles: number;
  localCopyAvailable: boolean;
};

export type RepositorySyncInput = {
  repositoryId: string;
  fullName: string;
  owner: string;
  name: string;
  branch: string;
  isPrivate: boolean;
  token?: string;
};

export type RepositorySyncResult = {
  alreadySynchronized: boolean;
  extraction: Pick<ExtractionResult, "extractedFiles" | "skippedFiles" | "totalBytes">;
  commit: string;
};

export type RepositorySyncOutcome =
  | { success: true; result: RepositorySyncResult }
  | { success: false; statusCode: number; code: string; message: string };

export type RepositorySyncJob = {
  progress: RepositorySyncProgress;
  outcome: Promise<RepositorySyncOutcome>;
  subscribe: (listener: (progress: RepositorySyncProgress) => void) => () => void;
};

type SyncDependencies = {
  storageDirectory: string;
  getRemoteCommit: (input: RepositorySyncInput) => Promise<string>;
  download: typeof downloadRepositoryArchiveToFile;
  extract: typeof extractRepositoryArchive;
};

async function isDirectoryAvailable(directory: string) {
  try {
    const metadata = await lstat(directory);
    return metadata.isDirectory() && !metadata.isSymbolicLink();
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return false;
    throw new GitHubDownloadError("Repository storage cannot be accessed. Check API storage permissions.", 500);
  }
}

function statePath(storageDirectory: string, repositoryId: string) {
  return path.join(storageDirectory, `${repositoryId}.sync.json`);
}

async function readSynchronizedCommit(storageDirectory: string, repositoryId: string) {
  let contents: string;
  try {
    contents = await readFile(statePath(storageDirectory, repositoryId), "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw new GitHubDownloadError("Repository synchronization state cannot be accessed.", 500);
  }
  try {
    const state = JSON.parse(contents) as { commit?: unknown };
    return typeof state.commit === "string" ? state.commit : null;
  } catch {
    return null;
  }
}

function githubApiError(error: unknown, isPrivate: boolean): GitHubDownloadError {
  const value = error && typeof error === "object" ? error as {
    status?: number;
    response?: { headers?: Record<string, string | number | undefined> };
  } : {};
  const status = value.status ?? 502;
  const headers = value.response?.headers ?? {};
  const remaining = headers["x-ratelimit-remaining"];
  const retryAfter = headers["retry-after"];
  const message = error instanceof Error ? error.message : "";
  if (status === 401) return new GitHubDownloadError("GitHub authorization expired. Reconnect your GitHub account.", 401);
  if (status === 429 || (status === 403 && (remaining === "0" || remaining === 0 || retryAfter || /rate limit/i.test(message)))) {
    const reset = Number(headers["x-ratelimit-reset"]);
    const retryMessage = Number.isFinite(reset) && reset > 0
      ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString()}.`
      : " Try again later.";
    return new GitHubDownloadError(`GitHub rate limit reached.${retryMessage}`, 429);
  }
  if (status === 403) return new GitHubDownloadError("GitHub denied repository access. Check that the connected account has repository read permission.", 403);
  if (status === 404) {
    return new GitHubDownloadError(isPrivate
      ? "GitHub could not access this private repository. Reconnect an account with repository read permission."
      : "GitHub repository or branch was not found.", 404);
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new GitHubDownloadError("The GitHub request timed out. Retry the synchronization.", 502);
  }
  return new GitHubDownloadError("Unable to check the repository on GitHub. Check the network and retry.", 502);
}

async function getRemoteCommit(input: RepositorySyncInput) {
  if (input.isPrivate && !input.token) {
    throw new GitHubDownloadError("Connect GitHub with read access to synchronize this private repository.", 409);
  }
  try {
    const octokit = new Octokit(input.token
      ? { auth: input.token, request: { timeout: 30_000 } }
      : { request: { timeout: 30_000 } });
    const response = await octokit.rest.repos.getBranch({
      owner: input.owner,
      repo: input.name,
      branch: input.branch,
    });
    return response.data.commit.sha;
  } catch (error) {
    throw githubApiError(error, input.isPrivate);
  }
}

export async function synchronizeRepository(
  input: RepositorySyncInput,
  report: (progress: Partial<RepositorySyncProgress>) => void,
  dependencies: Partial<SyncDependencies> = {},
): Promise<RepositorySyncResult> {
  const repositoryId = input.repositoryId;
  if (!/^[0-9a-f-]{36}$/i.test(repositoryId)) {
    throw new GitHubDownloadError("Repository ID is invalid.", 400);
  }
  const storageDirectory = dependencies.storageDirectory ?? storagePath;
  const getHead = dependencies.getRemoteCommit ?? getRemoteCommit;
  const download = dependencies.download ?? downloadRepositoryArchiveToFile;
  const extract = dependencies.extract ?? extractRepositoryArchive;
  const destination = path.join(storageDirectory, repositoryId);
  const localCopyAvailable = await isDirectoryAvailable(destination);
  report({ stage: "checking", message: `Checking ${input.fullName} on GitHub.`, localCopyAvailable });

  const commit = await getHead(input);
  const existingCommit = localCopyAvailable ? await readSynchronizedCommit(storageDirectory, repositoryId) : null;
  if (localCopyAvailable && existingCommit === commit) {
    return {
      alreadySynchronized: true,
      commit,
      extraction: { extractedFiles: 0, skippedFiles: 0, totalBytes: 0 },
    };
  }

  await mkdir(storageDirectory, { recursive: true });
  const staging = `${destination}.staging-${randomUUID()}`;
  const backup = `${destination}.backup-${randomUUID()}`;
  const state = statePath(storageDirectory, repositoryId);
  const stateStaging = `${state}.staging-${randomUUID()}`;
  const stateBackup = `${state}.backup-${randomUUID()}`;
  let archivePath: string | undefined;
  let oldRepositoryMoved = false;
  let oldStateMoved = false;
  let newRepositoryActivated = false;
  let newStateActivated = false;

  try {
    const archive = await download({
      owner: input.owner,
      repository: input.name,
      commit,
      token: input.token,
      isPrivate: input.isPrivate,
      storageDirectory,
      onProgress: ({ downloadedBytes, totalBytes }) => report({
        stage: "downloading",
        message: totalBytes
          ? `Downloading ${input.fullName}: ${formatBytes(downloadedBytes)} of ${formatBytes(totalBytes)}.`
          : `Downloading ${input.fullName}: ${formatBytes(downloadedBytes)} received.`,
        downloadedBytes,
        totalDownloadBytes: totalBytes,
        localCopyAvailable,
      }),
    });
    archivePath = archive.archivePath;
    report({ stage: "extracting", message: `Extracting ${input.fullName}.`, localCopyAvailable });
    const extraction = await extract(archivePath, staging, {
      stripRootDirectory: true,
      onProgress: (progress: ExtractionProgress) => report({
        stage: "extracting",
        message: `Extracting ${input.fullName}: ${progress.extractedFiles.toLocaleString()} files.`,
        extractedFiles: progress.extractedFiles,
        totalEntries: progress.totalEntries,
        extractedBytes: progress.extractedBytes,
        skippedFiles: progress.skippedFiles,
        localCopyAvailable,
      }),
    });
    const stateContents = JSON.stringify({
      repositoryId,
      fullName: input.fullName,
      branch: input.branch,
      commit,
      synchronizedAt: new Date().toISOString(),
      extractedFiles: extraction.extractedFiles,
    });
    await writeFile(stateStaging, stateContents, { encoding: "utf8", flag: "wx", mode: 0o600 });

    try {
      await rename(destination, backup);
      oldRepositoryMoved = true;
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    }
    try {
      await rename(state, stateBackup);
      oldStateMoved = true;
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    }
    try {
      await rename(staging, destination);
      newRepositoryActivated = true;
      await rename(stateStaging, state);
      newStateActivated = true;
    } catch (error) {
      if (newStateActivated) await rm(state, { force: true });
      if (newRepositoryActivated) await rm(destination, { recursive: true, force: true });
      if (oldRepositoryMoved) await rename(backup, destination);
      if (oldStateMoved) await rename(stateBackup, state);
      throw error;
    }
    if (oldRepositoryMoved) await rm(backup, { recursive: true, force: true });
    if (oldStateMoved) await rm(stateBackup, { force: true });
    return {
      alreadySynchronized: false,
      commit,
      extraction: {
        extractedFiles: extraction.extractedFiles,
        skippedFiles: extraction.skippedFiles,
        totalBytes: extraction.totalBytes,
      },
    };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    await rm(stateStaging, { force: true });
    if (oldRepositoryMoved && !newRepositoryActivated) await rename(backup, destination);
    if (oldStateMoved && !newStateActivated) await rename(stateBackup, state);
    if (error instanceof GitHubDownloadError) throw error;
    if (error && typeof error === "object" && "code" in error && error.code === "ENOSPC") {
      throw new GitHubDownloadError("Server storage is full. The previous repository files were retained.", 507);
    }
    if (error instanceof Error && /archive|extract|entry|compression|unsafe|limit/i.test(error.message)) {
      throw new GitHubDownloadError(error.message, 413);
    }
    throw new GitHubDownloadError("Repository synchronization failed. The previous repository files were retained.", 500);
  } finally {
    if (archivePath) await rm(archivePath, { force: true });
  }
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export class RepositorySyncManager {
  private readonly active = new Map<string, RepositorySyncJob>();

  constructor(
    private readonly runner: typeof synchronizeRepository = synchronizeRepository,
    private readonly dependencies: Partial<SyncDependencies> = {},
  ) {}

  start(input: RepositorySyncInput): RepositorySyncJob {
    const existing = this.active.get(input.repositoryId);
    if (existing) return existing;

    const syncId = randomUUID();
    const listeners = new Set<(progress: RepositorySyncProgress) => void>();
    let progress: RepositorySyncProgress = {
      syncId,
      repositoryId: input.repositoryId,
      repository: input.fullName,
      status: "running",
      stage: "checking",
      message: `Checking ${input.fullName} on GitHub.`,
      downloadedBytes: 0,
      totalDownloadBytes: null,
      extractedFiles: 0,
      totalEntries: 0,
      extractedBytes: 0,
      skippedFiles: 0,
      localCopyAvailable: false,
    };
    const publish = (next: Partial<RepositorySyncProgress>) => {
      progress = { ...progress, ...next };
      for (const listener of listeners) listener(progress);
    };
    const job = {
      get progress() { return progress; },
      outcome: Promise.resolve({ success: false, statusCode: 500, code: "SYNC_FAILED", message: "Repository synchronization failed." } as RepositorySyncOutcome),
      subscribe(listener: (next: RepositorySyncProgress) => void) {
        listeners.add(listener);
        listener(progress);
        return () => listeners.delete(listener);
      },
    } satisfies RepositorySyncJob;
    this.active.set(input.repositoryId, job);
    job.outcome = this.runner(input, publish, this.dependencies).then((result): RepositorySyncOutcome => {
      publish({
        status: "complete",
        stage: "complete",
        message: result.alreadySynchronized
          ? `${input.fullName} is already up to date.`
          : `${input.fullName} synchronized successfully.`,
        extractedFiles: result.extraction.extractedFiles,
        extractedBytes: result.extraction.totalBytes,
        skippedFiles: result.extraction.skippedFiles,
        localCopyAvailable: true,
      });
      return { success: true, result };
    }).catch((error: unknown): RepositorySyncOutcome => {
      const failure = error instanceof GitHubDownloadError
        ? error
        : new GitHubDownloadError("Repository synchronization failed. Retry the operation.", 500);
      const code = failure.statusCode === 401 ? "GITHUB_AUTH_EXPIRED"
        : failure.statusCode === 403 ? "GITHUB_PERMISSION_DENIED"
          : failure.statusCode === 404 ? "GITHUB_REPOSITORY_NOT_FOUND"
            : failure.statusCode === 429 ? "GITHUB_RATE_LIMITED"
              : failure.statusCode === 409 ? "GITHUB_NOT_CONNECTED"
                : failure.statusCode === 413 ? "REPOSITORY_LIMIT_EXCEEDED"
                  : failure.statusCode === 507 ? "STORAGE_LIMIT_EXCEEDED"
                    : "REPOSITORY_SYNC_FAILED";
      publish({
        status: "failed",
        stage: "failed",
        message: failure.message,
        localCopyAvailable: progress.localCopyAvailable,
      });
      console.error("GitHub repository synchronization failed", {
        repositoryId: input.repositoryId,
        code,
        statusCode: failure.statusCode,
      });
      return { success: false, statusCode: failure.statusCode, code, message: failure.message };
    }).finally(() => {
      if (this.active.get(input.repositoryId) === job) this.active.delete(input.repositoryId);
    });
    return job;
  }
}

export const repositorySyncManager = new RepositorySyncManager();
