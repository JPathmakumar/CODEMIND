import { prisma } from "../../lib/prisma.js";

export async function searchCommunity(query: string, limit: number, offset: number) {
  const [profiles, showcases, posts, discussions] = await Promise.all([
    prisma.developerProfile.findMany({
      where: { isPublic: true, OR: [{ username: { contains: query, mode: "insensitive" } }, { displayName: { contains: query, mode: "insensitive" } }, { developerRole: { contains: query, mode: "insensitive" } }] },
      take: limit,
      skip: offset,
    }),
    prisma.projectShowcase.findMany({
      where: { visibility: "PUBLIC", OR: [{ title: { contains: query, mode: "insensitive" } }, { description: { contains: query, mode: "insensitive" } }, { category: { contains: query, mode: "insensitive" } }] },
      take: limit,
      skip: offset,
    }),
    prisma.communityPost.findMany({
      where: { visibility: "PUBLIC", OR: [{ title: { contains: query, mode: "insensitive" } }, { content: { contains: query, mode: "insensitive" } }] },
      take: limit,
      skip: offset,
    }),
    prisma.communityDiscussion.findMany({
      where: { OR: [{ title: { contains: query, mode: "insensitive" } }, { content: { contains: query, mode: "insensitive" } }, { category: { contains: query, mode: "insensitive" } }] },
      take: limit,
      skip: offset,
    }),
  ]);
  return { profiles, showcases, posts, discussions };
}
