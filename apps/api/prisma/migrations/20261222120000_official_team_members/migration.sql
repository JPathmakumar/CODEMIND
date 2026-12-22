CREATE TYPE "TeamRole" AS ENUM ('OWNER', 'ADMIN', 'DEVELOPER', 'MODERATOR', 'TEAM_MEMBER');
CREATE TYPE "TeamMembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REMOVED');
CREATE TYPE "TeamInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'REPLACED', 'EXPIRED');

CREATE TABLE "TeamMembership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" "TeamRole" NOT NULL,
    "status" "TeamMembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TeamMembership_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeamInvitation" (
    "id" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "TeamRole" NOT NULL,
    "status" "TeamInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "pendingEmail" TEXT,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdByUserId" TEXT,
    "acceptedByUserId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TeamInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TeamMembership_userId_key" ON "TeamMembership"("userId");
CREATE INDEX "TeamMembership_role_status_idx" ON "TeamMembership"("role", "status");
CREATE INDEX "TeamMembership_status_joinedAt_idx" ON "TeamMembership"("status", "joinedAt");
CREATE UNIQUE INDEX "TeamInvitation_codeHash_key" ON "TeamInvitation"("codeHash");
CREATE UNIQUE INDEX "TeamInvitation_pendingEmail_key" ON "TeamInvitation"("pendingEmail");
CREATE INDEX "TeamInvitation_email_status_expiresAt_idx" ON "TeamInvitation"("email", "status", "expiresAt");
CREATE INDEX "TeamInvitation_status_createdAt_idx" ON "TeamInvitation"("status", "createdAt");
CREATE INDEX "TeamInvitation_createdByUserId_createdAt_idx" ON "TeamInvitation"("createdByUserId", "createdAt");

ALTER TABLE "TeamMembership"
    ADD CONSTRAINT "TeamMembership_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TeamInvitation"
    ADD CONSTRAINT "TeamInvitation_createdByUserId_fkey"
    FOREIGN KEY ("createdByUserId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "TeamInvitation_acceptedByUserId_fkey"
    FOREIGN KEY ("acceptedByUserId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

-- Invitation codes are never retained in plaintext. Keep their lookup hashes
-- private to the API even if a database export is exposed.
REVOKE ALL ON TABLE "TeamInvitation" FROM PUBLIC;
