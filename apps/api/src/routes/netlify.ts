import { createHash } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { ownerId } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { decryptGitHubToken, encryptGitHubToken } from "../services/github/github-oauth.service.js";
import { getOwnedWorkspace, prepareWorkspaceSandbox } from "../services/sandbox/sandbox-execution.service.js";

const router = Router();
const apiBase = "https://api.netlify.com/api/v1";
const connectionSchema = z.object({ token: z.string().trim().min(20).max(500), siteId: z.string().trim().min(1).max(200) }).strict();
const deploySchema = z.object({ buildCommand: z.string().trim().min(1).max(1000).default("npm run build"), outputDirectory: z.string().trim().min(1).max(200).default("dist") }).strict();
const safeRelativePath = (value: string) => Boolean(value) && !value.includes("\\") && !value.includes("\0") && !value.startsWith("/") && value.split("/").every((part) => part && part !== "." && part !== "..");
const secretPath = (value: string) => value.split("/").some((part) => /^\.env(?:\.|$)/i.test(part) || [".npmrc", ".netrc", ".git-credentials"].includes(part.toLowerCase()));

async function netlifyRequest(token: string, path: string, init?: RequestInit) {
  return fetch(`${apiBase}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    signal: AbortSignal.timeout(20_000),
  });
}

router.get("/connection", async (req, res) => {
  const connection = await prisma.netlifyConnection.findUnique({ where: { userId: ownerId(req) }, select: { siteId: true, siteName: true, siteUrl: true, updatedAt: true } });
  return res.json({ success: true, connection });
});

router.put("/connection", async (req, res) => {
  const parsed = connectionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, message: "Netlify connection details are invalid." });
  try {
    const response = await netlifyRequest(parsed.data.token, `/sites/${encodeURIComponent(parsed.data.siteId)}`);
    if (!response.ok) return res.status(422).json({ success: false, message: "Netlify could not verify this token and site ID." });
    const site = await response.json() as { id?: string; name?: string; url?: string; ssl_url?: string };
    const siteUrl = site.ssl_url ?? site.url;
    if (site.id !== parsed.data.siteId || !site.name || !siteUrl || !siteUrl.startsWith("https://")) return res.status(422).json({ success: false, message: "The Netlify API returned invalid site details." });
    const encrypted = encryptGitHubToken(parsed.data.token);
    const connection = await prisma.netlifyConnection.upsert({
      where: { userId: ownerId(req) },
      create: { userId: ownerId(req), siteId: site.id, siteName: site.name, siteUrl, accessTokenCiphertext: encrypted.accessTokenCiphertext, accessTokenIv: encrypted.accessTokenIv, accessTokenAuthTag: encrypted.accessTokenAuthTag },
      update: { siteId: site.id, siteName: site.name, siteUrl, accessTokenCiphertext: encrypted.accessTokenCiphertext, accessTokenIv: encrypted.accessTokenIv, accessTokenAuthTag: encrypted.accessTokenAuthTag },
      select: { siteId: true, siteName: true, siteUrl: true, updatedAt: true },
    });
    return res.json({ success: true, connection });
  } catch {
    return res.status(502).json({ success: false, message: "Netlify could not be reached to verify the connection." });
  }
});

router.delete("/connection", async (req, res) => {
  await prisma.netlifyConnection.deleteMany({ where: { userId: ownerId(req) } });
  return res.json({ success: true, disconnected: true });
});

router.post("/workspaces/:id/deploy", async (req, res) => {
  const parsed = deploySchema.safeParse(req.body);
  if (!parsed.success || !safeRelativePath(parsed.data.outputDirectory)) return res.status(400).json({ success: false, message: "Deploy build details are invalid." });
  const userId = ownerId(req);
  const workspace = await getOwnedWorkspace(userId, req.params.id);
  if (!workspace || !workspace.repositoryId) return res.status(404).json({ success: false, message: "Repository workspace not found." });
  const connection = await prisma.netlifyConnection.findUnique({ where: { userId } });
  if (!connection) return res.status(409).json({ success: false, message: "Connect a Netlify site before deploying." });
  try {
    const sandbox = await prepareWorkspaceSandbox(workspace);
    const build = await sandbox.runCommand({ cmd: "bash", args: ["-lc", parsed.data.buildCommand], cwd: "/vercel/sandbox", timeoutMs: 10 * 60 * 1000 });
    if (build.exitCode !== 0) return res.status(422).json({ success: false, message: `Build failed with exit code ${build.exitCode}. Check the sandbox terminal for compiler output.` });
    const listing = await sandbox.runCommand({ cmd: "find", args: [parsed.data.outputDirectory, "-type", "f", "-print"], cwd: "/vercel/sandbox", timeoutMs: 60_000 });
    if (listing.exitCode !== 0) return res.status(422).json({ success: false, message: `Build output directory '${parsed.data.outputDirectory}' was not found.` });
    const paths = (await listing.stdout()).split(/\r?\n/).map((value) => value.trim()).filter((value) => value && safeRelativePath(value) && !secretPath(value));
    if (!paths.length || paths.length > 10_000) return res.status(422).json({ success: false, message: "Build output must contain between 1 and 10,000 safe files." });
    const files = new Map<string, Buffer>();
    let totalBytes = 0;
    for (const path of paths) {
      const content = await sandbox.readFileToBuffer({ path, cwd: "/vercel/sandbox" });
      if (!content) continue;
      totalBytes += content.byteLength;
      if (content.byteLength > 20 * 1024 * 1024 || totalBytes > 100 * 1024 * 1024) return res.status(413).json({ success: false, message: "Build output exceeds the 100 MB deploy limit." });
      files.set(path, content);
    }
    if (!files.size) return res.status(422).json({ success: false, message: "No deployable files were found." });
    const digests: Record<string, string> = {};
    const pathByDigest = new Map<string, string>();
    for (const [path, content] of files) {
      const digest = createHash("sha1").update(content).digest("hex");
      const deployPath = `/${path.slice(parsed.data.outputDirectory.length).replace(/^\//, "")}`;
      if (/[?#]/.test(deployPath)) return res.status(422).json({ success: false, message: "Netlify deploy paths cannot contain query or fragment characters." });
      digests[deployPath] = digest;
      pathByDigest.set(digest, path);
    }
    const token = decryptGitHubToken(connection);
    const created = await netlifyRequest(token, `/sites/${encodeURIComponent(connection.siteId)}/deploys`, { method: "POST", body: JSON.stringify({ async: true, files: digests }) });
    if (!created.ok) return res.status(502).json({ success: false, message: "Netlify rejected the deploy manifest." });
    const deploy = await created.json() as { id?: string; required?: string[]; state?: string; deploy_url?: string; url?: string; ssl_url?: string };
    if (!deploy.id) return res.status(502).json({ success: false, message: "Netlify did not return a deploy ID." });
    for (const digest of deploy.required ?? []) {
      const path = pathByDigest.get(digest);
      if (!path) continue;
      const encodedPath = digests && Object.keys(digests).find((key) => digests[key] === digest);
      if (!encodedPath) continue;
      const uploadUrl = `${apiBase}/deploys/${encodeURIComponent(deploy.id)}/files${encodedPath.split("/").map(encodeURIComponent).join("/")}`;
      const uploaded = await fetch(uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" }, body: new Uint8Array(files.get(path)!) as BodyInit, signal: AbortSignal.timeout(30_000) });
      if (!uploaded.ok) return res.status(502).json({ success: false, message: `Netlify could not upload ${path}.` });
    }
    const finalUrl = deploy.ssl_url ?? deploy.deploy_url ?? deploy.url ?? connection.siteUrl;
    return res.json({ success: true, deploy: { id: deploy.id, state: deploy.state ?? "uploading", url: finalUrl } });
  } catch (error) {
    console.error("Netlify deploy failed:", error);
    return res.status(502).json({ success: false, message: error instanceof Error ? error.message : "Netlify deploy failed." });
  }
});

export default router;
