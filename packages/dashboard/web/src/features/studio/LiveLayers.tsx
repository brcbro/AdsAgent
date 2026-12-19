import { useCallback, useEffect, useRef, useState } from "react";
import type { BrollClip, Cut } from "@/lib/types";
import { cn } from "@/lib/format";
import { clampClipIn, cutAt } from "./cuts";

/*
 * Live playback of the edited cuts over the presenter clip. The presenter video is the clock (it carries the
 * voice); B-roll and music follow it. The next two shots are mounted early, so they are loaded and waiting on their
 * first frame. Should one still not be ready when its cut comes, the shot before it stays on screen instead of black.
 */
export function BrollLayer({ cuts, clips, timeMs, playing, rate }: {
  cuts: Cut[]; clips: Map<string, BrollClip>; timeMs: number; playing: boolean; rate: number;
}) {
  const now = cutAt(cuts, timeMs);
  const keyOf = (i: number) => `${i}:${cuts[i]?.clip}`;
  const [ready, setReady] = useState<ReadonlySet<string>>(new Set());
  const onReady = useCallback((key: string, on: boolean) => setReady((all) => {
    if (all.has(key) === on) return all;
    const next = new Set(all);
    if (on) next.add(key); else next.delete(key);
    return next;
  }), []);
  return [now - 1, now, now + 1, now + 2].map((i) => {
    const cut = cuts[i];
    const src = cut?.kind === "broll" ? clips.get(cut.clip ?? "")?.clipUrl : undefined;
    if (!cut || cut.kind !== "broll") return null;
    if (!src) {
      return i === now ? (
        <div key={i} className="absolute inset-0 grid place-items-center rounded-lg bg-stage-raised p-4 text-center text-sm text-white/70">
          This clip is no longer in the Library. Choose another one.
        </div>
      ) : null;
    }
    const waiting = cuts[now].kind === "broll" && !!clips.get(cuts[now].clip ?? "")?.clipUrl && !ready.has(keyOf(now));
    return <ClipShot key={keyOf(i)} id={keyOf(i)} src={src} cut={cut} timeMs={timeMs} role={i < now ? "past" : i === now ? "now" : "next"}
      visible={i === now ? !waiting : i < now && waiting} playing={playing} rate={rate} onReady={onReady} />;
  });
}

function ClipShot({ id, src, cut, timeMs, role, visible, playing, rate, onReady }: {
  id: string; src: string; cut: Cut; timeMs: number; role: "past" | "now" | "next"; visible: boolean; playing: boolean; rate: number; onReady: (id: string, on: boolean) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const sync = () => {
    const el = ref.current;
    if (!el || !el.duration) return;
    // A shot that is over keeps its last frame, in case the next one needs a moment.
    if (role === "past") { if (!el.paused) el.pause(); return; }
    const active = role === "now";
    const start = clampClipIn(cut.clipInMs ?? 0, el.duration * 1000, cut.endMs - cut.startMs);
    // A clip shorter than its cut holds its last frame.
    const target = Math.min((start + (active ? Math.max(0, timeMs - cut.startMs) : 0)) / 1000, Math.max(0, el.duration - 0.04));
    const run = active && playing && target < el.duration - 0.05;
    if (!el.seeking && Math.abs(el.currentTime - target) > (run ? 0.2 : 0.02)) el.currentTime = target;
    if (el.playbackRate !== rate) el.playbackRate = rate;
    if (run && el.paused) void el.play().catch(() => {}); // Blocked or superseded: the next sync tries again.
    if (!run && !el.paused) el.pause();
    // Ready once a picture at the right place is there; small corrections later never hide it again.
    if (el.readyState >= 2 && !el.seeking) onReady(id, true);
  };
  useEffect(sync);
  useEffect(() => () => onReady(id, false), [id, onReady]);
  return (
    <video ref={ref} src={src} muted playsInline preload="auto" onLoadedMetadata={sync} onLoadedData={sync} onSeeked={sync} aria-hidden
      data-testid={visible ? "live-broll" : undefined}
      className={cn("pointer-events-none absolute inset-0 size-full rounded-lg object-cover", !visible && "opacity-0")} />
  );
}

/** The music bed. The export levels every track to -24 LUFS and lifts the voice; this stands in for that. */
export function MusicLayer({ src, startMs, volume, timeMs, playing, rate }: {
  src: string; startMs: number; volume: number; timeMs: number; playing: boolean; rate: number;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !el.duration) return;
    el.volume = Math.min(1, Math.max(0, volume));
    if (el.playbackRate !== rate) el.playbackRate = rate;
    const target = (startMs + timeMs) / 1000;
    if (!el.seeking && Math.abs(el.currentTime - target) > 0.25) el.currentTime = target;
    if (playing && el.paused) void el.play().catch(() => {});
    if (!playing && !el.paused) el.pause();
  });
  return <audio ref={ref} src={src} preload="auto" aria-hidden />;
}
