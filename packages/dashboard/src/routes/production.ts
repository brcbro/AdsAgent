import { avatarAllowed } from "../../../pipeline/src/avatar-catalog.js";
import type express from "express";
import { DEFAULT_MUSIC, ProjectMetadata, isVoiceoverFormat, savedSourceClip } from "@ai-ads/core";
import { assertScriptCompliant, buildHookVariants, checkOverlays, correctedCaptions, editedBeats, loadMetadata, saveMetadata } from "@ai-ads/pipeline";
import type { DashboardContext } from "../context.js";
import { asyncHandler } from "../http.js";
import { renderState, restoreCanceledRender, startProduce, stopProduce } from "../render-state.js";
import { editedBy, personOf } from "../team.js";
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
  function prepareRender(req: express.Request, id: string, body: unknown, status: "generating" | "rendering") {
    const existing = loadMetadata(id);
    const merged: Record<string, unknown> = { ...mergeClientMetadata(existing ?? {}, body, id), ...editedBy(req) };
    if (!existing) merged.createdBy = personOf(req);
    // New recordings always use the presenter's HeyGen voice; older projects may still name ElevenLabs.
    if (status === "generating" && merged.avatar) merged.avatar = { ...(merged.avatar as ProjectMetadata["avatar"]), voiceSource: undefined, elevenLabsVoiceId: undefined };
    merged.status = status;
    delete merged.error;
    merged.createdAt ??= new Date().toISOString();
    // The saved start point stays: mergeClientMetadata drops it only when the track changed.
    merged.music = mergeMusic(merged as ProjectMetadata);
    if (!merged.captions) merged.captions = { presetId: "meta-clean", fontSize: 32 };
    return ProjectMetadata.safeParse(merged);
  }

  /** Starts the child; if that throws, the project is not left showing "generating". */
  function start(id: string | string[], opts: Parameters<typeof startProduce>[1]): void {
    try {
      startProduce(id, opts);
    } catch (err) {
      for (const one of Array.isArray(id) ? id : [id]) restoreCanceledRender(one);
      throw err;
    }
  }

  /** Why a project can't be produced from scratch, or null. */
  function cannotProduce(meta: ProjectMetadata): string | null {
    if (meta.imported) return "This is an imported video: it has no presenter or voice to create. Use Update video.";
    if (isVoiceoverFormat(meta)) return "Voice-only videos are no longer made. Choose a presenter.";
    if (!meta.avatar?.heygenAvatarId) return "Select an avatar first";
    if (!avatarAllowed(meta.avatar.heygenAvatarId, meta.avatar.ownership)) {
      return "This presenter is not on the approved shortlist. Choose a shortlisted presenter.";
    }
    if (!meta.scriptDe?.trim()) return "Script is required";
    try { checkOverlays(meta); } catch (err) { return (err as Error).message; }
    return null;
  }

  /**
   * Save form + produce video: the selected HeyGen avatar and voice for the hook, then B-roll, captions and music.
   */
  app.post("/api/projects/:id/send", (req, res) => {
    if (isRendering()) return res.status(409).json({ error: "A render is already in progress" });

    const id = req.params.id;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    // Avatar videos: presenter for the hook, then B-roll for the body (no fixed length or whole-video mode).
    const result = prepareRender(req, id, { ...body, avatarUntil: "hook", fullAvatar: false }, "generating");
    if (!result.success) return res.status(400).json({ error: "Invalid project settings", details: result.error.issues });
    const meta = result.data;
    const problem = cannotProduce(meta);
    if (problem) return res.status(400).json({ error: problem });

    saveMetadata(meta);
    start(meta.id, { shuffleBroll: true });

    res.json({ ok: true, status: "started", id: meta.id });
  });

  /**
   * One video per hook: this project with its own hook (Hook A) plus a variant project per alternative hook,
   * each with the same body and settings. All of them render one after another in a single pipeline run.
   */
  app.post("/api/projects/:id/variants", (req, res) => {
    if (isRendering()) return res.status(409).json({ error: "A render is already in progress" });
    const id = req.params.id;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const result = prepareRender(req, id, { ...body, avatarUntil: "hook", fullAvatar: false }, "generating");
    if (!result.success) return res.status(400).json({ error: "Invalid project settings", details: result.error.issues });
    const parent = result.data;
    const problem = cannotProduce(parent);
    if (problem) return res.status(400).json({ error: problem });
    if (parent.variantOf) return res.status(400).json({ error: "This is already a hook variant; add hooks on the original project" });

    let variants: ProjectMetadata[];
    try {
      variants = buildHookVariants(parent, loadMetadata);
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }
    if (!variants.length) return res.status(400).json({ error: "Add at least one more hook first" });
    const busy = variants.find((v) => { const s = loadMetadata(v.id)?.status; return s === "generating" || s === "rendering"; });
    if (busy) return res.status(409).json({ error: `${busy.variantLabel} is still rendering` });
    // Claims are checked for every script before anything is paid for.
    try {
      for (const meta of [parent, ...variants]) assertScriptCompliant(meta.scriptDe);
    } catch (err) {
      return res.status(400).json({ error: (err as Error).message });
    }

    saveMetadata(parent);
    // A new variant is made by whoever asked for it; one that is made again keeps its maker.
    for (const v of variants) {
      const before = loadMetadata(v.id);
      saveMetadata({ ...v, status: "generating", createdBy: before ? before.createdBy : personOf(req) });
    }
    start([parent.id, ...variants.map((v) => v.id)], { shuffleBroll: true });
    res.json({ ok: true, status: "started", ids: [parent.id, ...variants.map((v) => v.id)] });
  });

  /** Re-render captions/music only — reuses HeyGen clip + B-roll (no new avatar generation). */
  app.post("/api/projects/:id/recaption", (req, res) => {
    if (isRendering()) return res.status(409).json({ error: "A render is already in progress" });

    const result = prepareRender(req, req.params.id, req.body, "rendering");
    if (!result.success) return res.status(400).json({ error: "Invalid project settings", details: result.error.issues });
    const meta = result.data;
    if (!savedSourceClip(meta.id, meta.videoFormat)) {
      return res.status(400).json({
        error: isVoiceoverFormat(meta) ? "No saved voiceover — create the video first" : "No saved source clip — create an avatar video first",
      });
    }
    // A clip removed from the Library or a blocked claim is reported now, not after the render has started.
    try { editedBeats(meta, undefined); correctedCaptions(meta); checkOverlays(meta); } catch (err) { return res.status(400).json({ error: (err as Error).message }); }

    saveMetadata(meta);
    start(meta.id, { skipHeygen: true });

    res.json({ ok: true, status: "recaption", id: meta.id });
  });

  app.get("/api/render-status", (_req, res) => {
    const agent = agentDashboard.active();
    res.json({
      rendering: isRendering(),
      projectId: renderState.activeProjectId ?? agent?.projectId,
      projectIds: renderState.activeProjectIds.length ? renderState.activeProjectIds : undefined,
      source: renderState.rendering ? "editor" : agent ? "agent" : null,
      startedAt: renderState.startedAt,
      lastLine: renderState.lastLine,
    });
  });

  app.post("/api/render/cancel", asyncHandler(async (req, res, next) => {
    const projectId = String(req.body?.projectId ?? renderState.activeProjectId ?? agentDashboard.active()?.projectId ?? "");
    try {
      if (projectId === renderState.activeProjectId || renderState.activeProjectIds.includes(projectId)) await stopProduce();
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
