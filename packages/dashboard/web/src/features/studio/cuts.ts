import type { Cut, CutEdit } from "../../lib/types.js";

/** Shortest cut the editor makes (core/src/cuts.ts). */
export const MIN_CUT_MS = 300;
const FPS = 30;

/** Nearest frame, in whole ms. */
export const snap = (ms: number) => Math.round((Math.round((ms * FPS) / 1000) * 1000) / FPS);

/** The cuts of the last automatic plan, as editable cuts. Null when the project has none yet. */
export function cutsFromBeats(beats: Array<Omit<Cut, "clip"> & { clipPath?: string }> | undefined): CutEdit | null {
  if (!beats?.length) return null;
  const cuts = beats.map((b): Cut => (b.kind === "broll" && b.clipPath
    ? { startMs: b.startMs, endMs: b.endMs, kind: "broll", clip: b.clipPath, clipInMs: Math.max(0, Math.round(b.clipInMs ?? 0)) }
    : { startMs: b.startMs, endMs: b.endMs, kind: "talking_head" }));
  return { durationMs: cuts[cuts.length - 1].endMs, cuts };
}

export function cutAt(cuts: Cut[], ms: number): number {
  const i = cuts.findIndex((c) => ms < c.endMs);
  return i === -1 ? cuts.length - 1 : i;
}

export const lengthOf = (c: Cut) => c.endMs - c.startMs;
const replace = (cuts: Cut[], at: number, remove: number, ...add: Cut[]) => [...cuts.slice(0, at), ...add, ...cuts.slice(at + remove)];

/** Moves the cut point between `i` and `i + 1`. The footage on both sides stays in sync; only the switch moves. */
export function moveBoundary(cuts: Cut[], i: number, toMs: number): Cut[] {
  const [a, b] = [cuts[i], cuts[i + 1]];
  if (!a || !b) return cuts;
  const at = Math.min(b.endMs - MIN_CUT_MS, Math.max(a.startMs + MIN_CUT_MS, snap(toMs)));
  // Two cuts too short to share any room stay as they are.
  if (at < a.startMs + MIN_CUT_MS || at === a.endMs) return cuts;
  const next: Cut = { ...b, startMs: at };
  if (b.kind === "broll") next.clipInMs = Math.max(0, (b.clipInMs ?? 0) + at - b.startMs);
  return replace(cuts, i, 2, { ...a, endMs: at }, next);
}

export function canSplit(cuts: Cut[], ms: number): boolean {
  const c = cuts[cutAt(cuts, ms)];
  const at = snap(ms);
  return !!c && at - c.startMs >= MIN_CUT_MS && c.endMs - at >= MIN_CUT_MS;
}

export function splitAt(cuts: Cut[], ms: number): Cut[] {
  if (!canSplit(cuts, ms)) return cuts;
  const i = cutAt(cuts, ms);
  const c = cuts[i];
  const at = snap(ms);
  const second: Cut = { ...c, startMs: at };
  if (c.kind === "broll") second.clipInMs = (c.clipInMs ?? 0) + at - c.startMs;
  return replace(cuts, i, 1, { ...c, endMs: at }, second);
}

/** Removes a cut; the one before it (or, for the first, the one after) fills the time, so the voice stays in place. */
export function removeCut(cuts: Cut[], i: number): Cut[] {
  if (cuts.length < 2 || !cuts[i]) return cuts;
  if (i === 0) return replace(cuts, 0, 2, { ...cuts[1], startMs: 0 });
  return replace(cuts, i - 1, 2, { ...cuts[i - 1], endMs: cuts[i].endMs });
}

/** Swaps what two neighbouring cuts show; the cut points stay. */
export function swapContent(cuts: Cut[], i: number, j: number): Cut[] {
  if (!cuts[i] || !cuts[j]) return cuts;
  const at = (slot: Cut, content: Cut): Cut => ({ ...content, startMs: slot.startMs, endMs: slot.endMs });
  return cuts.map((c, k) => (k === i ? at(c, cuts[j]) : k === j ? at(c, cuts[i]) : c));
}

export function setClip(cuts: Cut[], i: number, clip: string): Cut[] {
  return cuts.map((c, k) => (k === i ? { startMs: c.startMs, endMs: c.endMs, kind: "broll", clip, clipInMs: 0 } : c));
}

export function setPresenter(cuts: Cut[], i: number): Cut[] {
  return cuts.map((c, k) => (k === i ? { startMs: c.startMs, endMs: c.endMs, kind: "talking_head" } : c));
}

export function setClipIn(cuts: Cut[], i: number, clipInMs: number): Cut[] {
  return cuts.map((c, k) => (k === i ? { ...c, clipInMs: Math.max(0, Math.round(clipInMs)) } : c));
}

/** Where in the clip a shot really starts: never so late that the clip ends first (as the renderer does). */
export function clampClipIn(clipInMs: number, clipMs: number, cutMs: number): number {
  return Math.max(0, Math.min(clipInMs, Math.floor(clipMs - cutMs)));
}
