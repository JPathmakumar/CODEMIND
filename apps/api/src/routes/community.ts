import { Router } from "express";
import { z } from "zod";
import { ownerId, requireAuth } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { createRateLimiter } from "../services/security/rate-limit.service.js";
import { getTeamManager } from "../services/members/member-permission.service.js";
import {
  blockDeveloper, createCollaborationInvitation, createCommunityComment, createCommunityPost,
  createDiscussion, createDiscussionReply, createProjectShowcase, deleteCommunityComment,
  deleteCommunityPost, deleteProjectShowcase, followDeveloper, getPublicDeveloperProfile,
  listCommunityFeed, listCommunityNotifications, listDeveloperConnections, listDiscussions,
  listProjectShowcases, markCommunityNotificationsRead, reportCommunityContent,
  respondToCollaborationInvitation, searchCommunity, setCommunityLike, shareCommunityPost,
  unblockDeveloper, unfollowDeveloper, updateCommunityComment, updateCommunityPost,
  updateProjectShowcase, upsertDeveloperProfile,
} from "../services/community/index.js";
import { listCommunityReports, resolveCommunityReport } from "../services/community/community-moderation.service.js";

const router = Router();
const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});
const communityWriteLimiter = createRateLimiter("community-write", 60 * 1000, 30);

async function requireCommunityModerator(req: any, res: any, next: any) {
  if (!req.user) return res.status(401).json({ success: false, message: "Please sign in." });
  if (req.user.role === "SUPER_ADMIN") return next();
  if (req.user.role === "MODERATOR" || req.user.role === "ADMIN") return next();
  const manager = await getTeamManager(req.user.id);
  if (manager && ["OWNER", "ADMIN", "MODERATOR"].includes(manager.role)) return next();
  return res.status(403).json({ success: false, message: "Community moderator permission is required." });
}

function forbidden(res: any, error: unknown) {
  if (error instanceof Error && error.message === "Forbidden") return res.status(403).json({ success: false, message: "You cannot modify this content." });
  if (error instanceof Error && error.message === "CannotFollowSelf") return res.status(400).json({ success: false, message: "You cannot follow yourself." });
  if (error instanceof Error && error.message === "CannotBlockSelf") return res.status(400).json({ success: false, message: "You cannot block yourself." });
  if (error instanceof Error && error.message === "PrivateRepository") return res.status(400).json({ success: false, message: "A private repository cannot be shown publicly." });
  if (error instanceof Error && error.message === "RepositoryNotOwned") return res.status(403).json({ success: false, message: "Only a repository owner can link it." });
  if (error instanceof Error && error.message === "WorkspaceNotOwned") return res.status(403).json({ success: false, message: "Only a workspace owner can link it." });
  return null;
}

router.get("/profiles/:username", async (req, res) => {
  const username = z.string().trim().toLowerCase().min(3).max(40).regex(/^[a-z0-9_-]+$/).safeParse(req.params.username);
  if (!username.success) return res.status(400).json({ success: false, message: "Invalid developer username." });
  const profile = await getPublicDeveloperProfile(username.data, req.user?.id);
  if (!profile) return res.status(404).json({ success: false, message: "Developer profile not found." });
  return res.json({ success: true, profile });
});

router.use(requireAuth);
router.use([
  "/posts",
  "/comments",
  "/follow",
  "/blocks",
  "/showcases",
  "/discussions",
  "/collaborations",
  "/notifications/read",
  "/reports",
], communityWriteLimiter);

router.put("/profiles/me", async (req, res) => {
  const body = z.object({
    username: z.string().trim().toLowerCase().min(3).max(40).regex(/^[a-z0-9_-]+$/),
    displayName: z.string().trim().min(1).max(80).nullable().optional(),
    profileImageUrl: z.string().trim().url().max(2048).nullable().optional(),
    bio: z.string().trim().max(500).nullable().optional(),
    developerRole: z.string().trim().max(120).nullable().optional(),
    skills: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    languages: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    frameworks: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    technologies: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    experience: z.string().trim().max(10000).nullable().optional(),
    location: z.string().trim().max(160).nullable().optional(),
    websiteUrl: z.string().trim().url().max(2048).nullable().optional(),
    githubProfileUrl: z.string().trim().url().max(2048).nullable().optional(),
    portfolioLinks: z.array(z.string().trim().url().max(2048)).max(20).optional(),
    featuredProjects: z.array(z.string().trim().max(200)).max(20).optional(),
    fieldVisibility: z.record(z.string(), z.boolean()).optional(),
    isPublic: z.boolean().optional(),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid developer profile." });
  try {
    const profile = await upsertDeveloperProfile(ownerId(req), body.data);
    return res.json({ success: true, profile });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return res.status(409).json({ success: false, message: "That developer username is already in use." });
    }
    return res.status(500).json({ success: false, message: "Unable to save the developer profile." });
  }
});

router.get("/feed", async (req, res) => {
  const query = paginationSchema.safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid pagination." });
  const result = await listCommunityFeed(ownerId(req), query.data.limit, query.data.offset);
  return res.json({ success: true, ...result, limit: query.data.limit, offset: query.data.offset });
});

router.post("/posts", async (req, res) => {
  const body = z.object({
    postType: z.enum(["UPDATE", "PROJECT", "ACHIEVEMENT", "ARTICLE", "TUTORIAL", "QUESTION"]).optional(),
    title: z.string().trim().max(160).nullable().optional(),
    content: z.string().trim().min(1).max(10000),
    mediaUrls: z.array(z.string().trim().url().max(2048)).max(10).optional(),
    projectUrl: z.string().trim().url().max(2048).nullable().optional(),
    repositoryId: z.string().uuid().nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    visibility: z.enum(["PUBLIC", "FOLLOWERS", "PRIVATE"]).optional(),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid post." });
  try {
    const post = await createCommunityPost(ownerId(req), body.data);
    return res.status(201).json({ success: true, post });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to create the post." });
  }
});

router.patch("/posts/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({
    postType: z.enum(["UPDATE", "PROJECT", "ACHIEVEMENT", "ARTICLE", "TUTORIAL", "QUESTION"]).optional(),
    title: z.string().trim().max(160).nullable().optional(),
    content: z.string().trim().min(1).max(10000).optional(),
    mediaUrls: z.array(z.string().trim().url().max(2048)).max(10).optional(),
    projectUrl: z.string().trim().url().max(2048).nullable().optional(),
    repositoryId: z.string().uuid().nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    visibility: z.enum(["PUBLIC", "FOLLOWERS", "PRIVATE"]).optional(),
  }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid post update." });
  try {
    const post = await updateCommunityPost(id.data, ownerId(req), body.data);
    if (!post) return res.status(404).json({ success: false, message: "Post not found." });
    return res.json({ success: true, post });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to update the post." });
  }
});

router.delete("/posts/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid post." });
  try {
    const deleted = await deleteCommunityPost(id.data, ownerId(req));
    if (!deleted) return res.status(404).json({ success: false, message: "Post not found." });
    return res.json({ success: true, deleted: true });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to delete the post." });
  }
});

router.post("/posts/:id/comments", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ content: z.string().trim().min(1).max(5000), parentId: z.string().uuid().optional() }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid comment." });
  try {
    const comment = await createCommunityComment(id.data, ownerId(req), body.data.content, body.data.parentId);
    if (!comment) return res.status(404).json({ success: false, message: "Post not found." });
    return res.status(201).json({ success: true, comment });
  } catch (error) {
    if (error instanceof Error && error.message === "InvalidParent") return res.status(400).json({ success: false, message: "The reply parent is invalid." });
    return res.status(500).json({ success: false, message: "Unable to create the comment." });
  }
});

router.patch("/comments/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ content: z.string().trim().min(1).max(5000) }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid comment." });
  try {
    const comment = await updateCommunityComment(id.data, ownerId(req), body.data.content);
    if (!comment) return res.status(404).json({ success: false, message: "Comment not found." });
    return res.json({ success: true, comment });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to update the comment." });
  }
});

router.delete("/comments/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid comment." });
  try {
    const deleted = await deleteCommunityComment(id.data, ownerId(req));
    if (!deleted) return res.status(404).json({ success: false, message: "Comment not found." });
    return res.json({ success: true, deleted: true });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to delete the comment." });
  }
});

router.put("/posts/:id/like", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid post." });
  const result = await setCommunityLike(id.data, ownerId(req), true);
  if (!result) return res.status(404).json({ success: false, message: "Post not found or not visible." });
  return res.json({ success: true, ...result });
});

router.delete("/posts/:id/like", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid post." });
  const result = await setCommunityLike(id.data, ownerId(req), false);
  if (!result) return res.status(404).json({ success: false, message: "Post not found or not visible." });
  return res.json({ success: true, ...result });
});

router.post("/posts/:id/share", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid post." });
  const shared = await shareCommunityPost(id.data, ownerId(req));
  if (!shared) return res.status(404).json({ success: false, message: "Post not found or not visible." });
  return res.status(201).json({ success: true, shared: true });
});

router.put("/follow/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid developer." });
  try {
    const followed = await followDeveloper(ownerId(req), id.data);
    if (!followed) return res.status(404).json({ success: false, message: "Developer not found." });
    return res.json({ success: true, following: true });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to follow developer." });
  }
});

router.delete("/follow/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid developer." });
  await unfollowDeveloper(ownerId(req), id.data);
  return res.json({ success: true, following: false });
});

router.get("/developers/:id/connections", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const kind = z.enum(["followers", "following"]).safeParse(req.query.kind);
  const query = paginationSchema.safeParse(req.query);
  if (!id.success || !kind.success || !query.success) return res.status(400).json({ success: false, message: "Invalid connection request." });
  const result = await listDeveloperConnections(id.data, kind.data, query.data.limit, query.data.offset);
  return res.json({ success: true, ...result, limit: query.data.limit, offset: query.data.offset });
});

router.put("/blocks/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid developer." });
  try {
    await blockDeveloper(ownerId(req), id.data);
    return res.json({ success: true, blocked: true });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to block developer." });
  }
});

router.delete("/blocks/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid developer." });
  await unblockDeveloper(ownerId(req), id.data);
  return res.json({ success: true, blocked: false });
});

router.get("/showcases", async (req, res) => {
  const query = paginationSchema.safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid pagination." });
  const result = await listProjectShowcases(ownerId(req), query.data.limit, query.data.offset);
  return res.json({ success: true, ...result, limit: query.data.limit, offset: query.data.offset });
});

router.post("/showcases", async (req, res) => {
  const body = z.object({
    workspaceId: z.string().uuid().nullable().optional(),
    repositoryId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(10000).nullable().optional(),
    coverImageUrl: z.string().trim().url().max(2048).nullable().optional(),
    screenshots: z.array(z.string().trim().url().max(2048)).max(20).optional(),
    technologies: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    githubUrl: z.string().trim().url().max(2048).nullable().optional(),
    liveUrl: z.string().trim().url().max(2048).nullable().optional(),
    status: z.enum(["PLANNING", "IN_PROGRESS", "BETA", "LIVE", "ARCHIVED"]).optional(),
    progress: z.number().int().min(0).max(100).optional(),
    category: z.string().trim().max(120).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    collaborationAvailable: z.boolean().optional(),
    visibility: z.enum(["PUBLIC", "FOLLOWERS", "PRIVATE"]).optional(),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid project showcase." });
  try {
    const showcase = await createProjectShowcase(ownerId(req), body.data);
    return res.status(201).json({ success: true, showcase });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to create the project showcase." });
  }
});

router.patch("/showcases/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({
    workspaceId: z.string().uuid().nullable().optional(),
    repositoryId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(10000).nullable().optional(),
    coverImageUrl: z.string().trim().url().max(2048).nullable().optional(),
    screenshots: z.array(z.string().trim().url().max(2048)).max(20).optional(),
    technologies: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
    githubUrl: z.string().trim().url().max(2048).nullable().optional(),
    liveUrl: z.string().trim().url().max(2048).nullable().optional(),
    status: z.enum(["PLANNING", "IN_PROGRESS", "BETA", "LIVE", "ARCHIVED"]).optional(),
    progress: z.number().int().min(0).max(100).optional(),
    category: z.string().trim().max(120).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    collaborationAvailable: z.boolean().optional(),
    visibility: z.enum(["PUBLIC", "FOLLOWERS", "PRIVATE"]).optional(),
  }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid project showcase." });
  try {
    const showcase = await updateProjectShowcase(id.data, ownerId(req), body.data);
    if (!showcase) return res.status(404).json({ success: false, message: "Project showcase not found." });
    return res.json({ success: true, showcase });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to update the project showcase." });
  }
});

router.delete("/showcases/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) return res.status(400).json({ success: false, message: "Invalid project showcase." });
  try {
    const deleted = await deleteProjectShowcase(id.data, ownerId(req));
    if (!deleted) return res.status(404).json({ success: false, message: "Project showcase not found." });
    return res.json({ success: true, deleted: true });
  } catch (error) {
    const response = forbidden(res, error);
    if (response) return response;
    return res.status(500).json({ success: false, message: "Unable to delete the project showcase." });
  }
});

router.get("/discussions", async (req, res) => {
  const query = z.object({
    category: z.string().trim().max(80).optional(),
    search: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid discussion filters." });
  const result = await listDiscussions(query.data.limit, query.data.offset, query.data.category, query.data.search);
  return res.json({ success: true, ...result, limit: query.data.limit, offset: query.data.offset });
});

router.post("/discussions", async (req, res) => {
  const body = z.object({
    title: z.string().trim().min(1).max(180),
    content: z.string().trim().min(1).max(10000),
    category: z.string().trim().min(1).max(80),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid discussion." });
  const discussion = await createDiscussion(ownerId(req), body.data.title, body.data.content, body.data.category, body.data.tags ?? []);
  return res.status(201).json({ success: true, discussion });
});

router.post("/discussions/:id/replies", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ content: z.string().trim().min(1).max(5000), parentId: z.string().uuid().optional() }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid discussion reply." });
  try {
    const reply = await createDiscussionReply(id.data, ownerId(req), body.data.content, body.data.parentId);
    if (!reply) return res.status(404).json({ success: false, message: "Discussion not found." });
    return res.status(201).json({ success: true, reply });
  } catch (error) {
    if (error instanceof Error && error.message === "InvalidParent") return res.status(400).json({ success: false, message: "The reply parent is invalid." });
    return res.status(500).json({ success: false, message: "Unable to create the reply." });
  }
});

router.post("/collaborations", async (req, res) => {
  const body = z.object({
    recipientId: z.string().uuid(),
    showcaseId: z.string().uuid().optional(),
    message: z.string().trim().max(1000).optional(),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid collaboration invitation." });
  try {
    const invitation = await createCollaborationInvitation(ownerId(req), body.data.recipientId, body.data.showcaseId, body.data.message);
    return res.status(201).json({ success: true, invitation });
  } catch (error) {
    if (error instanceof Error && error.message === "CannotInviteSelf") return res.status(400).json({ success: false, message: "You cannot invite yourself." });
    if (error instanceof Error && error.message === "CollaborationUnavailable") return res.status(400).json({ success: false, message: "This project is not open to collaboration." });
    return res.status(500).json({ success: false, message: "Unable to send the collaboration invitation." });
  }
});

router.patch("/collaborations/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ status: z.enum(["ACCEPTED", "DECLINED", "CANCELLED"]) }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid collaboration response." });
  try {
    const invitation = await respondToCollaborationInvitation(id.data, ownerId(req), body.data.status);
    if (!invitation) return res.status(404).json({ success: false, message: "Collaboration invitation not found." });
    return res.json({ success: true, invitation });
  } catch (error) {
    if (error instanceof Error && (error.message === "Forbidden")) return res.status(403).json({ success: false, message: "You cannot respond to this invitation." });
    if (error instanceof Error && error.message === "InvitationNotPending") return res.status(409).json({ success: false, message: "This invitation has already been resolved." });
    return res.status(500).json({ success: false, message: "Unable to update the collaboration invitation." });
  }
});

router.get("/notifications", async (req, res) => {
  const query = paginationSchema.safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid pagination." });
  const result = await listCommunityNotifications(ownerId(req), query.data.limit, query.data.offset);
  return res.json({ success: true, ...result, limit: query.data.limit, offset: query.data.offset });
});

router.post("/notifications/read", async (req, res) => {
  const body = z.object({ notificationId: z.string().uuid().optional() }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid notification." });
  await markCommunityNotificationsRead(ownerId(req), body.data.notificationId);
  return res.json({ success: true, read: true });
});

router.get("/search", async (req, res) => {
  const query = z.object({
    q: z.string().trim().min(1).max(120),
    limit: z.coerce.number().int().min(1).max(30).default(10),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Enter a search term." });
  const result = await searchCommunity(query.data.q, query.data.limit, query.data.offset);
  return res.json({ success: true, ...result, limit: query.data.limit, offset: query.data.offset });
});

router.post("/reports", async (req, res) => {
  const body = z.object({
    targetType: z.enum(["USER", "POST", "COMMENT", "SHOWCASE"]),
    targetId: z.string().uuid(),
    reason: z.string().trim().min(1).max(200),
    details: z.string().trim().max(5000).optional(),
  }).strict().safeParse(req.body);
  if (!body.success) return res.status(400).json({ success: false, message: "Invalid community report." });
  try {
    const report = await reportCommunityContent(ownerId(req), body.data);
    return res.status(201).json({ success: true, report: { id: report.id } });
  } catch (error) {
    if (error instanceof Error && error.message === "CannotReportSelf") return res.status(400).json({ success: false, message: "You cannot report yourself." });
    return res.status(500).json({ success: false, message: "Unable to submit the report." });
  }
});

router.get("/moderation/reports", requireCommunityModerator, async (req, res) => {
  const query = z.object({
    status: z.enum(["OPEN", "REVIEWING", "RESOLVED", "DISMISSED"]).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
  }).safeParse(req.query);
  if (!query.success) return res.status(400).json({ success: false, message: "Invalid moderation filters." });
  const result = await listCommunityReports(query.data.limit, query.data.offset, query.data.status);
  return res.json({ success: true, ...result, limit: query.data.limit, offset: query.data.offset });
});

router.patch("/moderation/reports/:id", requireCommunityModerator, async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({
    status: z.enum(["RESOLVED", "DISMISSED"]),
    resolution: z.string().trim().min(1).max(5000),
  }).strict().safeParse(req.body);
  if (!id.success || !body.success) return res.status(400).json({ success: false, message: "Invalid report resolution." });
  const report = await resolveCommunityReport(id.data, ownerId(req), body.data.status, body.data.resolution);
  if (!report) return res.status(404).json({ success: false, message: "Report not found." });
  await prisma.auditEvent.create({
    data: { actorUserId: ownerId(req), action: "community.report_resolved", outcome: "success", metadata: { reportId: id.data, status: body.data.status }, ipAddress: req.ip?.slice(0, 64) },
  }).catch(() => undefined);
  return res.json({ success: true, report });
});

export default router;
