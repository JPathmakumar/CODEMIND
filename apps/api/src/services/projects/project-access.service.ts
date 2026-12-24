import { prisma } from "../../lib/prisma.js";

export async function userOwnsRepository(repositoryId: string | null | undefined, userId: string) {
  if (repositoryId === undefined || repositoryId === null) return true;
  const repository = await prisma.repository.findFirst({
    where: { id: repositoryId, ownerId: userId },
    select: { id: true },
  });
  return Boolean(repository);
}
