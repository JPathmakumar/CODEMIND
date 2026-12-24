import { useEffect, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { mobileApi } from "../src/api/mobile-api";
import { useAuth } from "../src/auth/AuthProvider";
import { ActionButton, Brand, Notice, Page, PageHeading, Surface, TextField } from "../src/components/ui";
import { useTheme } from "../src/theme/ThemeProvider";

type Tab = "overview" | "sessions" | "users" | "ai" | "health" | "members";
type TeamRole = "OWNER" | "ADMIN" | "DEVELOPER" | "MODERATOR" | "TEAM_MEMBER";
type MemberStatus = "ACTIVE" | "SUSPENDED" | "REMOVED";
type TeamMember = { id: string; userId: string; fullName: string; email: string; role: TeamRole; status: MemberStatus; joinedAt: string; isPermanentOwner: boolean };
type TeamInvitation = { id: string; fullName: string; email: string; role: Exclude<TeamRole, "OWNER">; status: "PENDING" | "ACCEPTED" | "REVOKED" | "REPLACED" | "EXPIRED"; expiresAt: string; createdAt: string };
type TeamEvent = { id: string; action: string; outcome: string; createdAt: string; actor: { email: string } | null; target: { email: string } | null };
type Overview = {
  registeredUsers: number; activeSessions: number; newUsers: { today: number; week: number; month: number };
  projects: { total: number; active: number }; aiRequests: number; uptimeSeconds: number;
  health: { api: string; database: string; databaseResponseTimeMs: number | null };
};
type Session = {
  id: string; createdAt: string; lastActivityAt: string; expiresAt: string; revokedAt: string | null;
  deviceLabel: string | null; userAgent: string | null;
  activeSessionsForUser: number;
  user: { id: string; email: string; displayName: string | null; role: string; status: string };
};
type User = {
  id: string; email: string; displayName: string | null; role: "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "USER";
  status: "ACTIVE" | "SUSPENDED"; createdAt: string;
  _count: { ideWorkspaces: number; aiRequests: number };
};
type AIUsage = {
  total: number; successful: number; failed: number; averageResponseTimeMs: number | null;
  byProviderModel: { provider: string; model: string; status: string; _count: { _all: number } }[];
  recentFailures: { id: string; provider: string; model: string; createdAt: string }[];
};
type Health = {
  api: string; database: { status: string; responseTimeMs: number | null };
  aiProviders: { configuredDefault: string; ollama: string; gemini: string };
  supabase: { status: string; detail: string; serviceRoleConfigured: boolean };
  integrations: { resend: string; github: string; sandbox: string };
  applicationUptimeSeconds: number; processMemoryBytes: number; webApplication: string;
  mobileNetworkReachability: string; backgroundJobs: string; apiRequestVolume: number | null;
};

const tabs: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" }, { id: "sessions", label: "Live users" }, { id: "users", label: "Users" },
  { id: "ai", label: "NEXUS AI" }, { id: "health", label: "Health" }, { id: "members", label: "Members" },
];
const dateText = (value: string) => new Date(value).toLocaleString();

export default function AdminScreen() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const isPlatformAdmin = user?.role === "SUPER_ADMIN";
  const canManageTeam = user?.teamRole === "OWNER" || user?.teamRole === "ADMIN";
  const visibleTabs = tabs.filter((item) => item.id === "members" ? canManageTeam : isPlatformAdmin);
  const [tab, setTab] = useState<Tab>(() => user?.role === "SUPER_ADMIN" ? "overview" : "members");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [usage, setUsage] = useState<AIUsage | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [password, setPassword] = useState("");
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [teamHistory, setTeamHistory] = useState<TeamEvent[]>([]);
  const [teamSearch, setTeamSearch] = useState("");
  const [teamRoleFilter, setTeamRoleFilter] = useState("");
  const [teamStatusFilter, setTeamStatusFilter] = useState("");
  const [invitationFilter, setInvitationFilter] = useState("");
  const [teamSort, setTeamSort] = useState<"newest" | "oldest" | "name">("name");
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Exclude<TeamRole, "OWNER">>("TEAM_MEMBER");
  const [oneTimeCode, setOneTimeCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (tab === "members" && canManageTeam) {
      let active = true;
      Promise.resolve().then(() => {
        if (active) { setBusy(true); setError(""); }
      });
      const filters = new URLSearchParams({ sort: teamSort });
      if (teamSearch) filters.set("search", teamSearch);
      if (teamRoleFilter) filters.set("role", teamRoleFilter);
      if (teamStatusFilter) filters.set("status", teamStatusFilter);
      if (invitationFilter) filters.set("invitationStatus", invitationFilter);
      void mobileApi.request<{ members: TeamMember[]; invitations: TeamInvitation[]; history: TeamEvent[] }>(`/team/members?${filters}`).then((result) => {
        if (!active) return;
        setMembers(result.members); setInvitations(result.invitations); setTeamHistory(result.history);
      }).catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Team information is unavailable.");
      }).finally(() => { if (active) setBusy(false); });
      return () => { active = false; };
    }
    if (!isPlatformAdmin) return;
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    async function load() {
      setBusy(true);
      setError("");
      try {
        if (tab === "overview") {
          const result = await mobileApi.request<{ overview: Overview }>("/admin/overview");
          if (active) setOverview(result.overview);
        } else if (tab === "sessions") {
          const result = await mobileApi.request<{ sessions: Session[] }>("/admin/sessions?state=active&limit=100");
          if (active) setSessions(result.sessions);
        } else if (tab === "users") {
          const result = await mobileApi.request<{ users: User[] }>("/admin/users?limit=100");
          if (active) setUsers(result.users);
        } else if (tab === "ai") {
          const result = await mobileApi.request<AIUsage>("/admin/ai/usage");
          if (active) setUsage(result);
        } else if (tab === "health") {
          const result = await mobileApi.request<{ health: Health }>("/admin/system/health");
          if (active) setHealth(result.health);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Admin information is unavailable.");
      } finally {
        if (active) setBusy(false);
      }
    }
    void load();
    if (tab === "sessions") timer = setInterval(() => { if (active) setRefreshKey((value) => value + 1); }, 30_000);
    return () => { active = false; if (timer) clearInterval(timer); };
  }, [isPlatformAdmin, canManageTeam, teamSearch, teamRoleFilter, teamStatusFilter, invitationFilter, teamSort, tab, refreshKey]);

  async function createTeamInvitation() {
    if (!inviteName.trim() || !inviteEmail.trim() || !password) return setError("Enter the invitee's name, email, and your current password.");
    setBusy(true); setError(""); setNotice(""); setOneTimeCode("");
    try {
      const result = await mobileApi.request<{ invitation: TeamInvitation; setupCode: string; message: string }>("/team/invitations", {
        method: "POST",
        body: JSON.stringify({ fullName: inviteName, email: inviteEmail.trim().toLowerCase(), role: inviteRole, currentPassword: password }),
      });
      setOneTimeCode(result.setupCode);
      setNotice(result.message);
      setInviteName(""); setInviteEmail(""); setPassword("");
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not invite this team member."); }
    finally { setBusy(false); }
  }

  async function updateTeamMember(member: TeamMember, change: { role?: Exclude<TeamRole, "OWNER">; status?: MemberStatus }) {
    if (!password) return setError("Enter your current password to confirm the team change.");
    setBusy(true); setError(""); setNotice("");
    try {
      await mobileApi.request(`/team/members/${member.id}`, {
        method: "PATCH",
        body: JSON.stringify({ ...change, currentPassword: password }),
      });
      setPassword("");
      setNotice(`Updated team membership for ${member.email}.`);
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update team membership."); }
    finally { setBusy(false); }
  }

  async function changeInvitation(invitation: TeamInvitation, action: "revoke" | "replace") {
    if (!password) return setError("Enter your current password to confirm this invitation action.");
    if (action === "revoke") {
      const confirmed = await new Promise<boolean>((resolve) => Alert.alert("Revoke invitation?", `The unused invitation for ${invitation.email} will stop working.`, [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Revoke", style: "destructive", onPress: () => resolve(true) },
      ]));
      if (!confirmed) return;
    }
    setBusy(true); setError(""); setNotice(""); setOneTimeCode("");
    try {
      if (action === "revoke") {
        await mobileApi.request(`/team/invitations/${invitation.id}`, {
          method: "DELETE", body: JSON.stringify({ currentPassword: password }),
        });
        setNotice(`Invitation for ${invitation.email} revoked.`);
      } else {
        const result = await mobileApi.request<{ setupCode: string; message: string }>(`/team/invitations/${invitation.id}/replace`, {
          method: "POST", body: JSON.stringify({ currentPassword: password }),
        });
        setOneTimeCode(result.setupCode);
        setNotice(result.message);
      }
      setPassword("");
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the invitation."); }
    finally { setBusy(false); }
  }

  async function revokeSession(session: Session) {
    if (!password) return setError("Enter your current password to confirm session revocation.");
    setError(""); setNotice("");
    try {
      await mobileApi.request(`/admin/sessions/${session.id}/revoke`, { method: "PATCH", body: JSON.stringify({ currentPassword: password }) });
      setPassword("");
      setNotice(`Session for ${session.user.email} revoked.`);
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not revoke session."); }
  }

  async function suspendUser(account: User) {
    if (!password) return setError("Enter your current password to confirm the account change.");
    setError(""); setNotice("");
    try {
      await mobileApi.request(`/admin/users/${account.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: account.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE", currentPassword: password }),
      });
      setPassword("");
      setNotice(`Account status updated for ${account.email}.`);
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update account."); }
  }
  async function revokeUserSessions(account: User) {
    if (!password) return setError("Enter your current password to confirm session revocation.");
    setError(""); setNotice("");
    try {
      const result = await mobileApi.request<{ revokedSessions: number }>(`/admin/users/${account.id}/revoke-sessions`, {
        method: "POST", body: JSON.stringify({ currentPassword: password }),
      });
      setPassword("");
      setNotice(`Signed out ${result.revokedSessions} session(s) for ${account.email}.`);
      setRefreshKey((value) => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not revoke user sessions."); }
  }

  if (!isPlatformAdmin && !canManageTeam) {
    return <Page><Brand /><PageHeading title="Not authorized" detail="Super administrator permission is required." /></Page>;
  }

  return (
    <Page>
      <Brand compact />
      <PageHeading eyebrow="PLATFORM ADMINISTRATION" title="Control center" detail="All administrator access is enforced by the CODEMIND API." />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 8 }}>
        {visibleTabs.map((item) => <ActionButton key={item.id} title={item.label} secondary={tab !== item.id} onPress={() => setTab(item.id)} />)}
      </ScrollView>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {(tab === "sessions" || tab === "users" || tab === "members") ? <TextField label="Current password (required for changes)" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" /> : null}
      {busy ? <Text style={{ color: colors.muted }}>Refreshing current data…</Text> : null}
      {tab === "overview" && overview ? <Surface>
        <Metric label="Registered users" value={overview.registeredUsers} detail={`Today ${overview.newUsers.today} · week ${overview.newUsers.week} · month ${overview.newUsers.month}`} />
        <Metric label="Active sessions" value={overview.activeSessions} detail="30-minute idle activity timeout" />
        <Metric label="Projects" value={overview.projects.total} detail={`${overview.projects.active} active workspaces`} />
        <Metric label="NEXUS requests" value={overview.aiRequests} detail={`API ${overview.health.api} · Database ${overview.health.database}`} />
        <Text style={{ color: colors.muted }}>Uptime: {Math.floor(overview.uptimeSeconds / 3600)} hours</Text>
      </Surface> : null}
      {tab === "sessions" ? <View style={{ gap: 10 }}>{sessions.map((session) => <Surface key={session.id}>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: "700" }}>{session.user.displayName || session.user.email}</Text>
        <Text style={{ color: colors.muted }}>{session.user.email} · {session.user.role}</Text>
        <Text style={{ color: colors.muted }}>{session.deviceLabel || "Device unknown"} · Login {dateText(session.createdAt)}</Text>
        <Text style={{ color: colors.muted }}>Last activity {dateText(session.lastActivityAt)} · Expires {dateText(session.expiresAt)}</Text>
        <Text style={{ color: colors.muted }}>{session.activeSessionsForUser} active session(s) for this user</Text>
        <ActionButton title="Revoke session" secondary disabled={busy} onPress={() => void revokeSession(session)} />
      </Surface>)}{sessions.length === 0 && !busy ? <Notice>No active sessions found.</Notice> : null}</View> : null}
      {tab === "users" ? <View style={{ gap: 10 }}>{users.map((account) => <Surface key={account.id}>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: "700" }}>{account.displayName || account.email}</Text>
        <Text style={{ color: colors.muted }}>{account.email} · {account.role} · {account.status}</Text>
        <Text style={{ color: colors.muted }}>Joined {dateText(account.createdAt)} · {account._count.ideWorkspaces} workspaces · {account._count.aiRequests} AI requests</Text>
        <ActionButton title={account.status === "ACTIVE" ? "Suspend account" : "Reactivate account"} secondary disabled={busy || account.id === user.id} onPress={() => void suspendUser(account)} />
        <ActionButton title="Sign out all devices" secondary disabled={busy || account.id === user.id} onPress={() => void revokeUserSessions(account)} />
      </Surface>)}</View> : null}
      {tab === "members" ? <View style={{ gap: 12 }}>
        <Surface>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Official CODEMIND team</Text>
          <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>This is separate from ordinary user accounts. Invitations expire in 24 hours; their setup codes are shared privately and shown once.</Text>
          <TextField label="Search team members or invitations" value={teamSearch} onChangeText={setTeamSearch} autoCapitalize="none" />
          <Text style={{ color: colors.muted, fontSize: 12 }}>Filter team role</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
            {["", "OWNER", "ADMIN", "DEVELOPER", "MODERATOR", "TEAM_MEMBER"].map((item) => <ActionButton key={item || "all-roles"} title={item || "All"} secondary={teamRoleFilter !== item} onPress={() => setTeamRoleFilter(item)} />)}
          </ScrollView>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Member status</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
            {["", "ACTIVE", "SUSPENDED", "REMOVED"].map((item) => <ActionButton key={item || "all-statuses"} title={item || "All"} secondary={teamStatusFilter !== item} onPress={() => setTeamStatusFilter(item)} />)}
          </ScrollView>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Sort members</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
            {(["newest", "oldest", "name"] as const).map((item) => <ActionButton key={item} title={item} secondary={teamSort !== item} onPress={() => setTeamSort(item)} />)}
          </ScrollView>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: "700" }}>Invite a team member</Text>
          <TextField label="Full name" value={inviteName} onChangeText={setInviteName} maxLength={120} />
          <TextField label="Email address" value={inviteEmail} onChangeText={setInviteEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" />
          <Text style={{ color: colors.muted, fontSize: 12 }}>Assign team role</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
            {(["ADMIN", "DEVELOPER", "MODERATOR", "TEAM_MEMBER"] as const)
              .filter((item) => user.teamRole === "OWNER" || item !== "ADMIN")
              .map((item) => <ActionButton key={item} title={item} secondary={inviteRole !== item} onPress={() => setInviteRole(item)} />)}
          </ScrollView>
          <ActionButton title={busy ? "Sending invitation…" : "Send invitation and generate code"} disabled={busy || !inviteName.trim() || !inviteEmail || !password} onPress={() => void createTeamInvitation()} />
          {oneTimeCode ? <>
            <Notice tone="success">Setup code for the newest invitation — shown once. Share this privately; it is not in the email or link.</Notice>
            <Text accessibilityLabel="One-time team setup code" selectable style={{ color: colors.primary, fontSize: 30, fontWeight: "800", letterSpacing: 8 }}>{oneTimeCode}</Text>
            <ActionButton title="Clear code" secondary onPress={() => setOneTimeCode("")} />
          </> : null}
        </Surface>

        <Surface>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Team members</Text>
          {members.map((member) => <View key={member.id} style={{ borderTopColor: colors.border, borderTopWidth: 1, gap: 8, paddingTop: 12 }}>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: "700" }}>{member.fullName}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{member.email} · {member.role} · {member.status}</Text>
            <Text style={{ color: colors.muted, fontSize: 11 }}>Joined {dateText(member.joinedAt)}{member.isPermanentOwner ? " · Permanent owner" : ""}</Text>
            {member.isPermanentOwner ? <Notice>The permanent owner is protected from team changes.</Notice> : <>
              {member.status !== "REMOVED" && !(member.role === "ADMIN" && user.teamRole !== "OWNER") ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
                {(["ADMIN", "DEVELOPER", "MODERATOR", "TEAM_MEMBER"] as const)
                  .filter((item) => user.teamRole === "OWNER" || item !== "ADMIN")
                  .map((item) => <ActionButton key={item} title={item} secondary={member.role !== item} disabled={busy} onPress={() => { if (member.role !== item) void updateTeamMember(member, { role: item }); }} />)}
              </ScrollView> : null}
              {member.status !== "REMOVED" ? <ActionButton title={member.status === "ACTIVE" ? "Suspend team access" : "Reactivate team access"} secondary disabled={busy} onPress={() => void updateTeamMember(member, { status: member.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" })} /> : null}
              {member.status !== "REMOVED" ? <ActionButton title="Remove from team" secondary disabled={busy} onPress={() => void updateTeamMember(member, { status: "REMOVED" })} /> : null}
            </>}
          </View>)}
          {!members.length && !busy ? <Notice>No team members match these filters.</Notice> : null}
        </Surface>

        <Surface>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Invitations</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
            {["", "PENDING", "ACCEPTED", "REVOKED", "REPLACED", "EXPIRED"].map((item) => <ActionButton key={item || "all-invitations"} title={item || "All"} secondary={invitationFilter !== item} onPress={() => setInvitationFilter(item)} />)}
          </ScrollView>
          {invitations.map((invitation) => {
            const status = invitation.status;
            return <View key={invitation.id} style={{ borderTopColor: colors.border, borderTopWidth: 1, gap: 7, paddingTop: 12 }}>
              <Text style={{ color: colors.text, fontWeight: "700" }}>{invitation.fullName}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{invitation.email} · {invitation.role} · {status}</Text>
              <Text style={{ color: colors.muted, fontSize: 11 }}>Expires {dateText(invitation.expiresAt)}</Text>
              {status === "PENDING" || status === "EXPIRED" ? <>
                <ActionButton title="Generate replacement code" secondary disabled={busy || !password} onPress={() => void changeInvitation(invitation, "replace")} />
                {status === "PENDING" ? <ActionButton title="Revoke unused invitation" secondary disabled={busy || !password} onPress={() => void changeInvitation(invitation, "revoke")} /> : null}
              </> : null}
            </View>;
          })}
          {!invitations.length && !busy ? <Notice>No invitations match this filter.</Notice> : null}
        </Surface>

        <Surface>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: "700" }}>Team activity</Text>
          {teamHistory.map((event) => <View key={event.id} style={{ borderTopColor: colors.border, borderTopWidth: 1, gap: 4, paddingTop: 9 }}>
            <Text style={{ color: colors.text, fontWeight: "600" }}>{event.action}</Text>
            <Text style={{ color: colors.muted, fontSize: 11 }}>{event.actor?.email || "System"}{event.target?.email ? ` → ${event.target.email}` : ""} · {dateText(event.createdAt)}</Text>
          </View>)}
          {!teamHistory.length ? <Notice>No team activity recorded.</Notice> : null}
        </Surface>
      </View> : null}
      {tab === "ai" && usage ? <Surface>
        <Metric label="AI requests" value={usage.total} detail={`${usage.successful} successful · ${usage.failed} failed`} />
        <Metric label="Average response time" value={usage.averageResponseTimeMs === null ? "—" : `${usage.averageResponseTimeMs} ms`} />
        {usage.byProviderModel.map((item) => <Text key={`${item.provider}-${item.model}-${item.status}`} style={{ color: colors.text }}>{item.provider} / {item.model} · {item.status}: {item._count._all}</Text>)}
        <Text style={{ color: colors.muted }}>Token usage is not collected. Prompts and private repository contents are not included.</Text>
      </Surface> : null}
      {tab === "health" && health ? <Surface>
        <Metric label="API" value={health.api} />
        <Metric label="Database" value={health.database.status} detail={health.database.responseTimeMs === null ? "Latency unavailable" : `${health.database.responseTimeMs} ms`} />
        <Metric label="Supabase" value={health.supabase.status} detail={health.supabase.detail} />
        <Metric label="Ollama" value={health.aiProviders.ollama} detail={`Configured default: ${health.aiProviders.configuredDefault}`} />
        <Metric label="Gemini" value={health.aiProviders.gemini} />
        <Metric label="Resend" value={health.integrations.resend} />
        <Metric label="GitHub" value={health.integrations.github} />
        <Metric label="Vercel Sandbox" value={health.integrations.sandbox} />
        <Metric label="Process memory" value={`${Math.round(health.processMemoryBytes / 1024 / 1024)} MB`} />
        <Text style={{ color: colors.muted }}>Web/mobile reachability and background jobs: not measured by this API.</Text>
      </Surface> : null}
      <ActionButton title="Refresh" secondary disabled={busy} onPress={() => setRefreshKey((value) => value + 1)} />
    </Page>
  );
}

function Metric({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  const { colors } = useTheme();
  return <View style={{ gap: 4, paddingVertical: 8 }}>
    <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text>
    <Text style={{ color: colors.text, fontSize: 20, fontWeight: "700" }}>{value}</Text>
    {detail ? <Text style={{ color: colors.muted, fontSize: 12 }}>{detail}</Text> : null}
  </View>;
}
