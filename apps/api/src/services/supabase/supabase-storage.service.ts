import { randomUUID } from "node:crypto";
import { createSupabaseStorageAdminClient, SupabaseServiceError } from "./supabase-client.service.js";

export const MAX_SUPABASE_STORAGE_FILE_BYTES = 512 * 1024;

function storageBucket() {
  return process.env.SUPABASE_STORAGE_BUCKET?.trim() || "codemind-private";
}

export type SupabaseUploadKind = "profile" | "showcase" | "attachment";

const formats: Record<SupabaseUploadKind, Record<string, { extension: string; signature: (bytes: Buffer) => boolean }>> = {
  profile: {
    "image/jpeg": { extension: "jpg", signature: (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
    "image/png": { extension: "png", signature: (bytes) => bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
    "image/webp": { extension: "webp", signature: (bytes) => bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" },
  },
  showcase: {
    "image/jpeg": { extension: "jpg", signature: (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
    "image/png": { extension: "png", signature: (bytes) => bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
    "image/webp": { extension: "webp", signature: (bytes) => bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" },
  },
  attachment: {
    "image/jpeg": { extension: "jpg", signature: (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
    "image/png": { extension: "png", signature: (bytes) => bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
    "image/webp": { extension: "webp", signature: (bytes) => bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" },
    "application/pdf": { extension: "pdf", signature: (bytes) => bytes.subarray(0, 5).toString("ascii") === "%PDF-" },
  },
};

export function validateSupabaseObjectPath(userId: string, objectPath: string) {
  const prefix = `users/${userId}/`;
  const segments = objectPath.split("/");
  if (!objectPath.startsWith(prefix) || objectPath.length > 512 ||
    segments.some((segment) => !segment || segment === "." || segment === ".." || segment.includes("\\")) ||
    !/^users\/[^/]+\/(profile|showcase|attachment)\/[0-9a-f-]{36}\.[a-z0-9]+$/i.test(objectPath)) {
    throw new SupabaseServiceError("INVALID_STORAGE_PATH", "The requested storage object is invalid or not owned by this account.", 404);
  }
  return objectPath;
}

export function validateSupabaseUpload(userId: string, kind: SupabaseUploadKind, contentType: string, encodedData: string) {
  const format = formats[kind][contentType];
  if (!format) throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "This file type is not supported for the selected upload.", 415);
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encodedData)) {
    throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "The uploaded file data is invalid.", 400);
  }
  const bytes = Buffer.from(encodedData, "base64");
  if (bytes.length === 0 || bytes.length > MAX_SUPABASE_STORAGE_FILE_BYTES) {
    throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "The file must be at most 512 KiB.", 413);
  }
  if (!format.signature(bytes)) {
    throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "The file content does not match its declared type.", 415);
  }
  return { bytes, objectPath: `users/${userId}/${kind}/${randomUUID()}.${format.extension}` };
}

export async function uploadSupabasePrivateFile(userId: string, kind: SupabaseUploadKind, contentType: string, encodedData: string) {
  const { bytes, objectPath } = validateSupabaseUpload(userId, kind, contentType, encodedData);
  const client = createSupabaseStorageAdminClient();
  const bucket = storageBucket();
  const { error } = await client.storage.from(bucket).upload(objectPath, bytes, {
    contentType,
    cacheControl: "3600",
    upsert: false,
  });
  if (error) throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "Supabase Storage could not accept the upload.");
  let signedUrl: string;
  try {
    signedUrl = await createSupabasePrivateSignedUrl(userId, objectPath);
  } catch (error) {
    const { error: cleanupError } = await client.storage.from(bucket).remove([objectPath]);
    if (cleanupError) {
      throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "The upload succeeded, but its private file link could not be created or cleaned up.");
    }
    throw error;
  }
  return { objectPath, signedUrl, expiresInSeconds: 600, bucket };
}

export async function createSupabasePrivateSignedUrl(userId: string, objectPath: string) {
  const ownedPath = validateSupabaseObjectPath(userId, objectPath);
  const client = createSupabaseStorageAdminClient();
  const { data, error } = await client.storage.from(storageBucket()).createSignedUrl(ownedPath, 600);
  if (error || !data?.signedUrl) {
    throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "A private file link could not be created.", 404);
  }
  return data.signedUrl;
}

export async function deleteSupabasePrivateFile(userId: string, objectPath: string) {
  const ownedPath = validateSupabaseObjectPath(userId, objectPath);
  const client = createSupabaseStorageAdminClient();
  const { error } = await client.storage.from(storageBucket()).remove([ownedPath]);
  if (error) throw new SupabaseServiceError("STORAGE_OPERATION_FAILED", "The private file could not be deleted.");
}
