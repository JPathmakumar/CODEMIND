
import express from "express";
import cors from "cors";
import helmet from "helmet";

import repositoriesRouter from "./routes/repositories.js";
import filesRouter from "./routes/files.js";
import analysisRouter from "./routes/analysis.js";
import assistantRouter from "./routes/assistant.js";

export const app = express();

app.use(helmet());

app.use(
  cors({
    origin: [
      "http://localhost:5173",
      "http://localhost:5174",
    ],
  })
);

app.use(express.json({ limit: "1mb" }));

app.use("/api/repositories", repositoriesRouter);
app.use("/api/files", filesRouter);
app.use("/api/analysis", analysisRouter);
app.use("/api/assistant", assistantRouter);

app.get("/api/health", (_req, res) => {
  res.json({
    success: true,
    application: "CODEMIND",
    status: "operational",
  });
});
