import type { CommandContext } from "../cli/context.js";
import type { Output } from "../ui/output.js";
import { getVersion } from "../version.js";

const TOPICS: Record<string, string[]> = {
  auth: [
    "codemind login [--email <address>] [--password-stdin]",
    "codemind register [--email <address>] [--password-stdin]",
    "codemind verify-email <token> | --token <token>",
    "codemind resend-verification [--email <address>]",
    "codemind logout",
    "codemind whoami",
  ],
  repos: [
    "codemind repos list",
    "codemind repos github",
    "codemind repos import <https://github.com/owner/repo>",
    "codemind repos info [<id|owner/name>]",
    "codemind repos download [<id|owner/name>]",
    "codemind repos use <id|owner/name>",
    "codemind repos current",
    "codemind repos remove [<id|owner/name>] [--yes]",
  ],
  files: [
    "codemind files [tree] [path] [--repo <id>] [--path <path>]",
    "codemind files read <path> [--repo <id>] [--number]",
  ],
  analyze: [
    "codemind analyze symbols <path> [--repo <id>]",
    "codemind analyze imports <path> [--repo <id>]",
    "codemind analyze dependencies <path> [--repo <id>]",
    "codemind analyze graph [--repo <id>]",
    "codemind analyze intelligence [--repo <id>]",
    "codemind report [--repo <id>] [--out report.md]",
  ],
  nexus: [
    "codemind ask \"question\" [--repo <id>]",
    "codemind chat [--repo <id>]",
    "codemind explain <path> [--repo <id>] [--include-content]",
    "codemind debug \"error or stack trace\" [--repo <id>]",
    "codemind suggest \"change to make\" [--repo <id>]",
    "codemind review [--workspace <id>] [--task \"focus\"]",
    "codemind security [--repo <id>] [focus]",
    "codemind nexus ask|chat|explain|debug|suggest|review|security",
  ],
  workspaces: [
    "codemind workspaces list [--all]",
    "codemind workspaces create [--repo <id>] [--name <name>]",
    "codemind workspaces info [<id|name>]",
    "codemind workspaces files [<id|name>]",
    "codemind workspaces read <path> [<id|name>]",
    "codemind workspaces write <path> < file [<id|name>]",
    "codemind workspaces delete <path> [<id|name>] [--yes]",
    "codemind workspaces rename-file <from> <to> [<id|name>]",
    "codemind workspaces apply <directory> [--workspace <id>]",
    "codemind workspaces commit --message \"message\" [--workspace <id>]",
    "codemind workspaces exec --workspace <id> -- \"<command>\"",
    "codemind workspaces preview \"npm run dev\" [--port 5173] [--workspace <id>]",
    "codemind workspaces sync [<id|name>]",
    "codemind workspaces network on|off [<id|name>]",
    "codemind workspaces terminal [<id|name>]",
    "codemind workspaces use <id|name>",
    "codemind workspaces current",
    "codemind workspaces rename <id> <new name>",
    "codemind workspaces archive|restore [<id|name>] [--yes]",
  ],
  devtools: [
    "codemind status",
    "codemind health",
    "codemind doctor",
    "codemind build [--local] [--script \"npm run build\"] [--workspace <id>]",
    "codemind test [--local] [--script \"npm test\"] [--workspace <id>]",
    "codemind run \"<command>\" [--local] [--workspace <id>]",
  ],
  netlify: [
    "codemind netlify status",
    "codemind netlify connect --site <site-id> [--token-stdin]",
    "codemind netlify disconnect [--yes]",
    "codemind netlify deploy [--workspace <id>] [--build-command <command>] [--output-dir <dir>]",
  ],
  config: [
    "codemind config list",
    "codemind config get <key>",
    "codemind config set <key> <value>",
    "codemind config unset <key>",
    "codemind config path",
    "",
    "Keys: api-url, origin, default-repository, default-workspace, color, timeout",
    "Environment: CODEMIND_HOME, CODEMIND_API_URL, CODEMIND_ORIGIN, CODEMIND_SESSION",
  ],
};

const OVERVIEW = [
  "CODEMIND CLI - repository intelligence, NEXUS AI, and IDE workspaces.",
  "",
  "Usage: codemind <command> [options]",
  "",
  "Core commands:",
  "  login, register, verify-email, resend-verification, logout, whoami",
  "  config      Manage CLI configuration",
  "  repos       List, import, download, and select repositories",
  "  files       Browse repository files and read contents",
  "  analyze     Symbols, imports, dependencies, graph, intelligence",
  "  ask/chat    Ask NEXUS or start an interactive chat",
  "  explain     Explain a repository file",
  "  debug       Debug an error or stack trace",
  "  suggest     Propose code changes for a task",
  "  review      Multi-agent workspace review",
  "  security    Security review",
  "  workspaces  Create, edit, run, sync, and commit workspaces",
  "  status      Show API, account, and selection status",
  "  doctor      Diagnose the local CLI and API connection",
  "  health      Check the CODEMIND API",
  "  build/test/run  Run commands in a workspace sandbox (or --local)",
  "  report      Generate a repository intelligence report",
  "  netlify     Connect and deploy a workspace to Netlify",
  "  menu        Interactive menu",
  "  help        Show help (help <topic>)",
  "",
  "Global options: --json, --no-color, --ascii, --verbose, --api-url <url>, --origin <url>",
  "Topics: auth, repos, files, analyze, nexus, workspaces, devtools, netlify, config",
  "",
  "Examples:",
  "  codemind login --email you@example.com --password-stdin",
  "  codemind repos import https://github.com/owner/repo",
  "  codemind repos download && codemind repos use <id>",
  "  codemind ask \"Where is authentication implemented?\"",
  "  codemind workspaces create --repo <id> --name cli",
  "  codemind workspaces apply ./src --workspace <id>",
  "  codemind workspaces commit --message \"Update from CLI\"",
];

export function renderFullHelp(output: Output): void {
  output.heading(`CODEMIND CLI ${getVersion()}`);
  for (const line of OVERVIEW) output.line(line);
}

export function renderTopicHelp(output: Output, topic: string): boolean {
  const lines = TOPICS[topic];
  if (!lines) return false;
  output.heading(`codemind ${topic}`);
  for (const line of lines) output.line(line);
  return true;
}

export function helpCommand(context: CommandContext): number {
  const topic = context.args.positionals[1];
  if (!topic) {
    renderFullHelp(context.output);
    return 0;
  }
  if (!renderTopicHelp(context.output, topic)) {
    context.output.warn(`Unknown help topic "${topic}".`);
    renderFullHelp(context.output);
  }
  return 0;
}
