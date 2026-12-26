import { prisma } from "../../lib/prisma.js";

export interface CommunityReportInput {
  targetType: "USER" | "POST" | "COMMENT" | "SHOWCASE";
  targetId: string;
  reason: string;
  details?: string;
}

export async function reportCommunityContent(reporterId: string, input: CommunityReportInput) {
  if (input.targetType === "USER" && input.targetId === reporterId) throw new Error("CannotReportSelf");
  return prisma.communityReport.create({
    data: {
      reporterId,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      details: input.details ?? null,
    },
  });
}

export async function listCommunityReports(limit: number, offset: number, status?: "OPEN" | "REVIEWING" | "RESOLVED" | "DISMISSED") {
  const where = status ? { status } : {};
  const [items, total] = await Promise.all([
    prisma.communityReport.findMany({ where, orderBy: { createdAt: "desc" }, take: limit, skip: offset, include: { reporter: { select: { id: true, email: true, displayName: true } }, reviewedBy: { select: { id: true, email: true, displayName: true } } } }),
    prisma.communityReport.count({ where }),
  ]);
  return { reports: items, total };
}

export async function resolveCommunityReport(reportId: string, reviewerId: string, status: "RESOLVED" | "DISMISSED", resolution: string) {
  const report = await prisma.communityReport.findUnique({ where: { id: reportId }, select: { id: true } });
  if (!report) return null;
  return prisma.communityReport.update({
    where: { id: reportId },
    data: { status, resolution, reviewedById: reviewerId, updatedAt: new Date() },
  });
}
