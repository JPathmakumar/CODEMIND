import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { sessionTokenFromHeaders } from "../../utils/session-token.js";
import { readIntegerConfig } from "../shared/configuration.service.js";

export const SESSION_COOKIE = "codemind_session";
export const SESSION_IDLE_MS = readIntegerConfig("SESSION_IDLE_TIMEOUT_MINUTES", 30, 5, 240) * 60 * 1000;
export const ACTIVITY_WRITE_INTERVAL_MS = 60 * 1000;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function sessionCookie(value: string, maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === "production";
  const sameSite = secure ? "None" : "Lax";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export async function authenticateSession(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = sessionTokenFromHeaders(req.headers.cookie, req.headers.authorization);
    if (!token || token.length > 256) return next();
    const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!session) return next();
    const now = new Date();
    const idleExpired = now.getTime() - session.lastActivityAt.getTime() >= SESSION_IDLE_MS;
    if (session.expiresAt <= now || session.revokedAt || session.user.status !== "ACTIVE" || idleExpired) {
      if (!session.revokedAt && (session.user.status !== "ACTIVE" || idleExpired)) {
        await prisma.session.update({ where: { id: session.id }, data: { revokedAt: now } });
      }
      return next();
    }
    if (now.getTime() - session.lastActivityAt.getTime() >= ACTIVITY_WRITE_INTERVAL_MS) {
      await prisma.session.update({ where: { id: session.id }, data: { lastActivityAt: now } });
    }
    req.authSessionId = session.id;
    req.user = { id: session.user.id, email: session.user.email, role: session.user.role };
    return next();
  } catch (error) {
    return next(error);
  }
}
