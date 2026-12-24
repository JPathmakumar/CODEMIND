import type { NextFunction, Request, Response } from "express";
import { authenticateSession, hashToken, sessionCookie, SESSION_COOKIE } from "./services/auth/session.service.js";

declare global {
  namespace Express {
    interface User { id: string; email: string; role: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER" }
    interface Request { user?: User; authSessionId?: string }
  }
}

export { hashToken, sessionCookie, SESSION_COOKIE };
export const authenticate = authenticateSession;

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ success: false, message: "Please sign in to continue." });
  return next();
}

export const ownerId = (req: Request) => {
  if (!req.user) throw new Error("Authenticated user is missing.");
  return req.user.id;
};
