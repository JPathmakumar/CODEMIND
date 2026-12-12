
import { useEffect, useState } from "react";
const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");
import {
  GitBranch,
  Upload,
  FolderGit2,
  ArrowRight,
  FileArchive,
  ExternalLink,
  Trash2,
  AlertTriangle,
  X,
} from "lucide-react";
import { synchronizeGitHubRepository, type RepositorySyncProgress } from "../services/repository-sync";

interface RepositoryResponse {
  success: boolean;
  repository?: {
    id: number;
    name: string;
    fullName: string;
    description: string | null;
    url: string;
    language: string | null;
    stars: number;
    forks: number;
    defaultBranch: string;
    isPrivate: boolean;
    codemindId?: string;
  };
  message?: string;
}

interface SavedRepository {
  id: string;
  githubId: string;
  name: string;
  fullName: string;
  description: string | null;
  url: string;
  language: string | null;
  stars: number;
  forks: number;
  defaultBranch: string;
  isPrivate: boolean;
  createdAt: string;
  updatedAt: string;
}
interface GitHubRepository {
  id: string; name: string; fullName: string; description: string | null; url: string;
  language: string | null; stars: number; forks: number; defaultBranch: string; isPrivate: boolean;
}

function Repositories() {
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [error, setError] = useState("");
  const [repositories, setRepositories] = useState<SavedRepository[]>([]);

  const [connectedRepository, setConnectedRepository] =
    useState<NonNullable<RepositoryResponse["repository"]> | null>(null);

  const [repositoryToDelete, setRepositoryToDelete] =
    useState<SavedRepository | null>(null);

  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteSuccess, setDeleteSuccess] = useState("");
  const [githubRepositories, setGithubRepositories] = useState<GitHubRepository[]>([]);
  const [githubConnected, setGithubConnected] = useState(false);
  const [githubError, setGithubError] = useState("");
  const [importingGitHubId, setImportingGitHubId] = useState("");
  const [repositorySyncProgress, setRepositorySyncProgress] = useState<RepositorySyncProgress | null>(null);
  const [repositorySyncError, setRepositorySyncError] = useState("");

  async function synchronizeRepository(repositoryId: string) {
    setRepositorySyncProgress(null);
    setRepositorySyncError("");
    try {
      await synchronizeGitHubRepository(repositoryId, setRepositorySyncProgress);
    } catch (reason) {
      setRepositorySyncError(reason instanceof Error ? reason.message : "Repository synchronization failed.");
    }
  }

  async function fetchRepositories() {
    try {
      const response = await fetch(
        `${API_URL}/repositories`, { credentials: "include" }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error("Failed to load repositories.");
      }

      setRepositories(data.repositories);
    } catch (err) {
      console.error("Repository loading error:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load repositories."
      );
    } finally {
      setIsFetching(false);
    }
  }

  useEffect(() => {
    void Promise.resolve().then(fetchRepositories);
    fetch(`${API_URL}/repositories/github`, { credentials: "include" }).then(async (response) => {
      const data = await response.json();
      if (response.status === 409 && data.code === "GITHUB_NOT_CONNECTED") return;
      if (!response.ok || !data.success) throw new Error(data.message || "Unable to retrieve GitHub repositories.");
      setGithubConnected(true);
      setGithubRepositories(data.repositories);
    }).catch((reason: unknown) => setGithubError(reason instanceof Error ? reason.message : "Unable to retrieve GitHub repositories."));
  }, []);

  async function importGitHubRepository(repository: GitHubRepository) {
    setImportingGitHubId(repository.id); setError("");
    try {
      const response = await fetch(`${API_URL}/repositories/import`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: repository.url }) });
      const data: RepositoryResponse = await response.json();
      if (!response.ok || !data.success) throw new Error(data.message || "Unable to import the repository.");
      setConnectedRepository(data.repository ?? null);
      setIsFetching(true); await fetchRepositories();
      if (!data.repository?.codemindId) throw new Error("The repository was saved, but its CODEMIND workspace ID was not returned.");
      await synchronizeRepository(data.repository.codemindId);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to import the repository."); }
    finally { setImportingGitHubId(""); }
  }

  async function handleConnect() {
    setError("");
    setConnectedRepository(null);
    setDeleteSuccess("");

    if (!repositoryUrl.trim()) {
      setError("Please enter a GitHub repository URL.");
      return;
    }

    setIsLoading(true);

    try {
      const response = await fetch(
        `${API_URL}/repositories/import`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            url: repositoryUrl.trim(),
          }),
        }
      );

      const data: RepositoryResponse = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || "Failed to validate repository."
        );
      }

      setConnectedRepository(data.repository ?? null);

      setIsFetching(true);
      await fetchRepositories();

      setRepositoryUrl("");
      if (!data.repository?.codemindId) throw new Error("The repository was saved, but its CODEMIND workspace ID was not returned.");
      await synchronizeRepository(data.repository.codemindId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to connect to CODEMIND API."
      );
    } finally {
      setIsLoading(false);
    }
  }

  async function handleDeleteRepository() {
    if (!repositoryToDelete || isDeleting) return;

    setIsDeleting(true);
    setDeleteError("");
    setDeleteSuccess("");

    try {
      const response = await fetch(
        `${API_URL}/repositories/${repositoryToDelete.id}`,
        {
          method: "DELETE",
          credentials: "include",
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || "Failed to delete repository."
        );
      }

      const deletedName = repositoryToDelete.fullName;

      setRepositories((current) =>
        current.filter(
          (repo) => repo.id !== repositoryToDelete.id
        )
      );

      setRepositoryToDelete(null);
      setDeleteSuccess(`${deletedName} was deleted successfully.`);

      if (
        connectedRepository?.fullName === deletedName
      ) {
        setConnectedRepository(null);
      }
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : "Unable to delete repository."
      );
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div className="repository-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">YOUR WORKSPACE</p>
          <h1>Repositories</h1>
          <p>Connect and manage your codebases.</p>
        </div>
      </div>

      <div className="import-grid">
        <section className="import-card">
          <div className="import-icon">
            <GitBranch size={25} />
          </div>

          <h2>Import from GitHub</h2>

          <p>
            Connect a GitHub repository to start understanding
            its architecture and code.
          </p>

          <label htmlFor="repository-url">
            Repository URL
          </label>

          <input
            id="repository-url"
            type="url"
            placeholder="https://github.com/username/repository"
            value={repositoryUrl}
            onChange={(event) => {
              setRepositoryUrl(event.target.value);
              setError("");
              setConnectedRepository(null);
            }}
          />

          <button
            className="import-button"
            onClick={handleConnect}
            disabled={isLoading}
          >
            {isLoading ? "Connecting and syncing…" : "Connect repository"}
            {!isLoading && <ArrowRight size={17} />}
          </button>

          {error && (
            <div className="repository-message error" role="alert">
              {error}
            </div>
          )}

          {connectedRepository && (
            <div className="repository-message success">
              <div className="repository-card-header">
                <div>
                  <span className="repository-status">
                    {connectedRepository.isPrivate
                      ? "Private"
                      : "Public"} repository
                  </span>

                  <h3>{connectedRepository.fullName}</h3>
                </div>

                <GitBranch size={24} />
              </div>

              <p>
                {connectedRepository.description ||
                  "No repository description available."}
              </p>

              <div className="repository-stats">
                <div>
                  <strong>
                    {connectedRepository.language || "Unknown"}
                  </strong>
                  <span>Language</span>
                </div>

                <div>
                  <strong>
                    {connectedRepository.stars.toLocaleString()}
                  </strong>
                  <span>Stars</span>
                </div>

                <div>
                  <strong>
                    {connectedRepository.forks.toLocaleString()}
                  </strong>
                  <span>Forks</span>
                </div>
              </div>

              <div className="repository-branch">
                <span>Default branch</span>
                <strong>{connectedRepository.defaultBranch}</strong>
              </div>
              <div className="repository-sync-progress" role="status" aria-live="polite">
                <strong>{repositorySyncProgress?.repository ?? connectedRepository.fullName}</strong>
                <span>{repositorySyncProgress?.message ?? "Preparing repository synchronization…"}</span>
                {repositorySyncProgress?.stage === "downloading" && (
                  <progress
                    max={repositorySyncProgress.totalDownloadBytes ?? undefined}
                    value={repositorySyncProgress.totalDownloadBytes ? repositorySyncProgress.downloadedBytes : undefined}
                    aria-label="Repository download progress"
                  />
                )}
                {repositorySyncProgress?.stage === "extracting" && (
                  <small>Extracted {repositorySyncProgress.extractedFiles.toLocaleString()} files · {repositorySyncProgress.totalEntries.toLocaleString()} entries processed · {repositorySyncProgress.skippedFiles.toLocaleString()} excluded</small>
                )}
                <small>Limits: 1 GB archive, 2 GB extracted, 100 MB per file, 100,000 archive entries.</small>
                {repositorySyncError && <span className="repository-sync-error" role="alert">{repositorySyncError}</span>}
              </div>

              <a
                href={connectedRepository.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                View repository on GitHub
                <ArrowRight size={15} />
              </a>
            </div>
          )}
        </section>

        <section className="import-card">
          <div className="import-icon">
            <Upload size={25} />
          </div>

          <h2>Upload ZIP file</h2>

          <p>
            Import a project directly from your computer
            using a ZIP archive.
          </p>

          <div className="upload-area">
            <FileArchive size={30} />

            <strong>Choose a ZIP file</strong>

            <span>ZIP archives only</span>

            <input
              type="file"
              accept=".zip,application/zip"
              aria-label="Choose a ZIP archive"
            />
          </div>
        </section>
      </div>

      <section className="github-repository-picker">
        <div className="github-repository-heading"><div><p className="eyebrow">AUTHENTICATED CONNECTION</p><h2>Your GitHub repositories</h2><p>Repositories are loaded with your GitHub access and saved only to your CODEMIND account.</p></div>{githubConnected && <a href="/settings">Manage connection</a>}</div>
        {!githubConnected ? <p>{githubError || <>Connect GitHub in <a href="/settings">Settings</a> to list private and public repositories available to your account.</>}</p> : githubRepositories.length ? <div className="github-repository-list">{githubRepositories.map((repository) => <article className="github-repository-row" key={repository.id}><div><strong>{repository.fullName}</strong><small>{repository.isPrivate ? "Private" : "Public"}{repository.language ? ` · ${repository.language}` : ""}</small></div><button className="import-button" disabled={Boolean(importingGitHubId)} onClick={() => void importGitHubRepository(repository)}>{importingGitHubId === repository.id ? "Importing and syncing…" : "Import"}</button></article>)}</div> : <p>No accessible repositories were found in this GitHub account.</p>}
      </section>
      {repositorySyncProgress && !connectedRepository && (
        <section className="repository-sync-progress" role="status" aria-live="polite">
          <strong>{repositorySyncProgress.repository}</strong>
          <span>{repositorySyncProgress.message}</span>
          {repositorySyncProgress.stage === "downloading" && (
            <progress
              max={repositorySyncProgress.totalDownloadBytes ?? undefined}
              value={repositorySyncProgress.totalDownloadBytes ? repositorySyncProgress.downloadedBytes : undefined}
              aria-label="Repository download progress"
            />
          )}
          {repositorySyncProgress.stage === "extracting" && (
            <small>Extracted {repositorySyncProgress.extractedFiles.toLocaleString()} files · {repositorySyncProgress.totalEntries.toLocaleString()} entries processed · {repositorySyncProgress.skippedFiles.toLocaleString()} excluded</small>
          )}
          <small>Limits: 1 GB archive, 2 GB extracted, 100 MB per file, 100,000 archive entries.</small>
          {repositorySyncError && <span className="repository-sync-error" role="alert">{repositorySyncError}</span>}
        </section>
      )}

      {deleteSuccess && (
        <div className="repository-message success" role="status">
          {deleteSuccess}
        </div>
      )}

      {deleteError && !repositoryToDelete && (
        <div className="repository-message error" role="alert">
          {deleteError}
        </div>
      )}

      <section className="repository-list">
        <div className="repository-list-heading">
          <div>
            <h2>Your repositories</h2>
            <p>Projects connected to CODEMIND.</p>
          </div>

          <FolderGit2 size={22} />
        </div>

        {isFetching ? (
          <div className="repository-empty">
            <p>Loading your repositories...</p>
          </div>
        ) : repositories.length === 0 ? (
          <div className="repository-empty">
            <FolderGit2 size={30} />
            <h3>No repositories connected</h3>
            <p>Import your first project to get started.</p>
          </div>
        ) : (
          <div className="saved-repository-grid">
            {repositories.map((repo) => (
              <article
                className="saved-repository-card"
                key={repo.id}
              >
                <div className="repository-card-header">
                  <div>
                    <span className="repository-status">
                      {repo.isPrivate ? "Private" : "Public"} repository
                    </span>

                    <h3>{repo.fullName}</h3>
                  </div>

                  <GitBranch size={22} />
                </div>

                <p>
                  {repo.description ||
                    "No repository description available."}
                </p>

                <div className="repository-stats">
                  <div>
                    <strong>{repo.language || "Unknown"}</strong>
                    <span>Language</span>
                  </div>

                  <div>
                    <strong>{repo.stars.toLocaleString()}</strong>
                    <span>Stars</span>
                  </div>

                  <div>
                    <strong>{repo.forks.toLocaleString()}</strong>
                    <span>Forks</span>
                  </div>
                </div>

                <div className="repository-branch">
                  <span>Default branch</span>
                  <strong>{repo.defaultBranch}</strong>
                </div>

                <div className="repository-card-actions">
                  <a
                    href={repo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View on GitHub
                    <ExternalLink size={15} />
                  </a>

                  <button
                    type="button"
                    className="repository-sync-button"
                    disabled={repositorySyncProgress?.status === "running"}
                    onClick={() => void synchronizeRepository(repo.id)}
                  >
                    {repositorySyncProgress?.repositoryId === repo.id && repositorySyncProgress.status === "running" ? "Syncing…" : "Sync"}
                  </button>

                  <button
                    type="button"
                    className="repository-delete-button"
                    onClick={() => {
                      setDeleteError("");
                      setRepositoryToDelete(repo);
                    }}
                    aria-label={`Delete ${repo.fullName}`}
                  >
                    <Trash2 size={16} />
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {repositoryToDelete && (
        <div
          className="delete-dialog-backdrop"
          onClick={() => {
            if (!isDeleting) {
              setRepositoryToDelete(null);
              setDeleteError("");
            }
          }}
        >
          <section
            className="delete-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
            aria-describedby="delete-dialog-description"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="delete-dialog-close"
              onClick={() => {
                setRepositoryToDelete(null);
                setDeleteError("");
              }}
              disabled={isDeleting}
              aria-label="Close dialog"
            >
              <X size={19} />
            </button>

            <div className="delete-dialog-icon">
              <AlertTriangle size={27} />
            </div>

            <h2 id="delete-dialog-title">
              Delete repository?
            </h2>

            <p id="delete-dialog-description">
              Are you sure you want to delete{" "}
              <strong>{repositoryToDelete.fullName}</strong>{" "}
              from CODEMIND? Its saved record and downloaded
              source files will be removed. Your original
              GitHub repository will not be affected.
            </p>

            {deleteError && (
              <div className="repository-message error" role="alert">
                {deleteError}
              </div>
            )}

            <div className="delete-dialog-actions">
              <button
                type="button"
                className="delete-cancel-button"
                onClick={() => {
                  setRepositoryToDelete(null);
                  setDeleteError("");
                }}
                disabled={isDeleting}
              >
                Cancel
              </button>

              <button
                type="button"
                className="delete-confirm-button"
                onClick={handleDeleteRepository}
                disabled={isDeleting}
              >
                <Trash2 size={16} />
                {isDeleting ? "Deleting..." : "Delete repository"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default Repositories;
