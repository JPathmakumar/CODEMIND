import { ArrowUp, Sparkles } from "lucide-react";
import { useRef } from "react";
import type { KeyboardEvent } from "react";

interface Props {
  value: string;
  busy: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
}

export default function NexusComposer({ value, busy, disabled, onChange, onSend }: Props) {
  const textarea = useRef<HTMLTextAreaElement>(null);

  function change(next: string) {
    onChange(next);
    if (textarea.current) {
      textarea.current.style.height = "auto";
      textarea.current.style.height = `${Math.min(textarea.current.scrollHeight, 180)}px`;
    }
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!busy && !disabled && value.trim()) onSend();
    }
  }

  return (
    <div className="nexus-composer-wrap">
      <div className="nexus-composer">
        <textarea
          ref={textarea}
          value={value}
          onChange={(event) => change(event.target.value)}
          onKeyDown={keyDown}
          placeholder={disabled ? "Select or create a conversation to begin" : "Ask NEXUS anything about your code…"}
          rows={1}
          disabled={disabled || busy}
          aria-label="Message NEXUS"
        />
        <div className="nexus-composer-actions">
          <span className="nexus-composer-hint"><Sparkles size={13} /> Local inference</span>
          <button
            className={`nexus-send-button ${value.trim() && !busy && !disabled ? "ready" : ""}`}
            onClick={onSend}
            disabled={!value.trim() || busy || disabled}
            aria-label="Send message"
          >
            {busy ? <span className="nexus-button-spinner" /> : <ArrowUp size={18} />}
          </button>
        </div>
      </div>
      <p className="nexus-disclaimer">NEXUS can make mistakes. Verify important code changes and security findings.</p>
    </div>
  );
}
