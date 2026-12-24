import { useEffect, useState, type FormEvent } from "react";

type TeamRole = "OWNER" | "ADMIN" | "DEVELOPER" | "MODERATOR" | "TEAM_MEMBER";
type MemberStatus = "ACTIVE" | "SUSPENDED" | "REMOVED";
type TeamMember = {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  role: TeamRole;
  status: MemberStatus;
  joinedAt: string;
  isPermanentOwner: boolean;
};
type TeamInvitation = {
  id: string;
  fullName: string;
  email: string;
  role: Exclude<TeamRole, "OWNER">;
  status: "PENDING" | "ACCEPTED" | "REVOKED" | "REPLACED" | "EXPIRED";
  expiresAt: string;
  createdAt: string;
};
type TeamEvent = {
  id: string;
  action: string;
  outcome: string;
  metadata: unknown;
  createdAt: string;
  actor: { email: string } | null;
  target: { email: string } | null;
};
type TeamData = { members: TeamMember[]; invitations: TeamInvitation[]; history: TeamEvent[] };
type Props = { teamRole: "OWNER" | "ADMIN"; refreshKey?: number };

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");
const roles: Array<Exclude<TeamRole, "OWNER">> = ["ADMIN", "DEVELOPER", "MODERATOR", "TEAM_MEMBER"];

async function teamRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error("CODEMIND API URL is not configured.");
  const response = await fetch(`${API_URL}/team${path}`, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const payload = await response.json().catch(() => ({})) as { success?: boolean; message?: string };
  if (!response.ok || !payload.success) throw new Error(payload.message || `Team request failed (${response.status}).`);
  return payload as T;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

export default function MembersPanel({ teamRole, refreshKey: externalRefreshKey = 0 }: Props) {
  const [data, setData] = useState<TeamData>({ members: [], invitations: [], history: [] });
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [invitationStatus, setInvitationStatus] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest" | "name">("newest");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<TeamRole, "OWNER">>("TEAM_MEMBER");
  const [currentPassword, setCurrentPassword] = useState("");
  const [oneTimeCode, setOneTimeCode] = useState("");
  const [codeMessage, setCodeMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ sort, limit: "100" });
    if (search.trim()) params.set("search", search.trim());
    if (role) params.set("role", role);
    if (status) params.set("status", status);
    if (invitationStatus) params.set("invitationStatus", invitationStatus);
    Promise.resolve().then(() => {
      if (active) { setLoading(true); setError(""); }
    });
    void teamRequest<TeamData>(`/members?${params}`).then((result) => {
      if (active) setData(result);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Team information is unavailable.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [search, role, status, invitationStatus, sort, refreshKey, externalRefreshKey]);

  async function createInvitation(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice(""); setOneTimeCode(""); setCodeMessage("");
    try {
      const result = await teamRequest<{ invitation: TeamInvitation; setupCode: string; message: string }>("/invitations", {
        method: "POST",
        body: JSON.stringify({ fullName, email, role: inviteRole, currentPassword }),
      });
      setOneTimeCode(result.setupCode);
      setCodeMessage(`${result.invitation.fullName} · ${result.invitation.email}`);
      setNotice(result.message);
      setFullName(""); setEmail(""); setCurrentPassword("");
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not invite this team member."); }
    finally { setBusy(false); }
  }

  async function confirmPassword(action: string) {
    const password = window.prompt(`Confirm your current password to ${action}.`);
    return password || null;
  }

  async function updateMember(member: TeamMember, change: { role?: Exclude<TeamRole, "OWNER">; status?: MemberStatus }) {
    const password = await confirmPassword(`update ${member.email}`);
    if (!password) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await teamRequest(`/members/${member.id}`, { method: "PATCH", body: JSON.stringify({ ...change, currentPassword: password }) });
      setNotice(`Updated team membership for ${member.email}.`);
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update team membership."); }
    finally { setBusy(false); }
  }

  async function invitationAction(invitation: TeamInvitation, action: "revoke" | "replace") {
    if (action === "revoke" && !window.confirm(`Revoke the unused invitation for ${invitation.email}?`)) return;
    const password = await confirmPassword(`${action} the invitation for ${invitation.email}`);
    if (!password) return;
    setBusy(true); setError(""); setNotice(""); setOneTimeCode(""); setCodeMessage("");
    try {
      if (action === "revoke") {
        await teamRequest(`/invitations/${invitation.id}`, { method: "DELETE", body: JSON.stringify({ currentPassword: password }) });
        setNotice(`Invitation for ${invitation.email} revoked.`);
      } else {
        const result = await teamRequest<{ invitation: TeamInvitation; setupCode: string; message: string }>(`/invitations/${invitation.id}/replace`, {
          method: "POST",
          body: JSON.stringify({ currentPassword: password }),
        });
        setOneTimeCode(result.setupCode);
        setCodeMessage(`${result.invitation.fullName} · ${result.invitation.email}`);
        setNotice(result.message);
      }
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the invitation."); }
    finally { setBusy(false); }
  }

  return <div className="admin-overview">
    <section className="admin-panel">
      <div className="admin-toolbar"><div><h2>Official CODEMIND team</h2><p>Only invited employees are listed here. Ordinary users and customer accounts are separate.</p></div></div>
      <form className="team-invite-form" onSubmit={(event) => void createInvitation(event)}>
        <h3>Invite a team member</h3>
        <label>Full name<input required maxLength={120} value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
        <label>Email address<input required type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <label>Team role<select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as typeof inviteRole)}>{roles.filter((item) => teamRole === "OWNER" || item !== "ADMIN").map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Current password<input required type="password" autoComplete="current-password" maxLength={128} value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
        <button className="admin-small-button" disabled={busy || !fullName.trim() || !email || !currentPassword}>{busy ? "Sending invitation…" : "Send invitation and generate code"}</button>
      </form>
      {teamRole !== "OWNER" && <p className="admin-muted">Team administrators may invite non-admin team members and manage existing memberships. Only the permanent owner can grant or revoke team administrator access.</p>}
      {oneTimeCode && <div className="team-code-once" role="status"><div><strong>Setup code — shown once</strong><small>{codeMessage}</small></div><code>{oneTimeCode}</code><p>Share this six-digit code privately with the invited person. It is not in the email or invitation link and cannot be retrieved after leaving this page.</p><button className="admin-small-button" onClick={() => { setOneTimeCode(""); setCodeMessage(""); }}>Clear code</button></div>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {error && <p className="admin-error" role="alert">{error}</p>}
    </section>

    <section className="admin-panel">
      <div className="admin-toolbar"><div><h2>Members</h2><p>Suspending or removing team access does not delete the person's CODEMIND user account.</p></div>
        <div className="admin-filters">
          <input aria-label="Search team members" placeholder="Search name or email" value={search} onChange={(event) => setSearch(event.target.value)} />
          <select aria-label="Filter members by role" value={role} onChange={(event) => setRole(event.target.value)}><option value="">All roles</option>{["OWNER", ...roles].map((item) => <option key={item}>{item}</option>)}</select>
          <select aria-label="Filter members by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option><option>ACTIVE</option><option>SUSPENDED</option><option>REMOVED</option></select>
          <select aria-label="Sort members" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name</option></select>
        </div>
      </div>
      {loading ? <p className="admin-muted">Loading team members…</p> : <div className="admin-table-wrap"><table className="admin-table team-table"><thead><tr><th>Member</th><th>Team role</th><th>Status</th><th>Joined</th><th>Management</th></tr></thead><tbody>
        {data.members.map((member) => <tr key={member.id}>
          <td><strong>{member.fullName}</strong><small>{member.email}{member.isPermanentOwner ? " · Permanent owner" : ""}</small></td>
          <td>{member.isPermanentOwner ? "OWNER / SUPER_ADMIN" : <select aria-label={`Team role for ${member.email}`} disabled={busy || member.status === "REMOVED"} value={member.role} onChange={(event) => void updateMember(member, { role: event.target.value as Exclude<TeamRole, "OWNER"> })}>
            {roles.map((item) => <option key={item} disabled={item === "ADMIN" && teamRole !== "OWNER"}>{item}</option>)}
          </select>}</td>
          <td>{member.status}</td><td>{formatDate(member.joinedAt)}</td>
          <td>{member.isPermanentOwner ? <span>Protected</span> : <div className="admin-actions">
            <button className="admin-small-button" disabled={busy || member.status === "REMOVED"} onClick={() => void updateMember(member, { status: member.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })}>{member.status === "ACTIVE" ? "Suspend" : "Reactivate"}</button>
            <button className="admin-small-button" disabled={busy || member.status === "REMOVED"} onClick={() => void updateMember(member, { status: "REMOVED" })}>Remove</button>
          </div>}</td>
        </tr>)}
      </tbody></table>{!data.members.length && <p className="admin-muted">No team members match these filters.</p>}</div>}
    </section>

    <section className="admin-panel">
      <div className="admin-toolbar"><div><h2>Invitation history</h2><p>Unused invitations expire after 24 hours and each setup code can be used once.</p></div>
        <select aria-label="Filter invitations" value={invitationStatus} onChange={(event) => setInvitationStatus(event.target.value)}><option value="">All invitations</option>{["PENDING", "ACCEPTED", "REVOKED", "REPLACED", "EXPIRED"].map((item) => <option key={item}>{item}</option>)}</select>
      </div>
      <div className="admin-table-wrap"><table className="admin-table team-table"><thead><tr><th>Invitee</th><th>Role</th><th>Status</th><th>Created</th><th>Expires</th><th>Actions</th></tr></thead><tbody>{data.invitations.map((invitation) => <tr key={invitation.id}>
        <td><strong>{invitation.fullName}</strong><small>{invitation.email}</small></td><td>{invitation.role}</td><td>{invitation.status}</td><td>{formatDate(invitation.createdAt)}</td><td>{formatDate(invitation.expiresAt)}</td>
        <td>{invitation.status === "PENDING" && <div className="admin-actions">
          <button className="admin-small-button" disabled={busy} onClick={() => void invitationAction(invitation, "replace")}>Replace code</button>
          <button className="admin-small-button" disabled={busy} onClick={() => void invitationAction(invitation, "revoke")}>Revoke</button>
        </div>}</td>
      </tr>)}</tbody></table>{!data.invitations.length && <p className="admin-muted">No invitations match this filter.</p>}</div>
    </section>

    <section className="admin-panel"><h2>Team activity</h2><p>Invitation, activation, role, suspension, reactivation, and removal events are audited without setup codes.</p>
      <div className="admin-list">{data.history.map((event) => <div key={event.id}><strong>{event.action} <small>{event.outcome}</small></strong><span>{event.actor?.email || "System"}{event.target?.email ? ` → ${event.target.email}` : ""} · {formatDate(event.createdAt)}</span></div>)}</div>
      {!data.history.length && <p className="admin-muted">No team activity has been recorded.</p>}
    </section>
  </div>;
}
