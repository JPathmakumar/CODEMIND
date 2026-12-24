
import {
  scanRepositorySourceFiles,
} from "../dependency-graph.service.js";

import {
  analyzeCodeIntelligence,
} from "../code-intelligence.service.js";

export interface RepositoryContextSnippet {
  path: string;
  startLine: number;
  endLine: number;
  score: number;
  content: string;
  symbolName?: string;
  symbolKind?: string;
  complete?: boolean;
}

export interface RepositoryContextResult {
  snippets: RepositoryContextSnippet[];
  context: string;
  statistics: {
    scannedFiles: number;
    matchedFiles: number;
    returnedSnippets: number;
    truncated: boolean;
  };
}

const MAX_QUERY_TERMS = 16;
const MAX_SNIPPETS = 8;
const MAX_SNIPPETS_PER_FILE = 2;
const MAX_TOTAL_CONTEXT_CHARS = 20_000;
const MAX_AST_SYMBOL_CHARS = 16_000;
const CONTEXT_RADIUS = 8;

const STOP_WORDS = new Set([
  "what", "which", "where", "when", "why", "who",
  "how", "does", "do", "did", "is", "are", "was",
  "were", "the", "this", "that", "these", "those",
  "and", "or", "but", "for", "from", "with", "about",
  "into", "inside", "show", "explain", "tell", "me",
  "please", "can", "could", "would", "should",
  "work", "works", "working", "code", "file", "files",
  "repository", "repo", "function", "functions",
  "class", "method", "methods", "implementation",
  "complete", "entire", "actual", "source"
]);

function normalizeWord(word: string): string {
  let normalized = word.toLowerCase();

  if (normalized.length > 5 && normalized.endsWith("ies")) {
    normalized = normalized.slice(0, -3) + "y";
  } else if (normalized.length > 4 && normalized.endsWith("ing")) {
    normalized = normalized.slice(0, -3);
  } else if (normalized.length > 4 && normalized.endsWith("ed")) {
    normalized = normalized.slice(0, -2);
  } else if (normalized.length > 3 && normalized.endsWith("s")) {
    normalized = normalized.slice(0, -1);
  }

  return normalized;
}

function splitIdentifier(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map(normalizeWord);
}

function extractQueryTerms(question: string): string[] {
  const words = splitIdentifier(question);

  const terms = words.filter(
    (word) =>
      word.length >= 2 &&
      !STOP_WORDS.has(word)
  );

  return [...new Set(terms)].slice(0, MAX_QUERY_TERMS);
}

function countMatches(
  text: string,
  terms: string[]
): number {
  let score = 0;

  for (const term of terms) {
    let position = 0;

    while (true) {
      const found = text.indexOf(term, position);

      if (found === -1) {
        break;
      }

      score++;
      position = found + term.length;

      if (score >= 50) {
        return score;
      }
    }
  }

  return score;
}

function scoreSymbol(
  name: string,
  kind: string,
  queryTerms: string[]
): number {
  const symbolTerms = new Set(splitIdentifier(name));

  if (symbolTerms.size === 0) {
    return 0;
  }

  let matchedTerms = 0;

  for (const term of queryTerms) {
    if (symbolTerms.has(term)) {
      matchedTerms++;
    }
  }

  if (matchedTerms === 0) {
    return 0;
  }

  let score = matchedTerms * 100;

  // Prefer actual implementations over incidental text matches.
  if (kind === "function") score += 30;
  if (kind === "component") score += 25;
  if (kind === "class") score += 25;
  if (kind === "method") score += 20;
  if (kind === "hook") score += 20;

  if (matchedTerms === symbolTerms.size) {
    score += 20;
  }

  return score;
}

function createAstSnippet(
  filePath: string,
  lines: string[],
  symbol: {
    name: string;
    kind: string;
    line: number;
    endLine: number;
  },
  score: number
): RepositoryContextSnippet | null {
  const start = Math.max(1, symbol.line);
  const end = Math.min(lines.length, symbol.endLine);

  if (
    start < 1 ||
    end < start ||
    end > lines.length
  ) {
    return null;
  }

  const selectedLines: string[] = [];
  let characterCount = 0;
  let actualEndLine = start - 1;
  let complete = true;

  for (let lineNumber = start; lineNumber <= end; lineNumber++) {
    const sourceLine = lines[lineNumber - 1] ?? "";
    const formattedLine = `${lineNumber}: ${sourceLine}`;
    const additionalLength = formattedLine.length + 1;

    if (
      characterCount + additionalLength >
      MAX_AST_SYMBOL_CHARS
    ) {
      complete = false;
      break;
    }

    selectedLines.push(formattedLine);
    characterCount += additionalLength;
    actualEndLine = lineNumber;
  }

  if (selectedLines.length === 0) {
    return null;
  }

  return {
    path: filePath,
    startLine: start,
    endLine: actualEndLine,
    score,
    content: selectedLines.join("\n"),
    symbolName: symbol.name,
    symbolKind: symbol.kind,
    complete: complete && actualEndLine === end,
  };
}

function createLexicalSnippet(
  filePath: string,
  lines: string[],
  matchingLine: number,
  score: number
): RepositoryContextSnippet {
  const start = Math.max(0, matchingLine - CONTEXT_RADIUS);
  const end = Math.min(
    lines.length,
    matchingLine + CONTEXT_RADIUS + 1
  );

  const content = lines
    .slice(start, end)
    .map((line, index) => {
      return `${start + index + 1}: ${line}`;
    })
    .join("\n");

  return {
    path: filePath,
    startLine: start + 1,
    endLine: end,
    score,
    content,
    complete: false,
  };
}

function buildContext(
  snippets: RepositoryContextSnippet[]
): string {
  return snippets
    .map((snippet) => {
      const header = [
        `File: ${snippet.path}`,
        `Lines: ${snippet.startLine}-${snippet.endLine}`,
        snippet.symbolName
          ? `Symbol: ${snippet.symbolName} (${snippet.symbolKind})`
          : "Retrieval: lexical source match",
        snippet.complete === false
          ? "Completeness: partial"
          : "Completeness: complete",
      ].join("\n");

      return [
        header,
        "```",
        snippet.content,
        "```",
      ].join("\n");
    })
    .join("\n\n");
}

export async function retrieveRepositoryContext(
  repositoryRoot: string,
  question: string
): Promise<RepositoryContextResult> {
  const terms = extractQueryTerms(question);

  if (terms.length === 0) {
    return {
      snippets: [],
      context: "",
      statistics: {
        scannedFiles: 0,
        matchedFiles: 0,
        returnedSnippets: 0,
        truncated: false,
      },
    };
  }

  const scan = await scanRepositorySourceFiles(
    repositoryRoot
  );

  const astCandidates: RepositoryContextSnippet[] = [];
  const lexicalCandidates: RepositoryContextSnippet[] = [];
  const matchedFiles = new Set<string>();

  for (const file of scan.files) {
    const lines = file.sourceCode.split(/\r?\n/);

    // First, search actual AST declarations.
    try {
      const intelligence = analyzeCodeIntelligence(
        file.sourceCode,
        file.path
      );

      for (const symbol of intelligence.symbols) {
        const score = scoreSymbol(
          symbol.name,
          symbol.kind,
          terms
        );

        // Require at least two matching identifier terms.
        // This prevents generic words from matching unrelated symbols.
        if (score < 200) {
          continue;
        }

        const snippet = createAstSnippet(
          file.path,
          lines,
          symbol,
          score
        );

        if (snippet) {
          astCandidates.push(snippet);
          matchedFiles.add(file.path);
        }
      }
    } catch {
      // A parser failure in one file must not stop repository retrieval.
    }

    // Keep lexical retrieval available as a fallback.
    const pathScore = countMatches(
      file.path.toLowerCase(),
      terms
    );

    const matchingLines: Array<{
      line: number;
      score: number;
    }> = [];

    for (let index = 0; index < lines.length; index++) {
      const lineScore = countMatches(
        lines[index].toLowerCase(),
        terms
      );

      if (lineScore > 0) {
        matchingLines.push({
          line: index,
          score: lineScore,
        });
      }
    }

    if (
      matchingLines.length === 0 &&
      pathScore === 0
    ) {
      continue;
    }

    if (matchingLines.length > 0 || pathScore > 0) {
      matchedFiles.add(file.path);
    }

    matchingLines.sort(
      (a, b) => b.score - a.score
    );

    const selectedLines = matchingLines.slice(0, 2);

    if (selectedLines.length === 0 && pathScore > 0) {
      selectedLines.push({
        line: 0,
        score: pathScore,
      });
    }

    for (const match of selectedLines) {
      lexicalCandidates.push(
        createLexicalSnippet(
          file.path,
          lines,
          match.line,
          match.score + pathScore * 3
        )
      );
    }
  }

  // Actual AST declarations always rank above lexical matches.
  astCandidates.sort(
    (a, b) => b.score - a.score
  );

  lexicalCandidates.sort(
    (a, b) => b.score - a.score
  );

  // Use AST results when a matching symbol is found.
  // Otherwise, fall back to the existing lexical strategy.
  const candidates =
    astCandidates.length > 0
      ? astCandidates
      : lexicalCandidates;

  const snippets: RepositoryContextSnippet[] = [];
  const snippetsPerFile = new Map<string, number>();

  let totalCharacters = 0;

  for (const candidate of candidates) {
    if (snippets.length >= MAX_SNIPPETS) {
      break;
    }

    const currentCount =
      snippetsPerFile.get(candidate.path) ?? 0;

    if (currentCount >= MAX_SNIPPETS_PER_FILE) {
      continue;
    }

    const formattedLength =
      candidate.path.length +
      candidate.content.length +
      200;

    if (
      totalCharacters + formattedLength >
      MAX_TOTAL_CONTEXT_CHARS
    ) {
      continue;
    }

    snippets.push(candidate);

    snippetsPerFile.set(
      candidate.path,
      currentCount + 1
    );

    totalCharacters += formattedLength;
  }

  return {
    snippets,
    context: buildContext(snippets),
    statistics: {
      scannedFiles: scan.files.length,
      matchedFiles: matchedFiles.size,
      returnedSnippets: snippets.length,
      truncated: scan.truncated,
    },
  };
}
