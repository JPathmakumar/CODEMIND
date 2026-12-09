#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { ApiError, UsageError, isCliError } from "./util/errors.js";
import { boolFlag, parseArgs } from "./cli/args.js";
import { createContext } from "./cli/context.js";
import { ConfigStore } from "./config/store.js";
import { getVersion } from "./version.js";
import { Output, resolveColorEnabled } from "./ui/output.js";
import {
  loginCommand,
  logoutCommand,
  registerCommand,
  resendVerificationCommand,
  verifyEmailCommand,
  whoamiCommand,
} from "./commands/auth.js";
import { configCommand } from "./commands/config.js";
import { reposCommand } from "./commands/repos.js";
import { filesCommand } from "./commands/files.js";
import { analyzeCommand } from "./commands/analysis.js";
import {
  askCommand,
  chatCommand,
  debugCommand,
  explainCommand,
  nexusCommand,
  reviewCommand,
  securityCommand,
  suggestCommand,
} from "./commands/nexus.js";
import { workspacesCommand } from "./commands/workspaces.js";
import {
  buildCommand,
  doctorCommand,
  healthCommand,
  reportCommand,
  runCommand,
  statusCommand,
  testCommand,
} from "./commands/devtools.js";
import { netlifyCommand } from "./commands/netlify.js";
import { helpCommand, renderFullHelp, renderTopicHelp } from "./commands/help.js";
import { menuCommand } from "./commands/menu.js";
import type { CommandContext } from "./cli/context.js";

type Handler = (context: CommandContext) => Promise<number> | number;

const HANDLERS: Record<string, Handler> = {
  login: loginCommand,
  register: registerCommand,
  "verify-email": verifyEmailCommand,
  "resend-verification": resendVerificationCommand,
  logout: logoutCommand,
  whoami: whoamiCommand,
  config: configCommand,
  repos: reposCommand,
  repo: reposCommand,
  repositories: reposCommand,
  files: filesCommand,
  analyze: analyzeCommand,
  ask: askCommand,
  chat: chatCommand,
  explain: explainCommand,
  debug: debugCommand,
  suggest: suggestCommand,
  review: reviewCommand,
  security: securityCommand,
  nexus: nexusCommand,
  workspaces: workspacesCommand,
  ws: workspacesCommand,
  status: statusCommand,
  doctor: doctorCommand,
  health: healthCommand,
  build: buildCommand,
  test: testCommand,
  run: runCommand,
  report: reportCommand,
  netlify: netlifyCommand,
  menu: menuCommand,
  help: helpCommand,
};

const HELP_TOPICS: Record<string, string> = {
  login: "auth",
  register: "auth",
  "verify-email": "auth",
  "resend-verification": "auth",
  logout: "auth",
  whoami: "auth",
  repos: "repos",
  repo: "repos",
  repositories: "repos",
  files: "files",
  analyze: "analyze",
  report: "analyze",
  ask: "nexus",
  chat: "nexus",
  explain: "nexus",
  debug: "nexus",
  suggest: "nexus",
  review: "nexus",
  security: "nexus",
  nexus: "nexus",
  workspaces: "workspaces",
  ws: "workspaces",
  status: "devtools",
  doctor: "devtools",
  health: "devtools",
  build: "devtools",
  test: "devtools",
  run: "devtools",
  netlify: "netlify",
  config: "config",
};

function fallbackOutput(): Output {
  return new Output({ color: resolveColorEnabled(false, false) });
}

function logFailure(config: ConfigStore | null, error: unknown, verbose: boolean): void {
  if (error instanceof UsageError) return;
  try {
    const store = config ?? new ConfigStore();
    store.ensureHome();
    const detail = error instanceof Error ? `${error.stack ?? error.message}` : String(error);
    appendFileSync(store.errorLogPath, `[${new Date().toISOString()}] ${detail}\n\n`, "utf8");
  } catch {
    // Logging must never replace the original failure.
  }
  if (verbose && error instanceof Error && error.stack) {
    process.stderr.write(`${error.stack}\n`);
  }
}

async function run(argv: string[]): Promise<number> {
  const args = parseArgs(argv);

  if (boolFlag(args, "version")) {
    process.stdout.write(`${getVersion()}\n`);
    return 0;
  }

  const [command] = args.positionals;
  const config = new ConfigStore();
  const context = createContext(args, config);

  if (boolFlag(args, "help")) {
    const topic = command ? HELP_TOPICS[command] : undefined;
    if (topic) renderTopicHelp(context.output, topic);
    else renderFullHelp(context.output);
    return 0;
  }

  if (!command) {
    renderFullHelp(context.output);
    return 0;
  }

  const handler = HANDLERS[command];
  if (!handler) {
    context.output.error(`Unknown command "${command}".`);
    context.output.bullet("Run `codemind help` for the list of commands.");
    return 2;
  }

  return handler(context);
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  const output = fallbackOutput();
  if (isCliError(error)) {
    output.error(error.message);
    if (error.hint) output.dim(error.hint);
    if (error instanceof ApiError && error.details !== undefined && process.argv.includes("--verbose")) {
      output.printJson(error.details);
    }
    process.exitCode = error.exitCode;
  } else {
    output.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
  logFailure(null, error, process.argv.includes("--verbose"));
}
