
import { parse } from "@babel/parser";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const traverse = require("@babel/traverse").default as
  typeof import("@babel/traverse").default;

export type SymbolKind =
  | "function"
  | "class"
  | "method"
  | "component"
  | "hook";

export interface IntelligenceSymbol {
  name: string;
  kind: SymbolKind;
  line: number;
  endLine: number;
  exported: boolean;
  async: boolean;
  generator: boolean;
}

export interface IntelligenceImport {
  source: string;
  type: "default" | "named" | "namespace" | "side-effect";
  symbols: Array<{
    imported: string;
    local: string;
  }>;
  line: number;
}

export interface IntelligenceExport {
  name: string;
  type: "named" | "default" | "re-export" | "export-all";
  source: string | null;
  line: number;
}

export interface CodeIntelligenceResult {
  fileName: string;
  language: string;
  totalSymbols: number;
  totalFunctions: number;
  totalClasses: number;
  totalMethods: number;
  totalComponents: number;
  totalHooks: number;
  totalImports: number;
  totalExports: number;
  symbols: IntelligenceSymbol[];
  imports: IntelligenceImport[];
  exports: IntelligenceExport[];
}

function isTypeScriptFile(extension: string): boolean {
  return extension === "ts" || extension === "tsx";
}

function prepareFlowSource(sourceCode: string): string {
  return sourceCode.replace(
    /\s+as\s+(?:any|unknown|[A-Za-z_$][\w$]*(?:<[^>\n;]+>)?)(?:\s+as\s+(?:any|unknown|[A-Za-z_$][\w$]*(?:<[^>\n;]+>)?))*/g,
    (match) => " ".repeat(match.length)
  );
}

function parseSourceCode(
  sourceCode: string,
  isTypeScript: boolean
) {
  const parserOptions = {
    sourceType: "unambiguous" as const,
    errorRecovery: false,
  };

  if (isTypeScript) {
    return parse(sourceCode, {
      ...parserOptions,
      plugins: [
        "typescript",
        "jsx",
        "decorators-legacy",
        "classProperties",
      ],
    });
  }

  try {
    return parse(sourceCode, {
      ...parserOptions,
      plugins: [
        "typescript",
        "jsx",
        "decorators-legacy",
        "classProperties",
      ],
    });
  } catch {
    return parse(prepareFlowSource(sourceCode), {
      ...parserOptions,
      plugins: [
        ["flow", { all: true }],
        "jsx",
        "decorators-legacy",
        "classProperties",
      ],
    });
  }
}

function getFunctionName(node: any, parent: any): string {
  if (node.id?.name) {
    return node.id.name;
  }

  if (
    parent?.type === "VariableDeclarator" &&
    parent.id?.type === "Identifier"
  ) {
    return parent.id.name;
  }

  if (
    parent?.type === "AssignmentExpression" &&
    parent.left?.type === "Identifier"
  ) {
    return parent.left.name;
  }

  if (
    parent?.type === "ObjectProperty" &&
    parent.key?.type === "Identifier"
  ) {
    return parent.key.name;
  }

  return "anonymous";
}

function isPascalCase(name: string): boolean {
  return /^[A-Z]/.test(name);
}

function containsJSX(functionPath: any): boolean {
  let found = false;

  functionPath.traverse({
    JSXElement() {
      found = true;
    },
    JSXFragment() {
      found = true;
    },
  });

  return found;
}

function getExportedNames(ast: any): Set<string> {
  const names = new Set<string>();

  for (const node of ast.program.body) {
    if (
      node.type === "ExportNamedDeclaration" &&
      node.declaration
    ) {
      const declaration = node.declaration;

      if (declaration.id?.name) {
        names.add(declaration.id.name);
      }

      if (declaration.declarations) {
        for (const item of declaration.declarations) {
          if (item.id?.type === "Identifier") {
            names.add(item.id.name);
          }
        }
      }
    }

    if (node.type === "ExportDefaultDeclaration") {
      const declaration = node.declaration;

      if (declaration.id?.name) {
        names.add(declaration.id.name);
      }
    }
  }

  return names;
}

export function analyzeCodeIntelligence(
  sourceCode: string,
  fileName: string
): CodeIntelligenceResult {
  const extension =
    fileName.split(".").pop()?.toLowerCase() ?? "";

  const isTypeScript = isTypeScriptFile(extension);

  const language = isTypeScript
    ? extension === "tsx"
      ? "tsx"
      : "typescript"
    : extension === "jsx"
      ? "jsx"
      : "javascript";

  const ast = parseSourceCode(sourceCode, isTypeScript);

  const exportedNames = getExportedNames(ast);

  const symbols: IntelligenceSymbol[] = [];
  const imports: IntelligenceImport[] = [];
  const exports: IntelligenceExport[] = [];

  const addSymbol = (
    name: string,
    kind: SymbolKind,
    node: any,
    async = false,
    generator = false
  ) => {
    symbols.push({
      name,
      kind,
      line: node.loc?.start.line ?? 0,
      endLine: node.loc?.end.line ?? 0,
      exported:
        exportedNames.has(name) ||
        (kind === "function" && name === "default"),
      async,
      generator,
    });
  };

  traverse(ast, {
    FunctionDeclaration(path: any) {
      const node = path.node;
      const name = node.id?.name ?? "anonymous";

      const hasJSX = containsJSX(path);

      const kind: SymbolKind =
        hasJSX && isPascalCase(name)
          ? "component"
          : /^use[A-Z0-9]/.test(name)
            ? "hook"
            : "function";

      addSymbol(
        name,
        kind,
        node,
        node.async,
        node.generator
      );
    },

    VariableDeclarator(path: any) {
      const node = path.node;
      const initializer = node.init;

      if (
        initializer?.type !== "ArrowFunctionExpression" &&
        initializer?.type !== "FunctionExpression"
      ) {
        return;
      }

      const name = getFunctionName(initializer, node);
      const hasJSX = containsJSX(path.get("init"));

      const kind: SymbolKind =
        hasJSX && isPascalCase(name)
          ? "component"
          : /^use[A-Z0-9]/.test(name)
            ? "hook"
            : "function";

      addSymbol(
        name,
        kind,
        initializer,
        initializer.async,
        initializer.generator
      );
    },

    ClassDeclaration(path: any) {
      const node = path.node;

      addSymbol(
        node.id?.name ?? "anonymous",
        "class",
        node
      );
    },

    ClassExpression(path: any) {
      const node = path.node;

      const name =
        node.id?.name ??
        getFunctionName(node, path.parent);

      addSymbol(name, "class", node);
    },

    ClassMethod(path: any) {
      const node = path.node;

      const name =
        node.key.type === "Identifier"
          ? node.key.name
          : node.key.type === "StringLiteral"
            ? node.key.value
            : "computed";

      addSymbol(
        name,
        "method",
        node,
        node.async,
        node.generator
      );
    },

    ClassPrivateMethod(path: any) {
      const node = path.node;

      const name =
        node.key.type === "PrivateName"
          ? `#${node.key.id.name}`
          : "private method";

      addSymbol(
        name,
        "method",
        node,
        node.async,
        node.generator
      );
    },

    ObjectMethod(path: any) {
      const node = path.node;

      const name =
        node.key.type === "Identifier"
          ? node.key.name
          : node.key.type === "StringLiteral"
            ? node.key.value
            : "computed";

      addSymbol(
        name,
        "method",
        node,
        node.async,
        node.generator
      );
    },

    ImportDeclaration(path: any) {
      const node = path.node;

      const importedSymbols: IntelligenceImport["symbols"] = [];

      let type: IntelligenceImport["type"] = "side-effect";

      for (const specifier of node.specifiers) {
        if (specifier.type === "ImportDefaultSpecifier") {
          type = "default";

          importedSymbols.push({
            imported: "default",
            local: specifier.local.name,
          });
        } else if (
          specifier.type === "ImportSpecifier"
        ) {
          type = "named";

          importedSymbols.push({
            imported:
              specifier.imported.name ??
              specifier.imported.value,
            local: specifier.local.name,
          });
        } else if (
          specifier.type === "ImportNamespaceSpecifier"
        ) {
          type = "namespace";

          importedSymbols.push({
            imported: "*",
            local: specifier.local.name,
          });
        }
      }

      imports.push({
        source: node.source.value,
        type,
        symbols: importedSymbols,
        line: node.loc?.start.line ?? 0,
      });
    },

    ExportNamedDeclaration(path: any) {
      const node = path.node;

      if (node.source) {
        for (const specifier of node.specifiers) {
          exports.push({
            name:
              specifier.exported.name ??
              specifier.exported.value,
            type: "re-export",
            source: node.source.value,
            line: node.loc?.start.line ?? 0,
          });
        }

        return;
      }

      for (const specifier of node.specifiers) {
        exports.push({
          name:
            specifier.exported.name ??
            specifier.exported.value,
          type: "named",
          source: null,
          line: node.loc?.start.line ?? 0,
        });
      }

      if (node.declaration) {
        const declaration = node.declaration;

        if (declaration.id?.name) {
          exports.push({
            name: declaration.id.name,
            type: "named",
            source: null,
            line: node.loc?.start.line ?? 0,
          });
        }

        if (declaration.declarations) {
          for (const item of declaration.declarations) {
            if (item.id?.type === "Identifier") {
              exports.push({
                name: item.id.name,
                type: "named",
                source: null,
                line: node.loc?.start.line ?? 0,
              });
            }
          }
        }
      }
    },

    ExportDefaultDeclaration(path: any) {
      const node = path.node;

      exports.push({
        name: node.declaration.id?.name ?? "default",
        type: "default",
        source: null,
        line: node.loc?.start.line ?? 0,
      });
    },

    ExportAllDeclaration(path: any) {
      const node = path.node;

      exports.push({
        name: "*",
        type: "export-all",
        source: node.source.value,
        line: node.loc?.start.line ?? 0,
      });
    },
  });

  const totalFunctions = symbols.filter(
    (symbol) => symbol.kind === "function"
  ).length;

  const totalClasses = symbols.filter(
    (symbol) => symbol.kind === "class"
  ).length;

  const totalMethods = symbols.filter(
    (symbol) => symbol.kind === "method"
  ).length;

  const totalComponents = symbols.filter(
    (symbol) => symbol.kind === "component"
  ).length;

  const totalHooks = symbols.filter(
    (symbol) => symbol.kind === "hook"
  ).length;

  return {
    fileName,
    language,
    totalSymbols: symbols.length,
    totalFunctions,
    totalClasses,
    totalMethods,
    totalComponents,
    totalHooks,
    totalImports: imports.length,
    totalExports: exports.length,
    symbols,
    imports,
    exports,
  };
}
