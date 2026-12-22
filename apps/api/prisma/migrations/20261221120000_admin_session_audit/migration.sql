CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'ADMIN', 'MODERATOR', 'USER');
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

ALTER TABLE "User"
    ADD COLUMN "role" "UserRole" NOT NULL DEFAULT 'USER',
    ADD COLUMN "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE';

ALTER TABLE "Session"
    ADD COLUMN "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "deviceLabel" TEXT,
    ADD COLUMN "userAgent" VARCHAR(512),
    ADD COLUMN "ipAddress" VARCHAR(64),
    ADD COLUMN "revokedAt" TIMESTAMP(3);

ALTER TABLE "IDEWorkspace" ALTER COLUMN "updatedAt" DROP DEFAULT;

CREATE INDEX "Session_revokedAt_lastActivityAt_expiresAt_idx"
    ON "Session"("revokedAt", "lastActivityAt", "expiresAt");

ALTER TYPE "EmailTokenPurpose" ADD VALUE 'CHANGE_EMAIL';
ALTER TABLE "EmailToken" ADD COLUMN "targetEmail" TEXT;

CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "actorUserId" TEXT,
    "targetUserId" TEXT,
    "action" VARCHAR(80) NOT NULL,
    "outcome" VARCHAR(24) NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ipAddress" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AuditEvent_createdAt_idx" ON "AuditEvent"("createdAt");
CREATE INDEX "AuditEvent_actorUserId_createdAt_idx" ON "AuditEvent"("actorUserId", "createdAt");
CREATE INDEX "AuditEvent_targetUserId_createdAt_idx" ON "AuditEvent"("targetUserId", "createdAt");

CREATE FUNCTION prevent_audit_event_mutation() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        -- Foreign-key cleanup may anonymize deleted users, but no event details
        -- or attribution to another user may be changed.
        IF (NEW."actorUserId" IS NULL OR NEW."actorUserId" IS NOT DISTINCT FROM OLD."actorUserId")
           AND (NEW."targetUserId" IS NULL OR NEW."targetUserId" IS NOT DISTINCT FROM OLD."targetUserId")
           AND (to_jsonb(NEW) - 'actorUserId' - 'targetUserId')
               = (to_jsonb(OLD) - 'actorUserId' - 'targetUserId') THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'AuditEvent records are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditEvent_append_only"
    BEFORE UPDATE OR DELETE ON "AuditEvent"
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_mutation();

ALTER TABLE "AuditEvent"
    ADD CONSTRAINT "AuditEvent_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "AuditEvent_targetUserId_fkey"
    FOREIGN KEY ("targetUserId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "AIRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "provider" VARCHAR(40) NOT NULL,
    "model" VARCHAR(120) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "responseTimeMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AIRequest_createdAt_idx" ON "AIRequest"("createdAt");
CREATE INDEX "AIRequest_userId_createdAt_idx" ON "AIRequest"("userId", "createdAt");
CREATE INDEX "AIRequest_provider_model_createdAt_idx" ON "AIRequest"("provider", "model", "createdAt");

ALTER TABLE "AIRequest"
    ADD CONSTRAINT "AIRequest_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
