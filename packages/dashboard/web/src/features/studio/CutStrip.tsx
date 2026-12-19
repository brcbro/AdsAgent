import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Film, RotateCcw, Scissors, Trash2, UserRound } from "lucide-react";
import { clipTitle, cn } from "@/lib/format";
import { SafeImage } from "@/components/ui/safe-image";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { BrollClip, Cut } from "@/lib/types";
import { BrollBrowser } from "./BrollBrowser";
import {
  MIN_CUT_MS, canSplit, clampClipIn, cutAt, lengthOf, moveBoundary, removeCut, setClip, setClipIn, setPresenter, splitAt, swapContent,
} from "./cuts";

const sec = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Lengths of clips in ms, read once from the files and kept, so a shot's tools are complete the moment it starts. */
const clipLengths = new Map<string, number>();

function useClipLengths(sources: string[]): Map<string, number> {
  const [, loaded] = useState(0);
  const wanted = sources.join("\n");
  useEffect(() => {
    let live = true;
    const queue = wanted.split("\n").filter((src) => src && !clipLengths.has(src));
    // Two at a time: enough to stay ahead of playback without crowding out the clips being shown.
    const next = () => {
      const src = live ? queue.shift() : undefined;
      if (!src) return;
      const el = document.createElement("video");
      const done = () => { el.onloadedmetadata = null; el.onerror = null; el.removeAttribute("src"); el.load(); if (live) loaded((n) => n + 1); next(); };
      el.preload = "metadata";
      el.onloadedmetadata = () => { if (Number.isFinite(el.duration)) clipLengths.set(src, el.duration * 1000); done(); };
      el.onerror = done;
      el.src = src;
    };
    next();
    next();
    return () => { live = false; };
  }, [wanted]);
  return clipLengths;
}

/**
 * The video's shots in order, to scale. Click to jump to a shot and select it, drag the line between two shots to
 * move the cut, and use the tools below for the selected shot. `onChange` gets the new cuts and the gesture's name,
 * so a whole drag is one undo step.
 */
export function CutStrip({ cuts, durationMs, clips, timeMs, edited, canShowPresenter, sourceName = "Presenter", disabled, note, onSeek, onChange, onReset }: {
  cuts: Cut[]; durationMs: number; clips: Map<string, BrollClip>; timeMs: number; edited: boolean; canShowPresenter: boolean;
  /** What the shots without B-roll show. */
  sourceName?: string;
  disabled?: boolean; note?: string; onSeek: (ms: number) => void; onChange: (cuts: Cut[], gesture: string) => void; onReset: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<{ i: number; from: Cut[]; id: string } | null>(null);
  const gesture = useRef(0);
  const [picking, setPicking] = useState<number | null>(null);
  // The shot under the playhead is the selected one, so the tools always act on what is on screen.
  const selected = cutAt(cuts, timeMs);
  const cut = cuts[selected];
  const clip = cut.kind === "broll" ? clips.get(cut.clip ?? "") : undefined;
  const urlOf = (c: Cut) => (c.kind === "broll" ? clips.get(c.clip ?? "")?.clipUrl : undefined) ?? "";
  const clipMs = useClipLengths([...new Set(cuts.map(urlOf))]).get(clip?.clipUrl ?? "");
  const len = lengthOf(cut);
  // Two shots of the source next to each other are one continuous piece: swapping them changes nothing.
  const sameSource = (i: number, j: number) => cuts[i]?.kind === "talking_head" && cuts[j]?.kind === "talking_head";
  const pct = (ms: number) => `${(ms / durationMs) * 100}%`;
  const msAt = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    return Math.min(durationMs - 1, Math.max(0, ((clientX - r.left) / r.width) * durationMs));
  };
  /** One-off edits each get their own undo step. */
  const edit = (next: Cut[]) => { if (next !== cuts) onChange(next, `cut:${++gesture.current}`); };
  const name = (c: Cut) => (c.kind === "broll" ? clipTitle(clips.get(c.clip ?? "")?.name ?? c.clip?.split(/[\\/]/).at(-1) ?? "B-roll") : sourceName);

  return (
    <section aria-label="Timeline" className="border-t border-white/10 bg-stage-raised px-3 pt-2 pb-2.5 text-white">
      <div className="mb-1.5 flex items-baseline gap-2 text-xs"><h2 className="font-semibold">Timeline</h2><span className="truncate text-white/60 max-sm:hidden">Click a shot to change it. Drag the line between two shots to move the cut.</span></div>
      <div ref={bar} className="relative h-12 touch-none select-none" data-testid="cut-bar">
        {cuts.map((c, i) => {
          const image = c.kind === "broll" ? clips.get(c.clip ?? "")?.previewUrl : undefined;
          return (
            <button
              key={i}
              type="button"
              aria-label={`Cut ${i + 1}: ${name(c)}, ${sec(lengthOf(c))}`}
              aria-current={i === selected ? "true" : undefined}
              // A click lands where it was made; the keyboard goes to the start of the shot.
              onClick={(e) => onSeek(e.detail ? Math.max(c.startMs, Math.min(c.endMs - 1, msAt(e.clientX))) : c.startMs)}
              className={cn("absolute inset-y-0 overflow-hidden rounded-md border text-left", c.kind === "broll" ? "bg-black" : "bg-accent/60",
                i === selected ? "z-[1] border-white ring-1 ring-white" : "border-stage-raised hover:border-white/50")}
              style={{ left: pct(c.startMs), width: pct(lengthOf(c)) }}
            >
              {c.kind === "broll" && <SafeImage src={image ?? undefined} alt="" className="absolute inset-0 size-full object-cover opacity-70" fallback={<Film className="m-1 size-3.5" />} />}
              <span className="absolute inset-x-1 bottom-0.5 flex items-center gap-1 truncate text-[11px] font-medium [text-shadow:0_1px_2px_rgb(0_0_0)]">
                {c.kind === "talking_head" && <UserRound className="size-3 shrink-0" aria-hidden />}{sec(lengthOf(c))}
              </span>
            </button>
          );
        })}
        {!disabled && cuts.slice(0, -1).map((c, i) => (
          <div
            key={i}
            role="slider"
            tabIndex={0}
            aria-label={`Cut point ${i + 1}`}
            aria-valuemin={Math.round(c.startMs + MIN_CUT_MS)}
            aria-valuemax={Math.round(cuts[i + 1].endMs - MIN_CUT_MS)}
            aria-valuenow={Math.round(c.endMs)}
            aria-valuetext={sec(c.endMs)}
            className="group absolute inset-y-0 z-[2] w-3 -translate-x-1/2 cursor-col-resize focus-visible:outline-none"
            style={{ left: pct(c.endMs) }}
            onPointerDown={(e) => { e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { i, from: cuts, id: `drag:${++gesture.current}` }; }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              // Always from where the drag began, so dragging back restores the shot exactly.
              const next = moveBoundary(d.from, d.i, msAt(e.clientX));
              onChange(next, d.id);
              onSeek(next[d.i + 1].startMs);
            }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
            onKeyDown={(e) => {
              const delta = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
              if (!delta) return;
              e.preventDefault();
              const next = moveBoundary(cuts, i, c.endMs + (delta * (e.shiftKey ? 10 : 1) * 1000) / 30);
              if (next !== cuts) { onChange(next, `nudge:${i}`); onSeek(next[i + 1].startMs); }
            }}
          >
            <div className="mx-auto h-full w-1 rounded bg-white/0 transition-colors group-hover:bg-white group-focus-visible:bg-white" />
          </div>
        ))}
        <div className="pointer-events-none absolute -inset-y-1 z-[3] w-0.5 -translate-x-1/2 rounded bg-danger" style={{ left: pct(Math.min(timeMs, durationMs)) }} aria-hidden />
      </div>

      {/* Every tool keeps its place and size for every shot: the edit section must not move while the video plays. */}
      <div className="mt-2 text-xs" data-testid="shot-tools">
        <div className="flex h-5 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-white/80" data-testid="selected-cut" title={name(cut)}>
            <strong className="font-semibold text-white">Shot {selected + 1} of {cuts.length}</strong> · {name(cut)}
          </p>
          <button type="button" disabled={disabled || !edited} onClick={onReset}
            className={cn("inline-flex shrink-0 items-center gap-1 font-medium text-white/80 hover:text-white", !edited && "invisible")}><RotateCcw className="size-3.5" aria-hidden /> Reset to automatic</button>
        </div>
        <div className="mt-1 -ml-2 flex flex-wrap items-center gap-x-1">
          <Button size="sm" variant="on-dark" className="min-w-32 justify-start" disabled={disabled} onClick={() => setPicking(selected)}><Film /> {cut.kind === "broll" ? "Change clip" : "Use B-roll"}</Button>
          {canShowPresenter && (
            <Button size="sm" variant="on-dark" disabled={disabled || cut.kind !== "broll"} onClick={() => edit(setPresenter(cuts, selected))}><UserRound /> Show {sourceName.toLowerCase()}</Button>
          )}
          <Button size="sm" variant="on-dark" disabled={disabled || !canSplit(cuts, timeMs)} onClick={() => edit(splitAt(cuts, timeMs))}><Scissors /> Split here</Button>
          <Button size="sm" variant="on-dark" disabled={disabled || selected >= cuts.length - 1 || sameSource(selected, selected + 1)}
            onClick={() => { edit(swapContent(cuts, selected, selected + 1)); onSeek(cuts[selected + 1].startMs); }}><ArrowLeftRight /> Swap with next</Button>
          <Button size="sm" variant="on-dark" disabled={disabled || cuts.length < 2} onClick={() => edit(removeCut(cuts, selected))}
            title={sameSource(selected, selected ? selected - 1 : 1) ? "Joins this shot with the one next to it" : "The shot next to it fills the time"}><Trash2 /> Remove</Button>
        </div>
        <div className="mt-1 flex h-6 items-center gap-2 text-white/80">
          {cut.kind !== "broll" ? <span className="text-white/50">{sourceName} on screen</span>
            : clipMs === undefined ? <span className="text-white/50">Clip starts at …</span>
            : clipMs - len > 50 ? (
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <span className="shrink-0">Clip starts at</span>
                <input type="range" className="range on-dark min-w-0 flex-1" min={0} max={Math.floor(clipMs - len)} step={33} disabled={disabled}
                  value={clampClipIn(cut.clipInMs ?? 0, clipMs, len)}
                  style={{ ["--fill" as string]: `${(clampClipIn(cut.clipInMs ?? 0, clipMs, len) / (clipMs - len)) * 100}%` }}
                  // Show the shot's first frame while choosing where it starts.
                  onChange={(e) => { onChange(setClipIn(cuts, selected, Number(e.target.value)), `in:${selected}`); onSeek(cut.startMs); }} />
                <span className="tabular w-20 shrink-0 text-right">{sec(clampClipIn(cut.clipInMs ?? 0, clipMs, len))} of {sec(clipMs)}</span>
              </label>
            ) : len - clipMs > 50 ? <span className="truncate text-amber-300">Clip is only {sec(clipMs)} long: its last frame stays until the next shot.</span>
            : <span className="text-white/50">The whole clip is used</span>}
        </div>
      </div>
      {note && <p className="mt-1.5 text-xs text-white/70">{note}</p>}

      <Dialog open={picking !== null} onOpenChange={(o) => { if (!o) setPicking(null); }} size="xl" title={`Choose a clip for cut ${(picking ?? 0) + 1}`}
        description="Hover to play, click to use it. Only this cut changes.">
        {picking !== null && <BrollBrowser onPick={(c) => { edit(setClip(cuts, picking, c.file)); setPicking(null); }} />}
      </Dialog>
    </section>
  );
}
