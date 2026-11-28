import {
  scanRepositorySourceFiles,
  GRAPH_LIMITS,
} from "./dependency-graph.service.js";

import {
  analyzeCodeIntelligence,
  type CodeIntelligenceResult,
} from "./code-intelligence.service.js";

export interface RepositoryIntelligenceFile {
  path: string;
  success: boolean;
  analysis?: CodeIntelligenceResult;
  error?: string;
}

export interface RepositoryCodeIntelligenceResult {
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
  files: RepositoryIntelligenceFile[];
}

const DETAIL_LIMIT = 1_000;

export async function analyzeRepositoryCodeIntelligence(
  repositoryRoot: string
): Promise<RepositoryCodeIntelligenceResult> {
  const scan = await scanRepositorySourceFiles(repositoryRoot);

  const files: RepositoryIntelligenceFile[] = [];

  const statistics = {
    scannedFiles: scan.files.length,
    analyzedFiles: 0,
    failedFiles: 0,
    skippedFiles: scan.skippedFiles,
    totalSourceSize: scan.totalSourceSize,
    totalSymbols: 0,
    totalFunctions: 0,
    totalClasses: 0,
    totalMethods: 0,
    totalComponents: 0,
    totalHooks: 0,
    totalImports: 0,
    totalExports: 0,
    truncated: scan.truncated,
    detailsTruncated: false,
  };

  const concurrency = GRAPH_LIMITS.concurrency;

  for (
    let start = 0;
    start < scan.files.length;
    start += concurrency
  ) {
    const batch = scan.files.slice(
      start,
      start + concurrency
    );

    const results = await Promise.all(
      batch.map(async (file) => {
        try {
          const analysis = analyzeCodeIntelligence(
            file.sourceCode,
            file.path
          );

          return {
            path: file.path,
            success: true as const,
            analysis,
          };
        } catch (error) {
          return {
            path: file.path,
            success: false as const,
            error:
              error instanceof Error
                ? error.message
                : "Unknown parsing error",
          };
        }
      })
    );

    for (const result of results) {
      if (result.success) {
        statistics.analyzedFiles++;

        statistics.totalSymbols +=
          result.analysis.totalSymbols;
        statistics.totalFunctions +=
          result.analysis.totalFunctions;
        statistics.totalClasses +=
          result.analysis.totalClasses;
        statistics.totalMethods +=
          result.analysis.totalMethods;
        statistics.totalComponents +=
          result.analysis.totalComponents;
        statistics.totalHooks +=
          result.analysis.totalHooks;
        statistics.totalImports +=
          result.analysis.totalImports;
        statistics.totalExports +=
          result.analysis.totalExports;
      } else {
        statistics.failedFiles++;
      }

      if (files.length < DETAIL_LIMIT) {
        files.push(result);
      } else {
        statistics.detailsTruncated = true;
      }
    }
  }

  return {
    statistics,
    files,
  };
}