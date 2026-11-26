import fs from "node:fs";
import path from "node:path";
import type express from "express";
import { REPO_ROOT } from "@ai-ads/core";

const LEARNING_FILE = path.join(REPO_ROOT, "data", "learning.jsonl");

/** Download events appended to the learning log. */
export function registerLearningRoutes(app: express.Express): void {
  app.post("/api/projects/:id/download", (req, res) => {
    const entry = {
      ...(req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {}),
      type: "download",
      projectId: req.params.id,
      timestamp: new Date().toISOString(),
    };
    try {
      fs.appendFileSync(LEARNING_FILE, JSON.stringify(entry) + "\n");
    } catch (err) {
      return res.status(500).json({ error: `Could not record the download: ${err instanceof Error ? err.message : String(err)}` });
    }
    res.json({ ok: true });
  });
}
