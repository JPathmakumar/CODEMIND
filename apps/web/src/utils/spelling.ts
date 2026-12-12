export type SpellToken = { offset: number; type: string };
export type SpellSegment = { text: string; offset: number };
export type SpellingIssue = { word: string; offset: number; length: number; suggestions: string[] };

export function spellingSegments(text: string, tokenLines: SpellToken[][], language: string): SpellSegment[] {
  const lines = text.split(/\r\n|\r|\n/);
  const segments: SpellSegment[] = [];
  const markdown = language === "markdown";
  const supportsMarkup = ["html", "css", "scss", "javascript", "typescript", "javascriptreact", "typescriptreact", "xml"].includes(language);
  let lineOffset = 0;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const tokens = tokenLines[lineIndex] ?? [];
    for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
      const token = tokens[tokenIndex];
      const start = Math.max(0, Math.min(token.offset, line.length));
      const end = Math.max(start, Math.min(tokens[tokenIndex + 1]?.offset ?? line.length, line.length));
      const kind = token.type.toLowerCase();
      const markdownProse = markdown && !/(?:code|raw|fence|link\.url)/.test(kind);
      const proseOrComment = /comment|string/.test(kind) ||
        (supportsMarkup && /(?:markup\.text|text\.html|text\.css|jsx.*text|text.*jsx)/.test(kind));
      if ((markdown && markdownProse) || (!markdown && proseOrComment)) {
        segments.push({ text: line.slice(start, end), offset: lineOffset + start });
      }
    }
    if (lineIndex < lines.length - 1) {
      const lineEnd = lineOffset + line.length;
      const lineBreak = text.slice(lineEnd).match(/^(?:\r\n|\r|\n)/)?.[0].length ?? 0;
      lineOffset = lineEnd + lineBreak;
    }
  }
  return segments;
}

export function findSpellingIssues(
  segments: SpellSegment[],
  correct: (word: string) => boolean,
  suggest: (word: string) => string[],
): SpellingIssue[] {
  const issues: SpellingIssue[] = [];
  for (const segment of segments) {
    const words = /\b[A-Za-z]{3,}\b/g;
    for (const match of segment.text.matchAll(words)) {
      const word = match[0];
      if (/[a-z][A-Z]/.test(word) || word === word.toUpperCase() || correct(word)) continue;
      const suggestions = suggest(word).slice(0, 3);
      if (suggestions.length) issues.push({ word, offset: segment.offset + (match.index ?? 0), length: word.length, suggestions });
    }
  }
  return issues;
}
