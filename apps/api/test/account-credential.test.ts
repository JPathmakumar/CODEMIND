import { test } from "node:test";
import assert from "node:assert/strict";
import { decryptAccountCredential, encryptAccountCredential } from "../src/services/account-credential.service.js";

test("per-account AI credentials are encrypted and authenticated", () => {
  const previous = process.env.ACCOUNT_CREDENTIAL_ENCRYPTION_KEY;
  process.env.ACCOUNT_CREDENTIAL_ENCRYPTION_KEY = "test-account-credential-key-with-at-least-32-bytes";
  try {
    const apiKey = "test-google-api-key-that-must-never-be-returned";
    const encrypted = encryptAccountCredential(apiKey);
    assert.notEqual(encrypted.ciphertext, Buffer.from(apiKey).toString("base64url"));
    assert.equal(decryptAccountCredential(encrypted), apiKey);
    assert.throws(() => decryptAccountCredential({ ...encrypted, ciphertext: "tampered" }));
  } finally {
    if (previous === undefined) delete process.env.ACCOUNT_CREDENTIAL_ENCRYPTION_KEY;
    else process.env.ACCOUNT_CREDENTIAL_ENCRYPTION_KEY = previous;
  }
});

test("per-account credential encryption fails closed when no server key is configured", () => {
  const previous = process.env.ACCOUNT_CREDENTIAL_ENCRYPTION_KEY;
  delete process.env.ACCOUNT_CREDENTIAL_ENCRYPTION_KEY;
  try {
    assert.throws(() => encryptAccountCredential("any-secret"), /ACCOUNT_CREDENTIAL_ENCRYPTION_KEY/);
  } finally {
    if (previous !== undefined) process.env.ACCOUNT_CREDENTIAL_ENCRYPTION_KEY = previous;
  }
});
