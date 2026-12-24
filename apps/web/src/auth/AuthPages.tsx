import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { BrainCircuit, GitBranch } from "lucide-react";
import { useAuth } from "./useAuth";
import { authRequest } from "./auth-request";
import { authenticatedDestination } from "./redirect";

type Mode = "login" | "register" | "forgot" | "reset" | "verify";
export function AuthPage({ mode }: { mode: Mode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState(() => {
    const state = location.state as { message?: unknown } | null;
    return typeof state?.message === "string" ? state.message : "";
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { login, refresh } = useAuth();
  const token = new URLSearchParams(location.search).get("token") || "";
  const next = new URLSearchParams(location.search).get("next");
  const destination = authenticatedDestination(next);
  const nextQuery = next ? `?next=${encodeURIComponent(next)}` : "";
  const githubError = new URLSearchParams(location.search).get("github_error");
  const githubErrorMessages: Record<string, string> = {
    not_configured: "GitHub sign-in is not configured yet.",
    state_invalid: "GitHub sign-in could not be verified. Please try again.",
    cancelled: "GitHub sign-in was cancelled.",
    link_required: "An account already uses that email. Sign in with email, then connect GitHub in Settings.",
    sign_in_required: "Sign in before connecting a GitHub account.",
    failed: "GitHub sign-in could not be completed. Please try again.",
  };
  const title = { login: "Welcome back", register: "Create your account", forgot: "Reset your password", reset: "Choose a new password", verify: "Verify your email" }[mode];
  useEffect(() => { document.title = `${title} | CODEMIND`; }, [title]);

  async function submit(event: FormEvent) {
    event.preventDefault(); setError(""); setMessage(""); setBusy(true);
    try {
      if (mode === "login") {
        await login(email, password);
        navigate(destination, { replace: true });
      } else if (mode === "register") {
        const result = await authRequest<{ message: string }>("/register", { method: "POST", body: JSON.stringify({ displayName, email, password, next: destination }) });
        setMessage(result.message);
      } else if (mode === "forgot") {
        const result = await authRequest<{ message: string }>("/forgot-password", { method: "POST", body: JSON.stringify({ email, next: destination }) });
        setMessage(result.message);
      } else if (mode === "reset") {
        const result = await authRequest<{ message: string }>("/reset-password", { method: "POST", body: JSON.stringify({ token, password }) });
        setMessage(result.message);
      } else {
        await authRequest("/verify-email", { method: "POST", body: JSON.stringify({ token }) });
        const verifiedUser = await refresh();
        if (verifiedUser) navigate(destination, { replace: true });
        else navigate("/login", { replace: true, state: { message: "Email verified successfully. You can now sign in to CODEMIND." } });
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The request could not be completed."); }
    finally { setBusy(false); }
  }

  async function resendVerification() {
    setError(""); setMessage(""); setBusy(true);
    try {
      const result = await authRequest<{ message: string }>("/resend-verification", { method: "POST", body: JSON.stringify({ email, next: destination }) });
      setMessage(result.message);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to resend verification email."); }
    finally { setBusy(false); }
  }

  return <main className="auth-page"><Link className="auth-brand" to="/"><span><BrainCircuit size={21} /></span> CODEMIND</Link>
    <section className="auth-card"><p className="eyebrow">SECURE WORKSPACE</p><h1>{title}</h1>
      {mode === "verify" && !token ? <p className="auth-copy">This verification link is missing its token. Open the complete link from your email.</p> :
        <form onSubmit={(event) => void submit(event)}>
          {(mode === "login" || mode === "register") && <>
            {githubError && <p className="auth-error" role="alert">{githubErrorMessages[githubError] || "GitHub sign-in could not be completed."}</p>}
            <a className="auth-github" href={`${import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "")}/auth/github/start?intent=login${next ? `&next=${encodeURIComponent(next)}` : ""}`}><GitBranch size={18} /> Continue with GitHub</a>
            <div className="auth-divider"><span>or use email</span></div>
          </>}
          {(mode === "login" || mode === "register" || mode === "forgot") && <label>Email address<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
          {mode === "register" && <label>Your name<input type="text" autoComplete="name" required maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>}
          {(mode === "login" || mode === "register" || mode === "reset") && <label>{mode === "reset" ? "New password" : "Password"}<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={mode === "login" ? 1 : 12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />{mode !== "login" && <small>Use at least 12 characters.</small>}</label>}
          {message && <p className="auth-message" role="status">{message}</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" disabled={busy || (mode === "verify" && !token)}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : mode === "register" ? "Create account" : mode === "forgot" ? "Send reset link" : mode === "reset" ? "Update password" : "Verify email"}</button>
          {mode === "login" && error.toLowerCase().includes("verify your email") && <button type="button" className="auth-secondary" disabled={busy || !email} onClick={() => void resendVerification()}>Resend verification email</button>}
        </form>}
      <div className="auth-links">{mode === "login" && <><Link to={`/forgot-password${nextQuery}`}>Forgot password?</Link><span>New to CODEMIND? <Link to={`/signup${nextQuery}`}>Create an account</Link></span></>}{mode === "register" && <span>Already registered? <Link to={`/login${nextQuery}`}>Sign in</Link></span>}{(mode === "forgot" || mode === "reset" || mode === "verify") && <Link to={`/login${nextQuery}`}>Return to sign in</Link>}</div>
    </section>
  </main>;
}

export function ProfilePage() {
  const { user, logout } = useAuth();
  const [email, setEmail] = useState(user?.email ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [message, setMessage] = useState(() => new URLSearchParams(window.location.search).get("github") === "connected" ? "GitHub account connected successfully." : "");
  const [error, setError] = useState(() => {
    const githubError = new URLSearchParams(window.location.search).get("github_error");
    if (!githubError) return "";
    return githubError === "already_connected"
      ? "That GitHub account is connected to another CODEMIND account."
      : githubError === "another_account_connected"
        ? "Disconnect the current GitHub account before connecting another."
        : githubError === "not_configured"
          ? "GitHub sign-in is not configured yet."
          : "GitHub could not be connected. Please try again.";
  });
  const [githubUsername, setGithubUsername] = useState<string | null>(null);
  const [hasPassword, setHasPassword] = useState(true);
  const [githubLoading, setGithubLoading] = useState(true);
  const [githubBusy, setGithubBusy] = useState(false);
  async function refreshGitHub() {
    try {
      const response = await fetch(`${import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "")}/auth/github`, { credentials: "include" });
      const data = await response.json() as { success?: boolean; connection?: { username: string } | null; hasPassword?: boolean };
      if (response.ok && data.success) { setGithubUsername(data.connection?.username ?? null); setHasPassword(data.hasPassword ?? true); }
    } catch { /* the profile form remains usable while connection status is unavailable */ }
    finally { setGithubLoading(false); }
  }
  useEffect(() => {
    void Promise.resolve().then(refreshGitHub);
    const url = new URL(window.location.href);
    url.searchParams.delete("github"); url.searchParams.delete("github_error");
    window.history.replaceState({}, "", url.toString());
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault(); setMessage(""); setError("");
    try {
      const result = await authRequest<{ message: string }>("/me", { method: "PATCH", body: JSON.stringify({ email, currentPassword }) });
      setMessage(result.message); setCurrentPassword("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to update profile."); }
  }
  return <main className="profile-page"><section className="auth-card"><p className="eyebrow">ACCOUNT</p><h1>Your settings</h1><form onSubmit={(event) => void save(event)}><label>New email address<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label><label>Current password<input type="password" autoComplete="current-password" required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label><p className="auth-copy">Your current email remains active until you verify the new address.</p>{message && <p className="auth-message">{message}</p>}{error && <p className="auth-error">{error}</p>}<button className="auth-submit">Request email change</button></form>
    <section className="github-settings"><div><p className="eyebrow">CONNECTED ACCOUNT</p><h2>GitHub</h2><p>{githubLoading ? "Checking connection…" : githubUsername ? `Connected as @${githubUsername}. Private repositories are available to this account.` : "Connect GitHub to browse and import repositories you can access."}</p>{githubUsername && !hasPassword && <p>GitHub is your only sign-in method. If you disconnect it, use Forgot password on the sign-in page to set a password before signing in again.</p>}</div>
      {githubUsername ? <button className="auth-secondary" disabled={githubBusy} onClick={() => { if (!window.confirm("Disconnect GitHub from this account?")) return; setGithubBusy(true); void fetch(`${import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "")}/auth/github`, { method: "DELETE", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) }).then(async (response) => { const data = await response.json(); if (!response.ok || !data.success) throw new Error(data.message || "Unable to disconnect GitHub."); setGithubUsername(null); setMessage("GitHub account disconnected. Use Forgot password to set a password if this was your only sign-in method."); }).catch((reason) => setError(reason instanceof Error ? reason.message : "Unable to disconnect GitHub.")).finally(() => setGithubBusy(false)); }}>{githubBusy ? "Please wait…" : "Disconnect GitHub"}</button> : <a className="auth-github" href={`${import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "")}/auth/github/start?intent=link`}><GitBranch size={18} /> Connect GitHub</a>}
    </section>
    <button className="profile-logout" onClick={() => void logout().catch((reason) => setError(reason instanceof Error ? reason.message : "Unable to sign out."))}>Sign out</button></section></main>;
}

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="auth-loading">Loading your workspace…</div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}`} replace />;
  return children;
}
