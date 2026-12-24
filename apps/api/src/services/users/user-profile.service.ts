import { prisma } from "../../lib/prisma.js";

export interface UserProfileUpdate {
  displayName: string | null;
  username: string | null;
  avatarUrl: string | null;
  bio: string | null;
}

export async function updateUserProfile(userId: string, profile: UserProfileUpdate) {
  return prisma.user.update({
    where: { id: userId },
    data: profile,
    select: {
      id: true,
      email: true,
      displayName: true,
      username: true,
      avatarUrl: true,
      bio: true,
      emailVerifiedAt: true,
      createdAt: true,
    },
  });
}
