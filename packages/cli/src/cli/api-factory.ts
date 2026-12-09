import { stringFlag } from "./args.js";
import type { CommandContext } from "./context.js";
import { ApiClient } from "../api/client.js";
import type { CliConfig, StoredCredentials } from "../config/store.js";
import { AuthError } from "../util/errors.js";

export interface ClientOptions {
  requireSession?: boolean;
  timeoutMs?: number;
}

export interface ClientBundle {
  client: ApiClient;
  config: CliConfig;
  credentials: StoredCredentials | null;
  apiUrl: string;
  origin: string;
}

export function createClientBundle(context: CommandContext, options: ClientOptions = {}): ClientBundle {
  const config = context.config.load();
  const apiUrl =
    stringFlag(context.args, "api-url") ||
    process.env.CODEMIND_API_URL ||
    config.apiUrl;
  const origin =
    stringFlag(context.args, "origin") ||
    process.env.CODEMIND_ORIGIN ||
    config.origin;
  const credentials = context.config.loadCredentials();
  const sessionToken = process.env.CODEMIND_SESSION || credentials?.sessionToken;

  const requireSession = options.requireSession ?? true;
  if (requireSession && !sessionToken) {
    throw new AuthError(
      "You are not signed in to CODEMIND.",
      "Run `codemind login`, or set CODEMIND_SESSION for non-interactive use.",
    );
  }

  const client = new ApiClient({
    apiUrl,
    origin,
    sessionToken,
    timeoutMs: options.timeoutMs ?? config.timeoutMs,
  });

  return { client, config, credentials, apiUrl, origin };
}
