import { prisma } from "../../lib/prisma.js";

export interface ShowcaseInput {
  workspaceId?: string | null;
  repositoryId?: string | null;
  title: string;
  description?: string | null;
  coverImageUrl?: string | null;
  screenshots?: string[];
  technologies?: string[];
  githubUrl?: string | null;
  liveUrl?: string | null;
  status?: "PLANNING" | "IN_PROGRESS" | "BETA" | "LIVE" | "ARCHIVED";
  progress?: number;
  category?: string | null;
  tags?: string[];
  collaborationAvailable?: boolean;
  visibility?: "PUBLIC" | "FOLLOWERS" | "PRIVATE";
}

export async function createProjectShowcase(ownerId: string, input: ShowcaseInput) {
  if (input.workspaceId) {
    const workspace = await prisma.iDEWorkspace.findFirst({ where: { id: input.workspaceId, ownerId, archivedAt: null }, select: { id: true } });
    if (!workspace) throw new Error("WorkspaceNotOwned");
  }
  if (input.repositoryId) {
    const repository = await prisma.repository.findFirst({ where: { id: input.repositoryId, ownerId }, select: { id: true, isPrivate: true } });
    if (!repository) throw new Error("RepositoryNotOwned");
    if (repository.isPrivate && input.visibility === "PUBLIC") throw new Error("PrivateRepository");
  }
  return prisma.projectShowcase.create({
    data: {
      ownerId,
      workspaceId: input.workspaceId ?? null,
      repositoryId: input.repositoryId ?? null,
      title: input.title,
      description: input.description ?? null,
      coverImageUrl: input.coverImageUrl ?? null,
      screenshots: input.screenshots ?? [],
      technologies: input.technologies ?? [],
      githubUrl: input.githubUrl ?? null,
      liveUrl: input.liveUrl ?? null,
      status: input.status ?? "IN_PROGRESS",
      progress: input.progress ?? 0,
      category: input.category ?? null,
      tags: input.tags ?? [],
      collaborationAvailable: input.collaborationAvailable ?? false,
      visibility: input.visibility ?? "PUBLIC",
    },
  });
}

export async function listProjectShowcases(viewerId: string, limit: number, offset: number) {
  const hidden = await prisma.userBlock.findMany({
    where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] },
    select: { blockerId: true, blockedId: true },
  });
  const hiddenIds = new Set(hidden.map((row) => row.blockerId === viewerId ? row.blockedId : row.blockerId));
  const privateIds = [...hiddenIds];
  const [items, total] = await Promise.all([
    prisma.projectShowcase.findMany({
      where: {
        ownerId: { notIn: privateIds },
        OR: [{ visibility: "PUBLIC", repository: { isPrivate: false } }, { visibility: "PUBLIC", repositoryId: null }, { visibility: "FOLLOWERS" }, { visibility: "PRIVATE", ownerId: viewerId }],
      },
      orderBy: { updatedAt: "desc" },
      take: limit,
      skip: offset,
      include: { owner: { select: { id: true, displayName: true, username: true, developerProfile: true } }, repository: { select: { id: true, fullName: true, isPrivate: true } } },
    }),
    prisma.projectShowcase.count({ where: { ownerId: { notIn: privateIds }, OR: [{ visibility: "PUBLIC" }, { visibility: "FOLLOWERS" }, { visibility: "PRIVATE", ownerId: viewerId }] } }),
  ]);
  return { showcases: items.filter((item) => item.visibility !== "PUBLIC" || item.repositoryId === null || item.repository?.isPrivate !== true), total };
}

export async function updateProjectShowcase(showcaseId: string, ownerId: string, input: Partial<ShowcaseInput>) {
  const showcase = await prisma.projectShowcase.findUnique({ where: { id: showcaseId }, select: { ownerId: true, repositoryId: true, repository: { select: { isPrivate: true } } } });
  if (!showcase) return null;
  if (showcase.ownerId !== ownerId) throw new Error("Forbidden");
  if ((input.visibility === "PUBLIC") && (input.repositoryId ? await prisma.repository.findFirst({ where: { id: input.repositoryId, ownerId, isPrivate: true } }) : showcase.repository?.isPrivate)) {
    throw new Error("PrivateRepository");
  }
  return prisma.projectShowcase.update({ where: { id: showcaseId }, data: {
    ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
    ...(input.repositoryId !== undefined ? { repositoryId: input.repositoryId } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.coverImageUrl !== undefined ? { coverImageUrl: input.coverImageUrl } : {}),
    ...(input.screenshots ? { screenshots: input.screenshots } : {}),
    ...(input.technologies ? { technologies: input.technologies } : {}),
    ...(input.githubUrl !== undefined ? { githubUrl: input.githubUrl } : {}),
    ...(input.liveUrl !== undefined ? { liveUrl: input.liveUrl } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.progress !== undefined ? { progress: input.progress } : {}),
    ...(input.category !== undefined ? { category: input.category } : {}),
    ...(input.tags ? { tags: input.tags } : {}),
    ...(input.collaborationAvailable !== undefined ? { collaborationAvailable: input.collaborationAvailable } : {}),
    ...(input.visibility ? { visibility: input.visibility } : {}),
  } });
}

export async function deleteProjectShowcase(showcaseId: string, ownerId: string) {
  const showcase = await prisma.projectShowcase.findUnique({ where: { id: showcaseId }, select: { ownerId: true } });
  if (!showcase) return null;
  if (showcase.ownerId !== ownerId) throw new Error("Forbidden");
  await prisma.projectShowcase.delete({ where: { id: showcaseId } });
  return true;
}
