import { MessageSquare, MessageSquarePlus, PanelLeftClose, Sparkles } from "lucide-react";
import type { NexusConversation } from "../../services/assistant";

interface Props {
  conversations: NexusConversation[];
  activeId: string | null;
  mobileOpen: boolean;
  onNew: () => void;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export default function NexusHistorySidebar({ conversations, activeId, mobileOpen, onNew, onSelect, onClose }: Props) {
  return (
    <>
      {mobileOpen && <button className="nexus-mobile-scrim" aria-label="Close conversation history" onClick={onClose} />}
      <aside className={`nexus-history ${mobileOpen ? "is-open" : ""}`}>
        <div className="nexus-history-brand">
          <span className="nexus-brand-mark"><Sparkles size={17} /></span>
          <div><strong>NEXUS</strong><span>CODEMIND AI</span></div>
          <button className="nexus-icon-button nexus-mobile-close" aria-label="Close history" onClick={onClose}><PanelLeftClose size={17} /></button>
        </div>
        <button className="nexus-new-chat" onClick={onNew}><MessageSquarePlus size={17} />New conversation</button>
        <div className="nexus-history-label">RECENT</div>
        <div className="nexus-history-list">
          {conversations.length === 0 ? (
            <p className="nexus-history-empty">Your conversations will appear here.</p>
          ) : conversations.map((conversation) => (
            <button
              key={conversation.id}
              className={`nexus-history-item ${conversation.id === activeId ? "active" : ""}`}
              onClick={() => onSelect(conversation.id)}
              title={conversation.title}
            >
              <MessageSquare size={15} />
              <span><strong>{conversation.title || "New chat"}</strong><small>{conversation.repository?.fullName ?? "General conversation"}</small></span>
            </button>
          ))}
        </div>
        <div className="nexus-history-footer"><span className="nexus-status-dot" />Local AI · Ollama</div>
      </aside>
    </>
  );
}
