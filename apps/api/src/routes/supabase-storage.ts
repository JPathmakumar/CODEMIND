import { Router } from "express";
import { z } from "zod";
import { ownerId, requireAuth } from "../auth.js";
import { createRateLimiter } from "../services/security/rate-limit.service.js";
import {
  createSupabasePrivateSignedUrl,
  deleteSupabasePrivateFile,
  uploadSupabasePrivateFile,
} from "../services/supabase/supabase-storage.service.js";
import { SupabaseServiceError } from "../services/supabase/supabase-client.service.js";

const router = Router();
const writeLimiter = createRateLimiter("supabase-storage-write", 60 * 1000, 20);
const uploadSchema = z.object({
  kind: z.enum(["profile", "showcase", "attachment"]),
  contentType: z.string().trim().max(100),
  dataBase64: z.string().min(1).max(700_000),
}).strict();
const objectPathSchema = z.object({ objectPath: z.string().min(1).max(512) }).strict();

router.use(requireAuth);

router.post("/upload", writeLimiter, async (req, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid file upload." });
  try {
    const result = await uploadSupabasePrivateFile(
      ownerId(req),
      parsed.data.kind,
      parsed.data.contentType,
      parsed.data.dataBase64,
    );
    return res.status(201).json({ success: true, ...result });
  } catch (error) {
    if (error instanceof SupabaseServiceError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    return res.status(503).json({ success: false, message: "Supabase Storage is temporarily unavailable." });
  }
});

router.post("/signed-url", writeLimiter, async (req, res) => {
  const parsed = objectPathSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid file reference." });
  try {
    const signedUrl = await createSupabasePrivateSignedUrl(ownerId(req), parsed.data.objectPath);
    return res.json({ success: true, signedUrl, expiresInSeconds: 600 });
  } catch (error) {
    if (error instanceof SupabaseServiceError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    return res.status(503).json({ success: false, message: "Supabase Storage is temporarily unavailable." });
  }
});

router.delete("/", writeLimiter, async (req, res) => {
  const parsed = objectPathSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid file reference." });
  try {
    await deleteSupabasePrivateFile(ownerId(req), parsed.data.objectPath);
    return res.json({ success: true });
  } catch (error) {
    if (error instanceof SupabaseServiceError) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    return res.status(503).json({ success: false, message: "Supabase Storage is temporarily unavailable." });
  }
});

export default router;
