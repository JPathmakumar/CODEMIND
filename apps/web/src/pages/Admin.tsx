import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../auth/useAuth";
import MembersPanel from "./MembersPanel";
import "./Admin.css";

type AdminTab = "overview" | "sessions" | "users" | "ai" | "projects" | "audit" | "members";
type Overview = {
  registeredUsers: number;
  activeSessions: number;
  newUsers: { today: number; week: number; month: number };
  projects: { total: number; active: number };
  aiRequests: number;
  nexusUsage: number;
  apiRequestVolume: number | null;
  uptimeSeconds: number;
  health: {
    api: string;
    database: string;
    databaseResponseTimeMs: number | null;
    supabase?: { status: string; detail: string; serviceRoleConfigured: boolean };
  };
  recentAdministratorActivity: AuditEvent[];
};
type AdminUser = {
  id: string; email: string; displayName: string | null; avatarUrl: string | null;
  role: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER"; status: "ACTIVE" | "SUSPENDED";
  emailVerifiedAt: string | null; createdAt: string;
  lastLoginAt: string | null; activeSessionCount: number;
  _count: { sessions: number; ideWorkspaces: number; repositories: number; aiRequests: number };
};
type AdminSession = {
  id: string; createdAt: string; lastActivityAt: string; expiresAt: string; revokedAt: string | null;
  deviceLabel: string | null; userAgent: string | null;
  activeSessionsForUser: number;
  user: { id: string; email: string; displayName: string | null; avatarUrl: string | null; role: AdminUser["role"]; status: AdminUser["status"] };
};
type AuditEvent = {
  id: string; action: string; outcome: string; metadata?: unknown; ipAddress?: string | null; createdAt: string;
  actor?: { email: string } | null; target?: { email: string } | null;
};
type Project = {
  id: string; name: string; createdAt: string; updatedAt: string; archivedAt: string | null;
  owner: { email: string; displayName: string | null };
  repository: { fullName: string; isPrivate: boolean; updatedAt: string } | null;
};
type AIUsage = {
  total: number; successful: number; failed: number; averageResponseTimeMs: number | null; tokenUsage: number | null;
  byProviderModel: Array<{ provider: string; model: string; status: string; _count: { _all: number }; _avg: { responseTimeMs: number | null } }>;
  recentFailures: Array<{ id: string; provider: string; model: string; createdAt: string }>;
};

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");
const tabs: Array<{ id: AdminTab; label: string }> = [
  { id: "overview", label: "Overview" }, { id: "sessions", label: "Live users" }, { id: "users", label: "Users" },
  { id: "ai", label: "NEXUS AI" }, { id: "projects", label: "Projects" }, { id: "audit", label: "Security & audit" },
  { id: "members", label: "Members" },
];

async function adminRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error("CODEMIND API URL is not configured.");
  const response = await fetch(`${API_URL}/admin${path}`, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => ({})) as { success?: boolean; message?: string };
  if (!response.ok || !body.success) throw new Error(body.message || `Admin request failed (${response.status}).`);
  return body as T;
}

function formattedDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

export default function AdminPage() {
  const { user } = useAuth();
  const isPlatformAdmin = user?.role === "SUPER_ADMIN";
  const canManageTeam = user?.teamRole === "OWNER" || user?.teamRole === "ADMIN";
  const availableTabs = tabs.filter((item) => item.id === "members" ? canManageTeam : isPlatformAdmin);
  const [tab, setTab] = useState<AdminTab>(() => user?.role === "SUPER_ADMIN" ? "overview" : "members");
  const [refreshKey, setRefreshKey] = useState(0);
  const [search, setSearch] = useState("");
  const [sessionState, setSessionState] = useState<"active" | "inactive" | "expired">("active");
  const [sessionRole, setSessionRole] = useState("");
  const [sessionDevice, setSessionDevice] = useState("");
  const [sessionSort, setSessionSort] = useState<"login" | "activity">("activity");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [sessions, setSessions] = useState<AdminSession[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!isPlatformAdmin || tab === "members") return;
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    async function load() {
      setLoading(true);
      setError("");
      try {
        if (tab === "overview") {
          const result = await adminRequest<{ overview: Overview }>("/overview");
          if (active) setOverview(result.overview);
        } else if (tab === "sessions") {
          const params = new URLSearchParams({ state: sessionState, limit: "100", sort: sessionSort });
          if (search.trim()) params.set("search", search.trim());
          if (sessionRole) params.set("role", sessionRole);
          if (sessionDevice.trim()) params.set("device", sessionDevice.trim());
          const result = await adminRequest<{ sessions: AdminSession[] }>(`/sessions?${params}`);
          if (active) setSessions(result.sessions);
        } else if (tab === "users") {
          const params = new URLSearchParams({ limit: "100" });
          if (search.trim()) params.set("search", search.trim());
          const result = await adminRequest<{ users: AdminUser[] }>(`/users?${params}`);
          if (active) setUsers(result.users);
        } else if (tab === "ai") {
          const result = await adminRequest<AIUsage>("/ai/usage");
          if (active) setAiUsage(result);
        } else if (tab === "projects") {
          const params = new URLSearchParams({ limit: "100" });
          if (search.trim()) params.set("search", search.trim());
          const result = await adminRequest<{ projects: Project[] }>(`/projects?${params}`);
          if (active) setProjects(result.projects);
        } else if (tab === "audit") {
          const result = await adminRequest<{ events: AuditEvent[] }>("/audit");
          if (active) setAudit(result.events);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Admin information is unavailable.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    if (tab === "sessions") timer = setInterval(() => { if (active) setRefreshKey((value) => value + 1); }, 30_000);
    return () => { active = false; if (timer) clearInterval(timer); };
  }, [isPlatformAdmin, tab, search, sessionState, sessionRole, sessionDevice, sessionSort, refreshKey]);

  if (!isPlatformAdmin && !canManageTeam) return <Navigate to="/dashboard" replace />;
  const refresh = () => setRefreshKey((value) => value + 1);
  async function revokeSession(session: AdminSession) {
    const currentPassword = window.prompt(`Confirm your password to revoke ${session.user.email}'s ${session.deviceLabel ?? "device"} session.`);
    if (!currentPassword) return;
    setNotice(""); setError("");
    try {
      await adminRequest(`/sessions/${session.id}/revoke`, { method: "PATCH", body: JSON.stringify({ currentPassword }) });
      setNotice("Session revoked. Requests using that session will be denied.");
      refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not revoke session."); }
  }
  async function updateUser(account: AdminUser, change: { role?: AdminUser["role"]; status?: AdminUser["status"] }) {
    const currentPassword = window.prompt(`Confirm your password to update ${account.email}.`);
    if (!currentPassword) return;
    setNotice(""); setError("");
    try {
      await adminRequest(`/users/${account.id}`, { method: "PATCH", body: JSON.stringify({ ...change, currentPassword }) });
      setNotice(`Updated ${account.email}.`);
      refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update user."); }
  }
  async function revokeUserSessions(account: AdminUser) {
    const currentPassword = window.prompt(`Confirm your password to sign out ${account.email} from all devices.`);
    if (!currentPassword) return;
    setNotice(""); setError("");
    try {
      const result = await adminRequest<{ revokedSessions: number }>(`/users/${account.id}/revoke-sessions`, {
        method: "POST", body: JSON.stringify({ currentPassword }),
      });
      setNotice(`Revoked ${result.revokedSessions} session(s) for ${account.email}.`);
      refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not revoke user sessions."); }
  }

  return <section className="admin-page page-content">
    <header className="admin-heading"><div><p className="eyebrow">{tab === "members" ? "OFFICIAL TEAM" : "PLATFORM ADMINISTRATION"}</p><h1>{tab === "members" ? "Team members" : "Control center"}</h1><p>Privileged operations are enforced by the API and recorded in the audit history.</p></div><button className="admin-refresh" onClick={refresh} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</button></header>
    <nav className="admin-tabs" aria-label="Administration">{availableTabs.map((item) => <button key={item.id} className={tab === item.id ? "active" : ""} onClick={() => { setTab(item.id); setSearch(""); setNotice(""); }}>{item.label}</button>)}</nav>
    {notice && <p className="admin-notice" role="status">{notice}</p>}
    {error && <p className="admin-error" role="alert">{error}</p>}
    {loading && <p className="admin-muted">Loading current platform data…</p>}
    {tab === "members" && canManageTeam && <MembersPanel teamRole={user.teamRole === "OWNER" ? "OWNER" : "ADMIN"} refreshKey={refreshKey} />}
    {tab === "overview" && overview && <div className="admin-overview">
      <div className="admin-stat-grid">
        <article><span>Registered users</span><strong>{overview.registeredUsers}</strong><small>New today {overview.newUsers.today} · week {overview.newUsers.week} · month {overview.newUsers.month}</small></article>
        <article><span>Active sessions</span><strong>{overview.activeSessions}</strong><small>30-minute activity timeout</small></article>
        <article><span>Projects</span><strong>{overview.projects.total}</strong><small>{overview.projects.active} active workspaces</small></article>
        <article><span>NEXUS AI requests</span><strong>{overview.aiRequests}</strong><small>Measured from recorded requests</small></article>
      </div>
      <div className="admin-panel"><h2>System status</h2><p>API: <b>{overview.health.api}</b> · Database: <b>{overview.health.database}</b>{overview.health.databaseResponseTimeMs !== null && ` · ${overview.health.databaseResponseTimeMs} ms`}</p><p>Supabase: <b>{overview.health.supabase?.status ?? "not_reported"}</b>{overview.health.supabase?.detail ? ` · ${overview.health.supabase.detail}` : ""}</p><p>Uptime: {Math.floor(overview.uptimeSeconds / 3600)}h · API request volume: {overview.apiRequestVolume ?? "not collected"}</p></div>
      <div className="admin-panel"><h2>Recent administrator activity</h2><AuditList events={overview.recentAdministratorActivity} /></div>
    </div>}
    {tab === "sessions" && <div className="admin-panel">
      <div className="admin-toolbar"><div><h2>Live users</h2><p>Active means authenticated activity within the last 30 minutes.</p></div><div className="admin-filters"><input aria-label="Search sessions" placeholder="Search name or email" value={search} onChange={(event) => setSearch(event.target.value)} /><select aria-label="Session state" value={sessionState} onChange={(event) => setSessionState(event.target.value as typeof sessionState)}><option value="active">Active sessions</option><option value="inactive">Revoked / suspended</option><option value="expired">Expired / idle</option></select><select aria-label="Filter by role" value={sessionRole} onChange={(event) => setSessionRole(event.target.value)}><option value="">All roles</option><option>SUPER_ADMIN</option><option>ADMIN</option><option>MODERATOR</option><option>USER</option></select><input aria-label="Filter by device" placeholder="Device contains…" value={sessionDevice} onChange={(event) => setSessionDevice(event.target.value)} /><select aria-label="Sort sessions" value={sessionSort} onChange={(event) => setSessionSort(event.target.value as typeof sessionSort)}><option value="activity">Last activity</option><option value="login">Login time</option></select></div></div>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>User</th><th>Role</th><th>Device</th><th>Login time</th><th>Last activity</th><th>Active sessions</th><th>Expires</th><th></th></tr></thead><tbody>{sessions.map((session) => <tr key={session.id}><td><strong>{session.user.displayName || session.user.email}</strong><small>{session.user.email}</small></td><td>{session.user.role}</td><td>{session.deviceLabel || "Unknown"}<small>{session.userAgent || "Client details unavailable"}</small></td><td>{formattedDate(session.createdAt)}</td><td>{formattedDate(session.lastActivityAt)}</td><td>{session.activeSessionsForUser}</td><td>{formattedDate(session.expiresAt)}</td><td>{!session.revokedAt && sessionState === "active" && <button className="admin-small-button" onClick={() => void revokeSession(session)}>Revoke</button>}</td></tr>)}</tbody></table>{!sessions.length && !loading && <p className="admin-muted">No sessions match these filters.</p>}</div>
    </div>}
    {tab === "users" && <div className="admin-panel">
      <div className="admin-toolbar"><div><h2>User management</h2><p>Role and account-status changes require fresh password confirmation.</p></div><input aria-label="Search users" placeholder="Search name or email" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>User</th><th>Role</th><th>Status</th><th>Joined</th><th>Last login</th><th>Active sessions</th><th>Workspaces</th><th>AI requests</th><th>Actions</th></tr></thead><tbody>{users.map((account) => <tr key={account.id}><td><strong>{account.displayName || account.email}</strong><small>{account.email} · {account.emailVerifiedAt ? "Verified" : "Unverified"}</small></td><td><select aria-label={`Role for ${account.email}`} value={account.role} onChange={(event) => void updateUser(account, { role: event.target.value as AdminUser["role"] })}><option>SUPER_ADMIN</option><option>ADMIN</option><option>MODERATOR</option><option>USER</option></select></td><td>{account.status}</td><td>{formattedDate(account.createdAt)}</td><td>{account.lastLoginAt ? formattedDate(account.lastLoginAt) : "Never"}</td><td>{account.activeSessionCount}</td><td>{account._count.ideWorkspaces}</td><td>{account._count.aiRequests}</td><td><div className="admin-actions"><button className="admin-small-button" disabled={account.id === user.id} onClick={() => void updateUser(account, { status: account.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>{account.status === "ACTIVE" ? "Suspend" : "Reactivate"}</button><button className="admin-small-button" disabled={account.id === user.id} onClick={() => void revokeUserSessions(account)}>Sign out all</button></div></td></tr>)}</tbody></table></div>
    </div>}
    {tab === "ai" && aiUsage && <div className="admin-panel"><h2>NEXUS AI monitoring</h2><div className="admin-stat-grid admin-stat-grid-compact"><article><span>Requests</span><strong>{aiUsage.total}</strong></article><article><span>Successful</span><strong>{aiUsage.successful}</strong></article><article><span>Failed</span><strong>{aiUsage.failed}</strong></article><article><span>Average response</span><strong>{aiUsage.averageResponseTimeMs === null ? "—" : `${aiUsage.averageResponseTimeMs} ms`}</strong></article></div><p>Provider usage is recorded at request time. Token usage: {aiUsage.tokenUsage === null ? "not collected" : aiUsage.tokenUsage}</p><h3>Provider, model, and status</h3><div className="admin-list">{aiUsage.byProviderModel.map((item) => <div key={`${item.provider}-${item.model}-${item.status}`}><strong>{item.provider} / {item.model}</strong><span>{item.status} · {item._count._all} requests</span></div>)}</div><h3>Recent failures</h3><div className="admin-list">{aiUsage.recentFailures.map((item) => <div key={item.id}><strong>{item.provider} / {item.model}</strong><span>{formattedDate(item.createdAt)}</span></div>)}</div></div>}
    {tab === "projects" && <div className="admin-panel"><div className="admin-toolbar"><div><h2>Projects</h2><p>Metadata only; private repository contents are not exposed.</p></div><input aria-label="Search projects" placeholder="Search workspace names" value={search} onChange={(event) => setSearch(event.target.value)} /></div><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Workspace</th><th>Owner</th><th>Repository connection</th><th>Created</th><th>Updated</th><th>State</th></tr></thead><tbody>{projects.map((project) => <tr key={project.id}><td>{project.name}</td><td>{project.owner.displayName || project.owner.email}<small>{project.owner.email}</small></td><td>{project.repository ? `${project.repository.fullName}${project.repository.isPrivate ? " · private" : ""}` : "Not connected"}</td><td>{formattedDate(project.createdAt)}</td><td>{formattedDate(project.updatedAt)}</td><td>{project.archivedAt ? "Archived" : "Active"}</td></tr>)}</tbody></table></div></div>}
    {tab === "audit" && <div className="admin-panel"><h2>Security & audit history</h2><p>Administrative changes are stored without passwords, session credentials, or provider secrets.</p><AuditList events={audit} detailed /></div>}
  </section>;
}

function AuditList({ events, detailed = false }: { events: AuditEvent[]; detailed?: boolean }) {
  if (!events.length) return <p className="admin-muted">No recorded events.</p>;
  return <div className="admin-list">{events.map((event) => <div key={event.id}><strong>{event.action} <small>{event.outcome}</small></strong><span>{event.actor?.email || "System"}{event.target?.email ? ` → ${event.target.email}` : ""}{detailed && event.ipAddress ? ` · ${event.ipAddress}` : ""} · {formattedDate(event.createdAt)}</span></div>)}</div>;
}
