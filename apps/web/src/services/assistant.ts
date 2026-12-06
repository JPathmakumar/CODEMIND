const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

export interface RepositoryOption {
  id: string;
  name: string;
  fullName: string;
}

export interface EvidenceSnippet {
  path: string;
  startLine: number;
  endLine: number;
  score: number;
  content: string;
  symbolName?: string;
  symbolKind?: string;
  complete?: boolean;
}

export interface NexusMessage {
  id: string;
  conversationId: string;
  role: "USER" | "ASSISTANT";
  content: string;
  evidence: EvidenceSnippet[] | null;
  clientMessageId?: string | null;
  replyToId?: string | null;
  createdAt: string;
}

export interface NexusConversation {
  id: string;
  title: string;
  repositoryId: string | null;
  repository: RepositoryOption | null;
  createdAt: string;
  updatedAt: string;
  latestMessage?: { content: string; role: string; createdAt: string } | null;
  messages?: NexusMessage[];
}

interface ApiEnvelope<T> {
  success: boolean;
  message?: string;
  data?: T;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/assistant${path}`, {
      ...init,
      credentials: "include",
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new Error("CODEMIND API is unavailable. Check that the backend is running.");
  }

  const payload = await response.json().catch(() => ({})) as ApiEnvelope<T>;
  if (!response.ok || payload.success === false) {
    throw new Error(payload.message || `NEXUS request failed (${response.status}).`);
  }
  return payload as T;
}

export async function listConversations(): Promise<NexusConversation[]> {
  const result = await request<{ conversations: NexusConversation[] }>("/conversations");
  return result.conversations;
}

export async function createConversation(repositoryId: string | null): Promise<NexusConversation> {
  const result = await request<{ conversation: NexusConversation }>("/conversations", {
    method: "POST",
    body: JSON.stringify({ repositoryId }),
  });
  return result.conversation;
}

export async function getConversation(id: string): Promise<NexusConversation> {
  const result = await request<{ conversation: NexusConversation }>(`/conversations/${id}`);
  return result.conversation;
}

export async function updateConversationRepository(id: string, repositoryId: string | null): Promise<NexusConversation> {
  const result = await request<{ conversation: NexusConversation }>(`/conversations/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ repositoryId }),
  });
  return result.conversation;
}

export async function sendConversationMessage(id: string, message: string, clientMessageId: string) {
  return request<{
    userMessage: NexusMessage;
    assistantMessage: NexusMessage;
    duplicate?: boolean;
    context?: { scannedFiles: number; matchedFiles: number; returnedSnippets: number; truncated: boolean } | null;
  }>(`/conversations/${id}/messages`, {
    method: "POST",
    body: JSON.stringify({ message, clientMessageId }),
  });
}

export async function clearConversation(id: string): Promise<void> {
  await request<{ message: string }>(`/conversations/${id}/messages`, { method: "DELETE" });
}

export async function listRepositories(): Promise<RepositoryOption[]> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/repositories`, { credentials: "include" });
  } catch {
    throw new Error("Could not load repositories. Check that the API is running.");
  }
  const payload = await response.json().catch(() => ({})) as { success?: boolean; repositories?: RepositoryOption[]; message?: string };
  if (!response.ok || !payload.success) throw new Error(payload.message || "Could not load repositories.");
  return payload.repositories ?? [];
}
