import type { editor } from "monaco-editor";

export type EditorPreferences = {
  fontSize: number;
  tabSize: number;
  wordWrap: "off" | "on";
  minimap: boolean;
  formatOnSave: boolean;
  spellCheck: boolean;
  autocomplete: boolean;
};

export const defaultEditorPreferences: EditorPreferences = {
  fontSize: 13,
  tabSize: 2,
  wordWrap: "off",
  minimap: true,
  formatOnSave: false,
  spellCheck: true,
  autocomplete: true,
};

export function normalizeEditorPreferences(value: unknown): EditorPreferences {
  const saved = value && typeof value === "object" ? value as Partial<EditorPreferences> : {};
  const finiteNumber = (candidate: unknown, fallback: number, min: number, max: number) =>
    typeof candidate === "number" && Number.isFinite(candidate) ? Math.min(max, Math.max(min, candidate)) : fallback;
  return {
    fontSize: finiteNumber(saved.fontSize, defaultEditorPreferences.fontSize, 10, 32),
    tabSize: finiteNumber(saved.tabSize, defaultEditorPreferences.tabSize, 1, 8),
    wordWrap: saved.wordWrap === "on" ? "on" : "off",
    minimap: typeof saved.minimap === "boolean" ? saved.minimap : defaultEditorPreferences.minimap,
    formatOnSave: typeof saved.formatOnSave === "boolean" ? saved.formatOnSave : defaultEditorPreferences.formatOnSave,
    spellCheck: typeof saved.spellCheck === "boolean" ? saved.spellCheck : defaultEditorPreferences.spellCheck,
    autocomplete: typeof saved.autocomplete === "boolean" ? saved.autocomplete : defaultEditorPreferences.autocomplete,
  };
}

export function editorOptions(preferences: EditorPreferences): editor.IStandaloneEditorConstructionOptions {
  return {
    automaticLayout: true,
    minimap: { enabled: preferences.minimap },
    lineNumbers: "on",
    folding: true,
    scrollBeyondLastLine: false,
    tabSize: preferences.tabSize,
    insertSpaces: true,
    autoIndent: "full",
    autoClosingBrackets: "always",
    autoClosingQuotes: "always",
    autoClosingDelete: "always",
    autoClosingOvertype: "always",
    wordWrap: preferences.wordWrap,
    suggestOnTriggerCharacters: preferences.autocomplete,
    quickSuggestions: preferences.autocomplete ? "on" : "off",
    formatOnPaste: true,
    formatOnType: true,
    renderWhitespace: "selection",
    bracketPairColorization: { enabled: true },
    fontFamily: "Cascadia Code, Consolas, monospace",
    fontSize: preferences.fontSize,
    padding: { top: 10 },
    hover: { enabled: "on" },
  };
}

export function createCompilerOptions(constants: { esNextTarget: number; esNextModule: number; bundlerResolution: number; reactJsx: number }) {
  return {
    target: constants.esNextTarget,
    module: constants.esNextModule,
    moduleResolution: constants.bundlerResolution,
    jsx: constants.reactJsx,
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: true,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    esModuleInterop: true,
  };
}

export const monacoDiagnosticsOptions = { noSyntaxValidation: false, noSemanticValidation: false };

export function configureMonacoLanguageServices(monaco: typeof import("monaco-editor")) {
  const typescript = monaco.typescript;
  const compilerOptions = createCompilerOptions({
    esNextTarget: typescript.ScriptTarget.ESNext,
    esNextModule: typescript.ModuleKind.ESNext,
    bundlerResolution: typescript.ModuleResolutionKind.NodeJs,
    reactJsx: typescript.JsxEmit.ReactJSX,
  });
  typescript.typescriptDefaults.setCompilerOptions(compilerOptions);
  typescript.typescriptDefaults.setDiagnosticsOptions(monacoDiagnosticsOptions);
  typescript.typescriptDefaults.setEagerModelSync(true);
  typescript.javascriptDefaults.setCompilerOptions({
    ...compilerOptions,
    strict: false,
    noImplicitAny: false,
  });
  typescript.javascriptDefaults.setDiagnosticsOptions(monacoDiagnosticsOptions);
  typescript.javascriptDefaults.setEagerModelSync(true);
}

