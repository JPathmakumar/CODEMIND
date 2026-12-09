import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Repository, Workspace } from "../api/types.js";
import { boolFlag, stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import type { CommandContext } from "../cli/context.js";
import { ApiError, UsageError } from "../util/errors.js";
import { getVersion } from "../version.js";
import { formatBytes, shortId } from "../ui/output.js";
import { messageFromPositionals, resolveConfiguredRepository, resolveConfiguredWorkspace } from "./shared.js";

interface HealthResponse {
  success: boolean;
  application: string;
  status: string;
}

interface MeResponse {
  success: boolean;
  user: { id: string; email: string; emailVerifiedAt: string | null; createdAt: string };
}

interface IntelligenceStatistics {
  scannedFiles: number;
  analyzedFiles: number;
  failedFiles: number;
  skippedFiles: number;
  totalSourceSize: number;
  totalSymbols: number;
  totalFunctions: number;
  totalClasses: number;
  totalMethods: number;
  totalComponents: number;
  totalHooks: number;
  totalImports: number;
  totalExports: number;
  truncated: boolean;
  detailsTruncated: boolean;
}

interface IntelligencePayload {
  success: boolean;
  repository: string;
  intelligence: { statistics: IntelligenceStatistics; files: Array<{ path: string; success: boolean; error?: string }> };
}

interface GraphPayload {
  success: boolean;
  repository: string;
  graph: {
    statistics: {
      totalFiles: number;
      totalEdges: number;
      unresolvedImports: number;
      externalImports: number;
      analysisErrors: number;
      assetImports: number;
      generatedImports: number;
      mostImportedFiles: Array<{ path: string; count: number }>;
    };
  };
  architecture: {
    circularDependencies: {
      circularDependencyGroups: number;
      filesInCycles: number;
      groups: Array<{ id: string; files: string[]; size: number }>;
    };
  };
}

function argsAfterCommand(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

function configuredCommand(context: CommandContext, fallback: string): string {
  return stringFlag(context.args, "script") || stringFlag(context.args, "command") || messageFromPositionals(argsAfterCommand(context)) || fallback;
}

async function checkHealth(context: CommandContext): Promise<{ client: ReturnType<typeof createClientBundle>["client"]; health: HealthResponse; apiUrl: string }> {
  const { client, apiUrl } = createClientBundle(context, { requireSession: false });
  const health = await client.get<HealthResponse>("/health");
  return { client, health, apiUrl };
}

export async function healthCommand(context: CommandContext): Promise<number> {
  const { health, apiUrl } = await checkHealth(context);
  if (context.output.json) {
    context.output.printJson({ apiUrl, ...health });
    return 0;
  }
  context.output.success(`${health.application} API is ${health.status} at ${apiUrl}`);
  return 0;
}

export async function statusCommand(context: CommandContext): Promise<number> {
  const { client, health, apiUrl } = await checkHealth(context);
  const config = context.config.load();
  const credentials = context.config.loadCredentials();

  let user: MeResponse["user"] | null = null;
  let authError: string | null = null;
  if (client.hasSession) {
    try {
      user = (await client.get<MeResponse>("/auth/me")).user;
    } catch (error) {
      authError = error instanceof Error ? error.message : String(error);
    }
  }

  let repository: Repository | null = null;
  let repositoryError: string | null = null;
  if (config.defaultRepositoryId) {
    try {
      repository = await resolveConfiguredRepository(context, client);
    } catch (error) {
      repositoryError = error instanceof Error ? error.message : String(error);
    }
  }

  let workspace: Workspace | null = null;
  let workspaceError: string | null = null;
  if (config.defaultWorkspaceId) {
    try {
      workspace = await resolveConfiguredWorkspace(context, client);
    } catch (error) {
      workspaceError = error instanceof Error ? error.message : String(error);
    }
  }

  if (context.output.json) {
    context.output.printJson({
      success: true,
      version: getVersion(),
      api: { url: apiUrl, ...health },
      authenticated: Boolean(user),
      account: user,
      authError,
      selectedRepository: repository,
      repositoryError,
      selectedWorkspace: workspace ? { id: workspace.id, name: workspace.name, archived: Boolean(workspace.archivedAt) } : null,
      workspaceError,
      config: context.config.describe(),
    });
    return 0;
  }

  context.output.heading(`CODEMIND CLI ${getVersion()}`);
  context.output.keyValue([
    { key: "API", value: `${apiUrl} (${health.status})` },
    { key: "Account", value: user ? `${user.email}${user.emailVerifiedAt ? "" : " (unverified)"}` : authError ? `error: ${authError}` : "not signed in" },
    { key: "Repository", value: repository ? `${repository.fullName} (${shortId(repository.id)})` : config.defaultRepositoryId ? `error: ${repositoryError}` : "none selected" },
    { key: "Workspace", value: workspace ? `${workspace.name}${workspace.archivedAt ? " (archived)" : ""}` : config.defaultWorkspaceId ? `error: ${workspaceError}` : "none selected" },
    { key: "Config", value: context.config.configPath },
    { key: "Session", value: credentials?.expiresAt ? `expires ${new Date(credentials.expiresAt).toLocaleString()}` : client.hasSession ? "active" : "none" },
  ]);
  if (!user && !authError) context.output.bullet("Sign in with `codemind login`.");
  return 0;
}

interface DoctorCheck {
  name: string;
  ok: boolean;
  fatal: boolean;
  detail: string;
}

export async function doctorCommand(context: CommandContext): Promise<number> {
  const checks: DoctorCheck[] = [];
  const add = (name: string, ok: boolean, detail: string, fatal = true) => checks.push({ name, ok, fatal, detail });

  const major = Number(process.versions.node.split(".")[0]);
  add("Node.js runtime", Number.isFinite(major) && major >= 20, `v${process.versions.node}${major >= 20 ? "" : " (Node 20+ required)"}`);

  try {
    context.config.ensureHome();
    const probe = path.join(context.config.homeDir, `.doctor-${process.pid}-${Date.now()}`);
    writeFileSync(probe, "ok", "utf8");
    rmSync(probe, { force: true });
    add("Config directory", true, `${context.config.homeDir} is writable`);
  } catch (error) {
    add("Config directory", false, error instanceof Error ? error.message : String(error));
  }

  let client: ReturnType<typeof createClientBundle>["client"] | null = null;
  let apiUrl = "";
  try {
    const bundle = createClientBundle(context, { requireSession: false });
    client = bundle.client;
    apiUrl = bundle.apiUrl;
    const health = await client.get<HealthResponse>("/health");
    add("API connectivity", health.success, `${apiUrl} (${health.status})`);
  } catch (error) {
    add("API connectivity", false, error instanceof Error ? error.message : String(error));
  }

  if (client) {
    if (!client.hasSession) {
      add("Authentication", false, "Not signed in. Run `codemind login`.", false);
    } else {
      try {
        const me = await client.get<MeResponse>("/auth/me");
        add("Authentication", true, me.user.email, false);
      } catch (error) {
        add("Authentication", false, error instanceof Error ? error.message : String(error), false);
      }
    }
  }

  const config = context.config.load();
  if (client && config.defaultRepositoryId) {
    try {
      const repository = await resolveConfiguredRepository(context, client);
      let downloaded = true;
      try {
        await client.get(`/files/${repository.id}`, { query: { path: "" } });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) downloaded = false;
        else throw error;
      }
      add(
        "Selected repository",
        downloaded,
        downloaded ? repository.fullName : `${repository.fullName} source is not downloaded (run \`codemind repos download\`)`,
        false,
      );
    } catch (error) {
      add("Selected repository", false, error instanceof Error ? error.message : String(error), false);
    }
  } else if (!config.defaultRepositoryId) {
    add("Selected repository", true, "none selected (optional)", false);
  }

  if (client && config.defaultWorkspaceId) {
    try {
      const workspace = await resolveConfiguredWorkspace(context, client);
      add("Selected workspace", !workspace.archivedAt, workspace.archivedAt ? `${workspace.name} is archived` : workspace.name, false);
    } catch (error) {
      add("Selected workspace", false, error instanceof Error ? error.message : String(error), false);
    }
  } else if (!config.defaultWorkspaceId) {
    add("Selected workspace", true, "none selected (optional)", false);
  }

  const failed = checks.filter((check) => !check.ok && check.fatal);
  if (context.output.json) {
    context.output.printJson({ success: failed.length === 0, checks });
    return failed.length === 0 ? 0 : 1;
  }

  context.output.heading("CODEMIND doctor");
  for (const check of checks) context.output.check(check.ok, check.name, check.detail);
  context.output.blank();
  if (failed.length === 0) context.output.success("All required checks passed.");
  else context.output.error(`${failed.length} required check(s) failed.`);
  return failed.length === 0 ? 0 : 1;
}

async function runLocal(command: string, cwd: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, stdio: "inherit" });
    child.on("error", (error) => {
      process.stderr.write(`Unable to start command: ${error.message}\n`);
      resolve(1);
    });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function runInWorkspace(context: CommandContext, command: string, timeoutMs: number): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const workspace = await resolveConfiguredWorkspace(context, client, stringFlag(context.args, "workspace"));
  context.output.dim(`Running in ${workspace.name}: ${command}`);
  const result = await client.post<{ success: boolean; exitCode: number; stdout: string; stderr: string }>(
    `/ide/execution/${workspace.id}/command`,
    { command },
    { timeoutMs },
  );

  if (context.output.json) {
    context.output.printJson({ ...result, workspace: { id: workspace.id, name: workspace.name }, command });
    return result.exitCode === 0 ? 0 : 1;
  }
  if (result.stdout) process.stdout.write(result.stdout.endsWith("\n") ? result.stdout : `${result.stdout}\n`);
  if (result.stderr) process.stderr.write(result.stderr.endsWith("\n") ? result.stderr : `${result.stderr}\n`);
  if (result.exitCode === 0) context.output.success("Command finished with exit code 0.");
  else context.output.warn(`Command exited with code ${result.exitCode}.`);
  return result.exitCode === 0 ? 0 : 1;
}

async function runCommandWithDefault(context: CommandContext, fallback: string, label: string, timeoutMs: number): Promise<number> {
  const command = configuredCommand(context, fallback);
  if (!command.trim()) throw new UsageError(`A ${label} command is required.`);
  if (boolFlag(context.args, "local")) {
    context.output.dim(`Running locally in ${context.cwd}: ${command}`);
    return runLocal(command, context.cwd);
  }
  return runInWorkspace(context, command, timeoutMs);
}

export async function buildCommand(context: CommandContext): Promise<number> {
  return runCommandWithDefault(context, "npm run build", "build", 15 * 60 * 1000);
}

export async function testCommand(context: CommandContext): Promise<number> {
  return runCommandWithDefault(context, "npm test", "test", 15 * 60 * 1000);
}

export async function runCommand(context: CommandContext): Promise<number> {
  const command = stringFlag(context.args, "script") || stringFlag(context.args, "command") || messageFromPositionals(argsAfterCommand(context));
  if (!command.trim()) {
    throw new UsageError("A command is required.", "Usage: codemind run \"npm run lint\" (add --local to run outside the sandbox)");
  }
  if (boolFlag(context.args, "local")) {
    context.output.dim(`Running locally in ${context.cwd}: ${command}`);
    return runLocal(command, context.cwd);
  }
  return runInWorkspace(context, command, 20 * 60 * 1000);
}

function reportMarkdown(repository: Repository, intelligence: IntelligencePayload, graph: GraphPayload): string {
  const stats = intelligence.intelligence.statistics;
  const graphStats = graph.graph.statistics;
  const circular = graph.architecture.circularDependencies;
  const lines: string[] = [
    `# CODEMIND report: ${repository.fullName}`,
    "",
    `Generated ${new Date().toISOString()} by CODEMIND CLI ${getVersion()}.`,
    "",
    "## Repository",
    "",
    `- ID: \`${repository.id}\``,
    `- Language: ${repository.language ?? "unknown"}`,
    `- Default branch: ${repository.defaultBranch}`,
    `- Visibility: ${repository.isPrivate ? "private" : "public"}`,
    `- Stars: ${repository.stars}`,
    "",
    "## Code intelligence",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Scanned files | ${stats.scannedFiles} |`,
    `| Analyzed files | ${stats.analyzedFiles} |`,
    `| Failed files | ${stats.failedFiles} |`,
    `| Skipped files | ${stats.skippedFiles} |`,
    `| Source size | ${formatBytes(stats.totalSourceSize)} |`,
    `| Symbols | ${stats.totalSymbols} |`,
    `| Functions | ${stats.totalFunctions} |`,
    `| Classes | ${stats.totalClasses} |`,
    `| Methods | ${stats.totalMethods} |`,
    `| Components | ${stats.totalComponents} |`,
    `| Hooks | ${stats.totalHooks} |`,
    `| Imports | ${stats.totalImports} |`,
    `| Exports | ${stats.totalExports} |`,
    "",
    "## Dependency graph",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Files | ${graphStats.totalFiles} |`,
    `| Edges | ${graphStats.totalEdges} |`,
    `| Unresolved imports | ${graphStats.unresolvedImports} |`,
    `| External imports | ${graphStats.externalImports} |`,
    `| Analysis errors | ${graphStats.analysisErrors} |`,
    `| Circular groups | ${circular.circularDependencyGroups} |`,
    `| Files in cycles | ${circular.filesInCycles} |`,
    "",
    "## Most imported files",
    "",
  ];
  if (graphStats.mostImportedFiles.length === 0) lines.push("_None._");
  else {
    lines.push("| File | Imported by |", "| --- | --- |");
    graphStats.mostImportedFiles.slice(0, 15).forEach((entry) => lines.push(`| ${entry.path} | ${entry.count} |`));
  }
  lines.push("", "## Circular dependencies", "");
  if (circular.groups.length === 0) lines.push("_None detected._");
  else {
    circular.groups.slice(0, 20).forEach((group) => {
      lines.push(`- **Group ${group.id}** (${group.size} files): ${group.files.join(", ")}`);
    });
  }
  const failures = intelligence.intelligence.files.filter((file) => !file.success);
  if (failures.length) {
    lines.push("", "## Analysis failures", "");
    failures.slice(0, 20).forEach((file) => lines.push(`- \`${file.path}\`: ${file.error ?? "unknown error"}`));
    if (failures.length > 20) lines.push(`- ... and ${failures.length - 20} more`);
  }
  lines.push("");
  return lines.join("\n");
}

export async function reportCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true, timeoutMs: 120_000 });
  const repository = await resolveConfiguredRepository(context, client, stringFlag(context.args, "repo"));
  const [intelligence, graph] = await Promise.all([
    client.post<IntelligencePayload>(`/analysis/${repository.id}/intelligence`, {}),
    client.post<GraphPayload>(`/analysis/${repository.id}/graph`, {}),
  ]);

  const markdown = reportMarkdown(repository, intelligence, graph);
  const out = stringFlag(context.args, "out");

  if (context.output.json) {
    context.output.printJson({ success: true, repository, intelligence, graph, markdown });
    return 0;
  }
  if (out) {
    const target = path.resolve(context.cwd, out);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, markdown, "utf8");
    context.output.success(`Report written to ${target}`);
    return 0;
  }
  process.stdout.write(markdown);
  return 0;
}
