import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type express from "express";
import { REPO_ROOT } from "@ai-ads/core";
import { AgentStore, SCRIPT_MAX_CHARS, SCRIPT_MIN_CHARS, type AgentJob } from "../../pipeline/src/agent-store.js";
import { CHARS_PER_SECOND, estimateScriptSeconds } from "../../pipeline/src/agent-script.js";
import { cachedAvatars } from "../../pipeline/src/avatar-catalog.js";
import { checkScriptCompliance } from "../../pipeline/src/compliance.js";
import { asyncHandler } from "./http.js";
import { personOf } from "./team.js";
import { MANUAL_RENDER_LOCK, removeManualRenderLock, restoreCanceledRender, stopProcessTree, writeManualRenderLock } from "./render-state.js";

const JOB_PAGE = 50;
/** The worker panel only ever shows the end of the log; reading more than this from disk per poll is wasted work. */
const LOG_TAIL_BYTES = 256 * 1024;

/** For an approval by somebody who gave no name. */
function serverUser(): string {
  try { return os.userInfo().username; } catch { return "dashboard"; }
}

export function installAgentDashboard(app: express.Express, manualBusy: () => boolean) {
  const store = new AgentStore();
  let worker: ChildProcess | undefined;
  let cancelingJob: AgentJob | undefined;
  let closing = false;
  const workerInfo = { restarts: -1, startedAt: undefined as string | undefined, lastExit: undefined as string | undefined, lastExitCode: null as number | null };
  const logPath = path.join(REPO_ROOT, "data", "agent-queue", "worker.log");
  const startWorker = () => {
    if (closing || worker || cancelingJob) return;
    const log = fs.openSync(logPath, "a");
    const child = spawn(process.execPath, ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href,
      path.join(REPO_ROOT, "packages", "pipeline", "src", "agent-worker.ts")], {
      cwd: REPO_ROOT, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", log, log],
    });
    worker = child;
    workerInfo.restarts++; workerInfo.startedAt = new Date().toISOString();
    fs.closeSync(log);
    child.on("exit", (code) => {
      if (worker === child) worker = undefined;
      workerInfo.lastExit = new Date().toISOString(); workerInfo.lastExitCode = code;
    });
    child.on("error", err => { fs.appendFileSync(logPath, `Worker launch failed: ${err.message}\n`); if (worker === child) worker = undefined; });
  };
  function stopWorker() {
    return worker ? stopProcessTree(worker) : Promise.resolve();
  }
  // Refreshes the lock while a manual render runs (startProduce writes it first, synchronously) and drops a leftover one.
  const timer = setInterval(() => {
    try {
      if (manualBusy()) writeManualRenderLock();
      else if (fs.existsSync(MANUAL_RENDER_LOCK)) removeManualRenderLock();
    } catch (err) { console.error(`[agent] render lock refresh failed: ${err instanceof Error ? err.message : String(err)}`); }
    try { startWorker(); } catch (err) { console.error(`[agent] worker start failed: ${err instanceof Error ? err.message : String(err)}`); }
  }, 2000);
  const fail = (res: express.Response, err: unknown, status = 400) => res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
  /** Secrets never reach the browser: the worker already redacts env values, but the log may hold older lines. */
  const readLogTail = (): string => {
    let fd: number | undefined;
    try {
      fd = fs.openSync(logPath, "r");
      const size = fs.fstatSync(fd).size;
      const length = Math.min(size, LOG_TAIL_BYTES);
      const buf = Buffer.alloc(length);
      fs.readSync(fd, buf, 0, length, size - length);
      const text = buf.toString("utf8");
      // A cut-off first line is dropped when the file is longer than the window.
      return length < size ? text.slice(text.indexOf("\n") + 1) : text;
    } catch {
      return ""; // missing, or locked by the worker on Windows
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch { /* already closed */ }
    }
  };
  const tailLog = (lines: number) => {
    const text = readLogTail();
    const all = text.split(/\r?\n/).filter(l => l && !/ExperimentalWarning|trace-warnings/.test(l));
    let out = all.slice(-lines).join("\n");
    for (const [key, value] of Object.entries(process.env)) if (/KEY|TOKEN|SECRET/.test(key) && value && value.length > 8) out = out.replaceAll(value, "[redacted]");
    return out ? out.split("\n") : [];
  };
  const scriptCheck = (text: string) => ({
    findings: checkScriptCompliance(text),
    chars: text.trim().length, minChars: SCRIPT_MIN_CHARS, maxChars: SCRIPT_MAX_CHARS,
    seconds: Math.round(estimateScriptSeconds(text) * 10) / 10, charsPerSecond: CHARS_PER_SECOND,
  });

  // The list view polls this; it carries chat summaries (no message bodies) and the recent jobs plus every active one.
  app.get("/api/agent/state", (_req, res) => res.json({
    sessions: store.sessionSummaries(), jobs: store.jobs({ limit: JOB_PAGE }), totalJobs: store.jobCount(), workerRunning: !!worker,
    mode: "Claude → HeyGen v3 presenter + its own voice → B-roll → technical quality checks" }));
  app.get("/api/agent/worker", (req, res) => res.json({ running: !!worker, ...workerInfo, restarts: Math.max(0, workerInfo.restarts),
    log: tailLog(Math.min(Math.max(Math.trunc(Number(req.query.lines ?? 80)) || 80, 1), 1000)) }));
  app.get("/api/agent/sessions", (req, res) => {
    if (req.query.archived === "1") return res.json(store.sessionSummaries(true));
    if (typeof req.query.q === "string") return res.json({ ids: store.searchSessions(req.query.q) });
    res.json(store.sessionSummaries());
  });
  app.post("/api/agent/sessions", (req, res) => res.json(store.newSession(personOf(req))));
  app.get("/api/agent/sessions/:id", (req, res) => {
    const s = store.session(req.params.id);
    if (!s) return res.status(404).json({ error: "Chat not found" });
    res.json(s);
  });
  app.post("/api/agent/sessions/:id/rename", (req, res) => {
    try { res.json(store.renameSession(req.params.id, String(req.body?.title ?? ""))); } catch (err) { fail(res, err); }
  });
  app.post("/api/agent/sessions/:id/archive", (req, res) => {
    try { res.json(store.archiveSession(req.params.id)); } catch (err) { fail(res, err); }
  });
  app.post("/api/agent/sessions/:id/unarchive", (req, res) => {
    try { res.json(store.unarchiveSession(req.params.id)); } catch (err) { fail(res, err); }
  });
  app.post("/api/agent/sessions/:id/messages", (req, res) => {
    const message = req.body?.message;
    const seconds = Number(req.body?.targetSeconds ?? 20);
    if (typeof message !== "string" || !message.trim() || message.length > 4000) return res.status(400).json({ error: "Enter a brief of 1–4000 characters" });
    if (!Number.isInteger(seconds) || seconds < 10 || seconds > 45) return res.status(400).json({ error: "Duration must be 10–45 seconds" });
    // Videos are always made with a HeyGen presenter and a HeyGen voice; local previews were retired.
    const productionMode = req.body?.productionMode ?? "heygen";
    if (productionMode !== "heygen") return res.status(400).json({ error: "Local previews are no longer available. Choose a HeyGen presenter." });
    const avatarId = String(req.body?.avatarId ?? process.env.HEYGEN_AVATAR_ID ?? "");
    const avatar = cachedAvatars().find(a => a.avatar_id === avatarId);
    if (!avatar) return res.status(400).json({ error: "Choose an available presenter from the refreshed HeyGen catalog" });
    // Optional: without one the avatar's own HeyGen voice is used (all looks of an avatar share it).
    const voiceId = typeof req.body?.voiceId === "string" ? req.body.voiceId.trim() : "";
    if (voiceId && !/^[A-Za-z0-9_-]{6,80}$/.test(voiceId)) return res.status(400).json({ error: "Invalid HeyGen voice" });
    const voiceName = voiceId && typeof req.body?.voiceName === "string" ? req.body.voiceName.slice(0, 120) : undefined;
    try { const job = store.enqueue(req.params.id, message.trim(), seconds, req.body?.autoProduce !== false,
      { productionMode, avatarId: avatar.avatar_id, avatarName: avatar.avatar_name, voiceId: voiceId || undefined, voiceName, createdBy: personOf(req) }); startWorker(); res.json(job); }
    catch (err) { fail(res, err); }
  });
  app.get("/api/agent/jobs", (req, res) => {
    const sessionId = typeof req.query.sessionId === "string" ? req.query.sessionId : undefined;
    const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
    const limit = Math.min(Math.max(Number(req.query.limit ?? JOB_PAGE) || JOB_PAGE, 1), 200);
    res.json({ jobs: store.jobs({ sessionId, offset, limit }), total: store.jobCount(sessionId), offset, limit });
  });
  // Deterministic claim check plus the duration estimate the planner uses, for the review panel.
  app.post("/api/agent/script-check", (req, res) => {
    const text = typeof req.body?.scriptDe === "string" ? req.body.scriptDe : "";
    if (text.length > 20_000) return res.status(400).json({ error: "Script is too long to check" });
    res.json(scriptCheck(text));
  });
  // Same path serves two human gates: a reviewed script (script_review) and a finished video (done).
  // Finished videos are never approved automatically; this only runs on an explicit click.
  app.post("/api/agent/jobs/:id/approve", (req, res) => {
    const current = store.job(req.params.id);
    if (current?.status === "done") {
      if (!current.quality) return res.status(409).json({ error: "This job answered in the chat; there is no video to approve" });
      if (current.approvedAt) return res.status(409).json({ error: "This video is already approved" });
      if (!store.approveJob(current.id, personOf(req) ?? serverUser())) return res.status(409).json({ error: "This video could not be approved" });
      return res.json(store.job(current.id));
    }
    if (current?.status !== "script_review") return res.status(409).json({ error: "Nothing awaiting approval for this job" });
    const scriptDe = String(req.body?.scriptDe ?? "");
    const check = scriptCheck(scriptDe);
    const blocked = check.findings.filter(f => f.severity === "block");
    if (blocked.length) return res.status(400).json({ error: `The script still contains blocked claims: ${blocked.map(f => `"${f.match}"`).join(", ")}`, check });
    try { const job = store.approve(req.params.id, scriptDe); startWorker(); res.json(job); }
    catch (err) { fail(res, err); }
  });
  app.post("/api/agent/jobs/:id/reject", (req, res) => {
    try { res.json(store.requestChanges(req.params.id, String(req.body?.note ?? ""))); } catch (err) { fail(res, err); }
  });
  app.post("/api/agent/jobs/:id/retry", (req, res) => {
    try { const job = store.retry(req.params.id); startWorker(); res.json(job); }
    catch (err) { fail(res, err); }
  });
  app.post("/api/agent/jobs/:id/reopen", (req, res) => {
    try { res.json(store.reopenScript(req.params.id)); } catch (err) { fail(res, err); }
  });
  const active = () => cancelingJob ?? store.jobs({ limit: 1 }).find(job => job.status === "running");
  const cancel = async (id: string) => {
    const job = store.job(id);
    const result = store.cancel(id);
    if (job?.status === "running") {
      cancelingJob = job;
      try {
        await stopWorker();
        restoreCanceledRender(job.projectId);
      } finally {
        cancelingJob = undefined;
      }
    }
    return result;
  };
  app.post("/api/agent/jobs/:id/cancel", asyncHandler(async (req, res) => { try { res.json(await cancel(req.params.id)); } catch (err) { fail(res, err); } }));
  return {
    start: startWorker,
    /** A video approved in the editor or on the Autopilot page needs no second approval in the queue. */
    approveProject: (projectId: string, by: string) => { const job = store.jobsForProjects([projectId]).get(projectId); if (job) store.approveJob(job.id, by); },
    active,
    cancelProject: async (id: string) => { const job = active(); if (job?.projectId === id && !cancelingJob) await cancel(job.id); },
    close: () => { if (closing) return; closing = true; clearInterval(timer); void stopWorker().catch(console.error); store.close(); },
  };
}
