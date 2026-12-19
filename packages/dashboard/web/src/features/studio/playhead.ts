import { useSyncExternalStore } from "react";

/*
 * Where the player is, in ms of the voice. Kept outside React state so panels can follow playback without
 * re-rendering the whole Studio on every frame.
 */
let now = 0;
let seeker: ((ms: number) => void) | null = null;
const listeners = new Set<() => void>();

export function setPlayhead(ms: number) {
  if (ms === now) return;
  now = ms;
  listeners.forEach((l) => l());
}

/** The player registers how to jump; returns the clean-up. */
export function onSeekRequest(seek: (ms: number) => void): () => void {
  seeker = seek;
  return () => { if (seeker === seek) seeker = null; };
}

export function seekTo(ms: number) { seeker?.(ms); }

/** Re-renders only when the derived value changes, e.g. the index of the line being spoken. */
export function usePlayhead<T extends string | number | boolean>(derive: (ms: number) => T): T {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => derive(now));
}
