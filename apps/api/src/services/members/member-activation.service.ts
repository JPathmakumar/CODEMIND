import { randomBytes } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { hashToken } from "../auth/session.service.js";
import { isPlatformOwner } from "../security/account-protection.service.js";
import { hashPassword, verifyPassword } from "../password.service.js";
import { verifyTeamSetupCode } from "./member-setup-code.service.js";

const CODE_ATTEMPT_LIMIT = 5;

export type ActivateTeamInvitationInput = {
  invitationId: string;
  email: string;
  code: string;
  password?: string;
  authenticatedUserId?: string;
  ipAddress?: string | null;
};

export type ActivateTeamInvitationResult = {
  user: { id: string; email: string; role: string; teamRole: string };
  sessionToken: string;
};

export class TeamInvitationActivationError extends Error {
  constructor(readonly kind: "invalid" | "conflict") {
    super(kind === "invalid" ? "Team invitation is invalid." : "Team membership already exists.");
    this.name = "TeamInvitationActivationError";
  }
}

export async function activateTeamInvitation(input: ActivateTeamInvitationInput): Promise<ActivateTeamInvitationResult> {
  const now = new Date();
  const invitation = await prisma.teamInvitation.findUnique({
    where: { id: input.invitationId },
    select: { id: true, fullName: true, email: true, role: true, status: true, codeHash: true, attempts: true, expiresAt: true },
  });
  if (!invitation || invitation.status !== "PENDING" || invitation.expiresAt <= now || invitation.attempts >= CODE_ATTEMPT_LIMIT) {
    if (invitation?.status === "PENDING" && invitation.expiresAt <= now) {
      await prisma.teamInvitation.updateMany({ where: { id: invitation.id, status: "PENDING" }, data: { status: "EXPIRED", pendingEmail: null } });
    }
    throw new TeamInvitationActivationError("invalid");
  }

  const consumeAttempt = async () => {
    await prisma.teamInvitation.updateMany({
      where: { id: invitation.id, status: "PENDING", expiresAt: { gt: now }, attempts: { lt: CODE_ATTEMPT_LIMIT } },
      data: { attempts: { increment: 1 } },
    });
  };
  if (input.email !== invitation.email.trim().toLowerCase() || !verifyTeamSetupCode(input.code, invitation.codeHash)) {
    await consumeAttempt();
    throw new TeamInvitationActivationError("invalid");
  }

  const existing = await prisma.user.findUnique({
    where: { email: invitation.email },
    select: { id: true, email: true, role: true, status: true, passwordHash: true, emailVerifiedAt: true },
  });
  if (existing) {
    if (isPlatformOwner(existing)) {
      await consumeAttempt();
      throw new TeamInvitationActivationError("invalid");
    }
    const alreadyAuthenticated = input.authenticatedUserId === existing.id;
    const passwordValid = alreadyAuthenticated || Boolean(existing.passwordHash && input.password &&
      await verifyPassword(input.password, existing.passwordHash));
    if (!passwordValid || !existing.emailVerifiedAt || existing.status !== "ACTIVE") {
      await consumeAttempt();
      throw new TeamInvitationActivationError("invalid");
    }
  } else if (input.authenticatedUserId || !input.password || input.password.length < 12) {
    await consumeAttempt();
    throw new TeamInvitationActivationError("invalid");
  }

  const passwordHash = existing ? undefined : await hashPassword(input.password!);
  const sessionToken = randomBytes(32).toString("base64url");
  const sessionExpiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  try {
    const user = await prisma.$transaction(async (transaction) => {
      const claimed = await transaction.teamInvitation.updateMany({
        where: {
          id: invitation.id,
          status: "PENDING",
          codeHash: invitation.codeHash,
          expiresAt: { gt: now },
          attempts: { lt: CODE_ATTEMPT_LIMIT },
        },
        data: { status: "ACCEPTED", pendingEmail: null, acceptedAt: now, ...(existing ? { acceptedByUserId: existing.id } : {}) },
      });
      if (claimed.count !== 1) throw new TeamInvitationActivationError("invalid");

      const activatedUser = existing
        ? await transaction.user.findUniqueOrThrow({ where: { id: existing.id }, select: { id: true, email: true, role: true } })
        : await transaction.user.create({
          data: { email: invitation.email, displayName: invitation.fullName, passwordHash, emailVerifiedAt: now },
          select: { id: true, email: true, role: true },
        });

      if (existing) {
        await transaction.teamInvitation.update({ where: { id: invitation.id }, data: { acceptedByUserId: activatedUser.id } });
      }
      await transaction.teamMembership.upsert({
        where: { userId: activatedUser.id },
        create: { userId: activatedUser.id, fullName: invitation.fullName, role: invitation.role, status: "ACTIVE" },
        update: { fullName: invitation.fullName, role: invitation.role, status: "ACTIVE", joinedAt: now },
      });
      await transaction.session.create({
        data: { tokenHash: hashToken(sessionToken), userId: activatedUser.id, expiresAt: sessionExpiresAt },
      });
      await transaction.auditEvent.create({
        data: {
          actorUserId: activatedUser.id,
          targetUserId: activatedUser.id,
          action: "team.invitation_accepted",
          outcome: "success",
          metadata: { invitationId: invitation.id, role: invitation.role },
          ipAddress: input.ipAddress?.slice(0, 64) ?? null,
        },
      });
      return { ...activatedUser, teamRole: invitation.role };
    });
    return { user, sessionToken };
  } catch (error) {
    if (error instanceof TeamInvitationActivationError) throw error;
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      throw new TeamInvitationActivationError("conflict");
    }
    throw error;
  }
}
