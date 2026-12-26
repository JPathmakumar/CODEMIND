import { prisma } from "../../lib/prisma.js";

export async function followDeveloper(followerId: string, followingId: string) {
  if (followerId === followingId) throw new Error("CannotFollowSelf");
  const target = await prisma.user.findUnique({ where: { id: followingId }, select: { id: true } });
  if (!target) return null;
  await prisma.developerFollow.createMany({ data: { followerId, followingId }, skipDuplicates: true });
  await prisma.communityNotification.create({
    data: { recipientId: followingId, actorId: followerId, notificationType: "FOLLOW", entityType: "developer", entityId: followerId },
  }).catch(() => undefined);
  return true;
}

export async function unfollowDeveloper(followerId: string, followingId: string) {
  await prisma.developerFollow.deleteMany({ where: { followerId, followingId } });
  return true;
}

export async function listDeveloperConnections(userId: string, kind: "followers" | "following", limit: number, offset: number) {
  const where = kind === "followers" ? { followingId: userId } : { followerId: userId };
  const [rows, total] = await Promise.all([
    prisma.developerFollow.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { follower: { select: { id: true, displayName: true, username: true, developerProfile: true } }, following: { select: { id: true, displayName: true, username: true, developerProfile: true } } },
    }),
    prisma.developerFollow.count({ where }),
  ]);
  return { users: rows.map((row) => kind === "followers" ? row.follower : row.following), total };
}

export async function blockDeveloper(blockerId: string, blockedId: string) {
  if (blockerId === blockedId) throw new Error("CannotBlockSelf");
  await prisma.$transaction([
    prisma.userBlock.createMany({ data: { blockerId, blockedId }, skipDuplicates: true }),
    prisma.developerFollow.deleteMany({ where: { OR: [{ followerId: blockerId, followingId: blockedId }, { followerId: blockedId, followingId: blockerId }] } }),
  ]);
  return true;
}

export async function unblockDeveloper(blockerId: string, blockedId: string) {
  await prisma.userBlock.deleteMany({ where: { blockerId, blockedId } });
  return true;
}
