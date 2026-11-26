import type express from "express";
import { DEFAULT_MUSIC, ProjectMetadata, savedAvatarClip } from "@ai-ads/core";
import { loadMetadata, saveMetadata } from "@ai-ads/pipeline";
import type { DashboardContext } from "../context.js";
import { asyncHandler } from "../http.js";
import { renderState, restoreCanceledRender, startProduce, stopProduce } from "../render-state.js";
import { mergeClientMetadata } from "./projects.js";

function mergeMusic(meta: ProjectMetadata): NonNullable<ProjectMetadata["music"]> {
  return {
    ...DEFAULT_MUSIC,
    ...meta.music,
    enabled: meta.music?.enabled !== false,
    volume: meta.music?.volume ?? 0.25,
    file: meta.music?.file ?? DEFAULT_MUSIC.file,
  };
}

/** Manual render, preview and cancel endpoints. Only one pipeline child runs at a time. */
export function registerProductionRoutes(app: express.Express, ctx: DashboardContext): void {
  const { isRendering, agent: agentDashboard } = ctx;

  /**
   * The editor's form laid over the saved project (pipeline-owned fields such as status, error and
   * outputFile keep their on-disk values; a partial body never wipes the script or the presenter),
   * then validated. A project known only by its folder starts from an empty record.
   */
  function prepareRender(id: string, body: unknown, status: "generating" | "rendering") {
    const existing = loadMetadata(id);
    const merged = mergeClientMetadata(existing ?? {}, body, id);
    merged.status = status;
    delete merged.error;
    merged.createdAt ??= new Date().toISOString();
    const music = mergeMusic(merged as ProjectMetadata);
    delete music.startOffsetMs;
    merged.music = music;
    if (!merged.captions) merged.captions = { presetId: "meta-clean", fontSize: 32 };
    return ProjectMetadata.safeParse(merged);
  }

  /** Starts the child; if that throws, the project is not left showing "generating". */
  function start(id: string, opts: Parameters<typeof startProduce>[1]): void {
    try {
      startProduce(id, opts);
    } catch (err) {
      restoreCanceledRender(id);
      throw err;
    }
  }

  /** Save form + produce video with the selected HeyGen avatar and voice, then B-roll, captions and music. */
  app.post("/api/projects/:id/send", (req, res) => {
    if (isRendering()) return res.status(409).json({ error: "A render is already in progress" });

    const id = req.params.id;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    // Avatar videos: presenter for the hook, then B-roll for the body (no fixed length or whole-video mode).
    const result = prepareRender(id, { ...body, avatarUntil: "hook", fullAvatar: false }, "generating");
    if (!result.success) return res.status(400).json({ error: "Invalid project settings", details: result.error.issues });
    const meta = result.data;
    if (!meta.avatar?.heygenAvatarId) {
      return res.status(400).json({ error: "Select an avatar first" });
    }
    if (!meta.scriptDe?.trim()) {
      return res.status(400).json({ error: "Script is required" });
    }

    saveMetadata(meta);
    start(meta.id, { shuffleBroll: true });

    res.json({ ok: true, status: "started", id: meta.id });
  });

  /** Re-render captions/music only — reuses HeyGen clip + B-roll (no new avatar generation). */
  app.post("/api/projects/:id/recaption", (req, res) => {
    if (isRendering()) return res.status(409).json({ error: "A render is already in progress" });

    if (!savedAvatarClip(req.params.id)) {
      return res.status(400).json({
        error: "No saved source clip — create an avatar video first",
      });
    }

    const result = prepareRender(req.params.id, req.body, "rendering");
    if (!result.success) return res.status(400).json({ error: "Invalid project settings", details: result.error.issues });
    const meta = result.data;

    saveMetadata(meta);
    start(meta.id, { skipHeygen: true });

    res.json({ ok: true, status: "recaption", id: meta.id });
  });

  app.get("/api/render-status", (_req, res) => {
    const agent = agentDashboard.active();
    res.json({
      rendering: isRendering(),
      projectId: renderState.activeProjectId ?? agent?.projectId,
      source: renderState.rendering ? "editor" : agent ? "agent" : null,
      startedAt: renderState.startedAt,
      lastLine: renderState.lastLine,
    });
  });

  app.post("/api/render/cancel", asyncHandler(async (req, res, next) => {
    const projectId = String(req.body?.projectId ?? renderState.activeProjectId ?? agentDashboard.active()?.projectId ?? "");
    try {
      if (projectId === renderState.activeProjectId) await stopProduce();
      else if (projectId === agentDashboard.active()?.projectId) await agentDashboard.cancelProject(projectId);
      else if (!isRendering() && /^[A-Za-z0-9_-]+$/.test(projectId)) {
        const meta = loadMetadata(projectId);
        if (meta?.status === "generating" || meta?.status === "rendering") restoreCanceledRender(projectId);
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  }));

  app.post("/api/projects/:id/render", (req, res) => {
    if (isRendering()) return res.status(409).json({ error: "Render already in progress" });
    const meta = loadMetadata(req.params.id);
    if (!meta) return res.status(404).json({ error: "Not found" });

    meta.status = "generating";
    delete meta.error;
    saveMetadata(meta);
    // Started before answering, so a failure reaches the client (and the error middleware) instead of crashing the server.
    start(meta.id, {
      skipHeygen: !!req.body?.skipHeygen,
      shuffleBroll: !!req.body?.shuffleBroll,
    });
    res.json({ ok: true, status: "started" });
  });
}
