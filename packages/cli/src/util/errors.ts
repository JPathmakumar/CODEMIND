export const ExitCode = {
  OK: 0,
  ERROR: 1,
  USAGE: 2,
  AUTH: 3,
  API: 4,
  NETWORK: 5,
  NOT_FOUND: 6,
  CONFIG: 7,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export interface CliErrorOptions {
  code?: string;
  exitCode?: number;
  hint?: string;
  details?: unknown;
  cause?: unknown;
}

export class CliError extends Error {
  readonly code?: string;
  readonly exitCode: number;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(message: string, options: CliErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "CliError";
    this.code = options.code;
    this.exitCode = options.exitCode ?? ExitCode.ERROR;
    this.hint = options.hint;
    this.details = options.details;
  }
}

export class UsageError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, { exitCode: ExitCode.USAGE, hint });
    this.name = "UsageError";
  }
}

export class AuthError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, { exitCode: ExitCode.AUTH, hint });
    this.name = "AuthError";
  }
}

export class ConfigError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, { exitCode: ExitCode.CONFIG, hint });
    this.name = "ConfigError";
  }
}

export class NotFoundError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, { exitCode: ExitCode.NOT_FOUND, hint });
    this.name = "NotFoundError";
  }
}

export interface ApiErrorOptions {
  status?: number;
  code?: string;
  details?: unknown;
}

export class ApiError extends CliError {
  readonly status?: number;

  constructor(message: string, options: ApiErrorOptions = {}) {
    const exitCode = options.status === 401 || options.code === "UNAUTHENTICATED"
      ? ExitCode.AUTH
      : options.status === 404
        ? ExitCode.NOT_FOUND
        : ExitCode.API;
    super(message, {
      code: options.code,
      exitCode,
      details: options.details,
      hint: options.status === 401 ? "Your session may have expired. Run `codemind login` again." : undefined,
    });
    this.name = "ApiError";
    this.status = options.status;
  }
}

export class NetworkError extends CliError {
  constructor(message: string, cause?: unknown) {
    super(message, {
      exitCode: ExitCode.NETWORK,
      hint: "Check your network connection and that the CODEMIND API is running. Set a different URL with `codemind config set api-url <url>`.",
      cause,
    });
    this.name = "NetworkError";
  }
}

export function isCliError(error: unknown): error is CliError {
  return error instanceof CliError;
}
