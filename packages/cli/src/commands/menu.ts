import type { CommandContext } from "../cli/context.js";
import type { Output } from "../ui/output.js";
import { isInteractive, promptLine } from "../ui/prompt.js";
import { configCommand } from "./config.js";
import { doctorCommand, statusCommand } from "./devtools.js";
import { listFilesCommand } from "./files.js";
import { renderFullHelp } from "./help.js";
import { chatCommand } from "./nexus.js";
import { listRepositoriesCommand } from "./repos.js";
import { listWorkspacesCommand } from "./workspaces.js";

interface MenuItem {
  label: string;
  run: (context: CommandContext) => Promise<number> | number;
}

const ITEMS: MenuItem[] = [
  { label: "Status", run: statusCommand },
  { label: "Repositories", run: listRepositoriesCommand },
  { label: "Repository files", run: listFilesCommand },
  { label: "Workspaces", run: listWorkspacesCommand },
  { label: "NEXUS chat", run: chatCommand },
  { label: "Doctor", run: doctorCommand },
  { label: "Configuration", run: configCommand },
  { label: "Help", run: (context: CommandContext) => { renderFullHelp(context.output); return 0; } },
];

function renderMenu(output: Output): void {
  output.heading("CODEMIND");
  ITEMS.forEach((item, index) => output.line(`  ${index + 1}) ${item.label}`));
  output.line("  0) Exit");
}

export async function menuCommand(context: CommandContext): Promise<number> {
  if (!isInteractive()) {
    renderFullHelp(context.output);
    return 0;
  }

  for (;;) {
    context.output.blank();
    renderMenu(context.output);
    const answer = (await promptLine("Select: ")).trim();
    if (answer === "0" || answer.toLowerCase() === "q") {
      context.output.dim("Goodbye.");
      return 0;
    }
    const selected = Number(answer);
    const item = Number.isInteger(selected) ? ITEMS[selected - 1] : undefined;
    if (!item) {
      context.output.warn("Enter a number from the menu.");
      continue;
    }
    context.output.blank();
    try {
      await item.run(context);
    } catch (error) {
      context.output.error(error instanceof Error ? error.message : String(error));
    }
  }
}
