const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
} as const;

export function stripAnsi(value: string): string {
  return value.replace(/\x1b\[[0-9;]*m/g, "");
}

function visibleLength(value: string): number {
  return stripAnsi(value).length;
}

function padEndVisible(value: string, width: number): string {
  const padding = Math.max(0, width - visibleLength(value));
  return value + " ".repeat(padding);
}

export interface OutputOptions {
  color?: boolean;
  json?: boolean;
  ascii?: boolean;
}

export interface KeyValueRow {
  key: string;
  value: string;
}

const ASCII_SYMBOLS = {
  success: "OK",
  error: "ERR",
  warning: "WARN",
  info: "INFO",
  bullet: "-",
  check: "[x]",
  cross: "[ ]",
} as const;

const UNICODE_SYMBOLS = {
  success: "\u2714",
  error: "\u2716",
  warning: "\u26a0",
  info: "\u2139",
  bullet: "\u2022",
  check: "\u2714",
  cross: "\u2716",
} as const;

export class Output {
  readonly color: boolean;
  readonly json: boolean;
  private readonly symbols: typeof UNICODE_SYMBOLS | typeof ASCII_SYMBOLS;

  constructor(options: OutputOptions = {}) {
    this.color = options.color ?? false;
    this.json = options.json ?? false;
    this.symbols = options.ascii ? ASCII_SYMBOLS : UNICODE_SYMBOLS;
  }

  private paint(code: string, value: string): string {
    return this.color ? `${code}${value}${ANSI.reset}` : value;
  }

  bold(value: string): string {
    return this.paint(ANSI.bold, value);
  }

  dim(value: string): string {
    return this.paint(ANSI.dim, value);
  }

  red(value: string): string {
    return this.paint(ANSI.red, value);
  }

  green(value: string): string {
    return this.paint(ANSI.green, value);
  }

  yellow(value: string): string {
    return this.paint(ANSI.yellow, value);
  }

  blue(value: string): string {
    return this.paint(ANSI.blue, value);
  }

  magenta(value: string): string {
    return this.paint(ANSI.magenta, value);
  }

  cyan(value: string): string {
    return this.paint(ANSI.cyan, value);
  }

  gray(value: string): string {
    return this.paint(ANSI.gray, value);
  }

  line(value = ""): void {
    process.stdout.write(`${value}\n`);
  }

  blank(): void {
    process.stdout.write("\n");
  }

  success(message: string): void {
    this.line(`${this.green(this.symbols.success)} ${message}`);
  }

  error(message: string): void {
    process.stderr.write(`${this.red(this.symbols.error)} ${message}\n`);
  }

  warn(message: string): void {
    this.line(`${this.yellow(this.symbols.warning)} ${message}`);
  }

  info(message: string): void {
    this.line(`${this.blue(this.symbols.info)} ${message}`);
  }

  bullet(message: string): void {
    this.line(`${this.dim(this.symbols.bullet)} ${message}`);
  }

  title(message: string): void {
    this.line(this.bold(message));
  }

  heading(message: string): void {
    this.line(this.cyan(this.bold(message)));
  }

  check(ok: boolean, label: string, detail?: string): void {
    const marker = ok ? this.green(this.symbols.check) : this.red(this.symbols.cross);
    const suffix = detail ? ` ${this.dim(detail)}` : "";
    this.line(`${marker} ${label}${suffix}`);
  }

  printable(value: unknown): void {
    if (this.json) {
      this.printJson(value);
      return;
    }
    this.line(String(value));
  }

  printJson(value: unknown): void {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  }

  keyValue(rows: KeyValueRow[]): void {
    const width = rows.reduce((max, row) => Math.max(max, row.key.length), 0);
    for (const row of rows) {
      this.line(`${this.dim(padEndVisible(row.key, width))}  ${row.value}`);
    }
  }

  table(headers: string[], rows: string[][]): void {
    if (rows.length === 0) {
      this.line(this.dim("(no rows)"));
      return;
    }
    const widths = headers.map((header, column) =>
      rows.reduce((max, row) => Math.max(max, visibleLength(row[column] ?? "")), visibleLength(header)),
    );
    const renderRow = (cells: string[], paint?: (value: string) => string) =>
      cells
        .map((cell, column) => padEndVisible(paint ? paint(cell) : cell, widths[column]!))
        .join("  ")
        .replace(/\s+$/, "");
    this.line(renderRow(headers, (value) => this.bold(value)));
    this.line(this.dim(widths.map((width) => "-".repeat(width)).join("  ")));
    for (const row of rows) {
      this.line(renderRow(row));
    }
  }
}

export function resolveColorEnabled(explicitNoColor: boolean, json: boolean): boolean {
  if (explicitNoColor || json) return false;
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "") return false;
  if (process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0") return true;
  return Boolean(process.stdout.isTTY);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "-";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

export function shortId(id: string, length = 8): string {
  return id.length <= length ? id : id.slice(0, length);
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return "-";
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "-";
  const deltaSeconds = Math.round((Date.now() - timestamp) / 1000);
  if (deltaSeconds < 60) return "just now";
  const minutes = Math.round(deltaSeconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(value).toLocaleDateString();
}
