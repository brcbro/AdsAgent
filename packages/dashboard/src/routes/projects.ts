import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import type express from "express";
import { cachedAvatars } from "../../../pipeline/src/avatar-catalog.js";
import {
  ADS_DIR, CAPTION_PRESETS, DATA_DIR, DEFAULT_MUSIC, MOTION_PRESETS, REPO_ROOT, SESSION_VIDEO_DIR, ProjectMetadata, captionExport, type WordTimestamp,
  adCode, exportBaseName, isApproved, savedAvatarClip, savedSourceClip,
} from "@ai-ads/core";
import {
  approvedExportName, config, importedWords, listProjects, listRenderVersions, loadMetadata, publishApproved, publishToVideoFolder, renderVersionFile,
  saveMetadata, withdrawApproved,
} from "@ai-ads/pipeline";
import { editedBy, loginName, personOf } from "../team.js";

const DEFAULT_SCRIPT =
  "Trading ohne System ist wie Fahren ohne Lenkrad — irgendwann crasht es. In unserem Training lernst du Schritt für Schritt, wie echte Profis denken und handeln. Klare Regeln, Risikomanagement, diszipliniertes Handeln. Kein Hype — nur Methodik, die funktioniert. Melde dich an und starte heute mit Struktur statt Bauchgefühl.";

export const PROJECT_ID = /^[A-Za-z0-9_-]+$/;
/** Fields the pipeline owns; editor saves never overwrite them. */
export const SERVER_FIELDS = ["status", "error", "outputFile", "createdAt", "approval", "renderedAt", "renderedWith", "imported", "createdBy", "lastEdit"] as const;

/**
 * A client edit laid over the saved project: the URL decides the id and pipeline-owned fields keep
 * their on-disk values. The caller validates the result with ProjectMetadata.safeParse.
 */
export function mergeClientMetadata(existing: Partial<ProjectMetadata>, body: unknown, id: string): Record<string, unknown> {
  const edits = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const merged: Record<string, unknown> = { ...existing, ...edits, id };
  // The editor sends null for a setting that was cleared (JSON has no "undefined").
  for (const key of Object.keys(edits)) if (edits[key] === null) delete merged[key];
  for (const field of SERVER_FIELDS) {
    if (existing[field] === undefined) delete merged[field];
    else merged[field] = existing[field];
  }
  merged.updatedAt = new Date().toISOString();
  if (!merged.music) merged.music = { ...DEFAULT_MUSIC };
  // The start point belongs to one track: a new track gets its own (chosen by the renderer).
  const music = merged.music as ProjectMetadata["music"];
  if (music?.startOffsetMs !== undefined && existing.music?.file && music.file !== existing.music.file
    && music.startOffsetMs === existing.music.startOffsetMs) {
    const { startOffsetMs: _old, ...rest } = music;
    merged.music = rest;
  }
  return merged;
}

/** True when the named env var is set — values are never sent to the browser. */
function configured(...names: string[]): boolean {
  return names.every((name) => !!process.env[name]);
}

const SAFE_FILE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)+$/;

/** Published copy first, then legacy folders, then the render inside the project folder itself. */
export function projectFile(id: string, file: string): string | null {
  if (!PROJECT_ID.test(id) || !SAFE_FILE.test(file)) return null;
  if (file === "source.mp4") return savedSourceClip(id, loadMetadata(id)?.videoFormat) ?? null;
  const flat = path.join(SESSION_VIDEO_DIR, `${id}.mp4`);
  if (file === "final.mp4" && fs.existsSync(flat)) return flat;
  for (const base of [
    path.join(REPO_ROOT, "video", "16th June", id),
    path.join(REPO_ROOT, "video", id),
    path.join(ADS_DIR, id, "out"),
  ]) {
    const p = path.join(base, file);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function exportName(meta: ProjectMetadata): string {
  // The code at the end is how the ad is recognised on Meta again (core/adCode.ts).
  return `${exportBaseName(meta, meta.variantOf ? loadMetadata(meta.variantOf) : null)}_${adCode(meta.id)}`;
}

/**
 * A finished video in the session folder without a project folder (its project was removed, or it was copied in).
 * It is listed and opens like a finished project, dated by the video file. The first edit saves it as a real project.
 */
export function videoOnlyProject(id: string): ProjectMetadata | null {
  if (!PROJECT_ID.test(id)) return null;
  const file = path.join(SESSION_VIDEO_DIR, `${id}.mp4`);
  if (!fs.existsSync(file)) return null;
  const at = fs.statSync(file).mtime.toISOString();
  const parsed = ProjectMetadata.safeParse({
    id, title: id, scriptDe: DEFAULT_SCRIPT, introMs: 7000, avatarZoom: 1, aspectRatio: videoAspect(file, at),
    avatar: { heygenAvatarId: "", name: "" }, music: { ...DEFAULT_MUSIC },
    status: "done", outputFile: file, createdAt: at, updatedAt: at, renderedAt: at,
  });
  return parsed.success ? parsed.data : null;
}

const aspectCache = new Map<string, { at: string; aspect: "9:16" | "16:9" }>();
/** 9:16 or 16:9 from the video's own size (read once per file version); 16:9 when it cannot be read. */
function videoAspect(file: string, at: string): "9:16" | "16:9" {
  const hit = aspectCache.get(file);
  if (hit?.at === at) return hit.aspect;
  let aspect: "9:16" | "16:9" = "16:9";
  try {
    const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file],
      { timeout: 10_000, windowsHide: true }).toString().trim();
    const [w, h] = out.split(",").map(Number);
    if (w && h && h > w) aspect = "9:16";
  } catch { /* unreadable: keep 16:9 */ }
  aspectCache.set(file, { at, aspect });
  return aspect;
}

/** The saved project, or a video-only one (see videoOnlyProject). */
function projectOrVideo(id: string): ProjectMetadata | null {
  return loadMetadata(id) ?? videoOnlyProject(id);
}

/** Whether the current video shows a presenter (or waveform) intro; undefined when that is not known. */
export function renderHasPresenter(meta: ProjectMetadata): boolean | undefined {
  if (meta.status !== "done") return undefined;
  const cuts = (meta.renderedWith?.edit as ProjectMetadata["edit"])?.cuts;
  if (cuts) return cuts.some((c) => c.kind === "talking_head");
  if (meta.renderedWith) return meta.renderedWith.videoFormat !== "broll_voiceover";
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(ADS_DIR, meta.id, "beats.json"), "utf-8")) as { beats?: Array<{ kind?: string }> };
    return saved.beats?.some((b) => b.kind === "talking_head");
  } catch { return undefined; } // No saved cuts: an imported or very old video.
}

export function withSourceClip(meta: ProjectMetadata) {
  return { ...meta, renderHasPresenter: renderHasPresenter(meta), hasSourceClip: !!savedSourceClip(meta.id, meta.videoFormat), approved: isApproved(meta), exportName: exportName(meta) };
}

/** Project metadata, caption presets and model settings (no credentials). */
export function registerProjectRoutes(app: express.Express, opts: { onApproved?: (id: string, by: string) => void } = {}): void {
  // Every route with a project id in its path: the id becomes a folder name, so "..%2F.." and friends stop here.
  app.all(["/api/projects/:id", "/api/projects/:id/*", "/api/video/:id/*"], (req, res, next) => {
    if (!PROJECT_ID.test(String(req.params.id))) { res.status(400).json({ error: "Invalid project id" }); return; }
    next();
  });

  app.get("/api/projects", (_req, res) => {
    const ids = listProjects();
    const projects = ids
      .map((id) => {
        // Dated by the file, so a video-only project no longer jumps to the top as "just now" on every refresh.
        const meta = projectOrVideo(id);
        return meta ? { ...meta, approved: isApproved(meta), exportName: exportName(meta) } : null;
      })
      .filter(Boolean);
    projects.sort((a, b) => (b!.updatedAt ?? "").localeCompare(a!.updatedAt ?? ""));
    res.json(projects);
  });

  app.post("/api/projects", (req, res) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, any>;
    const now = new Date().toISOString();
    const id = String(body.id ?? `video_${Date.now()}`);
    if (!PROJECT_ID.test(id)) return res.status(400).json({ error: "Invalid project id" });
    // Never overwrite: listProjects counts a folder as a project even without metadata.
    if (fs.existsSync(path.join(ADS_DIR, id))) return res.status(409).json({ error: "A project with this id already exists" });
    const result = ProjectMetadata.safeParse({
      id,
      title: body.title ?? "New Video",
      scriptDe: body.scriptDe ?? DEFAULT_SCRIPT,
      introMs: body.introMs ?? 7000,
      avatarZoom: 1,
      aspectRatio: body.aspectRatio ?? "16:9",
      avatar: body.avatar ?? { heygenAvatarId: "", name: "" },
      music: { ...DEFAULT_MUSIC, ...(body.music ?? {}) },
      captions: body.captions ?? { presetId: "meta-clean", fontSize: 32 },
      videoFormat: body.videoFormat,
      creativeStrategy: body.creativeStrategy,
      status: "draft",
      createdAt: now,
      updatedAt: now,
      createdBy: personOf(req),
    });
    if (!result.success) return res.status(400).json({ error: "Invalid project settings", details: result.error.issues });
    saveMetadata(result.data);
    res.json(withSourceClip(result.data));
  });

  app.get("/api/projects/:id", (req, res) => {
    const meta = projectOrVideo(req.params.id);
    if (!meta) return res.status(404).json({ error: "Not found" });
    res.json(withSourceClip(meta));
  });

  // Editor saves: the URL decides the project, and pipeline-owned fields keep their on-disk values
  // so an autosave racing a render can never reset its status or output.
  app.put("/api/projects/:id/metadata", (req, res) => {
    const id = req.params.id;
    if (!PROJECT_ID.test(id)) return res.status(400).json({ error: "Invalid project id" });
    // Editing a video-only project saves it as a real project.
    const existing = projectOrVideo(id);
    if (!existing) return res.status(404).json({ error: "Project not found" });
    const merged = { ...mergeClientMetadata(existing, req.body, id), ...editedBy(req) };
    const result = ProjectMetadata.safeParse(merged);
    if (!result.success) return res.status(400).json({ error: "Invalid project settings", details: result.error.issues });
    saveMetadata(result.data);
    res.json(withSourceClip(result.data));
  });

  /** Archive instead of delete: the project folder and published MP4 move to data/archive and can be restored by hand. */
  app.post("/api/projects/:id/archive", (req, res) => {
    const id = req.params.id;
    if (!PROJECT_ID.test(id)) return res.status(400).json({ error: "Invalid project id" });
    const meta = loadMetadata(id);
    if (meta?.status === "generating" || meta?.status === "rendering") {
      return res.status(409).json({ error: "Stop the render before archiving this project" });
    }
    const archiveDir = path.join(DATA_DIR, "archive", `${id}_${Date.now()}`);
    // The published MP4 moves first: it is the file most likely to be locked (open in a player). If the
    // folder then fails to move, the MP4 goes back, so a project is never half archived.
    const moves: Array<[string, string]> = [
      [path.join(SESSION_VIDEO_DIR, `${id}.mp4`), path.join(archiveDir, `${id}.mp4`)],
      [path.join(ADS_DIR, id), path.join(archiveDir, "project")],
    ];
    const present = moves.filter(([from]) => fs.existsSync(from));
    if (!present.length) return res.status(404).json({ error: "Project not found" });
    fs.mkdirSync(archiveDir, { recursive: true });
    const done: Array<[string, string]> = [];
    try {
      for (const [from, to] of present) { fs.renameSync(from, to); done.push([from, to]); }
    } catch (err) {
      const rollbackErrors: string[] = [];
      for (const [from, to] of done.reverse()) {
        try { fs.renameSync(to, from); } catch (e) { rollbackErrors.push(`${path.relative(REPO_ROOT, to)}: ${(e as Error).message}`); }
      }
      if (!rollbackErrors.length) fs.rmSync(archiveDir, { recursive: true, force: true });
      const reason = err instanceof Error ? err.message : String(err);
      return res.status(409).json({
        error: rollbackErrors.length
          ? `Archiving failed (${reason}) and could not be undone: ${rollbackErrors.join("; ")}`
          : `Could not archive the project; a file may be open in another program (${reason})`,
      });
    }
    res.json({ ok: true, archivedTo: path.relative(REPO_ROOT, archiveDir) });
  });

  app.get("/api/projects/:id/versions", (req, res) => {
    if (!PROJECT_ID.test(req.params.id)) return res.status(400).json({ error: "Invalid project id" });
    res.json(listRenderVersions(req.params.id));
  });

  app.get("/api/projects/:id/versions/:versionId/video", (req, res) => {
    if (!PROJECT_ID.test(req.params.id)) return res.status(400).end();
    const file = renderVersionFile(req.params.id, req.params.versionId);
    if (!file) return res.status(404).end();
    res.sendFile(file);
  });

  /*
   * Make an older render the current video and bring back its caption, music, B-roll and export
   * settings. The script and presenter stay as they are: Apply edits reuses the latest saved
   * narration and footage, which belong to the current script.
   */
  app.post("/api/projects/:id/versions/:versionId/restore", (req, res) => {
    const id = req.params.id;
    if (!PROJECT_ID.test(id)) return res.status(400).json({ error: "Invalid project id" });
    const meta = loadMetadata(id);
    if (!meta) return res.status(404).json({ error: "Project not found" });
    if (meta.status === "generating" || meta.status === "rendering") {
      return res.status(409).json({ error: "Wait for the current render to finish" });
    }
    const version = listRenderVersions(id).find((v) => v.id === req.params.versionId);
    const source = version && renderVersionFile(id, version.id);
    if (!version || !source) return res.status(404).json({ error: "Version not found" });

    const target = path.join(ADS_DIR, id, "out", "final.mp4");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    publishToVideoFolder(id, target);

    const { scriptDe: _script, avatar: _avatar, title: _title, videoFormat: _format, hookVariants: _hooks, ...presentation } = version.settings;
    const restored = ProjectMetadata.safeParse({
      // A restored render is a different video from the one approved: it needs its own approval.
      ...meta, ...presentation, edit: version.settings.edit, captionText: version.settings.captionText, overlays: version.settings.overlays, status: "done", error: undefined, outputFile: target, updatedAt: new Date().toISOString(),
      renderedAt: new Date().toISOString(), renderedWith: version.settings, ...editedBy(req),
    });
    if (!restored.success) return res.status(400).json({ error: "This version's settings are no longer valid" });
    saveMetadata(restored.data);
    res.json({ project: withSourceClip(restored.data), scriptChanged: (version.settings.scriptDe ?? "") !== meta.scriptDe });
  });

  /**
   * Release check: approve the current render, or ask for changes, with a name and a comment. The name is
   * the signed-in person's; without a login it is what the reviewer types. Approving copies the video to video/approved/ under its export name.
   */
  app.post("/api/projects/:id/approval", (req, res) => {
    const meta = projectOrVideo(req.params.id);
    if (!meta) return res.status(404).json({ error: "Project not found" });
    const file = projectFile(meta.id, "final.mp4");
    if (meta.status !== "done" || !file) return res.status(409).json({ error: "Render the video before reviewing it" });
    // Renders from before approvals existed carry no render time: the video file's own time stands in for it.
    meta.renderedAt ??= fs.statSync(file).mtime.toISOString();
    const body = (req.body ?? {}) as { state?: unknown; by?: unknown; comment?: unknown };
    if (body.state !== "approved" && body.state !== "changes_requested") return res.status(400).json({ error: "state must be approved or changes_requested" });
    const by = loginName(req) ?? (typeof body.by === "string" ? body.by.trim().slice(0, 80) : "");
    if (!by) return res.status(400).json({ error: "Enter the reviewer's name" });
    const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 2000) : "";
    if (body.state === "changes_requested" && !comment) return res.status(400).json({ error: "Say what should change" });
    meta.approval = { state: body.state, by, ...(comment ? { comment } : {}), at: new Date().toISOString(), renderAt: meta.renderedAt! };
    let exported: string | undefined;
    // Only approved renders sit in video/approved/: asking for changes takes an earlier approved copy back out.
    if (body.state === "approved") exported = path.relative(REPO_ROOT, publishApproved(meta.id, file, exportName(meta)));
    else withdrawApproved(meta.id);
    saveMetadata(meta);
    if (body.state === "approved") opts.onApproved?.(meta.id, by);
    res.json({ project: withSourceClip(meta), exported });
  });

  /** The approved video under its export name. Refused until the current render is approved. */
  app.get("/api/projects/:id/export", (req, res) => {
    const meta = projectOrVideo(req.params.id);
    if (!meta) return res.status(404).json({ error: "Project not found" });
    if (!isApproved(meta)) return res.status(403).json({ error: "This render is not approved yet. Approve it before exporting." });
    const file = projectFile(meta.id, "final.mp4");
    if (!file) return res.status(404).json({ error: "The rendered video is missing" });
    res.download(file, `${approvedExportName(meta.id) ?? exportName(meta)}.mp4`);
  });

  app.get("/api/motion-presets", (_req, res) => { res.json(MOTION_PRESETS); });

  app.get("/api/caption-presets", (_req, res) => {
    res.json(CAPTION_PRESETS.map((p) => ({ ...p, export: captionExport(p) })));
  });

  // Display only model settings; credentials never leave the server.
  app.get("/api/studio-config", (_req, res) => {
    const defaultAvatar = cachedAvatars().find(a => a.avatar_id === process.env.HEYGEN_AVATAR_ID);
    res.json({
      heygenApiVersion: "v3", defaultAvatar,
      scriptModel: config.llmProvider() === "anthropic" ? config.anthropicModel() : config.openRouterModel(),
      // HeyGen speaks the script through its ElevenLabs engine with this model.
      voiceModel: config.heygenVoiceModel(),
      voiceLanguage: config.elevenLabsLanguage() === "de" ? "German (de)" : config.elevenLabsLanguage(),
      llmProvider: config.llmProvider(),
      outputFolder: path.relative(REPO_ROOT, SESSION_VIDEO_DIR) || SESSION_VIDEO_DIR,
      services: {
        scripts: config.llmProvider() === "anthropic" ? configured("ANTHROPIC_API_KEY") : configured("OPENROUTER_API_KEY"),
        avatar: configured("HEYGEN_API_KEY"),
      },
    });
  });

  app.get("/api/projects/:id/beats", (req, res) => {
    // The automatic cuts of the last plan; edited cuts are part of the project itself (meta.edit).
    const p = path.join(ADS_DIR, req.params.id, "beats.json");
    if (!fs.existsSync(p)) return res.json({ beats: [] });
    try { res.json({ beats: (JSON.parse(fs.readFileSync(p, "utf-8")) as { beats?: unknown[] }).beats ?? [] }); }
    catch { res.json({ beats: [] }); }
  });

  app.get("/api/projects/:id/caption-preview", (req, res) => {
    if (!PROJECT_ID.test(req.params.id)) return res.status(400).json({ error: "Invalid project id" });
    const dir = path.join(ADS_DIR, req.params.id);
    // An imported video has words only once it was transcribed; the live preview works without them.
    if (loadMetadata(req.params.id)?.imported) return res.json({ words: importedWords(req.params.id) });
    // The saved source: the presenter clip, or the voiceover's black frame for "B-roll + voiceover".
    const video = savedSourceClip(req.params.id, loadMetadata(req.params.id)?.videoFormat) ?? path.join(dir, "main.mp4");
    const props = path.join(dir, "out", "render.props.json");
    if (!fs.existsSync(video) || !fs.existsSync(props)) return res.status(404).json({ error: "The source video or caption timings are unavailable for this project." });
    try {
      const data = JSON.parse(fs.readFileSync(props, "utf8")) as { segments?: Array<{ words?: WordTimestamp[]; voiceWords?: WordTimestamp[] }> };
      // The words as spoken; corrections are part of the project (meta.captionText).
      const words = data.segments?.[0]?.voiceWords ?? data.segments?.[0]?.words;
      if (!words?.length) return res.status(404).json({ error: "Caption timings are unavailable for this project." });
      res.json({ words });
    } catch { res.status(500).json({ error: "Could not read caption timings." }); }
  });

  app.get("/api/projects/:id/caption-preview/video", (req, res) => {
    if (!PROJECT_ID.test(req.params.id)) return res.status(400).end();
    const video = savedSourceClip(req.params.id, loadMetadata(req.params.id)?.videoFormat) ?? path.join(ADS_DIR, req.params.id, "main.mp4");
    if (!fs.existsSync(video)) return res.status(404).end();
    res.sendFile(video);
  });

  app.get("/api/video/:id/:file", (req, res) => {
    const file = projectFile(req.params.id, req.params.file);
    if (!file) return res.status(404).end();
    res.sendFile(file);
  });
}
