import type { Plugin } from "prettier";

let formatterRuntime: Promise<{
  format: typeof import("prettier/standalone").format;
  plugins: Plugin[];
}> | undefined;

function loadFormatterRuntime() {
  if (!formatterRuntime) {
    formatterRuntime = Promise.all([
      import("prettier/standalone"),
      import("prettier/plugins/babel"),
      import("prettier/plugins/estree"),
      import("prettier/plugins/html"),
      import("prettier/plugins/postcss"),
      import("prettier/plugins/typescript"),
    ]).then(([prettier, babel, estree, html, postcss, typescript]) => ({
      format: prettier.format,
      plugins: [babel, estree as unknown as Plugin, typescript, html, postcss],
    })).catch((cause: unknown) => {
      formatterRuntime = undefined;
      throw cause;
    });
  }
  return formatterRuntime;
}

const parsersByExtension: Record<string, string> = {
  cjs: "babel",
  css: "css",
  htm: "html",
  html: "html",
  js: "babel",
  json: "json",
  jsx: "babel",
  mjs: "babel",
  mts: "typescript",
  cts: "typescript",
  ts: "typescript",
  tsx: "typescript",
};

export function supportsFormatting(filePath: string) {
  const extension = filePath.split(".").pop()?.toLowerCase() ?? "";
  return extension in parsersByExtension;
}

export type FormatOptions = {
  tabWidth?: number;
  rangeStart?: number;
  rangeEnd?: number;
};

export async function formatCode(source: string, filePath: string, options: FormatOptions = {}): Promise<string> {
  const extension = filePath.split(".").pop()?.toLowerCase() ?? "";
  const parser = parsersByExtension[extension];
  if (!parser) {
    throw new Error(`Unsupported formatter file extension: ${extension || "(none)"}`);
  }

  const tabWidth = options.tabWidth ?? 2;
  if (!Number.isInteger(tabWidth) || tabWidth < 1 || tabWidth > 8) {
    throw new Error("Formatter tab width must be an integer between 1 and 8.");
  }
  if ((options.rangeStart !== undefined && (!Number.isInteger(options.rangeStart) || options.rangeStart < 0 || options.rangeStart > source.length)) ||
      (options.rangeEnd !== undefined && (!Number.isInteger(options.rangeEnd) || options.rangeEnd < 0 || options.rangeEnd > source.length)) ||
      (options.rangeStart !== undefined && options.rangeEnd !== undefined && options.rangeStart > options.rangeEnd)) {
    throw new Error("Formatter selection range is invalid.");
  }
  const { format, plugins } = await loadFormatterRuntime();
  return format(source, { parser, plugins, tabWidth, ...options });
}
