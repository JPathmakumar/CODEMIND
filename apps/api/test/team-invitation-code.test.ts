import assert from "node:assert/strict";
import { test } from "node:test";
import { generateTeamSetupCode, hashTeamSetupCode, verifyTeamSetupCode } from "../src/services/members/member-setup-code.service.js";

test("team setup codes are six digits and are stored only as keyed hashes", () => {
  const previousSecret = process.env.TEAM_INVITATION_CODE_SECRET;
  try {
    process.env.TEAM_INVITATION_CODE_SECRET = "test-team-secret-with-at-least-thirty-two-bytes";
    const code = generateTeamSetupCode();
    assert.match(code, /^\d{6}$/);
    const hash = hashTeamSetupCode(code);
    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.notEqual(hash, code);
    assert.equal(verifyTeamSetupCode(code, hash), true);
    assert.equal(verifyTeamSetupCode("000000", hash), code === "000000");
    assert.equal(verifyTeamSetupCode("12345x", hash), false);
  } finally {
    if (previousSecret === undefined) delete process.env.TEAM_INVITATION_CODE_SECRET;
    else process.env.TEAM_INVITATION_CODE_SECRET = previousSecret;
  }
});

test("team setup-code hashing fails closed without a sufficiently long server secret", () => {
  const previousSecret = process.env.TEAM_INVITATION_CODE_SECRET;
  try {
    process.env.TEAM_INVITATION_CODE_SECRET = "short";
    assert.throws(() => hashTeamSetupCode("123456"), /TEAM_INVITATION_CODE_SECRET/);
  } finally {
    if (previousSecret === undefined) delete process.env.TEAM_INVITATION_CODE_SECRET;
    else process.env.TEAM_INVITATION_CODE_SECRET = previousSecret;
  }
});
