import { useState } from "react";
import { Check, Clipboard, FileCode2, RotateCw, Sparkles, UserRound } from "lucide-react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import Prism from "prismjs";
import "prismjs/components/prism-clike";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-jsx";
import "prismjs/components/prism-tsx";
import "prismjs/components/prism-css";
import "prismjs/components/prism-json";
import "prismjs/components/prism-python";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-sql";
import "prismjs/components/prism-yaml";
import type { EvidenceSnippet, NexusMessage as NexusMessageData } from "../../services/assistant";

interface Props {
  message?: NexusMessageData;
  role: "USER" | "ASSISTANT";
  content: string;
  evidence?: EvidenceSnippet[] | null;
  pending?: boolean;
  error?: string;
  onRetry?: () => void;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const grammar = Prism.languages[language] ?? Prism.languages.plain;
  const highlighted = grammar ? Prism.highlight(code, grammar, language) : escapeHtml(code);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="nexus-code-block">
      <div className="nexus-code-toolbar"><span>{language || "code"}</span><button onClick={copy} aria-label="Copy code">{copied ? <Check size={13} /> : <Clipboard size={13} />}{copied ? "Copied" : "Copy"}</button></div>
      <pre><code className={`language-${language}`} dangerouslySetInnerHTML={{ __html: highlighted }} /></pre>
    </div>
  );
}

const markdownComponents: Components = {
  code({ className, children }) {
    const value = String(children).replace(/\n$/, "");
    const language = /language-([\w-]+)/.exec(className ?? "")?.[1];
    if (!language && !value.includes("\n")) return <code className="nexus-inline-code">{children}</code>;
    return <CodeBlock language={language ?? "plaintext"} code={value} />;
  },
  a({ href, children }) {
    return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
  },
};

function Evidence({ snippets }: { snippets: EvidenceSnippet[] }) {
  if (!snippets.length) return null;
  return (
    <section className="nexus-evidence">
      <div className="nexus-evidence-heading"><span />REPOSITORY EVIDENCE <small>{snippets.length}</small></div>
      {snippets.map((snippet, index) => (
        <details className="nexus-evidence-card" key={`${snippet.path}:${snippet.startLine}:${index}`}>
          <summary><FileCode2 size={15} /><strong>{snippet.path}</strong><span>Lines {snippet.startLine}–{snippet.endLine}</span></summary>
          <pre><code>{snippet.content}</code></pre>
        </details>
      ))}
    </section>
  );
}

export default function NexusMessage({ role, content, evidence, pending, error, onRetry }: Props) {
  const isAssistant = role === "ASSISTANT";
  return (
    <article className={`nexus-message ${isAssistant ? "assistant" : "user"}`}>
      <div className={`nexus-message-avatar ${isAssistant ? "ai" : "human"}`}>{isAssistant ? <Sparkles size={16} /> : <UserRound size={16} />}</div>
      <div className="nexus-message-body">
        <div className="nexus-message-author">{isAssistant ? "NEXUS" : "You"}<span>{isAssistant ? "· CODEMIND AI" : ""}</span></div>
        {pending ? (
          <div className="nexus-thinking"><span /><span /><span />NEXUS is thinking</div>
        ) : isAssistant ? (
          <div className="nexus-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{content}</ReactMarkdown></div>
        ) : <div className="nexus-user-content">{content}</div>}
        {error && <div className="nexus-inline-error"><p>{error}</p>{onRetry && <button onClick={onRetry}><RotateCw size={14} />Retry</button>}</div>}
        {isAssistant && !pending && <Evidence snippets={Array.isArray(evidence) ? evidence : []} />}
      </div>
    </article>
  );
}
