import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Activity, Bell, BrainCircuit, Check, ChevronDown, ChevronRight, Code2, CreditCard,
  Download, Eye, EyeOff, KeyRound, LockKeyhole, Menu, Palette, Shield, Trash2, UserRound, X,
} from "lucide-react";
import { authRequest } from "../auth/auth-request";
import {
  accountSettingsRequest, applyThemePreference, currentThemePreference,
  type SettingsProfile, type SettingsSnapshot, type ThemePreference,
} from "../services/account-settings";
import {
  defaultEditorPreferences, normalizeEditorPreferences, type EditorPreferences,
} from "./editor-preferences";
import "./SettingsPage.css";

type SettingsSection = "account" | "profile" | "security" | "connections" | "ai" | "appearance" | "notifications" | "developer" | "privacy" | "billing";
type ActiveSession = { id: string; createdAt: string; expiresAt: string; current: boolean };
type ModelList = { success: true; models: string[] };

const sections: Array<{ id: SettingsSection; label: string; icon: typeof UserRound }> = [
  { id: "account", label: "Account overview", icon: Activity },
  { id: "profile", label: "Personal profile", icon: UserRound },
  { id: "security", label: "Security", icon: Shield },
  { id: "connections", label: "Connected accounts", icon: KeyRound },
  { id: "ai", label: "AI configuration", icon: BrainCircuit },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "developer", label: "Developer preferences", icon: Code2 },
  { id: "privacy", label: "Privacy", icon: LockKeyhole },
  { id: "billing", label: "Billing", icon: CreditCard },
];

const apiBase = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

function selectedSection(pathname: string): SettingsSection {
  const section = pathname.split("/")[2] as SettingsSection | undefined;
  return sections.some((item) => item.id === section) ? section! : "account";
}

function sectionPath(section: SettingsSection) {
  return section === "account" ? "/settings" : `/settings/${section}`;
}

function messageFrom(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not available" : date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

function ProfileAvatar({ profile }: { profile: SettingsProfile }) {
  const initials = (profile.displayName || profile.username || profile.email).slice(0, 1).toUpperCase();
  return profile.avatarUrl
    ? <img className="settings-avatar" src={profile.avatarUrl} alt="" />
    : <div className="settings-avatar settings-avatar-fallback" aria-hidden="true">{initials}</div>;
}

export default function SettingsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const section = selectedSection(location.pathname);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState(() => {
    const error = new URLSearchParams(window.location.search).get("github_error");
    if (!error) return "";
    const messages: Record<string, string> = {
      already_connected: "That GitHub account is connected to another CODEMIND account.",
      another_account_connected: "Disconnect the current GitHub account before connecting another.",
      not_configured: "GitHub sign-in is not configured yet.",
      state_invalid: "GitHub sign-in could not be verified. Please try again.",
      cancelled: "GitHub sign-in was cancelled.",
      session_changed: "Your session changed during GitHub authorization. Please retry.",
      code_missing: "GitHub authorization did not return a code. Please retry.",
      failed: "GitHub could not be connected. Please try again.",
    };
    return messages[error] || "GitHub could not be connected. Please try again.";
  });
  const [notice, setNotice] = useState(() => new URLSearchParams(window.location.search).get("github") === "connected" ? "GitHub account connected successfully." : "");
  const [profileForm, setProfileForm] = useState({ displayName: "", username: "", avatarUrl: "", bio: "" });
  const [email, setEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [theme, setTheme] = useState<ThemePreference>(() => currentThemePreference());
  const [editorPreferences, setEditorPreferences] = useState<EditorPreferences>(defaultEditorPreferences);
  const [sessions, setSessions] = useState<ActiveSession[] | null>(null);
  const [provider, setProvider] = useState<"ollama" | "gemini">("ollama");
  const [aiModel, setAiModel] = useState("");
  const [models, setModels] = useState<string[] | null>(null);
  const [modelsError, setModelsError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [busy, setBusy] = useState(false);

  const profileDirty = useMemo(() => {
    if (!snapshot) return false;
    return JSON.stringify(profileForm) !== JSON.stringify({
      displayName: snapshot.profile.displayName ?? "",
      username: snapshot.profile.username ?? "",
      avatarUrl: snapshot.profile.avatarUrl ?? "",
      bio: snapshot.profile.bio ?? "",
    });
  }, [profileForm, snapshot]);

  useEffect(() => {
    let active = true;
    if (window.location.search.includes("github")) {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("github");
      cleanUrl.searchParams.delete("github_error");
      window.history.replaceState({}, "", cleanUrl.toString());
    }
    void accountSettingsRequest<SettingsSnapshot>("").then((result) => {
      if (!active) return;
      setSnapshot(result);
      setProfileForm({
        displayName: result.profile.displayName ?? "",
        username: result.profile.username ?? "",
        avatarUrl: result.profile.avatarUrl ?? "",
        bio: result.profile.bio ?? "",
      });
      setEmail(result.profile.email);
      setTheme(result.preferences.theme ?? currentThemePreference());
      setEditorPreferences(normalizeEditorPreferences(result.preferences.editor));
      setProvider(result.ai.provider);
      setAiModel(result.ai.model ?? "");
    }).catch((error: unknown) => {
      if (active) setPageError(messageFrom(error, "Unable to load account settings."));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!profileDirty) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [profileDirty]);

  useEffect(() => {
    if (section !== "security") return;
    let active = true;
    void accountSettingsRequest<{ success: true; sessions: ActiveSession[] }>("/sessions")
      .then((result) => { if (active) setSessions(result.sessions); })
      .catch((error: unknown) => { if (active) { setSessions([]); setNotice(messageFrom(error, "Unable to load active sessions.")); } });
    return () => { active = false; };
  }, [section]);

  useEffect(() => {
    if (section !== "ai") return;
    let active = true;
    void accountSettingsRequest<ModelList>(`/ai/models?provider=${provider}`)
      .then((result) => {
        if (!active) return;
        setModels(result.models);
        setAiModel((current) => result.models.includes(current) ? current : result.models[0] ?? "");
      })
      .catch((error: unknown) => { if (active) { setModels([]); setModelsError(messageFrom(error, "Unable to load available models.")); } });
    return () => { active = false; };
  }, [provider, section, snapshot?.ai.geminiConfigured]);

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setNotice(""); setPageError("");
    try {
      const result = await accountSettingsRequest<{ success: true; profile: SettingsProfile }>("/profile", {
        method: "PATCH",
        body: JSON.stringify({
          displayName: profileForm.displayName.trim() || null,
          username: profileForm.username.trim() || null,
          avatarUrl: profileForm.avatarUrl.trim() || null,
          bio: profileForm.bio.trim() || null,
        }),
      });
      setSnapshot((current) => current ? { ...current, profile: result.profile } : current);
      setProfileForm({
        displayName: result.profile.displayName ?? "",
        username: result.profile.username ?? "",
        avatarUrl: result.profile.avatarUrl ?? "",
        bio: result.profile.bio ?? "",
      });
      setNotice("Profile changes saved.");
    } catch (error) { setPageError(messageFrom(error, "Unable to save profile changes.")); }
    finally { setBusy(false); }
  }

  function cancelProfile() {
    if (!snapshot) return;
    setProfileForm({
      displayName: snapshot.profile.displayName ?? "",
      username: snapshot.profile.username ?? "",
      avatarUrl: snapshot.profile.avatarUrl ?? "",
      bio: snapshot.profile.bio ?? "",
    });
    setPageError("");
    setNotice("");
  }

  async function updateEmail(event: FormEvent) {
    event.preventDefault();
    if (!snapshot || email.trim().toLowerCase() === snapshot.profile.email.toLowerCase()) return;
    setBusy(true); setNotice(""); setPageError("");
    try {
      const result = await authRequest<{ message: string }>("/me", {
        method: "PATCH",
        body: JSON.stringify({ email, currentPassword: emailPassword }),
      });
      setNotice(result.message);
      setEmailPassword("");
    } catch (error) { setPageError(messageFrom(error, "Unable to update email.")); }
    finally { setBusy(false); }
  }

  async function savePreferences(body: { theme?: ThemePreference; editor?: EditorPreferences }) {
    setBusy(true); setPageError(""); setNotice("");
    try {
      const result = await accountSettingsRequest<{ success: true; preferences: SettingsSnapshot["preferences"] }>("/preferences", {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setSnapshot((current) => current ? { ...current, preferences: result.preferences } : current);
      if (body.theme) {
        setTheme(body.theme);
        applyThemePreference(body.theme);
      }
      if (body.editor) {
        setEditorPreferences(normalizeEditorPreferences(result.preferences.editor));
        localStorage.setItem("codemind-ide-editor-settings", JSON.stringify(normalizeEditorPreferences(result.preferences.editor)));
      }
      setNotice("Preferences saved.");
    } catch (error) { setPageError(messageFrom(error, "Unable to save preferences.")); }
    finally { setBusy(false); }
  }

  async function saveAI(event: FormEvent) {
    event.preventDefault();
    if (!aiModel) { setPageError("Choose an available model before saving."); return; }
    setBusy(true); setNotice(""); setPageError("");
    try {
      const result = await accountSettingsRequest<{ success: true; ai: SettingsSnapshot["ai"] }>("/ai", {
        method: "PATCH",
        body: JSON.stringify({ provider, model: aiModel }),
      });
      setSnapshot((current) => current ? { ...current, ai: { ...current.ai, ...result.ai } } : current);
      setNotice("AI provider preferences saved.");
    } catch (error) { setPageError(messageFrom(error, "Unable to save AI configuration.")); }
    finally { setBusy(false); }
  }

  async function saveGeminiKey() {
    setBusy(true); setNotice(""); setPageError("");
    try {
      await accountSettingsRequest("/ai/gemini-key", { method: "PUT", body: JSON.stringify({ apiKey }) });
      setApiKey("");
      setSnapshot((current) => current ? { ...current, ai: { ...current.ai, geminiConfigured: true, geminiCredentialSource: "account" } } : current);
      setProvider("gemini");
      setNotice("Gemini credential saved securely. The key is not available to the browser after saving.");
    } catch (error) { setPageError(messageFrom(error, "Unable to save Gemini API key.")); }
    finally { setBusy(false); }
  }

  async function testAI() {
    setBusy(true); setNotice(""); setPageError("");
    try {
      const result = await accountSettingsRequest<{ success: true; message: string }>("/ai/test", { method: "POST" });
      setNotice(result.message);
    } catch (error) { setPageError(messageFrom(error, "AI provider connection failed.")); }
    finally { setBusy(false); }
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (passwords.newPassword !== passwords.confirmPassword) { setPageError("New password and confirmation do not match."); return; }
    setBusy(true); setNotice(""); setPageError("");
    try {
      const result = await accountSettingsRequest<{ success: true; message: string }>("/password", {
        method: "POST",
        body: JSON.stringify({
          ...(snapshot?.security.hasPassword ? { currentPassword: passwords.currentPassword } : {}),
          newPassword: passwords.newPassword,
        }),
      });
      setPasswords({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setSnapshot((current) => current ? { ...current, security: { hasPassword: true } } : current);
      setNotice(result.message);
      await loadSessions();
    } catch (error) { setPageError(messageFrom(error, "Unable to update password.")); }
    finally { setBusy(false); }
  }

  async function loadSessions() {
    const result = await accountSettingsRequest<{ success: true; sessions: ActiveSession[] }>("/sessions");
    setSessions(result.sessions);
  }

  async function revokeOtherSessions() {
    if (!window.confirm("Sign out all other active CODEMIND sessions? Your current session will remain active.")) return;
    setBusy(true); setPageError(""); setNotice("");
    try {
      const result = await accountSettingsRequest<{ success: true; revoked: number }>("/sessions/others", { method: "DELETE" });
      await loadSessions();
      setNotice(`${result.revoked} other session${result.revoked === 1 ? "" : "s"} signed out.`);
    } catch (error) { setPageError(messageFrom(error, "Unable to revoke other sessions.")); }
    finally { setBusy(false); }
  }

  async function revokeSession(id: string) {
    if (!window.confirm("Sign out this session?")) return;
    setBusy(true); setPageError(""); setNotice("");
    try {
      await accountSettingsRequest(`/sessions/${id}`, { method: "DELETE" });
      await loadSessions();
      setNotice("Session signed out.");
    } catch (error) { setPageError(messageFrom(error, "Unable to revoke this session.")); }
    finally { setBusy(false); }
  }

  async function testGitHub() {
    setBusy(true); setNotice(""); setPageError("");
    try {
      const result = await accountSettingsRequest<{ success: true; message: string; username: string }>("/connections/github/test", { method: "POST" });
      setNotice(`${result.message} Connected as @${result.username}.`);
    } catch (error) { setPageError(messageFrom(error, "Unable to test the GitHub connection.")); }
    finally { setBusy(false); }
  }

  async function disconnectGitHub() {
    if (!window.confirm("Disconnect GitHub? Repository source files already synchronized to CODEMIND will remain, but future private repository access and synchronization will stop.")) return;
    setBusy(true); setNotice(""); setPageError("");
    try {
      const response = await fetch(`${apiBase}/auth/github`, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      const result = await response.json() as { success?: boolean; message?: string };
      if (!response.ok || !result.success) throw new Error(result.message || "Unable to disconnect GitHub.");
      const refreshed = await accountSettingsRequest<SettingsSnapshot>("");
      setSnapshot(refreshed);
      setNotice("GitHub account disconnected.");
    } catch (error) { setPageError(messageFrom(error, "Unable to disconnect GitHub.")); }
    finally { setBusy(false); }
  }

  async function exportAccount() {
    setBusy(true); setPageError(""); setNotice("");
    try {
      const response = await fetch(`${apiBase}/settings/export`, { credentials: "include" });
      if (!response.ok) {
        const result = await response.json() as { message?: string };
        throw new Error(result.message || "Unable to export account data.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `codemind-account-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setNotice("Your account export has been downloaded.");
    } catch (error) { setPageError(messageFrom(error, "Unable to export account data.")); }
    finally { setBusy(false); }
  }

  async function deleteAccount(event: FormEvent) {
    event.preventDefault();
    if (deleteConfirmation !== "DELETE MY ACCOUNT") { setPageError("Enter DELETE MY ACCOUNT exactly to confirm."); return; }
    if (!window.confirm("This permanently removes your CODEMIND account, workspaces, conversations, connected account records, and downloaded repository copies. This cannot be undone. Continue?")) return;
    setBusy(true); setPageError("");
    try {
      await accountSettingsRequest("/account", {
        method: "DELETE",
        body: JSON.stringify({ confirmation: deleteConfirmation, ...(deletePassword ? { password: deletePassword } : {}) }),
      });
      navigate("/", { replace: true });
    } catch (error) { setPageError(messageFrom(error, "Unable to delete your account.")); }
    finally { setBusy(false); }
  }

  if (loading) return <div className="settings-loading" role="status">Loading account settings…</div>;
  if (!snapshot) return <main className="settings-page"><div className="settings-alert settings-alert-error" role="alert">{pageError || "Account settings are unavailable."}</div><Link to="/dashboard">Return to dashboard</Link></main>;

  const title = sections.find((item) => item.id === section)?.label ?? "Account overview";
  const profile = snapshot.profile;
  const githubStart = `${apiBase}/auth/github/start?intent=link`;

  return <main className="settings-page">
    <header className="settings-heading">
      <div>
        <p className="settings-eyebrow">YOUR ACCOUNT</p>
        <h1>Settings</h1>
        <p>Manage your CODEMIND profile, security, and development workspace.</p>
      </div>
      <button className="settings-mobile-menu" aria-expanded={sidebarOpen} aria-controls="settings-navigation" onClick={() => setSidebarOpen((open) => !open)}>
        {sidebarOpen ? <X size={17} /> : <Menu size={17} />} Settings sections <ChevronDown size={15} />
      </button>
    </header>
    {pageError && <div className="settings-alert settings-alert-error" role="alert">{pageError}</div>}
    {notice && <div className="settings-alert settings-alert-success" role="status"><Check size={16} />{notice}<button onClick={() => setNotice("")} aria-label="Dismiss message"><X size={14} /></button></div>}
    <div className="settings-layout">
      <aside id="settings-navigation" className={`settings-navigation ${sidebarOpen ? "settings-navigation-open" : ""}`}>
        <p className="settings-navigation-label">SETTINGS</p>
        <nav aria-label="Account settings">
          {sections.map(({ id, label, icon: Icon }) => <NavLink
            key={id}
            to={sectionPath(id)}
            end={id === "account"}
            onClick={() => setSidebarOpen(false)}
            className={({ isActive }) => `settings-nav-link ${isActive || section === id ? "active" : ""}`}
          ><Icon size={17} /><span>{label}</span>{section === id && <ChevronRight className="settings-nav-current" size={15} />}</NavLink>)}
        </nav>
        <div className="settings-nav-help"><span>Need help?</span><p>Visit the <Link to="/assistant">NEXUS assistant</Link> for development questions.</p></div>
      </aside>
      <section className="settings-content" aria-labelledby="settings-section-title">
        <div className="settings-section-heading"><div><p className="settings-eyebrow">SETTINGS</p><h2 id="settings-section-title">{title}</h2></div></div>

        {section === "account" && <div className="settings-stack">
          <article className="settings-card account-summary-card">
            <div className="account-summary-profile"><ProfileAvatar profile={profile} /><div><h3>{profile.displayName || profile.username || "Your CODEMIND account"}</h3><p>{profile.email}</p>{profile.username && <small>@{profile.username}</small>}</div></div>
            <Link className="settings-button settings-button-secondary" to="/settings/profile">Edit profile</Link>
          </article>
          <div className="settings-overview-grid">
            <article className="settings-card"><h3>Account details</h3><dl className="settings-definition-list">
              <div><dt>Email verification</dt><dd><span className={`settings-status-dot ${profile.emailVerifiedAt ? "is-connected" : "is-warning"}`} />{profile.emailVerifiedAt ? "Verified" : "Not verified"}</dd></div>
              <div><dt>Account created</dt><dd>{formatDate(profile.createdAt)}</dd></div>
              <div><dt>Account status</dt><dd><span className="settings-status-dot is-connected" />Active</dd></div>
            </dl></article>
            <article className="settings-card"><h3>Connected accounts</h3><div className="settings-connection-summary"><span className="settings-provider-mark">GH</span><div><strong>GitHub</strong><small>{snapshot.connections.github ? `Connected as @${snapshot.connections.github.username}` : "Not connected"}</small></div><Link to="/settings/connections">{snapshot.connections.github ? "Manage" : "Connect"}</Link></div>
              <div className="settings-connection-summary"><span className="settings-provider-mark netlify-mark">N</span><div><strong>Netlify</strong><small>{snapshot.connections.netlify ? `Connected to ${snapshot.connections.netlify.siteName}` : "Not connected"}</small></div><Link to="/ide">Manage in IDE</Link></div>
            </article>
          </div>
          <article className="settings-card settings-shortcuts"><h3>Workspace shortcuts</h3><div><Link to="/ide"><Code2 size={17} /> Open NEXUS IDE <ChevronRight size={15} /></Link><Link to="/assistant"><BrainCircuit size={17} /> Open NEXUS AI <ChevronRight size={15} /></Link></div></article>
        </div>}

        {section === "profile" && <div className="settings-stack">
          <form className="settings-card settings-form" onSubmit={(event) => void saveProfile(event)}>
            <div className="settings-card-heading"><div><h3>Personal information</h3><p>These details are associated with your CODEMIND account.</p></div><ProfileAvatar profile={{ ...profile, displayName: profileForm.displayName || null, username: profileForm.username || null, avatarUrl: profileForm.avatarUrl || null }} /></div>
            <div className="settings-form-grid">
              <label>Display name<input maxLength={80} value={profileForm.displayName} onChange={(event) => setProfileForm((old) => ({ ...old, displayName: event.target.value }))} placeholder="How should we address you?" /></label>
              <label>Username<input minLength={3} maxLength={30} pattern="[A-Za-z0-9_]{3,30}" value={profileForm.username} onChange={(event) => setProfileForm((old) => ({ ...old, username: event.target.value }))} placeholder="3–30 letters, numbers, or underscores" /><small>Unique, public account handle.</small></label>
              <label className="settings-form-wide">Profile picture URL<input type="url" maxLength={2048} value={profileForm.avatarUrl} onChange={(event) => setProfileForm((old) => ({ ...old, avatarUrl: event.target.value }))} placeholder="https://example.com/avatar.png" /><small>Use an HTTPS image URL. The image is loaded by your browser.</small></label>
              <label className="settings-form-wide">Bio<textarea maxLength={500} rows={4} value={profileForm.bio} onChange={(event) => setProfileForm((old) => ({ ...old, bio: event.target.value }))} placeholder="A short introduction (up to 500 characters)" /></label>
            </div>
            <div className="settings-form-actions">{profileDirty && <span>Unsaved changes</span>}<button type="button" className="settings-button settings-button-secondary" disabled={!profileDirty || busy} onClick={cancelProfile}>Cancel</button><button className="settings-button settings-button-primary" disabled={!profileDirty || busy}>{busy ? "Saving…" : "Save changes"}</button></div>
          </form>
          <form className="settings-card settings-form" onSubmit={(event) => void updateEmail(event)}>
            <div><h3>Email address</h3><p>Your current email remains active until you verify the new address.</p></div>
            <label>Email address<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label>Current password<input type="password" autoComplete="current-password" required maxLength={128} value={emailPassword} onChange={(event) => setEmailPassword(event.target.value)} /></label>
            <div className="settings-form-actions"><span>{profile.emailVerifiedAt ? "Verified address" : "Verification pending"}</span><button className="settings-button settings-button-primary" disabled={busy || email.trim().toLowerCase() === profile.email.toLowerCase()}>{busy ? "Sending…" : "Request email change"}</button></div>
          </form>
        </div>}

        {section === "security" && <div className="settings-stack">
          <form className="settings-card settings-form" onSubmit={(event) => void savePassword(event)}>
            <div><h3>{snapshot.security.hasPassword ? "Change password" : "Set a password"}</h3><p>Use at least 12 characters. Changing your password signs out other active sessions.</p></div>
            {snapshot.security.hasPassword && <label>Current password<input type="password" autoComplete="current-password" required value={passwords.currentPassword} onChange={(event) => setPasswords((old) => ({ ...old, currentPassword: event.target.value }))} /></label>}
            <div className="settings-form-grid">
              <label>New password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={passwords.newPassword} onChange={(event) => setPasswords((old) => ({ ...old, newPassword: event.target.value }))} /></label>
              <label>Confirm new password<input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={passwords.confirmPassword} onChange={(event) => setPasswords((old) => ({ ...old, confirmPassword: event.target.value }))} /></label>
            </div>
            <div className="settings-form-actions"><button className="settings-button settings-button-primary" disabled={busy}>{busy ? "Updating…" : snapshot.security.hasPassword ? "Update password" : "Set password"}</button></div>
          </form>
          <article className="settings-card">
            <div className="settings-card-heading"><div><h3>Active sessions</h3><p>Review and revoke sessions signed in to your account. Session credentials are never displayed.</p></div><button className="settings-button settings-button-secondary" disabled={busy || sessions === null || sessions.filter((session) => !session.current).length === 0} onClick={() => void revokeOtherSessions()}>Sign out others</button></div>
            {sessions === null ? <p className="settings-muted">Loading sessions…</p> : sessions.length ? <div className="settings-session-list">{sessions.map((session) => <div className="settings-session-row" key={session.id}><span className="settings-session-icon"><Activity size={17} /></span><div><strong>{session.current ? "This device" : "Active session"}</strong><small>Signed in {formatDate(session.createdAt)} · Expires {formatDate(session.expiresAt)}</small></div>{session.current ? <span className="settings-current-session">Current</span> : <button className="settings-text-danger" disabled={busy} onClick={() => void revokeSession(session.id)}>Revoke</button>}</div>)}</div> : <p className="settings-muted">No active sessions found.</p>}
          </article>
          <article className="settings-card settings-unavailable"><h3>Two-factor authentication</h3><p>Two-factor authentication is not currently supported by CODEMIND. No inactive or simulated controls are shown.</p><span>Not available</span></article>
        </div>}

        {section === "connections" && <div className="settings-stack">
          <article className="settings-card settings-provider-card">
            <div className="settings-provider-header"><span className="settings-provider-mark settings-provider-large">GH</span><div><h3>GitHub</h3><p>Connect repositories, import private projects, and synchronize source files.</p></div><span className={`settings-connection-badge ${snapshot.connections.github ? "connected" : ""}`}>{snapshot.connections.github ? "Connected" : "Not connected"}</span></div>
            <div className="settings-permission-note"><strong>Permissions</strong><p>CODEMIND requests repository access and basic account identity to list and download repositories. Access tokens stay encrypted on the API server and are never sent to the browser.</p></div>
            {snapshot.connections.github ? <div className="settings-connected-details"><span><span className="settings-status-dot is-connected" />Connected as <strong>@{snapshot.connections.github.username}</strong></span><span>Linked {formatDate(snapshot.connections.github.createdAt)}</span><div className="settings-form-actions"><button className="settings-button settings-button-secondary" disabled={busy} onClick={() => void testGitHub()}>{busy ? "Checking…" : "Test connection"}</button><button className="settings-button settings-button-danger" disabled={busy} onClick={() => void disconnectGitHub()}>Disconnect GitHub</button></div></div> : <div className="settings-form-actions"><a className="settings-button settings-button-primary" href={githubStart}>Connect GitHub</a></div>}
          </article>
          <article className="settings-card settings-provider-card">
            <div className="settings-provider-header"><span className="settings-provider-mark netlify-mark settings-provider-large">N</span><div><h3>Netlify</h3><p>{snapshot.connections.netlify ? `Connected site: ${snapshot.connections.netlify.siteName}` : "Netlify deployment connections are managed from the NEXUS IDE."}</p></div><span className={`settings-connection-badge ${snapshot.connections.netlify ? "connected" : ""}`}>{snapshot.connections.netlify ? "Connected" : "Not connected"}</span></div>
            <Link className="settings-button settings-button-secondary" to="/ide">Open NEXUS IDE</Link>
          </article>
        </div>}

        {section === "ai" && <div className="settings-stack">
          <article className="settings-card settings-ai-context"><div className="settings-ai-icon"><BrainCircuit size={20} /></div><div><h3>Configure NEXUS AI</h3><p>Choose an available local Ollama model or configure a Gemini cloud credential. Provider access is performed by the CODEMIND API.</p></div></article>
          <form className="settings-card settings-form" onSubmit={(event) => void saveAI(event)}>
            <div><h3>Provider and model</h3><p>Only models discovered from the configured provider are selectable.</p></div>
            <div className="settings-form-grid">
              <label>AI provider<select value={provider} onChange={(event) => { setProvider(event.target.value as "ollama" | "gemini"); setModels(null); setAiModel(""); }}><option value="ollama">Ollama · local inference</option><option value="gemini">Gemini · cloud inference</option></select></label>
              <label>Available model<select value={aiModel} disabled={models === null || !models.length} onChange={(event) => setAiModel(event.target.value)}><option value="">{models === null ? "Loading available models…" : models.length ? "Select a model" : "No models available"}</option>{models?.map((model) => <option value={model} key={model}>{model}</option>)}</select></label>
            </div>
            {provider === "ollama" ? <div className="settings-configured-endpoint"><strong>Ollama endpoint configured on API server</strong><code>{snapshot.ai.ollamaEndpoint}</code><small>Endpoint changes are managed by the server operator to protect internal network access.</small></div> :
              <div className="settings-key-form">
                <label>Gemini API key<input type={showApiKey ? "text" : "password"} autoComplete="new-password" minLength={16} maxLength={512} value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={snapshot.ai.geminiConfigured ? "A key is configured; enter a new key to replace it" : "Paste a Google AI API key"} /></label>
                <button type="button" className="settings-icon-button" onClick={() => setShowApiKey((value) => !value)} aria-label={showApiKey ? "Hide API key" : "Show API key"}>{showApiKey ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                <button type="button" className="settings-button settings-button-secondary" disabled={busy || !apiKey} onClick={() => void saveGeminiKey()}>{busy ? "Saving…" : "Save key securely"}</button>
                <small>{snapshot.ai.geminiConfigured ? `Key configured (${snapshot.ai.geminiCredentialSource === "server" ? "server-managed" : "account-managed"}). The key itself cannot be viewed.` : "Gemini requires a valid API key. It is encrypted at rest and never returned to the frontend."}</small>
              </div>}
            {modelsError && <p className="settings-inline-error" role="alert">{modelsError}</p>}
            <button type="button" className="settings-text-button" disabled={models === null} onClick={() => { setModels(null); setModelsError(""); void accountSettingsRequest<ModelList>(`/ai/models?provider=${provider}`).then((result) => { setModels(result.models); setAiModel((current) => result.models.includes(current) ? current : result.models[0] ?? ""); }).catch((error: unknown) => { setModels([]); setModelsError(messageFrom(error, "Unable to load models.")); }); }}>{models === null ? "Loading models…" : "Refresh model list"}</button>
            <div className="settings-form-actions"><button className="settings-button settings-button-primary" disabled={busy || !aiModel}>{busy ? "Saving…" : "Save AI preferences"}</button><button type="button" className="settings-button settings-button-secondary" disabled={busy} onClick={() => void testAI()}>{busy ? "Testing…" : "Test connection"}</button></div>
          </form>
        </div>}

        {section === "appearance" && <div className="settings-stack">
          <article className="settings-card settings-form">
            <div><h3>Application theme</h3><p>Choose how CODEMIND looks across the dashboard and settings. System follows this device’s appearance.</p></div>
            <div className="settings-theme-options" role="radiogroup" aria-label="Application theme">
              {(["light", "dark", "system"] as const).map((option) => <label key={option} className={`settings-theme-option ${theme === option ? "selected" : ""}`}><input type="radio" name="theme" value={option} checked={theme === option} onChange={() => { setTheme(option); applyThemePreference(option); void savePreferences({ theme: option }); }} /><span className={`settings-theme-preview theme-preview-${option}`} /><strong>{option[0].toUpperCase() + option.slice(1)}</strong><small>{option === "system" ? "Use device setting" : `${option[0].toUpperCase() + option.slice(1)} appearance`}</small></label>)}
            </div>
          </article>
          <article className="settings-card settings-unavailable"><h3>Accent color</h3><p>CODEMIND currently uses its electric blue brand accent. Custom accent colors are not supported.</p></article>
        </div>}

        {section === "notifications" && <div className="settings-stack">
          <article className="settings-card settings-unavailable"><div className="settings-availability-icon"><Bell size={20} /></div><h3>Notification preferences</h3><p>Product updates and configurable notification preferences are not available yet. CODEMIND continues to send required account emails such as verification and password-reset messages.</p><span>Required account emails remain enabled</span></article>
        </div>}

        {section === "developer" && <form className="settings-card settings-form" onSubmit={(event) => { event.preventDefault(); void savePreferences({ editor: editorPreferences }); }}>
          <div><h3>Editor preferences</h3><p>Saved to your account and applied to Monaco when you open the IDE.</p></div>
          <div className="settings-form-grid">
            <label>Font size<input type="number" min={10} max={32} value={editorPreferences.fontSize} onChange={(event) => setEditorPreferences((current) => normalizeEditorPreferences({ ...current, fontSize: Number(event.target.value) }))} /></label>
            <label>Tab size<input type="number" min={1} max={8} value={editorPreferences.tabSize} onChange={(event) => setEditorPreferences((current) => normalizeEditorPreferences({ ...current, tabSize: Number(event.target.value) }))} /></label>
            <label>Word wrap<select value={editorPreferences.wordWrap} onChange={(event) => setEditorPreferences((current) => ({ ...current, wordWrap: event.target.value === "on" ? "on" : "off" }))}><option value="off">Off</option><option value="on">On</option></select></label>
          </div>
          <div className="settings-toggle-list">
            <label><span><strong>Minimap</strong><small>Show a code overview alongside the editor.</small></span><input type="checkbox" checked={editorPreferences.minimap} onChange={(event) => setEditorPreferences((current) => ({ ...current, minimap: event.target.checked }))} /></label>
            <label><span><strong>Format on save</strong><small>Format supported files when you save.</small></span><input type="checkbox" checked={editorPreferences.formatOnSave} onChange={(event) => setEditorPreferences((current) => ({ ...current, formatOnSave: event.target.checked }))} /></label>
            <label><span><strong>Spell assistance</strong><small>Check prose and comments without rewriting code.</small></span><input type="checkbox" checked={editorPreferences.spellCheck} onChange={(event) => setEditorPreferences((current) => ({ ...current, spellCheck: event.target.checked }))} /></label>
            <label><span><strong>Autocomplete</strong><small>Show Monaco language suggestions while typing.</small></span><input type="checkbox" checked={editorPreferences.autocomplete} onChange={(event) => setEditorPreferences((current) => ({ ...current, autocomplete: event.target.checked }))} /></label>
          </div>
          <div className="settings-form-actions"><button className="settings-button settings-button-primary" disabled={busy}>{busy ? "Saving…" : "Save editor preferences"}</button></div>
        </form>}

        {section === "privacy" && <div className="settings-stack">
          <article className="settings-card"><div className="settings-card-heading"><div><h3>Export account data</h3><p>Download your profile, preferences, repository metadata, workspace files (excluding credential files), and NEXUS conversations.</p></div><Download size={19} /></div><button className="settings-button settings-button-secondary" disabled={busy} onClick={() => void exportAccount()}>{busy ? "Preparing…" : "Download account export"}</button></article>
          <article className="settings-card settings-unavailable"><h3>Data retention</h3><p>CODEMIND retains account data while your account is active. Workspace and conversation records are removed when the account is deleted. Repository content stored locally is limited to repositories owned by your account.</p></article>
          <article className="settings-danger-card"><div className="settings-danger-heading"><span><Trash2 size={18} /></span><div><h3>Delete account</h3><p>Permanently remove your account and associated CODEMIND data.</p></div></div>
            <div className="settings-danger-details"><strong>This will remove:</strong><ul><li>Your profile and account settings.</li><li>Your standalone workspaces and saved files.</li><li>Your repository records and CODEMIND-stored repository copies.</li><li>Your NEXUS conversations, sessions, and connected-account credentials.</li></ul><p>It will not delete repositories from GitHub or resources owned by other users.</p></div>
            <form className="settings-form" onSubmit={(event) => void deleteAccount(event)}>
              {snapshot.security.hasPassword ? <label>Current password<input type="password" autoComplete="current-password" value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} required /></label> : <p>Your GitHub sign-in must be recent (within 15 minutes) to delete this account. Sign out and sign in again if needed.</p>}
              <label>Type <code>DELETE MY ACCOUNT</code> to confirm<input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} required autoComplete="off" /></label>
              <button className="settings-button settings-button-danger" disabled={busy || deleteConfirmation !== "DELETE MY ACCOUNT"}>{busy ? "Deleting…" : "Delete my account"}</button>
            </form>
          </article>
        </div>}

        {section === "billing" && <div className="settings-stack"><article className="settings-card settings-unavailable"><div className="settings-availability-icon"><CreditCard size={20} /></div><h3>Billing is not enabled</h3><p>CODEMIND does not currently have subscriptions, payment processing, or billing records. No prices or plans are being shown.</p><span>Not configured</span></article></div>}
      </section>
    </div>
  </main>;
}
