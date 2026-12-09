import { readSessionCookie } from "../api/client.js";
import type { ApiEnvelope } from "../api/types.js";
import { boolFlag, stringFlag } from "../cli/args.js";
import { createClientBundle } from "../cli/api-factory.js";
import type { CommandContext } from "../cli/context.js";
import { ApiError, AuthError, UsageError } from "../util/errors.js";
import {
  isInteractive,
  promptConfirm,
  promptLine,
  promptSecret,
  readStdinLine,
  requireInteractive,
} from "../ui/prompt.js";

interface LoginResponse extends ApiEnvelope {
  success: true;
  user: { id: string; email: string };
}

interface RegisterResponse extends ApiEnvelope {
  success: true;
  message?: string;
}

interface MeResponse extends ApiEnvelope {
  success: true;
  user: { id: string; email: string; emailVerifiedAt: string | null; createdAt: string };
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function rest(context: CommandContext): string[] {
  return context.args.positionals.slice(1);
}

function resolveEmail(context: CommandContext): string {
  const email = stringFlag(context.args, "email") || rest(context)[0];
  if (!email) {
    if (!isInteractive()) throw new UsageError("Email is required.", "Pass --email <address> in non-interactive mode.");
    return "";
  }
  return email.trim();
}

async function obtainEmail(context: CommandContext): Promise<string> {
  let email = resolveEmail(context);
  if (!email) email = (await promptLine("Email: ")).trim();
  if (!EMAIL_PATTERN.test(email)) throw new UsageError("Enter a valid email address.");
  return email.toLowerCase();
}

async function obtainPassword(context: CommandContext, prompt = "Password: "): Promise<string> {
  if (boolFlag(context.args, "password-stdin")) {
    const password = (await readStdinLine()).replace(/\r$/, "");
    if (!password) throw new UsageError("No password was received on stdin.");
    return password;
  }
  if (!isInteractive()) {
    throw new UsageError(
      "A password is required in non-interactive mode.",
      "Pipe the password with --password-stdin, for example: `echo $PASSWORD | codemind login --email you@example.com --password-stdin`.",
    );
  }
  return promptSecret(prompt);
}

export async function loginCommand(context: CommandContext): Promise<number> {
  const { client, apiUrl } = createClientBundle(context, { requireSession: false });
  const email = await obtainEmail(context);
  const password = await obtainPassword(context);

  let response: Response;
  try {
    response = await client.send("POST", "/auth/login", { body: { email, password } });
  } catch (error) {
    throw error;
  }

  let payload: LoginResponse;
  try {
    payload = await client.parse<LoginResponse>(response);
  } catch (error) {
    if (error instanceof ApiError && error.code === "EMAIL_NOT_VERIFIED") {
      throw new AuthError(error.message, "Verify your email first (`codemind verify-email --token <token>`), then run `codemind login` again.");
    }
    throw error;
  }

  const session = readSessionCookie(response.headers);
  if (!session) {
    throw new AuthError(
      "Login succeeded but the API did not return a session cookie.",
      "Confirm the API and CLI are pointed at the same CODEMIND deployment.",
    );
  }

  context.config.saveCredentials({
    sessionToken: session.token,
    expiresAt: session.expiresAt,
    user: payload.user,
    savedAt: new Date().toISOString(),
  });

  if (context.output.json) {
    context.output.printJson({ success: true, apiUrl, authenticated: true, user: payload.user, expiresAt: session.expiresAt ?? null });
  } else {
    context.output.success(`Signed in as ${context.output.bold(payload.user.email)}`);
    context.output.keyValue([
      { key: "API", value: apiUrl },
      { key: "Session expires", value: session.expiresAt ? new Date(session.expiresAt).toLocaleString() : "server default (7 days)" },
    ]);
  }
  return 0;
}

export async function registerCommand(context: CommandContext): Promise<number> {
  const { client, apiUrl } = createClientBundle(context, { requireSession: false });
  const email = await obtainEmail(context);
  const password = await obtainPassword(context, "Password (minimum 12 characters): ");

  if (password.length < 12) throw new UsageError("Password must be at least 12 characters.");

  if (isInteractive() && !boolFlag(context.args, "password-stdin")) {
    const confirmation = await promptSecret("Confirm password: ");
    if (confirmation !== password) throw new UsageError("Passwords do not match.");
  }

  const payload = await client.post<RegisterResponse>("/auth/register", { email, password });

  if (context.output.json) {
    context.output.printJson({ success: true, apiUrl, email, message: payload.message ?? "Check your email for a verification link." });
  } else {
    context.output.success("Account created.");
    context.output.info(payload.message ?? "Check your email for a verification link.");
    context.output.bullet("After verifying, sign in with `codemind login`.");
    context.output.bullet("If the verification email links back to the web app, copy the token and run `codemind verify-email --token <token>`.");
  }
  return 0;
}

export async function verifyEmailCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: false });
  let token = stringFlag(context.args, "token") || rest(context)[0];
  if (!token) {
    requireInteractive("Email verification");
    token = await promptLine("Verification token: ");
  }
  if (!token || token.length < 32) throw new UsageError("Verification token looks invalid.");

  const payload = await client.post<ApiEnvelope>("/auth/verify-email", { token });
  if (context.output.json) context.output.printJson({ success: true, message: payload.message ?? "Email verified." });
  else context.output.success(payload.message ?? "Email verified. You can now sign in.");
  return 0;
}

export async function resendVerificationCommand(context: CommandContext): Promise<number> {
  const { client } = createClientBundle(context, { requireSession: false });
  const email = await obtainEmail(context);
  const payload = await client.post<ApiEnvelope>("/auth/resend-verification", { email });
  if (context.output.json) context.output.printJson({ success: true, message: payload.message ?? "Verification email sent." });
  else context.output.success(payload.message ?? "If the account needs verification, a link has been sent.");
  return 0;
}

export async function logoutCommand(context: CommandContext): Promise<number> {
  const credentials = context.config.loadCredentials();
  const sessionToken = process.env.CODEMIND_SESSION || credentials?.sessionToken;

  if (sessionToken) {
    try {
      const { client } = createClientBundle(context, { requireSession: false });
      client.setSessionToken(sessionToken);
      await client.post<ApiEnvelope>("/auth/logout");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!context.output.json) {
        context.output.warn(`Could not revoke the session on the server (${message}). Clearing local credentials anyway.`);
      }
    }
  }

  const removed = context.config.clearCredentials();
  if (context.output.json) {
    context.output.printJson({ success: true, removed, message: "Signed out." });
  } else {
    context.output.success(removed || sessionToken ? "Signed out and cleared local credentials." : "Already signed out.");
  }
  return 0;
}

export async function whoamiCommand(context: CommandContext): Promise<number> {
  const { client, apiUrl } = createClientBundle(context, { requireSession: true });
  const payload = await client.get<MeResponse>("/auth/me");
  const credentials = context.config.loadCredentials();

  if (context.output.json) {
    context.output.printJson({
      success: true,
      apiUrl,
      user: payload.user,
      sessionExpiresAt: credentials?.expiresAt ?? null,
      source: process.env.CODEMIND_SESSION ? "environment" : "stored session",
    });
    return 0;
  }

  context.output.heading("CODEMIND account");
  context.output.keyValue([
    { key: "Email", value: payload.user.email },
    { key: "User ID", value: payload.user.id },
    { key: "Email verified", value: payload.user.emailVerifiedAt ? new Date(payload.user.emailVerifiedAt).toLocaleString() : "no" },
    { key: "Member since", value: new Date(payload.user.createdAt).toLocaleDateString() },
    { key: "Session expires", value: credentials?.expiresAt ? new Date(credentials.expiresAt).toLocaleString() : "server default (7 days)" },
    { key: "API", value: apiUrl },
  ]);
  return 0;
}
