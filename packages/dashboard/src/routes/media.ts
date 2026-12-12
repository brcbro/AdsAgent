import fs from "node:fs";
import path from "node:path";
import express from "express";
import { BROLL_DIR, MUSIC_DIR, MUSIC_MOODS, customTrackFileName, ensureDir, listMusicTracksForApi, type MusicMood } from "@ai-ads/core";

const MAX_MUSIC_BYTES = 200 * 1024 * 1024;
const MUSIC_EXT = /\.(mp3|m4a|wav|aac|ogg)$/i;

/**
 * The only parts of data/ the browser loads: B-roll clips and their preview images (routes/broll.ts
 * builds these /data/broll/... URLs, inbox clips included) and music previews (/data/music/...).
 * Everything else under data/ stays private — above all data/agent-queue (agent.sqlite holds
 * Meta tokens, worker.log holds run output) and any SQLite, log or env file.
 */
const PUBLIC_DATA_DIRS: Array<[url: string, dir: string]> = [
  ["/data/broll/clips", path.join(BROLL_DIR, "clips")],
  ["/data/broll/previews", path.join(BROLL_DIR, "previews")],
  ["/data/broll/inbox", path.join(BROLL_DIR, "inbox")],
  ["/data/music", MUSIC_DIR],
];

const PRIVATE_FILE = /(\.sqlite[^/]*|\.db|\.log|\.env[^/]*|\.part)$/i;

/** Music tracks and the media folders under /data. The B-roll catalog lives in routes/broll.ts. */
export function registerMediaRoutes(app: express.Express, library?: { poke: () => void }): void {
  app.get("/api/music-tracks", (_req, res) => {
    res.json(listMusicTracksForApi());
  });

  /**
   * Add a licensed track with its style: one file per request, streamed to disk. The style, title and artist
   * go into the file name ("premium--Morning Light--Studio Nord.mp3"), so the Library database keeps them too.
   */
  app.put("/api/music/upload", (req, res) => {
    const original = String(req.query.name ?? "");
    const ext = original.match(MUSIC_EXT)?.[1];
    if (!ext) return res.status(400).json({ error: "Only MP3, M4A, WAV, AAC or OGG files can be added" });
    const mood = String(req.query.mood ?? "").toLowerCase();
    if (!MUSIC_MOODS.some((m) => m.id === mood)) {
      return res.status(400).json({ error: `Choose a style: ${MUSIC_MOODS.map((m) => m.id).join(", ")}` });
    }
    const title = String(req.query.title ?? "").trim() || original.replace(MUSIC_EXT, "");
    const artist = String(req.query.artist ?? "").trim() || undefined;
    if (Number(req.headers["content-length"]) > MAX_MUSIC_BYTES) return res.status(413).json({ error: "Tracks over 200 MB are too large" });
    const dir = ensureDir(MUSIC_DIR);
    let name = customTrackFileName(mood as MusicMood, title, artist, ext);
    for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = customTrackFileName(mood as MusicMood, `${title} ${n}`, artist, ext);
    const part = path.join(dir, `${name}.${process.pid}.${Date.now()}.part`);
    const out = fs.createWriteStream(part);
    let received = 0;
    let failed = false;
    const abort = (status: number, message: string) => {
      if (failed) return;
      failed = true;
      req.unpipe(out); out.destroy();
      fs.rm(part, { force: true }, () => {});
      if (!res.headersSent) res.status(status).json({ error: message });
    };
    req.on("data", (chunk: Buffer) => { received += chunk.length; if (received > MAX_MUSIC_BYTES) abort(413, "Upload exceeded 200 MB"); });
    req.on("aborted", () => abort(400, "Upload interrupted"));
    out.on("error", (err) => abort(500, `Could not write the track: ${err.message}`));
    out.on("finish", () => {
      if (failed) return;
      if (received === 0) return abort(400, "The uploaded file is empty");
      try {
        fs.renameSync(part, path.join(dir, name));
        library?.poke();
        const track = listMusicTracksForApi().find((t) => t.file === `data/music/${name}`);
        res.json({ ok: true, track });
      } catch (err) { abort(500, err instanceof Error ? err.message : String(err)); }
    });
    req.pipe(out);
  });

  app.use("/data", (req, res, next) => {
    let decoded: string;
    try { decoded = decodeURIComponent(req.path); } catch { res.status(400).end(); return; }
    if (PRIVATE_FILE.test(decoded) || /(^|\/)agent-queue(\/|$)/i.test(decoded)) { res.status(404).end(); return; }
    next();
  });
  for (const [url, dir] of PUBLIC_DATA_DIRS) {
    app.use(url, express.static(dir, { dotfiles: "deny", index: false, fallthrough: true }));
  }
  // Anything else under /data is not served (and must not fall through to the single-page app).
  app.use("/data", (_req, res) => { res.status(404).end(); });
}
