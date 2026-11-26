import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** ffprobe only reads headers; anything slower than this is a hung process. */
export const FFPROBE_TIMEOUT_MS = 60_000;
/** Floor for a full ffmpeg encode, however short the video. */
export const FFMPEG_MIN_TIMEOUT_MS = 20 * 60_000;

/** Time allowed for an ffmpeg encode of `mediaMs` of output: 30× real time, at least 20 minutes. */
export function ffmpegTimeoutMs(mediaMs?: number): number {
  const ms = Number.isFinite(mediaMs) && mediaMs! > 0 ? mediaMs! * 30 : 0;
  return Math.max(FFMPEG_MIN_TIMEOUT_MS, Math.round(ms));
}

export type MediaRunOptions = { timeoutMs: number; maxBuffer?: number; cwd?: string };

/**
 * Runs ffmpeg/ffprobe with a hard timeout. A hung process is killed and the call fails with a clear
 * message, so a job never keeps running (and renewing its lease) forever.
 */
export async function runMedia(bin: string, args: string[], opts: MediaRunOptions): Promise<{ stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: opts.timeoutMs, killSignal: "SIGKILL", maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024, cwd: opts.cwd,
    });
    return { stdout: String(stdout), stderr: String(stderr) };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
    if (e.killed || e.signal === "SIGKILL") {
      throw new Error(`${path.basename(bin)} timed out after ${Math.round(opts.timeoutMs / 1000)}s and was stopped`);
    }
    throw err;
  }
}

/** Duration of a media file in ms via ffprobe (60 s timeout). */
export async function probeMediaDurationMs(file: string): Promise<number> {
  const { stdout } = await runMedia("ffprobe", [
    "-v", "error", "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1", file,
  ], { timeoutMs: FFPROBE_TIMEOUT_MS });
  return Math.round(parseFloat(stdout.trim()) * 1000);
}
