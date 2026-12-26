import { prisma } from "../../lib/prisma.js";

export async function listCommunityNotifications(userId: string, limit: number, offset: number) {
  const [items, total, unread] = await Promise.all([
    prisma.communityNotification.findMany({
      where: { recipientId: userId },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: { actor: { select: { id: true, displayName: true, username: true, developerProfile: true } } },
    }),
    prisma.communityNotification.count({ where: { recipientId: userId } }),
    prisma.communityNotification.count({ where: { recipientId: userId, readAt: null } }),
  ]);
  return { notifications: items, total, unread };
}

export async function markCommunityNotificationsRead(userId: string, notificationId?: string) {
  if (notificationId) {
    await prisma.communityNotification.updateMany({ where: { id: notificationId, recipientId: userId }, data: { readAt: new Date() } });
  } else {
    await prisma.communityNotification.updateMany({ where: { recipientId: userId, readAt: null }, data: { readAt: new Date() } });
  }
  return true;
}
