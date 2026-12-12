const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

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

type SyncErrorPayload = { message?: string; code?: string };

export async function synchronizeGitHubRepository(
  repositoryId: string,
  onProgress: (progress: RepositorySyncProgress) => void,
): Promise<RepositorySyncProgress> {
  const response = await fetch(`${API_URL}/repositories/${encodeURIComponent(repositoryId)}/sync`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as SyncErrorPayload;
    throw new Error(payload.message || `Repository sync request failed (${response.status}).`);
  }
  if (!response.body) throw new Error("The server did not provide repository sync progress.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let latest: RepositorySyncProgress | undefined;
  const consume = (chunk: string, final = false) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = final ? "" : lines.pop() ?? "";
    if (final && lines[lines.length - 1] === "") lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let progress: RepositorySyncProgress;
      try {
        progress = JSON.parse(line) as RepositorySyncProgress;
      } catch {
        throw new Error("The server returned invalid repository sync progress.");
      }
      if (!progress || typeof progress.message !== "string" ||
          !["running", "complete", "failed"].includes(progress.status)) {
        throw new Error("The server returned incomplete repository sync progress.");
      }
      latest = progress;
      onProgress(progress);
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      consume(done ? decoder.decode() : decoder.decode(value, { stream: true }), done);
      if (done) break;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof Error) throw error;
    throw new Error("The repository sync connection was interrupted.", { cause: error });
  }

  if (latest?.status === "failed") throw new Error(latest.message);
  if (latest?.status !== "complete") {
    throw new Error("Repository sync ended before the server confirmed completion.");
  }
  return latest;
}
