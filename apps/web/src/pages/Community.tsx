import { useEffect, useState, type FormEvent } from "react";
import { Heart, MessageSquare, Plus, Search, Share2, Users } from "lucide-react";
import { createCommunityPost, getCommunityFeed, setCommunityLike, type CommunityPost } from "../services/community";
import "./Nexus.css";

export default function Community() {
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void getCommunityFeed().then((result) => {
      if (active) setPosts(result.posts);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load the developer feed.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function publish(event: FormEvent) {
    event.preventDefault();
    if (!content.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await createCommunityPost(content.trim());
      setPosts((current) => [result.post, ...current]);
      setContent("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not publish the post.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleLike(post: CommunityPost) {
    try {
      const result = await setCommunityLike(post.id, !post.likedByViewer);
      setPosts((current) => current.map((item) => item.id === post.id
        ? { ...item, likedByViewer: result.liked, _count: { ...item._count, likes: item._count.likes + (result.liked ? 1 : -1) } }
        : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the like.");
    }
  }

  return (
    <section className="dashboard-content page-content">
      <div className="welcome-section">
        <div><p className="eyebrow">CODEMIND COMMUNITY</p><h1>Developer network</h1><p className="welcome-description">Share progress, projects, questions and achievements.</p></div>
      </div>
      <div className="dashboard-columns">
        <section className="dashboard-panel" style={{ flex: 1 }}>
          <form onSubmit={publish} className="auth-card" style={{ marginBottom: 18, maxWidth: "none" }}>
            <label>Publish an update<textarea required maxLength={10000} value={content} onChange={(event) => setContent(event.target.value)} placeholder="What are you building?" /></label>
            <button className="auth-submit" disabled={busy || !content.trim()}><Plus size={16} /> {busy ? "Publishing…" : "Publish"}</button>
          </form>
          {error && <p className="auth-error" role="alert">{error}</p>}
          {loading ? <p>Loading developer feed…</p> : null}
          {!loading && posts.length === 0 ? <div className="dashboard-empty">No community posts yet.</div> : null}
          <div style={{ display: "grid", gap: 12 }}>
            {posts.map((post) => (
              <article className="dashboard-panel" key={post.id} style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                  <div><strong>{post.author.displayName || post.author.username || "Developer"}</strong><small style={{ display: "block", opacity: 0.7 }}>{new Date(post.createdAt).toLocaleString()} · {post.postType}</small></div>
                </div>
                {post.title && <h3>{post.title}</h3>}
                <p style={{ whiteSpace: "pre-wrap" }}>{post.content}</p>
                <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
                  <button type="button" className="icon-button" aria-label={post.likedByViewer ? "Unlike post" : "Like post"} onClick={() => void toggleLike(post)}><Heart size={16} fill={post.likedByViewer ? "currentColor" : "none"} /> {post._count.likes}</button>
                  <span><MessageSquare size={16} /> {post._count.comments}</span>
                  <span><Share2 size={16} /> {post._count.shares}</span>
                </div>
              </article>
            ))}
          </div>
        </section>
        <aside className="dashboard-side-panels">
          <section className="dashboard-panel"><h2><Users size={17} /> Community</h2><p>Discover developers, projects and technical discussions.</p></section>
          <section className="dashboard-panel"><h2><Search size={17} /> Search</h2><p>Use the Community API search endpoint to find developers and projects.</p></section>
        </aside>
      </div>
    </section>
  );
}
