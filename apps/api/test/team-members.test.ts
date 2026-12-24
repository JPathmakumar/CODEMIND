import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { test } from "node:test";
import { hashPassword } from "../src/services/password.service.js";

const testDatabaseUrl = process.env.CODEMIND_TEST_DATABASE_URL;

test("official team invitations, activation, isolation, and management authorization", {
  skip: !testDatabaseUrl && "Set CODEMIND_TEST_DATABASE_URL to a dedicated database after applying migrations.",
}, async () => {
  const saved = {
    databaseUrl: process.env.DATABASE_URL,
    ownerId: process.env.PLATFORM_OWNER_USER_ID,
    ownerEmail: process.env.PLATFORM_OWNER_EMAIL,
    codeSecret: process.env.TEAM_INVITATION_CODE_SECRET,
    resendKey: process.env.RESEND_API_KEY,
    emailFrom: process.env.EMAIL_FROM,
    webOrigin: process.env.WEB_ORIGIN,
    mobileOrigin: process.env.MOBILE_ORIGIN,
  };
  const suffix = randomUUID();
  const ownerId = randomUUID();
  const ownerEmail = `team-owner-${suffix}@example.test`;
  const regularUserEmail = `public-${suffix}@example.test`;
  const ownerPassword = "team-owner-test-password";
  const publicPassword = "public-test-password-123";
  const acceptedEmails: string[] = [];
  let prisma: typeof import("../src/lib/prisma.js").prisma | undefined;
  let server: Server | undefined;
  const originalFetch = globalThis.fetch;
  const createdUsers: string[] = [];
  let restoreTrustProxy: (() => void) | undefined;

  try {
    process.env.DATABASE_URL = testDatabaseUrl!;
    process.env.PLATFORM_OWNER_USER_ID = ownerId;
    process.env.PLATFORM_OWNER_EMAIL = ownerEmail;
    process.env.TEAM_INVITATION_CODE_SECRET = "dedicated-test-team-secret-at-least-thirty-two-bytes";
    process.env.RESEND_API_KEY = "test-team-mail-api-key";
    process.env.EMAIL_FROM = "CODEMIND <team@example.test>";
    process.env.WEB_ORIGIN = "http://localhost:5173";
    process.env.MOBILE_ORIGIN = "codemind://app";
    globalThis.fetch = async (input, init) => {
      if (String(input) === "https://api.resend.com/emails") {
        acceptedEmails.push(String(init?.body ?? ""));
        return new Response("{}", { status: 200 });
      }
      return originalFetch(input, init);
    };

    const database = await import("../src/lib/prisma.js");
    prisma = database.prisma;
    const { app } = await import("../src/app.js");
    const { hashToken } = await import("../src/auth.js");
    const { hashTeamSetupCode } = await import("../src/services/members/member-setup-code.service.js");
    const originalTrustProxy = app.get("trust proxy");
    app.set("trust proxy", "loopback");
    restoreTrustProxy = () => app.set("trust proxy", originalTrustProxy);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server!.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}/api`;
    const webHeaders = { "content-type": "application/json", origin: "http://localhost:5173" };
    const mobileHeaders = { "content-type": "application/json", origin: "codemind://app" };
    const request = (path: string, init?: RequestInit) => fetch(`${base}${path}`, {
      ...init,
      headers: { ...webHeaders, ...(init?.headers ?? {}) },
    });

    await prisma.user.create({
      data: { id: ownerId, email: ownerEmail, displayName: "Team Owner", role: "SUPER_ADMIN", status: "ACTIVE", emailVerifiedAt: new Date(), passwordHash: await hashPassword(ownerPassword) },
    });
    const ownerRaw = randomBytes(32).toString("base64url");
    await prisma.session.create({ data: { tokenHash: hashToken(ownerRaw), userId: ownerId, expiresAt: new Date(Date.now() + 60 * 60 * 1000) } });
    const ownerCookie = `codemind_session=${ownerRaw}`;

    const noAuthMembers = await request("/team/members");
    assert.equal(noAuthMembers.status, 401);

    const signup = await request("/auth/register", {
      method: "POST",
      body: JSON.stringify({ displayName: "Public Account", email: regularUserEmail, password: publicPassword }),
    });
    assert.equal(signup.status, 201);
    const publicUser = await prisma.user.findUniqueOrThrow({ where: { email: regularUserEmail } });
    createdUsers.push(publicUser.id);
    assert.equal(publicUser.role, "USER");
    assert.equal(publicUser.emailVerifiedAt, null);
    assert.equal(await prisma.teamMembership.findUnique({ where: { userId: publicUser.id } }), null);
    const publicLogin = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: regularUserEmail, password: publicPassword }),
    });
    assert.equal(publicLogin.status, 403);
    const resendRegistrationToken = await prisma.emailToken.findFirstOrThrow({ where: { userId: publicUser.id } });
    await prisma.emailToken.update({ where: { id: resendRegistrationToken.id }, data: { expiresAt: new Date(Date.now() + 60 * 60 * 1000) } });
    await prisma.user.update({ where: { id: publicUser.id }, data: { emailVerifiedAt: new Date() } });
    const nowPublicLogin = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: regularUserEmail, password: publicPassword }),
    });
    assert.equal(nowPublicLogin.status, 200);
    const ordinarySessionToken = nowPublicLogin.headers.get("set-cookie")?.split(";")[0]?.split("=")[1] ?? "";
    assert.ok(ordinarySessionToken);
    const ordinaryMembers = await request("/team/members", { headers: { cookie: `codemind_session=${ordinarySessionToken}` } });
    assert.equal(ordinaryMembers.status, 403);

    const createInvitation = async (email: string, role: "ADMIN" | "DEVELOPER" | "MODERATOR" | "TEAM_MEMBER" = "DEVELOPER") => {
      const response = await request("/team/invitations", {
        method: "POST",
        headers: { cookie: ownerCookie },
        body: JSON.stringify({ fullName: "Invited Teammate", email, role, currentPassword: ownerPassword }),
      });
      assert.equal(response.status, 201);
      return response.json() as Promise<{ invitation: { id: string; email: string; role: string }; setupCode: string; message: string }>;
    };

    const inviteEmail = `new-member-${suffix}@example.test`;
    const firstInvite = await createInvitation(inviteEmail);
    assert.match(firstInvite.setupCode, /^\d{6}$/);
    assert.match(firstInvite.message, /shown once/i);
    const storedInvite = await prisma.teamInvitation.findUniqueOrThrow({ where: { id: firstInvite.invitation.id } });
    assert.equal(storedInvite.pendingEmail, inviteEmail);
    assert.equal(storedInvite.codeHash, hashTeamSetupCode(firstInvite.setupCode));
    assert.equal(JSON.stringify(acceptedEmails).includes(firstInvite.setupCode), false);
    assert.equal(JSON.stringify(acceptedEmails).includes("code="), false);

    const wrongEmail = await request("/team/accept", {
      method: "POST",
      headers: mobileHeaders,
      body: JSON.stringify({ invitationId: firstInvite.invitation.id, email: `wrong-${suffix}@example.test`, password: "new-team-member-password-123", code: firstInvite.setupCode, client: "mobile" }),
    });
    assert.equal(wrongEmail.status, 400);
    assert.equal((await prisma.teamInvitation.findUniqueOrThrow({ where: { id: firstInvite.invitation.id } })).attempts, 1);
    const wrongSetupCode = String((Number(firstInvite.setupCode) + 1) % 1_000_000).padStart(6, "0");
    const wrongCode = await request("/team/accept", {
      method: "POST",
      headers: mobileHeaders,
      body: JSON.stringify({ invitationId: firstInvite.invitation.id, email: inviteEmail, password: "new-team-member-password-123", code: wrongSetupCode, client: "mobile" }),
    });
    assert.equal(wrongCode.status, 400);
    const accepted = await request("/team/accept", {
      method: "POST",
      headers: mobileHeaders,
      body: JSON.stringify({ invitationId: firstInvite.invitation.id, email: inviteEmail, password: "new-team-member-password-123", code: firstInvite.setupCode, client: "mobile" }),
    });
    assert.equal(accepted.status, 201);
    const acceptedPayload = await accepted.json() as { user: { id: string; email: string; role: string; teamRole: string }; sessionToken: string };
    createdUsers.push(acceptedPayload.user.id);
    assert.equal(acceptedPayload.user.role, "USER");
    assert.equal(acceptedPayload.user.teamRole, "DEVELOPER");
    assert.ok(acceptedPayload.sessionToken);
    const acceptedRecord = await prisma.teamInvitation.findUniqueOrThrow({ where: { id: firstInvite.invitation.id } });
    assert.equal(acceptedRecord.status, "ACCEPTED");
    assert.equal(acceptedRecord.pendingEmail, null);
    const acceptedMember = await prisma.teamMembership.findUniqueOrThrow({ where: { userId: acceptedPayload.user.id } });
    assert.equal(acceptedMember.role, "DEVELOPER");
    const reusedCode = await request("/team/accept", {
      method: "POST",
      headers: mobileHeaders,
      body: JSON.stringify({ invitationId: firstInvite.invitation.id, email: inviteEmail, password: "new-team-member-password-123", code: firstInvite.setupCode, client: "mobile" }),
    });
    assert.equal(reusedCode.status, 400);
    const memberAccess = await request("/team/members", { headers: { cookie: `codemind_session=${acceptedPayload.sessionToken}` } });
    assert.equal(memberAccess.status, 403);

    const replacedInvite = await createInvitation(`replacement-${suffix}@example.test`, "TEAM_MEMBER");
    const replacement = await request(`/team/invitations/${replacedInvite.invitation.id}/replace`, {
      method: "POST",
      headers: { cookie: ownerCookie },
      body: JSON.stringify({ currentPassword: ownerPassword }),
    });
    assert.equal(replacement.status, 201);
    const replacementPayload = await replacement.json() as { invitation: { id: string }; setupCode: string };
    assert.match(replacementPayload.setupCode, /^\d{6}$/);
    assert.equal((await prisma.teamInvitation.findUniqueOrThrow({ where: { id: replacedInvite.invitation.id } })).status, "REPLACED");
    const replacementStored = await prisma.teamInvitation.findUniqueOrThrow({ where: { id: replacementPayload.invitation.id } });
    assert.equal(replacementStored.codeHash, hashTeamSetupCode(replacementPayload.setupCode));
    const acceptedReplacement = await request("/team/accept", {
      method: "POST",
      headers: webHeaders,
      body: JSON.stringify({ invitationId: replacementPayload.invitation.id, email: replacementStored.email, password: "replacement-account-password-123", code: replacementPayload.setupCode }),
    });
    assert.equal(acceptedReplacement.status, 201);
    const replacementUser = await prisma.user.findUniqueOrThrow({ where: { email: replacementStored.email }, select: { id: true } });
    createdUsers.push(replacementUser.id);

    const revokeInvite = await createInvitation(`revoke-${suffix}@example.test`);
    const revoked = await request(`/team/invitations/${revokeInvite.invitation.id}`, {
      method: "DELETE",
      headers: { cookie: ownerCookie },
      body: JSON.stringify({ currentPassword: ownerPassword }),
    });
    assert.equal(revoked.status, 200);
    assert.equal((await prisma.teamInvitation.findUniqueOrThrow({ where: { id: revokeInvite.invitation.id } })).status, "REVOKED");

    const expiredInvite = await createInvitation(`expired-${suffix}@example.test`);
    await prisma.teamInvitation.update({ where: { id: expiredInvite.invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await request("/team/accept", {
      method: "POST",
      headers: mobileHeaders,
      body: JSON.stringify({ invitationId: expiredInvite.invitation.id, email: expiredInvite.invitation.email, password: "expired-account-password-123", code: expiredInvite.setupCode, client: "mobile" }),
    });
    assert.equal(expired.status, 400);
    assert.equal((await prisma.teamInvitation.findUniqueOrThrow({ where: { id: expiredInvite.invitation.id } })).status, "EXPIRED");

    const lockedInvite = await createInvitation(`locked-${suffix}@example.test`);
    const wrongLockedCode = String((Number(lockedInvite.setupCode) + 1) % 1_000_000).padStart(6, "0");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failedAttempt = await fetch(`${base}/team/accept`, {
        method: "POST",
        headers: { ...mobileHeaders, "x-forwarded-for": "198.51.100.71" },
        body: JSON.stringify({ invitationId: lockedInvite.invitation.id, email: lockedInvite.invitation.email, password: "locked-account-password-123", code: wrongLockedCode, client: "mobile" }),
      });
      assert.equal(failedAttempt.status, 400);
    }
    const lockedAttempt = await fetch(`${base}/team/accept`, {
      method: "POST",
      headers: { ...mobileHeaders, "x-forwarded-for": "198.51.100.71" },
      body: JSON.stringify({ invitationId: lockedInvite.invitation.id, email: lockedInvite.invitation.email, password: "locked-account-password-123", code: lockedInvite.setupCode, client: "mobile" }),
    });
    assert.equal(lockedAttempt.status, 400);
    assert.equal((await prisma.teamInvitation.findUniqueOrThrow({ where: { id: lockedInvite.invitation.id } })).attempts, 5);

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const limitedAttempt = await fetch(`${base}/team/accept`, {
        method: "POST",
        headers: { ...mobileHeaders, "x-forwarded-for": "198.51.100.72" },
        body: JSON.stringify({ invitationId: lockedInvite.invitation.id, email: lockedInvite.invitation.email, password: "locked-account-password-123", code: wrongLockedCode, client: "mobile" }),
      });
      assert.equal(limitedAttempt.status, 400);
    }
    const rateLimited = await fetch(`${base}/team/accept`, {
      method: "POST",
      headers: { ...mobileHeaders, "x-forwarded-for": "198.51.100.72" },
      body: JSON.stringify({ invitationId: lockedInvite.invitation.id, email: lockedInvite.invitation.email, password: "locked-account-password-123", code: "123456", client: "mobile" }),
    });
    assert.equal(rateLimited.status, 429);

    const adminInvite = await createInvitation(`team-admin-${suffix}@example.test`, "ADMIN");
    const adminAccept = await request("/team/accept", {
      method: "POST",
      headers: mobileHeaders,
      body: JSON.stringify({ invitationId: adminInvite.invitation.id, email: adminInvite.invitation.email, password: "team-admin-member-password-123", code: adminInvite.setupCode, client: "mobile" }),
    });
    assert.equal(adminAccept.status, 201);
    const adminPayload = await adminAccept.json() as { user: { id: string; teamRole: string }; sessionToken: string };
    createdUsers.push(adminPayload.user.id);
    assert.equal(adminPayload.user.teamRole, "ADMIN");
    const teamAdminToken = adminPayload.sessionToken;
    const teamAdminMembers = await request("/team/members", { headers: { cookie: `codemind_session=${teamAdminToken}` } });
    assert.equal(teamAdminMembers.status, 200);
    const selfRoleChange = await request(`/team/members/${(await prisma.teamMembership.findUniqueOrThrow({ where: { userId: adminPayload.user.id } })).id}`, {
      method: "PATCH",
      headers: { cookie: `codemind_session=${teamAdminToken}` },
      body: JSON.stringify({ role: "DEVELOPER", currentPassword: "team-admin-member-password-123" }),
    });
    assert.equal(selfRoleChange.status, 403);
    const suspended = await request(`/team/members/${(await prisma.teamMembership.findUniqueOrThrow({ where: { userId: adminPayload.user.id } })).id}`, {
      method: "PATCH",
      headers: { cookie: ownerCookie },
      body: JSON.stringify({ status: "SUSPENDED", currentPassword: ownerPassword }),
    });
    assert.equal(suspended.status, 200);
    const suspendedAccess = await request("/team/members", { headers: { cookie: `codemind_session=${teamAdminToken}` } });
    assert.equal(suspendedAccess.status, 403);
    const suspendedLogin = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: adminInvite.invitation.email, password: "team-admin-member-password-123" }),
    });
    assert.equal(suspendedLogin.status, 200);
    const refreshedSuspended = await suspendedLogin.json() as { user: { role: string; teamRole: string | null } };
    assert.equal(refreshedSuspended.user.role, "USER");
    assert.equal(refreshedSuspended.user.teamRole, null);

    const nonOwnerSuperId = randomUUID();
    const nonOwnerSuperToken = randomBytes(32).toString("base64url");
    await prisma.user.create({
      data: { id: nonOwnerSuperId, email: `non-owner-super-${suffix}@example.test`, role: "SUPER_ADMIN", emailVerifiedAt: new Date(), passwordHash: await hashPassword("non-owner-super-password-123") },
    });
    createdUsers.push(nonOwnerSuperId);
    await prisma.session.create({ data: { tokenHash: hashToken(nonOwnerSuperToken), userId: nonOwnerSuperId, expiresAt: new Date(Date.now() + 60 * 60 * 1000) } });
    const grantSuperAdmin = await request(`/admin/users/${publicUser.id}`, {
      method: "PATCH",
      headers: { cookie: `codemind_session=${nonOwnerSuperToken}` },
      body: JSON.stringify({ role: "SUPER_ADMIN", currentPassword: "non-owner-super-password-123" }),
    });
    assert.equal(grantSuperAdmin.status, 403);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: publicUser.id } })).role, "USER");

    const ownerDelete = await request("/settings/account", {
      method: "DELETE",
      headers: { cookie: ownerCookie },
      body: JSON.stringify({ confirmation: "DELETE MY ACCOUNT", password: ownerPassword }),
    });
    assert.equal(ownerDelete.status, 403);
    assert.equal((await prisma.user.findUnique({ where: { id: ownerId } }))?.role, "SUPER_ADMIN");
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (prisma) {
      await prisma.teamInvitation.deleteMany({ where: { email: { contains: suffix } } });
      await prisma.user.deleteMany({ where: { id: { in: [ownerId, ...createdUsers] } } });
      await prisma.$disconnect();
    }
    globalThis.fetch = originalFetch;
    restoreTrustProxy?.();
    for (const [key, value] of Object.entries({
      DATABASE_URL: saved.databaseUrl,
      PLATFORM_OWNER_USER_ID: saved.ownerId,
      PLATFORM_OWNER_EMAIL: saved.ownerEmail,
      TEAM_INVITATION_CODE_SECRET: saved.codeSecret,
      RESEND_API_KEY: saved.resendKey,
      EMAIL_FROM: saved.emailFrom,
      WEB_ORIGIN: saved.webOrigin,
      MOBILE_ORIGIN: saved.mobileOrigin,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
