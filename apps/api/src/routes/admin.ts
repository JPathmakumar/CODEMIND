import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { verifyPassword } from "../services/password.service.js";
import { isPlatformOwner } from "../services/platform-owner.js";
import { prisma } from "../lib/prisma.js";
import { createRateLimiter } from "../middleware/rate-limit.js";

const router = Router();
const idleMinutes = (() => {
  const configured = Number(process.env.SESSION_IDLE_TIMEOUT_MINUTES);
  return Number.isInteger(configured) && configured >= 5 && configured <= 240 ? configured : 30;
})();
const idleCutoff = () => new Date(Date.now() - idleMinutes * 60 * 1000);
const limitAdminWrites = createRateLimiter("admin-write", 60 * 1000, 10);
const ownerActiveSessionWhere = (now: Date) => ({
  revokedAt: null,
  expiresAt: { gt: now },
  lastActivityAt: { gt: idleCutoff() },
  user: { status: "ACTIVE" as const },
});

router.use((req, res, next) => {
  if (!req.user) return res.status(401).json({ success: false, message: "Please sign in to continue." });
  if (req.user.role !== "SUPER_ADMIN") return res.status(403).json({ success: false, message: "Super administrator permission is required." });
  return next();
});

async function reauthenticate(userId: string, password: string) {
  const admin = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  return Boolean(admin?.passwordHash && await verifyPassword(password, admin.passwordHash));
}

function auditIp(req: import("express").Request) {
  return req.ip?.slice(0, 64) ?? null;
}

router.get("/overview", async (_req, res) => {
  try {
    const now = new Date();
    const day = new Date(now); day.setHours(0, 0, 0, 0);
    const week = new Date(now); week.setHours(0, 0, 0, 0); week.setDate(week.getDate() - ((week.getDay() + 6) % 7));
    const month = new Date(now); month.setDate(1); month.setHours(0, 0, 0, 0);
    const [users, sessions, today, weekUsers, monthUsers, projects, activeProjects, aiRequests, recentAudit] = await Promise.all([
      prisma.user.count(),
      prisma.session.count({ where: ownerActiveSessionWhere(now) }),
      prisma.user.count({ where: { createdAt: { gte: day } } }),
      prisma.user.count({ where: { createdAt: { gte: week } } }),
      prisma.user.count({ where: { createdAt: { gte: month } } }),
      prisma.iDEWorkspace.count(),
      prisma.iDEWorkspace.count({ where: { archivedAt: null } }),
      prisma.aIRequest.count(),
      prisma.auditEvent.findMany({
        take: 10,
        orderBy: { createdAt: "desc" },
        select: { id: true, action: true, outcome: true, createdAt: true, actor: { select: { email: true } }, target: { select: { email: true } } },
      }),
    ]);
    let databaseResponseTimeMs: number | null = null;
    try {
      const databaseStarted = Date.now();
      await prisma.$queryRaw`SELECT 1`;
      databaseResponseTimeMs = Date.now() - databaseStarted;
    } catch { /* The explicit unavailable state is returned below. */ }
    return res.json({
      success: true,
      overview: {
        registeredUsers: users,
        activeSessions: sessions,
        newUsers: { today, week: weekUsers, month: monthUsers },
        projects: { total: projects, active: activeProjects },
        aiRequests,
        nexusUsage: aiRequests,
        apiRequestVolume: null,
        uptimeSeconds: Math.floor(process.uptime()),
        health: { api: "operational", database: databaseResponseTimeMs === null ? "unavailable" : "connected", databaseResponseTimeMs },
        recentAdministratorActivity: recentAudit,
      },
    });
  } catch (error) {
    console.error("Admin overview query failed:", error instanceof Error ? error.name : "UnknownError");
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
    const target = await prisma.session.findUnique({ where: { id: params.data.id }, select: { id: true, userId: true, revokedAt: true } });
    if (!target || target.revokedAt) return res.status(404).json({ success: false, message: "Active session not found." });
    await prisma.$transaction([
      prisma.session.update({ where: { id: target.id }, data: { revokedAt: new Date() } }),
      prisma.auditEvent.create({ data: { actorUserId: actorId, targetUserId: target.userId, action: "admin.session_revoked", outcome: "success", metadata: { sessionId: target.id }, ipAddress: auditIp(req) } }),
    ]);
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
    const target = await prisma.user.findUnique({ where: { id: params.data.id }, select: { id: true } });
    if (!target) return res.status(404).json({ success: false, message: "User not found." });
    const now = new Date();
    const [result] = await prisma.$transaction([
      prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: now } }),
      prisma.auditEvent.create({ data: { actorUserId: actorId, targetUserId: target.id, action: "admin.sessions_revoked", outcome: "success", ipAddress: auditIp(req) } }),
    ]);
    return res.json({ success: true, revokedSessions: result.count });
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
    const target = await prisma.user.findUnique({ where: { id: params.data.id }, select: { id: true, email: true, role: true, status: true } });
    if (!target) return res.status(404).json({ success: false, message: "User not found." });
    const protectedOwner = isPlatformOwner(target);
    const changesSuperAdminAccess = body.data.role !== undefined &&
      ((body.data.role === "SUPER_ADMIN") !== (target.role === "SUPER_ADMIN"));
    if (changesSuperAdminAccess) {
      const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true, email: true } });
      if (!actor || !isPlatformOwner(actor)) {
        return res.status(403).json({ success: false, message: "Only the permanent platform owner can grant or revoke SUPER_ADMIN access." });
      }
    }
    if (target.id === actorId && ((body.data.role && body.data.role !== "SUPER_ADMIN") || body.data.status === "SUSPENDED")) {
      return res.status(403).json({ success: false, message: "You cannot remove your own super administrator access or suspend your own account." });
    }
    if (protectedOwner && ((body.data.role && body.data.role !== "SUPER_ADMIN") || body.data.status === "SUSPENDED")) {
      return res.status(403).json({ success: false, message: "The platform owner account cannot be demoted or suspended." });
    }
    const data = {
      ...(body.data.role ? { role: body.data.role } : {}),
      ...(body.data.status ? { status: body.data.status } : {}),
    };
    const updated = await prisma.$transaction(async (transaction) => {
      const user = await transaction.user.update({
        where: { id: target.id },
        data: { ...data, ...(body.data.status === "SUSPENDED" ? {} : {}) },
        select: { id: true, email: true, role: true, status: true },
      });
      if (body.data.status === "SUSPENDED") {
        await transaction.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await transaction.auditEvent.create({
        data: { actorUserId: actorId, targetUserId: target.id, action: "admin.user_updated", outcome: "success", metadata: { previousRole: target.role, previousStatus: target.status, ...data }, ipAddress: auditIp(req) },
      });
      return user;
    });
    return res.json({ success: true, user: updated });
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
    const totalSuccess = groups.filter((item) => item.status === "SUCCESS").reduce((sum, item) => sum + item._count._all, 0);
    const countWithLatency = groups.reduce((sum, item) => sum + item._count._all, 0);
    const averageResponseTimeMs = countWithLatency
      ? Math.round(groups.reduce((sum, item) => sum + (item._avg.responseTimeMs ?? 0) * item._count._all, 0) / countWithLatency)
      : null;
    return res.json({
      success: true,
      periodDays: query.data.days,
      total,
      successful: totalSuccess,
      failed: total - totalSuccess,
      averageResponseTimeMs,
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
  const startedAt = Date.now();
  let database: { status: "connected"; responseTimeMs: number } | { status: "unavailable"; responseTimeMs: null } = {
    status: "unavailable", responseTimeMs: null,
  };
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = { status: "connected", responseTimeMs: Date.now() - startedAt };
  } catch { /* The health payload reports this dependency as unavailable. */ }
  const provider = (process.env.AI_PROVIDER || "ollama").toLowerCase();
  let ollama: "available" | "unavailable" | "not_configured" = "not_configured";
  if (process.env.OLLAMA_BASE_URL) {
    try {
      const base = process.env.OLLAMA_BASE_URL.replace(/\/$/, "");
      const response = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2000) });
      ollama = response.ok ? "available" : "unavailable";
    } catch { ollama = "unavailable"; }
  }
  return res.json({
    success: true,
    health: {
      api: "operational",
      database,
      aiProviders: {
        configuredDefault: provider,
        ollama,
        gemini: process.env.GEMINI_API_KEY ? "configured" : "not_configured",
      },
      applicationUptimeSeconds: Math.floor(process.uptime()),
      processMemoryBytes: process.memoryUsage().rss,
      webApplication: "not_measured_by_api",
      mobileNetworkReachability: "not_measured_by_api",
      backgroundJobs: "not_configured",
      apiRequestVolume: null,
    },
  });
});

export default router;
