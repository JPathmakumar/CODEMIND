import { prisma } from "../../lib/prisma.js";

export interface AuditEventInput {
  actorUserId?: string | null;
  targetUserId?: string | null;
  action: string;
  outcome: "success" | "failure";
  metadata?: Record<string, string | number | boolean | null>;
  ipAddress?: string | null;
}

export async function writeAuditEvent(event: AuditEventInput) {
  return prisma.auditEvent.create({
    data: {
      actorUserId: event.actorUserId ?? null,
      targetUserId: event.targetUserId ?? null,
      action: event.action,
      outcome: event.outcome,
      ...(event.metadata ? { metadata: event.metadata } : {}),
      ipAddress: event.ipAddress?.slice(0, 64) ?? null,
    },
  });
}
