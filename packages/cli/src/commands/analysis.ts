import { stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import type { CommandContext } from "../cli/context.js";
import { UsageError } from "../util/errors.js";
import { formatBytes } from "../ui/output.js";
import { resolveConfiguredRepository } from "./shared.js";

interface SymbolEntry {
  name: string;
  type: string;
  line: number;
  endLine: number;
}

interface SymbolsResponse {
  success: boolean;
  repository: string;
  path: string;
  analysis: {
    fileName: string;
    language: string;
    totalSymbols: number;
    functions: SymbolEntry[];
    classes: SymbolEntry[];
    methods: SymbolEntry[];
  };
}

interface ImportsResponse {
  success: boolean;
  repository: string;
  path: string;
  analysis: {
    fileName: string;
    totalImports: number;
    imports: Array<{ source: string; type: string; line: number; symbols: Array<{ imported: string; local: string }> }>;
  };
}

interface DependenciesResponse {
  success: boolean;
  repository: string;
  path: string;
  analysis: {
    fileName: string;
    totalDependencies: number;
    resolvedDependencies: number;
    unresolvedDependencies: number;
    dependencies: Array<{ source: string; type: string; resolvedPath: string | null; reason: string | null }>;
  };
}

interface GraphResponse {
  success: boolean;
  repository: string;
  graph: {
    nodes: Array<{ id: string; name: string; extension: string; importsCount: number; importedByCount: number }>;
    edges: Array<{ id: string; source: string; target: string; importSource: string }>;
    statistics: {
      totalFiles: number;
      totalEdges: number;
      unresolvedImports: number;
      externalImports: number;
      analysisErrors: number;
      assetImports: number;
      generatedImports: number;
      mostImportedFiles: Array<{ path: string; count: number }>;
    };
  };
  architecture: {
    circularDependencies: {
      circularDependencyGroups: number;
      filesInCycles: number;
      groups: Array<{ id: string; files: string[]; size: number }>;
    };
  };
}

interface IntelligenceResponse {
  success: boolean;
  repository: string;
  intelligence: {
    statistics: {
      scannedFiles: number;
      analyzedFiles: number;
      failedFiles: number;
      skippedFiles: number;
      totalSourceSize: number;
      totalSymbols: number;
      totalFunctions: number;
      totalClasses: number;
      totalMethods: number;
      totalComponents: number;
      totalHooks: number;
      totalImports: number;
      totalExports: number;
      truncated: boolean;
      detailsTruncated: boolean;
    };
    files: Array<{ path: string; success: boolean; error?: string }>;
  };
}

function rest(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

export async function analyzeCommand(context: CommandContext): Promise<number> {
  const [kind = "symbols"] = rest(context);
  const { client } = createClientBundle(context, { requireSession: true, timeoutMs: 120_000 });
  const repository = await resolveConfiguredRepository(context, client, stringFlag(context.args, "repo"));
  const path = stringFlag(context.args, "path") ?? rest(context)[1];

  const fileLevel = kind === "symbols" || kind === "imports" || kind === "dependencies";
  if (fileLevel && !path) {
    throw new UsageError(`The ${kind} analysis requires a file path.`, `Usage: codemind analyze ${kind} <path>`);
  }

  switch (kind) {
    case "symbols": {
      const result = await client.post<SymbolsResponse>(`/analysis/${repository.id}`, { path });
      if (context.output.json) return outputJson(context, result);
      const { analysis } = result;
      context.output.heading(`${analysis.fileName} - ${analysis.totalSymbols} symbols (${analysis.language})`);
      const rows = [
        ...analysis.functions.map((entry) => ["function", entry.name, `${entry.line}-${entry.endLine}`]),
        ...analysis.classes.map((entry) => ["class", entry.name, `${entry.line}-${entry.endLine}`]),
        ...analysis.methods.map((entry) => ["method", entry.name, `${entry.line}-${entry.endLine}`]),
      ];
      context.output.table(["Type", "Symbol", "Lines"], rows);
      return 0;
    }
    case "imports": {
      const result = await client.post<ImportsResponse>(`/analysis/${repository.id}/imports`, { path });
      if (context.output.json) return outputJson(context, result);
      context.output.heading(`${result.analysis.fileName} - ${result.analysis.totalImports} imports`);
      context.output.table(
        ["Source", "Kind", "Line", "Symbols"],
        result.analysis.imports.map((entry) => [
          entry.source,
          entry.type,
          String(entry.line),
          entry.symbols.map((symbol) => symbol.local || symbol.imported).join(", ") || "-",
        ]),
      );
      return 0;
    }
    case "dependencies": {
      const result = await client.post<DependenciesResponse>(`/analysis/${repository.id}/dependencies`, { path });
      if (context.output.json) return outputJson(context, result);
      context.output.heading(`${result.analysis.fileName} - ${result.analysis.totalDependencies} dependencies`);
      context.output.keyValue([
        { key: "Resolved", value: String(result.analysis.resolvedDependencies) },
        { key: "Unresolved", value: String(result.analysis.unresolvedDependencies) },
      ]);
      context.output.table(
        ["Source", "Type", "Resolved path", "Reason"],
        result.analysis.dependencies.map((entry) => [
          entry.source,
          entry.type,
          entry.resolvedPath ?? "-",
          entry.reason ?? "-",
        ]),
      );
      return 0;
    }
    case "graph": {
      const result = await client.post<GraphResponse>(`/analysis/${repository.id}/graph`, {});
      if (context.output.json) return outputJson(context, result);
      const statistics = result.graph.statistics;
      context.output.heading(`${result.repository} - dependency graph`);
      context.output.keyValue([
        { key: "Files", value: String(statistics.totalFiles) },
        { key: "Edges", value: String(statistics.totalEdges) },
        { key: "Unresolved imports", value: String(statistics.unresolvedImports) },
        { key: "External imports", value: String(statistics.externalImports) },
        { key: "Analysis errors", value: String(statistics.analysisErrors) },
        { key: "Circular groups", value: String(result.architecture.circularDependencies.circularDependencyGroups) },
        { key: "Files in cycles", value: String(result.architecture.circularDependencies.filesInCycles) },
      ]);
      if (result.architecture.circularDependencies.groups.length) {
        context.output.blank();
        context.output.title("Circular dependencies");
        context.output.table(
          ["Group", "Size", "Files"],
          result.architecture.circularDependencies.groups.map((group) => [
            group.id,
            String(group.size),
            group.files.join(", "),
          ]),
        );
      }
      return 0;
    }
    case "intelligence":
    case "overview": {
      const result = await client.post<IntelligenceResponse>(`/analysis/${repository.id}/intelligence`, {});
      if (context.output.json) return outputJson(context, result);
      const statistics = result.intelligence.statistics;
      context.output.heading(`${result.repository} - code intelligence`);
      context.output.keyValue([
        { key: "Scanned files", value: String(statistics.scannedFiles) },
        { key: "Analyzed files", value: String(statistics.analyzedFiles) },
        { key: "Failed files", value: String(statistics.failedFiles) },
        { key: "Skipped files", value: String(statistics.skippedFiles) },
        { key: "Source size", value: formatBytes(statistics.totalSourceSize) },
        { key: "Symbols", value: String(statistics.totalSymbols) },
        { key: "Functions", value: String(statistics.totalFunctions) },
        { key: "Classes", value: String(statistics.totalClasses) },
        { key: "Methods", value: String(statistics.totalMethods) },
        { key: "Components", value: String(statistics.totalComponents) },
        { key: "Hooks", value: String(statistics.totalHooks) },
        { key: "Imports", value: String(statistics.totalImports) },
        { key: "Exports", value: String(statistics.totalExports) },
      ]);
      if (statistics.truncated || statistics.detailsTruncated) {
        context.output.warn("Repository analysis was truncated because the repository is large.");
      }
      const failures = result.intelligence.files.filter((file) => !file.success);
      if (failures.length) {
        context.output.blank();
        context.output.title("Files that failed analysis");
        failures.slice(0, 20).forEach((file) => context.output.bullet(`${file.path}: ${file.error ?? "unknown error"}`));
        if (failures.length > 20) context.output.bullet(`... and ${failures.length - 20} more`);
      }
      return 0;
    }
    default:
      throw new UsageError(`Unknown analysis kind "${kind}".`, "Use: symbols | imports | dependencies | graph | intelligence");
  }
}

function outputJson(context: CommandContext, value: unknown): number {
  context.output.printJson(value);
  return 0;
}
