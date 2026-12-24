import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { verifyPassword } from "../services/password.service.js";
import { prisma } from "../lib/prisma.js";
import { requirePlatformSuperAdmin } from "../services/security/authorization.service.js";
import { createRateLimiter } from "../services/security/rate-limit.service.js";
import { checkSupabaseHealth } from "../services/supabase/supabase-health.service.js";
import { getPlatformHealth } from "../services/admin/admin-health.service.js";
import { getAdminDashboardOverview, revokeManagedSession, revokeManagedUserSessions, updateManagedUser } from "../services/admin/index.js";
import { summarizeAIUsage } from "../services/analytics/usage-analytics.service.js";
import { readIntegerConfig, logServiceFailure } from "../services/shared/index.js";

const router = Router();
const idleMinutes = readIntegerConfig("SESSION_IDLE_TIMEOUT_MINUTES", 30, 5, 240);
const idleCutoff = () => new Date(Date.now() - idleMinutes * 60 * 1000);
const limitAdminWrites = createRateLimiter("admin-write", 60 * 1000, 10);
const ownerActiveSessionWhere = (now: Date) => ({
  revokedAt: null,
  expiresAt: { gt: now },
  lastActivityAt: { gt: idleCutoff() },
  user: { status: "ACTIVE" as const },
});

router.use(requirePlatformSuperAdmin);

async function reauthenticate(userId: string, password: string) {
  const admin = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  return Boolean(admin?.passwordHash && await verifyPassword(password, admin.passwordHash));
}

function auditIp(req: import("express").Request) {
  return req.ip?.slice(0, 64) ?? null;
}

router.get("/overview", async (_req, res) => {
  try {
    const supabase = await checkSupabaseHealth();
    const overview = await getAdminDashboardOverview();
    return res.json({ success: true, overview: { ...overview, health: { ...overview.health, supabase } } });
  } catch (error) {
    logServiceFailure("Admin overview query failed", error);
    return res.status(503).json({ success: false, message: "Administrator overview is temporarily unavailable." });
  }
});

router.get("/users", async (req, res) => {
  const query = z.object({
    search: z.string().trim().max(120).optional(),
    role: z.enum(["SUPER_ADMIN", "ADMIN", "MODERATOR", "USER"]).optional(),
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid user search filters." });
  const search = query.data.search;
  try {
    const where = {
      ...(query.data.role ? { role: query.data.role } : {}),
      ...(query.data.status ? { status: query.data.status } : {}),
      ...(search ? { OR: [
        { email: { contains: search, mode: "insensitive" as const } },
        { displayName: { contains: search, mode: "insensitive" as const } },
      ] } : {}),
    };
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: query.data.offset,
        take: query.data.limit,
        select: {
          id: true, email: true, displayName: true, avatarUrl: true, role: true, status: true,
          emailVerifiedAt: true, createdAt: true,
          _count: { select: { sessions: true, ideWorkspaces: true, repositories: true, aiRequests: true } },
          sessions: { take: 1, orderBy: { createdAt: "desc" }, select: { createdAt: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);
    const activeSessionGroups = await prisma.session.groupBy({
      by: ["userId"],
      where: { userId: { in: users.map((user) => user.id) }, ...ownerActiveSessionWhere(new Date()) },
      _count: { _all: true },
    });
    const activeCountByUser = new Map(activeSessionGroups.map((item) => [item.userId, item._count._all]));
    return res.json({
      success: true,
      users: users.map(({ sessions: latestSessions, ...account }) => ({
        ...account,
        lastLoginAt: latestSessions[0]?.createdAt ?? null,
        activeSessionCount: activeCountByUser.get(account.id) ?? 0,
      })),
      total, limit: query.data.limit, offset: query.data.offset,
    });
  } catch (error) {
    console.error("Admin user query failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "User information is temporarily unavailable." });
  }
});

router.get("/sessions", async (req, res) => {
  const query = z.object({
    search: z.string().trim().max(120).optional(),
    role: z.enum(["SUPER_ADMIN", "ADMIN", "MODERATOR", "USER"]).optional(),
    device: z.string().trim().max(40).optional(),
    state: z.enum(["active", "inactive", "expired"]).default("active"),
    sort: z.enum(["login", "activity"]).default("activity"),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid session search filters." });
  const now = new Date();
  const where: Prisma.SessionWhereInput = query.data.state === "active"
    ? ownerActiveSessionWhere(now)
    : query.data.state === "expired"
      ? { OR: [{ expiresAt: { lte: now } }, { lastActivityAt: { lte: idleCutoff() } }] }
      : { OR: [{ revokedAt: { not: null } }, { user: { status: "SUSPENDED" } }] };
  if (query.data.role) where.user = { ...(where.user as object ?? {}), role: query.data.role };
  if (query.data.search) where.user = {
    ...(where.user as object ?? {}),
    OR: [
      { email: { contains: query.data.search, mode: "insensitive" } },
      { displayName: { contains: query.data.search, mode: "insensitive" } },
    ],
  };
  if (query.data.device) where.deviceLabel = { contains: query.data.device, mode: "insensitive" };
  try {
    const sessions = await prisma.session.findMany({
      where,
      orderBy: query.data.sort === "login" ? { createdAt: "desc" } : { lastActivityAt: "desc" },
      skip: query.data.offset,
      take: query.data.limit,
      select: {
        id: true, createdAt: true, lastActivityAt: true, expiresAt: true, revokedAt: true, deviceLabel: true, userAgent: true,
        user: { select: { id: true, email: true, displayName: true, avatarUrl: true, role: true, status: true } },
      },
    });
    const sessionUserIds = [...new Set(sessions.map((session) => session.user.id))];
    const activeCounts = await prisma.session.groupBy({
      by: ["userId"],
      where: { userId: { in: sessionUserIds }, ...ownerActiveSessionWhere(now) },
      _count: { _all: true },
    });
    const activeCountByUser = new Map(activeCounts.map((item) => [item.userId, item._count._all]));
    return res.json({
      success: true,
      sessions: sessions.map((session) => ({ ...session, activeSessionsForUser: activeCountByUser.get(session.user.id) ?? 0 })),
      refreshedAt: now.toISOString(), idleTimeoutMinutes: idleMinutes,
    });
  } catch (error) {
    console.error("Admin session query failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Session information is temporarily unavailable." });
  }
});

router.patch("/sessions/:id/revoke", limitAdminWrites, async (req, res) => {
  const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
  const body = z.object({ currentPassword: z.string().min(1).max(128) }).strict().safeParse(req.body);
  if (!params.success || !body.success) return res.status(400).json({ success: false, message: "Provide a valid session and confirm with your password." });
  const actorId = req.user!.id;
  try {
    if (!await reauthenticate(actorId, body.data.currentPassword)) return res.status(403).json({ success: false, message: "Password confirmation failed." });
    const revoked = await revokeManagedSession(actorId, params.data.id, auditIp(req) ?? undefined);
    if (!revoked) return res.status(404).json({ success: false, message: "Active session not found." });
    return res.json({ success: true, message: "Session revoked." });
  } catch (error) {
    console.error("Admin session revocation failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "The session could not be revoked." });
  }
});

router.post("/users/:id/revoke-sessions", limitAdminWrites, async (req, res) => {
  const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
  const body = z.object({ currentPassword: z.string().min(1).max(128) }).strict().safeParse(req.body);
  if (!params.success || !body.success) return res.status(400).json({ success: false, message: "Provide a valid user and confirm with your password." });
  const actorId = req.user!.id;
  try {
    if (!await reauthenticate(actorId, body.data.currentPassword)) return res.status(403).json({ success: false, message: "Password confirmation failed." });
    const revokedSessions = await revokeManagedUserSessions(actorId, params.data.id, auditIp(req) ?? undefined);
    if (revokedSessions === null) return res.status(404).json({ success: false, message: "User not found." });
    return res.json({ success: true, revokedSessions });
  } catch (error) {
    console.error("Admin force logout failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "The user's sessions could not be revoked." });
  }
});

router.patch("/users/:id", limitAdminWrites, async (req, res) => {
  const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
  const body = z.object({
    role: z.enum(["SUPER_ADMIN", "ADMIN", "MODERATOR", "USER"]).optional(),
    status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
    currentPassword: z.string().min(1).max(128),
  }).strict().refine((value) => value.role !== undefined || value.status !== undefined).safeParse(req.body);
  if (!params.success || !body.success) return res.status(400).json({ success: false, message: "Provide a role or status change and confirm with your password." });
  const actorId = req.user!.id;
  try {
    if (!await reauthenticate(actorId, body.data.currentPassword)) return res.status(403).json({ success: false, message: "Password confirmation failed." });
    const result = await updateManagedUser(actorId, params.data.id, body.data, auditIp(req) ?? undefined);
    if (result.kind === "not_found") return res.status(404).json({ success: false, message: "User not found." });
    if (result.kind === "forbidden") return res.status(403).json({ success: false, message: result.message });
    return res.json({ success: true, user: result.user });
  } catch (error) {
    console.error("Admin user update failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "The user account could not be updated." });
  }
});

router.get("/audit", async (req, res) => {
  const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(100_000).default(0) }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid audit search filters." });
  try {
    const [events, total] = await Promise.all([
      prisma.auditEvent.findMany({
        take: query.data.limit, skip: query.data.offset, orderBy: { createdAt: "desc" },
        select: { id: true, action: true, outcome: true, metadata: true, ipAddress: true, createdAt: true, actor: { select: { email: true } }, target: { select: { email: true } } },
      }),
      prisma.auditEvent.count(),
    ]);
    return res.json({ success: true, events, total, limit: query.data.limit, offset: query.data.offset });
  } catch (error) {
    console.error("Admin audit query failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Audit history is temporarily unavailable." });
  }
});

router.get("/ai/usage", async (req, res) => {
  const query = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid AI usage time range." });
  try {
    const since = new Date(Date.now() - query.data.days * 24 * 60 * 60 * 1000);
    const [total, groups, byUser, recentFailures] = await Promise.all([
      prisma.aIRequest.count({ where: { createdAt: { gte: since } } }),
      prisma.aIRequest.groupBy({
        by: ["provider", "model", "status"],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _avg: { responseTimeMs: true },
      }),
      prisma.aIRequest.groupBy({
        by: ["userId"],
        where: { createdAt: { gte: since }, userId: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { userId: "desc" } },
        take: 20,
      }),
      prisma.aIRequest.findMany({
        where: { createdAt: { gte: since }, status: "FAILED" },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, provider: true, model: true, createdAt: true },
      }),
    ]);
    const userIds = byUser.map((item) => item.userId).filter((id): id is string => Boolean(id));
    const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, displayName: true } });
    const names = new Map(users.map((user) => [user.id, user]));
    const usage = summarizeAIUsage(groups.map((item) => ({
      status: item.status,
      count: item._count._all,
      averageResponseTimeMs: item._avg.responseTimeMs,
    })));
    return res.json({
      success: true,
      periodDays: query.data.days,
      ...usage,
      byProviderModel: groups,
      byUser: byUser.map((item) => ({ user: item.userId ? names.get(item.userId) ?? null : null, count: item._count._all })),
      recentFailures,
      tokenUsage: null,
    });
  } catch (error) {
    console.error("Admin AI usage query failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "AI usage information is temporarily unavailable." });
  }
});

router.get("/projects", async (req, res) => {
  const query = z.object({
    search: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).max(100_000).default(0),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid project search filters." });
  const search = query.data.search;
  const where: Prisma.IDEWorkspaceWhereInput = search ? { name: { contains: search, mode: "insensitive" } } : {};
  try {
    const [projects, total] = await Promise.all([
      prisma.iDEWorkspace.findMany({
        where,
        take: query.data.limit,
        skip: query.data.offset,
        orderBy: { updatedAt: "desc" },
        select: {
          id: true, name: true, createdAt: true, updatedAt: true, archivedAt: true,
          owner: { select: { id: true, email: true, displayName: true } },
          repository: { select: { id: true, fullName: true, isPrivate: true, updatedAt: true } },
        },
      }),
      prisma.iDEWorkspace.count({ where }),
    ]);
    return res.json({ success: true, projects, total, limit: query.data.limit, offset: query.data.offset });
  } catch (error) {
    console.error("Admin project query failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Project information is temporarily unavailable." });
  }
});

router.get("/system/health", async (_req, res) => {
  return res.json({ success: true, health: await getPlatformHealth() });
});

export default router;
