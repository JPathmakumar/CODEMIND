
import express from "express";
import cors from "cors";
import helmet from "helmet";

import repositoriesRouter from "./routes/repositories.js";
import filesRouter from "./routes/files.js";
import analysisRouter from "./routes/analysis.js";
import assistantRouter from "./routes/assistant.js";
import authRouter from "./routes/auth.js";
import adminRouter from "./routes/admin.js";
import teamRouter from "./routes/team.js";
import ideWorkspacesRouter from "./routes/ide-workspaces.js";
import ideExecutionRouter from "./routes/ide-execution.js";
import ideGitHubRouter from "./routes/ide-github.js";
import netlifyRouter from "./routes/netlify.js";
import ideAgentsRouter from "./routes/ide-agents.js";
import settingsRouter from "./routes/settings.js";
import { authenticate, requireAuth } from "./auth.js";
import { createAllowedOrigins } from "./utils/allowed-origins.js";
import { prisma } from "./lib/prisma.js";
import { databaseConnectionErrorCode } from "./utils/database-connection-error.js";

export const app = express();

app.use(helmet());

const allowedOrigins = createAllowedOrigins();

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin.replace(/\/$/, ""))) return callback(null, origin ?? false);
    return callback(new Error("Origin is not allowed by CORS."));
  },
  credentials: true,
}));

app.use(express.json({ limit: "1mb" }));

app.use("/api", (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (origin && !allowedOrigins.has(origin.replace(/\/$/, ""))) return res.status(403).json({ success: false, message: "Request origin is not allowed." });
  if (process.env.NODE_ENV === "production" && !origin) return res.status(403).json({ success: false, message: "A trusted request origin is required." });
  return next();
});

app.use("/api", authenticate);
app.use("/api/auth", authRouter);
app.use("/api/team", teamRouter);
app.use("/api/admin", requireAuth, adminRouter);
app.use("/api/settings", requireAuth, settingsRouter);
app.use("/api/repositories", requireAuth, repositoriesRouter);
app.use("/api/files", requireAuth, filesRouter);
app.use("/api/analysis", requireAuth, analysisRouter);
app.use("/api/assistant", requireAuth, assistantRouter);
app.use("/api/ide/workspaces", requireAuth, ideWorkspacesRouter);
app.use("/api/ide/execution", requireAuth, ideExecutionRouter);
app.use("/api/ide/github", requireAuth, ideGitHubRouter);
app.use("/api/ide/netlify", requireAuth, netlifyRouter);
app.use("/api/ide/agents", requireAuth, ideAgentsRouter);

app.get("/api/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({
      success: true,
      application: "CODEMIND",
      status: "operational",
      dependencies: { database: "connected" },
    });
  } catch (error) {
    console.error("API database health check failed.", {
      code: databaseConnectionErrorCode(error) ?? "DATABASE_QUERY_FAILED",
    });
    return res.status(503).json({
      success: false,
      application: "CODEMIND",
      status: "degraded",
      dependencies: { database: "unavailable" },
    });
  }
});
