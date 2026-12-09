import { useCallback, useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import { RefreshCw, SquareTerminal, X } from "lucide-react";
import "@xterm/xterm/css/xterm.css";
import "./IdeTerminal.css";

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");
const encoder = new TextEncoder();
type Props = { workspaceId: string; onClose: () => void; onSync: () => Promise<void> };
type ApiResult<T> = { success?: boolean; message?: string } & T;

export default function IdeTerminal({ workspaceId, onClose, onSync }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<XTerm | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [status, setStatus] = useState("Connecting to Vercel Sandbox…");
  const [error, setError] = useState("");
  const [view, setView] = useState<"terminal" | "preview">("terminal");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [previewCommand, setPreviewCommand] = useState("npm run dev -- --host 0.0.0.0 --port 5173");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const terminal = new XTerm({
      cursorBlink: true,
      convertEol: true,
      fontFamily: "Cascadia Code, Consolas, monospace",
      fontSize: 12,
      theme: { background: "#111114", foreground: "#d4d4d8", cursor: "#a99cff" },
      scrollback: 5000,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    fit.fit();
    terminalRef.current = terminal;
    fitRef.current = fit;
    terminal.writeln("CODEMIND NEXUS · isolated Vercel Sandbox");

    async function connect() {
      try {
        const response = await fetch(`${API_URL}/ide/execution/${workspaceId}/terminal`, { method: "POST", credentials: "include" });
        const data = await response.json().catch(() => ({})) as ApiResult<{ terminal?: { url: string; token: string } }>;
        if (!response.ok || !data.terminal) throw new Error(data.message || `Terminal setup failed (${response.status})`);
        if (disposed) return;
        const socket = new WebSocket(`${data.terminal.url}?token=${encodeURIComponent(data.terminal.token)}`);
        socket.binaryType = "arraybuffer";
        socketRef.current = socket;
        socket.addEventListener("open", () => {
          if (disposed) return socket.close();
          socket.send(JSON.stringify({
            type: "start",
            command: "bash",
            args: ["--login"],
            env: ["TERM=xterm-256color", "PS1=codemind:\\w\\$ "],
            cwd: "/vercel/sandbox",
            cols: terminal.cols,
            rows: terminal.rows,
          }));
          setStatus("Connected");
          setError("");
          terminal.focus();
        });
        socket.addEventListener("message", (event) => {
          if (event.data instanceof ArrayBuffer) terminal.write(new Uint8Array(event.data));
          else if (event.data instanceof Blob) void event.data.arrayBuffer().then((buffer) => terminal.write(new Uint8Array(buffer)));
          else if (typeof event.data === "string") {
            try {
              const message = JSON.parse(event.data) as { type?: string; code?: number };
              if (message.type === "exit") setStatus(`Shell exited${typeof message.code === "number" ? ` (${message.code})` : ""}`);
              else terminal.write(event.data);
            } catch { terminal.write(event.data); }
          }
        });
        socket.addEventListener("close", () => { if (!disposed) setStatus("Disconnected"); });
        socket.addEventListener("error", () => { if (!disposed) setError("The sandbox terminal connection failed."); });
        terminal.onData((data) => { if (socket.readyState === WebSocket.OPEN) socket.send(encoder.encode(data)); });
      } catch (reason) {
        if (!disposed) {
          const message = reason instanceof Error ? reason.message : "Unable to connect to the sandbox terminal.";
          setError(message); setStatus("Connection failed"); terminal.writeln(`\r\n${message}`);
        }
      }
    }
    void connect();
    const resizeObserver = new ResizeObserver(() => {
      fit.fit();
      const socket = socketRef.current;
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }));
    });
    resizeObserver.observe(host);
    return () => {
      disposed = true;
      resizeObserver.disconnect();
      socketRef.current?.close(); socketRef.current = null;
      terminal.dispose(); terminalRef.current = null; fitRef.current = null;
    };
  }, [workspaceId]);

  const startPreview = useCallback(async () => {
    setPreviewBusy(true); setError("");
    try {
      const response = await fetch(`${API_URL}/ide/execution/${workspaceId}/preview`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: previewCommand, port: 5173 }),
      });
      const data = await response.json().catch(() => ({})) as ApiResult<{ preview?: { url: string } }>;
      if (!response.ok || !data.preview) throw new Error(data.message || `Preview failed (${response.status})`);
      setPreviewUrl(data.preview.url); setView("preview"); setStatus("Preview server started");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to start preview"); }
    finally { setPreviewBusy(false); }
  }, [workspaceId, previewCommand]);

  function runTests() {
    const socket = socketRef.current;
    if (socket?.readyState !== WebSocket.OPEN) { setError("Connect the terminal before running tests."); return; }
    setView("terminal");
    socket.send(encoder.encode("npm test\r"));
    terminalRef.current?.focus();
  }
  async function syncWorkspace() {
    setSyncBusy(true); setError("");
    try { await onSync(); setStatus("Workspace files synced"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not sync sandbox files"); }
    finally { setSyncBusy(false); }
  }

  return <div className="ide-execution-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="ide-execution-panel" role="dialog" aria-label="Sandbox terminal and preview">
      <header className="ide-execution-header"><strong><SquareTerminal size={15} /> NEXUS SANDBOX</strong><span className={error ? "has-error" : ""}>{error || status}</span><button onClick={onClose} aria-label="Close terminal panel"><X size={15} /></button></header>
      <nav className="ide-execution-tabs"><button className={view === "terminal" ? "active" : ""} onClick={() => setView("terminal")}>Terminal</button><button className={view === "preview" ? "active" : ""} onClick={() => setView("preview")}>Preview</button><span /><button onClick={() => void syncWorkspace()} disabled={syncBusy} title="Persist sandbox edits in the workspace"><RefreshCw size={12}/>{syncBusy ? "Syncing…" : "Sync files"}</button><button onClick={runTests} title="Run npm test in the sandbox">Run tests</button></nav>
      {view === "terminal" ? <div className="ide-terminal-host" ref={hostRef} /> : <div className="ide-preview-view">{previewUrl ? <iframe title="Live sandbox preview" src={previewUrl} /> : <div className="ide-preview-empty">Start a development server to view a live preview.</div>}</div>}
      <form className="ide-preview-controls" onSubmit={(event) => { event.preventDefault(); void startPreview(); }}>
        <label>Preview command<input value={previewCommand} onChange={(event) => setPreviewCommand(event.target.value)} /></label>
        <button type="submit" disabled={previewBusy || !previewCommand.trim()}>{previewBusy ? "Starting…" : previewUrl ? "Restart preview" : "Start preview"}</button>
        {previewUrl && <a href={previewUrl} target="_blank" rel="noreferrer">Open preview</a>}
      </form>
    </section>
  </div>;
}
