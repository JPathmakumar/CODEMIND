import { boolFlag, type ParsedArgs } from "./args.js";
import type { ConfigStore } from "../config/store.js";
import { Output, resolveColorEnabled } from "../ui/output.js";

export interface CommandContext {
  readonly args: ParsedArgs;
  readonly config: ConfigStore;
  readonly output: Output;
  readonly cwd: string;
}

export function shiftContext(context: CommandContext, count = 1): CommandContext {
  return {
    ...context,
    args: {
      ...context.args,
      positionals: context.args.positionals.slice(count),
    },
  };
}

export function createContext(args: ParsedArgs, config: ConfigStore): CommandContext {
  const json = boolFlag(args, "json");
  const noColor = boolFlag(args, "no-color");
  const ascii = boolFlag(args, "ascii");
  const storedColor = config.load().color;
  const baseColor = resolveColorEnabled(noColor, json);
  const color = json || noColor ? false : storedColor === false ? false : storedColor === true ? true : baseColor;
  return {
    args,
    config,
    output: new Output({ color, json, ascii }),
    cwd: process.cwd(),
  };
}
