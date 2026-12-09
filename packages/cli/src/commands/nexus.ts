import { randomUUID } from "node:crypto";
import type { AgentReport, ChatReply, Conversation, FileContent, Message } from "../api/types.js";
import { boolFlag, stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import { shiftContext, type CommandContext } from "../cli/context.js";
import { ApiError, UsageError } from "../util/errors.js";
import { createPrompter, isInteractive, promptLine, requireInteractive } from "../ui/prompt.js";
import { formatEvidence, messageFromPositionals, resolveConfiguredRepository, resolveConfiguredWorkspace, resolveRepository, truncate } from "./shared.js";

const AI_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_MESSAGE = 10_000;

function rest(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

function clampMessage(message: string): string {
  const trimmed = message.trim();
  if (trimmed.length <= MAX_MESSAGE) return trimmed;
  return `${trimmed.slice(0, MAX_MESSAGE - 60)}\n\n[Message truncated by the CODEMIND CLI.]`;
}

async function optionalRepositoryId(
  context: CommandContext,
  client: ReturnType<typeof createClientBundle>["client"],
): Promise<string | null> {
  const explicit = stringFlag(context.args, "repo");
  const configured = explicit || context.config.load().defaultRepositoryId;
  if (!configured) return null;
  const repository = await resolveRepository(client, configured);
  return repository.id;
}

function printChatReply(context: CommandContext, payload: ChatReply): void {
  if (context.output.json) {
    context.output.printJson(payload);
    return;
  }
  if (payload.repository) {
    context.output.dim(`Repository context: ${payload.repository.fullName}`);
  }
  if (payload.context) {
    context.output.dim(
      `Scanned ${payload.context.scannedFiles} files, matched ${payload.context.matchedFiles}, used ${payload.context.returnedSnippets} snippets${payload.context.truncated ? " (truncated)" : ""}.`,
    );
  }
  context.output.blank();
  context.output.line(payload.reply);
  const evidence = formatEvidence(payload.evidence);
  if (evidence) {
    context.output.blank();
    context.output.title("Evidence");
    context.output.line(evidence);
  }
}

async function requestAsk(context: CommandContext, message: string, repositoryId: string | null): Promise<ChatReply> {
  const { client } = createClientBundle(context, { requireSession: true, timeoutMs: AI_TIMEOUT_MS });
  return client.post<ChatReply>(
    "/assistant/chat",
    { message: clampMessage(message), ...(repositoryId ? { repositoryId } : {}) },
    { timeoutMs: AI_TIMEOUT_MS },
  );
}

export async function askCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repositoryId = await optionalRepositoryId(context, client);

  let question = stringFlag(context.args, "message") || messageFromPositionals(rest(context));
  if (!question) {
    if (!isInteractive()) throw new UsageError("A question is required.", "Usage: codemind ask \"your question\"");
    question = await promptLine("Ask NEXUS: ");
  }
  if (!question.trim()) throw new UsageError("A question is required.");

  const payload = await requestAsk(context, question, repositoryId);
  printChatReply(context, payload);
  return 0;
}

export async function explainCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repository = await resolveConfiguredRepository(context, client, stringFlag(context.args, "repo")).catch(() => null);
  const repositoryId = repository?.id ?? null;
  const path = stringFlag(context.args, "path") ?? rest(context)[0];
  if (!path) throw new UsageError("A file path is required.", "Usage: codemind explain <path> [--repo <id>]");

  if (!repositoryId && !boolFlag(context.args, "include-content")) {
    throw new UsageError(
      "No repository selected for context.",
      "Select one with `codemind repos use <id>`, pass --repo, or add --include-content to send the file excerpt directly.",
    );
  }

  let prompt = `Explain the file "${path}" in this repository. Cover its purpose, the key functions/classes, data flow, its most important dependencies, and any risks or improvement opportunities. Cite file paths and line numbers.`;
  if (repositoryId) {
    try {
      const file = await client.get<FileContent>(`/files/${repositoryId}/content`, { query: { path } });
      if (boolFlag(context.args, "include-content")) {
        prompt += `\n\nFILE EXCERPT (${path}):\n\`\`\`\n${truncate(file.content, 6000)}\n\`\`\``;
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        throw new UsageError(`File "${path}" was not found in the repository.`, "Use `codemind files tree` to browse paths.");
      }
      throw error;
    }
  }

  const payload = await requestAsk(context, prompt, repositoryId);
  printChatReply(context, payload);
  return 0;
}

export async function debugCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repositoryId = await optionalRepositoryId(context, client);
  let errorText = stringFlag(context.args, "message") || messageFromPositionals(rest(context));
  if (!errorText) {
    if (!isInteractive()) throw new UsageError("Error text is required.", "Usage: codemind debug \"<error or stack trace>\"");
    errorText = await promptLine("Paste the error or stack trace: ");
  }
  if (!errorText.trim()) throw new UsageError("Error text is required.");
  const prompt = `Debug the following problem in this codebase. Identify the most likely root causes, how to reproduce them, and targeted fixes. Distinguish confirmed findings from hypotheses.\n\nPROBLEM:\n${errorText}`;
  const payload = await requestAsk(context, prompt, repositoryId);
  printChatReply(context, payload);
  return 0;
}

export async function suggestCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repositoryId = await optionalRepositoryId(context, client);
  let task = stringFlag(context.args, "message") || messageFromPositionals(rest(context));
  if (!task) {
    if (!isInteractive()) throw new UsageError("A task is required.", "Usage: codemind suggest \"<change to make>\"");
    task = await promptLine("Describe the change you want: ");
  }
  if (!task.trim()) throw new UsageError("A task is required.");
  const prompt = `Propose concrete, minimal code changes for the following task. Prefer existing project conventions. Return focused code snippets or a unified diff and list the files that would change. Do not invent file paths.\n\nTASK:\n${task}`;
  const payload = await requestAsk(context, prompt, repositoryId);
  printChatReply(context, payload);
  return 0;
}

export async function securityCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const repositoryId = await optionalRepositoryId(context, client);
  const focus = stringFlag(context.args, "path") || messageFromPositionals(rest(context));
  const prompt = `Perform a security review of this codebase${focus ? `, focusing on ${focus}` : ""}. Examine trust boundaries, authentication and authorization, injection risks, secret exposure, unsafe file paths, SSRF, and sandbox assumptions. Rank findings by severity (critical, high, medium, low) and cite file paths and line numbers.`;
  const payload = await requestAsk(context, prompt, repositoryId);
  printChatReply(context, payload);
  return 0;
}

export async function reviewCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: true });
  const task = stringFlag(context.args, "task") || messageFromPositionals(rest(context)) || "Review the current workspace changes.";
  const workspaceReference = stringFlag(context.args, "workspace") || context.config.load().defaultWorkspaceId;

  if (workspaceReference) {
    const workspace = await resolveConfiguredWorkspace(context, client, workspaceReference);
    const result = await client.post<{ success: boolean; reports: AgentReport[] }>(
      `/ide/agents/${workspace.id}/review`,
      { task: clampMessage(task), files: [] },
      { timeoutMs: AI_TIMEOUT_MS },
    );
    if (context.output.json) {
      context.output.printJson({ success: true, workspace: { id: workspace.id, name: workspace.name }, reports: result.reports });
      return 0;
    }
    context.output.heading(`NEXUS multi-agent review: ${workspace.name}`);
    for (const report of result.reports) {
      context.output.blank();
      context.output.title(`${report.title} (${report.agent})`);
      context.output.line(report.report);
    }
    return 0;
  }

  const repositoryId = await optionalRepositoryId(context, client);
  if (!repositoryId) {
    throw new UsageError(
      "No workspace or repository selected for review.",
      "Select a repository with `codemind repos use <id>` or a workspace with `codemind workspaces use <id>`.",
    );
  }
  const payload = await requestAsk(
    context,
    `Review this codebase for architecture, security, debugging risks, and missing tests. Prioritize concrete findings by severity and cite file paths and line numbers.\n\nFocus: ${task}`,
    repositoryId,
  );
  printChatReply(context, payload);
  return 0;
}

export async function chatCommand(context: CommandContext): Promise<number> {
  requireInteractive("Interactive NEXUS chat");
  const { client } = createClientBundle(context, { requireSession: true, timeoutMs: AI_TIMEOUT_MS });
  const repositoryId = await optionalRepositoryId(context, client);

  const created = await client.post<{ success: boolean; conversation: Conversation }>("/assistant/conversations", {
    repositoryId,
  });
  let conversation: Conversation = created.conversation;

  const prompter = createPrompter();
  context.output.heading("NEXUS chat");
  context.output.dim(
    conversation.repository?.fullName
      ? `Repository: ${conversation.repository.fullName}`
      : "No repository context selected (use /repo <id|owner/name> to attach one).",
  );
  context.output.dim("Commands: /repo [ref], /clear, /help, /exit");

  try {
    for (;;) {
      let input: string;
      try {
        input = (await prompter.question(context.output.cyan("you> "))).trim();
      } catch {
        break;
      }
      if (!input) continue;

      if (input === "/exit" || input === "/quit") break;
      if (input === "/help") {
        context.output.bullet("/repo [ref] - show or change the repository context");
        context.output.bullet("/clear - delete this conversation's messages");
        context.output.bullet("/exit - leave the chat (the conversation is saved)");
        continue;
      }
      if (input === "/clear") {
        try {
          await client.delete(`/assistant/conversations/${conversation.id}/messages`);
          context.output.success("Conversation cleared.");
        } catch (error) {
          context.output.error(error instanceof Error ? error.message : String(error));
        }
        continue;
      }
      if (input.startsWith("/repo")) {
        const reference = input.slice("/repo".length).trim();
        if (!reference) {
          context.output.info(conversation.repository?.fullName ?? "No repository context is set.");
          continue;
        }
        try {
          const repository = await resolveRepository(client, reference);
          const updated = await client.patch<{ success: boolean; conversation: Conversation }>(
            `/assistant/conversations/${conversation.id}`,
            { repositoryId: repository.id },
          );
          conversation = updated.conversation;
          context.output.success(`Repository context set to ${repository.fullName}.`);
        } catch (error) {
          context.output.error(error instanceof Error ? error.message : String(error));
        }
        continue;
      }

      process.stdout.write(context.output.dim("NEXUS is thinking..."));
      try {
        const result = await client.post<{ success: boolean; assistantMessage: Message; userMessage: Message; context?: ChatReply["context"] }>(
          `/assistant/conversations/${conversation.id}/messages`,
          { message: clampMessage(input), clientMessageId: randomUUID() },
          { timeoutMs: AI_TIMEOUT_MS },
        );
        process.stdout.write("\r\u001b[2K");
        context.output.blank();
        context.output.line(result.assistantMessage.content);
        const evidence = formatEvidence(result.assistantMessage.evidence);
        if (evidence) {
          context.output.blank();
          context.output.title("Evidence");
          context.output.line(evidence);
        }
        if (result.context) {
          context.output.dim(
            `Context: ${result.context.matchedFiles}/${result.context.scannedFiles} files, ${result.context.returnedSnippets} snippets${result.context.truncated ? " (truncated)" : ""}.`,
          );
        }
        context.output.blank();
      } catch (error) {
        process.stdout.write("\r\u001b[2K");
        if (error instanceof ApiError && error.status === 409) {
          context.output.warn(error.message);
        } else {
          context.output.error(error instanceof Error ? error.message : String(error));
        }
        context.output.blank();
      }
    }
  } finally {
    prompter.close();
  }

  context.output.blank();
  context.output.success(`Chat saved. Resume later from the web app (conversation ${conversation.id}).`);
  return 0;
}

export async function nexusCommand(context: CommandContext): Promise<number> {
  const [subcommand] = rest(context);
  const target = shiftContext(context);
  switch (subcommand) {
    case undefined:
    case "ask":
      return askCommand(target);
    case "chat":
      return chatCommand(target);
    case "explain":
      return explainCommand(target);
    case "debug":
      return debugCommand(target);
    case "suggest":
      return suggestCommand(target);
    case "review":
      return reviewCommand(target);
    case "security":
      return securityCommand(target);
    default:
      throw new UsageError(`Unknown nexus subcommand "${subcommand}".`, "Use: codemind nexus ask|chat|explain|debug|suggest|review|security");
  }
}
