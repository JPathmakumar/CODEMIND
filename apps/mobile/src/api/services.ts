import { mobileApi } from "./mobile-api";
import { API_BASE_URL, MOBILE_ORIGIN } from "./config";
import { ApiError } from "./client";
import { getSessionToken } from "./session";
import { collectRecursiveEntries } from "./recursive-tree";

export interface Repository {
  id: string;
  name: string;
  fullName: string;
  description: string | null;
  url: string;
  language: string | null;
  defaultBranch: string;
  isPrivate: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  repositoryId: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  repository?: { id: string; fullName: string } | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  repository?: { id: string; fullName: string } | null;
  latestMessage?: { content: string; role: "USER" | "ASSISTANT"; createdAt: string } | null;
}

export interface ConversationMessage {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  createdAt: string;
}

export interface WorkspaceTreeEntry {
  name: string;
  path: string;
  type: "directory" | "file" | "unsupported";
  size: number | null;
  reason?: string;
}

export interface WorkspaceFile {
  path: string;
  content: string;
  source: "workspace" | "repository";
}

export interface AccountSettings {
  profile: {
    id: string;
    email: string;
    displayName: string | null;
    username: string | null;
    avatarUrl: string | null;
    bio: string | null;
    emailVerifiedAt: string | null;
    createdAt: string;
  };
  preferences: Record<string, unknown>;
  connections: { github: { username: string; createdAt: string } | null };
  security: { hasPassword: boolean };
  ai: {
    provider: "ollama" | "gemini";
    model: string | null;
    ollamaEndpoint: string;
    geminiConfigured: boolean;
    geminiCredentialSource: "account" | "server" | null;
  };
  capabilities: {
    billing: boolean;
    twoFactorAuthentication: boolean;
    notificationPreferences: boolean;
  };
}

export const queryKeys = {
  account: ["account-settings"] as const,
  community: ["community-feed"] as const,
  repositories: ["repositories"] as const,
  github: ["github-repositories"] as const,
  workspaces: ["workspaces"] as const,
  conversations: ["nexus-conversations"] as const,
  conversation: (id: string) => ["nexus-conversation", id] as const,
  workspaceTree: (id: string) => ["workspace-tree", id] as const,
  workspaceFile: (id: string, path: string) => ["workspace-file", id, path] as const,
  repositoryBranches: (id: string) => ["repository-branches", id] as const,
  repositoryCommits: (id: string, branch: string) => ["repository-commits", id, branch] as const,
  repositoryTree: (id: string) => ["repository-tree", id] as const,
  repositoryFile: (id: string, path: string) => ["repository-file", id, path] as const,
};

export function getAccountSettings() {
  return mobileApi.request<AccountSettings>("/settings");
}

export async function getWorkspaces() {
  const response = await mobileApi.request<{ workspaces: Workspace[] }>("/ide/workspaces");
  return response.workspaces;
}

export async function getRepositories() {
  const response = await mobileApi.request<{ repositories: Repository[] }>("/repositories");
  return response.repositories;
}

export async function getConversations() {
  const response = await mobileApi.request<{ conversations: ConversationSummary[] }>("/assistant/conversations");
  return response.conversations;
}

export async function getGitHubRepositories() {
  const response = await mobileApi.request<{ repositories: Repository[] }>("/repositories/github");
  return response.repositories;
}

export async function createWorkspace(name: string) {
  const response = await mobileApi.request<{ workspace: Workspace }>("/ide/workspaces", {
    method: "POST",
    body: JSON.stringify({ name, repositoryId: null }),
  });
  return response.workspace;
}

export async function archiveWorkspace(id: string) {
  return mobileApi.request<{ archived: boolean }>(`/ide/workspaces/${encodeURIComponent(id)}/archive`, { method: "POST" });
}

export async function createConversation(repositoryId: string | null = null) {
  const response = await mobileApi.request<{ conversation: { id: string } }>("/assistant/conversations", {
    method: "POST",
    body: JSON.stringify({ repositoryId }),
  });
  return response.conversation.id;
}

export async function getConversation(id: string) {
  return mobileApi.request<{ conversation: ConversationSummary & { messages: ConversationMessage[]; isProcessing: boolean } }>(
    `/assistant/conversations/${encodeURIComponent(id)}`,
  );
}

export async function sendConversationMessage(id: string, message: string, clientMessageId: string) {
  return mobileApi.request<{ userMessage: ConversationMessage; assistantMessage: ConversationMessage }>(
    `/assistant/conversations/${encodeURIComponent(id)}/messages`,
    { method: "POST", body: JSON.stringify({ message, clientMessageId }) },
    600_000,
  );
}

export async function listAllWorkspaceEntries(workspaceId: string) {
  let excluded = { credentialFiles: 0, generatedDirectories: 0, largeFiles: 0, nonTextFiles: 0 };
  let limits: { maxFileBytes?: number; maxFiles?: number; maxBytes?: number } | undefined;

  const entries = await collectRecursiveEntries(async (directory, cursor) => {
    const query = new URLSearchParams({ path: directory, cursor: String(cursor), limit: "100" });
    const page = await mobileApi.request<{
      entries: WorkspaceTreeEntry[];
      cursor: number | null;
      hasMore: boolean;
      excluded: typeof excluded;
      limits: typeof limits;
    }>(`/ide/workspaces/${encodeURIComponent(workspaceId)}/tree?${query}`);
    excluded = {
      credentialFiles: excluded.credentialFiles + page.excluded.credentialFiles,
      generatedDirectories: excluded.generatedDirectories + page.excluded.generatedDirectories,
      largeFiles: excluded.largeFiles + page.excluded.largeFiles,
      nonTextFiles: excluded.nonTextFiles + page.excluded.nonTextFiles,
    };
    limits = page.limits;
    return page;
  });

  return {
    entries,
    excluded,
    limits,
  };
}

export async function getWorkspaceFile(workspaceId: string, path: string) {
  const query = new URLSearchParams({ path });
  const response = await mobileApi.request<WorkspaceFile>(`/ide/workspaces/${encodeURIComponent(workspaceId)}/file?${query}`);
  return response;
}

export async function saveWorkspaceFile(workspaceId: string, path: string, content: string) {
  return mobileApi.request<{ path: string }>(`/ide/workspaces/${encodeURIComponent(workspaceId)}/files`, {
    method: "PUT",
    body: JSON.stringify({ path, content }),
  });
}

export async function renameWorkspaceFile(workspaceId: string, fromPath: string, toPath: string) {
  return mobileApi.request<{ fromPath: string; toPath: string }>(`/ide/workspaces/${encodeURIComponent(workspaceId)}/files/rename`, {
    method: "POST",
    body: JSON.stringify({ fromPath, toPath }),
  });
}

export async function deleteWorkspaceFile(workspaceId: string, path: string) {
  const query = new URLSearchParams({ path });
  return mobileApi.request<{ path: string }>(`/ide/workspaces/${encodeURIComponent(workspaceId)}/files?${query}`, { method: "DELETE" });
}

export async function executeWorkspaceCommand(workspaceId: string, command: string) {
  return mobileApi.request<{ exitCode: number; stdout: string; stderr: string }>(`/ide/execution/${encodeURIComponent(workspaceId)}/command`, {
    method: "POST",
    body: JSON.stringify({ command }),
  });
}

export async function startWorkspacePreview(workspaceId: string, command: string, port: 3000 | 4173 | 5173 | 8000) {
  return mobileApi.request<{ preview: { url: string; port: number } }>(`/ide/execution/${encodeURIComponent(workspaceId)}/preview`, {
    method: "POST",
    body: JSON.stringify({ command, port }),
  });
}

export async function syncWorkspaceFiles(workspaceId: string) {
  return mobileApi.request<{ syncedFiles: number }>(`/ide/execution/${encodeURIComponent(workspaceId)}/sync`, {
    method: "POST",
  });
}

export function createClientMessageId() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === "x" ? random : (random & 0x3) | 0x8).toString(16);
  });
}

export async function getRepositoryBranches(repositoryId: string) {
  const response = await mobileApi.request<{ branches: { name: string; protected: boolean }[] }>(
    `/repositories/${encodeURIComponent(repositoryId)}/branches`,
  );
  return response.branches;
}

export async function getRepositoryCommits(repositoryId: string, branch: string) {
  const query = new URLSearchParams({ branch });
  const response = await mobileApi.request<{ commits: { sha: string; message: string; author: string | null; date: string | null; url: string }[] }>(
    `/repositories/${encodeURIComponent(repositoryId)}/commits?${query}`,
  );
  return response.commits;
}

export async function getRepositoryTree(repositoryId: string, path: string) {
  const query = new URLSearchParams({ path });
  return mobileApi.request<{ entries: WorkspaceTreeEntry[]; totalEntries: number; hasMore: boolean }>(
    `/files/${encodeURIComponent(repositoryId)}/tree?${query}`,
  );
}

export async function listAllRepositoryEntries(repositoryId: string) {
  return collectRecursiveEntries(async (directory, cursor) => {
    const query = new URLSearchParams({ path: directory, cursor: String(cursor), limit: "100" });
    return mobileApi.request<{
      entries: WorkspaceTreeEntry[];
      cursor: number | null;
      hasMore: boolean;
    }>(`/files/${encodeURIComponent(repositoryId)}/tree?${query}`);
  });
}

export async function getRepositoryFile(repositoryId: string, path: string) {
  const query = new URLSearchParams({ path });
  return mobileApi.request<{ path: string; content: string; metadata: { language: string; size: number; lineCount: number } }>(
    `/files/${encodeURIComponent(repositoryId)}/content?${query}`,
  );
}

export async function importRepository(url: string) {
  return mobileApi.request<{ repository: { codemindId: string; fullName: string; defaultBranch: string } }>("/repositories/import", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export async function downloadRepository(repositoryId: string) {
  return mobileApi.request<{ message: string; extraction: { extractedFiles: number; skippedFiles: number; totalBytes: number } }>(
    `/repositories/${encodeURIComponent(repositoryId)}/download`,
    { method: "POST" },
  );
}

export async function startGitHubLink() {
  const response = await mobileApi.request<{ authorizationUrl: string; redirectTo: string }>("/auth/github/start?intent=link&client=mobile");
  return response;
}

export async function disconnectGitHub() {
  return mobileApi.request<{ message: string }>("/auth/github", {
    method: "DELETE",
    body: JSON.stringify({ confirm: true }),
  });
}

export async function testGitHubConnection() {
  return mobileApi.request<{ username: string }>("/settings/connections/github/test", { method: "POST" });
}

export interface CommunityPost {
  id: string;
  postType: string;
  title: string | null;
  content: string;
  tags: string[];
  createdAt: string;
  author: { id: string; displayName: string | null; username: string | null };
  _count: { comments: number; likes: number; shares: number };
  likedByViewer: boolean;
}

export async function getCommunityFeed() {
  const response = await mobileApi.request<{ posts: CommunityPost[]; total: number }>("/community/feed?limit=30&offset=0");
  return response.posts;
}

export async function createCommunityPost(content: string) {
  const response = await mobileApi.request<{ post: CommunityPost }>("/community/posts", {
    method: "POST",
    body: JSON.stringify({ content, postType: "UPDATE", visibility: "PUBLIC" }),
  });
  return response.post;
}

export async function setCommunityLike(postId: string, liked: boolean) {
  return mobileApi.request<{ liked: boolean }>(`/community/posts/${encodeURIComponent(postId)}/like`, {
    method: liked ? "PUT" : "DELETE",
  });
}

export async function saveProfile(profile: Pick<AccountSettings["profile"], "displayName" | "username" | "avatarUrl" | "bio">) {
  return mobileApi.request<{ profile: AccountSettings["profile"] }>("/settings/profile", {
    method: "PATCH",
    body: JSON.stringify(profile),
  });
}

export async function updatePreferences(preferences: Record<string, unknown>) {
  return mobileApi.request<{ preferences: Record<string, unknown> }>("/settings/preferences", {
    method: "PATCH",
    body: JSON.stringify(preferences),
  });
}

export async function changePassword(currentPassword: string, newPassword: string) {
  return mobileApi.request<{ message: string }>("/settings/password", {
    method: "POST",
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function listSessions() {
  return mobileApi.request<{ sessions: { id: string; createdAt: string; expiresAt: string; current: boolean }[] }>("/settings/sessions");
}

export async function signOutOtherSessions() {
  return mobileApi.request<{ revoked: number }>("/settings/sessions/others", { method: "DELETE" });
}

export async function getAvailableAiModels(provider: "ollama" | "gemini") {
  const query = new URLSearchParams({ provider });
  const response = await mobileApi.request<{ provider: string; models: string[] }>(`/settings/ai/models?${query}`);
  return response.models;
}

export async function saveAiSelection(provider: "ollama" | "gemini", model: string) {
  return mobileApi.request<{ ai: AccountSettings["ai"] }>("/settings/ai", {
    method: "PATCH",
    body: JSON.stringify({ provider, model }),
  });
}

export async function setGeminiApiKey(apiKey: string) {
  return mobileApi.request<{ configured: boolean }>("/settings/ai/gemini-key", {
    method: "PUT",
    body: JSON.stringify({ apiKey }),
  });
}

export async function testAiProvider() {
  return mobileApi.request<{ message: string }>("/settings/ai/test", { method: "POST" });
}

export async function exportAccountData() {
  const sessionToken = await getSessionToken();
  const response = await fetch(`${API_BASE_URL}/settings/export`, {
    headers: {
      Accept: "application/json",
      Origin: MOBILE_ORIGIN,
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
    },
    credentials: "include",
  });
  if (!response.ok) {
    let message = `Account export failed (${response.status}).`;
    try {
      const payload = await response.json() as { message?: unknown };
      if (typeof payload.message === "string") message = payload.message;
    } catch {
      // The response body may not be JSON on a server error.
    }
    throw new ApiError(message, response.status);
  }
  return response.json() as Promise<Record<string, unknown>>;
}
