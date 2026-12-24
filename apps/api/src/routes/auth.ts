import { randomBytes, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { hashToken, ownerId, requireAuth, sessionCookie } from "../auth.js";
import { renderAuthEmail, sendAuthEmail } from "../services/email/email.service.js";
import { safeAuthenticatedPath } from "../services/auth-redirect.service.js";
import { sessionTokenFromHeaders } from "../utils/session-token.js";
import { databaseConnectionErrorCode, isDatabaseConnectionError } from "../utils/database-connection-error.js";
import { hashPassword, verifyPassword } from "../services/password.service.js";
import { isPlatformOwner } from "../services/security/account-protection.service.js";
import { writeAuditEvent } from "../services/security/audit.service.js";
import { createRateLimiter } from "../services/security/rate-limit.service.js";
import {
  createGitHubAuthorizationUrl, createGitHubOAuthState, decryptGitHubToken,
  encryptGitHubToken, exchangeGitHubCode, getGitHubIdentity, mobileGitHubRedirectUrl, revokeGitHubToken, verifyGitHubOAuthState,
} from "../services/github/github-oauth.service.js";

const router = Router();
const SESSION_DAYS = 7;
const tokenSchema = z.object({ token: z.string().min(32).max(256), client: z.enum(["mobile"]).optional() });
const emailSchema = z.string().trim().email().max(254).transform((email) => email.toLowerCase());
const registerSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  email: emailSchema,
  password: z.string().min(12).max(128),
  next: z.string().max(2048).optional(),
  client: z.enum(["mobile"]).optional(),
});
const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128), client: z.enum(["mobile"]).optional() });
const resetSchema = z.object({ token: z.string().min(32).max(256), password: z.string().min(12).max(128) });
const GITHUB_STATE_COOKIE = "codemind_github_oauth_state";
const GITHUB_STATE_PATH = "/api/auth/github";
const limitRegistration = createRateLimiter("auth-register", 60 * 60 * 1000, 5);
const limitLogin = createRateLimiter("auth-login", 15 * 60 * 1000, 10);
const limitEmailRequest = createRateLimiter("auth-email-request", 60 * 1000, 3);
const limitPasswordReset = createRateLimiter("auth-password-reset", 15 * 60 * 1000, 5);
const limitEmailChange = createRateLimiter("auth-email-change", 60 * 60 * 1000, 5);

function stateCookie(value: string, maxAge = 600) {
  const secure = process.env.NODE_ENV === "production";
  return `${GITHUB_STATE_COOKIE}=${value}; Path=${GITHUB_STATE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

function cookieValue(header: string | undefined, name: string) {
  return header?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

async function recordAuthEvent(
  req: import("express").Request,
  action: string,
  userId: string | null,
  outcome: "success" | "failure",
) {
  try {
    await writeAuditEvent({ actorUserId: userId, targetUserId: userId, action, outcome, ipAddress: req.ip });
  } catch (error) {
    console.error("Authentication audit event could not be recorded:", error instanceof Error ? error.name : "UnknownError");
  }
}

function frontendUrl(path: string) {
  const origin = (process.env.WEB_ORIGIN || process.env.NETLIFY_SITE_URL || "http://localhost:5173").replace(/\/$/, "");
  return new URL(path, `${origin}/`).toString();
}

async function getTeamRole(user: { id: string; email: string }) {
  if (isPlatformOwner(user)) return "OWNER" as const;
  const membership = await prisma.teamMembership.findUnique({
    where: { userId: user.id },
    select: { role: true, status: true },
  });
  return membership?.status === "ACTIVE" ? membership.role : null;
}

async function createSession(
  res: import("express").Response,
  userId: string,
  issueCookie = true,
  req?: import("express").Request,
) {
  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const userAgent = req?.get("user-agent")?.slice(0, 512);
  const deviceLabel = userAgent?.match(/Android/i) ? "Android"
    : userAgent?.match(/iPhone|iPad|iPod/i) ? "iOS"
      : userAgent?.match(/Windows/i) ? "Windows"
        : userAgent?.match(/Mac OS/i) ? "macOS"
          : userAgent?.match(/Linux/i) ? "Linux"
            : userAgent ? "Browser" : null;
  await prisma.session.create({
    data: {
      tokenHash: hashToken(rawToken),
      userId,
      expiresAt,
      ...(req ? {
        userAgent,
        deviceLabel: req.body?.client === "mobile" ? `Mobile (${deviceLabel ?? "unknown"})` : deviceLabel,
        ipAddress: req.ip?.slice(0, 64),
      } : {}),
    },
  });
  if (issueCookie) res.append("Set-Cookie", sessionCookie(rawToken, SESSION_DAYS * 24 * 60 * 60));
  return rawToken;
}

async function issueEmailToken(
  userId: string,
  purpose: "VERIFY_EMAIL" | "RESET_PASSWORD" | "CHANGE_EMAIL",
  returnTo?: string,
  mobileClient = false,
  targetEmail?: string,
) {
  await prisma.emailToken.deleteMany({ where: { userId, purpose } });
  const token = randomBytes(32).toString("base64url");
  const expiryHours = purpose === "RESET_PASSWORD" ? 1 : 24;
  const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);
  await prisma.emailToken.create({
    data: { userId, purpose, tokenHash: hashToken(token), expiresAt, ...(targetEmail ? { targetEmail } : {}) },
  });
  const base = (process.env.APP_BASE_URL || process.env.WEB_ORIGIN || process.env.NETLIFY_SITE_URL || "http://localhost:5173").replace(/\/$/, "");
  const action = purpose === "RESET_PASSWORD" ? "reset-password" : "verify-email";
  const subject = purpose === "RESET_PASSWORD"
    ? "Reset your CODEMIND password"
    : purpose === "CHANGE_EMAIL" ? "Verify your new CODEMIND email" : "Welcome to CODEMIND — verify your email";
  const actionUrl = new URL(`/${action}`, `${base}/`);
  actionUrl.searchParams.set("token", token);
  const safeReturnTo = safeAuthenticatedPath(returnTo);
  if (safeReturnTo) actionUrl.searchParams.set("next", safeReturnTo);
  const mobileUrl = new URL(`/${action}`, "codemind:///");
  mobileUrl.searchParams.set("token", token);
  if (safeReturnTo) mobileUrl.searchParams.set("next", safeReturnTo);
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, displayName: true },
  });
  const name = user.displayName?.trim() || "developer";
  const recipient = targetEmail ?? user.email;
  const title = purpose === "RESET_PASSWORD" ? "Reset your password" : purpose === "CHANGE_EMAIL" ? "Verify your new email" : "Welcome to CODEMIND";
  const message = purpose === "RESET_PASSWORD"
    ? "Use the secure link below to choose a new password."
    : purpose === "CHANGE_EMAIL"
      ? "Confirm this new address to finish updating your CODEMIND account."
      : "Thanks for joining CODEMIND. Verify your email address to activate your account.";
  const actionLabel = purpose === "RESET_PASSWORD" ? "Reset password" : "Verify email";
  const html = renderAuthEmail(title, name, message, actionUrl.toString(), actionLabel, `${expiryHours} hour${expiryHours === 1 ? "" : "s"}`, mobileClient ? mobileUrl.toString() : undefined);
  const mobileInstruction = mobileClient ? `\n\nOpen in CODEMIND Mobile: ${mobileUrl.toString()}` : "";
  const text = `Hello ${name},\n\n${message}\n\n${actionUrl.toString()}${mobileInstruction}\n\nThis link expires in ${expiryHours} hour${expiryHours === 1 ? "" : "s"}. If you did not request this, ignore this email.`;
  try {
    await sendAuthEmail(recipient, subject, text, html);
  } catch (error) {
    await prisma.emailToken.deleteMany({ where: { tokenHash: hashToken(token) } });
    throw error;
  }
}

router.post("/register", limitRegistration, async (req, res) => {
  const body = registerSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter your name, a valid email, and a password of at least 12 characters." });
  try {
    const user = await prisma.user.create({
      data: {
        displayName: body.data.displayName,
        email: body.data.email,
        passwordHash: await hashPassword(body.data.password),
      },
    });
    await recordAuthEvent(req, "auth.registration_created", user.id, "success");
    try { await issueEmailToken(user.id, "VERIFY_EMAIL", safeAuthenticatedPath(body.data.next), body.data.client === "mobile"); }
    catch (error) { console.error("Verification email delivery failed:", error instanceof Error ? error.name : "UnknownError"); return res.status(503).json({ success: false, code: "ACCOUNT_CREATED_EMAIL_FAILED", message: "Your account was created, but CODEMIND could not send the verification email. Sign in after email delivery is restored and request a resend." }); }
    return res.status(201).json({ success: true, message: "Check your email for a verification link." });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return res.status(409).json({ success: false, message: "An account with that email already exists." });
    console.error("Registration failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(500).json({ success: false, message: "Unable to create your account." });
  }
});

router.post("/verify-email", async (req, res) => {
  const body = tokenSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Verification link is invalid or expired." });
  const now = new Date();
  try {
    const token = await prisma.emailToken.findFirst({
      where: {
        tokenHash: hashToken(body.data.token),
        purpose: { in: ["VERIFY_EMAIL", "CHANGE_EMAIL"] },
        expiresAt: { gt: now },
      },
    });
    if (!token) return res.status(400).json({ success: false, message: "Verification link is invalid or expired." });
    const user = await prisma.$transaction(async (transaction) => {
      const claimed = await transaction.emailToken.deleteMany({ where: { id: token.id } });
      if (claimed.count !== 1) throw new Error("EmailTokenAlreadyUsed");
      if (token.purpose === "CHANGE_EMAIL") {
        if (!token.targetEmail) throw new Error("Email change token is missing its destination.");
        await transaction.user.update({
          where: { id: token.userId },
          data: { email: token.targetEmail, emailVerifiedAt: now },
        });
      } else {
        await transaction.user.update({
          where: { id: token.userId },
          data: { emailVerifiedAt: now },
        });
      }
      const verifiedUser = await transaction.user.findUniqueOrThrow({
        where: { id: token.userId },
        select: { id: true, email: true, displayName: true, role: true, status: true },
      });
      await transaction.auditEvent.create({
        data: {
          actorUserId: verifiedUser.id,
          targetUserId: verifiedUser.id,
          action: token.purpose === "CHANGE_EMAIL" ? "auth.email_changed" : "auth.email_verified",
          outcome: "success",
          ipAddress: req.ip?.slice(0, 64),
        },
      });
      return verifiedUser;
    });
    const sessionToken = await createSession(res, user.id, body.data.client !== "mobile", req);
    const teamRole = await getTeamRole(user);
    return res.json({
      success: true,
      message: "Email verified.",
      user: { ...user, teamRole },
      ...(body.data.client === "mobile" ? { sessionToken } : {}),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "EmailTokenAlreadyUsed") {
      return res.status(400).json({ success: false, message: "Verification link is invalid or expired." });
    }
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return res.status(409).json({ success: false, message: "This email address is already associated with another account." });
    }
    console.error("Email verification failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(500).json({ success: false, message: "Unable to verify your email." });
  }
});

router.post("/resend-verification", limitEmailRequest, async (req, res) => {
  const body = z.object({ email: emailSchema, next: z.string().max(2048).optional(), client: z.enum(["mobile"]).optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter a valid email address." });
  try {
    const user = await prisma.user.findUnique({ where: { email: body.data.email } });
    if (user && !user.emailVerifiedAt) {
      const recent = await prisma.emailToken.findFirst({
        where: { userId: user.id, purpose: "VERIFY_EMAIL", createdAt: { gt: new Date(Date.now() - 60_000) } },
        select: { id: true },
      });
      if (!recent) await issueEmailToken(user.id, "VERIFY_EMAIL", safeAuthenticatedPath(body.data.next), body.data.client === "mobile");
    }
    return res.json({ success: true, message: "If the account needs verification, check your inbox. Wait at least 60 seconds before requesting another link." });
  } catch (error) {
    console.error("Verification resend failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Email delivery is temporarily unavailable. Please try again later." });
  }
});

router.post("/login", limitLogin, async (req, res) => {
  const body = loginSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid email or password." });
  try {
    const user = await prisma.user.findUnique({ where: { email: body.data.email } });
    if (!user || !user.passwordHash || !(await verifyPassword(body.data.password, user.passwordHash))) {
      await recordAuthEvent(req, "auth.login_failed", user?.id ?? null, "failure");
      return res.status(401).json({ success: false, message: "Invalid email or password." });
    }
    if (user.status !== "ACTIVE") {
      await recordAuthEvent(req, "auth.login_failed", user.id, "failure");
      return res.status(403).json({ success: false, message: "This account is suspended. Contact CODEMIND support." });
    }
    if (!user.emailVerifiedAt) {
      await recordAuthEvent(req, "auth.login_failed", user.id, "failure");
      return res.status(403).json({ success: false, code: "EMAIL_NOT_VERIFIED", message: "Verify your email before signing in." });
    }
    const sessionToken = await createSession(res, user.id, body.data.client !== "mobile", req);
    await recordAuthEvent(req, "auth.login_succeeded", user.id, "success");
    const teamRole = await getTeamRole(user);
    return res.json({
      success: true,
      user: { id: user.id, email: user.email, role: user.role, teamRole },
      ...(body.data.client === "mobile" ? { sessionToken } : {}),
    });
  } catch (error) {
    if (isDatabaseConnectionError(error)) {
      console.error("Login failed because the account database is unavailable.", {
        code: databaseConnectionErrorCode(error),
      });
      return res.status(503).json({
        success: false,
        code: "AUTH_DATABASE_UNAVAILABLE",
        message: "Sign-in is temporarily unavailable because the account database cannot be reached. Please try again later.",
      });
    }
    console.error("Login failed:", error);
    return res.status(500).json({ success: false, message: "Unable to sign in." });
  }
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
      await createSession(res, user.id, true, req);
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
    await createSession(res, user.id, true, req);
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
    if (req.user) await recordAuthEvent(req, "auth.session_signed_out", req.user.id, "success");
  } catch (error) {
    console.error("Session revocation failed:", error);
    return res.status(500).json({ success: false, message: "Unable to sign out. Please try again." });
  }
  res.setHeader("Set-Cookie", sessionCookie("", 0));
  return res.json({ success: true });
});

router.post("/forgot-password", limitEmailRequest, async (req, res) => {
  const body = z.object({ email: emailSchema, next: z.string().max(2048).optional(), client: z.enum(["mobile"]).optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Enter a valid email address." });
  try {
    const user = await prisma.user.findUnique({ where: { email: body.data.email } });
    if (user) await issueEmailToken(user.id, "RESET_PASSWORD", safeAuthenticatedPath(body.data.next), body.data.client === "mobile");
    return res.json({ success: true, message: "If an account exists for that email, a password reset link has been sent." });
  } catch (error) { console.error("Password reset email failed:", error instanceof Error ? error.name : "UnknownError"); return res.status(503).json({ success: false, message: "Unable to send the password reset email." }); }
});

router.post("/reset-password", limitPasswordReset, async (req, res) => {
  const body = resetSchema.safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Provide a valid reset link and a password of at least 12 characters." });
  try {
    const passwordHash = await hashPassword(body.data.password);
    await prisma.$transaction(async (transaction) => {
      const token = await transaction.emailToken.findFirst({
        where: { tokenHash: hashToken(body.data.token), purpose: "RESET_PASSWORD", expiresAt: { gt: new Date() } },
      });
      if (!token) throw new Error("EmailTokenAlreadyUsed");
      const claimed = await transaction.emailToken.deleteMany({ where: { id: token.id } });
      if (claimed.count !== 1) throw new Error("EmailTokenAlreadyUsed");
      await transaction.user.update({ where: { id: token.userId }, data: { passwordHash } });
      await transaction.emailToken.deleteMany({ where: { userId: token.userId } });
      await transaction.session.deleteMany({ where: { userId: token.userId } });
      await transaction.auditEvent.create({
        data: { actorUserId: token.userId, targetUserId: token.userId, action: "auth.password_changed", outcome: "success", ipAddress: req.ip?.slice(0, 64) },
      });
    });
    return res.json({ success: true, message: "Password updated. Please sign in." });
  } catch (error) {
    if (error instanceof Error && error.message === "EmailTokenAlreadyUsed") {
      return res.status(400).json({ success: false, message: "Reset link is invalid or expired." });
    }
    console.error("Password reset failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(500).json({ success: false, message: "Unable to reset the password." });
  }
});

router.get("/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: ownerId(req) }, select: { id: true, email: true, displayName: true, username: true, avatarUrl: true, bio: true, emailVerifiedAt: true, createdAt: true, role: true, status: true } });
  if (!user) return res.status(401).json({ success: false, message: "Please sign in to continue." });
  return res.json({ success: true, user: { ...user, teamRole: await getTeamRole(user) } });
});

router.patch("/me", requireAuth, limitEmailChange, async (req, res) => {
  const body = z.object({
    email: emailSchema,
    currentPassword: z.string().max(128).optional(),
    client: z.enum(["mobile"]).optional(),
  }).strict().safeParse(req.body);
  if (!body.success || !body.data.email) return res.status(400).json({ success: false, message: "Enter a valid email address." });
  try {
    const user = await prisma.user.findUnique({
      where: { id: ownerId(req) },
      select: { id: true, email: true, passwordHash: true },
    });
    if (!user) return res.status(404).json({ success: false, message: "Account not found." });
    if (user.email === body.data.email) return res.json({ success: true, message: "That is already your verified email address." });
    if (await prisma.user.findUnique({ where: { email: body.data.email }, select: { id: true } })) {
      return res.status(409).json({ success: false, message: "An account with that email already exists." });
    }
    if (!user.passwordHash || !body.data.currentPassword || !(await verifyPassword(body.data.currentPassword, user.passwordHash))) {
      return res.status(403).json({ success: false, message: "Enter your current password to request an email change." });
    }
    const recentRequest = await prisma.emailToken.findFirst({
      where: { userId: user.id, purpose: "CHANGE_EMAIL", createdAt: { gt: new Date(Date.now() - 60_000) } },
      select: { id: true },
    });
    if (recentRequest) return res.status(429).json({ success: false, message: "Please wait before requesting another email change." });
    await issueEmailToken(user.id, "CHANGE_EMAIL", undefined, body.data.client === "mobile", body.data.email);
    return res.json({ success: true, message: "Check the new address for a verification link. Your current email stays active until verification." });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return res.status(409).json({ success: false, message: "An account with that email already exists." });
    console.error("Email change request failed:", error instanceof Error ? error.name : "UnknownError");
    return res.status(503).json({ success: false, message: "Unable to send an email verification link right now." });
  }
});

export default router;
