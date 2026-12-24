import { prisma } from "../../lib/prisma.js";

export async function listUserWorkspaces(userId: string, includeArchived = false) {
  return prisma.iDEWorkspace.findMany({
    where: { ownerId: userId, ...(includeArchived ? {} : { archivedAt: null }) },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    include: { repository: { select: { id: true, fullName: true } } },
  });
}
