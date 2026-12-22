import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "../src/services/password.service.js";

test("password hashes use unique salts and verify without storing plaintext", async () => {
  const password = "a sufficiently long test password";
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.match(first, /^scrypt:[a-f0-9]+:[a-f0-9]+$/);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword("incorrect password", first), false);
});

const testDatabaseUrl = process.env.CODEMIND_TEST_DATABASE_URL;
test("sessions enforce authentication and isolate repositories, files, and NEXUS history by user", {
  skip: !testDatabaseUrl && "Set CODEMIND_TEST_DATABASE_URL to a dedicated migrated test database.",
}, async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = testDatabaseUrl!;
  const { prisma } = await import("../src/lib/prisma.js");
  const { app } = await import("../src/app.js");
  const { hashToken } = await import("../src/auth.js");
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api`;
  const suffix = randomUUID();
  const userA = { id: randomUUID(), email: `a-${suffix}@example.test`, password: "user-a-long-password" };
  const userB = { id: randomUUID(), email: `b-${suffix}@example.test`, password: "user-b-long-password" };
  const repoA = randomUUID();
  const repoB = randomUUID();
  const conversationA = randomUUID();
  const conversationB = randomUUID();
  const originalFetch = globalThis.fetch;
  const previousResendKey = process.env.RESEND_API_KEY;
  const previousEmailFrom = process.env.EMAIL_FROM;
  const previousAuthEmailFrom = process.env.AUTH_EMAIL_FROM;
  let deliveredText = "";
  let cookieA = "";
  let failedUserId: string | undefined;
  let rejectEmail = false;
  try {
    process.env.RESEND_API_KEY = "test-key-not-a-real-credential";
    process.env.EMAIL_FROM = "CODEMIND <test@example.test>";
    globalThis.fetch = async (input, init) => {
      if (String(input) === "https://api.resend.com/emails") {
        deliveredText = String(init?.body ?? "");
        return new Response("{}", { status: rejectEmail ? 422 : 200 });
      }
      return originalFetch(input, init);
    };
    const registration = await fetch(`${base}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "User A", email: userA.email, password: userA.password }) });
    assert.equal(registration.status, 201);
    assert.match(deliveredText, /verify-email\?token=/);
    const verificationToken = /verify-email\?token=([A-Za-z0-9_-]+)/.exec(deliveredText)?.[1];
    assert.ok(verificationToken);
    const registrationUser = await prisma.user.findUniqueOrThrow({ where: { email: userA.email } });
    userA.id = registrationUser.id;
    const storedVerification = await prisma.emailToken.findFirstOrThrow({ where: { userId: userA.id, purpose: "VERIFY_EMAIL" } });
    assert.notEqual(storedVerification.tokenHash, verificationToken);
    assert.ok(storedVerification.expiresAt > new Date());

    rejectEmail = true;
    const failedRegistration = await fetch(`${base}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Email Failure", email: `failed-${suffix}@example.test`, password: userA.password }) });
    assert.equal(failedRegistration.status, 503);
    const failedPayload = await failedRegistration.json() as { code?: string; message?: string };
    assert.equal(failedPayload.code, "ACCOUNT_CREATED_EMAIL_FAILED");
    assert.match(failedPayload.message ?? "", /could not send/i);
    assert.doesNotMatch(failedPayload.message ?? "", /check your email/i);
    const failedUser = await prisma.user.findUniqueOrThrow({ where: { email: `failed-${suffix}@example.test` } });
    failedUserId = failedUser.id;
    assert.equal(await prisma.emailToken.count({ where: { userId: failedUser.id } }), 0);
    rejectEmail = false;

    const duplicateRegistration = await fetch(`${base}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "User A", email: userA.email.toUpperCase(), password: userA.password }) });
    assert.equal(duplicateRegistration.status, 409);
    const invalidRegistration = await fetch(`${base}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `invalid-${suffix}@example.test`, password: "short" }) });
    assert.equal(invalidRegistration.status, 400);
    const verification = await fetch(`${base}/auth/verify-email`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: verificationToken }) });
    assert.equal(verification.status, 200);
    const verificationCookie = verification.headers.get("set-cookie")?.split(";")[0];
    assert.match(verificationCookie ?? "", /^codemind_session=/);
    assert.equal((await fetch(`${base}/auth/me`, { headers: { cookie: verificationCookie! } })).status, 200);
    const reusedVerification = await fetch(`${base}/auth/verify-email`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: verificationToken }) });
    assert.equal(reusedVerification.status, 400);
    const registeredUser = await prisma.user.findUniqueOrThrow({ where: { id: userA.id } });
    assert.ok(registeredUser.emailVerifiedAt);
    await prisma.user.create({ data: { id: userB.id, email: userB.email, passwordHash: await hashPassword(userB.password), emailVerifiedAt: new Date() } });
    await prisma.repository.createMany({ data: [
      { id: repoA, ownerId: userA.id, githubId: BigInt(Date.now()), name: "a", fullName: "test/a", url: `https://github.com/test/a-${suffix}`, defaultBranch: "main" },
      { id: repoB, ownerId: userB.id, githubId: BigInt(Date.now() + 1), name: "b", fullName: "test/b", url: `https://github.com/test/b-${suffix}`, defaultBranch: "main" },
    ] });
    await prisma.conversation.createMany({ data: [
      { id: conversationA, ownerId: userA.id, title: "private A", repositoryId: repoA },
      { id: conversationB, ownerId: userB.id, title: "private B", repositoryId: repoB },
    ] });

    const unauthenticated = await fetch(`${base}/repositories`);
    assert.equal(unauthenticated.status, 401);
    await prisma.user.update({ where: { id: userB.id }, data: { emailVerifiedAt: null } });
    const unverifiedLogin = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: userB.email, password: userB.password }) });
    assert.equal(unverifiedLogin.status, 403);
    deliveredText = "";
    const resend = await fetch(`${base}/auth/resend-verification`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: userB.email, client: "mobile" }) });
    assert.equal(resend.status, 200);
    const resendDelivery = deliveredText;
    assert.match(resendDelivery, /codemind:\/\/\/verify-email\?token=/);
    const resentToken = /verify-email\?token=([A-Za-z0-9_-]+)/.exec(resendDelivery)?.[1];
    assert.ok(resentToken);
    const storedResend = await prisma.emailToken.findFirstOrThrow({ where: { userId: userB.id, purpose: "VERIFY_EMAIL" } });
    assert.notEqual(storedResend.tokenHash, resentToken);
    const throttledResend = await fetch(`${base}/auth/resend-verification`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: userB.email, client: "mobile" }) });
    assert.equal(throttledResend.status, 200);
    assert.equal(deliveredText, resendDelivery);

    const login = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: userA.email, password: userA.password }) });
    assert.equal(login.status, 200);
    cookieA = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    assert.match(cookieA, /^codemind_session=/);
    assert.match(login.headers.get("set-cookie") ?? "", /HttpOnly/i);
    const apiFetch = (url: string, init?: RequestInit) => fetch(url, { ...init, headers: { cookie: cookieA, ...init?.headers } });
    const nativeLogin = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: userA.email, password: userA.password, client: "mobile" }),
    });
    assert.equal(nativeLogin.status, 200);
    assert.equal(nativeLogin.headers.get("set-cookie"), null);
    const nativeSessionToken = (await nativeLogin.json() as { sessionToken?: string }).sessionToken;
    assert.ok(nativeSessionToken);
    const nativeMe = await fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${nativeSessionToken}` } });
    assert.equal(nativeMe.status, 200);
    const nativeLogout = await fetch(`${base}/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${nativeSessionToken}` },
    });
    assert.equal(nativeLogout.status, 200);
    assert.equal((await fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${nativeSessionToken}` } })).status, 401);

    const repositories = await apiFetch(`${base}/repositories`);
    const repositoryPayload = await repositories.json() as { repositories: Array<{ id: string }> };
    assert.deepEqual(repositoryPayload.repositories.map((item) => item.id), [repoA]);
    assert.equal((await apiFetch(`${base}/files/${repoB}`)).status, 404);
    assert.equal((await apiFetch(`${base}/assistant/conversations/${conversationB}`)).status, 404);
    const history = await apiFetch(`${base}/assistant/conversations`);
    const historyPayload = await history.json() as { conversations: Array<{ id: string }> };
    assert.deepEqual(historyPayload.conversations.map((item) => item.id), [conversationA]);
    const nexusOtherRepository = await apiFetch(`${base}/assistant/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "read this", repositoryId: repoB }) });
    assert.equal(nexusOtherRepository.status, 404);

    const sessionToken = cookieA.slice("codemind_session=".length);
    const storedSession = await prisma.session.findUnique({ where: { tokenHash: hashToken(sessionToken) } });
    assert.equal(storedSession?.userId, userA.id);

    deliveredText = "";
    process.env.RESEND_API_KEY = "test-key";
    process.env.AUTH_EMAIL_FROM = "CODEMIND <test@example.test>";
    globalThis.fetch = async (input, init) => {
      if (String(input) === "https://api.resend.com/emails") {
        deliveredText = String(init?.body ?? "");
        return new Response("{}", { status: 200 });
      }
      return originalFetch(input, init);
    };
    const forgot = await fetch(`${base}/auth/forgot-password`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: userA.email }) });
    assert.equal(forgot.status, 200);
    const resetToken = /reset-password\?token=([A-Za-z0-9_-]+)/.exec(deliveredText)?.[1];
    assert.ok(resetToken);
    const reset = await fetch(`${base}/auth/reset-password`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: resetToken, password: "replacement-long-password" }) });
    assert.equal(reset.status, 200);
    assert.equal((await apiFetch(`${base}/auth/me`)).status, 401);
    const oldPasswordLogin = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: userA.email, password: userA.password }) });
    assert.equal(oldPasswordLogin.status, 401);
    const newPasswordLogin = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: userA.email, password: "replacement-long-password" }) });
    assert.equal(newPasswordLogin.status, 200);
    const newCookie = newPasswordLogin.headers.get("set-cookie")?.split(";")[0];
    assert.ok(newCookie);
    deliveredText = "";
    const changedEmail = `changed-${suffix}@example.test`;
    const emailChange = await fetch(`${base}/auth/me`, {
      method: "PATCH",
      headers: { cookie: newCookie, "content-type": "application/json" },
      body: JSON.stringify({ email: changedEmail, currentPassword: "replacement-long-password", client: "mobile" }),
    });
    assert.equal(emailChange.status, 200);
    assert.match(deliveredText, /codemind:\/\/\/verify-email\?token=/);
    const changeToken = /verify-email\?token=([A-Za-z0-9_-]+)/.exec(deliveredText)?.[1];
    assert.ok(changeToken);
    const storedChange = await prisma.emailToken.findFirstOrThrow({ where: { userId: userA.id, purpose: "CHANGE_EMAIL" } });
    assert.equal(storedChange.targetEmail, changedEmail);
    assert.notEqual(storedChange.tokenHash, changeToken);
    const verifyChangedEmail = await fetch(`${base}/auth/verify-email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: changeToken, client: "mobile" }),
    });
    assert.equal(verifyChangedEmail.status, 200);
    const verifiedChangePayload = await verifyChangedEmail.json() as { user?: { email: string }; sessionToken?: string };
    assert.equal(verifiedChangePayload.user?.email, changedEmail);
    assert.ok(verifiedChangePayload.sessionToken);
    const reusedChangeToken = await fetch(`${base}/auth/verify-email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: changeToken, client: "mobile" }),
    });
    assert.equal(reusedChangeToken.status, 400);
    const updatedProfile = await fetch(`${base}/auth/me`, { headers: { cookie: newCookie } });
    assert.equal((await updatedProfile.json() as { user?: { email: string } }).user?.email, changedEmail);
    const logout = await fetch(`${base}/auth/logout`, { method: "POST", headers: { cookie: newCookie } });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${base}/auth/me`, { headers: { cookie: newCookie } });
    assert.equal(afterLogout.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.conversation.deleteMany({ where: { id: { in: [conversationA, conversationB] } } });
    await prisma.repository.deleteMany({ where: { id: { in: [repoA, repoB] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id, ...(failedUserId ? [failedUserId] : [])] } } });
    await prisma.$disconnect();
    globalThis.fetch = originalFetch;
    if (previousResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousResendKey;
    if (previousEmailFrom === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = previousEmailFrom;
    if (previousAuthEmailFrom === undefined) delete process.env.AUTH_EMAIL_FROM;
    else process.env.AUTH_EMAIL_FROM = previousAuthEmailFrom;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  }
});
