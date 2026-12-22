import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { hashToken, sessionCookie } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import { renderAuthEmail, sendAuthEmail } from "../services/auth-email.service.js";
import { hashPassword, verifyPassword } from "../services/password.service.js";
import { isPlatformOwner } from "../services/platform-owner.js";
import { generateTeamSetupCode, hashTeamSetupCode, verifyTeamSetupCode } from "../services/team-invitation-code.service.js";

const router = Router();
const CODE_ATTEMPT_LIMIT = 5;
const INVITATION_HOURS = 24;
const managedRoleSchema = z.enum(["ADMIN", "DEVELOPER", "MODERATOR", "TEAM_MEMBER"]);
const emailSchema = z.string().trim().email().max(254).transform((email) => email.toLowerCase());
const limitTeamAcceptance = createRateLimiter("team-invitation-accept", 60 * 60 * 1000, 10);
const limitTeamWrites = createRateLimiter("team-membership-write", 60 * 1000, 10);
const ownerEmail = (process.env.PLATFORM_OWNER_EMAIL || "pathmakumarjonathan@gmail.com").trim().toLowerCase();

type Manager = { id: string; email: string; role: "OWNER" | "ADMIN" };

async function getManager(userId: string): Promise<Manager | null> {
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

async function requireManager(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) {
  if (!req.user) return res.status(401).json({ success: false, message: "Please sign in to continue." });
  try {
    const manager = await getManager(req.user.id);
    if (!manager) return res.status(403).json({ success: false, message: "Active CODEMIND team administrator permission is required." });
    res.locals.teamManager = manager;
    return next();
  } catch (error) {
    console.error("Team administrator authorization failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Team authorization is temporarily unavailable." });
  }
}

function managerFrom(res: import("express").Response) {
  return res.locals.teamManager as Manager;
}

async function reauthenticate(manager: Manager, password: string) {
  const user = await prisma.user.findUnique({ where: { id: manager.id }, select: { passwordHash: true } });
  return Boolean(user?.passwordHash && await verifyPassword(password, user.passwordHash));
}

function auditIp(req: import("express").Request) {
  return req.ip?.slice(0, 64) ?? null;
}

function authBaseUrl() {
  const base = (process.env.APP_BASE_URL || process.env.WEB_ORIGIN || process.env.NETLIFY_SITE_URL || "http://localhost:5173").replace(/\/$/, "");
  return base;
}

async function sendTeamInvitation(invitation: { id: string; fullName: string; email: string; role: string }) {
  const webUrl = new URL("/team-accept", `${authBaseUrl()}/`);
  webUrl.searchParams.set("invitationId", invitation.id);
  const mobileUrl = new URL("/team-accept", "codemind:///");
  mobileUrl.searchParams.set("invitationId", invitation.id);
  const message = "You have been invited to join the official CODEMIND team. Open this secure setup link and enter the six-digit setup code shared with you privately by your CODEMIND administrator.";
  const html = renderAuthEmail(
    "CODEMIND team invitation",
    invitation.fullName,
    `${message} Your assigned team role is ${invitation.role}.`,
    webUrl.toString(),
    "Set up team account",
    `${INVITATION_HOURS} hours`,
    mobileUrl.toString(),
  );
  await sendAuthEmail(
    invitation.email,
    "Your CODEMIND team invitation",
    `Hello ${invitation.fullName},\n\n${message}\n\n${webUrl.toString()}\n\nThis invitation expires in ${INVITATION_HOURS} hours.`,
    html,
  );
}

function isUniqueConstraint(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

async function markInvitationDeliveryFailed(invitationId: string, manager: Manager, req: import("express").Request) {
  await prisma.$transaction([
    prisma.teamInvitation.updateMany({
      where: { id: invitationId, status: "PENDING" },
      data: { status: "REVOKED", pendingEmail: null },
    }),
    prisma.auditEvent.create({
      data: {
        actorUserId: manager.id,
        action: "team.invitation_delivery_failed",
        outcome: "failure",
        metadata: { invitationId },
        ipAddress: auditIp(req),
      },
    }),
  ]);
}

router.post("/accept", limitTeamAcceptance, async (req, res) => {
  const body = z.object({
    invitationId: z.string().uuid(),
    email: emailSchema,
    password: z.string().min(1).max(128).optional(),
    code: z.string().regex(/^\d{6}$/),
    client: z.enum(["mobile"]).optional(),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter the invited email and the six-digit setup code." });

  try {
    const now = new Date();
    const invitation = await prisma.teamInvitation.findUnique({
      where: { id: body.data.invitationId },
      select: { id: true, fullName: true, email: true, role: true, status: true, codeHash: true, attempts: true, expiresAt: true },
    });
    if (!invitation || invitation.status !== "PENDING" || invitation.expiresAt <= now || invitation.attempts >= CODE_ATTEMPT_LIMIT) {
      if (invitation?.status === "PENDING" && invitation.expiresAt <= now) {
        await prisma.teamInvitation.updateMany({ where: { id: invitation.id, status: "PENDING" }, data: { status: "EXPIRED", pendingEmail: null } });
      }
      return res.status(400).json({ success: false, message: "This team invitation is invalid, expired, or already used." });
    }

    const consumeAttempt = async () => {
      await prisma.teamInvitation.updateMany({
        where: { id: invitation.id, status: "PENDING", expiresAt: { gt: now }, attempts: { lt: CODE_ATTEMPT_LIMIT } },
        data: { attempts: { increment: 1 } },
      });
    };
    if (body.data.email !== invitation.email.trim().toLowerCase()) {
      await consumeAttempt();
      return res.status(400).json({ success: false, message: "The invitation details could not be verified." });
    }
    if (!verifyTeamSetupCode(body.data.code, invitation.codeHash)) {
      await consumeAttempt();
      return res.status(400).json({ success: false, message: "The invitation details could not be verified." });
    }

    const existing = await prisma.user.findUnique({
      where: { email: invitation.email },
      select: { id: true, email: true, role: true, status: true, passwordHash: true, emailVerifiedAt: true },
    });
    if (existing) {
      if (isPlatformOwner(existing)) {
        await consumeAttempt();
        return res.status(400).json({ success: false, message: "The invitation details could not be verified." });
      }
      const alreadyAuthenticated = req.user?.id === existing.id;
      const passwordValid = alreadyAuthenticated || Boolean(existing.passwordHash && body.data.password &&
        await verifyPassword(body.data.password, existing.passwordHash));
      if (!passwordValid || !existing.emailVerifiedAt || existing.status !== "ACTIVE") {
        await consumeAttempt();
        return res.status(400).json({ success: false, message: "The invitation details could not be verified." });
      }
    } else if (req.user || !body.data.password || body.data.password.length < 12) {
      await consumeAttempt();
      return res.status(400).json({ success: false, message: "The invitation details could not be verified." });
    }

    const passwordHash = existing ? undefined : await hashPassword(body.data.password!);
    const rawSessionToken = randomBytes(32).toString("base64url");
    const sessionExpiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const accepted = await prisma.$transaction(async (transaction) => {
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
      if (claimed.count !== 1) throw new Error("TeamInvitationAlreadyUsed");

      const user = existing
        ? await transaction.user.findUniqueOrThrow({ where: { id: existing.id }, select: { id: true, email: true, role: true } })
        : await transaction.user.create({
          data: { email: invitation.email, displayName: invitation.fullName, passwordHash, emailVerifiedAt: now },
          select: { id: true, email: true, role: true },
        });

      if (existing) {
        await transaction.teamInvitation.update({ where: { id: invitation.id }, data: { acceptedByUserId: user.id } });
      }
      await transaction.teamMembership.upsert({
        where: { userId: user.id },
        create: { userId: user.id, fullName: invitation.fullName, role: invitation.role, status: "ACTIVE" },
        update: { fullName: invitation.fullName, role: invitation.role, status: "ACTIVE", joinedAt: now },
      });
      await transaction.session.create({
        data: { tokenHash: hashToken(rawSessionToken), userId: user.id, expiresAt: sessionExpiresAt },
      });
      await transaction.auditEvent.create({
        data: {
          actorUserId: user.id,
          targetUserId: user.id,
          action: "team.invitation_accepted",
          outcome: "success",
          metadata: { invitationId: invitation.id, role: invitation.role },
          ipAddress: auditIp(req),
        },
      });
      return user;
    });
    if (body.data.client === "mobile") {
      return res.status(201).json({
        success: true,
        message: "Your CODEMIND team account is ready.",
        user: { ...accepted, teamRole: invitation.role },
        sessionToken: rawSessionToken,
      });
    }
    res.append("Set-Cookie", sessionCookie(rawSessionToken, 7 * 24 * 60 * 60));
    return res.status(201).json({
      success: true,
      message: "Your CODEMIND team account is ready.",
      user: { ...accepted, teamRole: invitation.role },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "TeamInvitationAlreadyUsed") {
      return res.status(400).json({ success: false, message: "This team invitation is invalid, expired, or already used." });
    }
    if (isUniqueConstraint(error)) {
      return res.status(409).json({ success: false, message: "An account or team membership already exists for this invitation." });
    }
    console.error("Team invitation acceptance failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Team account setup is temporarily unavailable." });
  }
});

router.get("/members", requireManager, async (req, res) => {
  const query = z.object({
    search: z.string().trim().max(120).optional(),
    role: z.enum(["OWNER", "ADMIN", "DEVELOPER", "MODERATOR", "TEAM_MEMBER"]).optional(),
    status: z.enum(["ACTIVE", "SUSPENDED", "REMOVED"]).optional(),
    invitationStatus: z.enum(["PENDING", "ACCEPTED", "REVOKED", "REPLACED", "EXPIRED"]).optional(),
    sort: z.enum(["newest", "oldest", "name"]).default("newest"),
    limit: z.coerce.number().int().min(1).max(100).default(100),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid team member filters." });
  const search = query.data.search;
  try {
    const now = new Date();
    const owner = await prisma.user.findFirst({
      where: process.env.PLATFORM_OWNER_USER_ID?.trim()
        ? { id: process.env.PLATFORM_OWNER_USER_ID.trim() }
        : { email: ownerEmail },
      select: { id: true, email: true, displayName: true, status: true, createdAt: true, updatedAt: true },
    });
    const ownerMember = owner ? [{
      id: owner.id,
      userId: owner.id,
      fullName: owner.displayName || owner.email,
      email: owner.email,
      role: "OWNER" as const,
      status: owner.status === "ACTIVE" ? "ACTIVE" as const : "SUSPENDED" as const,
      joinedAt: owner.createdAt,
      updatedAt: owner.updatedAt,
      isPermanentOwner: true,
    }] : [];
    const [memberships, invitations, events] = await Promise.all([
      prisma.teamMembership.findMany({
        where: {
          ...(query.data.role && query.data.role !== "OWNER" ? { role: query.data.role } : {}),
          ...(query.data.status ? { status: query.data.status } : {}),
          ...(search ? { OR: [
            { fullName: { contains: search, mode: "insensitive" } },
            { user: { email: { contains: search, mode: "insensitive" } } },
          ] } : {}),
        },
        include: { user: { select: { id: true, email: true } } },
        orderBy: query.data.sort === "name" ? { fullName: "asc" } : { joinedAt: query.data.sort === "oldest" ? "asc" : "desc" },
        take: query.data.limit,
      }),
      prisma.teamInvitation.findMany({
        where: {
          ...(search ? { OR: [
            { fullName: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
          ] } : {}),
          ...(query.data.invitationStatus && query.data.invitationStatus !== "EXPIRED"
            ? { status: query.data.invitationStatus }
            : query.data.invitationStatus === "EXPIRED"
              ? { OR: [{ status: "EXPIRED" }, { status: "PENDING", expiresAt: { lte: now } }] }
              : {}),
        },
        select: { id: true, fullName: true, email: true, role: true, status: true, expiresAt: true, attempts: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: query.data.limit,
      }),
      prisma.auditEvent.findMany({
        where: { action: { startsWith: "team." } },
        select: { id: true, action: true, outcome: true, metadata: true, createdAt: true, actor: { select: { email: true } }, target: { select: { email: true } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);
    const teamMembers = memberships
      .filter((member) => member.userId !== owner?.id && (!query.data.role || member.role === query.data.role))
      .map((member) => ({
        id: member.id,
        userId: member.userId,
        fullName: member.fullName,
        email: member.user.email,
        role: member.role,
        status: member.status,
        joinedAt: member.joinedAt,
        updatedAt: member.updatedAt,
        isPermanentOwner: false,
      }));
    const filteredOwner = ownerMember.filter((member) =>
      (!query.data.role || query.data.role === "OWNER") &&
      (!query.data.status || member.status === query.data.status) &&
      (!search || `${member.fullName} ${member.email}`.toLowerCase().includes(search.toLowerCase())));
    const visibleMembers = [...filteredOwner, ...teamMembers];
    if (query.data.sort === "name") visibleMembers.sort((a, b) => a.fullName.localeCompare(b.fullName));
    else visibleMembers.sort((a, b) => query.data.sort === "oldest"
      ? a.joinedAt.getTime() - b.joinedAt.getTime()
      : b.joinedAt.getTime() - a.joinedAt.getTime());
    const filteredInvitations = invitations.map((invitation) => ({
      ...invitation,
      status: invitation.status === "PENDING" && invitation.expiresAt <= now ? "EXPIRED" as const : invitation.status,
    }));
    const visibleInvitations = query.data.invitationStatus
      ? filteredInvitations.filter((invitation) => invitation.status === query.data.invitationStatus)
      : filteredInvitations;
    return res.json({
      success: true,
      members: visibleMembers.slice(0, query.data.limit),
      invitations: visibleInvitations,
      history: events,
    });
  } catch (error) {
    console.error("Team member list failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Team member information is temporarily unavailable." });
  }
});

router.post("/invitations", requireManager, limitTeamWrites, async (req, res) => {
  const body = z.object({
    fullName: z.string().trim().min(1).max(120),
    email: emailSchema,
    role: managedRoleSchema,
    currentPassword: z.string().min(1).max(128),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter a full name, valid email, team role, and current password." });
  const manager = managerFrom(res);
  try {
    if (!await reauthenticate(manager, body.data.currentPassword)) return res.status(403).json({ success: false, message: "Password confirmation failed." });
    if (body.data.role === "ADMIN" && manager.role !== "OWNER") {
      return res.status(403).json({ success: false, message: "Only the permanent owner can invite a team administrator." });
    }
    const current = new Date();
    const invitedUser = await prisma.user.findUnique({ where: { email: body.data.email }, select: { id: true, email: true } });
    if ((invitedUser && isPlatformOwner(invitedUser)) || (!process.env.PLATFORM_OWNER_USER_ID?.trim() && body.data.email === ownerEmail)) {
      return res.status(403).json({ success: false, message: "The permanent owner cannot be invited through the team setup flow." });
    }
    const activeMembership = await prisma.teamMembership.findFirst({
      where: { user: { email: body.data.email }, status: { in: ["ACTIVE", "SUSPENDED"] } },
      select: { id: true },
    });
    if (activeMembership) return res.status(409).json({ success: false, message: "This account already has team membership." });
    const pending = await prisma.teamInvitation.findFirst({
      where: { email: body.data.email, status: "PENDING", expiresAt: { gt: current } },
      select: { id: true },
    });
    if (pending) return res.status(409).json({ success: false, message: "An unused invitation already exists for this email. Replace it to issue a new code." });

    const setupCode = generateTeamSetupCode();
    const invitation = await prisma.$transaction(async (transaction) => {
      await transaction.teamInvitation.updateMany({
        where: { email: body.data.email, status: "PENDING", expiresAt: { lte: current } },
        data: { status: "EXPIRED", pendingEmail: null },
      });
      const created = await transaction.teamInvitation.create({
        data: {
          fullName: body.data.fullName,
          email: body.data.email,
          role: body.data.role,
          pendingEmail: body.data.email,
          codeHash: hashTeamSetupCode(setupCode),
          expiresAt: new Date(current.getTime() + INVITATION_HOURS * 60 * 60 * 1000),
          createdByUserId: manager.id,
        },
        select: { id: true, fullName: true, email: true, role: true, status: true, expiresAt: true, createdAt: true },
      });
      await transaction.auditEvent.create({
        data: {
          actorUserId: manager.id,
          action: "team.invitation_created",
          outcome: "success",
          metadata: { invitationId: created.id, email: created.email, role: created.role },
          ipAddress: auditIp(req),
        },
      });
      return created;
    });

    try {
      await sendTeamInvitation(invitation);
    } catch (error) {
      await markInvitationDeliveryFailed(invitation.id, manager, req);
      console.error("Team invitation email delivery failed:", error instanceof Error ? error.name : "UnknownError");
      return res.status(503).json({ success: false, message: "The invitation was not delivered. No setup code was issued; try again after email delivery is available." });
    }
    return res.status(201).json({
      success: true,
      message: "Invitation delivered. Share the six-digit setup code privately; it will not be shown again.",
      invitation,
      setupCode,
    });
  } catch (error) {
    if (isUniqueConstraint(error)) return res.status(409).json({ success: false, message: "Could not issue a unique invitation. Please try again." });
    console.error("Team invitation creation failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "The team invitation could not be created." });
  }
});

router.delete("/invitations/:id", requireManager, limitTeamWrites, async (req, res) => {
  const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
  const body = z.object({ currentPassword: z.string().min(1).max(128) }).strict().safeParse(req.body);
  if (!params.success || !body.success) return res.status(400).json({ success: false, message: "Confirm invitation revocation with your password." });
  const manager = managerFrom(res);
  try {
    if (!await reauthenticate(manager, body.data.currentPassword)) return res.status(403).json({ success: false, message: "Password confirmation failed." });
    const changed = await prisma.$transaction(async (transaction) => {
      const invitation = await transaction.teamInvitation.findUnique({ where: { id: params.data.id }, select: { id: true, email: true, status: true } });
      if (!invitation || invitation.status !== "PENDING") return null;
      await transaction.teamInvitation.update({ where: { id: invitation.id }, data: { status: "REVOKED", pendingEmail: null } });
      await transaction.auditEvent.create({
        data: {
          actorUserId: manager.id,
          action: "team.invitation_revoked",
          outcome: "success",
          metadata: { invitationId: invitation.id, email: invitation.email },
          ipAddress: auditIp(req),
        },
      });
      return invitation;
    });
    if (!changed) return res.status(404).json({ success: false, message: "Unused invitation not found." });
    return res.json({ success: true, message: "Invitation revoked." });
  } catch (error) {
    console.error("Team invitation revocation failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "The invitation could not be revoked." });
  }
});

router.post("/invitations/:id/replace", requireManager, limitTeamWrites, async (req, res) => {
  const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
  const body = z.object({ currentPassword: z.string().min(1).max(128) }).strict().safeParse(req.body);
  if (!params.success || !body.success) return res.status(400).json({ success: false, message: "Confirm invitation replacement with your password." });
  const manager = managerFrom(res);
  try {
    if (!await reauthenticate(manager, body.data.currentPassword)) return res.status(403).json({ success: false, message: "Password confirmation failed." });
    const setupCode = generateTeamSetupCode();
    const newInvitation = await prisma.$transaction(async (transaction) => {
      const old = await transaction.teamInvitation.findUnique({ where: { id: params.data.id } });
      if (!old || old.status !== "PENDING") return null;
      const replaced = await transaction.teamInvitation.updateMany({
        where: { id: old.id, status: "PENDING" },
        data: { status: old.expiresAt <= new Date() ? "EXPIRED" : "REPLACED", pendingEmail: null },
      });
      if (replaced.count !== 1) return null;
      const created = await transaction.teamInvitation.create({
        data: {
          fullName: old.fullName,
          email: old.email,
          role: old.role,
          pendingEmail: old.email,
          codeHash: hashTeamSetupCode(setupCode),
          expiresAt: new Date(Date.now() + INVITATION_HOURS * 60 * 60 * 1000),
          createdByUserId: manager.id,
        },
        select: { id: true, fullName: true, email: true, role: true, status: true, expiresAt: true, createdAt: true },
      });
      await transaction.auditEvent.create({
        data: {
          actorUserId: manager.id,
          action: "team.invitation_replaced",
          outcome: "success",
          metadata: { invitationId: created.id, replacedInvitationId: old.id, email: created.email, role: created.role },
          ipAddress: auditIp(req),
        },
      });
      return created;
    });
    if (!newInvitation) return res.status(404).json({ success: false, message: "Unused invitation not found." });
    try {
      await sendTeamInvitation(newInvitation);
    } catch (error) {
      await markInvitationDeliveryFailed(newInvitation.id, manager, req);
      console.error("Replacement team invitation delivery failed:", error instanceof Error ? error.name : "UnknownError");
      return res.status(503).json({ success: false, message: "The replacement invitation was not delivered. No setup code was issued." });
    }
    return res.status(201).json({
      success: true,
      message: "Replacement invitation delivered. Share the new setup code privately; it will not be shown again.",
      invitation: newInvitation,
      setupCode,
    });
  } catch (error) {
    if (isUniqueConstraint(error)) return res.status(409).json({ success: false, message: "Could not issue a unique replacement code. Please try again." });
    console.error("Team invitation replacement failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "The invitation could not be replaced." });
  }
});

router.patch("/members/:id", requireManager, limitTeamWrites, async (req, res) => {
  const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
  const body = z.object({
    role: managedRoleSchema.optional(),
    status: z.enum(["ACTIVE", "SUSPENDED", "REMOVED"]).optional(),
    currentPassword: z.string().min(1).max(128),
  }).strict().refine((value) => value.role !== undefined || value.status !== undefined).safeParse(req.body);
  if (!params.success || !body.success) return res.status(400).json({ success: false, message: "Provide a team role or status change and confirm with your password." });
  const manager = managerFrom(res);
  try {
    if (!await reauthenticate(manager, body.data.currentPassword)) return res.status(403).json({ success: false, message: "Password confirmation failed." });
    const target = await prisma.teamMembership.findUnique({
      where: { id: params.data.id },
      include: { user: { select: { id: true, email: true } } },
    });
    if (!target || target.role === "OWNER" || isPlatformOwner(target.user)) {
      return res.status(403).json({ success: false, message: "The permanent owner is protected from team role and status changes." });
    }
    if (manager.id === target.userId) return res.status(403).json({ success: false, message: "You cannot change your own team permissions or status." });
    if (body.data.role === "ADMIN" && manager.role !== "OWNER" && target.role !== "ADMIN") {
      return res.status(403).json({ success: false, message: "Only the permanent owner can grant team administrator access." });
    }
    if (body.data.role && target.role === "ADMIN" && body.data.role !== "ADMIN" && manager.role !== "OWNER") {
      return res.status(403).json({ success: false, message: "Only the permanent owner can revoke team administrator access." });
    }
    const updateData = {
      ...(body.data.role ? { role: body.data.role } : {}),
      ...(body.data.status ? { status: body.data.status } : {}),
    };
    const updated = await prisma.$transaction(async (transaction) => {
      const membership = await transaction.teamMembership.update({
        where: { id: target.id },
        data: updateData,
        select: { id: true, userId: true, fullName: true, role: true, status: true, joinedAt: true, updatedAt: true },
      });
      await transaction.auditEvent.create({
        data: {
          actorUserId: manager.id,
          targetUserId: target.userId,
          action: body.data.status === "SUSPENDED" ? "team.member_suspended"
            : body.data.status === "ACTIVE" ? "team.member_reactivated"
              : body.data.status === "REMOVED" ? "team.member_removed" : "team.member_role_updated",
          outcome: "success",
          metadata: {
            email: target.user.email,
            ...(body.data.role ? { role: body.data.role, previousRole: target.role } : {}),
            ...(body.data.status ? { status: body.data.status, previousStatus: target.status } : {}),
          },
          ipAddress: auditIp(req),
        },
      });
      return membership;
    });
    return res.json({ success: true, member: { ...updated, email: target.user.email, isPermanentOwner: false } });
  } catch (error) {
    console.error("Team member update failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "The team member could not be updated." });
  }
});

export default router;
