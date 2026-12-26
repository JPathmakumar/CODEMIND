import { prisma } from "../../lib/prisma.js";

export async function createCollaborationInvitation(requesterId: string, recipientId: string, showcaseId: string | undefined, message?: string) {
  if (requesterId === recipientId) throw new Error("CannotInviteSelf");
  if (showcaseId) {
    const showcase = await prisma.projectShowcase.findUnique({ where: { id: showcaseId }, select: { ownerId: true, collaborationAvailable: true, visibility: true } });
    if (!showcase || !showcase.collaborationAvailable || showcase.visibility === "PRIVATE") throw new Error("CollaborationUnavailable");
  }
  const invitation = await prisma.collaborationInvitation.create({
    data: { requesterId, recipientId, showcaseId: showcaseId ?? null, message: message ?? null },
  });
  await prisma.communityNotification.create({
    data: { recipientId, actorId: requesterId, notificationType: "COLLABORATION_REQUEST", entityType: "collaboration", entityId: invitation.id },
  }).catch(() => undefined);
  return invitation;
}

export async function respondToCollaborationInvitation(invitationId: string, recipientId: string, status: "ACCEPTED" | "DECLINED" | "CANCELLED") {
  const invitation = await prisma.collaborationInvitation.findUnique({ where: { id: invitationId }, select: { recipientId: true, requesterId: true, status: true } });
  if (!invitation) return null;
  if (status === "CANCELLED") {
    if (invitation.requesterId !== recipientId) throw new Error("Forbidden");
  } else if (invitation.recipientId !== recipientId) {
    throw new Error("Forbidden");
  }
  if (invitation.status !== "PENDING") throw new Error("InvitationNotPending");
  return prisma.collaborationInvitation.update({ where: { id: invitationId }, data: { status, respondedAt: new Date() } });
}
