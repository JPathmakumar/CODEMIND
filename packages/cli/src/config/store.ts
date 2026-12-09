import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigError } from "../util/errors.js";

export interface CliConfig {
  apiUrl: string;
  origin: string;
  defaultRepositoryId?: string;
  defaultWorkspaceId?: string;
  color?: boolean;
  timeoutMs?: number;
}

export interface StoredUser {
  id: string;
  email: string;
}

export interface StoredCredentials {
  sessionToken: string;
  savedAt: string;
  expiresAt?: string;
  user?: StoredUser;
}

export const DEFAULT_CONFIG: CliConfig = {
  apiUrl: "http://localhost:4000/api",
  origin: "http://localhost:5173",
};

const CONFIG_KEYS: Record<string, keyof CliConfig> = {
  "api-url": "apiUrl",
  apiUrl: "apiUrl",
  origin: "origin",
  "default-repository": "defaultRepositoryId",
  defaultRepositoryId: "defaultRepositoryId",
  "default-workspace": "defaultWorkspaceId",
  defaultWorkspaceId: "defaultWorkspaceId",
  color: "color",
  timeout: "timeoutMs",
  "timeout-ms": "timeoutMs",
  timeoutMs: "timeoutMs",
};

export function resolveCodemindHome(): string {
  const override = process.env.CODEMIND_HOME;
  if (override && override.trim()) return path.resolve(override.trim());
  return path.join(os.homedir(), ".codemind");
}

function ensureHttpUrl(value: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ConfigError(`${label} is not a valid URL: ${value}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ConfigError(`${label} must use http or https: ${value}`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

function atomicWrite(filePath: string, contents: string, mode: number): void {
  const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temporary, contents, { encoding: "utf8", mode });
  renameSync(temporary, filePath);
  try {
    chmodSync(filePath, mode);
  } catch {
    // Windows does not fully support POSIX modes; ignore.
  }
}

export class ConfigStore {
  readonly homeDir: string;
  readonly configPath: string;
  readonly credentialsPath: string;
  readonly errorLogPath: string;

  constructor(homeDir: string = resolveCodemindHome()) {
    this.homeDir = homeDir;
    this.configPath = path.join(homeDir, "config.json");
    this.credentialsPath = path.join(homeDir, "credentials.json");
    this.errorLogPath = path.join(homeDir, "error.log");
  }

  ensureHome(): void {
    if (!existsSync(this.homeDir)) {
      mkdirSync(this.homeDir, { recursive: true, mode: 0o700 });
      try {
        chmodSync(this.homeDir, 0o700);
      } catch {
        // ignore on filesystems without POSIX modes
      }
    }
  }

  load(): CliConfig {
    let stored: Partial<CliConfig> = {};
    if (existsSync(this.configPath)) {
      let raw: string;
      try {
        raw = readFileSync(this.configPath, "utf8");
      } catch (error) {
        throw new ConfigError(`Unable to read config at ${this.configPath}.`, undefined);
      }
      try {
        stored = JSON.parse(raw) as Partial<CliConfig>;
      } catch {
        throw new ConfigError(`Config file is not valid JSON: ${this.configPath}`, "Delete or repair the file, then retry.");
      }
      if (stored === null || typeof stored !== "object" || Array.isArray(stored)) {
        throw new ConfigError(`Config file must contain a JSON object: ${this.configPath}`);
      }
    }

    const merged: CliConfig = {
      apiUrl: typeof stored.apiUrl === "string" ? stored.apiUrl : DEFAULT_CONFIG.apiUrl,
      origin: typeof stored.origin === "string" ? stored.origin : DEFAULT_CONFIG.origin,
    };
    if (typeof stored.defaultRepositoryId === "string") merged.defaultRepositoryId = stored.defaultRepositoryId;
    if (typeof stored.defaultWorkspaceId === "string") merged.defaultWorkspaceId = stored.defaultWorkspaceId;
    if (typeof stored.color === "boolean") merged.color = stored.color;
    if (typeof stored.timeoutMs === "number" && Number.isFinite(stored.timeoutMs) && stored.timeoutMs > 0) {
      merged.timeoutMs = stored.timeoutMs;
    }

    merged.apiUrl = ensureHttpUrl(merged.apiUrl, "apiUrl");
    merged.origin = ensureHttpUrl(merged.origin, "origin");
    return merged;
  }

  save(config: CliConfig): void {
    this.ensureHome();
    const normalized: CliConfig = {
      apiUrl: ensureHttpUrl(config.apiUrl, "apiUrl"),
      origin: ensureHttpUrl(config.origin, "origin"),
    };
    if (config.defaultRepositoryId) normalized.defaultRepositoryId = config.defaultRepositoryId;
    if (config.defaultWorkspaceId) normalized.defaultWorkspaceId = config.defaultWorkspaceId;
    if (typeof config.color === "boolean") normalized.color = config.color;
    if (typeof config.timeoutMs === "number") normalized.timeoutMs = config.timeoutMs;
    atomicWrite(this.configPath, `${JSON.stringify(normalized, null, 2)}\n`, 0o600);
  }

  setValue(key: string, rawValue: string): CliConfig {
    const mapped = CONFIG_KEYS[key];
    if (!mapped) throw new ConfigError(`Unknown config key "${key}".`, "Run `codemind config list` to see supported keys.");

    const config = this.load();
    if (mapped === "color") {
      const value = rawValue.trim().toLowerCase();
      if (["true", "1", "yes", "on"].includes(value)) config.color = true;
      else if (["false", "0", "no", "off"].includes(value)) config.color = false;
      else throw new ConfigError("color must be true or false.");
    } else if (mapped === "timeoutMs") {
      const seconds = Number(rawValue);
      if (!Number.isFinite(seconds) || seconds <= 0) throw new ConfigError("timeout must be a positive number of seconds.");
      config.timeoutMs = Math.round(seconds * 1000);
    } else if (mapped === "apiUrl") {
      config.apiUrl = ensureHttpUrl(rawValue, "apiUrl");
    } else if (mapped === "origin") {
      config.origin = ensureHttpUrl(rawValue, "origin");
    } else if (mapped === "defaultRepositoryId") {
      if (!rawValue.trim()) throw new ConfigError("default-repository cannot be empty.");
      config.defaultRepositoryId = rawValue.trim();
    } else if (mapped === "defaultWorkspaceId") {
      if (!rawValue.trim()) throw new ConfigError("default-workspace cannot be empty.");
      config.defaultWorkspaceId = rawValue.trim();
    }
    this.save(config);
    return config;
  }

  unsetValue(key: string): CliConfig {
    const normalized = key.trim();
    const config = this.load();
    if (["default-repository", "defaultRepositoryId"].includes(normalized)) delete config.defaultRepositoryId;
    else if (["default-workspace", "defaultWorkspaceId"].includes(normalized)) delete config.defaultWorkspaceId;
    else if (["color"].includes(normalized)) delete config.color;
    else if (["timeout", "timeout-ms", "timeoutMs"].includes(normalized)) delete config.timeoutMs;
    else throw new ConfigError(`Unknown config key "${key}".`, "Only optional keys can be unset: default-repository, default-workspace, color, timeout.");
    this.save(config);
    return config;
  }

  resolveApiUrl(config: CliConfig = this.load()): string {
    const override = process.env.CODEMIND_API_URL;
    if (override && override.trim()) return ensureHttpUrl(override.trim(), "CODEMIND_API_URL");
    return config.apiUrl;
  }

  resolveOrigin(config: CliConfig = this.load()): string {
    const override = process.env.CODEMIND_ORIGIN;
    if (override && override.trim()) return ensureHttpUrl(override.trim(), "CODEMIND_ORIGIN");
    return config.origin;
  }

  loadCredentials(): StoredCredentials | null {
    if (!existsSync(this.credentialsPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(this.credentialsPath, "utf8")) as Partial<StoredCredentials>;
      if (!parsed || typeof parsed !== "object" || typeof parsed.sessionToken !== "string" || !parsed.sessionToken) {
        return null;
      }
      const credentials: StoredCredentials = {
        sessionToken: parsed.sessionToken,
        savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
      };
      if (typeof parsed.expiresAt === "string") credentials.expiresAt = parsed.expiresAt;
      if (parsed.user && typeof parsed.user.id === "string" && typeof parsed.user.email === "string") {
        credentials.user = { id: parsed.user.id, email: parsed.user.email };
      }
      return credentials;
    } catch {
      return null;
    }
  }

  hasCredentials(): boolean {
    return this.loadCredentials() !== null;
  }

  saveCredentials(credentials: StoredCredentials): void {
    this.ensureHome();
    atomicWrite(this.credentialsPath, `${JSON.stringify(credentials, null, 2)}\n`, 0o600);
  }

  clearCredentials(): boolean {
    if (!existsSync(this.credentialsPath)) return false;
    rmSync(this.credentialsPath, { force: true });
    return true;
  }

  describe(): Record<string, unknown> {
    const config = this.load();
    const credentials = this.loadCredentials();
    return {
      homeDir: this.homeDir,
      configPath: this.configPath,
      credentialsPath: this.credentialsPath,
      apiUrl: config.apiUrl,
      origin: config.origin,
      defaultRepositoryId: config.defaultRepositoryId ?? null,
      defaultWorkspaceId: config.defaultWorkspaceId ?? null,
      color: config.color ?? null,
      timeoutMs: config.timeoutMs ?? null,
      environmentOverrides: {
        CODEMIND_HOME: Boolean(process.env.CODEMIND_HOME),
        CODEMIND_API_URL: Boolean(process.env.CODEMIND_API_URL),
        CODEMIND_ORIGIN: Boolean(process.env.CODEMIND_ORIGIN),
        CODEMIND_SESSION: Boolean(process.env.CODEMIND_SESSION),
      },
      authenticated: Boolean(process.env.CODEMIND_SESSION || credentials),
      account: credentials?.user?.email ?? null,
      sessionExpiresAt: credentials?.expiresAt ?? null,
    };
  }
}
