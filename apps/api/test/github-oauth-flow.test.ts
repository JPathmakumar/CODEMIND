import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "../src/services/password.service.js";

const testDatabaseUrl = process.env.CODEMIND_TEST_DATABASE_URL;

test("GitHub OAuth registration, login, safe linking, repository isolation, and disconnect", {
  skip: !testDatabaseUrl && "Set CODEMIND_TEST_DATABASE_URL to a dedicated migrated test database.",
}, async () => {
  const envNames = ["DATABASE_URL", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_CALLBACK_URL", "GITHUB_OAUTH_STATE_SECRET", "WEB_ORIGIN", "NODE_ENV"] as const;
  const previousEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  process.env.DATABASE_URL = testDatabaseUrl!;
  process.env.GITHUB_CLIENT_ID = "test-client-id";
  process.env.GITHUB_CLIENT_SECRET = "test-client-secret";
  process.env.GITHUB_CALLBACK_URL = "https://codemind.example/api/auth/github/callback";
  process.env.GITHUB_OAUTH_STATE_SECRET = "dedicated-integration-test-oauth-secret-32-bytes";
  process.env.WEB_ORIGIN = "http://localhost:5173";
  const { prisma } = await import("../src/lib/prisma.js");
  const { app } = await import("../src/app.js");
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api`;
  const originalFetch = globalThis.fetch;
  let revokedToken = "";
  const suffix = randomUUID();
  const accountIds = new Set([410001, 410002, 410003, 410004]);
  const repoUrl = `https://github.com/codemind-test/private-${suffix}`;
  const githubRepo = {
    id: 915001, name: `private-${suffix}`, full_name: `codemind-test/private-${suffix}`, description: "Private test repository",
    html_url: repoUrl, language: "TypeScript", stargazers_count: 3, forks_count: 1, default_branch: "main", private: true,
  };

  function githubIdFor(token: string | undefined) { return Number(token?.replace("Bearer token-", "")) || 0; }
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://github.com/login/oauth/access_token") {
      const body = JSON.parse(String(init?.body)) as { code: string };
      const id = Number(body.code.replace("code-", ""));
      if (!accountIds.has(id)) return new Response(JSON.stringify({ error: "bad_verification_code" }), { status: 200 });
      return new Response(JSON.stringify({ access_token: `token-${id}`, token_type: "bearer", scope: "repo,read:user,user:email" }), { status: 200 });
    }
    const requestHeaders = new Headers(init?.headers);
    if (url.startsWith("https://api.github.com/applications/") && init?.method === "DELETE") {
      revokedToken = (JSON.parse(String(init.body)) as { access_token: string }).access_token;
      assert.match(requestHeaders.get("authorization") ?? "", /^Basic /);
      return new Response(null, { status: 204 });
    }
    const githubId = githubIdFor(requestHeaders.get("authorization") ?? undefined);
    if (url === "https://api.github.com/user") return new Response(JSON.stringify({ id: githubId, login: `gh-user-${githubId}`, email: null }), { status: 200 });
    if (url === "https://api.github.com/user/emails") return new Response(JSON.stringify([{ email: `gh-${githubId}@example.test`, primary: true, verified: true }]), { status: 200 });
    if (url.startsWith("https://api.github.com/user/repos")) return new Response(JSON.stringify(githubId === 410001 ? [githubRepo] : []), { status: 200 });
    if (url.startsWith(`https://api.github.com/repos/codemind-test/private-${suffix}/branches`)) {
      return new Response(JSON.stringify([{ name: "main", protected: true }]), { status: 200 });
    }
    if (url.startsWith(`https://api.github.com/repos/codemind-test/private-${suffix}/commits`)) {
      return new Response(JSON.stringify([{
        sha: "a".repeat(40),
        html_url: `${repoUrl}/commit/${"a".repeat(40)}`,
        commit: { message: "Add mobile branch browsing", author: { name: "CODEMIND", date: new Date().toISOString() } },
      }]), { status: 200 });
    }
    if (url === `https://api.github.com/repos/codemind-test/private-${suffix}`) return new Response(JSON.stringify(githubRepo), { status: 200 });
    if (url.startsWith(base)) return originalFetch(input, init);
    throw new Error(`Unexpected network request in GitHub OAuth test: ${url}`);
  };

  async function start(intent: "login" | "link", sessionCookie?: string, next?: string) {
    const query = new URLSearchParams({ intent });
    if (next) query.set("next", next);
    const response = await originalFetch(`${base}/auth/github/start?${query}`, { redirect: "manual", headers: sessionCookie ? { cookie: sessionCookie } : {} });
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location")!);
    const state = location.searchParams.get("state");
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith("codemind_github_oauth_state="))?.split(";")[0];
    assert.ok(state && cookie);
    assert.equal(location.searchParams.get("scope"), "repo read:user user:email");
    assert.equal(location.searchParams.get("redirect_uri"), process.env.GITHUB_CALLBACK_URL);
    return { state, cookie };
  }

  async function callback(state: string, stateCookie: string, codeId: number, sessionCookie?: string) {
    const cookie = [sessionCookie, stateCookie].filter(Boolean).join("; ");
    return originalFetch(`${base}/auth/github/callback?code=code-${codeId}&state=${encodeURIComponent(state)}`, { redirect: "manual", headers: { cookie } });
  }

  async function issuePasswordSession(email: string, password: string) {
    const user = await prisma.user.create({ data: { email, passwordHash: await hashPassword(password), emailVerifiedAt: new Date() } });
    const response = await originalFetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
    assert.equal(response.status, 200);
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith("codemind_session=") && !value.includes("Max-Age=0"))?.split(";")[0];
    assert.ok(cookie);
    return { user, cookie };
  }

  try {
    // New GitHub identity creates an account, stores only encrypted credentials, and establishes a session.
    const registrationStart = await start("login");
    const registration = await callback(registrationStart.state, registrationStart.cookie, 410001);
    assert.equal(registration.status, 302);
    assert.equal(new URL(registration.headers.get("location")!).pathname, "/dashboard");
    const githubUser = await prisma.user.findUniqueOrThrow({ where: { email: "gh-410001@example.test" }, include: { gitHubConnection: true } });
    assert.equal(githubUser.passwordHash, null);
    assert.equal(githubUser.emailVerifiedAt?.getTime() !== undefined, true);
    assert.ok(githubUser.gitHubConnection);
    assert.notEqual(githubUser.gitHubConnection.accessTokenCiphertext, Buffer.from("token-410001").toString("base64url"));
    const registrationSession = registration.headers.getSetCookie().find((value) => value.startsWith("codemind_session="))?.split(";")[0];
    assert.ok(registrationSession);
    const authMe = await originalFetch(`${base}/auth/me`, { headers: { cookie: registrationSession } });
    assert.equal(authMe.status, 200);

    // Existing GitHub identity signs in to the same CODEMIND account.
    const loginStart = await start("login", undefined, "/ide?file=src%2Fapp.ts#editor");
    const login = await callback(loginStart.state, loginStart.cookie, 410001);
    assert.equal(login.status, 302);
    const loginDestination = new URL(login.headers.get("location")!);
    assert.equal(loginDestination.pathname, "/ide");
    assert.equal(loginDestination.search, "?file=src%2Fapp.ts");
    assert.equal(loginDestination.hash, "#editor");
    const loginSession = login.headers.getSetCookie().find((value) => value.startsWith("codemind_session="))?.split(";")[0];
    assert.ok(loginSession);
    const githubReposResponse = await originalFetch(`${base}/repositories/github`, { headers: { cookie: loginSession } });
    assert.equal(githubReposResponse.status, 200);
    const githubRepos = await githubReposResponse.json() as { repositories: Array<{ isPrivate: boolean; fullName: string }> };
    assert.deepEqual(githubRepos.repositories.map(({ isPrivate, fullName }) => [isPrivate, fullName]), [[true, githubRepo.full_name]]);

    // A private repository can be imported with this connection's credential and remains owned by this CODEMIND user.
    const privateImport = await originalFetch(`${base}/repositories/import`, { method: "POST", headers: { cookie: loginSession, "content-type": "application/json" }, body: JSON.stringify({ url: repoUrl }) });
    assert.equal(privateImport.status, 200);
    const importedRepository = await prisma.repository.findFirstOrThrow({ where: { ownerId: githubUser.id, githubId: BigInt(githubRepo.id) } });
    assert.equal(importedRepository.isPrivate, true);
    const branchesResponse = await originalFetch(`${base}/repositories/${importedRepository.id}/branches`, { headers: { cookie: loginSession } });
    assert.equal(branchesResponse.status, 200);
    assert.deepEqual((await branchesResponse.json() as { branches: unknown[] }).branches, [{ name: "main", protected: true }]);
    const commitsResponse = await originalFetch(`${base}/repositories/${importedRepository.id}/commits?branch=main`, { headers: { cookie: loginSession } });
    assert.equal(commitsResponse.status, 200);
    assert.equal((await commitsResponse.json() as { commits: Array<{ message: string }> }).commits[0].message, "Add mobile branch browsing");

    const emailOwner = await issuePasswordSession(`existing-${suffix}@example.test`, "existing-user-long-password");
    // Same email from GitHub does not silently attach a provider to an existing password account.
    const collidingIdentityId = 410004;
    await prisma.user.update({ where: { id: emailOwner.user.id }, data: { email: `gh-${collidingIdentityId}@example.test` } });
    const collisionStart = await start("login", undefined, "/ide");
    const collision = await callback(collisionStart.state, collisionStart.cookie, collidingIdentityId);
    assert.equal(new URL(collision.headers.get("location")!).searchParams.get("github_error"), "link_required");
    assert.equal(new URL(collision.headers.get("location")!).searchParams.get("next"), "/ide");
    assert.equal(await prisma.gitHubConnection.findUnique({ where: { userId: emailOwner.user.id } }), null);

    // Explicit authenticated linking attaches to the signed-in account; duplicate linking is denied.
    const existing = await issuePasswordSession(`link-${suffix}@example.test`, "another-user-long-password");
    const linkStart = await start("link", existing.cookie);
    const linked = await callback(linkStart.state, linkStart.cookie, 410002, existing.cookie);
    assert.equal(new URL(linked.headers.get("location")!).searchParams.get("github"), "connected");
    assert.equal((await prisma.gitHubConnection.findUniqueOrThrow({ where: { userId: existing.user.id } })).githubUserId, 410002n);
    const duplicateStart = await start("link", emailOwner.cookie);
    const duplicateLink = await callback(duplicateStart.state, duplicateStart.cookie, 410002, emailOwner.cookie);
    assert.equal(new URL(duplicateLink.headers.get("location")!).searchParams.get("github_error"), "already_connected");

    const mobileOwner = await issuePasswordSession(`mobile-link-${suffix}@example.test`, "mobile-user-long-password");
    const mobileToken = mobileOwner.cookie.slice("codemind_session=".length);
    const mobileStart = await originalFetch(`${base}/auth/github/start?intent=link&client=mobile`, {
      headers: { authorization: `Bearer ${mobileToken}` },
    });
    assert.equal(mobileStart.status, 200);
    const mobileAuthorization = await mobileStart.json() as { authorizationUrl: string; redirectTo: string };
    assert.equal(mobileAuthorization.redirectTo, "codemind:///github/connected");
    const mobileState = new URL(mobileAuthorization.authorizationUrl).searchParams.get("state");
    assert.ok(mobileState);
    const mobileCallback = await originalFetch(`${base}/auth/github/callback?code=code-410003&state=${encodeURIComponent(mobileState)}`, { redirect: "manual" });
    assert.equal(mobileCallback.status, 302);
    assert.equal(new URL(mobileCallback.headers.get("location")!).searchParams.get("github"), "connected");
    assert.equal((await prisma.gitHubConnection.findUniqueOrThrow({ where: { userId: mobileOwner.user.id } })).githubUserId, 410003n);

    const otherUserRepos = await originalFetch(`${base}/repositories/github`, { headers: { cookie: emailOwner.cookie } });
    assert.equal(otherUserRepos.status, 409);
    const otherSavedRepos = await originalFetch(`${base}/repositories`, { headers: { cookie: emailOwner.cookie } });
    assert.deepEqual((await otherSavedRepos.json() as { repositories: unknown[] }).repositories, []);

    const disconnect = await originalFetch(`${base}/auth/github`, {
      method: "DELETE",
      headers: { cookie: loginSession, "content-type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(disconnect.status, 200);
    assert.equal(revokedToken, "token-410001");
    assert.equal(await prisma.gitHubConnection.findUnique({ where: { userId: githubUser.id } }), null);
    const afterDisconnect = await originalFetch(`${base}/repositories/github`, { headers: { cookie: loginSession } });
    assert.equal(afterDisconnect.status, 409);
    assert.equal(await prisma.repository.count({ where: { id: importedRepository.id, ownerId: githubUser.id } }), 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.user.deleteMany({ where: { email: { in: ["gh-410001@example.test", `gh-${410004}@example.test`, `link-${suffix}@example.test`, `existing-${suffix}@example.test`, `mobile-link-${suffix}@example.test`] } } });
    await prisma.gitHubConnection.deleteMany({ where: { githubUserId: { in: [...accountIds].map(BigInt) } } });
    await prisma.$disconnect();
    globalThis.fetch = originalFetch;
    for (const name of envNames) {
      const value = previousEnv[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});
