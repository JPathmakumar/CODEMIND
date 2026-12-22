import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { BrainCircuit } from "lucide-react";
import { useAuth } from "../auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

export default function TeamAcceptPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const invitationId = new URLSearchParams(location.search).get("invitationId") || "";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      if (!API_URL) throw new Error("CODEMIND API URL is not configured.");
      const response = await fetch(`${API_URL}/team/accept`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitationId, email, password, code }),
      });
      const result = await response.json() as { success?: boolean; message?: string };
      if (!response.ok || !result.success) throw new Error(result.message || "Unable to activate this team invitation.");
      await refresh();
      navigate("/dashboard", { replace: true });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to activate this team invitation."); }
    finally { setBusy(false); }
  }

  return <main className="auth-page"><Link className="auth-brand" to="/"><span><BrainCircuit size={21} /></span> CODEMIND</Link>
    <section className="auth-card"><p className="eyebrow">OFFICIAL TEAM INVITATION</p><h1>Set up your team account</h1>
      <p className="auth-copy">Use the invited email and the six-digit setup code shared with you privately. Existing CODEMIND account passwords are verified, never replaced.</p>
      {!invitationId ? <p className="auth-error" role="alert">This invitation link is incomplete. Ask the CODEMIND team owner for a new invitation.</p> :
        <form onSubmit={(event) => void submit(event)}>
          <label>Invited email<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Account password<input type="password" autoComplete="current-password" required minLength={1} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /><small>New accounts choose a password here; existing accounts enter their current password.</small></label>
          <label>Six-digit setup code<input type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" disabled={busy || code.length !== 6}>{busy ? "Activating…" : "Activate team account"}</button>
        </form>}
      <div className="auth-links"><Link to="/login">Already have an account? Sign in</Link></div>
    </section>
  </main>;
}
