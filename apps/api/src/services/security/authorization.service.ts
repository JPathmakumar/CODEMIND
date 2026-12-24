import type { NextFunction, Request, Response } from "express";
import { isPlatformOwner } from "./account-protection.service.js";

export function requirePlatformSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ success: false, message: "Please sign in to continue." });
  if (req.user.role !== "SUPER_ADMIN") {
    return res.status(403).json({ success: false, message: "Super administrator permission is required." });
  }
  return next();
}

export function isPermanentOwner(actor: { id: string; email: string }) {
  return isPlatformOwner(actor);
}
