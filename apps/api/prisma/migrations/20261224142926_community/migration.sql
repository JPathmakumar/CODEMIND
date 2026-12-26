-- Proposed additive CODEMIND Community migration.
-- NOT APPLIED. Existing tables and rows are not modified or deleted.

CREATE TYPE "CommunityPostType" AS ENUM (
  'UPDATE', 'PROJECT', 'ACHIEVEMENT', 'ARTICLE', 'TUTORIAL', 'QUESTION'
);
CREATE TYPE "CommunityVisibility" AS ENUM ('PUBLIC', 'FOLLOWERS', 'PRIVATE');
CREATE TYPE "ShowcaseStatus" AS ENUM (
  'PLANNING', 'IN_PROGRESS', 'BETA', 'LIVE', 'ARCHIVED'
);
CREATE TYPE "CollaborationStatus" AS ENUM (
  'PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED'
);
CREATE TYPE "CommunityNotificationType" AS ENUM (
  'FOLLOW', 'LIKE', 'COMMENT', 'REPLY', 'PROJECT_UPDATE',
  'COLLABORATION_REQUEST', 'MENTION'
);
CREATE TYPE "CommunityReportTarget" AS ENUM ('USER', 'POST', 'COMMENT', 'SHOWCASE');
CREATE TYPE "CommunityReportStatus" AS ENUM ('OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED');

CREATE TABLE "DeveloperProfile" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "displayName" TEXT,
  "profileImageUrl" TEXT,
  "bio" VARCHAR(500),
  "developerRole" VARCHAR(120),
  "skills" JSONB NOT NULL DEFAULT '[]',
  "languages" JSONB NOT NULL DEFAULT '[]',
  "frameworks" JSONB NOT NULL DEFAULT '[]',
  "technologies" JSONB NOT NULL DEFAULT '[]',
  "experience" TEXT,
  "location" VARCHAR(160),
  "websiteUrl" TEXT,
  "githubProfileUrl" TEXT,
  "portfolioLinks" JSONB NOT NULL DEFAULT '[]',
  "featuredProjects" JSONB NOT NULL DEFAULT '[]',
  "fieldVisibility" JSONB NOT NULL DEFAULT '{}',
  "isPublic" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DeveloperProfile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DeveloperFollow" (
  "id" TEXT NOT NULL,
  "followerId" TEXT NOT NULL,
  "followingId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeveloperFollow_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DeveloperFollow_not_self" CHECK ("followerId" <> "followingId")
);

CREATE TABLE "CommunityPost" (
  "id" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "postType" "CommunityPostType" NOT NULL DEFAULT 'UPDATE',
  "title" VARCHAR(160),
  "content" TEXT NOT NULL,
  "mediaUrls" JSONB NOT NULL DEFAULT '[]',
  "projectUrl" TEXT,
  "repositoryId" TEXT,
  "tags" JSONB NOT NULL DEFAULT '[]',
  "visibility" "CommunityVisibility" NOT NULL DEFAULT 'PUBLIC',
  "editedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommunityPost_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CommunityComment" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "parentId" TEXT,
  "content" TEXT NOT NULL,
  "editedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommunityComment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CommunityLike" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunityLike_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProjectShowcase" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "repositoryId" TEXT,
  "title" VARCHAR(160) NOT NULL,
  "description" TEXT,
  "coverImageUrl" TEXT,
  "screenshots" JSONB NOT NULL DEFAULT '[]',
  "technologies" JSONB NOT NULL DEFAULT '[]',
  "githubUrl" TEXT,
  "liveUrl" TEXT,
  "status" "ShowcaseStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "category" VARCHAR(120),
  "tags" JSONB NOT NULL DEFAULT '[]',
  "collaborationAvailable" BOOLEAN NOT NULL DEFAULT FALSE,
  "visibility" "CommunityVisibility" NOT NULL DEFAULT 'PUBLIC',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectShowcase_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectShowcase_progress_check" CHECK ("progress" >= 0 AND "progress" <= 100)
);

CREATE TABLE "CommunityDiscussion" (
  "id" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "title" VARCHAR(180) NOT NULL,
  "content" TEXT NOT NULL,
  "category" VARCHAR(80) NOT NULL,
  "tags" JSONB NOT NULL DEFAULT '[]',
  "editedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommunityDiscussion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CommunityDiscussionReply" (
  "id" TEXT NOT NULL,
  "discussionId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "parentId" TEXT,
  "content" TEXT NOT NULL,
  "editedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommunityDiscussionReply_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CollaborationInvitation" (
  "id" TEXT NOT NULL,
  "requesterId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "showcaseId" TEXT,
  "message" VARCHAR(1000),
  "status" "CollaborationStatus" NOT NULL DEFAULT 'PENDING',
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CollaborationInvitation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CollaborationInvitation_not_self" CHECK ("requesterId" <> "recipientId")
);

CREATE TABLE "CommunityNotification" (
  "id" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "actorId" TEXT,
  "notificationType" "CommunityNotificationType" NOT NULL,
  "entityType" VARCHAR(40) NOT NULL,
  "entityId" TEXT,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunityNotification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UserBlock" (
  "id" TEXT NOT NULL,
  "blockerId" TEXT NOT NULL,
  "blockedId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserBlock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UserBlock_not_self" CHECK ("blockerId" <> "blockedId")
);

CREATE TABLE "CommunityReport" (
  "id" TEXT NOT NULL,
  "reporterId" TEXT NOT NULL,
  "targetType" "CommunityReportTarget" NOT NULL,
  "targetId" TEXT NOT NULL,
  "reason" VARCHAR(200) NOT NULL,
  "details" TEXT,
  "status" "CommunityReportStatus" NOT NULL DEFAULT 'OPEN',
  "reviewedById" TEXT,
  "resolution" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CommunityReport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CommunityShare" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommunityShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeveloperProfile_userId_key" ON "DeveloperProfile"("userId");
CREATE UNIQUE INDEX "DeveloperProfile_username_key" ON "DeveloperProfile"("username");
CREATE INDEX "DeveloperProfile_isPublic_createdAt_idx" ON "DeveloperProfile"("isPublic", "createdAt");
CREATE UNIQUE INDEX "DeveloperFollow_followerId_followingId_key" ON "DeveloperFollow"("followerId", "followingId");
CREATE INDEX "DeveloperFollow_followingId_createdAt_idx" ON "DeveloperFollow"("followingId", "createdAt");
CREATE INDEX "CommunityPost_authorId_createdAt_idx" ON "CommunityPost"("authorId", "createdAt");
CREATE INDEX "CommunityPost_visibility_createdAt_idx" ON "CommunityPost"("visibility", "createdAt");
CREATE INDEX "CommunityPost_repositoryId_createdAt_idx" ON "CommunityPost"("repositoryId", "createdAt");
CREATE INDEX "CommunityComment_postId_createdAt_idx" ON "CommunityComment"("postId", "createdAt");
CREATE INDEX "CommunityComment_parentId_createdAt_idx" ON "CommunityComment"("parentId", "createdAt");
CREATE UNIQUE INDEX "CommunityLike_postId_userId_key" ON "CommunityLike"("postId", "userId");
CREATE INDEX "CommunityLike_userId_createdAt_idx" ON "CommunityLike"("userId", "createdAt");
CREATE UNIQUE INDEX "CommunityShare_postId_userId_key" ON "CommunityShare"("postId", "userId");
CREATE INDEX "ProjectShowcase_ownerId_visibility_createdAt_idx" ON "ProjectShowcase"("ownerId", "visibility", "createdAt");
CREATE INDEX "ProjectShowcase_repositoryId_idx" ON "ProjectShowcase"("repositoryId");
CREATE INDEX "CommunityDiscussion_authorId_createdAt_idx" ON "CommunityDiscussion"("authorId", "createdAt");
CREATE INDEX "CommunityDiscussion_category_createdAt_idx" ON "CommunityDiscussion"("category", "createdAt");
CREATE INDEX "CommunityDiscussionReply_discussionId_createdAt_idx" ON "CommunityDiscussionReply"("discussionId", "createdAt");
CREATE UNIQUE INDEX "CollaborationInvitation_requesterId_recipientId_showcaseId_key"
  ON "CollaborationInvitation"("requesterId", "recipientId", "showcaseId");
CREATE INDEX "CommunityNotification_recipientId_readAt_createdAt_idx" ON "CommunityNotification"("recipientId", "readAt", "createdAt");
CREATE UNIQUE INDEX "UserBlock_blockerId_blockedId_key" ON "UserBlock"("blockerId", "blockedId");
CREATE INDEX "CommunityReport_status_createdAt_idx" ON "CommunityReport"("status", "createdAt");
CREATE INDEX "CommunityReport_targetType_targetId_idx" ON "CommunityReport"("targetType", "targetId");

ALTER TABLE "DeveloperProfile"
  ADD CONSTRAINT "DeveloperProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeveloperFollow"
  ADD CONSTRAINT "DeveloperFollow_followerId_fkey" FOREIGN KEY ("followerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "DeveloperFollow_followingId_fkey" FOREIGN KEY ("followingId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityPost"
  ADD CONSTRAINT "CommunityPost_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityPost_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CommunityComment"
  ADD CONSTRAINT "CommunityComment_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CommunityComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityLike"
  ADD CONSTRAINT "CommunityLike_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityLike_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityShare"
  ADD CONSTRAINT "CommunityShare_postId_fkey" FOREIGN KEY ("postId") REFERENCES "CommunityPost"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityShare_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectShowcase"
  ADD CONSTRAINT "ProjectShowcase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ProjectShowcase_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "IDEWorkspace"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ProjectShowcase_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CommunityDiscussion"
  ADD CONSTRAINT "CommunityDiscussion_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityDiscussionReply"
  ADD CONSTRAINT "CommunityDiscussionReply_discussionId_fkey" FOREIGN KEY ("discussionId") REFERENCES "CommunityDiscussion"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityDiscussionReply_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityDiscussionReply_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CommunityDiscussionReply"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CollaborationInvitation"
  ADD CONSTRAINT "CollaborationInvitation_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CollaborationInvitation_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CollaborationInvitation_showcaseId_fkey" FOREIGN KEY ("showcaseId") REFERENCES "ProjectShowcase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityNotification"
  ADD CONSTRAINT "CommunityNotification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityNotification_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "UserBlock"
  ADD CONSTRAINT "UserBlock_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "UserBlock_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityReport"
  ADD CONSTRAINT "CommunityReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "CommunityReport_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
