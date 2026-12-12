import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import nspell from "nspell";
import { test } from "node:test";
import { buildExplorerRows, directoryAncestors, mergeExplorerEntries, normalizeWorkspacePath, type ExplorerEntry } from "../apps/web/src/pages/explorer-model.ts";
import {
  createCompilerOptions,
  defaultEditorPreferences,
  editorOptions,
  monacoDiagnosticsOptions,
  normalizeEditorPreferences,
} from "../apps/web/src/pages/editor-preferences.ts";
import { findSpellingIssues, spellingSegments } from "../apps/web/src/utils/spelling.ts";

test("Explorer merges repository and workspace pages, expands nested hidden folders, and honors deletions", () => {
  const repositoryEntries: ExplorerEntry[] = [
    { path: ".github", name: ".github", type: "directory", size: null, source: "repository" },
    { path: ".github/workflows", name: "workflows", type: "directory", size: null, source: "repository" },
    { path: ".github/workflows/build.yml", name: "build.yml", type: "file", size: 12, source: "repository" },
    { path: "src", name: "src", type: "directory", size: null, source: "repository" },
    { path: "src/original.ts", name: "original.ts", type: "file", size: 20, source: "repository" },
    { path: "src/deleted.ts", name: "deleted.ts", type: "file", size: 10, source: "repository" },
  ];
  const workspaceEntries: ExplorerEntry[] = [
    { path: "src", name: "src", type: "directory", size: null, source: "workspace" },
    { path: "src/original.ts", name: "original.ts", type: "file", size: 25, source: "workspace" },
  ];
  const merged = mergeExplorerEntries(repositoryEntries, workspaceEntries);
  const rows = buildExplorerRows(
    merged,
    [".github", ".github/workflows", "src"],
    ["src/deleted.ts"],
    { "src/new file.ts": "export {};" },
  );

  assert.equal(merged.find(({ path }) => path === "src/original.ts")?.source, "workspace");
  assert.equal(merged.find(({ path }) => path === "src")?.source, "both");
  assert.deepEqual(rows.map(({ path }) => path), [
    ".github",
    ".github/workflows",
    ".github/workflows/build.yml",
    "src",
    "src/deleted.ts",
    "src/new file.ts",
    "src/original.ts",
  ].filter((path) => path !== "src/deleted.ts"));
  assert.equal(rows.find(({ path }) => path === "src/new file.ts")?.source, "workspace");
  assert.equal(rows.find(({ path }) => path === ".github/workflows/build.yml")?.depth, 2);
});

test("Explorer normalizes Windows separators and expands every nested parent", () => {
  assert.equal(normalizeWorkspacePath("  src\\features\\new file.ts "), "src/features/new file.ts");
  assert.deepEqual(directoryAncestors("src/features/deep/new file.ts"), ["src", "src/features", "src/features/deep"]);
  assert.throws(() => normalizeWorkspacePath("../outside.ts"), /relative file path/);
  assert.throws(() => normalizeWorkspacePath("src//empty-segment.ts"), /relative file path/);
});

test("Monaco preferences configure suggestions, formatting, indentation, and diagnostics", () => {
  const options = editorOptions(defaultEditorPreferences);
  assert.equal(options.quickSuggestions, "on");
  assert.equal(options.suggestOnTriggerCharacters, true);
  assert.equal(options.autoClosingBrackets, "always");
  assert.equal(options.autoIndent, "full");
  assert.equal(options.formatOnType, true);

  const preferences = normalizeEditorPreferences({ fontSize: 99, tabSize: 0, wordWrap: "invalid", minimap: false });
  assert.deepEqual(preferences, {
    ...defaultEditorPreferences,
    fontSize: 32,
    tabSize: 1,
    minimap: false,
  });
  assert.deepEqual(monacoDiagnosticsOptions, { noSyntaxValidation: false, noSemanticValidation: false });
  assert.deepEqual(createCompilerOptions({ esNextTarget: 99, esNextModule: 99, bundlerResolution: 2, reactJsx: 4 }), {
    target: 99,
    module: 99,
    moduleResolution: 2,
    jsx: 4,
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: true,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    esModuleInterop: true,
  });

});

test("spell assistance checks prose/comments but skips identifiers and Markdown code", async () => {
  const source = 'const mesage = "helo"; // commment\r\n';
  const stringOffset = source.indexOf('"');
  const commentOffset = source.indexOf("//");
  const tokenLines = [[
    { offset: 0, type: "keyword.ts" },
    { offset: 6, type: "identifier.ts" },
    { offset: stringOffset, type: "string.ts" },
    { offset: commentOffset, type: "comment.ts" },
  ]];
  const segments = spellingSegments(source, tokenLines, "typescript");
  const issues = findSpellingIssues(
    segments,
    (word) => word === "hello" || word === "comment",
    (word) => ({ helo: ["hello"], commment: ["comment"] })[word] ?? [],
  );
  assert.deepEqual(issues.map(({ word }) => word), ["helo", "commment"]);
  assert.equal(source.slice(issues[0].offset, issues[0].offset + issues[0].length), "helo");

  const markdown = "# A misspeled heading `misspeled`\n";
  const markdownTokens = [[
    { offset: 0, type: "markup.heading.markdown" },
    { offset: markdown.indexOf("`"), type: "markup.inline.raw.markdown" },
  ]];
  const markdownSegments = spellingSegments(markdown, markdownTokens, "markdown");
  assert.deepEqual(markdownSegments.map(({ text }) => text), ["# A misspeled heading "]);

  const [aff, dic] = await Promise.all([
    readFile(new URL("../node_modules/dictionary-en/index.aff", import.meta.url)),
    readFile(new URL("../node_modules/dictionary-en/index.dic", import.meta.url)),
  ]);
  const checker = nspell({ aff, dic });
  assert.equal(checker.correct("workspace"), true);
  assert.ok(checker.suggest("helllo").includes("hello"));
});

test("spell assistance includes HTML and CSS comments, strings, and visible text", () => {
  const html = '<!-- commment --> <p>misspeled</p> <div title="helo"></div>';
  const htmlTokens = [[
    { offset: 0, type: "comment.html" },
    { offset: html.indexOf("<p>"), type: "tag.html" },
    { offset: html.indexOf("misspeled"), type: "text.html" },
    { offset: html.indexOf("</p>"), type: "tag.html" },
    { offset: html.indexOf("<div"), type: "tag.html" },
    { offset: html.indexOf('"helo"'), type: "string.html" },
    { offset: html.indexOf("</div>"), type: "tag.html" },
  ]];
  assert.deepEqual(
    spellingSegments(html, htmlTokens, "html").map(({ text }) => text),
    ["<!-- commment --> ", "misspeled", '"helo">'],
  );
  const css = "/* commment */ .button { content: 'helo'; }";
  const cssTokens = [[
    { offset: 0, type: "comment.css" },
    { offset: css.indexOf(".button"), type: "entity.name.class.css" },
    { offset: css.indexOf("content"), type: "support.type.property-name.css" },
    { offset: css.indexOf("'helo'"), type: "string.css" },
    { offset: css.indexOf("}"), type: "meta.brace.curly.css" },
  ]];
  assert.deepEqual(spellingSegments(css, cssTokens, "css").map(({ text }) => text), ["/* commment */ ", "'helo'; "]);
});
