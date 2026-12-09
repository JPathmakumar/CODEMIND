import type { ApiEnvelope, FileListing, Repository } from "../api/types.js";
import { boolFlag, stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import { shiftContext, type CommandContext } from "../cli/context.js";
import { ApiError, UsageError } from "../util/errors.js";
import { relativeTime, shortId } from "../ui/output.js";
import { isInteractive, promptConfirm, promptLine } from "../ui/prompt.js";
import { listRepositories, resolveRepository } from "./shared.js";

function rest(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

function repositoryRow(repository: Repository): string[] {
  return [
    shortId(repository.id),
    repository.fullName,
    repository.language ?? "-",
    repository.isPrivate ? "private" : "public",
    String(repository.stars),
    relativeTime(repository.updatedAt),
  ];
}

async function repositoryReference(context: CommandContext, required = true): Promise<string | undefined> {
  const reference =
    stringFlag(context.args, "repo") ||
    rest(context).find((value) => !value.startsWith("-"));
  if (!reference && required) {
    throw new UsageError(
      "No repository specified.",
      "Pass --repo <id|owner/name> or set a default with `codemind repos use <id>`.",
    );
  }
  return reference;
}

export async function listRepositoriesCommand(context: CommandContext, clientOverride?: Awaited<ReturnType<typeof createClientBundle>>["client"]): Promise<number> {
  const client = clientOverride ?? createClientBundle(context, { requireSession: true }).client;
  const repositories = await listRepositories(client);

  if (context.output.json) {
    context.output.printJson({ success: true, repositories });
    return 0;
  }
  if (repositories.length === 0) {
    context.output.info("No repositories yet. Import one with `codemind repos import https://github.com/owner/repo`.");
    return 0;
  }
  context.output.table(
    ["ID", "Repository", "Language", "Visibility", "Stars", "Updated"],
    repositories.map(repositoryRow),
  );
  const current = context.config.load().defaultRepositoryId;
  if (current) {
    const match = repositories.find((repository) => repository.id === current);
    context.output.blank();
    context.output.bullet(`Selected: ${match ? match.fullName : current}`);
  }
  return 0;
}

export async function importRepositoryCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  let url = stringFlag(context.args, "url") || rest(context)[0];
  if (!url) {
    if (!isInteractive()) throw new UsageError("A GitHub repository URL is required.", "Pass the URL, for example: codemind repos import https://github.com/owner/repo");
    url = await promptLine("GitHub repository URL: ");
  }
  url = url.trim();
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+\/?$/.test(url)) {
    throw new UsageError(
      "Only standard GitHub repository URLs are supported.",
      "Use the format https://github.com/owner/repository.",
    );
  }

  const result = await client.post<{ success: boolean; repository: { id: number; fullName: string; url: string } }>("/repositories/import", { url });
  // The import response contains the GitHub numeric id; reload saved repositories for the CODEMIND id.
  const repositories = await listRepositories(client);
  const saved = repositories.find((repository) => repository.url.replace(/\.git$/, "") === url.replace(/\/$/, "")) ??
    repositories.find((repository) => repository.fullName.toLowerCase() === result.repository.fullName.toLowerCase());

  if (context.output.json) {
    context.output.printJson({ success: true, imported: result.repository, repository: saved ?? null });
    return 0;
  }

  context.output.success(`Imported ${context.output.bold(result.repository.fullName)}.`);
  if (saved) {
    context.output.keyValue([
      { key: "ID", value: saved.id },
      { key: "Language", value: saved.language ?? "-" },
      { key: "Default branch", value: saved.defaultBranch },
    ]);
    context.output.bullet(`Download the source for analysis: codemind repos download ${saved.id}`);
    context.output.bullet(`Select it as current: codemind repos use ${saved.id}`);
  }
  return 0;
}

export async function repositoryInfoCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const reference = await repositoryReference(context);
  const repository = await resolveRepository(client, reference!);

  let downloaded: boolean | null = null;
  try {
    await client.get<FileListing>(`/files/${repository.id}`, { query: { path: "" } });
    downloaded = true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) downloaded = false;
  }

  if (context.output.json) {
    context.output.printJson({ success: true, repository, downloaded });
    return 0;
  }

  context.output.heading(repository.fullName);
  context.output.keyValue([
    { key: "ID", value: repository.id },
    { key: "Description", value: repository.description ?? "-" },
    { key: "Language", value: repository.language ?? "-" },
    { key: "Visibility", value: repository.isPrivate ? "private" : "public" },
    { key: "Stars", value: String(repository.stars) },
    { key: "Forks", value: String(repository.forks) },
    { key: "Default branch", value: repository.defaultBranch },
    { key: "GitHub", value: repository.url },
    { key: "Source downloaded", value: downloaded === null ? "unknown" : downloaded ? "yes" : "no" },
    { key: "Added", value: repository.createdAt ? new Date(repository.createdAt).toLocaleString() : "-" },
  ]);
  if (downloaded === false) {
    context.output.blank();
    context.output.warn("Source code is not on the server yet. Run `codemind repos download` before analyzing or asking NEXUS.");
  }
  return 0;
}

export async function downloadRepositoryCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const reference = await repositoryReference(context);
  const repository = await resolveRepository(client, reference!);

  const result = await client.post<{
    success: boolean;
    message: string;
    archive: { size: number; fileName: string };
    extraction: { extractedFiles: number; skippedFiles: number; totalBytes: number };
  }>(`/repositories/${repository.id}/download`);

  if (context.output.json) {
    context.output.printJson({ ...result, repository: { id: repository.id, fullName: repository.fullName } });
    return 0;
  }
  context.output.success(result.message || `Downloaded ${repository.fullName}.`);
  context.output.keyValue([
    { key: "Files extracted", value: String(result.extraction?.extractedFiles ?? 0) },
    { key: "Files skipped", value: String(result.extraction?.skippedFiles ?? 0) },
    { key: "Total size", value: `${((result.extraction?.totalBytes ?? 0) / (1024 * 1024)).toFixed(2)} MB` },
    { key: "Archive", value: result.archive?.fileName ?? "-" },
  ]);
  return 0;
}

export async function removeRepositoryCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const reference = await repositoryReference(context);
  const repository = await resolveRepository(client, reference!);

  const assumeYes = boolFlag(context.args, "yes");
  if (!assumeYes) {
    if (!isInteractive()) throw new UsageError("Confirmation required.", "Re-run with --yes to delete the repository.");
    const confirmed = await promptConfirm(
      `Delete ${repository.fullName} and its downloaded source from CODEMIND? This cannot be undone.`,
    );
    if (!confirmed) {
      context.output.warn("Cancelled.");
      return 0;
    }
  }

  const result = await client.delete<{ success: boolean; message: string; sourceFilesDeleted?: boolean }>(`/repositories/${repository.id}`);
  if (context.output.json) {
    context.output.printJson({ ...result, repository: { id: repository.id, fullName: repository.fullName } });
    return 0;
  }
  context.output.success(result.message || `Removed ${repository.fullName}.`);
  if (result.sourceFilesDeleted === false) context.output.warn("Repository record deleted, but source files could not be removed from disk.");

  const config = context.config.load();
  if (config.defaultRepositoryId === repository.id) {
    delete config.defaultRepositoryId;
    context.config.save(config);
    context.output.bullet("Cleared the selected repository.");
  }
  return 0;
}

export async function useRepositoryCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const reference = await repositoryReference(context);
  const repository = await resolveRepository(client, reference!);
  const config = context.config.load();
  config.defaultRepositoryId = repository.id;
  context.config.save(config);
  if (context.output.json) context.output.printJson({ success: true, repository: { id: repository.id, fullName: repository.fullName } });
  else context.output.success(`Selected repository ${context.output.bold(repository.fullName)} (${repository.id}).`);
  return 0;
}

export async function currentRepositoryCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const reference = context.config.load().defaultRepositoryId;
  if (!reference) {
    if (context.output.json) context.output.printJson({ success: true, repository: null });
    else context.output.info("No repository selected. Use `codemind repos use <id>`.");
    return 0;
  }
  const repository = await resolveRepository(client, reference);
  if (context.output.json) context.output.printJson({ success: true, repository });
  else {
    context.output.keyValue([
      { key: "Repository", value: repository.fullName },
      { key: "ID", value: repository.id },
      { key: "Language", value: repository.language ?? "-" },
    ]);
  }
  return 0;
}

export async function listGitHubRepositoriesCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const result = await client.get<{
    success: boolean;
    repositories: Array<{ id: string; name: string; fullName: string; language: string | null; stars: number; defaultBranch: string; isPrivate: boolean; url: string }>;
  }>("/repositories/github");

  if (context.output.json) {
    context.output.printJson({ success: true, repositories: result.repositories });
    return 0;
  }
  if (result.repositories.length === 0) {
    context.output.info("No GitHub repositories are available. Connect GitHub in the CODEMIND web app first.");
    return 0;
  }
  context.output.table(
    ["Repository", "Language", "Visibility", "Stars", "Branch"],
    result.repositories.map((repository) => [
      repository.fullName,
      repository.language ?? "-",
      repository.isPrivate ? "private" : "public",
      String(repository.stars),
      repository.defaultBranch,
    ]),
  );
  context.output.blank();
  context.output.bullet("Import one with `codemind repos import <url>`.");
  return 0;
}

export async function reposCommand(context: CommandContext): Promise<number> {
  const [subcommand] = rest(context);
  const target = shiftContext(context);
  switch (subcommand) {
    case undefined:
    case "list":
      return listRepositoriesCommand(target);
    case "import":
      return importRepositoryCommand(target);
    case "info":
    case "show":
      return repositoryInfoCommand(target);
    case "download":
      return downloadRepositoryCommand(target);
    case "remove":
    case "delete":
      return removeRepositoryCommand(target);
    case "use":
    case "select":
      return useRepositoryCommand(target);
    case "current":
      return currentRepositoryCommand(target);
    case "github":
      return listGitHubRepositoriesCommand(target);
    default:
      throw new UsageError(`Unknown repos subcommand "${subcommand}".`, "Use: list | import | info | download | remove | use | current | github");
  }
}
