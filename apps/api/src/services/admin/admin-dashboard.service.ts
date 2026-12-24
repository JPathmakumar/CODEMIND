import { prisma } from "../../lib/prisma.js";
import { checkDatabaseHealth } from "../health/database-health.service.js";
import { readIntegerConfig } from "../shared/configuration.service.js";

export async function getAdminDashboardOverview() {
  const now = new Date();
  const day = new Date(now); day.setHours(0, 0, 0, 0);
  const week = new Date(now); week.setHours(0, 0, 0, 0); week.setDate(week.getDate() - ((week.getDay() + 6) % 7));
  const month = new Date(now); month.setDate(1); month.setHours(0, 0, 0, 0);
  const idleMinutes = readIntegerConfig("SESSION_IDLE_TIMEOUT_MINUTES", 30, 5, 240);
  const [users, sessions, today, weekUsers, monthUsers, projects, activeProjects, aiRequests, recentAudit, database] = await Promise.all([
    prisma.user.count(),
    prisma.session.count({
      where: {
        revokedAt: null,
        expiresAt: { gt: now },
        lastActivityAt: { gt: new Date(now.getTime() - idleMinutes * 60 * 1000) },
        user: { status: "ACTIVE" },
      },
    }),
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
    checkDatabaseHealth(),
  ]);
  return {
    registeredUsers: users,
    activeSessions: sessions,
    newUsers: { today, week: weekUsers, month: monthUsers },
    projects: { total: projects, active: activeProjects },
    aiRequests,
    nexusUsage: aiRequests,
    apiRequestVolume: null,
    uptimeSeconds: Math.floor(process.uptime()),
    health: { api: "operational", database: database.status, databaseResponseTimeMs: database.responseTimeMs },
    recentAdministratorActivity: recentAudit,
  };
}
