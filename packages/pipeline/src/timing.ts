import type { WordTimestamp } from "@ai-ads/core";
import { toSpokenGerman } from "./pronunciation.js";

/** Spread word timings by character count when no real alignment is available. */
export function proportionalWords(text: string, durationMs: number): WordTimestamp[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const totalChars = tokens.reduce((sum, w) => sum + w.length + 1, 0);
  let cursor = 0;
  return tokens.map((word) => {
    const startMs = Math.round((cursor / totalChars) * durationMs);
    cursor += word.length + 1;
    const endMs = Math.round((cursor / totalChars) * durationMs);
    return { word, startMs, endMs };
  });
}

/** Never ends a sentence: German abbreviations and titles ("z.B.", "ca.", "Dr."). */
const NEVER_ENDS = /^(?:(?:[a-zäöü]\.)+[a-zäöü]|ca|bzw|ggf|evtl|inkl|exkl|max|min|vgl|sog|bspw|ggü|vs|nr|dr|prof|mr|mrs|ms|st|tel|str)\.["»“”']?$/i;
/** Ends a sentence only when a new one clearly follows ("… und so weiter usw. Dann …"). */
const MAYBE_ENDS = /^(?:usw|etc)\.["»“”']?$/i;
const GERMAN_MONTH = /^(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)/i;

/**
 * True when `word` closes a sentence. `next` is the word after it, which tells "am 3. Mai" and
 * "usw. dann" apart from a real sentence end. Mirrors splitHook in the editor (HookSection.tsx).
 */
export function endsSentence(word: string, next?: string): boolean {
  if (!/[.!?…]["»“”']?$/.test(word)) return false;
  if (!/\.["»“”']?$/.test(word) || /[!?…]/.test(word)) return true;
  if (NEVER_ENDS.test(word)) return false;
  if (MAYBE_ENDS.test(word)) return !next || /^["»“”']?[A-ZÄÖÜ]/.test(next);
  if (/^\d+\.["»“”']?$/.test(word) && next) return !(GERMAN_MONTH.test(next) || /^[a-zäöüß]/.test(next));
  return true;
}

/** The script text with whitespace collapsed, for comparing the hook against the script. */
const squash = (s: string) => s.trim().replace(/\s+/g, " ");

/** The hook text, when it is still the start of the script (otherwise the script was edited after it was set). */
export function validHookText(scriptDe: string, hookDe: string | undefined): string | undefined {
  const hook = squash(hookDe ?? "");
  return hook && squash(scriptDe).startsWith(hook) ? hook : undefined;
}

const cleanWord = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** How far from the expected index the hook's last word may sit (TTS or subtitles may split words differently). */
const HOOK_WORD_WINDOW = 3;

/**
 * Where the hook ends: its own last word when the hook text is known, otherwise the first sentence end.
 * ElevenLabs speaks (and times) the TTS form of the text ("KI" → "K I", "20%" → "20 Prozent"), while HeyGen
 * subtitles and estimated timings follow the written script, so the hook is counted in both forms and its
 * last word is looked for near those positions.
 */
function hookEndWord(words: WordTimestamp[] | undefined, hookText?: string): { word?: WordTimestamp; from: "hook text" | "first sentence" } {
  if (!words?.length) return { from: "first sentence" };
  const written = hookText?.split(/\s+/).filter(Boolean) ?? [];
  if (written.length) {
    const spoken = toSpokenGerman(hookText!).split(/\s+/).filter(Boolean);
    const lastWords = new Set([written.at(-1)!, spoken.at(-1)!].map(cleanWord).filter(Boolean));
    let best: number | undefined;
    let bestDistance = Infinity;
    for (const expected of new Set([spoken.length - 1, written.length - 1])) {
      for (let i = Math.max(0, expected - HOOK_WORD_WINDOW); i <= Math.min(words.length - 1, expected + HOOK_WORD_WINDOW); i++) {
        if (!lastWords.has(cleanWord(words[i].word))) continue;
        const distance = Math.abs(i - expected);
        // Nearest match wins; on a tie the later word, so the hook is never cut before its own end.
        if (distance < bestDistance || (distance === bestDistance && best !== undefined && i > best)) { best = i; bestDistance = distance; }
      }
    }
    if (best !== undefined) return { word: words[best], from: "hook text" };
  }
  const i = words.findIndex((w, k) => endsSentence(w.word, words[k + 1]?.word));
  return { word: i >= 0 ? words[i] : undefined, from: "first sentence" };
}

export type HookEnd = { ms: number; from: "hook text" | "first sentence" | "fixed length"; snapped: boolean };

/**
 * When the hook finishes, so the presenter can hand over to B-roll there. The hook is the text the
 * editor marked as the hook (`hookText`), else the script's first sentence. The time is moved into the real
 * pause after it. Always leaves at least 1.5 s of B-roll and keeps the hook at least 1.5 s; falls back to `fallbackMs`.
 */
export function hookEnd(
  words: WordTimestamp[] | undefined,
  durationMs: number,
  fallbackMs: number,
  pauses?: Pause[],
  hookText?: string,
): HookEnd {
  const { word, from } = hookEndWord(words, hookText);
  const estimate = word ? word.endMs + 150 : fallbackMs;
  // Word timings are estimates (HeyGen's cues span whole lines, not words). The voice itself is exact:
  // hand over inside the real pause that follows the hook, never in the middle of a word.
  const raw = word ? snapToPause(estimate, pauses) : estimate;
  return {
    ms: Math.max(1500, Math.min(raw, Math.max(1500, durationMs - 1500))),
    from: word ? from : "fixed length",
    snapped: raw !== estimate,
  };
}

export function hookEndMs(
  words: WordTimestamp[] | undefined,
  durationMs: number,
  fallbackMs: number,
  pauses?: Pause[],
  hookText?: string,
): number {
  return hookEnd(words, durationMs, fallbackMs, pauses, hookText).ms;
}

/** A stretch of silence in the voice track. */
export type Pause = { startMs: number; endMs: number };

/** How far from the estimated hook end a real pause may sit and still count as the hook's end. */
const PAUSE_WINDOW_MS = 1000;
/** Shorter gaps are consonants and breaths, not the end of a sentence. */
const MIN_PAUSE_MS = 150;

/**
 * The middle of the real pause nearest `estimateMs` (within ±1 s), or `estimateMs` when the voice has no
 * pause there. Cutting mid-pause keeps the end of the hook and the start of the body both off the B-roll.
 */
export function snapToPause(estimateMs: number, pauses: Pause[] | undefined): number {
  let best: number | undefined;
  for (const p of pauses ?? []) {
    if (p.endMs - p.startMs < MIN_PAUSE_MS) continue;
    const mid = Math.round((p.startMs + p.endMs) / 2);
    if (Math.abs(mid - estimateMs) > PAUSE_WINDOW_MS) continue;
    if (best === undefined || Math.abs(mid - estimateMs) < Math.abs(best - estimateMs)) best = mid;
  }
  return best ?? estimateMs;
}

/** Parses ffmpeg `silencedetect` log output into pauses. */
export function parseSilenceDetect(log: string): Pause[] {
  const pauses: Pause[] = [];
  let start: number | undefined;
  for (const line of log.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) { start = Math.max(0, Number(s[1])) * 1000; continue; }
    const e = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (e && start !== undefined) { pauses.push({ startMs: Math.round(start), endMs: Math.round(Number(e[1]) * 1000) }); start = undefined; }
  }
  return pauses;
}

function srtTimeMs(t: string): number {
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(t);
  if (!m) return NaN;
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4].padEnd(3, "0").slice(0, 3));
}

/**
 * Word timings from an SRT file (HeyGen's sidecar for its own voices): each cue's span is exact,
 * words inside a cue are spread by character count. Returns [] when nothing usable is found.
 */
export function wordsFromSrt(srt: string, durationMs?: number): WordTimestamp[] {
  const words: WordTimestamp[] = [];
  for (const block of srt.replace(/\r/g, "").split(/\n\s*\n/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx < 0) continue;
    const [a, b] = lines[timeIdx].split("-->");
    const start = srtTimeMs(a); const end = srtTimeMs(b);
    const text = lines.slice(timeIdx + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;
    for (const w of proportionalWords(text, end - start)) words.push({ word: w.word, startMs: start + w.startMs, endMs: start + w.endMs });
  }
  words.sort((x, y) => x.startMs - y.startMs);
  if (durationMs) for (const w of words) { w.startMs = Math.min(w.startMs, durationMs); w.endMs = Math.min(w.endMs, durationMs); }
  return words;
}
