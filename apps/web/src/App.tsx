import { Suspense, lazy, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, NavLink, Navigate, useLocation } from "react-router-dom";
import {
  Activity, BrainCircuit, ChevronLeft, ChevronRight, FolderGit2,
  LayoutDashboard, MessageSquare, Moon, Network, Plus, Search, Sun, Code2, Settings, Shield, Users,
} from "lucide-react";
import Repositories from "./pages/Repositories";
import Architecture from "./pages/Architecture";
import Nexus from "./pages/Nexus";
import LandingPage from "./pages/LandingPage";
import SettingsPage from "./pages/SettingsPage";
import { listConversations, type NexusConversation } from "./services/assistant";
import { AuthProvider } from "./auth/AuthContext";
import { useAuth } from "./auth/useAuth";
import { AuthPage, ProtectedRoute } from "./auth/AuthPages";
import AdminPage from "./pages/Admin";
import TeamAcceptPage from "./pages/TeamAcceptPage";
import Community from "./pages/Community";
import { accountSettingsRequest, applyThemePreference, currentThemePreference, type SettingsSnapshot, type ThemePreference } from "./services/account-settings";

const CodeExplorer = lazy(() => import("./pages/CodeExplorer"));

interface Repository {
  id: string;
  name: string;
  fullName: string;
  language: string | null;
  updatedAt: string;
}

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

function Dashboard() {
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [conversations, setConversations] = useState<NexusConversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${API_URL}/repositories`, { credentials: "include" }).then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Could not load repositories.");
        return data.repositories as Repository[];
      }),
      listConversations(),
    ]).then(([repos, chats]) => {
      if (!active) return;
      setRepositories(repos);
      setConversations(chats);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Dashboard data is unavailable.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const recentRepositories = [...repositories].sort((a, b) =>
    new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  ).slice(0, 4);

  return (
    <section className="dashboard-content page-content">
      <div className="welcome-section">
        <div><p className="eyebrow">YOUR WORKSPACE</p><h1>Welcome to CODEMIND</h1>
          <p className="welcome-description">Understand your codebase. Build smarter.</p></div>
        <div className="welcome-actions"><NavLink className="create-button" to="/ide"><Plus size={17} /> Create a project</NavLink><NavLink className="create-button" to="/repositories"><FolderGit2 size={16} /> Connect repository</NavLink></div>
      </div>

      {error && <div className="dashboard-notice" role="status">{error} Some overview data may be unavailable.</div>}
      <div className="stats-grid">
        <article className="stat-card"><div className="stat-icon"><FolderGit2 size={19} /></div><span>Repositories</span><strong>{loading ? "—" : repositories.length}</strong><small>Connected codebases</small></article>
        <article className="stat-card"><div className="stat-icon"><MessageSquare size={19} /></div><span>NEXUS conversations</span><strong>{loading ? "—" : conversations.length}</strong><small>Saved AI sessions</small></article>
        <article className="stat-card"><div className="stat-icon"><Code2 size={19} /></div><span>Files analyzed</span><strong>—</strong><small>Available when a repository is explored</small></article>
      </div>

      <div className="dashboard-columns">
        <section className="dashboard-panel projects-section">
          <div className="section-heading"><div><h2>Recent repositories</h2><p>Your recently connected codebases.</p></div><NavLink to="/repositories">View all <ChevronRight size={15} /></NavLink></div>
          {loading ? <div className="dashboard-empty">Loading repository activity…</div> : recentRepositories.length ? (
            <div className="recent-repository-list">{recentRepositories.map((repo) => <NavLink className="recent-repository" to="/ide" key={repo.id}>
              <span className="recent-repository-icon"><FolderGit2 size={18} /></span><span className="recent-repository-copy"><strong>{repo.fullName || repo.name}</strong><small>{repo.language || "Language not specified"}</small></span><span className="activity-date">{Number.isNaN(new Date(repo.updatedAt).getTime()) ? "Connected" : new Date(repo.updatedAt).toLocaleDateString()}</span><ChevronRight size={16} />
            </NavLink>)}</div>
          ) : <div className="empty-state"><div className="empty-icon"><FolderGit2 size={26} /></div><h3>No repositories yet</h3><p>Connect your first repository to start exploring your codebase with AI.</p><NavLink className="create-button" to="/repositories"><Plus size={16} /> Connect a repository</NavLink></div>}
        </section>

        <aside className="dashboard-side-panels">
          <section className="dashboard-panel quick-actions"><h2>Quick actions</h2><NavLink to="/repositories"><span className="quick-action-icon"><Plus size={17} /></span><span><strong>Add a repository</strong><small>Connect a GitHub project</small></span><ChevronRight size={16} /></NavLink><NavLink to="/ide"><span className="quick-action-icon"><Code2 size={17} /></span><span><strong>Explore code</strong><small>Browse repository files</small></span><ChevronRight size={16} /></NavLink><NavLink to="/architecture"><span className="quick-action-icon"><Network size={17} /></span><span><strong>Map architecture</strong><small>See dependencies</small></span><ChevronRight size={16} /></NavLink></section>
          <NavLink className="nexus-shortcut" to="/assistant"><span className="nexus-shortcut-mark"><BrainCircuit size={21} /></span><span><small>YOUR CODING PARTNER</small><strong>Ask NEXUS</strong><em>Get grounded answers about your codebase.</em></span><ChevronRight size={18} /></NavLink>
          <section className="dashboard-panel activity-panel"><h2><Activity size={17} /> Recent activity</h2>{loading ? <p>Loading activity…</p> : conversations.length ? conversations.slice(0, 2).map((chat) => <div className="activity-item" key={chat.id}><span className="activity-dot" /><span><strong>Conversation updated</strong><small>{chat.title || "New conversation"}</small></span></div>) : <p>Your repository and NEXUS activity will appear here.</p>}</section>
        </aside>
      </div>
    </section>
  );
}

const navigation = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/repositories", label: "Repositories", icon: FolderGit2 },
  { to: "/explorer", label: "NEXUS IDE", icon: Search },
  { to: "/architecture", label: "Architecture", icon: Network },
  { to: "/assistant", label: "NEXUS AI", icon: MessageSquare },
  { to: "/community", label: "Community", icon: Users },
  { to: "/settings", label: "Settings", icon: Settings },
];

function AppLayout() {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("codemind-sidebar-collapsed") === "true");
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => currentThemePreference());
  const [mobileMenuPath, setMobileMenuPath] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState("");
  const [appearanceError, setAppearanceError] = useState("");
  const mobileOpen = mobileMenuPath === location.pathname;
  const { user, logout } = useAuth();
  const darkMode = themePreference === "dark" || (themePreference === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  async function signOut() {
    setLogoutError("");
    try { await logout(); }
    catch (error) { setLogoutError(error instanceof Error ? error.message : "Unable to sign out."); }
  }
  useEffect(() => {
    let active = true;
    void accountSettingsRequest<SettingsSnapshot>("").then((settings) => {
      if (active && settings.preferences.theme) setThemePreference(settings.preferences.theme);
    }).catch((error: unknown) => {
      if (active) console.warn("Saved appearance preferences could not be loaded.", error);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    applyThemePreference(themePreference);
    const handleThemeChange = (event: Event) => {
      const next = (event as CustomEvent<ThemePreference>).detail;
      if (next === "light" || next === "dark" || next === "system") setThemePreference(next);
    };
    window.addEventListener("codemind-theme-change", handleThemeChange);
    return () => window.removeEventListener("codemind-theme-change", handleThemeChange);
  }, [themePreference]);
  useEffect(() => {
    if (themePreference !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const updateSystemTheme = () => applyThemePreference("system");
    media.addEventListener("change", updateSystemTheme);
    return () => media.removeEventListener("change", updateSystemTheme);
  }, [themePreference]);
  async function toggleTheme() {
    const next: ThemePreference = darkMode ? "light" : "dark";
    setAppearanceError("");
    setThemePreference(next);
    try {
      await accountSettingsRequest("/preferences", { method: "PATCH", body: JSON.stringify({ theme: next }) });
    } catch (error) {
      setAppearanceError(error instanceof Error ? error.message : "Unable to save appearance preference.");
    }
  }
  const pageTitle = location.pathname.startsWith("/settings")
    ? "Settings"
    : navigation.find((item) => item.to === location.pathname)?.label ?? "Dashboard";

  return <div className={`app-layout ${collapsed ? "sidebar-collapsed" : ""}`}>
    {mobileOpen && <button className="mobile-sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileMenuPath(null)} />}
    <aside className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}>
      <NavLink to="/dashboard" className="logo" aria-label="CODEMIND dashboard"><span className="logo-mark"><BrainCircuit size={21} /></span><span>CODEMIND</span></NavLink>
      <nav className="navigation" aria-label="Main navigation"><p className="nav-label">WORKSPACE</p>{navigation.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} title={collapsed ? label : undefined} onClick={() => setMobileMenuPath(null)} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}><Icon size={18} /><span>{label}</span></NavLink>)}{(user?.role === "SUPER_ADMIN" || user?.teamRole === "OWNER" || user?.teamRole === "ADMIN") && <NavLink to="/admin" title={collapsed ? "Admin" : undefined} onClick={() => setMobileMenuPath(null)} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}><Shield size={18} /><span>Admin</span></NavLink>}</nav>
      <div className="sidebar-footer"><NavLink to="/settings/profile" className="avatar" aria-label="Open your profile">{user?.email.slice(0, 1).toUpperCase() ?? "U"}</NavLink><div><strong>{user?.email ?? "Account"}</strong><span>Personal workspace</span></div><button className="sidebar-signout" onClick={() => void signOut()} aria-label="Sign out" title="Sign out">↪</button>{logoutError && <p className="auth-error" role="alert">{logoutError}</p>}</div>
      <button className="sidebar-collapse" onClick={() => setCollapsed((value) => { localStorage.setItem("codemind-sidebar-collapsed", String(!value)); return !value; })} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>{collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}</button>
    </aside>
    <main className="main-content">
      <header className="topbar"><div className="topbar-leading"><button className="mobile-menu-button icon-button" onClick={() => setMobileMenuPath(location.pathname)} aria-label="Open navigation"><span>☰</span></button><div className="breadcrumb">Workspace <span>/</span> <strong>{pageTitle}</strong></div></div><div className="topbar-actions"><button className="icon-button theme-toggle" onClick={() => void toggleTheme()} aria-label={`Switch to ${darkMode ? "light" : "dark"} mode`} title={`Switch to ${darkMode ? "light" : "dark"} mode`}>{darkMode ? <Sun size={18} /> : <Moon size={18} />}</button><NavLink className="icon-button topbar-nexus" to="/assistant" aria-label="Open NEXUS AI" title="NEXUS AI"><BrainCircuit size={18} /></NavLink><NavLink className="icon-button" to="/settings" aria-label="Account settings" title="Account settings"><Settings size={18} /></NavLink></div></header>
      {appearanceError && <p className="settings-global-error" role="alert">{appearanceError}</p>}
      <Routes><Route path="/dashboard" element={<Dashboard />} /><Route path="/admin" element={<AdminPage />} /><Route path="/repositories" element={<Repositories />} /><Route path="/ide" element={<Suspense fallback={<div className="loading-state">Loading Monaco IDE…</div>}><CodeExplorer /></Suspense>} /><Route path="/explorer" element={<Suspense fallback={<div className="loading-state">Loading Monaco IDE…</div>}><CodeExplorer /></Suspense>} /><Route path="/architecture" element={<Architecture />} /><Route path="/assistant" element={<Nexus />} /><Route path="/community" element={<Community />} /><Route path="/settings/*" element={<SettingsPage />} /><Route path="/settings" element={<SettingsPage />} /><Route path="/profile" element={<Navigate to={`/settings/profile${location.search}`} replace />} /><Route path="*" element={<Dashboard />} /></Routes>
    </main>
  </div>;
}

function PrivateApp() { return <ProtectedRoute><AppLayout /></ProtectedRoute>; }
function AuthenticatedApp() { return <AuthProvider><PrivateApp /></AuthProvider>; }
function App() { return <BrowserRouter><Routes>
  <Route path="/" element={<LandingPage />} />
  <Route path="/login" element={<AuthProvider><AuthPage mode="login" /></AuthProvider>} />
  <Route path="/signup" element={<AuthProvider><AuthPage mode="register" /></AuthProvider>} />
  <Route path="/register" element={<AuthProvider><AuthPage mode="register" /></AuthProvider>} />
  <Route path="/forgot-password" element={<AuthProvider><AuthPage mode="forgot" /></AuthProvider>} />
  <Route path="/reset-password" element={<AuthProvider><AuthPage mode="reset" /></AuthProvider>} />
  <Route path="/verify-email" element={<AuthProvider><AuthPage mode="verify" /></AuthProvider>} />
  <Route path="/team-accept" element={<AuthProvider><TeamAcceptPage /></AuthProvider>} />
  <Route path="*" element={<AuthenticatedApp />} />
</Routes></BrowserRouter>; }
export default App;
