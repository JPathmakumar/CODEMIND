import { randomBytes, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { hashToken, ownerId, requireAuth, SESSION_COOKIE, sessionCookie } from "../auth.js";
import { sendAuthEmail } from "../services/auth-email.service.js";
import { safeAuthenticatedPath } from "../services/auth-redirect.service.js";
import { sessionTokenFromHeaders } from "../utils/session-token.js";
import { hashPassword, verifyPassword } from "../services/password.service.js";
import {
  createGitHubAuthorizationUrl, createGitHubOAuthState, decryptGitHubToken,
  encryptGitHubToken, exchangeGitHubCode, getGitHubIdentity, mobileGitHubRedirectUrl, revokeGitHubToken, verifyGitHubOAuthState,
} from "../services/github-oauth.service.js";

const router = Router();
const SESSION_DAYS = 7;
const tokenSchema = z.object({ token: z.string().min(32).max(256), client: z.enum(["mobile"]).optional() });
const emailSchema = z.string().trim().email().max(254).transform((email) => email.toLowerCase());
const registerSchema = z.object({ email: emailSchema, password: z.string().min(12).max(128), next: z.string().max(2048).optional(), client: z.enum(["mobile"]).optional() });
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128), client: z.enum(["mobile"]).optional() });
const resetSchema = z.object({ token: z.string().min(32).max(256), password: z.string().min(12).max(128) });
const GITHUB_STATE_COOKIE = "codemind_github_oauth_state";
const GITHUB_STATE_PATH = "/api/auth/github";

function stateCookie(value: string, maxAge = 600) {
  const secure = process.env.NODE_ENV === "production";
  return `${GITHUB_STATE_COOKIE}=${value}; Path=${GITHUB_STATE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

function cookieValue(header: string | undefined, name: string) {
  return header?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

function frontendUrl(path: string) {
  const origin = (process.env.WEB_ORIGIN || process.env.NETLIFY_SITE_URL || "http://localhost:5173").replace(/\/$/, "");
  return new URL(path, `${origin}/`).toString();
}

async function createSession(res: import("express").Response, userId: string, issueCookie = true) {
  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await prisma.session.create({ data: { tokenHash: hashToken(rawToken), userId, expiresAt } });
  if (issueCookie) res.append("Set-Cookie", sessionCookie(rawToken, SESSION_DAYS * 24 * 60 * 60));
  return rawToken;
}

async function issueEmailToken(userId: string, purpose: "VERIFY_EMAIL" | "RESET_PASSWORD", returnTo?: string, mobileClient = false) {
  await prisma.emailToken.deleteMany({ where: { userId, purpose } });
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + (purpose === "VERIFY_EMAIL" ? 24 : 1) * 60 * 60 * 1000);
  await prisma.emailToken.create({ data: { userId, purpose, tokenHash: hashToken(token), expiresAt } });
  const base = (process.env.WEB_ORIGIN || process.env.NETLIFY_SITE_URL || "http://localhost:5173").replace(/\/$/, "");
  const action = purpose === "VERIFY_EMAIL" ? "verify-email" : "reset-password";
  const subject = purpose === "VERIFY_EMAIL" ? "Verify your CODEMIND email" : "Reset your CODEMIND password";
  const actionUrl = new URL(`/${action}`, `${base}/`);
  actionUrl.searchParams.set("token", token);
  const safeReturnTo = safeAuthenticatedPath(returnTo);
  if (safeReturnTo) actionUrl.searchParams.set("next", safeReturnTo);
  const mobileUrl = new URL(`/${action}`, "codemind:///");
  mobileUrl.searchParams.set("token", token);
  if (safeReturnTo) mobileUrl.searchParams.set("next", safeReturnTo);
  const instructions = mobileClient
    ? `Open in CODEMIND Mobile: ${mobileUrl.toString()}\n\nOr use the web link: ${actionUrl.toString()}`
    : `Use this link within ${purpose === "VERIFY_EMAIL" ? "24 hours" : "1 hour"}: ${actionUrl.toString()}`;
  await sendAuthEmail((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).email, subject,
    `${purpose === "VERIFY_EMAIL" ? "Verify within 24 hours." : "Reset within 1 hour."}\n\n${instructions}`);
}

router.post("/register", async (req, res) => {
  const body = registerSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter a valid email and a password of at least 12 characters." });
  try {
    const user = await prisma.user.create({ data: { email: body.data.email, passwordHash: await hashPassword(body.data.password) } });
    try { await issueEmailToken(user.id, "VERIFY_EMAIL", safeAuthenticatedPath(body.data.next), body.data.client === "mobile"); }
    catch (error) { console.error("Verification email delivery failed:", error); return res.status(503).json({ success: false, message: "Your account was created, but the verification email could not be sent. Use resend verification after email service is restored." }); }
    return res.status(201).json({ success: true, message: "Check your email for a verification link." });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return res.status(409).json({ success: false, message: "An account with that email already exists." });
    console.error("Registration failed:", error);
    return res.status(500).json({ success: false, message: "Unable to create your account." });
  }
});

router.post("/verify-email", async (req, res) => {
  const body = tokenSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Verification link is invalid or expired." });
  const now = new Date();
  try {
    const token = await prisma.emailToken.findFirst({ where: { tokenHash: hashToken(body.data.token), purpose: "VERIFY_EMAIL", expiresAt: { gt: now } } });
    if (!token) return res.status(400).json({ success: false, message: "Verification link is invalid or expired." });
    const user = await prisma.$transaction(async (transaction) => {
      const verifiedUser = await transaction.user.update({
        where: { id: token.userId },
        data: { emailVerifiedAt: now },
        select: { id: true, email: true },
      });
      await transaction.emailToken.delete({ where: { id: token.id } });
      return verifiedUser;
    });
    const sessionToken = await createSession(res, user.id, body.data.client !== "mobile");
    return res.json({
      success: true,
      message: "Email verified.",
      user,
      ...(body.data.client === "mobile" ? { sessionToken } : {}),
    });
  } catch (error) { console.error("Email verification failed:", error); return res.status(500).json({ success: false, message: "Unable to verify your email." }); }
});

router.post("/resend-verification", async (req, res) => {
  const body = z.object({ email: emailSchema, next: z.string().max(2048).optional(), client: z.enum(["mobile"]).optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter a valid email address." });
  try {
    const user = await prisma.user.findUnique({ where: { email: body.data.email } });
    if (user && !user.emailVerifiedAt) await issueEmailToken(user.id, "VERIFY_EMAIL", safeAuthenticatedPath(body.data.next), body.data.client === "mobile");
    return res.json({ success: true, message: "If the account needs verification, a link has been sent." });
  } catch (error) { console.error("Verification resend failed:", error); return res.status(503).json({ success: false, message: "Unable to send verification email." }); }
});

router.post("/login", async (req, res) => {
  const body = loginSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid email or password." });
  try {
    const user = await prisma.user.findUnique({ where: { email: body.data.email } });
    if (!user || !user.passwordHash || !(await verifyPassword(body.data.password, user.passwordHash))) return res.status(401).json({ success: false, message: "Invalid email or password." });
    if (!user.emailVerifiedAt) return res.status(403).json({ success: false, code: "EMAIL_NOT_VERIFIED", message: "Verify your email before signing in." });
    const sessionToken = await createSession(res, user.id, body.data.client !== "mobile");
    return res.json({
      success: true,
      user: { id: user.id, email: user.email },
      ...(body.data.client === "mobile" ? { sessionToken } : {}),
    });
  } catch (error) { console.error("Login failed:", error); return res.status(500).json({ success: false, message: "Unable to sign in." }); }
});

router.get("/github/start", (req, res) => {
  const intent = req.query.intent === "link" ? "link" : "login";
  const mobileClient = req.query.client === "mobile";
  const returnTo = intent === "login" ? safeAuthenticatedPath(req.query.next) : undefined;
  if (mobileClient && (intent !== "link" || !req.user)) {
    return res.status(401).json({ success: false, message: "Sign in before connecting GitHub in CODEMIND Mobile." });
  }
  if (intent === "link" && !req.user) return res.redirect(frontendUrl("/login?github_error=sign_in_required"));
  try {
    const redirectTo = mobileClient ? mobileGitHubRedirectUrl() : undefined;
    const state = createGitHubOAuthState(intent, intent === "link" ? ownerId(req) : undefined, returnTo,
      mobileClient && redirectTo ? { client: "mobile", redirectTo } : undefined);
    const authorizationUrl = createGitHubAuthorizationUrl(state);
    res.setHeader("Set-Cookie", stateCookie(state));
    if (mobileClient) return res.json({ success: true, authorizationUrl, redirectTo });
    return res.redirect(authorizationUrl);
  } catch (error) {
    console.error("GitHub OAuth configuration error:", error);
    const errorPath = intent === "link" ? "/profile?github_error=not_configured" : githubLoginErrorPath("not_configured", returnTo);
    return res.redirect(frontendUrl(errorPath));
  }
});

function githubLoginErrorPath(error: string, returnTo?: string) {
  const query = new URLSearchParams({ github_error: error });
  if (returnTo) query.set("next", returnTo);
  return `/login?${query.toString()}`;
}

router.get("/github/callback", async (req, res) => {
  const stateValue = typeof req.query.state === "string" ? req.query.state : "";
  const savedState = cookieValue(req.headers.cookie, GITHUB_STATE_COOKIE);
  res.setHeader("Set-Cookie", stateCookie("", 0));
  if (!stateValue || stateValue.length > 2048) return res.redirect(frontendUrl("/login?github_error=state_invalid"));
  let state;
  try { state = verifyGitHubOAuthState(stateValue); }
  catch { state = null; }
  if (!state) return res.redirect(frontendUrl("/login?github_error=state_invalid"));
  if (state.client !== "mobile") {
    if (!savedState || savedState.length > 2048) return res.redirect(frontendUrl("/login?github_error=state_invalid"));
    const submitted = Buffer.from(stateValue);
    const stored = Buffer.from(savedState);
    if (submitted.length !== stored.length || !timingSafeEqual(submitted, stored)) return res.redirect(frontendUrl("/login?github_error=state_invalid"));
  }
  const mobileRedirect = (error?: string) => {
    if (!state.redirectTo) return frontendUrl("/profile");
    const destination = new URL(state.redirectTo);
    if (error) destination.searchParams.set("github_error", error);
    else destination.searchParams.set("github", "connected");
    return destination.toString();
  };
  if (typeof req.query.error === "string") {
    const errorPath = state.intent === "link" ? "/profile?github_error=cancelled" : githubLoginErrorPath("cancelled", state.returnTo);
    return res.redirect(state.client === "mobile" ? mobileRedirect("cancelled") : frontendUrl(errorPath));
  }
  const code = typeof req.query.code === "string" && req.query.code.length <= 512 ? req.query.code : "";
  if (!code || (state.intent === "link" && state.client !== "mobile" && (!req.user || req.user.id !== state.userId))) {
    const error = code ? "session_changed" : "code_missing";
    const errorPath = state.intent === "link" ? `/profile?github_error=${error}` : githubLoginErrorPath(error, state.returnTo);
    return res.redirect(state.client === "mobile" ? mobileRedirect(error) : frontendUrl(errorPath));
  }

  try {
    const accessToken = await exchangeGitHubCode(code);
    const identity = await getGitHubIdentity(accessToken);
    const encrypted = encryptGitHubToken(accessToken);
    const linkedAccount = await prisma.gitHubConnection.findUnique({ where: { githubUserId: BigInt(identity.id) } });

    if (state.intent === "link") {
      const userId = state.client === "mobile" ? state.userId! : ownerId(req);
      if (linkedAccount && linkedAccount.userId !== userId) return res.redirect(state.client === "mobile" ? mobileRedirect("already_connected") : frontendUrl("/profile?github_error=already_connected"));
      const currentConnection = await prisma.gitHubConnection.findUnique({ where: { userId } });
      if (currentConnection && currentConnection.githubUserId !== BigInt(identity.id)) return res.redirect(state.client === "mobile" ? mobileRedirect("another_account_connected") : frontendUrl("/profile?github_error=another_account_connected"));
      await prisma.gitHubConnection.upsert({
        where: { userId },
        create: { userId, githubUserId: BigInt(identity.id), username: identity.login, ...encrypted },
        update: { githubUserId: BigInt(identity.id), username: identity.login, ...encrypted },
      });
      return res.redirect(state.client === "mobile" ? mobileRedirect() : frontendUrl("/profile?github=connected"));
    }

    if (linkedAccount) {
      await prisma.gitHubConnection.update({ where: { githubUserId: BigInt(identity.id) }, data: { username: identity.login, ...encrypted } });
      const user = await prisma.user.findUniqueOrThrow({ where: { id: linkedAccount.userId }, select: { id: true } });
      await createSession(res, user.id);
      return res.redirect(frontendUrl(state.returnTo ?? "/dashboard"));
    }

    // Never link by email alone: the person must sign in first and start an authenticated link flow.
    if (await prisma.user.findUnique({ where: { email: identity.email }, select: { id: true } })) {
      return res.redirect(frontendUrl(githubLoginErrorPath("link_required", state.returnTo)));
    }
    const user = await prisma.user.create({ data: {
      email: identity.email,
      emailVerifiedAt: new Date(),
      githubConnection: { create: { githubUserId: BigInt(identity.id), username: identity.login, ...encrypted } },
    }, select: { id: true } });
    await createSession(res, user.id);
    return res.redirect(frontendUrl(state.returnTo ?? "/dashboard"));
  } catch (error) {
    console.error("GitHub OAuth callback failed:", error);
    const errorPath = state.intent === "link" ? "/profile?github_error=failed" : githubLoginErrorPath("failed", state.returnTo);
    return res.redirect(state.client === "mobile" ? mobileRedirect("failed") : frontendUrl(errorPath));
  }
});

router.get("/github", requireAuth, async (req, res) => {
  const userId = ownerId(req);
  const [connection, user] = await Promise.all([
    prisma.gitHubConnection.findUnique({ where: { userId }, select: { username: true, createdAt: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } }),
  ]);
  return res.json({ success: true, connected: Boolean(connection), connection, hasPassword: Boolean(user?.passwordHash) });
});

router.delete("/github", requireAuth, async (req, res) => {
  const confirmation = z.object({ confirm: z.literal(true) }).strict().safeParse(req.body);
  if (!confirmation.success) return res.status(400).json({ success: false, message: "Confirm GitHub disconnection before continuing." });
  try {
    const connection = await prisma.gitHubConnection.findUnique({ where: { userId: ownerId(req) } });
    if (connection) {
      await revokeGitHubToken(decryptGitHubToken(connection));
      await prisma.gitHubConnection.delete({ where: { id: connection.id } });
    }
    return res.json({ success: true, message: "GitHub has been disconnected." });
  } catch (error) {
    console.error("GitHub disconnect failed:", error);
    return res.status(502).json({ success: false, message: "GitHub could not confirm disconnect. Please try again." });
  }
});

router.post("/logout", async (req, res) => {
  const token = sessionTokenFromHeaders(req.headers.cookie, req.headers.authorization);
  try {
    if (token) await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  } catch (error) {
    console.error("Session revocation failed:", error);
    return res.status(500).json({ success: false, message: "Unable to sign out. Please try again." });
  }
  res.setHeader("Set-Cookie", sessionCookie("", 0));
  return res.json({ success: true });
});

router.post("/forgot-password", async (req, res) => {
  const body = z.object({ email: emailSchema, next: z.string().max(2048).optional(), client: z.enum(["mobile"]).optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter a valid email address." });
  try {
    const user = await prisma.user.findUnique({ where: { email: body.data.email } });
    if (user) await issueEmailToken(user.id, "RESET_PASSWORD", safeAuthenticatedPath(body.data.next), body.data.client === "mobile");
    return res.json({ success: true, message: "If an account exists for that email, a password reset link has been sent." });
  } catch (error) { console.error("Password reset email failed:", error); return res.status(503).json({ success: false, message: "Unable to send the password reset email." }); }
});

router.post("/reset-password", async (req, res) => {
  const body = resetSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Provide a valid reset link and a password of at least 12 characters." });
  try {
    const token = await prisma.emailToken.findFirst({ where: { tokenHash: hashToken(body.data.token), purpose: "RESET_PASSWORD", expiresAt: { gt: new Date() } } });
    if (!token) return res.status(400).json({ success: false, message: "Reset link is invalid or expired." });
    const passwordHash = await hashPassword(body.data.password);
    await prisma.$transaction([
      prisma.user.update({ where: { id: token.userId }, data: { passwordHash } }),
      prisma.emailToken.delete({ where: { id: token.id } }),
      prisma.emailToken.deleteMany({ where: { userId: token.userId } }),
      prisma.session.deleteMany({ where: { userId: token.userId } }),
    ]);
    return res.json({ success: true, message: "Password updated. Please sign in." });
  } catch (error) { console.error("Password reset failed:", error); return res.status(500).json({ success: false, message: "Unable to reset the password." }); }
});

router.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: ownerId(req) }, select: { id: true, email: true, displayName: true, username: true, avatarUrl: true, bio: true, emailVerifiedAt: true, createdAt: true } });
  return user ? res.json({ success: true, user }) : res.status(401).json({ success: false, message: "Please sign in to continue." });
});

router.patch("/me", requireAuth, async (req, res) => {
  const body = z.object({ email: emailSchema.optional() }).refine((data) => data.email, "Enter an email address.").safeParse(req.body);
  if (!body.success || !body.data.email) return res.status(400).json({ success: false, message: "Enter a valid email address." });
  try {
    const user = await prisma.user.update({ where: { id: ownerId(req) }, data: { email: body.data.email, emailVerifiedAt: null }, select: { id: true, email: true } });
    await prisma.session.deleteMany({ where: { userId: user.id } });
    await issueEmailToken(user.id, "VERIFY_EMAIL");
    res.setHeader("Set-Cookie", sessionCookie("", 0));
    return res.json({ success: true, message: "Email updated. Verify the new address before signing in again." });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return res.status(409).json({ success: false, message: "An account with that email already exists." });
    console.error("Profile update failed:", error); return res.status(500).json({ success: false, message: "Unable to update your profile." });
  }
});

export default router;
