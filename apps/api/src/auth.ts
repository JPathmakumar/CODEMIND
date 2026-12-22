import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "./lib/prisma.js";
import { sessionTokenFromHeaders } from "./utils/session-token.js";

declare global {
  namespace Express {
    interface User { id: string; email: string; role: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER" }
    interface Request { user?: User; authSessionId?: string }
  }
}

export const SESSION_COOKIE = "codemind_session";
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const configuredIdleMinutes = Number(process.env.SESSION_IDLE_TIMEOUT_MINUTES);
const SESSION_IDLE_MS = Number.isInteger(configuredIdleMinutes) && configuredIdleMinutes >= 5 && configuredIdleMinutes <= 240
  ? configuredIdleMinutes * 60 * 1000
  : 30 * 60 * 1000;
const ACTIVITY_WRITE_INTERVAL_MS = 60 * 1000;

export function sessionCookie(value: string, maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === "production";
  const sameSite = secure ? "None" : "Lax";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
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
  } catch (error) { return next(error); }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ success: false, message: "Please sign in to continue." });
  return next();
}

export const ownerId = (req: Request) => {
  if (!req.user) throw new Error("Authenticated user is missing.");
  return req.user.id;
};
