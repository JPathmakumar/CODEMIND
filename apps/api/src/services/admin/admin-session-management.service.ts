import { prisma } from "../../lib/prisma.js";

export async function revokeManagedSession(actorUserId: string, sessionId: string, ipAddress?: string) {
  const target = await prisma.session.findUnique({
    where: { id: sessionId },
    select: { id: true, userId: true, revokedAt: true },
  });
  if (!target || target.revokedAt) return null;
  await prisma.$transaction([
    prisma.session.update({ where: { id: target.id }, data: { revokedAt: new Date() } }),
    prisma.auditEvent.create({
      data: { actorUserId, targetUserId: target.userId, action: "admin.session_revoked", outcome: "success", metadata: { sessionId: target.id }, ipAddress: ipAddress?.slice(0, 64) },
    }),
  ]);
  return { id: target.id, userId: target.userId };
}

export async function revokeManagedUserSessions(actorUserId: string, targetUserId: string, ipAddress?: string) {
  const target = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
  if (!target) return null;
  const now = new Date();
  const [result] = await prisma.$transaction([
    prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: now } }),
    prisma.auditEvent.create({
      data: { actorUserId, targetUserId: target.id, action: "admin.sessions_revoked", outcome: "success", ipAddress: ipAddress?.slice(0, 64) },
    }),
  ]);
  return result.count;
}
