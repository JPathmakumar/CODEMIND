import { Octokit } from "octokit";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { decryptGitHubToken } from "./github-oauth.service.js";

export async function listAuthenticatedGitHubRepositories(userId: string) {
  const connection = await prisma.gitHubConnection.findUnique({ where: { userId } });
  if (!connection) return null;
  const octokit = new Octokit({ auth: decryptGitHubToken(connection) });
  const repositories = await octokit.paginate(octokit.rest.repos.listForAuthenticatedUser, {
    per_page: 100,
    sort: "updated",
    direction: "desc",
    affiliation: "owner,collaborator,organization_member",
  });
  return repositories.map((repo) => ({
    id: repo.id.toString(),
    name: repo.name,
    fullName: repo.full_name,
    description: repo.description,
    url: repo.html_url,
    language: repo.language,
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    defaultBranch: repo.default_branch,
    isPrivate: repo.private,
  }));
}

export async function getOwnedGitHubRepositoryContext(repositoryId: string, userId: string) {
  const parsed = z.string().uuid().safeParse(repositoryId);
  if (!parsed.success) return { error: { status: 400, message: "Repository ID is invalid." } } as const;
  const repository = await prisma.repository.findFirst({
    where: { id: parsed.data, ownerId: userId },
    select: { id: true, fullName: true, isPrivate: true },
  });
  if (!repository) return { error: { status: 404, message: "Repository not found." } } as const;
  const [owner, name] = repository.fullName.split("/");
  if (!owner || !name) return { error: { status: 409, message: "Saved repository metadata is invalid." } } as const;
  const connection = await prisma.gitHubConnection.findUnique({ where: { userId } });
  let token: string | undefined;
  try {
    token = connection ? decryptGitHubToken(connection) : undefined;
  } catch {
    return { error: { status: 409, message: "GitHub authorization could not be decrypted. Reconnect your account." } } as const;
  }
  if (repository.isPrivate && !token) {
    return { error: { status: 409, message: "Reconnect GitHub with access to this private repository." } } as const;
  }
  return { repository, owner, name, token } as const;
}

export function mapGitHubReadError(error: unknown) {
  const status = error && typeof error === "object" && "status" in error && typeof error.status === "number"
    ? error.status
    : 502;
  if (status === 401) return { status: 401, message: "GitHub authorization expired. Reconnect your account." };
  if (status === 403) return { status: 403, message: "GitHub denied access or its API rate limit was reached." };
  if (status === 404) return { status: 404, message: "GitHub repository or branch was not found." };
  return { status: 502, message: "Unable to retrieve repository details from GitHub." };
}
