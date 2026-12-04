import { useCallback, useEffect, useRef, useState } from "react";
import { Menu, Plus, Sparkles, Trash2 } from "lucide-react";
import NexusComposer from "../components/nexus/NexusComposer";
import NexusHistorySidebar from "../components/nexus/NexusHistorySidebar";
import NexusMessage from "../components/nexus/NexusMessage";
import {
  clearConversation,
  createConversation,
  getConversation,
  listConversations,
  listRepositories,
  sendConversationMessage,
  updateConversationRepository,
} from "../services/assistant";
import type { NexusConversation, NexusMessage as NexusMessageData, RepositoryOption } from "../services/assistant";
import "./Nexus.css";

interface DisplayMessage extends NexusMessageData {
  requestKey?: string;
  pending?: boolean;
  error?: string;
}

const suggestions = [
  "Explain how this codebase is structured",
  "Find likely bugs in the current project",
  "Review this repository for security risks",
  "Suggest tests for an important module",
];

function localMessage(role: "USER" | "ASSISTANT", content: string, conversationId: string, requestKey: string, status: "pending" | "complete" | "error"): DisplayMessage {
  return {
    id: `local-${role.toLowerCase()}-${requestKey}`,
    conversationId,
    role,
    content,
    evidence: null,
    createdAt: new Date().toISOString(),
    requestKey,
    pending: status === "pending",
    error: status === "error" ? content : undefined,
  };
}

export default function Nexus() {
  const [conversations, setConversations] = useState<NexusConversation[]>([]);
  const [repositories, setRepositories] = useState<RepositoryOption[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [repositoryId, setRepositoryId] = useState("");
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [pageError, setPageError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const requestLock = useRef(false);

  const refreshConversations = useCallback(async () => {
    setConversations(await listConversations());
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      setLoading(true);
      const [historyResult, repositoryResult] = await Promise.allSettled([listConversations(), listRepositories()]);
      if (!active) return;
      if (historyResult.status === "fulfilled") {
        setConversations(historyResult.value);
        if (historyResult.value[0]) {
          try {
            const conversation = await getConversation(historyResult.value[0].id);
            if (!active) return;
            setConversationId(conversation.id);
            setRepositoryId(conversation.repositoryId ?? "");
            setMessages(conversation.messages ?? []);
          } catch (error) {
            setPageError(error instanceof Error ? error.message : "Could not load the latest conversation.");
          }
        }
      } else {
        setPageError(historyResult.reason instanceof Error ? historyResult.reason.message : "Could not load conversation history.");
      }
      if (repositoryResult.status === "fulfilled") setRepositories(repositoryResult.value);
      else setPageError((previous) => previous || (repositoryResult.reason instanceof Error ? repositoryResult.reason.message : "Could not load repositories."));
      if (active) setLoading(false);
    }
    void initialize();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  async function selectConversation(id: string) {
    if (busy) return;
    setPageError("");
    setMobileHistoryOpen(false);
    setLoading(true);
    try {
      const conversation = await getConversation(id);
      setConversationId(conversation.id);
      setRepositoryId(conversation.repositoryId ?? "");
      setMessages(conversation.messages ?? []);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Could not load this conversation.");
    } finally {
      setLoading(false);
    }
  }

  async function startConversation() {
    if (busy) return;
    setPageError("");
    try {
      const conversation = await createConversation(repositoryId || null);
      setConversations((current) => [conversation, ...current.filter((item) => item.id !== conversation.id)]);
      setConversationId(conversation.id);
      setMessages([]);
      setMobileHistoryOpen(false);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Could not create a conversation.");
    }
  }

  async function changeRepository(value: string) {
    setPageError("");
    try {
      if (conversationId) {
        const conversation = await updateConversationRepository(conversationId, value || null);
        setConversations((current) => current.map((item) => item.id === conversation.id ? { ...item, ...conversation } : item));
      }
      setRepositoryId(value);
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Could not update repository selection.");
    }
  }

  async function sendMessage(value = draft, retry?: { message: string; key: string }) {
    const text = (retry?.message ?? value).trim();
    if (!text || requestLock.current) return;
    const requestKey = retry?.key ?? crypto.randomUUID();
    requestLock.current = true;
    setBusy(true);
    setPageError("");

    let activeConversationId = conversationId;
    try {
      if (!activeConversationId) {
        const created = await createConversation(repositoryId || null);
        activeConversationId = created.id;
        setConversationId(created.id);
        setConversations((current) => [created, ...current]);
      }

      const key = requestKey;
      if (!retry) {
        setMessages((current) => [
          ...current,
          localMessage("USER", text, activeConversationId!, key, "complete"),
          localMessage("ASSISTANT", "", activeConversationId!, key, "pending"),
        ]);
        setDraft("");
      } else {
        setMessages((current) => current.map((item) => item.requestKey === key && item.role === "ASSISTANT"
          ? { ...item, pending: true, error: undefined, content: "" }
          : item));
      }

      const result = await sendConversationMessage(activeConversationId, text, key);
      setMessages((current) => [
        ...current.filter((item) => item.requestKey !== key),
        result.userMessage,
        result.assistantMessage,
      ]);
      await refreshConversations();
    } catch (error) {
      const message = error instanceof Error ? error.message : "NEXUS could not complete this request.";
      const key = requestKey;
      if (key) {
        setMessages((current) => current.map((item) => item.requestKey === key && item.role === "ASSISTANT"
          ? { ...item, pending: false, error: message, content: "" }
          : item));
      } else {
        setPageError(message);
      }
    } finally {
      requestLock.current = false;
      setBusy(false);
    }
  }

  async function clearCurrentConversation() {
    if (!conversationId || busy || !window.confirm("Clear all messages in this conversation? This cannot be undone.")) return;
    setPageError("");
    try {
      await clearConversation(conversationId);
      setMessages([]);
      await refreshConversations();
    } catch (error) {
      setPageError(error instanceof Error ? error.message : "Could not clear this conversation.");
    }
  }

  const activeConversation = conversations.find((item) => item.id === conversationId);
  const currentRepository = repositories.find((repository) => repository.id === repositoryId);

  return (
    <section className="nexus-shell">
      <NexusHistorySidebar
        conversations={conversations}
        activeId={conversationId}
        mobileOpen={mobileHistoryOpen}
        onNew={() => void startConversation()}
        onSelect={(id) => void selectConversation(id)}
        onClose={() => setMobileHistoryOpen(false)}
      />
      <main className="nexus-main">
        <header className="nexus-topbar">
          <div className="nexus-topbar-title">
            <button className="nexus-icon-button nexus-mobile-menu" onClick={() => setMobileHistoryOpen(true)} aria-label="Open conversation history"><Menu size={18} /></button>
            <div><h1>{activeConversation?.title || "New conversation"}</h1><p>{currentRepository?.fullName ?? "General coding assistant"}</p></div>
          </div>
          <div className="nexus-topbar-actions">
            <label className="nexus-repository-select">
              <span>Repository</span>
              <select value={repositoryId} onChange={(event) => void changeRepository(event.target.value)} disabled={busy} aria-label="Select repository">
                <option value="">No repository</option>
                {repositories.map((repository) => <option value={repository.id} key={repository.id}>{repository.fullName}</option>)}
              </select>
            </label>
            {conversationId && <button className="nexus-clear-button" onClick={() => void clearCurrentConversation()} disabled={busy} title="Clear conversation"><Trash2 size={15} /><span>Clear</span></button>}
            <button className="nexus-new-mobile" onClick={() => void startConversation()} aria-label="New conversation"><Plus size={18} /></button>
          </div>
        </header>

        {pageError && <div className="nexus-page-error" role="alert"><span>{pageError}</span><button onClick={() => setPageError("")} aria-label="Dismiss error">×</button></div>}

        <div className="nexus-conversation-scroll">
          {loading ? <div className="nexus-loading-screen"><span className="nexus-large-spinner" />Loading NEXUS…</div> : messages.length === 0 ? (
            <div className="nexus-welcome">
              <div className="nexus-welcome-icon"><Sparkles size={25} /></div>
              <p className="nexus-eyebrow">YOUR LOCAL AI ENGINEER</p>
              <h2>What are we building<br />or debugging today?</h2>
              <p className="nexus-welcome-copy">Ask about code, architecture, bugs, security, performance, tests, or a refactor. Select a repository to ground answers in its source.</p>
              <div className="nexus-suggestions">
                {suggestions.map((suggestion) => <button key={suggestion} onClick={() => setDraft(suggestion)}>{suggestion}<span>↗</span></button>)}
              </div>
              {!conversationId && <button className="nexus-start-button" onClick={() => void startConversation()}><Plus size={16} />Start a conversation</button>}
            </div>
          ) : (
            <div className="nexus-message-list">
              {messages.map((message) => (
                <NexusMessage
                  key={message.id}
                  role={message.role}
                  content={message.content}
                  evidence={message.evidence}
                  pending={message.pending}
                  error={message.error}
                  onRetry={message.error && message.requestKey ? () => void sendMessage("", { message: messages.find((item) => item.requestKey === message.requestKey && item.role === "USER")?.content ?? "", key: message.requestKey! }) : undefined}
                />
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
        <NexusComposer value={draft} busy={busy} disabled={loading} onChange={setDraft} onSend={() => void sendMessage()} />
      </main>
    </section>
  );
}
