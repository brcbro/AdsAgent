import path from "node:path";
import express from "express";
import { BROLL_DIR, MUSIC_DIR, listMusicTracksForApi } from "@ai-ads/core";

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
export function registerMediaRoutes(app: express.Express): void {
  app.get("/api/music-tracks", (_req, res) => {
    res.json(listMusicTracksForApi());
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
