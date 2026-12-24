import { prisma } from "../../lib/prisma.js";

export type DatabaseHealth =
  | { status: "connected"; responseTimeMs: number }
  | { status: "unavailable"; responseTimeMs: null };

export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: "connected", responseTimeMs: Date.now() - startedAt };
  } catch {
    return { status: "unavailable", responseTimeMs: null };
  }
}
