import { stringFlag } from "../cli/args.js";
import type { CommandContext } from "../cli/context.js";
import { ConfigError, UsageError } from "../util/errors.js";

function rest(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

const OPTIONAL_KEYS = new Set(["default-repository", "default-workspace", "color", "timeout"]);

function resolveConfigValue(context: CommandContext, key: string): string {
  const config = context.config.load();
  const normalized = key.trim();
  switch (normalized) {
    case "api-url":
      return context.config.resolveApiUrl(config);
    case "origin":
      return context.config.resolveOrigin(config);
    case "default-repository":
      return config.defaultRepositoryId ?? "";
    case "default-workspace":
      return config.defaultWorkspaceId ?? "";
    case "color":
      return config.color === undefined ? "" : String(config.color);
    case "timeout":
      return config.timeoutMs === undefined ? "" : String(config.timeoutMs / 1000);
    default:
      throw new ConfigError(`Unknown config key "${key}".`, "Run `codemind config list` to see supported keys.");
  }
}

export async function configCommand(context: CommandContext): Promise<number> {
  const [subcommand, ...values] = rest(context);
  const key = values[0];

  switch (subcommand) {
    case undefined:
    case "list":
    case "show": {
      const described = context.config.describe();
      if (context.output.json) {
        context.output.printJson({ success: true, config: described });
        return 0;
      }
      context.output.heading("CODEMIND configuration");
      context.output.keyValue([
        { key: "api-url", value: String(described.apiUrl) },
        { key: "origin", value: String(described.origin) },
        { key: "default-repository", value: String(described.defaultRepositoryId ?? "(none)") },
        { key: "default-workspace", value: String(described.defaultWorkspaceId ?? "(none)") },
        { key: "color", value: String(described.color ?? "(auto)") },
        { key: "timeout", value: described.timeoutMs ? `${Number(described.timeoutMs) / 1000}s` : "(default)" },
        { key: "home", value: String(described.homeDir) },
        { key: "config file", value: String(described.configPath) },
        { key: "signed in", value: described.authenticated ? `yes (${described.account ?? "session token"})` : "no" },
      ]);
      const overrides = described.environmentOverrides as Record<string, boolean>;
      const active = Object.entries(overrides).filter(([, enabled]) => enabled).map(([name]) => name);
      if (active.length) context.output.bullet(`Environment overrides: ${active.join(", ")}`);
      return 0;
    }
    case "get": {
      if (!key) throw new UsageError("Usage: codemind config get <key>");
      const value = resolveConfigValue(context, key);
      if (context.output.json) context.output.printJson({ success: true, key, value });
      else context.output.line(value || "(not set)");
      return 0;
    }
    case "set": {
      if (!key) throw new UsageError("Usage: codemind config set <key> <value>");
      const value = values.slice(1).join(" ");
      if (!value) throw new UsageError("A value is required.");
      const config = context.config.setValue(key, value);
      if (context.output.json) context.output.printJson({ success: true, key, config });
      else context.output.success(`Set ${key}.`);
      return 0;
    }
    case "unset": {
      if (!key) throw new UsageError("Usage: codemind config unset <key>");
      if (!OPTIONAL_KEYS.has(key)) throw new ConfigError(`"${key}" cannot be unset.`, "Only default-repository, default-workspace, color, and timeout can be unset.");
      const config = context.config.unsetValue(key);
      if (context.output.json) context.output.printJson({ success: true, key, config });
      else context.output.success(`Unset ${key}.`);
      return 0;
    }
    case "path": {
      const described = context.config.describe();
      if (context.output.json) context.output.printJson({ success: true, homeDir: described.homeDir, configPath: described.configPath, credentialsPath: described.credentialsPath });
      else {
        context.output.line(String(described.homeDir));
        context.output.line(String(described.configPath));
        context.output.line(String(described.credentialsPath));
      }
      return 0;
    }
    default:
      throw new UsageError(`Unknown config subcommand "${subcommand}".`, "Use: codemind config list | get | set | unset | path");
  }
}

export async function selectDefaultRepositoryCommand(context: CommandContext): Promise<number> {
  const reference = stringFlag(context.args, "repo") || context.args.positionals[1];
  if (!reference) throw new UsageError("Usage: codemind repos use <id|owner/name>");
  const { client } = (await import("../cli/api-factory.js")).createClientBundle(context, { requireSession: true });
  const { resolveRepository } = await import("./shared.js");
  const repository = await resolveRepository(client, reference);
  const config = context.config.load();
  config.defaultRepositoryId = repository.id;
  context.config.save(config);
  if (context.output.json) context.output.printJson({ success: true, repository: { id: repository.id, fullName: repository.fullName } });
  else context.output.success(`Selected repository ${context.output.bold(repository.fullName)} (${repository.id}).`);
  return 0;
}
