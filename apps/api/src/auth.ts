import { createHash } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { prisma } from "./lib/prisma.js";

declare global {
  namespace Express {
    interface User { id: string; email: string }
    interface Request { user?: User }
  }
}

export const SESSION_COOKIE = "codemind_session";
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function cookies(header = "") {
  return Object.fromEntries(header.split(";").map((part) => {
    const index = part.indexOf("=");
    return index < 0 ? ["", ""] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
  }).filter(([key]) => key));
}

export function sessionCookie(value: string, maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === "production";
  const sameSite = secure ? "None" : "Lax";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = cookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token || token.length > 256) return next();
    const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (!session) return next();
    if (session.expiresAt <= new Date()) {
      await prisma.session.delete({ where: { id: session.id } });
      return next();
    }
    req.user = { id: session.user.id, email: session.user.email };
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
