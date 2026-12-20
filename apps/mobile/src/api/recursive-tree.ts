export interface RecursiveTreeEntry {
  path: string;
  type: "directory" | "file" | "unsupported";
}

export interface RecursiveTreePage<T extends RecursiveTreeEntry = RecursiveTreeEntry> {
  entries: T[];
  cursor: number | null;
  hasMore: boolean;
}

export async function collectRecursiveEntries<T extends RecursiveTreeEntry>(
  loadPage: (directory: string, cursor: number) => Promise<RecursiveTreePage<T>>,
  onPage?: (page: RecursiveTreePage<T>) => void,
) {
  const pendingDirectories = [""];
  const visitedDirectories = new Set<string>();
  const entries: T[] = [];

  while (pendingDirectories.length > 0) {
    const directory = pendingDirectories.shift()!;
    if (visitedDirectories.has(directory)) throw new Error("The project tree contains a repeated directory.");
    visitedDirectories.add(directory);

    let cursor = 0;
    do {
      const page = await loadPage(directory, cursor);
      onPage?.(page);
      for (const entry of page.entries) {
        entries.push(entry);
        if (entry.type === "directory") pendingDirectories.push(entry.path);
      }
      if (!page.hasMore) break;
      if (page.cursor === null || !Number.isInteger(page.cursor) || page.cursor <= cursor) {
        throw new Error("The project listing returned an invalid pagination cursor.");
      }
      cursor = page.cursor;
    } while (true);
  }

  return entries.sort((left, right) => left.path.localeCompare(right.path));
}
