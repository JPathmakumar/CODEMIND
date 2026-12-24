import { hashToken } from "../auth/session.service.js";
import { prisma } from "../../lib/prisma.js";

export async function listUserSessions(userId: string, currentToken?: string) {
  const sessions = await prisma.session.findMany({
    where: { userId, expiresAt: { gt: new Date() }, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, expiresAt: true, tokenHash: true },
  });
  return sessions.map(({ tokenHash, ...session }) => ({
    ...session,
    current: Boolean(currentToken && tokenHash === hashToken(currentToken)),
  }));
}

export async function revokeOtherUserSessions(userId: string, currentToken: string) {
  return prisma.session.deleteMany({
    where: { userId, tokenHash: { not: hashToken(currentToken) } },
  });
}
