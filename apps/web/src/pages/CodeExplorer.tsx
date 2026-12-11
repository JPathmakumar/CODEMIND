import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Editor, { DiffEditor, loader, type OnMount } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import type { editor } from "monaco-editor";
import { Braces, ChevronDown, ChevronRight, CloudUpload, FileCode2, Folder, FolderOpen, GitBranch, GitCommit, MessageSquareText, Moon, PanelLeft, Plus, Save, Search, SplitSquareHorizontal, Sun, Terminal as TerminalIcon, X } from "lucide-react";
import { createConversation, listRepositories, sendConversationMessage, type RepositoryOption } from "../services/assistant";
import IdeTerminal from "./IdeTerminal";
import "./CodeExplorer.css";

loader.config({ monaco });

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");
type Entry = { path: string; name: string; type: "directory" | "file"; size: number | null };
type FileTree = {
  entries: Entry[];
  fileCount: number;
  totalBytes: number;
  excluded: { credentialFiles: number; generatedDirectories: number; largeFiles: number; nonTextFiles: number };
  limits: { maxFiles: number; maxEntries: number; maxFileBytes: number; maxTotalBytes: number };
};
type ExplorerRow = Entry & { depth: number };
type Tab = { path: string; content: string; saved: string; group: 0 | 1 };
type ProposedFile = { path: string; original: string | null; modified: string };
type NexusProposal = { files: ProposedFile[]; deletions: Array<{ path: string; original: string | null }>; path: string; original: string; modified: string };
type Workspace = { id: string; name: string; repositoryId: string | null; layout: Record<string, unknown>; settings: Record<string, unknown>; files?: Record<string, string> };
type Envelope<T> = { success?: boolean; message?: string } & T;
const languageFor = (path: string) => ({ ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", json: "json", html: "html", css: "css", scss: "scss", md: "markdown", py: "python", java: "java", go: "go", rs: "rust", sql: "sql", yaml: "yaml", yml: "yaml", sh: "shell" }[path.split(".").pop()?.toLowerCase() ?? ""] ?? "plaintext");
const excludedWorkspacePath = (path: string) => path.split("/").some((part) => {
  const name = part.toLowerCase();
  return name === ".env" || (/^\.env\./.test(name) && !/^\.env\..*\.(?:example|sample|template|defaults?)$/.test(name) && !/\.env\.(?:example|sample|template|defaults?)$/.test(name)) ||
    [".npmrc", ".netrc", ".git-credentials", "credentials.json"].includes(name) ||
    /(?:^|[-_.])credentials?\.json$/.test(name) || /^(?:client[_-]?secret|service[_-]?account(?:[_-]?key)?|firebase-adminsdk(?:[-_].*)?|secrets?|token)\.json$/.test(name) ||
    /^id_(?:rsa|ed25519|ecdsa|dsa)$/.test(name) ||
    /\.(?:pem|key|p12|pfx)$/.test(name);
});
async function api<T>(path: string, init?: RequestInit): Promise<Envelope<T>> {
  const response = await fetch(`${API_URL}${path}`, { ...init, credentials: "include", headers: { "Content-Type": "application/json", ...init?.headers } });
  const result = await response.json().catch(() => ({})) as Envelope<T>;
  if (!response.ok || result.success === false) { const error = new Error(result.message || `Request failed (${response.status})`); Object.assign(error, { status: response.status }); throw error; }
  return result;
}

export default function CodeExplorer() {
  const [repos, setRepos] = useState<RepositoryOption[]>([]);
  const [repoId, setRepoId] = useState("");
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [fileTree, setFileTree] = useState<FileTree | null>(null);
  const [workspaceFiles, setWorkspaceFiles] = useState<Record<string, string>>({});
  const [workspaceExcluded, setWorkspaceExcluded] = useState({ credentialFiles: 0, generatedPaths: 0 });
  const [deletedFiles, setDeletedFiles] = useState<string[]>([]);
  const [folder, setFolder] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<string[]>([]);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<[string, string]>(["", ""]);
  const [split, setSplit] = useState(false);
  const [sidebar, setSidebar] = useState(true);
  const [theme, setTheme] = useState<"vs-dark" | "light">("vs-dark");
  const [status, setStatus] = useState("Ready");
  const [error, setError] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [proposal, setProposal] = useState<NexusProposal | null>(null);
  const [proposalPath, setProposalPath] = useState("");
  const [lastUndo, setLastUndo] = useState<{ files: ProposedFile[]; deletedFiles: string[] } | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [sandboxNetwork, setSandboxNetwork] = useState(false);
  const [markers, setMarkers] = useState<editor.IMarker[]>([]);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [commitOpen, setCommitOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState("Update workspace");
  const [netlifyConnection, setNetlifyConnection] = useState<{ siteId: string; siteName: string; siteUrl: string } | null>(null);
  const [netlifyOpen, setNetlifyOpen] = useState(false);
  const [netlifyToken, setNetlifyToken] = useState("");
  const [netlifySiteId, setNetlifySiteId] = useState("");
  const [buildCommand, setBuildCommand] = useState("npm run build");
  const [outputDirectory, setOutputDirectory] = useState("dist");
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [agentTask, setAgentTask] = useState("Review this workspace and help with the current task");
  const [agentReports, setAgentReports] = useState<Array<{ agent: string; title: string; report: string }>>([]);
  const [agentsLoading, setAgentsLoading] = useState(false);
  const editors = useRef<Array<editor.IStandaloneCodeEditor | null>>([null, null]);
  const tabsRef = useRef<Tab[]>([]);
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const saveRequests = useRef<Record<string, Promise<unknown>>>({});
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = useMemo(() => tabs.find((tab) => tab.path === active[0]), [tabs, active]);
  useEffect(() => { tabsRef.current = tabs; }, [tabs]);
  useEffect(() => {
    const subscription = monaco.editor.onDidChangeMarkers((resources) => {
      const activePaths = tabsRef.current.map((tab) => tab.path);
      const next = resources.flatMap((resource) => activePaths.some((path) => decodeURIComponent(resource.path).replace(/^\//, "").endsWith(path)) ? monaco.editor.getModelMarkers({ resource }) : []);
      setMarkers(next);
    });
    return () => subscription.dispose();
  }, []);

  useEffect(() => { void listRepositories().then(setRepos).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    let alive = true;
    void api<{ workspaces: Workspace[] }>("/ide/workspaces").then(({ workspaces: list }) => {
      if (!alive) return;
      setWorkspaces(list);
      const savedId = localStorage.getItem("codemind-ide-workspace");
      const selected = list.find((item) => item.id === savedId) ?? list[0] ?? null;
      setWorkspace(selected);
      setRepoId(selected?.repositoryId ?? "");
    }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (workspace) localStorage.setItem("codemind-ide-workspace", workspace.id);
  }, [workspace?.id]);
  useEffect(() => { void api<{ connection: { siteId: string; siteName: string; siteUrl: string } | null }>("/ide/netlify/connection").then(({ connection }) => setNetlifyConnection(connection)).catch(() => undefined); }, []);
  useEffect(() => {
    if (!repoId) { setFileTree(null); return; }
    let alive = true;
    void api<{ workspaces: Workspace[] }>("/ide/workspaces").then(({ workspaces: list }) => {
      if (!alive) return;
      setWorkspaces(list);
      const found = list.find((item) => item.repositoryId === repoId);
      if (found) setWorkspace(found);
      else void api<{ workspace: Workspace }>("/ide/workspaces", { method: "POST", body: JSON.stringify({ name: repos.find((item) => item.id === repoId)?.fullName ?? "Workspace", repositoryId: repoId }) }).then(({ workspace: created }) => { if (alive) { setWorkspace(created); setWorkspaces((old) => [created, ...old]); } }).catch((e) => setError(e.message));
    }).catch((e) => setError(e.message));
    return () => { alive = false; };
  }, [repoId, repos]);
  useEffect(() => {
    if (!workspace) { setTabs([]); setActive(["", ""]); setWorkspaceFiles({}); setWorkspaceExcluded({ credentialFiles: 0, generatedPaths: 0 }); setDeletedFiles([]); return; }
    const layout = workspace.layout as { tabs?: string[]; active?: [string, string]; split?: boolean; folder?: string; expandedFolders?: string[] };
    const settings = workspace.settings as { theme?: "vs-dark" | "light"; sandboxNetwork?: string };
    setFolder(layout.folder ?? ""); setExpandedFolders(layout.expandedFolders ?? []); setSplit(Boolean(layout.split)); setActive(layout.active ?? [layout.tabs?.[0] ?? "", ""]); setTheme(settings.theme ?? "vs-dark");
    setSandboxNetwork(settings.sandboxNetwork === "enabled");
    let alive = true;
    void api<{ files: Record<string, string>; deletedFiles: string[]; excluded?: { credentialFiles: number; generatedPaths: number } }>(`/ide/workspaces/${workspace.id}/files`).then(async ({ files, deletedFiles: deleted, excluded }) => {
      if (alive) setWorkspaceFiles(files);
      if (alive && excluded) setWorkspaceExcluded(excluded);
      if (alive) setDeletedFiles(deleted);
      const restored = await Promise.all((layout.tabs ?? []).map(async (path) => {
        if (files[path] !== undefined) return { path, content: files[path], saved: files[path], group: (layout.active?.[1] === path ? 1 : 0) as 0 | 1 };
        if (deleted.includes(path)) return null;
        if (!repoId) return null;
        try { const q = new URLSearchParams({ path }); const r = await api<{ content: string }>(`/files/${repoId}/content?${q}`); return { path, content: r.content, saved: r.content, group: (layout.active?.[1] === path ? 1 : 0) as 0 | 1 }; } catch { return null; }
      }));
      if (alive) setTabs(restored.filter((item): item is Tab => item !== null));
    }).catch((e) => setError(e.message));
    return () => { alive = false; };
  }, [workspace?.id]);
  useEffect(() => {
    if (!repoId) { setFileTree(null); return; }
    let alive = true;
    void api<FileTree>(`/files/${repoId}/tree`).then((tree) => {
      if (alive) { setFileTree(tree); setError(""); }
    }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [repoId]);

  const explorerTree = useMemo(() => {
    const nodes = new Map<string, Entry>();
    for (const entry of fileTree?.entries ?? []) nodes.set(entry.path, entry);
    const deleted = new Set(deletedFiles);
    for (const [path, content] of Object.entries(workspaceFiles)) {
      if (excludedWorkspacePath(path)) continue;
      const parts = path.split("/");
      for (let index = 1; index < parts.length; index += 1) {
        const directoryPath = parts.slice(0, index).join("/");
        if (!nodes.has(directoryPath)) nodes.set(directoryPath, { path: directoryPath, name: parts[index - 1], type: "directory", size: null });
      }
      if (!deleted.has(path)) nodes.set(path, { path, name: parts[parts.length - 1], type: "file", size: new TextEncoder().encode(content).byteLength });
    }

    const childrenByParent = new Map<string, Entry[]>();
    for (const entry of nodes.values()) {
      if ([...deleted].some((deletedPath) => entry.path === deletedPath || entry.path.startsWith(`${deletedPath}/`))) continue;
      const parent = entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "";
      const siblings = childrenByParent.get(parent) ?? [];
      siblings.push(entry);
      childrenByParent.set(parent, siblings);
    }
    for (const siblings of childrenByParent.values()) siblings.sort((left, right) =>
      left.type === right.type ? left.name.localeCompare(right.name) : left.type === "directory" ? -1 : 1);

    const rows: ExplorerRow[] = [];
    const appendChildren = (parent: string, depth: number) => {
      for (const entry of childrenByParent.get(parent) ?? []) {
        rows.push({ ...entry, depth });
        if (entry.type === "directory" && expandedFolders.includes(entry.path)) appendChildren(entry.path, depth + 1);
      }
    };
    appendChildren("", 0);
    const allEntries = [...childrenByParent.values()].flat();
    return {
      rows,
      fileCount: allEntries.filter((entry) => entry.type === "file").length,
      totalBytes: allEntries.reduce((total, entry) => total + (entry.type === "file" ? entry.size ?? 0 : 0), 0),
    };
  }, [fileTree, workspaceFiles, deletedFiles, expandedFolders]);
  const { rows: explorerRows, fileCount: visibleFileCount, totalBytes: visibleBytes } = explorerTree;

  const persistLayout = useCallback((nextTabs: Tab[], nextActive: [string, string], nextSplit: boolean, nextFolder = folder, nextExpandedFolders = expandedFolders) => {
    if (!workspace) return;
    if (persistTimer.current) clearTimeout(persistTimer.current);
     persistTimer.current = setTimeout(() => void api(`/ide/workspaces/${workspace.id}`, { method: "PATCH", body: JSON.stringify({ layout: { tabs: nextTabs.map((item) => item.path), active: nextActive, split: nextSplit, folder: nextFolder, expandedFolders: nextExpandedFolders }, settings: { ...workspace.settings, theme, sandboxNetwork: sandboxNetwork ? "enabled" : "disabled" } }) }).catch((e) => setError(e.message)), 300);
  }, [workspace, folder, expandedFolders, theme, sandboxNetwork]);

  const openFile = useCallback(async (path: string, group: 0 | 1 = 0) => {
    try {
      let content: string;
      const persisted = workspace ? await api<{ files: Record<string, string> }>(`/ide/workspaces/${workspace.id}/files`) : null;
      if (persisted?.files[path] !== undefined) content = persisted.files[path];
      else if (repoId) { const q = new URLSearchParams({ path }); content = (await api<{ content: string }>(`/files/${repoId}/content?${q}`)).content; }
      else throw new Error("This file is not available in the selected workspace.");
      setTabs((old) => { const next = old.some((item) => item.path === path) ? old.map((item) => item.path === path ? { ...item, group } : item) : [...old, { path, content, saved: content, group }]; const act: [string, string] = [...active]; act[group] = path; setActive(act); persistLayout(next, act, split); return next; });
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open file"); }
  }, [workspace, repoId, active, persistLayout, split]);

  const saveFile = useCallback(async (path: string) => {
    const tab = tabsRef.current.find((item) => item.path === path); if (!tab || !workspace) return;
    setStatus("Saving…");
    const request = api(`/ide/workspaces/${workspace.id}/files`, { method: "PUT", body: JSON.stringify({ path, content: tab.content }) });
    saveRequests.current[path] = request;
    try {
      await request;
      setWorkspaceFiles((old) => ({ ...old, [path]: tab.content }));
      setTabs((old) => old.map((item) => item.path === path ? { ...item, saved: tab.content } : item)); setStatus(`Saved ${path}`);
    } catch (e) { setStatus("Save failed"); setError(e instanceof Error ? e.message : "Could not save file"); }
    finally { if (saveRequests.current[path] === request) delete saveRequests.current[path]; }
  }, [workspace]);

  const changeCode = useCallback((path: string, value: string) => {
    setTabs((old) => old.map((item) => item.path === path ? { ...item, content: value } : item));
    if (saveTimers.current[path]) clearTimeout(saveTimers.current[path]);
    saveTimers.current[path] = setTimeout(() => { delete saveTimers.current[path]; void saveFile(path); }, 1200);
  }, [saveFile]);
  const bindEditor = (group: 0 | 1): OnMount => (instance, monaco) => {
    editors.current[group] = instance;
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => { const path = active[group]; if (path) void saveFile(path); });
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB, () => setSidebar((open) => !open));
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => { setQuickQuery(""); setQuickOpen(true); });
  };
  function activate(path: string, group: 0 | 1) { setActive((old) => { const next: [string, string] = [...old]; next[group] = path; persistLayout(tabs, next, split); return next; }); }
  function closeTab(path: string) {
    const next = tabs.filter((item) => item.path !== path); const act: [string, string] = [...active].map((p) => p === path ? (next.find((item) => item.group === 0)?.path ?? "") : p) as [string, string];
    setTabs(next); setActive(act); persistLayout(next, act, split);
  }
  async function createWorkspace() {
    const name = window.prompt("Project name", "Untitled workspace");
    if (name === null) return;
    try {
      const result = await api<{ workspace: Workspace }>("/ide/workspaces", { method: "POST", body: JSON.stringify({ name }) });
      setWorkspace(result.workspace);
      setWorkspaces((old) => [result.workspace, ...old]);
      setRepoId("");
      setFolder("");
      setStatus(`Created ${result.workspace.name}`);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create workspace"); }
  }
  function selectWorkspace(id: string) {
    const selected = workspaces.find((item) => item.id === id) ?? null;
    setWorkspace(selected);
    if (!selected) localStorage.removeItem("codemind-ide-workspace");
    setRepoId(selected?.repositoryId ?? "");
    setFolder("");
  }
  async function createWorkspaceFile() {
    if (!workspace) return;
    const path = window.prompt("New workspace file path", folder ? `${folder}/new-file.ts` : "new-file.ts");
    if (!path) return;
    try {
      await api(`/ide/workspaces/${workspace.id}/files`, { method: "PUT", body: JSON.stringify({ path, content: "" }) });
      setWorkspaceFiles((old) => ({ ...old, [path]: "" }));
      setDeletedFiles((old) => old.filter((item) => item !== path));
      await openFile(path);
      setStatus(`Created ${path}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create workspace file"); }
  }
  async function renameWorkspaceFile(path: string) {
    if (!workspace) return;
    const toPath = window.prompt("Rename workspace file", path);
    if (!toPath || toPath === path) return;
    try {
      if (saveTimers.current[path]) { clearTimeout(saveTimers.current[path]); delete saveTimers.current[path]; }
      await saveRequests.current[path];
      await api(`/ide/workspaces/${workspace.id}/files/rename`, { method: "POST", body: JSON.stringify({ fromPath: path, toPath }) });
      setWorkspaceFiles((old) => { const next = { ...old, [toPath]: old[path] }; delete next[path]; return next; });
      setDeletedFiles((old) => [...new Set([...old, path])].filter((item) => item !== toPath));
      const nextTabs = tabs.map((item) => item.path === path ? { ...item, path: toPath } : item);
      const nextActive = active.map((item) => item === path ? toPath : item) as [string, string];
      setTabs(nextTabs); setActive(nextActive); persistLayout(nextTabs, nextActive, split);
      setStatus(`Renamed ${path}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not rename workspace file"); }
  }
  async function deleteWorkspaceFile(path: string) {
    if (!workspace || !window.confirm(`Delete workspace file ${path}?`)) return;
    try {
      if (saveTimers.current[path]) { clearTimeout(saveTimers.current[path]); delete saveTimers.current[path]; }
      await saveRequests.current[path];
      await api(`/ide/workspaces/${workspace.id}/files?${new URLSearchParams({ path })}`, { method: "DELETE" });
      setWorkspaceFiles((old) => { const next = { ...old }; delete next[path]; return next; });
      setDeletedFiles((old) => [...new Set([...old, path])]);
      closeTab(path);
      setStatus(`Deleted ${path}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not delete workspace file"); }
  }
  async function toggleSandboxNetwork() {
    if (!workspace) return;
    const enabled = !sandboxNetwork;
    try {
      await api(`/ide/execution/${workspace.id}/network`, { method: "PATCH", body: JSON.stringify({ enabled }) });
      setSandboxNetwork(enabled);
      setStatus(enabled ? "Sandbox network enabled" : "Sandbox network disabled");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update sandbox network access"); }
  }
  async function syncSandboxFiles() {
    if (!workspace) return;
    const result = await api<{ files: Record<string, string>; deletedFiles: string[]; syncedFiles: number }>(`/ide/execution/${workspace.id}/sync`, { method: "POST" });
    setWorkspaceFiles(result.files); setDeletedFiles(result.deletedFiles);
    setTabs((old) => old.filter((tab) => !result.deletedFiles.includes(tab.path)).map((tab) => result.files[tab.path] === undefined ? tab : { ...tab, content: result.files[tab.path], saved: result.files[tab.path] }));
    setStatus(`Synced ${result.syncedFiles} file changes from sandbox`);
  }
  async function commitToGitHub(event: FormEvent) {
    event.preventDefault();
    if (!workspace || !commitMessage.trim()) return;
    try {
      const files = Object.fromEntries(tabs.map(({ path, content }) => [path, content]));
      for (const tab of tabs) if (tab.content !== tab.saved) await api(`/ide/workspaces/${workspace.id}/files`, { method: "PUT", body: JSON.stringify({ path: tab.path, content: tab.content }) });
      const result = await api<{ commit: { sha: string; url: string; branch: string; files: number; deletedFiles: number } }>(`/ide/github/${workspace.id}/commit`, { method: "POST", body: JSON.stringify({ message: commitMessage, files, deletedFiles }) });
      setTabs((old) => old.map((tab) => ({ ...tab, saved: tab.content })));
      setWorkspaceFiles((old) => ({ ...old, ...files }));
      setCommitOpen(false);
      setStatus(`Committed ${result.commit.sha.slice(0, 7)} to ${result.commit.branch}`);
      window.open(result.commit.url, "_blank", "noopener,noreferrer");
    } catch (e) { setError(e instanceof Error ? e.message : "GitHub commit failed"); }
  }
  async function connectNetlify(event: FormEvent) {
    event.preventDefault();
    try {
      const result = await api<{ connection: { siteId: string; siteName: string; siteUrl: string } }>("/ide/netlify/connection", { method: "PUT", body: JSON.stringify({ token: netlifyToken, siteId: netlifySiteId }) });
      setNetlifyConnection(result.connection); setNetlifyToken(""); setNetlifySiteId(""); setStatus(`Connected Netlify site ${result.connection.siteName}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Netlify connection failed"); }
  }
  async function deployToNetlify(event: FormEvent) {
    event.preventDefault();
    if (!workspace) return;
    try {
      const result = await api<{ deploy: { id: string; state: string; url: string } }>(`/ide/netlify/workspaces/${workspace.id}/deploy`, { method: "POST", body: JSON.stringify({ buildCommand, outputDirectory }) });
      setNetlifyOpen(false); setStatus(`Netlify deploy ${result.deploy.state}`); window.open(result.deploy.url, "_blank", "noopener,noreferrer");
    } catch (e) { setError(e instanceof Error ? e.message : "Netlify deploy failed"); }
  }
  async function disconnectNetlify() {
    try { await api("/ide/netlify/connection", { method: "DELETE" }); setNetlifyConnection(null); setNetlifyToken(""); setNetlifySiteId(""); setStatus("Netlify disconnected"); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not disconnect Netlify"); }
  }
  async function runNexusAgents(event: FormEvent) {
    event.preventDefault();
    if (!workspace) return;
    setAgentsLoading(true);
    try {
      const safeTabs = tabs.filter(({ path }) => !excludedWorkspacePath(path));
      const result = await api<{ reports: Array<{ agent: string; title: string; report: string }> }>(`/ide/agents/${workspace.id}/review`, { method: "POST", body: JSON.stringify({ task: agentTask, files: safeTabs.slice(0, 8).map(({ path, content }) => ({ path, content: content.slice(0, 40_000) })) }) });
      setAgentReports(result.reports);
    } catch (e) { setError(e instanceof Error ? e.message : "NEXUS agents could not complete the review"); }
    finally { setAgentsLoading(false); }
  }
  async function requestAIEdit() {
    if (!current || !aiPrompt.trim()) return;
    if (excludedWorkspacePath(current.path)) { setError("NEXUS editing is disabled for credential files so their contents stay private."); return; }
    setStatus("NEXUS is preparing an edit…");
    try {
      const conversation = await createConversation(repoId || null);
      const activeEditor = editors.current[active[1] === current.path && split ? 1 : 0];
      const selection = activeEditor?.getSelection();
      const selected = selection && !selection.isEmpty() ? activeEditor?.getModel()?.getValueInRange(selection) ?? "" : "";
      const prompt = `You are CODEMIND NEXUS. Return ONLY JSON: {"files":[{"path":"relative/path","content":"complete contents"}],"deletions":["relative/path"]}. Max 20 paths; do not use absolute paths, traversal, .env, .npmrc, or credential files. Apply: ${aiPrompt}\n\nSelected code:\n${selected}\n\nCurrent file ${current.path}:\n${current.content}`;
      const result = await sendConversationMessage(conversation.id, prompt, crypto.randomUUID());
      const raw = result.assistantMessage.content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const parsed = JSON.parse(raw) as { files?: Array<{ path?: unknown; content?: unknown }>; deletions?: unknown[] };
      if (!Array.isArray(parsed.files) || !Array.isArray(parsed.deletions ?? []) || parsed.files.length + (parsed.deletions?.length ?? 0) < 1 || parsed.files.length + (parsed.deletions?.length ?? 0) > 20) throw new Error("NEXUS returned an invalid change set. Try a more focused request.");
      const safePath = (path: string) => !path.includes("\\") && !path.startsWith("/") && path.split("/").every((part) => part && part !== "." && part !== "..") && !excludedWorkspacePath(path);
      const originalFor = async (path: string) => {
        const openFile = tabs.find((tab) => tab.path === path)?.content;
        if (openFile !== undefined) return openFile;
        if (workspaceFiles[path] !== undefined) return workspaceFiles[path];
        if (!repoId) return null;
        try { return (await api<{ content: string }>(`/files/${repoId}/content?${new URLSearchParams({ path })}`)).content; }
        catch (error) { if (error instanceof Error && "status" in error && error.status === 404) return null; throw error; }
      };
      const files: ProposedFile[] = [];
      for (const item of parsed.files) {
        if (typeof item.path !== "string" || typeof item.content !== "string" || item.content.length > 1_000_000 || !safePath(item.path)) throw new Error("NEXUS proposed an unsafe path or oversized file.");
        files.push({ path: item.path, original: await originalFor(item.path), modified: item.content });
      }
      const deletions: NexusProposal["deletions"] = [];
      for (const path of parsed.deletions ?? []) {
        if (typeof path !== "string" || !safePath(path)) throw new Error("NEXUS proposed an unsafe deletion path.");
        deletions.push({ path, original: await originalFor(path) });
      }
      const first = files[0]; const firstDeletion = deletions[0];
      setProposal({ files, deletions, path: first?.path ?? firstDeletion?.path ?? "", original: first?.original ?? firstDeletion?.original ?? "", modified: first?.modified ?? "" }); setProposalPath(first?.path ?? firstDeletion?.path ?? ""); setAiOpen(false); setStatus(`Review ${files.length + deletions.length} proposed changes`);
    } catch (e) { setError(e instanceof Error ? e.message : "NEXUS could not propose an edit"); setStatus("Ready"); }
  }
  async function applyProposal() {
    if (!proposal || !workspace) return;
    const applied = proposal;
    const inverseFiles = [...applied.files.filter((file) => file.original !== null).map((file) => ({ path: file.path, content: file.original! })), ...applied.deletions.filter((file) => file.original !== null).map((file) => ({ path: file.path, content: file.original! }))];
    const inverseDeleted = applied.files.filter((file) => file.original === null).map((file) => file.path);
    try {
      await api(`/ide/workspaces/${workspace.id}/files/batch`, { method: "PUT", body: JSON.stringify({ files: applied.files.map(({ path, modified }) => ({ path, content: modified })), deletedFiles: applied.deletions.map(({ path }) => path) }) });
      setLastUndo({ files: inverseFiles.map(({ path, content }) => ({ path, original: null, modified: content })), deletedFiles: inverseDeleted });
      setTabs((old) => old.map((item) => { const change = applied.files.find((file) => file.path === item.path); return change ? { ...item, content: change.modified, saved: change.modified } : item; }).filter((item) => !applied.deletions.some((file) => file.path === item.path)));
      setWorkspaceFiles((old) => { const next = { ...old }; for (const file of applied.files) next[file.path] = file.modified; for (const file of applied.deletions) delete next[file.path]; return next; });
      setDeletedFiles((old) => [...new Set([...old.filter((path) => !applied.files.some((file) => file.path === path)), ...applied.deletions.map((file) => file.path)])]);
      setProposal(null); setStatus(`Applied ${applied.files.length + applied.deletions.length} reviewed changes`);
    } catch (e) { setStatus("Apply failed"); setError(e instanceof Error ? e.message : "Could not apply the proposal"); }
  }

  async function undoLastNexusChange() {
    if (!workspace || !lastUndo) return;
    try {
      await api(`/ide/workspaces/${workspace.id}/files/batch`, { method: "PUT", body: JSON.stringify({ files: lastUndo.files.map(({ path, modified }) => ({ path, content: modified })), deletedFiles: lastUndo.deletedFiles }) });
      setWorkspaceFiles((old) => { const next = { ...old }; for (const file of lastUndo.files) next[file.path] = file.modified; for (const path of lastUndo.deletedFiles) delete next[path]; return next; });
      setDeletedFiles((old) => [...new Set([...old.filter((path) => !lastUndo.files.some((file) => file.path === path)), ...lastUndo.deletedFiles])]);
      setTabs((old) => old.map((item) => { const change = lastUndo.files.find((file) => file.path === item.path); return change ? { ...item, content: change.modified, saved: change.modified } : item; }).filter((item) => !lastUndo.deletedFiles.includes(item.path)));
      setLastUndo(null); setStatus("Undid the last NEXUS change");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not undo the last NEXUS change"); }
  }

  const editorPane = (group: 0 | 1) => {
    const file = tabs.find((item) => item.path === active[group] && item.group === group);
    return <section className="ide-group" key={group}>
      <div className="ide-tabs">{tabs.filter((item) => item.group === group).map((item) => <div key={item.path} className={`ide-tab ${active[group] === item.path ? "active" : ""}`} onClick={() => activate(item.path, group)} onContextMenu={(event) => { event.preventDefault(); setContextMenu({ path: item.path, x: event.clientX, y: event.clientY }); }}><FileCode2 size={13} /><span title={item.path}>{item.path.split("/").pop()}{item.content !== item.saved && <i>●</i>}</span><button onClick={(event) => { event.stopPropagation(); closeTab(item.path); }} aria-label={`Close ${item.path}`}><X size={13} /></button></div>)}<button className="ide-tab-add" onClick={() => setFolder("")} title="Browse files"><Plus size={14} /></button></div>
      {file ? <Editor key={file.path} path={file.path} language={languageFor(file.path)} theme={theme} value={file.content} onChange={(value) => changeCode(file.path, value ?? "")} onMount={bindEditor(group)} height="100%" options={{ automaticLayout: true, minimap: { enabled: true }, lineNumbers: "on", folding: true, scrollBeyondLastLine: false, tabSize: 2, wordWrap: "off", suggestOnTriggerCharacters: true, quickSuggestions: true, formatOnPaste: true, formatOnType: true, renderWhitespace: "selection", bracketPairColorization: { enabled: true }, fontFamily: "Cascadia Code, Consolas, monospace", fontSize: 13, padding: { top: 10 } }} /> : <div className="ide-empty"><Braces size={28} /><p>Open a file to start editing</p><small>Ctrl+P file navigation · Ctrl+Shift+F search</small></div>}
    </section>;
  };

  const toggleDirectory = (path: string) => {
    const next = expandedFolders.includes(path)
      ? expandedFolders.filter((item) => item !== path)
      : [...expandedFolders, path];
    setExpandedFolders(next);
    const nextFolder = folder === path || folder.startsWith(`${path}/`)
      ? path.split("/").slice(0, -1).join("/")
      : path;
    setFolder(nextFolder);
    persistLayout(tabs, active, split, nextFolder, next);
  };
  const renderExplorerRows = () => explorerRows.map((entry) => {
    const isWorkspaceFile = Object.hasOwn(workspaceFiles, entry.path);
    const isExpanded = expandedFolders.includes(entry.path);
    return <button
      key={entry.path}
      className={`ide-file-row ${isWorkspaceFile ? "is-workspace-file" : ""}`}
      aria-expanded={entry.type === "directory" ? isExpanded : undefined}
      onContextMenu={(event) => {
        if (entry.type === "file") {
          event.preventDefault();
          setContextMenu({ path: entry.path, x: event.clientX, y: event.clientY });
        }
      }}
      onClick={() => entry.type === "directory" ? toggleDirectory(entry.path) : void openFile(entry.path)}
    >
      <span className="ide-file-indent" style={{ width: `${5 + entry.depth * 14}px`, flexBasis: `${5 + entry.depth * 14}px` }} />
      {entry.type === "directory"
        ? isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />
        : null}
      {entry.type === "directory" ? isExpanded ? <FolderOpen size={14} /> : <Folder size={14} /> : <FileCode2 size={14} />}
      <span>{entry.name}</span>
    </button>;
  });

  return <div className={`ide-shell ${theme === "light" ? "ide-light" : ""}`}>
    <header className="ide-toolbar"><div className="ide-brand"><Braces size={17} /><strong>CODEMIND</strong><span>IDE</span></div><button onClick={() => setSidebar((value) => !value)} title="Toggle explorer (Ctrl+B)"><PanelLeft size={16} /></button><button onClick={() => void createWorkspace()} title="Create a standalone project"><Plus size={15} /> New project</button><label className="ide-repo" title="Optionally open a GitHub-linked workspace"><GitBranch size={14} /><select value={repoId} onChange={(e) => { setRepoId(e.target.value); if (!e.target.value) { setWorkspace(null); localStorage.removeItem("codemind-ide-workspace"); } }}><option value="">GitHub repository (optional)</option>{repos.map((repo) => <option key={repo.id} value={repo.id}>{repo.fullName}</option>)}</select><ChevronDown size={13} /></label><div className="ide-spacer"/><button onClick={() => current && void saveFile(current.path)} title="Save (Ctrl+S)"><Save size={15} /></button><button onClick={() => { void editors.current[active[0] ? 0 : 1]?.getAction("editor.action.formatDocument")?.run(); }} title="Format document"><Braces size={15} /></button><button onClick={() => { void editors.current[active[0] ? 0 : 1]?.getAction("actions.find")?.run(); }} title="Find and replace (Ctrl+F / Ctrl+H)"><Search size={16} /></button><button onClick={() => setSplit((value) => { const next = !value; if (next && active[0]) { const tab = tabs.find((item) => item.path === active[0]); if (tab) setTabs((old) => old.map((item) => item.path === tab.path ? { ...item, group: 1 } : item)); setActive(["", active[0]]); } persistLayout(tabs, active, next); return next; })} title="Split editor"><SplitSquareHorizontal size={16} /></button><button onClick={() => setTheme((value) => value === "vs-dark" ? "light" : "vs-dark")} title="Toggle theme">{theme === "vs-dark" ? <Sun size={16} /> : <Moon size={16} />}</button><button className="ide-ai-button" onClick={() => setAiOpen(true)}><MessageSquareText size={15} /> NEXUS</button></header>
    <div className="ide-workarea">{sidebar && <aside className="ide-sidebar"><div className="ide-sidebar-title"><span>EXPLORER</span><button onClick={() => void createWorkspaceFile()} title="New workspace file" disabled={!workspace}><Plus size={15} /></button></div>{error && <div className="ide-error">{error}<button onClick={() => setError("")}>×</button></div>}{workspace ? <><div className="ide-project-name"><Folder size={14} />{repos.find((item) => item.id === workspace.repositoryId)?.fullName ?? workspace.name}</div><div className="ide-tree-summary"><span>{visibleFileCount.toLocaleString()} files · {(visibleBytes / (1024 * 1024)).toFixed(2)} MB</span><small>{fileTree ? `Repository listing limits: ${fileTree.limits.maxFiles.toLocaleString()} files, ${fileTree.limits.maxEntries.toLocaleString()} entries, ${fileTree.limits.maxFileBytes / (1024 * 1024)} MB/file, ${fileTree.limits.maxTotalBytes / (1024 * 1024)} MB total` : "Workspace files are listed in full; editor limit: 1 MB/file. Sandbox sync: 4,000 files, 25 MB total, 2 MB/file."}</small>{fileTree && Object.values(fileTree.excluded).some((count) => count > 0) && <small>Repository exclusions: {fileTree.excluded.credentialFiles} credential files, {fileTree.excluded.generatedDirectories} generated folders, {fileTree.excluded.largeFiles} large files, {fileTree.excluded.nonTextFiles} non-text files</small>}{(workspaceExcluded.credentialFiles > 0 || workspaceExcluded.generatedPaths > 0) && <small>Workspace exclusions: {workspaceExcluded.credentialFiles} credential files and {workspaceExcluded.generatedPaths} generated paths hidden</small>}</div><div className="ide-file-list">{renderExplorerRows()}</div></> : <p className="ide-hint">Create a project to start coding. GitHub is optional.</p>}<div className="ide-sidebar-bottom"><span>WORKSPACES</span><select value={workspace?.id ?? ""} onChange={(e) => selectWorkspace(e.target.value)}><option value="">Select workspace</option>{workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button onClick={() => void createWorkspace()}><Plus size={13} /> New project</button></div></aside>}
       <main className="ide-main"><div className={`ide-editors ${split ? "is-split" : ""}`}>{editorPane(0)}{split && editorPane(1)}</div>{proposal && <div className="ide-review"><header><strong>Review {proposal.files.length + proposal.deletions.length} NEXUS changes</strong><select value={proposalPath} onChange={(event) => { const path = event.target.value; const file = proposal.files.find((item) => item.path === path); const deletion = proposal.deletions.find((item) => item.path === path); setProposalPath(path); setProposal({ ...proposal, path, original: file?.original ?? deletion?.original ?? "", modified: file?.modified ?? "" }); }}>{[...proposal.files.map((file) => file.path), ...proposal.deletions.map((file) => file.path)].map((path) => <option key={path} value={path}>{proposal.deletions.some((item) => item.path === path) ? "Delete · " : "Edit · "}{path}</option>)}</select><button onClick={() => setProposal(null)}>Discard</button><button className="ide-apply" onClick={() => void applyProposal()}>Apply all</button>{lastUndo && <button onClick={() => void undoLastNexusChange()}>Undo last</button>}</header><DiffEditor original={proposal.original} modified={proposal.modified} language={languageFor(proposal.path)} theme={theme} height="min(45vh, 380px)" options={{ readOnly: true, renderSideBySide: true, automaticLayout: true, minimap: { enabled: false } }} /></div>}{problemsOpen && <section className="ide-problems"><header><strong>Problems · {markers.length}</strong><button onClick={() => setProblemsOpen(false)}>×</button></header>{markers.length ? markers.map((marker, index) => <button key={`${marker.resource.toString()}:${marker.startLineNumber}:${index}`} onClick={() => { const path = decodeURIComponent(marker.resource.path).replace(/^\//, ""); void openFile(path); window.setTimeout(() => editors.current[active[1] && split ? 1 : 0]?.revealLineInCenter(marker.startLineNumber), 50); }}><span>{marker.severity === monaco.MarkerSeverity.Error ? "Error" : marker.severity === monaco.MarkerSeverity.Warning ? "Warning" : "Info"}</span><code>{decodeURIComponent(marker.resource.path).replace(/^\//, "")}</code><span>{marker.message}</span><small>{marker.startLineNumber}:{marker.startColumn}</small></button>) : <p>No diagnostics reported for open files.</p>}</section>}<footer className="ide-status"><button onClick={() => setProblemsOpen((value) => !value)}>Problems {markers.length}</button><span><GitBranch size={12} /> main</span><span>{status}</span><span>{current ? languageFor(current.path) : "CODEMIND IDE"}</span></footer></main></div>
    {workspace && <div className="ide-actions">{workspace.repositoryId && (netlifyConnection ? <button className="ide-terminal-toggle" onClick={() => setNetlifyOpen(true)} title={`Deploy to ${netlifyConnection.siteName}`}><CloudUpload size={15} /> Deploy</button> : <button className="ide-terminal-toggle" onClick={() => setNetlifyOpen(true)}>Connect Netlify</button>)}{workspace.repositoryId && <button className="ide-terminal-toggle" onClick={() => setCommitOpen(true)} title="Review and commit workspace changes"><GitCommit size={15} /> Commit &amp; Push</button>}<button className="ide-terminal-toggle" onClick={() => void toggleSandboxNetwork()} title="Toggle outbound network access for this workspace">Network {sandboxNetwork ? "On" : "Off"}</button><button className="ide-terminal-toggle" onClick={() => setTerminalOpen(true)} title="Open sandbox terminal and preview"><TerminalIcon size={15} /> Terminal</button><button className="ide-terminal-toggle" onClick={() => { setAgentReports([]); setAgentsOpen(true); }}>NEXUS agents</button></div>}
    {terminalOpen && workspace && <IdeTerminal workspaceId={workspace.id} onSync={syncSandboxFiles} onClose={() => setTerminalOpen(false)} />}
    {agentsOpen && <div className="ide-modal-backdrop" onClick={() => !agentsLoading && setAgentsOpen(false)}><form className="ide-ai-modal ide-agent-modal" onSubmit={(event) => void runNexusAgents(event)} onClick={(event) => event.stopPropagation()}><div><strong>NEXUS multi-agent review</strong><button type="button" disabled={agentsLoading} onClick={() => setAgentsOpen(false)}><X size={15}/></button></div><p>Four independent AI reviews run for architecture, security, debugging, and testing. No files are changed.</p><textarea value={agentTask} onChange={(event) => setAgentTask(event.target.value)} maxLength={2000}/><button className="ide-apply" type="submit" disabled={!agentTask.trim() || agentsLoading}>{agentsLoading ? "Agents reviewing…" : "Run four agents"}</button>{agentReports.map((report) => <article key={report.agent}><h3>{report.title}</h3><pre>{report.report}</pre></article>)}</form></div>}
    {netlifyOpen && <div className="ide-modal-backdrop" onClick={() => setNetlifyOpen(false)}><form className="ide-ai-modal" onSubmit={(event) => netlifyConnection ? void deployToNetlify(event) : void connectNetlify(event)} onClick={(event) => event.stopPropagation()}><div><strong>{netlifyConnection ? `Deploy to ${netlifyConnection.siteName}` : "Connect Netlify"}</strong><button type="button" onClick={() => { setNetlifyOpen(false); setNetlifyToken(""); }}><X size={15}/></button></div>{netlifyConnection ? <><p>Connected site: <a href={netlifyConnection.siteUrl} target="_blank" rel="noreferrer">{netlifyConnection.siteUrl}</a>. Build runs in the isolated workspace sandbox; deployment credentials stay on the API server.</p><label>Build command<input value={buildCommand} onChange={(event) => setBuildCommand(event.target.value)} maxLength={1000}/></label><label>Output directory<input value={outputDirectory} onChange={(event) => setOutputDirectory(event.target.value)} maxLength={200}/></label><button className="ide-apply" type="submit">Build and deploy</button><button type="button" onClick={() => void disconnectNetlify()}>Disconnect Netlify</button></> : <><p>Enter a Netlify personal access token and the site’s project ID. The token is verified and encrypted on the server; it is never stored in this browser.</p><label>Personal access token<input type="password" autoComplete="new-password" value={netlifyToken} onChange={(event) => setNetlifyToken(event.target.value)} maxLength={500}/></label><label>Netlify site ID<input value={netlifySiteId} onChange={(event) => setNetlifySiteId(event.target.value)} maxLength={200}/></label><button className="ide-apply" type="submit" disabled={!netlifyToken || !netlifySiteId}>Verify and connect</button></>}</form></div>}
    {commitOpen && <div className="ide-modal-backdrop" onClick={() => setCommitOpen(false)}><form className="ide-ai-modal" onSubmit={(event) => void commitToGitHub(event)} onClick={(event) => event.stopPropagation()}><div><strong>Commit workspace to GitHub</strong><button type="button" onClick={() => setCommitOpen(false)}><X size={15}/></button></div><p>Creates a commit on the connected repository’s default branch. It includes saved workspace files and deletion markers. Confirm the diff in the review panel before committing.</p><input autoFocus value={commitMessage} onChange={(event) => setCommitMessage(event.target.value)} maxLength={200} placeholder="Commit message"/><button className="ide-apply" type="submit" disabled={!commitMessage.trim()}>Create commit</button></form></div>}
    {contextMenu && <><button className="ide-context-dismiss" aria-label="Close context menu" onClick={() => setContextMenu(null)} /><div className="ide-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }}>{Object.hasOwn(workspaceFiles, contextMenu.path) && <button onClick={() => { const path = contextMenu.path; setContextMenu(null); void renameWorkspaceFile(path); }}>Rename workspace file…</button>}<button onClick={() => { const path = contextMenu.path; setContextMenu(null); void deleteWorkspaceFile(path); }}>Delete file from workspace</button><button onClick={() => { closeTab(contextMenu.path); setContextMenu(null); }}>Close</button><button onClick={() => { setTabs((old) => old.filter((item) => item.path === contextMenu.path)); setActive([contextMenu.path, ""]); setSplit(false); setContextMenu(null); }}>Close other tabs</button><button onClick={() => { setSplit(true); setTabs((old) => old.map((item) => item.path === contextMenu.path ? { ...item, group: 1 } : item)); setActive(["", contextMenu.path]); setContextMenu(null); }}>Move to right group</button></div></>}
    {quickOpen && <div className="ide-modal-backdrop" onClick={() => setQuickOpen(false)}><div className="ide-quick-open" onClick={(e) => e.stopPropagation()}><input autoFocus value={quickQuery} onChange={(e) => setQuickQuery(e.target.value)} placeholder="Search open files…" onKeyDown={(e) => { if (e.key === "Escape") setQuickOpen(false); if (e.key === "Enter") { const candidate = tabs.find((tab) => tab.path.toLowerCase().includes(quickQuery.toLowerCase())); if (candidate) { activate(candidate.path, 0); setQuickOpen(false); } } }} />{tabs.filter((tab) => tab.path.toLowerCase().includes(quickQuery.toLowerCase())).slice(0, 8).map((tab) => <button key={tab.path} onClick={() => { activate(tab.path, 0); setQuickOpen(false); }}><FileCode2 size={14}/>{tab.path}</button>)}<small>Ctrl+P · Navigate open files</small></div></div>}
    {aiOpen && <div className="ide-modal-backdrop" onClick={() => setAiOpen(false)}><form className="ide-ai-modal" onSubmit={(e) => { e.preventDefault(); void requestAIEdit(); }} onClick={(e) => e.stopPropagation()}><div><strong>NEXUS · Edit current file</strong><button type="button" onClick={() => setAiOpen(false)}><X size={15}/></button></div><p>Current file: <code>{current?.path ?? "No file open"}</code>. NEXUS will create a proposed edit for review.</p><textarea autoFocus value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="Describe the change you want…"/><button className="ide-apply" type="submit" disabled={!current || !aiPrompt.trim()}>Generate review diff</button></form></div>}
  </div>;
}
