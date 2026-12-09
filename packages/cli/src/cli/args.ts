import { UsageError } from "../util/errors.js";

export type FlagValue = string | boolean | string[];

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, FlagValue>;
}

export const DEFAULT_BOOLEAN_FLAGS = new Set([
  "help",
  "version",
  "json",
  "yes",
  "no-color",
  "ascii",
  "verbose",
  "dry-run",
  "force",
  "all",
  "password-stdin",
  "include-content",
  "sandbox",
  "local",
  "number",
  "refresh",
  "token-stdin",
]);

const SHORT_FLAGS: Record<string, string> = {
  h: "help",
  v: "version",
  y: "yes",
  j: "json",
  a: "all",
};

function setFlag(flags: Record<string, FlagValue>, name: string, value: FlagValue): void {
  const existing = flags[name];
  if (existing === undefined) {
    flags[name] = value;
    return;
  }
  if (Array.isArray(existing)) {
    existing.push(String(value));
    return;
  }
  flags[name] = [String(existing), String(value)];
}

export function parseArgs(
  argv: readonly string[],
  booleanFlags: ReadonlySet<string> = DEFAULT_BOOLEAN_FLAGS,
): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, FlagValue> = {};
  let index = 0;

  while (index < argv.length) {
    const token = argv[index]!;

    if (token === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }

    if (token.startsWith("--")) {
      const body = token.slice(2);
      if (!body) {
        index += 1;
        continue;
      }

      const equals = body.indexOf("=");
      if (equals !== -1) {
        const name = body.slice(0, equals);
        const value = body.slice(equals + 1);
        if (!name) throw new UsageError(`Invalid flag "${token}".`);
        setFlag(flags, name, value);
        index += 1;
        continue;
      }

      if (body.startsWith("no-") && body.length > 3) {
        setFlag(flags, body.slice(3), false);
        index += 1;
        continue;
      }

      if (booleanFlags.has(body)) {
        setFlag(flags, body, true);
        index += 1;
        continue;
      }

      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("-")) {
        setFlag(flags, body, next);
        index += 2;
        continue;
      }

      setFlag(flags, body, true);
      index += 1;
      continue;
    }

    if (token.startsWith("-") && token.length > 1) {
      for (const short of token.slice(1)) {
        const name = SHORT_FLAGS[short];
        if (!name) throw new UsageError(`Unknown option "-${short}".`);
        setFlag(flags, name, true);
      }
      index += 1;
      continue;
    }

    positionals.push(token);
    index += 1;
  }

  return { positionals, flags };
}

export function firstString(value: FlagValue | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[value.length - 1];
  return undefined;
}

export function stringFlag(args: ParsedArgs, name: string): string | undefined {
  const value = args.flags[name];
  if (value === undefined) return undefined;
  if (typeof value === "boolean") return value ? "" : undefined;
  return firstString(value);
}

export function requiredStringFlag(args: ParsedArgs, name: string): string {
  const value = stringFlag(args, name);
  if (!value) throw new UsageError(`Missing required option --${name}.`);
  return value;
}

export function boolFlag(args: ParsedArgs, name: string): boolean {
  const value = args.flags[name];
  if (value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.length > 0 && value[value.length - 1] !== "false";
  return value !== "false" && value !== "0";
}

export function numberFlag(args: ParsedArgs, name: string): number | undefined {
  const raw = stringFlag(args, name);
  if (raw === undefined || raw === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new UsageError(`Option --${name} must be a number.`);
  return parsed;
}

export function commandAndSub(args: ParsedArgs): { command?: string; subcommand?: string; rest: string[] } {
  const [command, subcommand, ...rest] = args.positionals;
  return { command, subcommand, rest };
}
