import { boolFlag, stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import { shiftContext, type CommandContext } from "../cli/context.js";
import { UsageError } from "../util/errors.js";
import { isInteractive, promptConfirm, promptSecret, readAllStdin } from "../ui/prompt.js";
import { resolveConfiguredWorkspace } from "./shared.js";

interface Connection {
  siteId: string;
  siteName: string;
  siteUrl: string;
  updatedAt?: string;
}

function subRest(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

export async function netlifyStatusCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const result = await client.get<{ success: boolean; connection: Connection | null }>("/ide/netlify/connection");
  if (context.output.json) {
    context.output.printJson(result);
    return 0;
  }
  if (!result.connection) {
    context.output.info("Netlify is not connected. Use `codemind netlify connect`.");
    return 0;
  }
  context.output.heading("Netlify connection");
  context.output.keyValue([
    { key: "Site", value: result.connection.siteName },
    { key: "Site ID", value: result.connection.siteId },
    { key: "URL", value: result.connection.siteUrl },
    { key: "Updated", value: result.connection.updatedAt ? new Date(result.connection.updatedAt).toLocaleString() : "-" },
  ]);
  return 0;
}

export async function netlifyConnectCommand(context: CommandContext): Promise<number> {
  const siteId = stringFlag(context.args, "site") || stringFlag(context.args, "site-id") || subRest(context)[0];
  if (!siteId) {
    throw new UsageError("A Netlify site ID is required.", "Usage: codemind netlify connect --site <site-id> [--token-stdin]");
  }
  let token: string;
  if (boolFlag(context.args, "token-stdin")) {
    token = (await readAllStdin()).trim();
  } else if (isInteractive()) {
    token = await promptSecret("Netlify personal access token (hidden): ");
  } else {
    throw new UsageError(
      "A Netlify token is required.",
      "Pipe it with --token-stdin or run in an interactive terminal.",
    );
  }
  if (!token) throw new UsageError("The Netlify token is empty.");
  if (token.length > 500) throw new UsageError("The Netlify token is too long.");

  const { client } = createClientBundle(context, { requireSession: true });
  const result = await client.put<{ success: boolean; connection: Connection }>("/ide/netlify/connection", {
    token,
    siteId: siteId.trim(),
  });
  if (context.output.json) {
    context.output.printJson(result);
    return 0;
  }
  context.output.success(`Connected Netlify site ${context.output.bold(result.connection.siteName)}.`);
  context.output.keyValue([
    { key: "Site ID", value: result.connection.siteId },
    { key: "URL", value: result.connection.siteUrl },
  ]);
  context.output.bullet("Deploy a workspace with `codemind netlify deploy --workspace <id>`.");
  return 0;
}

export async function netlifyDisconnectCommand(context: CommandContext): Promise<number> {
  if (!boolFlag(context.args, "yes") && isInteractive()) {
    const confirmed = await promptConfirm("Disconnect the Netlify site from CODEMIND?");
    if (!confirmed) {
      context.output.warn("Cancelled.");
      return 0;
    }
  }
  const { client } = createClientBundle(context, { requireSession: true });
  const result = await client.delete<{ success: boolean; disconnected: boolean }>("/ide/netlify/connection");
  if (context.output.json) context.output.printJson(result);
  else context.output.success("Netlify disconnected.");
  return 0;
}

export async function netlifyDeployCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true, timeoutMs: 16 * 60 * 1000 });
  const workspace = await resolveConfiguredWorkspace(context, client, stringFlag(context.args, "workspace"));
  const buildCommand = stringFlag(context.args, "build-command") || "npm run build";
  const outputDirectory = stringFlag(context.args, "output-dir") || "dist";

  context.output.dim(`Building ${workspace.name} with "${buildCommand}" and deploying "${outputDirectory}"...`);
  const result = await client.post<{
    success: boolean;
    deploy: { id: string; state: string; url: string };
  }>(
    `/ide/netlify/workspaces/${workspace.id}/deploy`,
    { buildCommand, outputDirectory },
    { timeoutMs: 16 * 60 * 1000 },
  );

  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name } });
    return 0;
  }
  context.output.success(`Netlify deploy ${result.deploy.state}.`);
  context.output.keyValue([
    { key: "URL", value: result.deploy.url },
    { key: "Deploy ID", value: result.deploy.id },
    { key: "Workspace", value: workspace.name },
  ]);
  return 0;
}

export async function netlifyCommand(context: CommandContext): Promise<number> {
  const [subcommand] = subRest(context);
  const target = shiftContext(context);
  switch (subcommand) {
    case undefined:
    case "status":
      return netlifyStatusCommand(target);
    case "connect":
      return netlifyConnectCommand(target);
    case "disconnect":
      return netlifyDisconnectCommand(target);
    case "deploy":
      return netlifyDeployCommand(target);
    default:
      throw new UsageError(`Unknown netlify subcommand "${subcommand}".`, "Use: status | connect | disconnect | deploy");
  }
}
