import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_SUPABASE_STORAGE_FILE_BYTES,
  validateSupabaseObjectPath,
  validateSupabaseUpload,
} from "../src/services/supabase/supabase-storage.service.js";
import { SupabaseServiceError } from "../src/services/supabase/supabase-client.service.js";

const testUserId = "60b2407e-7815-4222-8ed3-e421ad4f14fb";
const pngHeaderBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]).toString("base64");

test("Supabase private upload accepts a valid image and generates a user-scoped path", () => {
  const upload = validateSupabaseUpload(testUserId, "profile", "image/png", pngHeaderBase64);
  assert.match(upload.objectPath, new RegExp(`^users/${testUserId}/profile/[0-9a-f-]+\\.png$`));
  assert.equal(upload.bytes.length, 9);
});

test("Supabase private upload rejects a mismatched type and oversized files", () => {
  assert.throws(
    () => validateSupabaseUpload(testUserId, "profile", "image/png", Buffer.from("not png").toString("base64")),
    (error: unknown) => error instanceof SupabaseServiceError && error.status === 415,
  );
  const oversizedPng = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.alloc(MAX_SUPABASE_STORAGE_FILE_BYTES),
  ]).toString("base64");
  assert.throws(
    () => validateSupabaseUpload(testUserId, "profile", "image/png", oversizedPng),
    (error: unknown) => error instanceof SupabaseServiceError && error.status === 413,
  );
});

test("Supabase private upload rejects non-image attachments in image-only scopes", () => {
  assert.throws(
    () => validateSupabaseUpload(testUserId, "showcase", "application/pdf", Buffer.from("%PDF-1.7").toString("base64")),
    (error: unknown) => error instanceof SupabaseServiceError && error.status === 415,
  );
});

test("Supabase private file operations reject another user's path and traversal", () => {
  assert.throws(
    () => validateSupabaseObjectPath(testUserId, "users/another-user/profile/60b2407e-7815-4222-8ed3-e421ad4f14fb.png"),
    (error: unknown) => error instanceof SupabaseServiceError && error.status === 404,
  );
  assert.throws(
    () => validateSupabaseObjectPath(testUserId, `users/${testUserId}/profile/../private.png`),
    (error: unknown) => error instanceof SupabaseServiceError && error.status === 404,
  );
});
