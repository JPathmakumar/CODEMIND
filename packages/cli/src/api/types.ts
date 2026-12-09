export interface ApiEnvelope {
  success?: boolean;
  message?: string;
  code?: string;
  retryable?: boolean;
}

export interface Repository {
  id: string;
  ownerId?: string | null;
  githubId: string;
  name: string;
  fullName: string;
  description: string | null;
  url: string;
  language: string | null;
  stars: number;
  forks: number;
  defaultBranch: string;
  isPrivate: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface FileEntry {
  name: string;
  type: "directory" | "file" | "unsupported";
  size: number | null;
}

export interface FileListing {
  success: boolean;
  repository: string;
  path: string;
  entries: FileEntry[];
  truncated: boolean;
}

export interface FileContent {
  success: boolean;
  repository: string;
  path: string;
  metadata: {
    fileName: string;
    extension: string;
    language: string;
    size: number;
    lineCount: number;
  };
  content: string;
}

export interface Workspace {
  id: string;
  ownerId?: string;
  repositoryId: string | null;
  name: string;
  layout?: unknown;
  settings?: unknown;
  files?: Record<string, string> | null;
  archivedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  repository?: { id: string; fullName: string } | null;
}

export interface Conversation {
  id: string;
  ownerId?: string | null;
  title: string;
  repositoryId: string | null;
  repository?: { id: string; fullName: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  latestMessage?: { content: string; role: string; createdAt: string } | null;
}

export interface Message {
  id: string;
  conversationId: string;
  role: "USER" | "ASSISTANT";
  content: string;
  evidence?: EvidenceSnippet[] | null;
  createdAt: string;
  duplicate?: boolean;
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

export interface ContextStatistics {
  scannedFiles: number;
  matchedFiles: number;
  returnedSnippets: number;
  truncated: boolean;
}

export interface ChatReply {
  success: boolean;
  assistant?: string;
  reply: string;
  repository?: { id: string; fullName: string } | null;
  context?: ContextStatistics | null;
  evidence?: EvidenceSnippet[];
}

export interface AgentReport {
  agent: string;
  title: string;
  report: string;
}
