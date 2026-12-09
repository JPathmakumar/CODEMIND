CREATE TABLE "IDEWorkspace" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "repositoryId" TEXT,
    "name" TEXT NOT NULL DEFAULT 'Untitled workspace',
    "layout" JSONB NOT NULL DEFAULT '{}',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "files" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    CONSTRAINT "IDEWorkspace_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IDEWorkspace_ownerId_archivedAt_updatedAt_idx"
    ON "IDEWorkspace"("ownerId", "archivedAt", "updatedAt");
CREATE INDEX "IDEWorkspace_repositoryId_idx"
    ON "IDEWorkspace"("repositoryId");

ALTER TABLE "IDEWorkspace"
    ADD CONSTRAINT "IDEWorkspace_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IDEWorkspace"
    ADD CONSTRAINT "IDEWorkspace_repositoryId_fkey"
    FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
