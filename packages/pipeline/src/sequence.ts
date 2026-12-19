import fs from "node:fs";
import path from "node:path";
import { adDir, ensureDir, type Beat, type ProjectMetadata, type SequencePiece, type WordTimestamp } from "@ai-ads/core";
import { resolveFfmpegBin } from "./ffmpeg-render.js";
import { FFPROBE_TIMEOUT_MS, ffmpegTimeoutMs, probeMediaDurationMs, runMedia } from "./media-exec.js";
import { parseSilenceDetect, snapToPause } from "./timing.js";

/*
 * An imported video can be made of pieces: parts of its own original and of clips added to it (a new hook, an extra
 * shot). They are joined into main.mp4, picture and sound together, so everything after that (cuts, captions,
 * overlays) works on one continuous source as before.
 */

const MIN_PIECE_MS = 300;
const userError = (message: string) => Object.assign(new Error(message), { status: 400 });

/** The video as imported. main.mp4 is that file until pieces are joined; from then on original.mp4 keeps it. */
export function originalFile(id: string): string {
  const original = path.join(adDir(id), "original.mp4");
  return fs.existsSync(original) ? original : path.join(adDir(id), "main.mp4");
}

export const clipsDir = (id: string) => path.join(adDir(id), "clips");
export const CLIP_ID = /^[A-Za-z0-9_-]{1,60}$/;

export function pieceFile(id: string, source: string): string {
  if (source === "self") return originalFile(id);
  const clip = source.match(/^clip:(.+)$/)?.[1];
  if (!clip || !CLIP_ID.test(clip)) throw userError(`Unknown piece source "${source}"`);
  return path.join(clipsDir(id), `${clip}.mp4`);
}

function readJson<T>(file: string): T | undefined {
  try { return JSON.parse(fs.readFileSync(file, "utf-8")) as T; } catch { return undefined; }
}

/** The spoken words of a source, if it was transcribed (clips keep theirs next to them). */
export function sourceWords(id: string, source: string): WordTimestamp[] {
  const file = source === "self" ? path.join(adDir(id), "transcript.json") : pieceFile(id, source).replace(/\.mp4$/, ".json");
  return readJson<{ words?: WordTimestamp[] }>(file)?.words ?? [];
}

const sequenceFile = (id: string) => path.join(adDir(id), "sequence.json");
type Joined = { key: string; words: WordTimestamp[]; durationMs: number };

/** Words of the joined pieces, while main.mp4 is joined from pieces; undefined for the plain original. */
export function joinedWords(id: string): WordTimestamp[] | undefined {
  return readJson<Joined>(sequenceFile(id))?.words;
}

/** Transcribing a joined video stores the words for the join, not for the original. */
export function storeJoinedWords(id: string, words: WordTimestamp[]): boolean {
  const joined = readJson<Joined>(sequenceFile(id));
  if (!joined) return false;
  fs.writeFileSync(sequenceFile(id), JSON.stringify({ ...joined, words }, null, 2));
  return true;
}

/** The pieces with their times made safe; a whole, untouched original counts as no pieces. */
export function normalizePieces(pieces: SequencePiece[] | undefined, lengthOf: (source: string) => number): SequencePiece[] | undefined {
  if (!pieces?.length) return undefined;
  const out = pieces.map((p) => {
    const length = lengthOf(p.source);
    const inMs = Math.max(0, Math.min(p.inMs, length));
    return { ...p, inMs, outMs: Math.max(inMs, Math.min(p.outMs, length)) };
  }).filter((p) => p.outMs - p.inMs >= MIN_PIECE_MS);
  if (!out.length) throw userError("Every piece of the video is shorter than 0.3 s. Make at least one longer.");
  const whole = out.length === 1 && out[0].source === "self" && out[0].inMs <= 40 && lengthOf("self") - out[0].outMs <= 40;
  return whole ? undefined : out;
}

/** Words of one source inside a piece, moved to where the piece sits in the joined video. */
export function piecesWords(pieces: SequencePiece[], wordsOf: (source: string) => WordTimestamp[]): WordTimestamp[] {
  let at = 0;
  return pieces.flatMap((p) => {
    const shift = at - p.inMs;
    at += p.outMs - p.inMs;
    return wordsOf(p.source)
      .filter((w) => w.startMs >= p.inMs - 20 && w.endMs <= p.outMs + 60)
      .map((w) => ({ word: w.word, startMs: Math.max(0, w.startMs + shift), endMs: Math.min(at, w.endMs + shift) }));
  });
}

async function probeSize(file: string): Promise<{ width: number; height: number }> {
  const { stdout } = await runMedia("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { timeoutMs: FFPROBE_TIMEOUT_MS });
  const [width, height] = stdout.trim().split(",").map(Number);
  return { width, height };
}

/** Integrated loudness (LUFS) of a part of a file; undefined for silence or unreadable sound. */
async function loudness(file: string, inMs: number, outMs: number): Promise<number | undefined> {
  try {
    const { stderr } = await runMedia(resolveFfmpegBin(), ["-hide_banner", "-nostats", "-ss", (inMs / 1000).toFixed(3), "-t", ((outMs - inMs) / 1000).toFixed(3),
      "-i", file, "-vn", "-af", "ebur128=framelog=quiet", "-f", "null", "-"], { timeoutMs: ffmpegTimeoutMs(outMs - inMs) });
    const value = Number(stderr.match(/Integrated loudness:\s*I:\s*(-?[\d.]+) LUFS/)?.[1]);
    return Number.isFinite(value) && value > -60 ? value : undefined;
  } catch { return undefined; }
}

/**
 * Joins the project's pieces into main.mp4 when they changed since the last join, or brings the plain original back.
 * New material is brought to the loudness of the ad's own footage, so the hook is not louder or quieter than the body.
 * Returns true when main.mp4 changed.
 */
export async function joinPieces(meta: Pick<ProjectMetadata, "id" | "sequence">, log: (msg: string) => void = () => {}): Promise<boolean> {
  const dir = adDir(meta.id);
  const main = path.join(dir, "main.mp4");
  const original = path.join(dir, "original.mp4");
  if (!fs.existsSync(original) && !fs.existsSync(main)) throw new Error("The imported video file is missing.");
  const lengths = new Map<string, number>();
  for (const p of meta.sequence ?? []) {
    const file = pieceFile(meta.id, p.source);
    if (!fs.existsSync(file)) throw userError(`A piece of this video is missing (${p.label || p.source}). Remove it and add it again.`);
    if (!lengths.has(p.source)) lengths.set(p.source, await probeMediaDurationMs(file));
  }
  if (!lengths.has("self")) lengths.set("self", await probeMediaDurationMs(originalFile(meta.id)));
  const pieces = normalizePieces(meta.sequence, (s) => lengths.get(s)!);
  // The original is kept before main.mp4 is replaced for the first time (and before its date goes into the key).
  if (pieces && !fs.existsSync(original)) fs.copyFileSync(main, original);
  const stamp = (file: string) => `${file}@${Math.round(fs.statSync(file).mtimeMs)}`;
  const key = JSON.stringify([pieces ?? null, ...(pieces ?? []).map((p) => stamp(pieceFile(meta.id, p.source)))]);
  const joined = readJson<Joined>(sequenceFile(meta.id));

  if (!pieces) {
    if (!joined) return false;
    log("Back to the original video");
    fs.copyFileSync(original, `${main}.pending`);
    fs.renameSync(`${main}.pending`, main);
    fs.rmSync(sequenceFile(meta.id), { force: true });
    return true;
  }
  if (joined?.key === key && fs.existsSync(main)) return false;

  const total = pieces.reduce((n, p) => n + p.outMs - p.inMs, 0);
  log(`Joining ${pieces.length} pieces (${(total / 1000).toFixed(1)}s)`);
  const { width, height } = await probeSize(original);
  const own = await Promise.all(pieces.filter((p) => p.source === "self").map((p) => loudness(original, p.inMs, p.outMs)));
  const target = own.find((v) => v !== undefined);
  const args = ["-v", "error", "-y"];
  const filters: string[] = [];
  for (const [i, p] of pieces.entries()) {
    const len = (p.outMs - p.inMs) / 1000;
    args.push("-ss", (p.inMs / 1000).toFixed(3), "-t", len.toFixed(3), "-i", pieceFile(meta.id, p.source));
    const level = p.source === "self" || target === undefined ? undefined : await loudness(pieceFile(meta.id, p.source), p.inMs, p.outMs);
    const gain = level === undefined ? 0 : Math.max(-12, Math.min(12, target! - level));
    // A few ms of fade at each joint, so the sound never clicks.
    const fade = Math.min(0.015, len / 4);
    filters.push(`[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=30,setsar=1,format=yuv420p,trim=duration=${len.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`);
    filters.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${gain.toFixed(2)}dB,atrim=duration=${len.toFixed(3)},apad=whole_dur=${len.toFixed(3)},`
      + `afade=t=in:d=${fade},afade=t=out:st=${(len - fade).toFixed(3)}:d=${fade},asetpts=PTS-STARTPTS[a${i}]`);
  }
  filters.push(`${pieces.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${pieces.length}:v=1:a=1[v][a]`);
  const pending = path.join(dir, "main.joining.mp4");
  await runMedia(resolveFfmpegBin(), [...args, "-filter_complex", filters.join(";"), "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-g", "30", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", pending], { timeoutMs: ffmpegTimeoutMs(total) });
  fs.renameSync(pending, main);
  const words = piecesWords(pieces, (s) => sourceWords(meta.id, s));
  fs.writeFileSync(sequenceFile(meta.id), JSON.stringify({ key, words, durationMs: await probeMediaDurationMs(main) } satisfies Joined, null, 2));
  return true;
}

/** Where the shots of a piece list begin: each piece's start is always a cut. */
export function pieceStarts(pieces: SequencePiece[] | undefined): number[] {
  let at = 0;
  return (pieces ?? []).map((p) => { const start = at; at += p.outMs - p.inMs; return start; });
}

/**
 * A sensible end for a video's hook: the first sentence when the words are known, otherwise the first cut, moved
 * into the nearest pause in the voice so the body never starts mid-word.
 */
export async function suggestHookEnd(file: string, words: WordTimestamp[], beats: Beat[], durationMs: number): Promise<{ ms: number; from: "sentence" | "cut" | "estimate" }> {
  const sentence = words.find((w, i) => /[.!?]["“”»]?$/.test(w.word) && w.endMs >= 1500 && i < words.length - 1);
  const cut = beats.find((b) => b.endMs >= 1500 && b.endMs <= Math.min(15_000, durationMs - 1500));
  const guess = sentence && sentence.endMs <= 15_000 ? { ms: sentence.endMs + 120, from: "sentence" as const }
    : cut ? { ms: cut.endMs, from: "cut" as const } : { ms: Math.min(3000, durationMs / 3), from: "estimate" as const };
  // Ads often have music under the voice, so a pause is never silent: a higher level hears through the music bed.
  let ms = guess.ms;
  for (const level of [-35, -26]) {
    const snapped = snapToPause(guess.ms, await pausesIn(file, level));
    if (snapped !== guess.ms) { ms = snapped; break; }
  }
  return { ms: Math.round(Math.min(durationMs - MIN_PIECE_MS, ms)), from: guess.from };
}

async function pausesIn(file: string, levelDb: number): Promise<ReturnType<typeof parseSilenceDetect>> {
  try {
    const { stderr } = await runMedia(resolveFfmpegBin(), ["-hide_banner", "-nostats", "-t", "20", "-i", file, "-vn", "-af", `silencedetect=noise=${levelDb}dB:d=0.12`, "-f", "null", "-"],
      { timeoutMs: ffmpegTimeoutMs(20_000) });
    // Longer than a breath is not a pause between words: at this level a quietly recorded voice reads as silence.
    return parseSilenceDetect(stderr).filter((p) => p.endMs - p.startMs <= 2500);
  } catch { return []; }
}

/** A clip added to a project (a new hook, an extra shot), stored in the same format as imported videos. */
export async function addClip(id: string, file: string, name: string, words?: WordTimestamp[]): Promise<{ source: string; durationMs: number; name: string }> {
  const { normalizeVideo } = await import("./import-video.js");
  const clip = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const out = path.join(ensureDir(clipsDir(id)), `${clip}.mp4`);
  const durationMs = await normalizeVideo(file, out);
  if (words?.length) fs.writeFileSync(out.replace(/\.mp4$/, ".json"), JSON.stringify({ name, words }, null, 2));
  else fs.writeFileSync(out.replace(/\.mp4$/, ".json"), JSON.stringify({ name, words: [] }, null, 2));
  return { source: `clip:${clip}`, durationMs, name };
}
