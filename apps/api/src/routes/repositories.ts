import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { getRepositoryInfo } from "../services/github.service.js";
import { Octokit } from "octokit";
import { decryptGitHubToken } from "../services/github-oauth.service.js";
import { prisma } from "../lib/prisma.js";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { ownerId } from "../auth.js";
import { repositorySyncManager, repositoryStorageDirectory, type RepositorySyncInput } from "../services/repository-sync.service.js";

const router = Router();

router.get("/github", async (req, res) => {
  try {
    const connection = await prisma.gitHubConnection.findUnique({ where: { userId: ownerId(req) } });
    if (!connection) return res.status(409).json({ success: false, code: "GITHUB_NOT_CONNECTED", message: "Connect your GitHub account in Settings to browse its repositories." });
    const octokit = new Octokit({ auth: decryptGitHubToken(connection) });
    const repositories = await octokit.paginate(octokit.rest.repos.listForAuthenticatedUser, {
      per_page: 100, sort: "updated", direction: "desc", affiliation: "owner,collaborator,organization_member",
    });
    return res.json({ success: true, repositories: repositories.map((repo) => ({
      id: repo.id.toString(), name: repo.name, fullName: repo.full_name, description: repo.description,
      url: repo.html_url, language: repo.language, stars: repo.stargazers_count, forks: repo.forks_count,
      defaultBranch: repo.default_branch, isPrivate: repo.private,
    })) });
  } catch (error) {
    console.error("Failed to list authenticated GitHub repositories:", error);
    return res.status(502).json({ success: false, message: "Unable to retrieve repositories from GitHub." });
  }
});

async function findOwnedGitHubRepository(repositoryId: string, userId: string) {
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

function githubReadError(error: unknown) {
  const status = error && typeof error === "object" && "status" in error && typeof error.status === "number"
    ? error.status
    : 502;
  if (status === 401) return { status: 401, message: "GitHub authorization expired. Reconnect your account." };
  if (status === 403) return { status: 403, message: "GitHub denied access or its API rate limit was reached." };
  if (status === 404) return { status: 404, message: "GitHub repository or branch was not found." };
  return { status: 502, message: "Unable to retrieve repository details from GitHub." };
}

router.get("/:id/branches", async (req, res) => {
  const context = await findOwnedGitHubRepository(req.params.id, ownerId(req));
  if ("error" in context && context.error) return res.status(context.error.status).json({ success: false, message: context.error.message });
  try {
    const octokit = new Octokit(context.token ? { auth: context.token } : {});
    const branches = await octokit.paginate(octokit.rest.repos.listBranches, {
      owner: context.owner,
      repo: context.name,
      per_page: 100,
    });
    return res.json({ success: true, branches: branches.map(({ name, protected: isProtected }) => ({ name, protected: isProtected })) });
  } catch (error) {
    const failure = githubReadError(error);
    if (failure.status === 502) console.error("GitHub branch listing failed:", error);
    return res.status(failure.status).json({ success: false, message: failure.message });
  }
});

router.get("/:id/commits", async (req, res) => {
  const parsedQuery = z.object({ branch: z.string().trim().min(1).max(255) }).safeParse(req.query);
  if (!parsedQuery.success) return res.status(400).json({ success: false, message: "Choose a valid repository branch." });
  const context = await findOwnedGitHubRepository(req.params.id, ownerId(req));
  if ("error" in context && context.error) return res.status(context.error.status).json({ success: false, message: context.error.message });
  try {
    const octokit = new Octokit(context.token ? { auth: context.token } : {});
    const response = await octokit.rest.repos.listCommits({
      owner: context.owner,
      repo: context.name,
      sha: parsedQuery.data.branch,
      per_page: 25,
    });
    return res.json({
      success: true,
      commits: response.data.map(({ sha, html_url, commit }) => ({
        sha,
        url: html_url,
        message: commit.message.split(/\r?\n/, 1)[0].slice(0, 300),
        author: commit.author?.name ?? null,
        date: commit.author?.date ?? null,
      })),
    });
  } catch (error) {
    const failure = githubReadError(error);
    if (failure.status === 502) console.error("GitHub commit listing failed:", error);
    return res.status(failure.status).json({ success: false, message: failure.message });
  }
});

const repositorySchema = z.object({
  url: z.string().url("Please provide a valid URL."),
});

router.post("/import", async (req, res) => {
  const result = repositorySchema.safeParse(req.body);

  if (!result.success) {
    return res.status(400).json({
      success: false,
      message: "Invalid repository URL.",
    });
  }

  const parsedUrl = new URL(result.data.url);

  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== "github.com" ||
    parsedUrl.port ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    return res.status(400).json({
      success: false,
      message: "Only standard GitHub repository URLs are supported.",
    });
  }

  const parts = parsedUrl.pathname.split("/").filter(Boolean);

  if (
    parts.length !== 2 ||
    !/^[a-zA-Z0-9-]+$/.test(parts[0]) ||
    !/^[a-zA-Z0-9._-]+$/.test(parts[1])
  ) {
    return res.status(400).json({
      success: false,
      message: "Please provide a URL in the format https://github.com/owner/repository.",
    });
  }

  const [owner, repository] = parts;
  const cleanRepository = repository.replace(/\.git$/, "");

  if (!cleanRepository) {
    return res.status(400).json({
      success: false,
      message: "Invalid repository name.",
    });
  }

    try {
    const connection = await prisma.gitHubConnection.findUnique({ where: { userId: ownerId(req) } });
    const token = connection ? decryptGitHubToken(connection) : undefined;
    const data = await getRepositoryInfo(owner, cleanRepository, token);
    const repo = data.repository;

    const savedRepository = await prisma.repository.upsert({
      where: {
        ownerId_githubId: { ownerId: ownerId(req), githubId: BigInt(repo.id) },
      },

      create: {
        ownerId: ownerId(req),
        githubId: BigInt(repo.id),
        name: repo.name,
        fullName: repo.fullName,
        description: repo.description,
        url: repo.url,
        language: repo.language,
        stars: repo.stars,
        forks: repo.forks,
        defaultBranch: repo.defaultBranch,
        isPrivate: repo.isPrivate,
      },

      update: {
        name: repo.name,
        fullName: repo.fullName,
        description: repo.description,
        url: repo.url,
        language: repo.language,
        stars: repo.stars,
        forks: repo.forks,
        defaultBranch: repo.defaultBranch,
        isPrivate: repo.isPrivate,
      },
      select: { id: true },
    });
    repositorySyncManager.start({
      repositoryId: savedRepository.id,
      fullName: repo.fullName,
      owner,
      name: cleanRepository,
      branch: repo.defaultBranch,
      isPrivate: repo.isPrivate,
      token,
    });

    return res.json({
      ...data,
      repository: { ...repo, codemindId: savedRepository.id },
      saved: true,
    });

  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unable to import repository.";

    const status =
      message === "GitHub repository not found." ? 404 : 502;

        return res.status(status).json({
      success: false,
      message,
    });
  }
});

router.get("/", async (_req, res) => {
  try {
    const repositories = await prisma.repository.findMany({
      orderBy: {
        createdAt: "desc",
      },
      where: { ownerId: ownerId(_req) },
    });

    return res.json({
      success: true,
      repositories: repositories.map((repo) => ({
        ...repo,
        githubId: repo.githubId.toString(),
      })),
    });
  } catch (error) {
    console.error("Failed to retrieve repositories:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve saved repositories.",
    });
  }
});


router.delete("/:id", async (req, res) => {
  const idResult = z.string().uuid().safeParse(req.params.id);

  if (!idResult.success) {
    return res.status(400).json({
      success: false,
      message: "Invalid repository ID.",
    });
  }

  try {
    const repository = await prisma.repository.findFirst({
      where: { id: idResult.data, ownerId: ownerId(req) },
    });

    if (!repository) {
      return res.status(404).json({
        success: false,
        message: "Repository not found.",
      });
    }

    // Delete the repository record from PostgreSQL.
    await prisma.repository.delete({
      where: {
        id: repository.id,
      },
    });

    // Remove the downloaded source-code directory.
    const storageDirectory = fileURLToPath(repositoryStorageDirectory);

    const destination = path.resolve(
      storageDirectory,
      repository.id
    );
    const syncState = `${destination}.sync.json`;

    let sourceFilesDeleted = true;

    try {
      await fs.rm(destination, {
        recursive: true,
        force: true,
      });
      await fs.rm(syncState, { force: true });
    } catch (error) {
      sourceFilesDeleted = false;
      console.error(
        "Failed to remove repository source files:",
        error
      );
    }

    return res.json({
      success: true,
      message: "Repository deleted successfully.",
      repository: {
        id: repository.id,
        fullName: repository.fullName,
      },
      sourceFilesDeleted,
    });
  } catch (error) {
    console.error("Repository deletion failed:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to delete repository.",
    });
  }
});

type RepositorySyncContext =
  | { response: { status: number; body: { success: false; code?: string; message: string } } }
  | { repository: RepositorySyncInput };

async function findRepositoryForSync(repositoryId: string, userId: string): Promise<RepositorySyncContext> {
  const repository = await prisma.repository.findFirst({
    where: { id: repositoryId, ownerId: userId },
    select: { id: true, fullName: true, defaultBranch: true, isPrivate: true },
  });
  if (!repository) return { response: { status: 404, body: { success: false, message: "Repository not found." } } };
  const parts = repository.fullName.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { response: { status: 409, body: { success: false, message: "Saved repository metadata is invalid." } } };
  }
  const connection = await prisma.gitHubConnection.findUnique({ where: { userId } });
  let token: string | undefined;
  try {
    token = connection ? decryptGitHubToken(connection) : undefined;
  } catch {
    token = undefined;
  }
  return {
    repository: {
      repositoryId: repository.id,
      fullName: repository.fullName,
      owner: parts[0],
      name: parts[1],
      branch: repository.defaultBranch,
      isPrivate: repository.isPrivate,
      token,
    },
  };
}

async function prepareSyncJob(req: Request, res: Response) {
  const idResult = z.string().uuid().safeParse(req.params.id);
  if (!idResult.success) {
    res.status(400).json({ success: false, message: "Invalid repository ID." });
    return null;
  }
  const context = await findRepositoryForSync(idResult.data, ownerId(req));
  if ("response" in context) {
    res.status(context.response.status).json(context.response.body);
    return null;
  }
  return repositorySyncManager.start(context.repository);
}

router.post("/:id/sync", async (req, res) => {
  const job = await prepareSyncJob(req, res);
  if (!job) return;
  res.status(200).set({
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const unsubscribe = job.subscribe((progress) => {
    if (!res.destroyed) res.write(`${JSON.stringify(progress)}\n`);
  });
  res.once("close", unsubscribe);
  await job.outcome;
  unsubscribe();
  if (!res.writableEnded) res.end();
});

router.post("/:id/download", async (req, res) => {
  const job = await prepareSyncJob(req, res);
  if (!job) return;
  const outcome = await job.outcome;
  if (!outcome.success) {
    return res.status(outcome.statusCode).json({
      success: false,
      code: outcome.code,
      message: outcome.message,
    });
  }
  return res.json({
    success: true,
    message: outcome.result.alreadySynchronized ? "Repository is already synchronized." : "Repository source code synchronized successfully.",
    repository: { id: job.progress.repositoryId, fullName: job.progress.repository },
    extraction: outcome.result.extraction,
  });
});


export default router;
