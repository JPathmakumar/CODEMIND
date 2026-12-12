export type ExplorerEntry = {
  path: string;
  name: string;
  type: "directory" | "file" | "unsupported";
  size: number | null;
  reason?: string;
  source: "repository" | "workspace" | "both";
};

export type ExplorerRow = ExplorerEntry & { depth: number };

export function normalizeWorkspacePath(value: string) {
  const normalized = value.trim().replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized) ||
      segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Use a relative file path without empty, '.' or '..' segments.");
  }
  return normalized;
}

export function directoryAncestors(filePath: string) {
  const segments = filePath.split("/");
  segments.pop();
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

function mergeEntry(existing: ExplorerEntry | undefined, incoming: ExplorerEntry) {
  if (!existing) return incoming;
  if (existing.type === "directory" && incoming.type === "directory") {
    return { ...existing, source: existing.source === incoming.source ? existing.source : "both" as const };
  }
  if (incoming.source === "workspace") return incoming;
  return existing;
}

export function mergeExplorerEntries(existing: ExplorerEntry[], incoming: ExplorerEntry[]) {
  const entries = new Map(existing.map((entry) => [entry.path, entry]));
  for (const entry of incoming) entries.set(entry.path, mergeEntry(entries.get(entry.path), entry));
  return [...entries.values()];
}

export function buildExplorerRows(
  entries: ExplorerEntry[],
  expandedFolders: string[],
  deletedFiles: string[],
  workspaceFiles: Record<string, string>,
): ExplorerRow[] {
  const nodes = new Map(entries.map((entry) => [entry.path, entry]));
  const deleted = new Set(deletedFiles);
  const isDeleted = (path: string) => {
    let candidate = path;
    while (candidate) {
      if (deleted.has(candidate)) return true;
      const separator = candidate.lastIndexOf("/");
      if (separator < 0) break;
      candidate = candidate.slice(0, separator);
    }
    return false;
  };
  for (const path of Object.keys(workspaceFiles)) {
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const directoryPath = parts.slice(0, index).join("/");
      nodes.set(directoryPath, mergeEntry(nodes.get(directoryPath), {
        path: directoryPath,
        name: parts[index - 1],
        type: "directory",
        size: null,
        source: "workspace",
      }));
    }
    if (!deleted.has(path)) {
      nodes.set(path, {
        path,
        name: parts[parts.length - 1],
        type: "file",
        size: new TextEncoder().encode(workspaceFiles[path]).byteLength,
        source: "workspace",
      });
    }
  }

  const childrenByParent = new Map<string, ExplorerEntry[]>();
  for (const entry of nodes.values()) {
    if (isDeleted(entry.path)) continue;
    const parent = entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "";
    const children = childrenByParent.get(parent) ?? [];
    children.push(entry);
    childrenByParent.set(parent, children);
  }
  for (const children of childrenByParent.values()) {
    children.sort((left, right) => left.type === right.type
      ? left.name.localeCompare(right.name)
      : left.type === "directory" ? -1 : 1);
  }

  const rows: ExplorerRow[] = [];
  const appendChildren = (parent: string, depth: number) => {
    for (const entry of childrenByParent.get(parent) ?? []) {
      rows.push({ ...entry, depth });
      if (entry.type === "directory" && expandedFolders.includes(entry.path)) appendChildren(entry.path, depth + 1);
    }
  };
  appendChildren("", 0);
  return rows;
}
