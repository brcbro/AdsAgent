import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { REPO_ROOT } from "@ai-ads/core";
import { loadMetadata, saveMetadata } from "@ai-ads/pipeline";
import { projectFile } from "./routes/projects.js";

let stoppingRender: Promise<void> | undefined;

/** While this file is fresh the agent worker and the B-roll classifier hold off (see agent-worker.ts / broll-classify.ts). */
export const MANUAL_RENDER_LOCK = path.join(REPO_ROOT, "data", "agent-queue", "manual-render.lock");

export function writeManualRenderLock(): void {
  fs.mkdirSync(path.dirname(MANUAL_RENDER_LOCK), { recursive: true });
  fs.writeFileSync(MANUAL_RENDER_LOCK, String(Date.now()));
}

export function removeManualRenderLock(): void {
  try { fs.rmSync(MANUAL_RENDER_LOCK, { force: true }); } catch (err) { console.error(`[render] could not remove the render lock: ${(err as Error).message}`); }
}

export async function stopProcessTree(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  let onClose!: () => void;
  const closed = new Promise<void>((resolve) => { onClose = resolve; });
  child.once("close", onClose);
  try {
    if (process.platform === "win32") {
      await promisify(execFile)("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
    } else {
      process.kill(-child.pid, "SIGKILL");
    }
    await closed;
  } catch (err) {
    if (child.exitCode === null && child.signalCode === null) throw err;
    await closed;
  } finally {
    child.off("close", onClose);
  }
}

export function restoreCanceledRender(projectId: string): void {
  const meta = loadMetadata(projectId);
  if (!meta || meta.status === "done") return;
  const finished = projectFile(projectId, "final.mp4");
  meta.status = finished ? "done" : "draft";
  meta.outputFile = finished ?? undefined;
  delete meta.error;
  meta.updatedAt = new Date().toISOString();
  saveMetadata(meta);
}

/** State of the single manually started render / preview child process. */
export const renderState = {
  rendering: false,
  lastRenderError: null as string | null,
  activeChild: null as ReturnType<typeof spawn> | null,
  activeProjectId: null as string | null,
  /** Every project the active child renders, in order (several for hook variants). */
  activeProjectIds: [] as string[],
  /** When the active child started, and its most recent log line — shown as live progress in the editor. */
  startedAt: null as string | null,
  lastLine: null as string | null,
};

function clearRenderState(): void {
  removeManualRenderLock();
  renderState.rendering = false;
  renderState.activeChild = null;
  renderState.activeProjectId = null;
  renderState.activeProjectIds = [];
  renderState.startedAt = null;
  renderState.lastLine = null;
}

/** Last non-empty log line, without the "[projectId]" prefix and HeyGen's carriage-return redraws. */
function lastLogLine(chunk: string): string | null {
  const lines = chunk.split(/[\r\n]+/).map((l) => l.replace(/^\[[^\]]+\]\s*/, "").trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, 200) : null;
}

/** The "[id]" a pipeline log line starts with, when it is one of `ids`. */
export function logProjectId(chunk: string, ids: string[]): string | null {
  let found: string | null = null;
  for (const m of chunk.matchAll(/^\[([A-Za-z0-9_-]+)\]/gm)) if (ids.includes(m[1])) found = m[1];
  return found;
}

/**
 * Starts one pipeline child for one project, or for several (hook variants) rendered one after another in
 * that same child, so the manual-render lock holds for the whole run and no agent job slips in between.
 */
export function startProduce(projectIds: string | string[], opts?: { skipHeygen?: boolean; shuffleBroll?: boolean }): void {
  const ids = Array.isArray(projectIds) ? projectIds : [projectIds];
  const projectId = ids[0];
  const args = [...ids,
    // Avatar videos are voiced by the HeyGen voice chosen with the presenter.
    "--heygen-voice", "--renderer=ffmpeg", "--semantic-broll"];
  if (opts?.skipHeygen) args.push("--skip-heygen");
  if (opts?.shuffleBroll) args.push("--shuffle-broll");

  const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
  const cli = path.join(REPO_ROOT, "packages", "pipeline", "src", "produce-cli.ts");
  // The lock is written before the child starts: the agent worker must never claim a job in the
  // gap before the dashboard's 2 s refresher would have written it (two paid renders at once).
  writeManualRenderLock();
  renderState.rendering = true;
  renderState.lastRenderError = null;
  renderState.activeProjectId = projectId;
  renderState.activeProjectIds = ids;
  renderState.startedAt = new Date().toISOString();
  renderState.lastLine = null;
  let child: ChildProcess;
  try {
    child = spawn(process.execPath, ["--import", tsx, cli, ...args], {
      cwd: REPO_ROOT, detached: process.platform !== "win32", windowsHide: true,
    });
  } catch (err) {
    clearRenderState();
    throw err;
  }
  renderState.activeChild = child;
  const finish = (code: number | null) => {
    if (renderState.activeChild !== child || stoppingRender) return;
    const error = renderState.lastRenderError;
    clearRenderState();
    if (code === 0) return;
    // The CLI marks a failed project itself and goes on; a crash or kill leaves the rest mid-render.
    for (const id of ids) {
      const meta = loadMetadata(id);
      if (meta && (meta.status === "generating" || meta.status === "rendering")) {
        meta.status = "error";
        meta.error = error ?? `Render exited with code ${code}`;
        saveMetadata(meta);
      }
    }
  };
  child.on("close", finish);
  child.on("error", err => { renderState.lastRenderError = err.message; finish(1); });
  child.stdout?.on("data", (d) => {
    const current = ids.length > 1 ? logProjectId(String(d), ids) : null;
    if (current) renderState.activeProjectId = current;
    const line = lastLogLine(String(d));
    if (line) renderState.lastLine = line;
  });
  child.stderr?.on("data", (d) => {
    const s = String(d);
    if (s.includes("Error") || s.includes("FAILED")) renderState.lastRenderError = s.slice(0, 500);
  });
}

export async function stopProduce(): Promise<void> {
  if (stoppingRender) return stoppingRender;
  const { activeChild, activeProjectId, activeProjectIds } = renderState;
  if (!activeChild || !activeProjectId) return;
  const ids = activeProjectIds.length ? activeProjectIds : [activeProjectId];
  stoppingRender = stopProcessTree(activeChild)
    .then(() => { for (const id of ids) restoreCanceledRender(id); })
    .finally(() => {
      stoppingRender = undefined;
      if (!activeChild.pid || activeChild.exitCode !== null || activeChild.signalCode !== null) clearRenderState();
    });
  return stoppingRender;
}
