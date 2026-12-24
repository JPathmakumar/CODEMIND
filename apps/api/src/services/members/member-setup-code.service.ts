import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

const CODE_PATTERN = /^\d{6}$/;

export function generateTeamSetupCode() {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function hashTeamSetupCode(code: string) {
  const secret = process.env.TEAM_INVITATION_CODE_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("TEAM_INVITATION_CODE_SECRET must contain at least 32 bytes.");
  }
  if (!CODE_PATTERN.test(code)) throw new Error("Team setup code must contain exactly six digits.");
  return createHmac("sha256", secret).update(code).digest("hex");
}

export function verifyTeamSetupCode(code: string, expectedHash: string) {
  if (!CODE_PATTERN.test(code)) return false;
  const actual = Buffer.from(hashTeamSetupCode(code), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
