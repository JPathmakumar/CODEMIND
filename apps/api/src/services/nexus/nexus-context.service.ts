import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../../lib/prisma.js";
import { retrieveRepositoryContext } from "./repository-context.service.js";

const storageDirectory = fileURLToPath(new URL("../../../storage/repositories/", import.meta.url));

export async function loadNexusRepositoryContext(repositoryId: string | null, message: string, userId: string) {
  if (!repositoryId) return { repository: null, retrieved: null };
  const repository = await prisma.repository.findFirst({ where: { id: repositoryId, ownerId: userId } });
  if (!repository) return { repository: false as const, retrieved: null };
  const repositoryRoot = path.resolve(storageDirectory, repository.id);
  let stats;
  try {
    stats = await fs.stat(repositoryRoot);
  } catch {
    stats = null;
  }
  if (!stats?.isDirectory()) return { repository, retrieved: false as const };
  const retrieved = await retrieveRepositoryContext(repositoryRoot, message);
  return { repository, retrieved };
}
