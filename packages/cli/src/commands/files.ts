import type { FileContent, FileListing } from "../api/types.js";
import { boolFlag, stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import { shiftContext, type CommandContext } from "../cli/context.js";
import { UsageError } from "../util/errors.js";
import { formatBytes } from "../ui/output.js";
import { resolveConfiguredRepository } from "./shared.js";

function rest(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

export async function listFilesCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repository = await resolveConfiguredRepository(context, client, stringFlag(context.args, "repo"));
  const path = stringFlag(context.args, "path") ?? rest(context)[0] ?? "";

  const listing = await client.get<FileListing>(`/files/${repository.id}`, { query: { path } });

  if (context.output.json) {
    context.output.printJson({ ...listing, repository: { id: repository.id, fullName: repository.fullName } });
    return 0;
  }

  context.output.heading(`${repository.fullName}/${listing.path || ""}`.replace(/\/$/, ""));
  const directories = listing.entries.filter((entry) => entry.type === "directory");
  const files = listing.entries.filter((entry) => entry.type !== "directory");
  const rows = [...directories, ...files].map((entry) => [
    entry.type === "directory" ? "dir " : entry.type === "file" ? "file" : "other",
    entry.type === "directory" ? "<dir>" : formatBytes(entry.size),
    entry.type === "directory" ? `${entry.name}/` : entry.name,
  ]);
  context.output.table(["Type", "Size", "Name"], rows);
  if (listing.truncated) context.output.warn("Directory listing was truncated by the API (500 entry limit).");
  context.output.blank();
  context.output.bullet(`Read a file: codemind files read ${listing.path ? `${listing.path}/` : ""}<file>`);
  return 0;
}

export async function readFileCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repository = await resolveConfiguredRepository(context, client, stringFlag(context.args, "repo"));
  const path = stringFlag(context.args, "path") ?? rest(context)[0];
  if (!path) throw new UsageError("A file path is required.", "Usage: codemind files read <path>");

  const file = await client.get<FileContent>(`/files/${repository.id}/content`, { query: { path } });

  if (context.output.json) {
    context.output.printJson({ ...file, repository: { id: repository.id, fullName: repository.fullName } });
    return 0;
  }

  context.output.dim(`${file.repository}:${file.path}  (${file.metadata.language}, ${file.metadata.lineCount} lines, ${formatBytes(file.metadata.size)})`);

  if (boolFlag(context.args, "number")) {
    const lines = file.content.split(/\r\n|\r|\n/);
    const width = String(lines.length).length;
    lines.forEach((line, index) => {
      process.stdout.write(`${String(index + 1).padStart(width, " ")}  ${line}\n`);
    });
  } else {
    process.stdout.write(file.content);
    if (!file.content.endsWith("\n")) process.stdout.write("\n");
  }
  return 0;
}

export async function filesCommand(context: CommandContext): Promise<number> {
  const [subcommand] = rest(context);
  const target = shiftContext(context);
  switch (subcommand) {
    case "read":
    case "cat":
      return readFileCommand(target);
    case undefined:
    case "tree":
    case "list":
    case "ls":
      return listFilesCommand(target);
    default:
      throw new UsageError(`Unknown files subcommand "${subcommand}".`, "Use: codemind files tree [path] | codemind files read <path>");
  }
}
