import type { ApiClient } from "../api/client.js";
import type { EvidenceSnippet, Repository, Workspace } from "../api/types.js";
import type { CommandContext } from "../cli/context.js";
import { NotFoundError, UsageError } from "../util/errors.js";
import { formatBytes } from "../ui/output.js";

export async function listRepositories(client: ApiClient): Promise<Repository[]> {
  const response = await client.get<{ repositories: Repository[] }>("/repositories");
  return response.repositories ?? [];
}

export async function resolveRepository(client: ApiClient, reference: string): Promise<Repository> {
  const repositories = await listRepositories(client);
  const needle = reference.trim();
  if (!needle) throw new UsageError("Repository reference cannot be empty.");

  const exact = repositories.find((repository) => repository.id === needle);
  if (exact) return exact;

  const lowered = needle.toLowerCase();
  const byFullName = repositories.filter(
    (repository) =>
      repository.fullName.toLowerCase() === lowered || repository.name.toLowerCase() === lowered,
  );
  if (byFullName.length === 1) return byFullName[0]!;
  if (byFullName.length > 1) {
    throw new UsageError(
      `Repository reference "${needle}" is ambiguous. Use the full repository ID.`,
      byFullName.map((repository) => `${repository.id}  ${repository.fullName}`).join("\n"),
    );
  }

  const byPrefix = repositories.filter((repository) => repository.id.startsWith(needle));
  if (byPrefix.length === 1) return byPrefix[0]!;
  if (byPrefix.length > 1) {
    throw new UsageError(
      `Repository ID prefix "${needle}" matches multiple repositories. Use more characters.`,
      byPrefix.map((repository) => `${repository.id}  ${repository.fullName}`).join("\n"),
    );
  }

  throw new NotFoundError(
    `Repository "${needle}" was not found in your CODEMIND account.`,
    repositories.length
      ? `Run \`codemind repos list\` to see available repositories.`
      : "Import one first with `codemind repos import https://github.com/owner/repo`.",
  );
}

export function configuredRepositoryId(context: CommandContext, explicit?: string): string | undefined {
  return explicit || context.config.load().defaultRepositoryId;
}

export async function resolveConfiguredRepository(
  context: CommandContext,
  client: ApiClient,
  explicit?: string,
): Promise<Repository> {
  const reference = configuredRepositoryId(context, explicit);
  if (!reference) {
    throw new UsageError(
      "No repository selected.",
      "Pass --repo <id|owner/name> or select a default with `codemind repos use <id>`.",
    );
  }
  return resolveRepository(client, reference);
}

export async function listWorkspaces(client: ApiClient, includeArchived = false): Promise<Workspace[]> {
  const suffix = includeArchived ? "?includeArchived=true" : "";
  const response = await client.get<{ workspaces: Workspace[] }>(`/ide/workspaces${suffix}`);
  return response.workspaces ?? [];
}

export async function resolveWorkspace(client: ApiClient, reference: string): Promise<Workspace> {
  const workspaces = await listWorkspaces(client, true);
  const needle = reference.trim();
  if (!needle) throw new UsageError("Workspace reference cannot be empty.");

  const exact = workspaces.find((workspace) => workspace.id === needle);
  if (exact) return exact;

  const lowered = needle.toLowerCase();
  const byName = workspaces.filter((workspace) => workspace.name.toLowerCase() === lowered);
  if (byName.length === 1) return byName[0]!;

  const byPrefix = workspaces.filter((workspace) => workspace.id.startsWith(needle));
  if (byPrefix.length === 1) return byPrefix[0]!;
  if (byPrefix.length > 1) {
    throw new UsageError(
      `Workspace ID prefix "${needle}" matches multiple workspaces.`,
      byPrefix.map((workspace) => `${workspace.id}  ${workspace.name}`).join("\n"),
    );
  }

  throw new NotFoundError(
    `Workspace "${needle}" was not found.`,
    workspaces.length
      ? "Run `codemind workspaces list` to see your workspaces."
      : "Create one with `codemind workspaces create --repo <id>`.",
  );
}

export async function resolveConfiguredWorkspace(
  context: CommandContext,
  client: ApiClient,
  explicit?: string,
): Promise<Workspace> {
  const reference = explicit || context.config.load().defaultWorkspaceId;
  if (!reference) {
    throw new UsageError(
      "No workspace selected.",
      "Pass --workspace <id> or select a default with `codemind workspaces use <id>`.",
    );
  }
  return resolveWorkspace(client, reference);
}

export function messageFromPositionals(values: readonly string[]): string {
  return values.join(" ").trim();
}

export function truncate(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, Math.max(0, limit - 40))}\n... [truncated ${value.length - limit + 40} characters]`;
}

export function formatEvidence(evidence: EvidenceSnippet[] | null | undefined): string {
  if (!evidence || evidence.length === 0) return "";
  return evidence
    .map((snippet) => {
      const symbol = snippet.symbolName ? ` ${snippet.symbolName}` : "";
      return `  - ${snippet.path}:${snippet.startLine}-${snippet.endLine}${symbol} (${formatBytes(snippet.content.length)})`;
    })
    .join("\n");
}
