import { createInterface } from "node:readline/promises";
import { UsageError } from "../util/errors.js";

export function isInteractive(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

export function requireInteractive(action: string): void {
  if (!isInteractive()) {
    throw new UsageError(
      `${action} requires an interactive terminal.`,
      "Pass the required values as options (for example --email and --password-stdin) or run in a TTY.",
    );
  }
}

export async function promptLine(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return answer.trim();
  } finally {
    rl.close();
  }
}

export async function promptConfirm(question: string, defaultYes = false): Promise<boolean> {
  if (!isInteractive()) return defaultYes;
  const suffix = defaultYes ? " [Y/n] " : " [y/N] ";
  const answer = (await promptLine(`${question}${suffix}`)).toLowerCase();
  if (!answer) return defaultYes;
  return answer === "y" || answer === "yes";
}

export interface SelectOption<T extends string = string> {
  label: string;
  value: T;
  description?: string;
}

export async function promptSelect<T extends string>(
  question: string,
  options: readonly SelectOption<T>[],
): Promise<T> {
  if (options.length === 0) throw new UsageError("No options are available to select.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      process.stdout.write(`${question}\n`);
      options.forEach((option, index) => {
        const hint = option.description ? `  ${option.description}` : "";
        process.stdout.write(`  ${index + 1}) ${option.label}${hint}\n`);
      });
      const answer = (await rl.question("Select a number (or press Enter to cancel): ")).trim();
      if (!answer) throw new UsageError("Selection cancelled.");
      const selected = Number(answer);
      if (Number.isInteger(selected) && selected >= 1 && selected <= options.length) {
        return options[selected - 1]!.value;
      }
      process.stdout.write("Please enter a valid number.\n");
    }
  } finally {
    rl.close();
  }
}

export async function promptSecret(question: string): Promise<string> {
  const stdin = process.stdin;
  const stdout = process.stdout;

  if (!stdin.isTTY) {
    return readStdinLine();
  }

  stdout.write(question);

  return new Promise<string>((resolve, reject) => {
    let value = "";
    let done = false;
    const wasRaw = stdin.isRaw;

    const cleanup = () => {
      stdin.removeListener("data", onData);
      if (stdin.isTTY) stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };

    const finish = (result: string | Error) => {
      if (done) return;
      done = true;
      cleanup();
      stdout.write("\n");
      if (result instanceof Error) reject(result);
      else resolve(result);
    };

    const onData = (chunk: string) => {
      if (done) return;
      for (const character of chunk) {
        if (character === "\u0003") {
          finish(new UsageError("Cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          finish(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write("\b \b");
          }
          continue;
        }
        if (character >= " ") {
          value += character;
          stdout.write("*");
        }
      }
    };

    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    stdin.on("data", onData);
  });
}

export async function readStdinLine(): Promise<string> {
  const rl = createInterface({ input: process.stdin });
  try {
    const iterator = rl[Symbol.asyncIterator]();
    const result = await iterator.next();
    if (result.done) return "";
    const line = result.value as string;
    return line.replace(/\r$/, "");
  } finally {
    rl.close();
  }
}

export async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createPrompter() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return {
    question: (prompt: string) => rl.question(prompt),
    close: () => rl.close(),
  };
}
