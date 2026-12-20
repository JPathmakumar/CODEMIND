import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Editor, { DiffEditor, loader, type OnMount } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import type { editor } from "monaco-editor";
import { Braces, ChevronDown, ChevronRight, CloudUpload, FileCode2, Folder, FolderOpen, GitBranch, GitCommit, MessageSquareText, Moon, PanelLeft, Plus, RefreshCw, Save, Search, Settings, SplitSquareHorizontal, Sun, Terminal as TerminalIcon, X } from "lucide-react";
import { createConversation, listRepositories, sendConversationMessage, type RepositoryOption } from "../services/assistant";
import { buildExplorerRows, directoryAncestors, mergeExplorerEntries, normalizeWorkspacePath, type ExplorerEntry } from "./explorer-model";
import { configureMonacoLanguageServices, defaultEditorPreferences, editorOptions, normalizeEditorPreferences, type EditorPreferences } from "./editor-preferences";
import { findSpellingIssues, spellingSegments, type SpellingIssue } from "../utils/spelling";
import { loadEnglishSpellChecker } from "../utils/spellchecker";
import { formatCode, supportsFormatting } from "../utils/formatter";
import { synchronizeGitHubRepository, type RepositorySyncProgress } from "../services/repository-sync";
import { accountSettingsRequest, type SettingsSnapshot } from "../services/account-settings";
import IdeTerminal from "./IdeTerminal";
import "./CodeExplorer.css";

loader.config({ monaco });
configureMonacoLanguageServices(monaco);

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");
type Entry = ExplorerEntry & { reason?: string };
type DirectoryPage = {
  entries: Array<Omit<Entry, "source">>;
  cursor: number | null;
  hasMore: boolean;
  totalEntries: number;
  excluded?: { credentialFiles: number; generatedDirectories: number; largeFiles: number; nonTextFiles: number };
  deletedFiles?: string[];
  limits: { pageSize: number; maxPageSize: number; maxFileBytes: number };
};
type SearchPage = { entries: Array<Omit<Entry, "source">>; cursor: number | null; hasMore: boolean };
type ListingExclusions = { credentialFiles: number; generatedDirectories: number; largeFiles: number; nonTextFiles: number };
type DirectoryListing = {
  entries: Entry[];
  repositoryTotalEntries: number;
  workspaceTotalEntries: number;
  repositoryExcluded?: ListingExclusions;
  workspaceExcluded?: ListingExclusions;
  repositoryCursor: number | null;
  repositoryHasMore: boolean;
  workspaceCursor: number | null;
  workspaceHasMore: boolean;
  loading: boolean;
  error?: string;
};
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
const spellIssuesByModel = new Map<string, SpellingIssue[]>();
let spellCodeActionsRegistered = false;
let spellingErrorHandler: (message: string) => void = () => undefined;
let spellingRefreshHandler: () => void = () => undefined;

function registerSpellingCodeActions(onError: (message: string) => void, refresh: () => void) {
  spellingErrorHandler = onError;
  spellingRefreshHandler = refresh;
  if (spellCodeActionsRegistered) return;
  spellCodeActionsRegistered = true;
  monaco.editor.registerCommand("codemind.spelling.addWord", async (_accessor, candidate: unknown) => {
    if (typeof candidate !== "string") return;
    try {
      await (await loadEnglishSpellChecker()).addWord(candidate);
      spellingRefreshHandler();
    } catch (cause) {
      spellingErrorHandler(cause instanceof Error ? cause.message : "The word could not be added to the dictionary.");
    }
  });
  for (const language of ["javascript", "typescript", "javascriptreact", "typescriptreact", "html", "css", "scss", "markdown"]) {
    monaco.languages.registerCodeActionProvider(language, {
      provideCodeActions(model, range) {
        const issues = spellIssuesByModel.get(model.uri.toString()) ?? [];
        const rangeStart = model.getOffsetAt({ lineNumber: range.startLineNumber, column: range.startColumn });
        const rangeEnd = model.getOffsetAt({ lineNumber: range.endLineNumber, column: range.endColumn });
        const matchingIssues = issues.filter((issue) => issue.offset + issue.length >= rangeStart && issue.offset <= rangeEnd);
        const actions = matchingIssues.flatMap((issue) => [
          ...issue.suggestions.map((suggestion) => {
            const start = model.getPositionAt(issue.offset);
            const end = model.getPositionAt(issue.offset + issue.length);
            return {
              title: `Change "${issue.word}" to "${suggestion}"`,
              kind: "quickfix",
              edit: {
                edits: [{
                  resource: model.uri,
                  textEdit: {
                    range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
                    text: suggestion,
                  },
                  versionId: model.getVersionId(),
                }],
              },
            };
          }),
          {
            title: `Add "${issue.word}" to dictionary`,
            kind: "quickfix",
            command: {
              id: "codemind.spelling.addWord",
              title: `Add "${issue.word}" to dictionary`,
              arguments: [issue.word],
            },
          },
        ]);
        return { actions, dispose: () => undefined };
      },
    }, { providedCodeActionKinds: ["quickfix"] });
  }
}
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
  const [directoryListings, setDirectoryListings] = useState<Record<string, DirectoryListing>>({});
  const [workspaceFiles, setWorkspaceFiles] = useState<Record<string, string>>({});
  const [workspaceExcluded, setWorkspaceExcluded] = useState({ credentialFiles: 0, generatedPaths: 0 });
  const [repositoryExcluded, setRepositoryExcluded] = useState({ credentialFiles: 0, generatedDirectories: 0, largeFiles: 0, nonTextFiles: 0 });
  const [repositoryReadyFor, setRepositoryReadyFor] = useState("");
  const repositoryReady = !repoId || repositoryReadyFor === repoId;
  const [repositorySyncProgress, setRepositorySyncProgress] = useState<RepositorySyncProgress | null>(null);
  const [repositorySyncError, setRepositorySyncError] = useState("");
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
  const [quickResults, setQuickResults] = useState<Entry[]>([]);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editorPreferences, setEditorPreferences] = useState<EditorPreferences>(() => {
    try {
      const saved = localStorage.getItem("codemind-ide-editor-settings");
      return saved ? normalizeEditorPreferences(JSON.parse(saved)) : defaultEditorPreferences;
    } catch (cause) {
      console.error("Saved IDE editor settings could not be loaded.", cause);
      return defaultEditorPreferences;
    }
  });
  const [fileSearch, setFileSearch] = useState("");
  const [editorError, setEditorError] = useState("");
  const [searchResults, setSearchResults] = useState<Entry[]>([]);
  const [searchCursors, setSearchCursors] = useState<{ repository: number | null; workspace: number | null }>({ repository: null, workspace: null });
  const [searchLoading, setSearchLoading] = useState(false);
  const [explorerRefreshing, setExplorerRefreshing] = useState(false);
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
  const projectModelsRef = useRef(new Map<string, editor.ITextModel>());
  const dependencyModelsRef = useRef(new Map<string, editor.ITextModel>());
  const spellRefreshers = useRef<Array<(() => void) | null>>([null, null]);
  const spellEnabled = useRef(editorPreferences.spellCheck);
  const editorPreferencesHydrated = useRef(false);
  const tabsRef = useRef<Tab[]>([]);
  const modelPathsRef = useRef(new Map<string, string>());
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const saveRequests = useRef<Record<string, Promise<unknown>>>({});
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const directoryListingsRef = useRef<Record<string, DirectoryListing>>({});
  const directoryRequestIds = useRef<Record<string, number>>({});
  const searchRequestId = useRef(0);
  const repositorySyncRequestId = useRef(0);
  const current = useMemo(() => tabs.find((tab) => tab.path === active[0]), [tabs, active]);
  const modelUriFor = useCallback((path: string) => monaco.Uri.file(`/${workspace?.id || repoId || "standalone"}/${path}`), [repoId, workspace?.id]);
  const syncRepository = useCallback(async (repositoryId: string) => {
    const requestId = ++repositorySyncRequestId.current;
    const latest: { value: RepositorySyncProgress | null } = { value: null };
    try {
      const progress = await synchronizeGitHubRepository(repositoryId, (next) => {
        latest.value = next;
        if (repositorySyncRequestId.current === requestId) setRepositorySyncProgress(next);
      });
      if (repositorySyncRequestId.current === requestId) setRepositorySyncError("");
      return { success: true, localCopyAvailable: true, progress };
    } catch (cause) {
      if (repositorySyncRequestId.current === requestId) {
        setRepositorySyncError(cause instanceof Error ? cause.message : "Repository synchronization failed.");
      }
      return { success: false, localCopyAvailable: latest.value?.localCopyAvailable ?? false, progress: latest.value };
    }
  }, []);
  useEffect(() => { tabsRef.current = tabs; }, [tabs]);
  const refreshMarkers = useCallback(() => {
    const openPaths = new Set(tabsRef.current.map((tab) => tab.path));
    const next = monaco.editor.getModels().flatMap((model) => {
      const path = modelPathsRef.current.get(model.uri.toString());
      return path && openPaths.has(path) ? monaco.editor.getModelMarkers({ resource: model.uri }) : [];
    });
    setMarkers(next);
  }, []);
  useEffect(() => {
    const openPaths = new Set(tabs.map((tab) => tab.path));
    for (const [path, model] of projectModelsRef.current) {
      if (!openPaths.has(path) && !dependencyModelsRef.current.has(path)) {
        modelPathsRef.current.delete(model.uri.toString());
        model.dispose();
        projectModelsRef.current.delete(path);
      }
    }
    for (const tab of tabs) {
      const uri = modelUriFor(tab.path);
      const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(tab.content, languageFor(tab.path), uri);
      modelPathsRef.current.set(model.uri.toString(), tab.path);
      projectModelsRef.current.set(tab.path, model);
      if (model.getLanguageId() !== languageFor(tab.path)) monaco.editor.setModelLanguage(model, languageFor(tab.path));
      if (model.getValue() !== tab.content) model.setValue(tab.content);
    }
    refreshMarkers();
  }, [modelUriFor, tabs, refreshMarkers]);
  useEffect(() => {
    const projectModels = projectModelsRef.current;
    const models = dependencyModelsRef.current;
    const modelPaths = modelPathsRef.current;
    return () => {
      for (const model of projectModels.values()) {
        modelPaths.delete(model.uri.toString());
        model.dispose();
      }
      projectModels.clear();
      for (const [path, model] of models) {
        modelPaths.delete(model.uri.toString());
        model.dispose();
        projectModels.delete(path);
      }
      models.clear();
    };
  }, [workspace?.id, repoId]);
  useEffect(() => { directoryListingsRef.current = directoryListings; }, [directoryListings]);
  const loadDirectory = useCallback(async (directory: string, reset = false) => {
    if (repoId && !repositoryReady) return;
    const workspaceId = workspace?.id;
    const selectedRepository = repoId;
    const previous = reset ? undefined : directoryListingsRef.current[directory];
    if (previous?.loading || (previous && !previous.repositoryHasMore && !previous.workspaceHasMore)) return;
    const requestId = (directoryRequestIds.current[directory] ?? 0) + 1;
    directoryRequestIds.current[directory] = requestId;
    const repositoryCursor = reset ? 0 : previous?.repositoryCursor ?? 0;
    const workspaceCursor = reset ? 0 : previous?.workspaceCursor ?? 0;
    const fetchRepository = Boolean(selectedRepository && (reset || !previous || previous.repositoryHasMore));
    const fetchWorkspace = Boolean(workspaceId && (reset || !previous || previous.workspaceHasMore));
    const loadingListing: DirectoryListing = {
      entries: previous?.entries ?? [],
      repositoryTotalEntries: previous?.repositoryTotalEntries ?? 0,
      workspaceTotalEntries: previous?.workspaceTotalEntries ?? 0,
      repositoryExcluded: previous?.repositoryExcluded,
      workspaceExcluded: previous?.workspaceExcluded,
      repositoryCursor,
      repositoryHasMore: previous?.repositoryHasMore ?? Boolean(selectedRepository),
      workspaceCursor,
      workspaceHasMore: previous?.workspaceHasMore ?? Boolean(workspaceId),
      loading: true,
    };
    const setListing = (listing: DirectoryListing) => {
      const next = { ...directoryListingsRef.current, [directory]: listing };
      directoryListingsRef.current = next;
      setDirectoryListings(next);
    };
    setListing(loadingListing);
    const queryFor = (cursor: number) => new URLSearchParams({ path: directory, cursor: String(cursor) }).toString();
    try {
      const [workspacePage, repositoryPage] = await Promise.all([
        fetchWorkspace && workspaceId
          ? api<DirectoryPage>(`/ide/workspaces/${workspaceId}/tree?${queryFor(workspaceCursor)}`)
          : Promise.resolve(null),
        fetchRepository && selectedRepository
          ? api<DirectoryPage>(`/files/${selectedRepository}/tree?${queryFor(repositoryCursor)}`)
          : Promise.resolve(null),
      ]);
      if (directoryRequestIds.current[directory] !== requestId || workspace?.id !== workspaceId || repoId !== selectedRepository) return;
      const incoming: Entry[] = [
        ...(workspacePage?.entries.map((entry) => ({ ...entry, source: "workspace" as const })) ?? []),
        ...(repositoryPage?.entries.map((entry) => ({ ...entry, source: "repository" as const })) ?? []),
      ];
      const listing: DirectoryListing = {
        entries: mergeExplorerEntries(previous?.entries ?? [], incoming),
        repositoryTotalEntries: repositoryPage?.totalEntries ?? previous?.repositoryTotalEntries ?? 0,
        workspaceTotalEntries: workspacePage?.totalEntries ?? previous?.workspaceTotalEntries ?? 0,
        repositoryExcluded: repositoryPage?.excluded ?? previous?.repositoryExcluded,
        workspaceExcluded: workspacePage?.excluded ?? previous?.workspaceExcluded,
        repositoryCursor: repositoryPage ? repositoryPage.cursor : previous?.repositoryCursor ?? null,
        repositoryHasMore: repositoryPage?.hasMore ?? previous?.repositoryHasMore ?? false,
        workspaceCursor: workspacePage ? workspacePage.cursor : previous?.workspaceCursor ?? null,
        workspaceHasMore: workspacePage?.hasMore ?? previous?.workspaceHasMore ?? false,
        loading: false,
      };
      setListing(listing);
      if (!directory && workspacePage?.deletedFiles) setDeletedFiles(workspacePage.deletedFiles);
      const loadedListings = Object.values(directoryListingsRef.current);
      setWorkspaceExcluded(loadedListings.reduce((total, item) => ({
        credentialFiles: total.credentialFiles + (item.workspaceExcluded?.credentialFiles ?? 0),
        generatedPaths: total.generatedPaths + (item.workspaceExcluded?.generatedDirectories ?? 0),
      }), { credentialFiles: 0, generatedPaths: 0 }));
      setRepositoryExcluded(loadedListings.reduce((total, item) => ({
        credentialFiles: total.credentialFiles + (item.repositoryExcluded?.credentialFiles ?? 0),
        generatedDirectories: total.generatedDirectories + (item.repositoryExcluded?.generatedDirectories ?? 0),
        largeFiles: total.largeFiles + (item.repositoryExcluded?.largeFiles ?? 0),
        nonTextFiles: total.nonTextFiles + (item.repositoryExcluded?.nonTextFiles ?? 0),
      }), { credentialFiles: 0, generatedDirectories: 0, largeFiles: 0, nonTextFiles: 0 }));
      setError("");
    } catch (cause) {
      if (directoryRequestIds.current[directory] !== requestId || workspace?.id !== workspaceId || repoId !== selectedRepository) return;
      const message = cause instanceof Error ? cause.message : "Could not load this directory.";
      console.warn("IDE directory page failed", {
        directoryDepth: directory ? directory.split("/").length : 0,
        cursor: reset ? 0 : previous?.repositoryCursor ?? previous?.workspaceCursor ?? 0,
        hasRepository: Boolean(selectedRepository),
        hasWorkspace: Boolean(workspaceId),
      });
      setListing({ ...loadingListing, loading: false, error: message });
      setError(message);
    }
  }, [repoId, repositoryReady, workspace]);

  const refreshOpenRepositoryFiles = useCallback(async () => {
    if (!workspace) return;
    const refreshed = await Promise.all(tabsRef.current.map(async (tab) => {
      if (tab.content !== tab.saved) return null;
      try {
        const query = new URLSearchParams({ path: tab.path });
        const result = await api<{ content: string }>(`/ide/workspaces/${workspace.id}/file?${query}`);
        return { path: tab.path, content: result.content };
      } catch (cause) {
        const message = cause instanceof Error && "status" in cause && cause.status === 404
          ? `${tab.path} no longer exists in the synchronized repository; its open tab was kept.`
          : cause instanceof Error ? `Could not refresh ${tab.path}: ${cause.message}` : `Could not refresh ${tab.path}.`;
        setError(message);
        return null;
      }
    }));
    const contents = new Map(refreshed.filter((item): item is { path: string; content: string } => item !== null).map((item) => [item.path, item.content]));
    setTabs((currentTabs) => currentTabs.map((tab) => {
      const content = contents.get(tab.path);
      return content === undefined || tab.content !== tab.saved ? tab : { ...tab, content, saved: content };
    }));
  }, [workspace]);

  const refreshExplorer = useCallback(async () => {
    setExplorerRefreshing(true);
    if (repoId) {
      const result = await syncRepository(repoId);
      if (!result.localCopyAvailable) {
        setExplorerRefreshing(false);
        return;
      }
      if (!repositoryReady) {
        setRepositoryReadyFor(repoId);
        setExplorerRefreshing(false);
        return;
      }
    }
    const loadedDirectories = Object.keys(directoryListingsRef.current);
    const directories = [...new Set(["", ...loadedDirectories.filter((item) => expandedFolders.includes(item))])];
    directoryListingsRef.current = {};
    setDirectoryListings({});
    await Promise.all(directories.map((directory) => loadDirectory(directory, true)));
    if (repoId) await refreshOpenRepositoryFiles();
    setExplorerRefreshing(false);
  }, [expandedFolders, loadDirectory, repoId, repositoryReady, refreshOpenRepositoryFiles, syncRepository]);

  const fetchSearchPage = useCallback(async (
    query: string,
    cursors: { repository: number | null; workspace: number | null },
  ) => {
    const [workspacePage, repositoryPage] = await Promise.all([
      workspace && cursors.workspace !== null
        ? api<SearchPage>(`/ide/workspaces/${workspace.id}/search?${new URLSearchParams({ q: query, cursor: String(cursors.workspace), limit: "50" })}`)
        : Promise.resolve(null),
      repoId && cursors.repository !== null
        ? api<SearchPage>(`/files/${repoId}/search?${new URLSearchParams({ q: query, cursor: String(cursors.repository), limit: "50" })}`)
        : Promise.resolve(null),
    ]);
    return {
      entries: [
        ...(workspacePage?.entries.map((entry) => ({ ...entry, source: "workspace" as const })) ?? []),
        ...(repositoryPage?.entries.map((entry) => ({ ...entry, source: "repository" as const })) ?? []),
      ],
      cursors: {
        workspace: workspacePage?.cursor ?? null,
        repository: repositoryPage?.cursor ?? null,
      },
    };
  }, [repoId, workspace]);

  const searchExplorer = useCallback(async (
    query: string,
    cursors: { repository: number | null; workspace: number | null } = { repository: 0, workspace: 0 },
    reset = true,
  ) => {
    const requestId = ++searchRequestId.current;
    const trimmed = query.trim();
    if (repoId && !repositoryReady) {
      setSearchResults([]);
      setSearchCursors({ repository: null, workspace: null });
      setSearchLoading(false);
      return;
    }
    if (!trimmed) {
      setSearchResults([]);
      setSearchCursors({ repository: null, workspace: null });
      setSearchLoading(false);
      return;
    }
    setSearchLoading(true);
    try {
      const result = await fetchSearchPage(trimmed, cursors);
      if (requestId !== searchRequestId.current) return;
      setSearchResults((old) => mergeExplorerEntries(reset ? [] : old, result.entries));
      setSearchCursors(result.cursors);
      setError("");
    } catch (cause) {
      if (requestId === searchRequestId.current) setError(cause instanceof Error ? cause.message : "Could not search project files.");
    } finally {
      if (requestId === searchRequestId.current) setSearchLoading(false);
    }
  }, [fetchSearchPage, repoId, repositoryReady]);

  const updateFileSearch = useCallback((value: string) => {
    searchRequestId.current += 1;
    setFileSearch(value);
    if (!value.trim()) {
      setSearchResults([]);
      setSearchCursors({ repository: null, workspace: null });
      setSearchLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!fileSearch.trim()) return;
    const timer = setTimeout(() => void searchExplorer(fileSearch), 250);
    return () => clearTimeout(timer);
  }, [fileSearch, searchExplorer]);
  useEffect(() => {
    if (!quickOpen || !quickQuery.trim() || (repoId && !repositoryReady)) return;
    let activeRequest = true;
    const timer = setTimeout(() => {
      void fetchSearchPage(quickQuery.trim(), { repository: 0, workspace: 0 }).then((result) => {
        if (activeRequest) setQuickResults(mergeExplorerEntries([], result.entries));
      }).catch((cause) => {
        if (activeRequest) setError(cause instanceof Error ? cause.message : "Could not search project files.");
      });
    }, 150);
    return () => { activeRequest = false; clearTimeout(timer); };
  }, [fetchSearchPage, quickOpen, quickQuery, repoId, repositoryReady]);

  useEffect(() => {
    localStorage.setItem("codemind-ide-editor-settings", JSON.stringify(editorPreferences));
  }, [editorPreferences]);
  useEffect(() => {
    let active = true;
    void accountSettingsRequest<SettingsSnapshot>("").then((settings) => {
      if (!active) return;
      const saved = normalizeEditorPreferences(settings.preferences.editor);
      setEditorPreferences(saved);
      localStorage.setItem("codemind-ide-editor-settings", JSON.stringify(saved));
      editorPreferencesHydrated.current = true;
    }).catch((cause: unknown) => {
      if (!active) return;
      editorPreferencesHydrated.current = true;
      setEditorError(cause instanceof Error ? cause.message : "Account editor preferences could not be loaded.");
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!editorPreferencesHydrated.current) return;
    const timer = setTimeout(() => {
      void accountSettingsRequest("/preferences", {
        method: "PATCH",
        body: JSON.stringify({ editor: editorPreferences }),
      }).catch((cause: unknown) => {
        setEditorError(cause instanceof Error ? cause.message : "Editor preferences could not be synchronized to your account.");
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [editorPreferences]);
  useEffect(() => {
    spellEnabled.current = editorPreferences.spellCheck;
    for (const refresh of spellRefreshers.current) refresh?.();
  }, [editorPreferences.spellCheck]);
  useEffect(() => {
    const subscription = monaco.editor.onDidChangeMarkers(refreshMarkers);
    return () => subscription.dispose();
  }, [refreshMarkers]);
  useEffect(() => { refreshMarkers(); }, [tabs, refreshMarkers]);
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, [contenteditable=true]")) return;
      if (event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setCommandQuery("");
        setCommandPaletteOpen(true);
      } else if (!event.shiftKey && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setQuickQuery("");
        setQuickOpen(true);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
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
      initializeWorkspaceState(selected);
    }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (workspace?.id) localStorage.setItem("codemind-ide-workspace", workspace.id);
  }, [workspace?.id]);
  useEffect(() => { void api<{ connection: { siteId: string; siteName: string; siteUrl: string } | null }>("/ide/netlify/connection").then(({ connection }) => setNetlifyConnection(connection)).catch(() => undefined); }, []);
  useEffect(() => {
    if (!repoId) return;
    let active = true;
    void Promise.resolve().then(() => syncRepository(repoId)).then((result) => {
      if (active && result.localCopyAvailable) setRepositoryReadyFor(repoId);
    });
    return () => { active = false; };
  }, [repoId, syncRepository]);
  useEffect(() => {
    if (!repoId) return;
    let alive = true;
    void api<{ workspaces: Workspace[] }>("/ide/workspaces").then(({ workspaces: list }) => {
      if (!alive) return;
      setWorkspaces(list);
      const found = list.find((item) => item.repositoryId === repoId);
      if (found) { setWorkspace(found); initializeWorkspaceState(found); }
      else void api<{ workspace: Workspace }>("/ide/workspaces", { method: "POST", body: JSON.stringify({ name: repos.find((item) => item.id === repoId)?.fullName ?? "Workspace", repositoryId: repoId }) }).then(({ workspace: created }) => { if (alive) { setWorkspace(created); initializeWorkspaceState(created); setWorkspaces((old) => [created, ...old]); } }).catch((e) => setError(e.message));
    }).catch((e) => setError(e.message));
    return () => { alive = false; };
  }, [repoId, repos]);
  useEffect(() => {
    const workspaceId = workspace?.id;
    if (!workspaceId || (repoId && !repositoryReady)) return;
    const layout = workspace.layout as { tabs?: string[]; active?: [string, string]; split?: boolean; folder?: string; expandedFolders?: string[] };
    let alive = true;
    void Promise.all((layout.tabs ?? []).map(async (path) => {
      try {
        const q = new URLSearchParams({ path });
        const result = await api<{ content: string }>(`/ide/workspaces/${workspaceId}/file?${q}`);
        return { path, content: result.content, saved: result.content, group: (layout.active?.[1] === path ? 1 : 0) as 0 | 1 };
      } catch (cause) {
        if (cause instanceof Error && "status" in cause && cause.status === 404) return null;
        throw cause;
      }
    })).then((restored) => {
      if (alive) setTabs(restored.filter((item): item is Tab => item !== null));
    }).catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : "Could not restore workspace tabs."); });
    return () => { alive = false; };
  }, [repoId, repositoryReady, workspace]);
  useEffect(() => {
    if (workspace && (!repoId || repositoryReady)) void loadDirectory("", true);
  }, [workspace, repoId, repositoryReady, loadDirectory]);
  useEffect(() => {
    if (repoId && !repositoryReady) return;
    for (const path of expandedFolders) {
      if (!directoryListingsRef.current[path]) void loadDirectory(path, true);
    }
  }, [expandedFolders, workspace, repoId, repositoryReady, loadDirectory]);

  const allEntries = useMemo(
    () => mergeExplorerEntries([], Object.values(directoryListings).flatMap((listing) => listing.entries)),
    [directoryListings],
  );
  const explorerRows = useMemo(
    () => buildExplorerRows(allEntries, expandedFolders, deletedFiles, workspaceFiles),
    [allEntries, expandedFolders, deletedFiles, workspaceFiles],
  );
  const loadedRows = useMemo(
    () => buildExplorerRows(allEntries, [...new Set([...expandedFolders, ...Object.keys(directoryListings)])], deletedFiles, workspaceFiles),
    [allEntries, expandedFolders, directoryListings, deletedFiles, workspaceFiles],
  );
  const visibleFileCount = loadedRows.filter((entry) => entry.type === "file").length;
  const visibleBytes = loadedRows.reduce((total, entry) => total + (entry.type === "file" ? entry.size ?? 0 : 0), 0);

  const persistLayout = useCallback((nextTabs: Tab[], nextActive: [string, string], nextSplit: boolean, nextFolder = folder, nextExpandedFolders = expandedFolders) => {
    if (!workspace) return;
    if (persistTimer.current) clearTimeout(persistTimer.current);
     persistTimer.current = setTimeout(() => void api(`/ide/workspaces/${workspace.id}`, { method: "PATCH", body: JSON.stringify({ layout: { tabs: nextTabs.map((item) => item.path), active: nextActive, split: nextSplit, folder: nextFolder, expandedFolders: nextExpandedFolders }, settings: { ...workspace.settings, theme, sandboxNetwork: sandboxNetwork ? "enabled" : "disabled" } }) }).catch((e) => setError(e.message)), 300);
  }, [workspace, folder, expandedFolders, theme, sandboxNetwork]);

  const loadTypeScriptImports = useCallback(async (entryPath: string, entryContent: string) => {
    const workspaceId = workspace?.id;
    if (!workspaceId || !["typescript", "javascript"].includes(languageFor(entryPath))) return;
    const queued: Array<{ path: string; content: string; depth: number }> = [{ path: entryPath, content: entryContent, depth: 0 }];
    const visited = new Set([entryPath]);
    while (queued.length && visited.size <= 128) {
      const currentFile = queued.shift()!;
      if (currentFile.depth >= 8) continue;
      const specs = new Set<string>();
      const imports = /\b(?:from|import)\s*["'](\.{1,2}\/[^"']+)["']|\b(?:import|require)\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
      for (const match of currentFile.content.matchAll(imports)) {
        const specifier = match[1] ?? match[2];
        if (specifier) specs.add(specifier);
      }
      for (const specifier of specs) {
        const parts = currentFile.path.split("/");
        parts.pop();
        let unsafe = false;
        for (const segment of specifier.split("/")) {
          if (segment === "..") {
            if (!parts.length) { unsafe = true; break; }
            parts.pop();
          }
          else if (segment !== "." && segment) parts.push(segment);
        }
        const basePath = parts.join("/");
        if (unsafe || !basePath || visited.has(basePath)) continue;
        const extension = basePath.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase();
        const candidates = extension
          ? [basePath, ...(extension === ".js" ? [basePath.slice(0, -3) + ".ts", basePath.slice(0, -3) + ".tsx"] : extension === ".jsx" ? [basePath.slice(0, -4) + ".tsx"] : [])]
          : [".ts", ".tsx", ".js", ".jsx", ".json"].map((suffix) => `${basePath}${suffix}`)
            .concat(["index.ts", "index.tsx", "index.js", "index.jsx", "index.json"].map((name) => `${basePath}/${name}`));
        let dependency: { path: string; content: string } | null = null;
        for (const candidate of candidates) {
          try {
            const query = new URLSearchParams({ path: candidate });
            const result = await api<{ content: string }>(`/ide/workspaces/${workspaceId}/file?${query}`);
            dependency = { path: candidate, content: result.content };
            break;
          } catch (cause) {
            if (!(cause instanceof Error && "status" in cause && cause.status === 404)) {
              if (workspace?.id === workspaceId) setError(cause instanceof Error ? cause.message : "Could not load a workspace import.");
              break;
            }
          }
        }
        if (!dependency || visited.has(dependency.path) || workspace?.id !== workspaceId) continue;
        visited.add(dependency.path);
        const uri = modelUriFor(dependency.path);
        const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(dependency.content, languageFor(dependency.path), uri);
        dependencyModelsRef.current.set(dependency.path, model);
        projectModelsRef.current.set(dependency.path, model);
        modelPathsRef.current.set(uri.toString(), dependency.path);
        queued.push({ ...dependency, depth: currentFile.depth + 1 });
      }
    }
    refreshMarkers();
  }, [modelUriFor, refreshMarkers, workspace]);

  const openFile = useCallback(async (path: string, group: 0 | 1 = 0) => {
    try {
      const alreadyOpen = tabsRef.current.find((tab) => tab.path === path);
      let content = alreadyOpen?.content;
      if (content === undefined && workspace) {
        const q = new URLSearchParams({ path });
        const file = await api<{ content: string; source: "workspace" | "repository" }>(`/ide/workspaces/${workspace.id}/file?${q}`);
        content = file.content;
        if (file.source === "workspace") setWorkspaceFiles((old) => ({ ...old, [path]: file.content }));
      } else if (content === undefined && repoId) {
        const q = new URLSearchParams({ path });
        content = (await api<{ content: string }>(`/files/${repoId}/content?${q}`)).content;
      }
      if (content === undefined) throw new Error("This file is not available in the selected workspace.");
      setTabs((old) => { const next = old.some((item) => item.path === path) ? old.map((item) => item.path === path ? { ...item, group } : item) : [...old, { path, content, saved: content, group }]; const act: [string, string] = [...active]; act[group] = path; setActive(act); persistLayout(next, act, split); return next; });
      void loadTypeScriptImports(path, content);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open file"); }
  }, [workspace, repoId, active, persistLayout, split, loadTypeScriptImports]);

  const saveFile = useCallback(async (path: string) => {
    let tab = tabsRef.current.find((item) => item.path === path); if (!tab || !workspace) return;
    if (editorPreferences.formatOnSave && supportsFormatting(path)) {
      const activeGroup = active.findIndex((activePath) => activePath === path);
      const instance = activeGroup < 0 ? null : editors.current[activeGroup];
      try {
        const model = instance?.getModel();
        const formatted = await formatCode(model?.getValue() ?? tab.content, path, { tabWidth: editorPreferences.tabSize });
        if (formatted !== (model?.getValue() ?? tab.content)) model?.setValue(formatted);
        const formattedTab: Tab = { ...tab, content: formatted };
        tab = formattedTab;
        tabsRef.current = tabsRef.current.map((item) => item.path === path ? formattedTab : item);
        setTabs(tabsRef.current);
        setEditorError("");
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "Could not format this file.";
        setEditorError(message);
        setError(message);
        setStatus("Save cancelled because formatting failed");
        return;
      }
    }
    setStatus("Saving…");
    const request = api(`/ide/workspaces/${workspace.id}/files`, { method: "PUT", body: JSON.stringify({ path, content: tab.content }) });
    saveRequests.current[path] = request;
    try {
      await request;
      setWorkspaceFiles((old) => ({ ...old, [path]: tab.content }));
      setTabs((old) => old.map((item) => item.path === path ? { ...item, saved: tab.content } : item)); setStatus(`Saved ${path}`);
    } catch (e) { setStatus("Save failed"); setError(e instanceof Error ? e.message : "Could not save file"); }
    finally { if (saveRequests.current[path] === request) delete saveRequests.current[path]; }
  }, [workspace, editorPreferences.formatOnSave, editorPreferences.tabSize, active]);

  const formatPath = useCallback(async (path: string, instance: editor.IStandaloneCodeEditor | null, selectionOnly = false) => {
    if (!instance) return;
    const model = instance.getModel();
    const tab = tabsRef.current.find((item) => item.path === path);
    if (!model || !tab) return;
    try {
      const source = model.getValue();
      const selection = selectionOnly ? instance.getSelection() : null;
      if (selectionOnly && (!selection || selection.isEmpty())) {
        throw new Error("Select text before running Format Selection.");
      }
      const formatted = await formatCode(source, path, {
        tabWidth: editorPreferences.tabSize,
        ...(selection && !selection.isEmpty() ? {
          rangeStart: model.getOffsetAt({ lineNumber: selection.startLineNumber, column: selection.startColumn }),
          rangeEnd: model.getOffsetAt({ lineNumber: selection.endLineNumber, column: selection.endColumn }),
        } : {}),
      });
      if (formatted !== source) {
        const selection = instance.getSelection();
        const cursorOffset = selection ? model.getOffsetAt({
          lineNumber: selection.positionLineNumber,
          column: selection.positionColumn,
        }) : formatted.length;
        instance.executeEdits("codemind.format", [{
          range: model.getFullModelRange(),
          text: formatted,
          forceMoveMarkers: true,
        }]);
        const cursor = model.getPositionAt(Math.min(cursorOffset, formatted.length));
        instance.setPosition(cursor);
        instance.focus();
        const updated = { ...tab, content: formatted };
        tabsRef.current = tabsRef.current.map((item) => item.path === path ? updated : item);
        setTabs(tabsRef.current);
      }
      setEditorError("");
      setError("");
      setStatus(selectionOnly ? `Formatted selection in ${path}` : `Formatted ${path}`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not format this file.";
      setEditorError(message);
      setError(message);
      setStatus("Formatting failed");
    }
  }, [editorPreferences.tabSize]);

  const formatActiveEditor = useCallback((selectionOnly = false) => {
    const group: 0 | 1 = active[0] ? 0 : 1;
    const path = active[group];
    if (path) void formatPath(path, editors.current[group], selectionOnly);
  }, [active, formatPath]);

  const changeCode = useCallback((path: string, value: string) => {
    setTabs((old) => old.map((item) => item.path === path ? { ...item, content: value } : item));
    if (saveTimers.current[path]) clearTimeout(saveTimers.current[path]);
    saveTimers.current[path] = setTimeout(() => { delete saveTimers.current[path]; void saveFile(path); }, 1200);
  }, [saveFile]);
  const initializeEditor = useCallback((group: 0 | 1, instance: editor.IStandaloneCodeEditor, monacoInstance: typeof monaco) => {
    editors.current[group] = instance;
    registerSpellingCodeActions(
      (message) => setError(message),
      () => spellRefreshers.current.forEach((refresh) => refresh?.()),
    );
    instance.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => { const path = active[group]; if (path) void saveFile(path); });
    instance.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyB, () => setSidebar((open) => !open));
    instance.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyP, () => { setQuickQuery(""); setQuickOpen(true); });
    instance.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyMod.Shift | monacoInstance.KeyCode.KeyP, () => { setCommandQuery(""); setCommandPaletteOpen(true); });
    instance.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.Space, () => instance.trigger("keyboard", "editor.action.triggerSuggest", {}));
    instance.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyMod.Shift | monacoInstance.KeyCode.KeyI, () => {
      const path = active[group];
      if (path) void formatPath(path, instance);
    });
    const formatSelectionAction = instance.addAction({
      id: "codemind.formatSelection",
      label: "Format Selection",
      contextMenuGroupId: "1_modification",
      contextMenuOrder: 1.1,
      run: () => {
        const path = active[group];
        if (path) void formatPath(path, instance, true);
      },
    });
    const model = instance.getModel();
    if (model) modelPathsRef.current.set(model.uri.toString(), active[group]);
    const decorations = instance.createDecorationsCollection();
    let updateVersion = 0;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const refreshSpelling = () => {
      updateVersion += 1;
      const requestVersion = updateVersion;
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        void (async () => {
          if (!model || instance.getModel() !== model || !spellEnabled.current) {
            spellIssuesByModel.delete(model?.uri.toString() ?? "");
            decorations.clear();
            return;
          }
          const language = model.getLanguageId();
          if (language === "plaintext") {
            spellIssuesByModel.delete(model.uri.toString());
            decorations.clear();
            return;
          }
          try {
            const checker = await loadEnglishSpellChecker();
            if (requestVersion !== updateVersion || instance.getModel() !== model) return;
            const text = model.getValue();
            const tokenLines = monacoInstance.editor.tokenize(text, language)
              .map((tokens: Array<{ offset: number; type: string }>) => tokens.map(({ offset, type }) => ({ offset, type })));
            const segments = spellingSegments(text, tokenLines, language);
            const issues = findSpellingIssues(segments, checker.correct.bind(checker), checker.suggest.bind(checker));
            spellIssuesByModel.set(model.uri.toString(), issues);
            decorations.set(issues.map((issue) => {
              const start = model.getPositionAt(issue.offset);
              const end = model.getPositionAt(issue.offset + issue.length);
              return {
                range: new monacoInstance.Range(start.lineNumber, start.column, end.lineNumber, end.column),
                options: {
                  inlineClassName: "ide-spelling-error",
                  hoverMessage: { value: `Possible spelling: ${issue.suggestions.join(", ")}` },
                },
              };
            }));
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Spell-checking could not be initialized.");
          }
        })();
      }, 180);
    };
    spellRefreshers.current[group] = refreshSpelling;
    const contentListener = model?.onDidChangeContent(refreshSpelling);
    instance.onDidDispose(() => {
      if (timeout) clearTimeout(timeout);
      contentListener?.dispose();
      formatSelectionAction.dispose();
      decorations.clear();
      if (model) spellIssuesByModel.delete(model.uri.toString());
      spellRefreshers.current[group] = null;
      if (editors.current[group] === instance) editors.current[group] = null;
    });
    refreshSpelling();
  }, [active, saveFile, formatPath]);
  const leftEditorMount = useCallback<OnMount>((instance, monacoInstance) => initializeEditor(0, instance, monacoInstance), [initializeEditor]);
  const rightEditorMount = useCallback<OnMount>((instance, monacoInstance) => initializeEditor(1, instance, monacoInstance), [initializeEditor]);
  function activate(path: string, group: 0 | 1) { setActive((old) => { const next: [string, string] = [...old]; next[group] = path; persistLayout(tabs, next, split); return next; }); }
  function closeTab(path: string) {
    const next = tabs.filter((item) => item.path !== path); const act: [string, string] = [...active].map((p) => p === path ? (next.find((item) => item.group === 0)?.path ?? "") : p) as [string, string];
    setTabs(next); setActive(act); persistLayout(next, act, split);
  }
  function resetExplorerState() {
    directoryListingsRef.current = {};
    for (const directory of Object.keys(directoryRequestIds.current)) {
      directoryRequestIds.current[directory] += 1;
    }
    setDirectoryListings({});
    setWorkspaceFiles({});
    setWorkspaceExcluded({ credentialFiles: 0, generatedPaths: 0 });
    setRepositoryExcluded({ credentialFiles: 0, generatedDirectories: 0, largeFiles: 0, nonTextFiles: 0 });
    setDeletedFiles([]);
    setExpandedFolders([]);
    setFolder("");
    setTabs([]);
    tabsRef.current = [];
    setActive(["", ""]);
    setSearchResults([]);
    setSearchCursors({ repository: null, workspace: null });
  }
  function initializeWorkspaceState(selected: Workspace | null) {
    if (!selected) return;
    const layout = selected.layout as { tabs?: string[]; active?: [string, string]; split?: boolean; folder?: string; expandedFolders?: string[] };
    const settings = selected.settings as { theme?: "vs-dark" | "light"; sandboxNetwork?: string };
    setFolder(layout.folder ?? "");
    setExpandedFolders(layout.expandedFolders ?? []);
    setSplit(Boolean(layout.split));
    setActive(layout.active ?? [layout.tabs?.[0] ?? "", ""]);
    setTheme(settings.theme ?? "vs-dark");
    setSandboxNetwork(settings.sandboxNetwork === "enabled");
  }
  async function createWorkspace() {
    const name = window.prompt("Project name", "Untitled workspace");
    if (name === null) return;
    try {
      const result = await api<{ workspace: Workspace }>("/ide/workspaces", { method: "POST", body: JSON.stringify({ name }) });
      resetExplorerState();
      setWorkspace(result.workspace);
      initializeWorkspaceState(result.workspace);
      setWorkspaces((old) => [result.workspace, ...old]);
      setRepoId("");
      setRepositoryReadyFor("");
      setRepositorySyncProgress(null);
      setRepositorySyncError("");
      setFolder("");
      setStatus(`Created ${result.workspace.name}`);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create workspace"); }
  }
  function selectWorkspace(id: string) {
    const selected = workspaces.find((item) => item.id === id) ?? null;
    resetExplorerState();
    setWorkspace(selected);
    initializeWorkspaceState(selected);
    setRepositoryReadyFor("");
    setRepositorySyncProgress(null);
    setRepositorySyncError("");
    if (!selected) localStorage.removeItem("codemind-ide-workspace");
    setRepoId(selected?.repositoryId ?? "");
  }
  async function createWorkspaceFile() {
    if (!workspace) return;
    const enteredPath = window.prompt("New workspace file path", folder ? `${folder}/new-file.ts` : "new-file.ts");
    if (!enteredPath) return;
    let path: string;
    try { path = normalizeWorkspacePath(enteredPath); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The file path is invalid."); return; }
    if (excludedWorkspacePath(path)) { setError("Credential and generated paths cannot be created in the Explorer."); return; }
    try {
      await api(`/ide/workspaces/${workspace.id}/files`, { method: "PUT", body: JSON.stringify({ path, content: "" }) });
      setWorkspaceFiles((old) => ({ ...old, [path]: "" }));
      setDeletedFiles((old) => old.filter((item) => item !== path));
      setExpandedFolders((old) => [...new Set([...old, ...directoryAncestors(path)])]);
      await refreshExplorer();
      await openFile(path);
      setStatus(`Created ${path}`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create workspace file"); }
  }
  async function renameWorkspaceFile(path: string) {
    if (!workspace) return;
    const enteredPath = window.prompt("Rename or move file", path);
    if (!enteredPath) return;
    let toPath: string;
    try { toPath = normalizeWorkspacePath(enteredPath); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The destination path is invalid."); return; }
    if (toPath === path) return;
    if (excludedWorkspacePath(toPath)) { setError("Credential and generated paths cannot be used in the Explorer."); return; }
    try {
      if (saveTimers.current[path]) { clearTimeout(saveTimers.current[path]); delete saveTimers.current[path]; }
      const openTab = tabsRef.current.find((item) => item.path === path);
      if (openTab && openTab.content !== openTab.saved) await saveFile(path);
      await saveRequests.current[path];
      let content = tabsRef.current.find((item) => item.path === path)?.content ?? workspaceFiles[path];
      if (content === undefined) {
        const q = new URLSearchParams({ path });
        content = (await api<{ content: string }>(`/ide/workspaces/${workspace.id}/file?${q}`)).content;
      }
      await api(`/ide/workspaces/${workspace.id}/files/rename`, { method: "POST", body: JSON.stringify({ fromPath: path, toPath }) });
      setWorkspaceFiles((old) => { const next = { ...old, [toPath]: content }; delete next[path]; return next; });
      setDeletedFiles((old) => [...new Set([...old, path])].filter((item) => item !== toPath));
      const nextTabs = tabs.map((item) => item.path === path ? { ...item, path: toPath } : item);
      const nextActive = active.map((item) => item === path ? toPath : item) as [string, string];
      setTabs(nextTabs); setActive(nextActive); persistLayout(nextTabs, nextActive, split);
      setExpandedFolders((old) => [...new Set([...old, ...directoryAncestors(toPath)])]);
      await refreshExplorer();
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
      await refreshExplorer();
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
        if (workspace) {
          try {
            return (await api<{ content: string }>(`/ide/workspaces/${workspace.id}/file?${new URLSearchParams({ path })}`)).content;
          } catch (error) {
            if (error instanceof Error && "status" in error && error.status === 404) return null;
            throw error;
          }
        }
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
      {file ? <Editor key={file.path} path={modelUriFor(file.path).toString()} keepCurrentModel language={languageFor(file.path)} theme={theme} value={file.content} onChange={(value) => changeCode(file.path, value ?? "")} onMount={group === 0 ? leftEditorMount : rightEditorMount} height="100%" options={editorOptions(editorPreferences)} /> : <div className="ide-empty"><Braces size={28} /><p>Open a file to start editing</p><small>Ctrl+P files · Ctrl+Shift+P commands · Ctrl+Space suggestions</small></div>}
    </section>;
  };
  const filePathForUri = (uri: monaco.Uri) => modelPathsRef.current.get(uri.toString()) ?? decodeURIComponent(uri.path).split("/").slice(2).join("/");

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
    if (!expandedFolders.includes(path) && !directoryListingsRef.current[path]) void loadDirectory(path, true);
  };
  const renderExplorerRows = () => explorerRows.map((entry) => {
    const isWorkspaceFile = entry.source === "workspace";
    const isExpanded = expandedFolders.includes(entry.path);
    return <button
      key={entry.path}
      className={`ide-file-row ${isWorkspaceFile ? "is-workspace-file" : ""} ${entry.type === "unsupported" ? "is-unsupported" : ""}`}
      title={entry.type === "unsupported" ? `${entry.path}: ${entry.reason ?? "Unsupported file"}` : entry.path}
      disabled={entry.type === "unsupported"}
      aria-expanded={entry.type === "directory" ? isExpanded : undefined}
      onContextMenu={(event) => {
        if (entry.type !== "directory" && entry.type !== "unsupported") {
          event.preventDefault();
          setContextMenu({ path: entry.path, x: event.clientX, y: event.clientY });
        }
      }}
      onClick={() => entry.type === "directory" ? toggleDirectory(entry.path) : entry.type === "file" ? void openFile(entry.path) : undefined}
    >
      <span className="ide-file-indent" style={{ width: `${5 + entry.depth * 14}px`, flexBasis: `${5 + entry.depth * 14}px` }} />
      {entry.type === "directory"
        ? isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />
        : null}
      {entry.type === "directory" ? isExpanded ? <FolderOpen size={14} /> : <Folder size={14} /> : <FileCode2 size={14} />}
      <span>{entry.name}</span>
      {entry.type !== "directory" && entry.source === "repository" && <small className="ide-source-label">repo</small>}
      {entry.type !== "directory" && entry.source === "workspace" && <small className="ide-source-label">workspace</small>}
    </button>;
  });

  const loadMoreDirectories = Object.entries(directoryListings).filter(([directory, listing]) =>
    (!directory || expandedFolders.includes(directory)) &&
    (listing.repositoryHasMore || listing.workspaceHasMore),
  );
  const paletteCommands = [
    { label: "Refresh Explorer", run: () => void refreshExplorer() },
    { label: "Save Active File", run: () => { if (current) void saveFile(current.path); } },
    { label: "Format Document", run: () => formatActiveEditor() },
    { label: "Format Selection", run: () => formatActiveEditor(true) },
    { label: "Open Editor Settings", run: () => setSettingsOpen(true) },
    { label: "Toggle Terminal", run: () => setTerminalOpen((open) => !open) },
    { label: "Toggle Theme", run: () => setTheme((value) => value === "vs-dark" ? "light" : "vs-dark") },
    { label: "Show Problems", run: () => setProblemsOpen(true) },
  ];
  const matchingCommands = paletteCommands.filter((command) => command.label.toLowerCase().includes(commandQuery.toLowerCase()));
  const repositorySyncView = repoId && (repositorySyncProgress || repositorySyncError || !repositoryReady) ? (
    <div className="ide-repository-sync" role={repositorySyncProgress?.status === "failed" || repositorySyncError ? "alert" : "status"} aria-live="polite">
      <strong>{repositorySyncProgress?.repository ?? repos.find((repository) => repository.id === repoId)?.fullName ?? "GitHub repository"}</strong>
      <span>{repositorySyncProgress?.message ?? repositorySyncError ?? "Preparing repository synchronization…"}</span>
      {repositorySyncProgress?.stage === "downloading" && (
        <progress
          max={repositorySyncProgress.totalDownloadBytes ?? undefined}
          value={repositorySyncProgress.totalDownloadBytes ? repositorySyncProgress.downloadedBytes : undefined}
          aria-label="Repository download progress"
        />
      )}
      {repositorySyncProgress?.stage === "extracting" && (
        <small>Extracted {repositorySyncProgress.extractedFiles.toLocaleString()} files · {repositorySyncProgress.skippedFiles.toLocaleString()} excluded</small>
      )}
      {repositorySyncProgress?.status === "failed" && repositorySyncProgress.localCopyAvailable && (
        <small>Using the last synchronized local copy. Retry with Sync GitHub.</small>
      )}
      <small>Sync limits: 1 GB archive, 2 GB extracted, 100 MB per file, 100,000 archive entries. Generated folders, Git internals, and secrets are excluded.</small>
    </div>
  ) : null;

  return <div className={`ide-shell ${theme === "light" ? "ide-light" : ""}`}>
    <header className="ide-toolbar">
      <div className="ide-brand"><Braces size={17} /><strong>CODEMIND</strong><span>IDE</span></div>
      <button onClick={() => setSidebar((value) => !value)} title="Toggle explorer (Ctrl+B)"><PanelLeft size={16} /></button>
      <button onClick={() => void createWorkspace()} title="Create a standalone project"><Plus size={15} /> New project</button>
      <label className="ide-repo" title="Optionally open a GitHub-linked workspace"><GitBranch size={14} /><select value={repoId} onChange={(e) => { resetExplorerState(); setWorkspace(null); setRepoId(e.target.value); setRepositoryReadyFor(""); setRepositorySyncProgress(null); setRepositorySyncError(""); if (!e.target.value) localStorage.removeItem("codemind-ide-workspace"); }}><option value="">GitHub repository (optional)</option>{repos.map((repo) => <option key={repo.id} value={repo.id}>{repo.fullName}</option>)}</select><ChevronDown size={13} /></label>
      <div className="ide-spacer" />
      <button onClick={() => current && void saveFile(current.path)} title="Save (Ctrl+S)"><Save size={15} /></button>
      <button onClick={() => formatActiveEditor()} title="Format document (Ctrl+Shift+I)"><Braces size={15} /></button>
      <button onClick={() => { setSettingsOpen(true); }} title="Editor settings"><Settings size={15} /></button>
      <button onClick={() => { void editors.current[active[0] ? 0 : 1]?.getAction("actions.find")?.run(); }} title="Find and replace (Ctrl+F / Ctrl+H)"><Search size={16} /></button>
      <button onClick={() => setSplit((value) => { const next = !value; if (next && active[0]) { const tab = tabs.find((item) => item.path === active[0]); if (tab) setTabs((old) => old.map((item) => item.path === tab.path ? { ...item, group: 1 } : item)); setActive(["", active[0]]); } persistLayout(tabs, active, next); return next; })} title="Split editor"><SplitSquareHorizontal size={16} /></button>
      <button onClick={() => setTheme((value) => value === "vs-dark" ? "light" : "vs-dark")} title="Toggle theme">{theme === "vs-dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
      <button className="ide-ai-button" onClick={() => setAiOpen(true)}><MessageSquareText size={15} /> NEXUS</button>
    </header>
    <div className="ide-workarea">{sidebar && <aside className="ide-sidebar">
      <div className="ide-sidebar-title"><span>EXPLORER</span><div><button onClick={() => void refreshExplorer()} title={repoId ? "Synchronize GitHub and refresh Explorer" : "Refresh Explorer"} disabled={!workspace || explorerRefreshing || repositorySyncProgress?.status === "running"}><RefreshCw size={14} /></button><button onClick={() => void createWorkspaceFile()} title="New workspace file" disabled={!workspace}><Plus size={15} /></button></div></div>
      {error && <div className="ide-error">{error}<button onClick={() => setError("")}>×</button></div>}
      {workspace ? <>
        <div className="ide-project-name"><Folder size={14} />{repos.find((item) => item.id === workspace.repositoryId)?.fullName ?? workspace.name}</div>
        {repositorySyncView}
        <div className="ide-tree-summary">
          <span>{visibleFileCount.toLocaleString()} loaded files · {(visibleBytes / (1024 * 1024)).toFixed(2)} MB</span>
          <small>Root entries: {directoryListings[""]?.entries.length ?? 0} loaded of {(directoryListings[""]?.repositoryTotalEntries ?? 0) + (directoryListings[""]?.workspaceTotalEntries ?? 0)} available · 200 entries/request, no repository-wide listing cap. Files over 1 MB remain visible but cannot open in Monaco. Sandbox sync: 4,000 files, 25 MB total, 2 MB/file.</small>
          {Object.values(repositoryExcluded).some((count) => count > 0) && <small>Repository exclusions in loaded directories: {repositoryExcluded.credentialFiles} credential files, {repositoryExcluded.generatedDirectories} generated folders, {repositoryExcluded.largeFiles} large files, {repositoryExcluded.nonTextFiles} non-text files</small>}
          {(workspaceExcluded.credentialFiles > 0 || workspaceExcluded.generatedPaths > 0) && <small>Workspace exclusions in loaded directories: {workspaceExcluded.credentialFiles} credential files and {workspaceExcluded.generatedPaths} generated paths hidden</small>}
        </div>
        <div className="ide-explorer-search"><Search size={14} /><input value={fileSearch} onChange={(event) => updateFileSearch(event.target.value)} placeholder="Search files…" aria-label="Search project files" /><button onClick={() => updateFileSearch("")} title="Clear search" disabled={!fileSearch}><X size={13} /></button></div>
        <div className="ide-file-list">
          {fileSearch.trim() ? <>
            {searchLoading && <small className="ide-list-message">Searching project files…</small>}
            {searchResults.map((entry) => <button key={`${entry.source}:${entry.path}`} className="ide-search-result" disabled={entry.type === "unsupported"} title={entry.type === "unsupported" ? `${entry.path}: ${entry.reason}` : entry.path} onClick={() => {
              if (entry.type === "directory") {
                if (!expandedFolders.includes(entry.path)) setExpandedFolders((old) => [...old, entry.path]);
                if (!directoryListingsRef.current[entry.path]) void loadDirectory(entry.path, true);
              } else if (entry.type === "file") void openFile(entry.path);
            }}><FileCode2 size={13} /><span>{entry.path}</span><small>{entry.source === "workspace" ? "workspace" : entry.source === "repository" ? "repo" : "both"}</small></button>)}
            {!searchLoading && !searchResults.length && <small className="ide-list-message">No matching files.</small>}
            {(searchCursors.repository !== null || searchCursors.workspace !== null) && <button className="ide-load-more" disabled={searchLoading} onClick={() => void searchExplorer(fileSearch, searchCursors, false)}>Load more search results</button>}
          </> : <>
            {renderExplorerRows()}
            {!allEntries.length && directoryListings[""]?.loading && <small className="ide-list-message">Loading workspace files…</small>}
            {!allEntries.length && !directoryListings[""]?.loading && !directoryListings[""]?.error && <small className="ide-list-message">This workspace has no eligible files yet.</small>}
            {loadMoreDirectories.map(([directory, listing]) => <button key={`more:${directory}`} className="ide-load-more" disabled={listing.loading} onClick={() => void loadDirectory(directory)}>{listing.loading ? "Loading…" : `Load next batch · ${directory || "workspace root"}`}</button>)}
            {Object.entries(directoryListings).filter(([, listing]) => listing.error).map(([directory, listing]) => <small key={`error:${directory}`} className="ide-list-error">{directory || "Workspace root"}: {listing.error}</small>)}
          </>}
        </div>
      </> : repositorySyncView ?? <p className="ide-hint">Create a project to start coding. GitHub is optional.</p>}
      <div className="ide-sidebar-bottom"><span>WORKSPACES</span><select value={workspace?.id ?? ""} onChange={(e) => selectWorkspace(e.target.value)}><option value="">Select workspace</option>{workspaces.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button onClick={() => void createWorkspace()}><Plus size={13} /> New project</button></div>
    </aside>}
       <main className="ide-main"><div className={`ide-editors ${split ? "is-split" : ""}`}>{editorPane(0)}{split && editorPane(1)}</div>{editorError && <div className="ide-format-error" role="alert">{editorError}<button onClick={() => setEditorError("")}>Dismiss</button></div>}{proposal && <div className="ide-review"><header><strong>Review {proposal.files.length + proposal.deletions.length} NEXUS changes</strong><select value={proposalPath} onChange={(event) => { const path = event.target.value; const file = proposal.files.find((item) => item.path === path); const deletion = proposal.deletions.find((item) => item.path === path); setProposalPath(path); setProposal({ ...proposal, path, original: file?.original ?? deletion?.original ?? "", modified: file?.modified ?? "" }); }}>{[...proposal.files.map((file) => file.path), ...proposal.deletions.map((file) => file.path)].map((path) => <option key={path} value={path}>{proposal.deletions.some((item) => item.path === path) ? "Delete · " : "Edit · "}{path}</option>)}</select><button onClick={() => setProposal(null)}>Discard</button><button className="ide-apply" onClick={() => void applyProposal()}>Apply all</button>{lastUndo && <button onClick={() => void undoLastNexusChange()}>Undo last</button>}</header><DiffEditor original={proposal.original} modified={proposal.modified} language={languageFor(proposal.path)} theme={theme} height="min(45vh, 380px)" options={{ readOnly: true, renderSideBySide: true, automaticLayout: true, minimap: { enabled: false } }} /></div>}{problemsOpen && <section className="ide-problems"><header><strong>Problems · {markers.length}</strong><button onClick={() => setProblemsOpen(false)}>×</button></header>{markers.length ? markers.map((marker, index) => { const path = filePathForUri(marker.resource); return <button key={`${marker.resource.toString()}:${marker.startLineNumber}:${index}`} onClick={() => { void openFile(path); window.setTimeout(() => editors.current[active[1] && split ? 1 : 0]?.revealLineInCenter(marker.startLineNumber), 50); }}><span>{marker.severity === monaco.MarkerSeverity.Error ? "Error" : marker.severity === monaco.MarkerSeverity.Warning ? "Warning" : "Info"}</span><code>{path}</code><span>{marker.message}</span><small>{marker.startLineNumber}:{marker.startColumn}</small></button>; }) : <p>No diagnostics reported for open files.</p>}</section>}<footer className="ide-status"><button onClick={() => setProblemsOpen((value) => !value)}>Problems {markers.length}</button><span><GitBranch size={12} /> main</span><span>{status}</span><span>{current ? languageFor(current.path) : "CODEMIND IDE"}</span></footer></main></div>
    {workspace && <div className="ide-actions">{workspace.repositoryId && (netlifyConnection ? <button className="ide-terminal-toggle" onClick={() => setNetlifyOpen(true)} title={`Deploy to ${netlifyConnection.siteName}`}><CloudUpload size={15} /> Deploy</button> : <button className="ide-terminal-toggle" onClick={() => setNetlifyOpen(true)}>Connect Netlify</button>)}{workspace.repositoryId && <button className="ide-terminal-toggle" onClick={() => setCommitOpen(true)} title="Review and commit workspace changes"><GitCommit size={15} /> Commit &amp; Push</button>}<button className="ide-terminal-toggle" onClick={() => void toggleSandboxNetwork()} title="Toggle outbound network access for this workspace">Network {sandboxNetwork ? "On" : "Off"}</button><button className="ide-terminal-toggle" onClick={() => setTerminalOpen(true)} title="Open sandbox terminal and preview"><TerminalIcon size={15} /> Terminal</button><button className="ide-terminal-toggle" onClick={() => { setAgentReports([]); setAgentsOpen(true); }}>NEXUS agents</button></div>}
    {terminalOpen && workspace && <IdeTerminal workspaceId={workspace.id} onSync={syncSandboxFiles} onClose={() => setTerminalOpen(false)} />}
    {agentsOpen && <div className="ide-modal-backdrop" onClick={() => !agentsLoading && setAgentsOpen(false)}><form className="ide-ai-modal ide-agent-modal" onSubmit={(event) => void runNexusAgents(event)} onClick={(event) => event.stopPropagation()}><div><strong>NEXUS multi-agent review</strong><button type="button" disabled={agentsLoading} onClick={() => setAgentsOpen(false)}><X size={15}/></button></div><p>Four independent AI reviews run for architecture, security, debugging, and testing. No files are changed.</p><textarea value={agentTask} onChange={(event) => setAgentTask(event.target.value)} maxLength={2000}/><button className="ide-apply" type="submit" disabled={!agentTask.trim() || agentsLoading}>{agentsLoading ? "Agents reviewing…" : "Run four agents"}</button>{agentReports.map((report) => <article key={report.agent}><h3>{report.title}</h3><pre>{report.report}</pre></article>)}</form></div>}
    {netlifyOpen && <div className="ide-modal-backdrop" onClick={() => setNetlifyOpen(false)}><form className="ide-ai-modal" onSubmit={(event) => netlifyConnection ? void deployToNetlify(event) : void connectNetlify(event)} onClick={(event) => event.stopPropagation()}><div><strong>{netlifyConnection ? `Deploy to ${netlifyConnection.siteName}` : "Connect Netlify"}</strong><button type="button" onClick={() => { setNetlifyOpen(false); setNetlifyToken(""); }}><X size={15}/></button></div>{netlifyConnection ? <><p>Connected site: <a href={netlifyConnection.siteUrl} target="_blank" rel="noreferrer">{netlifyConnection.siteUrl}</a>. Build runs in the isolated workspace sandbox; deployment credentials stay on the API server.</p><label>Build command<input value={buildCommand} onChange={(event) => setBuildCommand(event.target.value)} maxLength={1000}/></label><label>Output directory<input value={outputDirectory} onChange={(event) => setOutputDirectory(event.target.value)} maxLength={200}/></label><button className="ide-apply" type="submit">Build and deploy</button><button type="button" onClick={() => void disconnectNetlify()}>Disconnect Netlify</button></> : <><p>Enter a Netlify personal access token and the site’s project ID. The token is verified and encrypted on the server; it is never stored in this browser.</p><label>Personal access token<input type="password" autoComplete="new-password" value={netlifyToken} onChange={(event) => setNetlifyToken(event.target.value)} maxLength={500}/></label><label>Netlify site ID<input value={netlifySiteId} onChange={(event) => setNetlifySiteId(event.target.value)} maxLength={200}/></label><button className="ide-apply" type="submit" disabled={!netlifyToken || !netlifySiteId}>Verify and connect</button></>}</form></div>}
    {commitOpen && <div className="ide-modal-backdrop" onClick={() => setCommitOpen(false)}><form className="ide-ai-modal" onSubmit={(event) => void commitToGitHub(event)} onClick={(event) => event.stopPropagation()}><div><strong>Commit workspace to GitHub</strong><button type="button" onClick={() => setCommitOpen(false)}><X size={15}/></button></div><p>Creates a commit on the connected repository’s default branch. It includes saved workspace files and deletion markers. Confirm the diff in the review panel before committing.</p><input autoFocus value={commitMessage} onChange={(event) => setCommitMessage(event.target.value)} maxLength={200} placeholder="Commit message"/><button className="ide-apply" type="submit" disabled={!commitMessage.trim()}>Create commit</button></form></div>}
    {contextMenu && <><button className="ide-context-dismiss" aria-label="Close context menu" onClick={() => setContextMenu(null)} /><div className="ide-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }}><button onClick={() => { const path = contextMenu.path; setContextMenu(null); void renameWorkspaceFile(path); }}>Rename or move…</button><button onClick={() => { const path = contextMenu.path; setContextMenu(null); void deleteWorkspaceFile(path); }}>Delete from workspace</button><button onClick={() => { closeTab(contextMenu.path); setContextMenu(null); }}>Close</button><button onClick={() => { setTabs((old) => old.filter((item) => item.path === contextMenu.path)); setActive([contextMenu.path, ""]); setSplit(false); setContextMenu(null); }}>Close other tabs</button><button onClick={() => { setSplit(true); setTabs((old) => old.map((item) => item.path === contextMenu.path ? { ...item, group: 1 } : item)); setActive(["", contextMenu.path]); setContextMenu(null); }}>Move to right group</button></div></>}
    {quickOpen && <div className="ide-modal-backdrop" onClick={() => setQuickOpen(false)}>
      <div className="ide-quick-open" onClick={(event) => event.stopPropagation()}>
        <input autoFocus value={quickQuery} onChange={(event) => setQuickQuery(event.target.value)} placeholder="Search project files…" onKeyDown={(event) => {
          if (event.key === "Escape") setQuickOpen(false);
          if (event.key === "Enter") {
            const candidate = quickResults.find((entry) => entry.type === "file")?.path ?? tabs.find((tab) => tab.path.toLowerCase().includes(quickQuery.toLowerCase()))?.path;
            if (candidate) { void openFile(candidate); setQuickOpen(false); }
          }
        }} />
        {quickQuery.trim() ? quickResults.slice(0, 12).map((entry) => <button key={`${entry.source}:${entry.path}`} disabled={entry.type === "unsupported"} onClick={() => {
          if (entry.type === "directory") {
            if (!expandedFolders.includes(entry.path)) setExpandedFolders((old) => [...old, entry.path]);
            if (!directoryListings[entry.path]) void loadDirectory(entry.path, true);
          } else if (entry.type === "file") void openFile(entry.path);
          setQuickOpen(false);
        }}><FileCode2 size={14}/>{entry.path}<small>{entry.source === "workspace" ? "workspace" : "repo"}</small></button>) : tabs.slice(0, 12).map((tab) => <button key={tab.path} onClick={() => { activate(tab.path, 0); setQuickOpen(false); }}><FileCode2 size={14}/>{tab.path}</button>)}
        <small>Ctrl+P · Search workspace and repository files</small>
      </div>
    </div>}
    {commandPaletteOpen && <div className="ide-modal-backdrop" onClick={() => setCommandPaletteOpen(false)}><div className="ide-quick-open ide-command-palette" onClick={(event) => event.stopPropagation()}><input autoFocus value={commandQuery} onChange={(event) => setCommandQuery(event.target.value)} placeholder="Type a command…" onKeyDown={(event) => { if (event.key === "Escape") setCommandPaletteOpen(false); if (event.key === "Enter" && matchingCommands[0]) { matchingCommands[0].run(); setCommandPaletteOpen(false); } }} />{matchingCommands.map((command) => <button key={command.label} onClick={() => { command.run(); setCommandPaletteOpen(false); }}>{command.label}</button>)}<small>Ctrl+Shift+P · Commands</small></div></div>}
    {settingsOpen && <div className="ide-modal-backdrop" onClick={() => setSettingsOpen(false)}><form className="ide-ai-modal ide-settings-modal" onSubmit={(event) => { event.preventDefault(); setSettingsOpen(false); }} onClick={(event) => event.stopPropagation()}><div><strong>Editor settings</strong><button type="button" onClick={() => setSettingsOpen(false)}><X size={15} /></button></div>
      <label>Font size<input type="number" min="10" max="32" value={editorPreferences.fontSize} onChange={(event) => setEditorPreferences((old) => normalizeEditorPreferences({ ...old, fontSize: Number(event.target.value) }))} /></label>
      <label>Tab size<input type="number" min="1" max="8" value={editorPreferences.tabSize} onChange={(event) => setEditorPreferences((old) => normalizeEditorPreferences({ ...old, tabSize: Number(event.target.value) }))} /></label>
      <label>Word wrap<select value={editorPreferences.wordWrap} onChange={(event) => setEditorPreferences((old) => ({ ...old, wordWrap: event.target.value === "on" ? "on" : "off" }))}><option value="off">Off</option><option value="on">On</option></select></label>
      <label className="ide-setting-toggle"><input type="checkbox" checked={editorPreferences.minimap} onChange={(event) => setEditorPreferences((old) => ({ ...old, minimap: event.target.checked }))} /> Minimap</label>
      <label className="ide-setting-toggle"><input type="checkbox" checked={editorPreferences.formatOnSave} onChange={(event) => setEditorPreferences((old) => ({ ...old, formatOnSave: event.target.checked }))} /> Format on save</label>
      <label className="ide-setting-toggle"><input type="checkbox" checked={editorPreferences.spellCheck} onChange={(event) => setEditorPreferences((old) => ({ ...old, spellCheck: event.target.checked }))} /> Spell-check comments, strings and Markdown</label>
      <label className="ide-setting-toggle"><input type="checkbox" checked={editorPreferences.autocomplete} onChange={(event) => setEditorPreferences((old) => ({ ...old, autocomplete: event.target.checked }))} /> Autocomplete suggestions</label>
      <button className="ide-apply" type="submit">Done</button>
    </form></div>}
    {aiOpen && <div className="ide-modal-backdrop" onClick={() => setAiOpen(false)}><form className="ide-ai-modal" onSubmit={(e) => { e.preventDefault(); void requestAIEdit(); }} onClick={(e) => e.stopPropagation()}><div><strong>NEXUS · Edit current file</strong><button type="button" onClick={() => setAiOpen(false)}><X size={15}/></button></div><p>Current file: <code>{current?.path ?? "No file open"}</code>. NEXUS will create a proposed edit for review.</p><textarea autoFocus value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)} placeholder="Describe the change you want…"/><button className="ide-apply" type="submit" disabled={!current || !aiPrompt.trim()}>Generate review diff</button></form></div>}
  </div>;
}
