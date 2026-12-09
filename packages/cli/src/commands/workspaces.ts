import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Workspace } from "../api/types.js";
import { boolFlag, numberFlag, stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import type { CommandContext } from "../cli/context.js";
import { NotFoundError, UsageError } from "../util/errors.js";
import { relativeTime, shortId } from "../ui/output.js";
import { isInteractive, promptConfirm, readAllStdin } from "../ui/prompt.js";
import {
  listWorkspaces,
  messageFromPositionals,
  resolveConfiguredWorkspace,
  resolveRepository,
  resolveWorkspace,
} from "./shared.js";

const MAX_FILE_BYTES = 1_000_000;
const BATCH_SIZE = 20;
const EXCLUDED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".cache",
  ".turbo",
  ".vite",
  "dist",
  "build",
  "coverage",
  "vendor",
  ".vercel",
]);

interface WorkspaceFilesResponse {
  success: boolean;
  files: Record<string, string> | null;
  deletedFiles: string[];
}

interface CommandResponse {
  success: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface PreviewResponse {
  success: boolean;
  preview: { url: string; port: number; commandId: string };
}

function subRest(context: CommandContext): string[] {
  return context.args.positionals.slice(2);
}

function workspaceReference(context: CommandContext, positionalIndex?: number, required = true): string | undefined {
  const flagged = stringFlag(context.args, "workspace");
  if (flagged) return flagged;
  if (positionalIndex !== undefined) {
    const positional = subRest(context)[positionalIndex];
    if (positional) return positional;
  }
  const configured = context.config.load().defaultWorkspaceId;
  if (configured) return configured;
  if (required) {
    throw new UsageError(
      "No workspace selected.",
      "Pass --workspace <id>, or select a default with `codemind workspaces use <id>`.",
    );
  }
  return undefined;
}

function isSafePath(value: string): boolean {
  return (
    Boolean(value) &&
    value.length <= 1000 &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    !value.startsWith("/") &&
    value.split("/").every((part) => Boolean(part) && part !== "." && part !== "..")
  );
}

function isCredentialPath(value: string): boolean {
  return value
    .split("/")
    .some(
      (part) =>
        /^\.env(?:\.|$)/i.test(part) ||
        [".npmrc", ".netrc", ".git-credentials"].includes(part.toLowerCase()),
    );
}

async function requestWorkspace(
  context: CommandContext,
  reference: string | undefined,
): Promise<{ workspace: Workspace; client: ReturnType<typeof createClientBundle>["client"] }> {
  const { client } = createClientBundle(context, { requireSession: true });
  const workspace = reference
    ? await resolveWorkspace(client, reference)
    : await resolveConfiguredWorkspace(context, client);
  return { workspace, client };
}

export async function listWorkspacesCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const workspaces = await listWorkspaces(client, boolFlag(context.args, "all"));

  if (context.output.json) {
    context.output.printJson({ success: true, workspaces });
    return 0;
  }
  if (workspaces.length === 0) {
    context.output.info("No workspaces yet. Create one with `codemind workspaces create --repo <id>`.");
    return 0;
  }
  context.output.table(
    ["ID", "Name", "Repository", "Files", "Updated", "State"],
    workspaces.map((workspace) => [
      shortId(workspace.id),
      workspace.name,
      workspace.repository?.fullName ?? "-",
      String(Object.keys(workspace.files ?? {}).length),
      relativeTime(workspace.updatedAt),
      workspace.archivedAt ? "archived" : "active",
    ]),
  );
  const selected = context.config.load().defaultWorkspaceId;
  if (selected) context.output.bullet(`Selected: ${selected}`);
  return 0;
}

export async function createWorkspaceCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repositoryReferenceValue = stringFlag(context.args, "repo");
  const repository = repositoryReferenceValue ? await resolveRepository(client, repositoryReferenceValue) : null;
  const name = stringFlag(context.args, "name");

  const result = await client.post<{ success: boolean; workspace: Workspace }>("/ide/workspaces", {
    ...(name ? { name } : {}),
    repositoryId: repository?.id ?? null,
  });

  if (context.output.json) {
    context.output.printJson({ success: true, workspace: result.workspace });
    return 0;
  }
  context.output.success(`Created workspace ${context.output.bold(result.workspace.name)} (${result.workspace.id}).`);
  if (repository) context.output.bullet(`Linked repository: ${repository.fullName}`);
  context.output.bullet(`Select it: codemind workspaces use ${result.workspace.id}`);
  return 0;
}

export async function workspaceInfoCommand(context: CommandContext): Promise<number> {
  const reference = workspaceReference(context, 0);
  const { workspace, client } = await requestWorkspace(context, reference);
  const files = await client.get<WorkspaceFilesResponse>(`/ide/workspaces/${workspace.id}/files`);

  if (context.output.json) {
    context.output.printJson({ success: true, workspace, files });
    return 0;
  }
  context.output.heading(workspace.name);
  context.output.keyValue([
    { key: "ID", value: workspace.id },
    { key: "Repository", value: workspace.repository?.fullName ?? "-" },
    { key: "Saved files", value: String(Object.keys(files.files ?? {}).length) },
    { key: "Deleted files", value: String(files.deletedFiles.length) },
    { key: "State", value: workspace.archivedAt ? "archived" : "active" },
    { key: "Created", value: workspace.createdAt ? new Date(workspace.createdAt).toLocaleString() : "-" },
    { key: "Updated", value: workspace.updatedAt ? new Date(workspace.updatedAt).toLocaleString() : "-" },
  ]);
  return 0;
}

export async function listWorkspaceFilesCommand(context: CommandContext): Promise<number> {
  const reference = workspaceReference(context, 0);
  const { workspace, client } = await requestWorkspace(context, reference);
  const result = await client.get<WorkspaceFilesResponse>(`/ide/workspaces/${workspace.id}/files`);
  const entries = Object.entries(result.files ?? {}).sort(([a], [b]) => a.localeCompare(b));

  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name } });
    return 0;
  }
  context.output.heading(`${workspace.name} - ${entries.length} saved files`);
  context.output.table(
    ["Path", "Size"],
    entries.map(([filePath, content]) => [filePath, `${Buffer.byteLength(content, "utf8")} B`]),
  );
  if (result.deletedFiles.length) {
    context.output.blank();
    context.output.title("Deleted from the repository");
    result.deletedFiles.forEach((filePath) => context.output.bullet(filePath));
  }
  return 0;
}

export async function readWorkspaceFileCommand(context: CommandContext): Promise<number> {
  const filePath = subRest(context)[0];
  if (!filePath) throw new UsageError("A workspace file path is required.", "Usage: codemind workspaces read <path>");
  if (!isSafePath(filePath)) throw new UsageError("Workspace file paths must be relative and use forward slashes.");
  const reference = workspaceReference(context, 1);
  const { workspace, client } = await requestWorkspace(context, reference);
  const result = await client.get<WorkspaceFilesResponse>(`/ide/workspaces/${workspace.id}/files`);
  const content = result.files?.[filePath];

  if (content === undefined) {
    throw new NotFoundError(
      `"${filePath}" is not saved in workspace ${workspace.name}.`,
      "`codemind workspaces files` lists saved files. Use `codemind files read <path>` for repository files.",
    );
  }
  if (context.output.json) {
    context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, path: filePath, content });
    return 0;
  }
  process.stdout.write(content);
  if (!content.endsWith("\n")) process.stdout.write("\n");
  return 0;
}

export async function writeWorkspaceFileCommand(context: CommandContext): Promise<number> {
  const filePath = subRest(context)[0];
  if (!filePath) throw new UsageError("A workspace file path is required.", "Usage: codemind workspaces write <path> < file");
  if (!isSafePath(filePath)) throw new UsageError("Workspace file paths must be relative and use forward slashes.");
  const reference = workspaceReference(context, 1);
  const { workspace, client } = await requestWorkspace(context, reference);

  if (isInteractive()) {
    throw new UsageError(
      "Provide file content on stdin.",
      `Example: Get-Content README.md | codemind workspaces write README.md --workspace ${workspace.id}`,
    );
  }
  const content = await readAllStdin();
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
    throw new UsageError(`Workspace files are limited to ${MAX_FILE_BYTES} bytes.`);
  }
  await client.put(`/ide/workspaces/${workspace.id}/files`, { path: filePath, content });
  if (context.output.json) context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, path: filePath, bytes: Buffer.byteLength(content, "utf8") });
  else context.output.success(`Saved ${filePath} to ${workspace.name}.`);
  return 0;
}

export async function deleteWorkspaceFileCommand(context: CommandContext): Promise<number> {
  const filePath = subRest(context)[0];
  if (!filePath) throw new UsageError("A workspace file path is required.", "Usage: codemind workspaces delete <path>");
  if (!isSafePath(filePath)) throw new UsageError("Workspace file paths must be relative and use forward slashes.");
  const reference = workspaceReference(context, 1);
  const { workspace, client } = await requestWorkspace(context, reference);

  if (!boolFlag(context.args, "yes") && isInteractive()) {
    const confirmed = await promptConfirm(`Delete ${filePath} from ${workspace.name}?`);
    if (!confirmed) {
      context.output.warn("Cancelled.");
      return 0;
    }
  }
  await client.delete(`/ide/workspaces/${workspace.id}/files`, { query: { path: filePath } });
  if (context.output.json) context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, deleted: filePath });
  else context.output.success(`Deleted ${filePath} from ${workspace.name}.`);
  return 0;
}

export async function renameWorkspaceFileCommand(context: CommandContext): Promise<number> {
  const [fromPath, toPath] = subRest(context);
  if (!fromPath || !toPath) {
    throw new UsageError("Both source and destination paths are required.", "Usage: codemind workspaces rename-file <from> <to>");
  }
  if (!isSafePath(fromPath) || !isSafePath(toPath)) {
    throw new UsageError("Workspace file paths must be relative and use forward slashes.");
  }
  const reference = workspaceReference(context, 2);
  const { workspace, client } = await requestWorkspace(context, reference);
  await client.post(`/ide/workspaces/${workspace.id}/files/rename`, { fromPath, toPath });
  if (context.output.json) context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, fromPath, toPath });
  else context.output.success(`Renamed ${fromPath} -> ${toPath}.`);
  return 0;
}

interface CollectedFile {
  path: string;
  content: string;
}

async function collectLocalFiles(rootDirectory: string): Promise<{ files: CollectedFile[]; skipped: string[] }> {
  const files: CollectedFile[] = [];
  const skipped: string[] = [];

  const visit = async (directory: string, relative: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        skipped.push(`${nextRelative} (symlink)`);
        continue;
      }
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRECTORIES.has(entry.name)) continue;
        await visit(absolute, nextRelative);
        continue;
      }
      if (!entry.isFile()) continue;
      if (isCredentialPath(nextRelative)) {
        skipped.push(`${nextRelative} (credentials)`);
        continue;
      }
      const metadata = await stat(absolute);
      if (metadata.size > MAX_FILE_BYTES) {
        skipped.push(`${nextRelative} (over ${MAX_FILE_BYTES} bytes)`);
        continue;
      }
      const content = await readFile(absolute, "utf8");
      if (content.includes("\0")) {
        skipped.push(`${nextRelative} (binary)`);
        continue;
      }
      files.push({ path: nextRelative, content });
    }
  };

  await visit(rootDirectory, "");
  return { files, skipped };
}

export async function applyWorkspaceDirectoryCommand(context: CommandContext): Promise<number> {
  const directory = subRest(context)[0];
  if (!directory) {
    throw new UsageError("A local directory is required.", "Usage: codemind workspaces apply <directory> [--workspace <id>]");
  }
  const absoluteRoot = path.resolve(context.cwd, directory);
  const metadata = await stat(absoluteRoot).catch(() => null);
  if (!metadata?.isDirectory()) throw new UsageError(`"${directory}" is not a directory.`);

  const reference = workspaceReference(context, 1);
  const { workspace, client } = await requestWorkspace(context, reference);
  const { files, skipped } = await collectLocalFiles(absoluteRoot);

  if (files.length === 0) {
    context.output.warn("No applicable text files were found.");
    return 0;
  }

  let uploaded = 0;
  for (let index = 0; index < files.length; index += BATCH_SIZE) {
    const batch = files.slice(index, index + BATCH_SIZE);
    await client.put(`/ide/workspaces/${workspace.id}/files/batch`, { files: batch });
    uploaded += batch.length;
    if (!context.output.json) context.output.dim(`Uploaded ${uploaded}/${files.length} files...`);
  }

  if (context.output.json) {
    context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, uploaded, skipped });
    return 0;
  }
  context.output.success(`Applied ${uploaded} files to ${workspace.name}.`);
  if (skipped.length) {
    context.output.warn(`Skipped ${skipped.length} files:`);
    skipped.slice(0, 20).forEach((value) => context.output.bullet(value));
    if (skipped.length > 20) context.output.bullet(`... and ${skipped.length - 20} more`);
  }
  context.output.bullet("Commit the changes: codemind workspaces commit --message \"...\"");
  return 0;
}

export async function commitWorkspaceCommand(context: CommandContext): Promise<number> {
  const message = stringFlag(context.args, "message") || messageFromPositionals(subRest(context));
  if (!message.trim()) {
    throw new UsageError("A commit message is required.", "Usage: codemind workspaces commit --message \"your message\"");
  }
  if (message.length > 200) throw new UsageError("Commit messages are limited to 200 characters.");
  const reference = workspaceReference(context);
  const { workspace, client } = await requestWorkspace(context, reference);

  const result = await client.post<{
    success: boolean;
    commit: { sha: string; url: string; branch: string; files: number; deletedFiles: number };
  }>(`/ide/github/${workspace.id}/commit`, { message: message.trim() });

  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name } });
    return 0;
  }
  context.output.success(`Committed to ${result.commit.branch}: ${result.commit.sha.slice(0, 12)}`);
  context.output.keyValue([
    { key: "Files", value: String(result.commit.files) },
    { key: "Deleted", value: String(result.commit.deletedFiles) },
    { key: "URL", value: result.commit.url },
  ]);
  return 0;
}

export async function execWorkspaceCommand(context: CommandContext): Promise<number> {
  const command = messageFromPositionals(subRest(context));
  if (!command) {
    throw new UsageError("A command is required.", "Usage: codemind workspaces exec --workspace <id> -- \"<command>\"");
  }
  const reference = workspaceReference(context);
  const { workspace, client } = await requestWorkspace(context, reference);

  context.output.dim(`Running in ${workspace.name}: ${command}`);
  const result = await client.post<CommandResponse>(
    `/ide/execution/${workspace.id}/command`,
    { command },
    { timeoutMs: 6 * 60 * 1000 },
  );

  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name } });
    return result.exitCode === 0 ? 0 : 1;
  }
  if (result.stdout) process.stdout.write(result.stdout.endsWith("\n") ? result.stdout : `${result.stdout}\n`);
  if (result.stderr) process.stderr.write(result.stderr.endsWith("\n") ? result.stderr : `${result.stderr}\n`);
  if (result.exitCode === 0) context.output.success("Command finished with exit code 0.");
  else context.output.warn(`Command exited with code ${result.exitCode}.`);
  return result.exitCode === 0 ? 0 : 1;
}

export async function previewWorkspaceCommand(context: CommandContext): Promise<number> {
  const command = messageFromPositionals(subRest(context));
  if (!command) {
    throw new UsageError("A preview command is required.", "Usage: codemind workspaces preview \"npm run dev\" --port 5173");
  }
  const port = numberFlag(context.args, "port") ?? 5173;
  if (![3000, 4173, 5173, 8000].includes(port)) {
    throw new UsageError("Preview ports are limited to 3000, 4173, 5173, or 8000.");
  }
  const reference = workspaceReference(context);
  const { workspace, client } = await requestWorkspace(context, reference);

  const result = await client.post<PreviewResponse>(`/ide/execution/${workspace.id}/preview`, { command, port });
  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name } });
    return 0;
  }
  context.output.success(`Preview started on port ${result.preview.port}.`);
  context.output.keyValue([
    { key: "URL", value: result.preview.url },
    { key: "Command", value: result.preview.commandId },
  ]);
  return 0;
}

export async function syncWorkspaceCommand(context: CommandContext): Promise<number> {
  const reference = workspaceReference(context, 0);
  const { workspace, client } = await requestWorkspace(context, reference);
  const result = await client.post<{ success: boolean; syncedFiles: number; deletedFiles: string[] }>(
    `/ide/execution/${workspace.id}/sync`,
    {},
    { timeoutMs: 2 * 60 * 1000 },
  );
  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name } });
    return 0;
  }
  context.output.success(`Synced ${result.syncedFiles} changed files from the sandbox.`);
  if (result.deletedFiles.length) context.output.bullet(`${result.deletedFiles.length} files are marked deleted.`);
  return 0;
}

export async function networkWorkspaceCommand(context: CommandContext): Promise<number> {
  const [mode] = subRest(context);
  if (mode !== "on" && mode !== "off") {
    throw new UsageError("Specify network mode.", "Usage: codemind workspaces network on|off [--workspace <id>]");
  }
  const reference = workspaceReference(context, 1);
  const { workspace, client } = await requestWorkspace(context, reference);
  const enabled = mode === "on";
  await client.patch(`/ide/execution/${workspace.id}/network`, { enabled });
  if (context.output.json) context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, enabled });
  else context.output.success(`Sandbox network access ${enabled ? "enabled" : "disabled"} for ${workspace.name}.`);
  return 0;
}

export async function terminalWorkspaceCommand(context: CommandContext): Promise<number> {
  const reference = workspaceReference(context, 0);
  const { workspace, client } = await requestWorkspace(context, reference);
  const result = await client.post<{ success: boolean; terminal: Record<string, unknown> }>(
    `/ide/execution/${workspace.id}/terminal`,
    {},
  );
  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name } });
    return 0;
  }
  context.output.success(`Terminal session created for ${workspace.name}.`);
  context.output.warn("The terminal credentials below are short-lived. Do not share them.");
  context.output.printJson(result.terminal);
  return 0;
}

export async function useWorkspaceCommand(context: CommandContext): Promise<number> {
  const reference = subRest(context)[0];
  if (!reference) throw new UsageError("A workspace is required.", "Usage: codemind workspaces use <id|name>");
  const { client } = createClientBundle(context, { requireSession: true });
  const workspace = await resolveWorkspace(client, reference);
  const config = context.config.load();
  config.defaultWorkspaceId = workspace.id;
  context.config.save(config);
  if (context.output.json) context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name } });
  else context.output.success(`Selected workspace ${context.output.bold(workspace.name)} (${workspace.id}).`);
  return 0;
}

export async function currentWorkspaceCommand(context: CommandContext): Promise<number> {
  const reference = context.config.load().defaultWorkspaceId;
  if (!reference) {
    if (context.output.json) context.output.printJson({ success: true, workspace: null });
    else context.output.info("No workspace selected. Use `codemind workspaces use <id>`.");
    return 0;
  }
  const { client } = createClientBundle(context, { requireSession: true });
  let workspace: Workspace;
  try {
    workspace = await resolveWorkspace(client, reference);
  } catch (error) {
    if (error instanceof NotFoundError) {
      context.output.warn(`The selected workspace (${reference}) no longer exists.`);
      const config = context.config.load();
      delete config.defaultWorkspaceId;
      context.config.save(config);
      return 0;
    }
    throw error;
  }
  if (context.output.json) context.output.printJson({ success: true, workspace });
  else {
    context.output.keyValue([
      { key: "Workspace", value: workspace.name },
      { key: "ID", value: workspace.id },
      { key: "Repository", value: workspace.repository?.fullName ?? "-" },
    ]);
  }
  return 0;
}

export async function renameWorkspaceCommand(context: CommandContext): Promise<number> {
  const reference = workspaceReference(context, 0);
  const newName = stringFlag(context.args, "name") || subRest(context)[1];
  if (!newName) throw new UsageError("A new name is required.", "Usage: codemind workspaces rename <id> <new name>");
  const { workspace, client } = await requestWorkspace(context, reference);
  const result = await client.patch<{ success: boolean; workspace: Workspace }>(`/ide/workspaces/${workspace.id}`, { name: newName });
  if (context.output.json) context.output.printJson({ success: true, workspace: result.workspace });
  else context.output.success(`Renamed workspace to ${result.workspace.name}.`);
  return 0;
}

export async function archiveWorkspaceCommand(context: CommandContext, restore: boolean): Promise<number> {
  const reference = workspaceReference(context, 0);
  const { workspace, client } = await requestWorkspace(context, reference);
  if (!restore && !boolFlag(context.args, "yes") && isInteractive()) {
    const confirmed = await promptConfirm(`Archive workspace ${workspace.name}?`);
    if (!confirmed) {
      context.output.warn("Cancelled.");
      return 0;
    }
  }
  await client.post(`/ide/workspaces/${workspace.id}/${restore ? "restore" : "archive"}`, {});
  if (restore) {
    const config = context.config.load();
    if (!config.defaultWorkspaceId) {
      config.defaultWorkspaceId = workspace.id;
      context.config.save(config);
    }
    if (context.output.json) context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, restored: true });
    else context.output.success(`Restored ${workspace.name}.`);
  } else {
    const config = context.config.load();
    if (config.defaultWorkspaceId === workspace.id) {
      delete config.defaultWorkspaceId;
      context.config.save(config);
      context.output.bullet("Cleared the selected workspace.");
    }
    if (context.output.json) context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, archived: true });
    else context.output.success(`Archived ${workspace.name}.`);
  }
  return 0;
}

export async function workspacesCommand(context: CommandContext): Promise<number> {
  const [subcommand] = subRest(context);
  switch (subcommand) {
    case undefined:
    case "list":
    case "ls":
      return listWorkspacesCommand(context);
    case "create":
    case "new":
      return createWorkspaceCommand(context);
    case "info":
    case "show":
      return workspaceInfoCommand(context);
    case "files":
    case "ls-files":
      return listWorkspaceFilesCommand(context);
    case "read":
    case "cat":
      return readWorkspaceFileCommand(context);
    case "write":
    case "save":
      return writeWorkspaceFileCommand(context);
    case "delete":
    case "rm":
      return deleteWorkspaceFileCommand(context);
    case "rename-file":
    case "mv":
      return renameWorkspaceFileCommand(context);
    case "apply":
    case "upload":
      return applyWorkspaceDirectoryCommand(context);
    case "commit":
      return commitWorkspaceCommand(context);
    case "exec":
    case "run":
      return execWorkspaceCommand(context);
    case "preview":
      return previewWorkspaceCommand(context);
    case "sync":
      return syncWorkspaceCommand(context);
    case "network":
      return networkWorkspaceCommand(context);
    case "terminal":
      return terminalWorkspaceCommand(context);
    case "use":
    case "select":
      return useWorkspaceCommand(context);
    case "current":
      return currentWorkspaceCommand(context);
    case "rename":
      return renameWorkspaceCommand(context);
    case "archive":
      return archiveWorkspaceCommand(context, false);
    case "restore":
      return archiveWorkspaceCommand(context, true);
    default:
      throw new UsageError(
        `Unknown workspaces subcommand "${subcommand}".`,
        "Use: list | create | info | files | read | write | delete | rename-file | apply | commit | exec | preview | sync | network | terminal | use | current | rename | archive | restore",
      );
  }
}
