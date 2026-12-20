ALTER TABLE "User"
    ADD COLUMN "displayName" TEXT,
    ADD COLUMN "username" TEXT,
    ADD COLUMN "avatarUrl" TEXT,
    ADD COLUMN "bio" VARCHAR(500);

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

CREATE TABLE "AccountSettings" (
    "userId" TEXT NOT NULL,
    "preferences" JSONB NOT NULL DEFAULT '{}',
    "aiProvider" TEXT NOT NULL DEFAULT 'ollama',
    "aiModel" TEXT,
    "geminiApiKeyCiphertext" TEXT,
    "geminiApiKeyIv" TEXT,
    "geminiApiKeyAuthTag" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AccountSettings_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "AccountSettings"
    ADD CONSTRAINT "AccountSettings_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
