import { test } from "node:test";
import assert from "node:assert/strict";

test("Community follow and block rules reject self-actions", async () => {
  process.env.DATABASE_URL ||= "postgresql://codemind:codemind@localhost:5432/codemind";
  const { blockDeveloper, followDeveloper } = await import("../src/services/community/community-social.service.js");
  await assert.rejects(() => followDeveloper("same-user", "same-user"), /CannotFollowSelf/);
  await assert.rejects(() => blockDeveloper("same-user", "same-user"), /CannotBlockSelf/);
});

test("Community collaboration invitations reject self-invitations", async () => {
  process.env.DATABASE_URL ||= "postgresql://codemind:codemind@localhost:5432/codemind";
  const { createCollaborationInvitation } = await import("../src/services/community/community-collaboration.service.js");
  await assert.rejects(
    () => createCollaborationInvitation("same-user", "same-user"),
    /CannotInviteSelf/,
  );
});
