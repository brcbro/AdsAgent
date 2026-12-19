import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type express from "express";
import { ProjectMetadata, adDir, ensureDir, type SequencePiece } from "@ai-ads/core";
import {
  CLIP_ID, addClip, clipsDir, downloadMetaVideo, importVideo, importedBeats, importedWords, listProjects, loadMetadata, originalFile, pieceFile, saveMetadata,
  sourceWords, suggestHookEnd, transcribeImport,
} from "@ai-ads/pipeline";
import { probeMediaDurationMs } from "../../../pipeline/src/media-exec.js";
import type { DashboardContext } from "../context.js";
import { restoreCanceledRender, startProduce } from "../render-state.js";
import { asyncHandler } from "../http.js";
import { PROJECT_ID, withSourceClip } from "./projects.js";

const MAX_BYTES = 2 * 1024 * 1024 * 1024;

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ad-import-")), "video");
const dropTemp = (file: string) => fs.rmSync(path.dirname(file), { recursive: true, force: true });

/** The request body, streamed to disk: videos can be larger than memory. */
function receive(req: express.Request, file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    let size = 0;
    const fail = (message: string, status: number) => { req.unpipe(out); out.destroy(); reject(Object.assign(new Error(message), { status })); };
    req.on("data", (chunk: Buffer) => { size += chunk.length; if (size > MAX_BYTES) fail("Videos over 2 GB cannot be imported", 413); });
    req.on("aborted", () => fail("Upload interrupted", 400));
    out.on("error", (err) => reject(err));
    out.on("finish", () => (size ? resolve() : fail("The uploaded file is empty", 400)));
    req.pipe(out);
  });
}

/** Where an ad's video can be fetched; null when the ad has none. */
export type MetaVideoLookup = (adId: string) => Promise<{ name: string; url: string | null }>;

/** Finished videos as projects: from a file, or from a Meta ad. */
export function registerImportRoutes(app: express.Express, metaVideo: MetaVideoLookup, ctx: Pick<DashboardContext, "isRendering">): void {
  app.put("/api/import/upload", asyncHandler(async (req, res) => {
    const name = String(req.query.name ?? "").replace(/\.[^.]+$/, "");
    const title = String(req.query.title ?? "").trim() || name;
    const file = tempFile();
    try {
      await receive(req, file);
      res.json(withSourceClip(await importVideo(file, title, { from: "file", name: String(req.query.name ?? "").slice(0, 200) })));
    } finally { dropTemp(file); }
  }));

  // One import per ad: opening the same ad again goes back to its project, and a double click does not start two.
  const running = new Map<string, Promise<string>>();
  app.post("/api/import/meta", asyncHandler(async (req, res) => {
    const adId = String(req.body?.adId ?? "");
    if (!/^meta:\d+$/.test(adId)) { res.status(400).json({ error: "Only Meta ads can be opened this way" }); return; }
    const existing = listProjects().find((id) => loadMetadata(id)?.imported?.adId === adId);
    if (existing) { res.json({ projectId: existing, existing: true }); return; }
    let job = running.get(adId);
    if (!job) {
      job = (async () => {
        const { name, url } = await metaVideo(adId);
        if (!url) throw Object.assign(new Error("Meta gave no video for this ad. It may be an image ad, or the access token may not read videos."), { status: 404 });
        const file = tempFile();
        try {
          await downloadMetaVideo(url, file);
          return (await importVideo(file, name, { from: "meta", adId, name })).id;
        } finally { dropTemp(file); }
      })().finally(() => running.delete(adId));
      running.set(adId, job);
    }
    res.json({ projectId: await job, existing: false });
  }));

  /** Words for captions; paid, so the editor asks first. The transcript also becomes the project's script text. */
  app.post("/api/projects/:id/transcribe", asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const meta = loadMetadata(id);
    if (!meta) { res.status(404).json({ error: "Project not found" }); return; }
    if (importedWords(id).length && !req.body?.again) { res.status(409).json({ error: "This video is already transcribed" }); return; }
    const words = await transcribeImport(meta);
    // Read again: the project may have been edited meanwhile.
    const now = loadMetadata(id) ?? meta;
    now.scriptDe = words.map((w) => w.word).join(" ");
    now.updatedAt = new Date().toISOString();
    saveMetadata(now);
    res.json({ project: withSourceClip(now), words: words.length });
  }));

  const imported = (id: string) => {
    const meta = PROJECT_ID.test(id) ? loadMetadata(id) : null;
    if (!meta?.imported) throw Object.assign(new Error("Only imported videos have pieces"), { status: 404 });
    return meta;
  };

  /** The video as it was imported, before any pieces were joined. */
  app.get("/api/projects/:id/original", (req, res) => {
    const meta = imported(String(req.params.id));
    res.sendFile(originalFile(meta.id));
  });

  /** A clip that has been added to the project (a new hook or shot), to play in the editor. */
  app.get("/api/projects/:id/clips/:clip", (req, res) => {
    const meta = imported(String(req.params.id));
    if (!CLIP_ID.test(String(req.params.clip))) { res.status(400).end(); return; }
    const file = path.join(clipsDir(meta.id), `${req.params.clip}.mp4`);
    if (!fs.existsSync(file)) { res.status(404).end(); return; }
    res.sendFile(file);
  });

  /** Where this video's hook probably ends, and how long the source is. `source` is "self" or "clip:<id>". */
  app.get("/api/projects/:id/hook-end", asyncHandler(async (req, res) => {
    const meta = imported(String(req.params.id));
    const source = String(req.query.source ?? "self");
    const file = pieceFile(meta.id, source);
    if (!fs.existsSync(file)) { res.status(404).json({ error: "Not found" }); return; }
    const durationMs = await probeMediaDurationMs(file);
    // The original's own shots; a clip has none recorded, so its pauses decide.
    const beats = source === "self" && !meta.sequence ? importedBeats(meta.id, durationMs) : [];
    res.json({ ...await suggestHookEnd(file, sourceWords(meta.id, source), beats, durationMs), durationMs });
  }));

  /** A new clip for the project, e.g. a hook the creator recorded later. */
  app.put("/api/projects/:id/clips", asyncHandler(async (req, res) => {
    const meta = imported(String(req.params.id));
    const name = String(req.query.name ?? "clip").slice(0, 120);
    const file = tempFile();
    try {
      await receive(req, file);
      res.json(await addClip(meta.id, file, name.replace(/\.[^.]+$/, "")));
    } finally { dropTemp(file); }
  }));

  /**
   * A new version of an imported ad with another hook: the new opening, then this ad from `bodyFromMs` on. It is its own
   * project, so the ad itself stays as it is and both can be tested against each other. Rendered straight away when nothing
   * else is rendering (no credits are used).
   */
  app.post("/api/projects/:id/new-hook", asyncHandler(async (req, res) => {
    const parent = imported(String(req.params.id));
    const body = (req.body ?? {}) as { hook?: { project?: string; source?: string; inMs?: number; outMs?: number }; bodyFromMs?: number; title?: string };
    const hook = body.hook ?? {};
    const bodyFromMs = Number(body.bodyFromMs);
    const parentMs = await probeMediaDurationMs(originalFile(parent.id));
    if (!Number.isFinite(bodyFromMs) || bodyFromMs < 0 || parentMs - bodyFromMs < 1000) {
      res.status(400).json({ error: "Choose where the old hook ends, at least a second before the end of the video" }); return;
    }
    // The new opening: another imported ad's original, or a clip added to this ad.
    let hookFile: string;
    let hookName: string;
    let hookWords = [] as ReturnType<typeof sourceWords>;
    if (hook.project) {
      const other = imported(String(hook.project));
      [hookFile, hookName, hookWords] = [originalFile(other.id), other.title, sourceWords(other.id, "self")];
    } else {
      const source = String(hook.source ?? "");
      if (!/^clip:/.test(source)) { res.status(400).json({ error: "Choose where the new hook comes from" }); return; }
      hookFile = pieceFile(parent.id, source);
      hookName = "New hook";
      hookWords = sourceWords(parent.id, source);
    }
    if (!fs.existsSync(hookFile)) { res.status(404).json({ error: "The new hook's video is missing" }); return; }
    const hookMs = await probeMediaDurationMs(hookFile);
    const inMs = Math.max(0, Number(hook.inMs) || 0);
    const outMs = Math.min(hookMs, Number(hook.outMs) || hookMs);
    if (outMs - inMs < 500) { res.status(400).json({ error: "The new hook must be at least half a second long" }); return; }

    let n = 2;
    while (fs.existsSync(adDir(`${parent.id}_h${n}`))) n++;
    const id = `${parent.id}_h${n}`;
    const dir = ensureDir(adDir(id));
    try {
      // Everything the version needs is copied in, so it keeps working if the ads it came from are archived.
      fs.copyFileSync(originalFile(parent.id), path.join(dir, "main.mp4"));
      const transcript = path.join(adDir(parent.id), "transcript.json");
      if (fs.existsSync(transcript)) fs.copyFileSync(transcript, path.join(dir, "transcript.json"));
      const clip = `c${Date.now().toString(36)}`;
      fs.copyFileSync(hookFile, path.join(ensureDir(clipsDir(id)), `${clip}.mp4`));
      fs.writeFileSync(path.join(clipsDir(id), `${clip}.json`), JSON.stringify({ name: hookName, words: hookWords }, null, 2));
      const sequence: SequencePiece[] = [
        { source: `clip:${clip}`, inMs, outMs, label: `New hook · ${hookName}`, sourceMs: hookMs },
        { source: "self", inMs: Math.round(bodyFromMs), outMs: parentMs, label: "Body", sourceMs: parentMs },
      ];
      const {
        status: _s, error: _e, outputFile: _o, renderedAt: _r, renderedWith: _w, approval: _a, edit: _c, captionText: _t, sequence: _q, ...kept
      } = parent;
      const now = new Date().toISOString();
      const meta = ProjectMetadata.parse({
        ...kept, id, sequence, status: "draft", createdAt: now, updatedAt: now,
        title: String(body.title ?? "").trim().slice(0, 120) || `${parent.title} · New hook ${n - 1}`,
        // Opening the Meta ad again goes to the ad itself, not to this version.
        imported: { ...parent.imported, adId: undefined },
        scriptDe: "",
      });
      saveMetadata(meta);
      let started = false;
      if (!ctx.isRendering()) {
        saveMetadata({ ...meta, status: "rendering" });
        try { startProduce(id, { skipHeygen: true }); started = true; } catch { restoreCanceledRender(id); }
      }
      res.json({ projectId: id, started });
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw err;
    }
  }));
}
