import { prisma } from "../../lib/prisma.js";
import { isPlatformOwner } from "../security/account-protection.service.js";

export type TeamManager = { id: string; email: string; role: "OWNER" | "ADMIN" };
export type ManagedTeamRole = "ADMIN" | "DEVELOPER" | "MODERATOR" | "TEAM_MEMBER";

export async function getTeamManager(userId: string): Promise<TeamManager | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, teamMembership: { select: { role: true, status: true } } },
  });
  if (!user) return null;
  if (isPlatformOwner(user)) return { id: user.id, email: user.email, role: "OWNER" };
  if (user.teamMembership?.status === "ACTIVE" && user.teamMembership.role === "ADMIN") {
    return { id: user.id, email: user.email, role: "ADMIN" };
  }
  return null;
}

export function canAssignTeamRole(manager: TeamManager, nextRole: ManagedTeamRole, currentRole?: string) {
  if (manager.role === "OWNER") return true;
  if (nextRole === "ADMIN") return currentRole === "ADMIN";
  return currentRole !== "ADMIN";
}
