import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { finished } from "node:stream/promises";

export const MAX_REPOSITORY_ARCHIVE_BYTES = 1024 * 1024 * 1024;

export class GitHubDownloadError extends Error {
  constructor(message: string, readonly statusCode = 502) {
    super(message);
    this.name = "GitHubDownloadError";
  }
}

export type ArchiveDownloadProgress = {
  downloadedBytes: number;
  totalBytes: number | null;
};

function responseError(response: Response, isPrivate: boolean) {
  if (response.status === 401) {
    return new GitHubDownloadError("GitHub authorization expired. Reconnect your GitHub account.", 401);
  }
  if (response.status === 429 ||
      (response.status === 403 && (response.headers.get("x-ratelimit-remaining") === "0" ||
        response.headers.get("retry-after")))) {
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    const resetMessage = Number.isFinite(reset) && reset > 0
      ? ` Try again after ${new Date(reset * 1000).toLocaleTimeString()}.`
      : " Try again later.";
    return new GitHubDownloadError(`GitHub rate limit reached.${resetMessage}`, 429);
  }
  if (response.status === 403) {
    return new GitHubDownloadError("GitHub denied repository access. Check that the connected account has repository read permission.", 403);
  }
  if (response.status === 404) {
    return new GitHubDownloadError(isPrivate
      ? "GitHub could not access this private repository. Reconnect an account with repository read permission."
      : "GitHub repository or branch was not found.", 404);
  }
  return new GitHubDownloadError(`GitHub could not download this repository (HTTP ${response.status}).`, 502);
}

export async function downloadRepositoryArchiveToFile(
  input: {
    owner: string;
    repository: string;
    commit: string;
    token?: string;
    isPrivate: boolean;
    storageDirectory: string;
    onProgress?: (progress: ArchiveDownloadProgress) => void;
    fetcher?: typeof fetch;
  },
) {
  const { owner, repository, commit, token, isPrivate, storageDirectory, onProgress } = input;
  if (!/^[a-zA-Z0-9-]+$/.test(owner) ||
      !/^[a-zA-Z0-9._-]+$/.test(repository) ||
      !/^[a-f0-9]{7,64}$/i.test(commit)) {
    throw new GitHubDownloadError("Invalid repository information.", 400);
  }

  const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}/zipball/${encodeURIComponent(commit)}`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "CODEMIND",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await (input.fetcher ?? fetch)(apiUrl, {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(5 * 60_000),
    });
  } catch (cause) {
    const message = cause instanceof Error && cause.name === "TimeoutError"
      ? "GitHub repository download timed out. Retry the synchronization."
      : "Connection to GitHub was interrupted. Check the network and retry.";
    throw new GitHubDownloadError(message, 502);
  }

  if (!response.ok) throw responseError(response, isPrivate);
  if (response.url) {
    const finalUrl = new URL(response.url);
    if (finalUrl.protocol !== "https:" || !["api.github.com", "codeload.github.com"].includes(finalUrl.hostname)) {
      throw new GitHubDownloadError("GitHub returned an unexpected download destination.", 502);
    }
  }
  if (!response.body) throw new GitHubDownloadError("GitHub returned an empty repository archive.", 502);

  const declaredBytes = Number(response.headers.get("content-length"));
  const totalBytes = Number.isFinite(declaredBytes) && declaredBytes > 0 ? declaredBytes : null;
  if (totalBytes !== null && totalBytes > MAX_REPOSITORY_ARCHIVE_BYTES) {
    throw new GitHubDownloadError("Repository archive exceeds the 1 GB download limit.", 413);
  }

  await mkdir(storageDirectory, { recursive: true });
  const archivePath = path.join(storageDirectory, `.repository-${randomUUID()}.zip`);
  const output = createWriteStream(archivePath, { flags: "wx", mode: 0o600 });
  let downloadedBytes = 0;
  try {
    for await (const chunk of response.body) {
      downloadedBytes += chunk.byteLength;
      if (downloadedBytes > MAX_REPOSITORY_ARCHIVE_BYTES) {
        throw new GitHubDownloadError("Repository archive exceeds the 1 GB download limit.", 413);
      }
      if (!output.write(chunk)) await once(output, "drain");
      onProgress?.({ downloadedBytes, totalBytes });
    }
    output.end();
    await finished(output);
    if (downloadedBytes === 0) throw new GitHubDownloadError("GitHub returned an empty repository archive.", 502);
    return { archivePath, size: downloadedBytes, fileName: `${repository}.zip` };
  } catch (cause) {
    output.destroy();
    await rm(archivePath, { force: true });
    if (cause instanceof GitHubDownloadError) throw cause;
    throw new GitHubDownloadError("Repository download was interrupted. Retry the synchronization.", 502);
  }
}
