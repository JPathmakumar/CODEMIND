import { prisma } from "../../lib/prisma.js";

export interface CreatePostInput {
  postType?: "UPDATE" | "PROJECT" | "ACHIEVEMENT" | "ARTICLE" | "TUTORIAL" | "QUESTION";
  title?: string | null;
  content: string;
  mediaUrls?: string[];
  projectUrl?: string | null;
  repositoryId?: string | null;
  tags?: string[];
  visibility?: "PUBLIC" | "FOLLOWERS" | "PRIVATE";
}

export async function createCommunityPost(authorId: string, input: CreatePostInput) {
  if (input.repositoryId) {
    const repository = await prisma.repository.findFirst({ where: { id: input.repositoryId, ownerId: authorId }, select: { id: true, isPrivate: true } });
    if (!repository) throw new Error("RepositoryNotOwned");
    if (repository.isPrivate && (input.visibility ?? "PUBLIC") === "PUBLIC") throw new Error("PrivateRepository");
  }
  return prisma.communityPost.create({
    data: {
      authorId,
      postType: input.postType ?? "UPDATE",
      title: input.title ?? null,
      content: input.content,
      mediaUrls: input.mediaUrls ?? [],
      projectUrl: input.projectUrl ?? null,
      repositoryId: input.repositoryId ?? null,
      tags: input.tags ?? [],
      visibility: input.visibility ?? "PUBLIC",
    },
  });
}

export async function listCommunityFeed(viewerId: string, limit: number, offset: number) {
  const [blocked, following] = await Promise.all([
    prisma.userBlock.findMany({ where: { OR: [{ blockerId: viewerId }, { blockedId: viewerId }] }, select: { blockerId: true, blockedId: true } }),
    prisma.developerFollow.findMany({ where: { followerId: viewerId }, select: { followingId: true } }),
  ]);
  const hidden = new Set<string>();
  for (const row of blocked) {
    hidden.add(row.blockerId === viewerId ? row.blockedId : row.blockerId);
  }
  const followedIds = following.map((row) => row.followingId);
  const [posts, total] = await Promise.all([
    prisma.communityPost.findMany({
      where: {
        authorId: { notIn: [...hidden] },
        OR: [
          { visibility: "PUBLIC" },
          { visibility: "FOLLOWERS", authorId: { in: followedIds } },
          { visibility: "PRIVATE", authorId: viewerId },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      include: {
        author: { select: { id: true, displayName: true, username: true, developerProfile: { select: { username: true, profileImageUrl: true } } } },
        _count: { select: { comments: true, likes: true, shares: true } },
      },
    }),
    prisma.communityPost.count({
      where: {
        authorId: { notIn: [...hidden] },
        OR: [
          { visibility: "PUBLIC" },
          { visibility: "FOLLOWERS", authorId: { in: followedIds } },
          { visibility: "PRIVATE", authorId: viewerId },
        ],
      },
    }),
  ]);
  const likedPostIds = new Set((await prisma.communityLike.findMany({
    where: { userId: viewerId, postId: { in: posts.map((post) => post.id) } },
    select: { postId: true },
  })).map((row) => row.postId));
  return { posts: posts.map((post) => ({ ...post, likedByViewer: likedPostIds.has(post.id) })), total };
}

export async function updateCommunityPost(postId: string, actorId: string, input: Partial<CreatePostInput>) {
  const post = await prisma.communityPost.findUnique({ where: { id: postId }, select: { authorId: true, repositoryId: true, visibility: true } });
  if (!post) return null;
  if (post.authorId !== actorId) throw new Error("Forbidden");
  if (input.repositoryId) {
    const repository = await prisma.repository.findFirst({ where: { id: input.repositoryId, ownerId: actorId }, select: { id: true, isPrivate: true } });
    if (!repository) throw new Error("RepositoryNotOwned");
    if (repository.isPrivate && (input.visibility ?? "PUBLIC") === "PUBLIC") throw new Error("PrivateRepository");
  }
  if ((input.visibility ?? post.visibility) === "PUBLIC") {
    const repositoryId = input.repositoryId === undefined ? post.repositoryId : input.repositoryId;
    if (repositoryId) {
      const repository = await prisma.repository.findFirst({ where: { id: repositoryId, ownerId: actorId }, select: { isPrivate: true } });
      if (repository?.isPrivate) throw new Error("PrivateRepository");
    }
  }
  return prisma.communityPost.update({
    where: { id: postId },
    data: {
      ...(input.postType ? { postType: input.postType } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.mediaUrls ? { mediaUrls: input.mediaUrls } : {}),
      ...(input.projectUrl !== undefined ? { projectUrl: input.projectUrl } : {}),
      ...(input.repositoryId !== undefined ? { repositoryId: input.repositoryId } : {}),
      ...(input.tags ? { tags: input.tags } : {}),
      ...(input.visibility ? { visibility: input.visibility } : {}),
      editedAt: new Date(),
    },
  });
}

export async function deleteCommunityPost(postId: string, actorId: string) {
  const post = await prisma.communityPost.findUnique({ where: { id: postId }, select: { authorId: true } });
  if (!post) return null;
  if (post.authorId !== actorId) throw new Error("Forbidden");
  await prisma.communityPost.delete({ where: { id: postId } });
  return true;
}

export async function createCommunityComment(postId: string, authorId: string, content: string, parentId?: string) {
  const post = await prisma.communityPost.findUnique({ where: { id: postId }, select: { id: true, authorId: true } });
  if (!post) return null;
  if (parentId) {
    const parent = await prisma.communityComment.findFirst({ where: { id: parentId, postId }, select: { id: true } });
    if (!parent) throw new Error("InvalidParent");
  }
  const comment = await prisma.communityComment.create({ data: { postId, authorId, content, parentId: parentId ?? null } });
  await prisma.communityNotification.create({
    data: {
      recipientId: parentId ? (await prisma.communityComment.findUnique({ where: { id: parentId }, select: { authorId: true } }))?.authorId ?? post.authorId : post.authorId,
      actorId: authorId,
      notificationType: parentId ? "REPLY" : "COMMENT",
      entityType: "post",
      entityId: postId,
    },
  }).catch(() => undefined);
  return comment;
}

export async function updateCommunityComment(commentId: string, actorId: string, content: string) {
  const comment = await prisma.communityComment.findUnique({ where: { id: commentId }, select: { authorId: true } });
  if (!comment) return null;
  if (comment.authorId !== actorId) throw new Error("Forbidden");
  return prisma.communityComment.update({ where: { id: commentId }, data: { content, editedAt: new Date() } });
}

export async function deleteCommunityComment(commentId: string, actorId: string) {
  const comment = await prisma.communityComment.findUnique({ where: { id: commentId }, select: { authorId: true } });
  if (!comment) return null;
  if (comment.authorId !== actorId) throw new Error("Forbidden");
  await prisma.communityComment.delete({ where: { id: commentId } });
  return true;
}

export async function setCommunityLike(postId: string, userId: string, liked: boolean) {
  const post = await prisma.communityPost.findUnique({
    where: { id: postId },
    select: { id: true, authorId: true, visibility: true },
  });
  if (!post) return null;
  if (post.visibility === "PRIVATE" && post.authorId !== userId) return null;
  if (post.visibility === "FOLLOWERS") {
    const follows = await prisma.developerFollow.findUnique({
      where: { followerId_followingId: { followerId: userId, followingId: post.authorId } },
      select: { id: true },
    });
    if (!follows && post.authorId !== userId) return null;
  }
  if (liked) {
    const existing = await prisma.communityLike.findUnique({ where: { postId_userId: { postId, userId } } }).catch(() => null);
    if (!existing) {
      await prisma.communityLike.create({ data: { postId, userId } });
      const post = await prisma.communityPost.findUnique({ where: { id: postId }, select: { authorId: true } });
      if (post) await prisma.communityNotification.create({ data: { recipientId: post.authorId, actorId: userId, notificationType: "LIKE", entityType: "post", entityId: postId } }).catch(() => undefined);
    }
  } else {
    await prisma.communityLike.deleteMany({ where: { postId, userId } });
  }
  return { liked };
}

export async function shareCommunityPost(postId: string, userId: string) {
  const post = await prisma.communityPost.findUnique({ where: { id: postId }, select: { id: true, visibility: true, authorId: true } });
  if (!post || (post.visibility === "PRIVATE" && post.authorId !== userId)) return null;
  await prisma.communityShare.createMany({ data: { postId, userId }, skipDuplicates: true });
  return true;
}
