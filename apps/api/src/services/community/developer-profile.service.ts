import { prisma } from "../../lib/prisma.js";

export interface DeveloperProfileInput {
  username: string;
  displayName?: string | null;
  profileImageUrl?: string | null;
  bio?: string | null;
  developerRole?: string | null;
  skills?: string[];
  languages?: string[];
  frameworks?: string[];
  technologies?: string[];
  experience?: string | null;
  location?: string | null;
  websiteUrl?: string | null;
  githubProfileUrl?: string | null;
  portfolioLinks?: string[];
  featuredProjects?: string[];
  fieldVisibility?: Record<string, boolean>;
  isPublic?: boolean;
}

export async function upsertDeveloperProfile(userId: string, input: DeveloperProfileInput) {
  const profile = await prisma.developerProfile.upsert({
    where: { userId },
    create: {
      userId,
      username: input.username,
      displayName: input.displayName ?? null,
      profileImageUrl: input.profileImageUrl ?? null,
      bio: input.bio ?? null,
      developerRole: input.developerRole ?? null,
      skills: input.skills ?? [],
      languages: input.languages ?? [],
      frameworks: input.frameworks ?? [],
      technologies: input.technologies ?? [],
      experience: input.experience ?? null,
      location: input.location ?? null,
      websiteUrl: input.websiteUrl ?? null,
      githubProfileUrl: input.githubProfileUrl ?? null,
      portfolioLinks: input.portfolioLinks ?? [],
      featuredProjects: input.featuredProjects ?? [],
      fieldVisibility: input.fieldVisibility ?? {},
      isPublic: input.isPublic ?? true,
    },
    update: {
      username: input.username,
      displayName: input.displayName,
      profileImageUrl: input.profileImageUrl,
      bio: input.bio,
      developerRole: input.developerRole,
      skills: input.skills,
      languages: input.languages,
      frameworks: input.frameworks,
      technologies: input.technologies,
      experience: input.experience,
      location: input.location,
      websiteUrl: input.websiteUrl,
      githubProfileUrl: input.githubProfileUrl,
      portfolioLinks: input.portfolioLinks,
      featuredProjects: input.featuredProjects,
      fieldVisibility: input.fieldVisibility,
      isPublic: input.isPublic,
    },
  });
  return profile;
}

export async function getPublicDeveloperProfile(username: string, viewerId?: string) {
  const profile = await prisma.developerProfile.findUnique({
    where: { username },
  });
  if (!profile || (!profile.isPublic && profile.userId !== viewerId)) return null;
  if (viewerId) {
    const blocked = await prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: viewerId, blockedId: profile.userId },
          { blockerId: profile.userId, blockedId: viewerId },
        ],
      },
    });
    if (blocked) return null;
  }
  const visibility = profile.fieldVisibility && typeof profile.fieldVisibility === "object" && !Array.isArray(profile.fieldVisibility)
    ? profile.fieldVisibility as Record<string, unknown>
    : {};
  const fieldVisible = (field: string) => visibility[field] !== false;
  return {
    id: profile.id,
    userId: profile.userId,
    username: profile.username,
    displayName: fieldVisible("displayName") ? profile.displayName : null,
    profileImageUrl: fieldVisible("profileImageUrl") ? profile.profileImageUrl : null,
    bio: fieldVisible("bio") ? profile.bio : null,
    developerRole: fieldVisible("developerRole") ? profile.developerRole : null,
    skills: fieldVisible("skills") ? profile.skills : [],
    languages: fieldVisible("languages") ? profile.languages : [],
    frameworks: fieldVisible("frameworks") ? profile.frameworks : [],
    technologies: fieldVisible("technologies") ? profile.technologies : [],
    experience: fieldVisible("experience") ? profile.experience : null,
    location: fieldVisible("location") ? profile.location : null,
    websiteUrl: fieldVisible("websiteUrl") ? profile.websiteUrl : null,
    githubProfileUrl: fieldVisible("githubProfileUrl") ? profile.githubProfileUrl : null,
    portfolioLinks: fieldVisible("portfolioLinks") ? profile.portfolioLinks : [],
    featuredProjects: fieldVisible("featuredProjects") ? profile.featuredProjects : [],
    isPublic: profile.isPublic,
  };
}
