const API_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:4000/api" : "");

async function communityRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error("CODEMIND API URL is not configured.");
  const response = await fetch(`${API_URL}/community${path}`, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const payload = await response.json().catch(() => ({})) as { success?: boolean; message?: string } & T;
  if (!response.ok || !payload.success) throw new Error(payload.message || `Community request failed (${response.status}).`);
  return payload;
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

export function getCommunityFeed(limit = 20, offset = 0) {
  return communityRequest<{ posts: CommunityPost[]; total: number }>(`/feed?limit=${limit}&offset=${offset}`);
}

export function createCommunityPost(content: string, postType: "UPDATE" | "PROJECT" | "QUESTION" = "UPDATE") {
  return communityRequest<{ post: CommunityPost }>("/posts", {
    method: "POST",
    body: JSON.stringify({ content, postType, visibility: "PUBLIC" }),
  });
}

export function setCommunityLike(postId: string, liked: boolean) {
  return communityRequest<{ liked: boolean }>(`/posts/${encodeURIComponent(postId)}/like`, { method: liked ? "PUT" : "DELETE" });
}

export function followDeveloper(userId: string) {
  return communityRequest<{ following: boolean }>(`/follow/${encodeURIComponent(userId)}`, { method: "PUT" });
}
