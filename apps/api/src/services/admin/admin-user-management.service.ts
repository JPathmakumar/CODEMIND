import { prisma } from "../../lib/prisma.js";
import { isPlatformOwner } from "../security/account-protection.service.js";

export type AdminUserUpdate = { role?: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER"; status?: "ACTIVE" | "SUSPENDED" };
export type AdminUserUpdateResult =
  | { kind: "not_found" }
  | { kind: "forbidden"; message: string }
  | { kind: "updated"; user: { id: string; email: string; role: string; status: string } };

export async function updateManagedUser(actorId: string, targetId: string, changes: AdminUserUpdate, ipAddress?: string): Promise<AdminUserUpdateResult> {
  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: { id: true, email: true, role: true, status: true },
  });
  if (!target) return { kind: "not_found" };
  const protectedOwner = isPlatformOwner(target);
  const changesSuperAdminAccess = changes.role !== undefined &&
    ((changes.role === "SUPER_ADMIN") !== (target.role === "SUPER_ADMIN"));
  if (changesSuperAdminAccess) {
    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true, email: true } });
    if (!actor || !isPlatformOwner(actor)) {
      return { kind: "forbidden", message: "Only the permanent platform owner can grant or revoke SUPER_ADMIN access." };
    }
  }
  if (target.id === actorId && ((changes.role && changes.role !== "SUPER_ADMIN") || changes.status === "SUSPENDED")) {
    return { kind: "forbidden", message: "You cannot remove your own super administrator access or suspend your own account." };
  }
  if (protectedOwner && ((changes.role && changes.role !== "SUPER_ADMIN") || changes.status === "SUSPENDED")) {
    return { kind: "forbidden", message: "The platform owner account cannot be demoted or suspended." };
  }
  const data = {
    ...(changes.role ? { role: changes.role } : {}),
    ...(changes.status ? { status: changes.status } : {}),
  };
  const user = await prisma.$transaction(async (transaction) => {
    const updatedUser = await transaction.user.update({
      where: { id: target.id },
      data,
      select: { id: true, email: true, role: true, status: true },
    });
    if (changes.status === "SUSPENDED") {
      await transaction.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await transaction.auditEvent.create({
      data: {
        actorUserId: actorId,
        targetUserId: target.id,
        action: "admin.user_updated",
        outcome: "success",
        metadata: { previousRole: target.role, previousStatus: target.status, ...data },
        ipAddress: ipAddress?.slice(0, 64),
      },
    });
    return updatedUser;
  });
  return { kind: "updated", user };
}
