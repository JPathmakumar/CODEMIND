import { prisma } from "../../lib/prisma.js";

export async function createDiscussion(authorId: string, title: string, content: string, category: string, tags: string[]) {
  return prisma.communityDiscussion.create({ data: { authorId, title, content, category, tags } });
}

export async function listDiscussions(limit: number, offset: number, category?: string, search?: string) {
  const where = {
    ...(category ? { category } : {}),
    ...(search ? { OR: [{ title: { contains: search, mode: "insensitive" as const } }, { content: { contains: search, mode: "insensitive" as const } }] } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.communityDiscussion.findMany({ where, orderBy: { updatedAt: "desc" }, take: limit, skip: offset, include: { author: { select: { id: true, displayName: true, username: true, developerProfile: true } }, _count: { select: { replies: true } } } }),
    prisma.communityDiscussion.count({ where }),
  ]);
  return { discussions: items, total };
}

export async function createDiscussionReply(discussionId: string, authorId: string, content: string, parentId?: string) {
  const discussion = await prisma.communityDiscussion.findUnique({ where: { id: discussionId }, select: { id: true, authorId: true } });
  if (!discussion) return null;
  if (parentId) {
    const parent = await prisma.communityDiscussionReply.findFirst({ where: { id: parentId, discussionId }, select: { id: true } });
    if (!parent) throw new Error("InvalidParent");
  }
  const reply = await prisma.communityDiscussionReply.create({ data: { discussionId, authorId, content, parentId: parentId ?? null } });
  await prisma.communityNotification.create({
    data: { recipientId: discussion.authorId, actorId: authorId, notificationType: "REPLY", entityType: "discussion", entityId: discussionId },
  }).catch(() => undefined);
  return reply;
}
