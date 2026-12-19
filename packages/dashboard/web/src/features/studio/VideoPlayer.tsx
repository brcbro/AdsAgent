import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gauge, Maximize, Minimize, Pause, Play, Repeat, Volume2, VolumeX } from "lucide-react";
import { api, videoUrl } from "@/lib/api";
import { cn, timecode } from "@/lib/format";
import { useHotkeys } from "@/lib/hooks";
import { useBrand, useBroll, usePresets } from "@/lib/queries";
import type { CutEdit } from "@/lib/types";
import { IconButton } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { useStudio } from "./studio-context";
import { aspectRatioOf } from "./aspects";
import { overlayFrame } from "../../../../../core/src/overlayModel";
import { CutStrip } from "./CutStrip";
import { BrollLayer, MusicLayer } from "./LiveLayers";
import { cutsFromBeats } from "./cuts";
import { OverlayLayer } from "./OverlayLayer";
import { overlaySpan } from "./overlays";
import { changesSinceRender } from "./renderChanges";
import { captionLines } from "../../../../../core/src/captionLines";
import { onSeekRequest, setPlayhead } from "./playhead";
import { useCaptionWords } from "./useCaptionWords";
import { CaptionWords, captionCss, withOverrides } from "./captionStyle";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const FRAME = 1 / 30;

export function VideoPlayer({ sourceClip = false }: { sourceClip?: boolean }) {
  const { project, draft, videoVersion, adjustingCaptions, inspectorTab, selectedOverlay, setSelectedOverlay } = useStudio();
  const brand = useBrand().data;
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [ratio, setRatio] = useState(() => aspectRatioOf(project.aspectRatio));
  const [failed, setFailed] = useState(false);
  const [livePreview, setLivePreview] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(0);
  const previewFrame = useRef<HTMLDivElement>(null);
  const { query: preview, words } = useCaptionWords(!sourceClip);
  const beats = useQuery({ queryKey: ["beats", project.id, videoVersion], queryFn: () => api.beats(project.id), enabled: !sourceClip, retry: false });
  const clipList = useBroll().data;
  const clips = useMemo(() => new Map((clipList ?? []).map((c) => [c.file, c])), [clipList]);
  const automatic = useMemo(() => cutsFromBeats(beats.data?.beats), [beats.data]);
  const d = draft.draft;
  const voiceover = d?.videoFormat === "broll_voiceover";
  // Cuts made for another voice, or with presenter shots in a video without one, are not used by the renderer either.
  const editFits = !!d?.edit && (!automatic || Math.abs(d.edit.durationMs - automatic.durationMs) <= 100)
    && !(voiceover && d.edit.cuts.some((c) => c.kind === "talking_head"));
  const cutList: CutEdit | null = editFits ? d!.edit! : automatic;
  const presets = usePresets().data ?? [];
  const captions = draft.draft?.captions;
  const preset = presets.find((p) => p.id === (captions?.presetId ?? "meta-clean"));
  const previewActive = !sourceClip && livePreview && !!preview.data;
  const speed = d?.outputSpeed ?? 1;
  // The rendered file runs at its export speed; cuts and captions are in the voice's own time.
  const renderedSpeed = project.renderedWith?.outputSpeed ?? project.outputSpeed ?? 1;
  const sourceMs = Math.round(time * 1000 * (previewActive ? 1 : renderedSpeed));
  /** Where to continue, in seconds, once the other video has loaded. */
  const carry = useRef<{ at: number; play: boolean } | null>(null);
  const showLive = (on: boolean) => {
    if (on === livePreview || !preview.data) return;
    const el = video.current;
    carry.current = { at: (el?.currentTime ?? 0) * (on ? renderedSpeed : 1 / renderedSpeed), play: !!el && !el.paused };
    setLivePreview(on);
  };
  // Edits that are not in the finished video yet: show them without being asked.
  const unrendered = changesSinceRender(project, d).length > 0;
  const src = sourceClip
    ? `/api/video/${encodeURIComponent(project.id)}/source.mp4?v=${encodeURIComponent(videoVersion ?? "")}`
    : previewActive ? `/api/projects/${encodeURIComponent(project.id)}/caption-preview/video?v=${encodeURIComponent(videoVersion ?? "")}` : videoUrl(project.id, videoVersion);

  useEffect(() => { if (inspectorTab === "captions" || inspectorTab === "overlays" || unrendered) showLive(true); }, [inspectorTab, preview.data, unrendered]);
  useEffect(() => {
    const element = previewFrame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setPreviewHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => { setFailed(false); }, [src]);
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // timeupdate fires about 4 times a second: too coarse for cuts and captions.
  useEffect(() => {
    if (!playing || !previewActive) return;
    let frameId = requestAnimationFrame(function tick() {
      if (video.current) setTime(video.current.currentTime);
      frameId = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frameId);
  }, [playing, previewActive]);

  const v = () => video.current;
  /** Jump to a moment of the voice. While the other video is loading, that is where it will start. */
  const seekSource = (ms: number) => {
    if (carry.current) carry.current.at = ms / 1000;
    const at = ms / 1000 / (previewActive ? 1 : renderedSpeed);
    seek(at);
    setTime(at);
  };
  // Panels follow the player and can send it somewhere (caption lines).
  useEffect(() => { if (!sourceClip) setPlayhead(sourceMs); }, [sourceMs, sourceClip]);
  const seekRef = useRef(seekSource);
  seekRef.current = seekSource;
  useEffect(() => (sourceClip ? undefined : onSeekRequest((ms) => seekRef.current(ms))), [sourceClip]);
  const durationMs = cutList?.durationMs ?? Math.round(duration * 1000 * (previewActive ? 1 : renderedSpeed));
  // Choosing an overlay that is not on screen goes to its first full moment.
  const chosen = inspectorTab === "overlays" ? d?.overlays?.find((o) => o.id === selectedOverlay) : undefined;
  useEffect(() => {
    const span = chosen && durationMs ? overlaySpan(chosen.timing, durationMs) : null;
    if (span && (sourceMs < span.startMs || sourceMs >= span.endMs)) seekSource(Math.min(span.startMs + 250, (span.startMs + span.endMs) / 2));
  }, [chosen?.id, JSON.stringify(chosen?.timing), !!durationMs]);
  const changeCuts = (edit: CutEdit | undefined, gesture: string) => {
    showLive(true);
    draft.update({ edit }, gesture);
  };
  const toggle = () => { const el = v(); if (!el) return; if (el.paused) void el.play(); else el.pause(); };
  const seek = (t: number) => { const el = v(); if (el) el.currentTime = Math.min(Math.max(0, t), el.duration || 0); };
  const step = (frames: number) => { const el = v(); if (!el) return; el.pause(); seek(el.currentTime + frames * FRAME); };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen();
  };

  useHotkeys({
    space: toggle,
    k: toggle,
    j: () => seek((v()?.currentTime ?? 0) - 5),
    l: () => seek((v()?.currentTime ?? 0) + 5),
    ",": () => step(-1),
    ".": () => step(1),
    m: () => setMuted((m) => !m),
    f: toggleFullscreen,
  }, !adjustingCaptions);

  useEffect(() => { if (v()) v()!.playbackRate = rate * (previewActive ? speed : 1); }, [rate, previewActive, speed]);
  useEffect(() => { if (v()) { v()!.muted = muted || (previewActive && !!project.muteAvatar); v()!.volume = volume; } }, [muted, volume, previewActive, project.muteAvatar]);

  const fill = duration ? (time / duration) * 100 : 0;
  const activeWord = words.findIndex((word) => time * 1000 >= word.startMs && time * 1000 < Math.max(word.endMs, word.startMs + 80));
  // The words on screen, grouped as the renderer groups them. A phrase stays up through the pauses between its words.
  const perLine = preset?.mode === "word" ? 1 : preset?.export?.words ?? 5;
  const lastSpoken = words.reduce((last, word, i) => (time * 1000 >= word.startMs ? i : last), -1);
  const lines = useMemo(() => captionLines(words, perLine), [words, perLine]);
  const span = lines.find((l) => lastSpoken >= l.from && lastSpoken < l.to);
  const lineStart = span?.from ?? 0;
  const line = span ? words.slice(span.from, span.to) : [];
  const lineOn = !!span && (perLine === 1 ? activeWord >= 0 : time * 1000 < line[line.length - 1].endMs);
  const previewRatio = aspectRatioOf(d?.aspectRatio);
  const previewScale = previewHeight / overlayFrame(d?.aspectRatio).height;
  const frameRatio = previewActive ? previewRatio : ratio;

  return (
    <div ref={frame} className="flex min-h-0 min-w-0 flex-1 flex-col bg-stage">
      {!sourceClip && preview.data && !adjustingCaptions && (
        <div className="flex justify-center pt-2.5" role="radiogroup" aria-label="What to show">
          <div className="flex rounded-full bg-white/10 p-0.5 text-xs font-medium">
            {([[true, "Your edits"], [false, "Finished video"]] as const).map(([live, label]) => (
              <button key={label} type="button" role="radio" aria-checked={livePreview === live} onClick={() => showLive(live)}
                className={cn("rounded-full px-3 py-1 transition-colors", livePreview === live ? "bg-white text-black" : "text-white/80 hover:text-white")}>{label}</button>
            ))}
          </div>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-3" style={{ containerType: "size" }}>
        <div ref={previewFrame} className="relative max-h-full max-w-full overflow-hidden rounded-lg" style={{ aspectRatio: frameRatio, width: `min(100cqw, calc(100cqh * ${frameRatio}))` }}>
          {failed ? (
            <div className="grid size-full place-items-center rounded-lg bg-stage-raised p-6 text-center text-sm text-white/60">
              The video file couldn't be loaded. It may have been moved — try Update video to render it again.
            </div>
          ) : (
            <video
              ref={video}
              src={src}
              playsInline
              preload="metadata"
              loop={loop}
              onClick={adjustingCaptions ? undefined : toggle}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                setDuration(el.duration);
                if (el.videoWidth && el.videoHeight) setRatio(el.videoWidth / el.videoHeight);
                el.playbackRate = rate * (previewActive ? speed : 1);
                if (carry.current) {
                  el.currentTime = Math.min(carry.current.at, el.duration);
                  setTime(el.currentTime);
                  if (carry.current.play) void el.play().catch(() => {});
                  carry.current = null;
                }
              }}
              onError={() => setFailed(true)}
              className={cn("size-full cursor-pointer rounded-lg bg-black shadow-lg", previewActive ? "object-cover" : "object-contain")}
              style={previewActive && d?.avatarZoom && d.avatarZoom !== 1 ? { transform: `scale(${d.avatarZoom})` } : undefined}
              aria-label={`${project.title} video`}
            />
          )}
          {previewActive && cutList && <BrollLayer cuts={cutList.cuts} clips={clips} timeMs={sourceMs} playing={playing} rate={rate * speed} />}
          {previewActive && !!d?.overlays?.length && (
            <OverlayLayer overlays={d.overlays} brand={brand} aspect={d.aspectRatio} timeMs={sourceMs} durationMs={durationMs}
              editing={inspectorTab === "overlays" && !adjustingCaptions && !draft.busy} selected={selectedOverlay} onSelect={setSelectedOverlay}
              onMove={(id, at, gesture) => draft.update((p) => ({ overlays: p.overlays?.map((o) => (o.id === id ? { ...o, ...at } : o)) }), gesture)} />
          )}
          {previewActive && d?.music?.enabled !== false && d?.music?.file && d.music.startOffsetMs !== undefined && (
            <MusicLayer key={d.music.file} src={`/${d.music.file}`} startMs={d.music.startOffsetMs} timeMs={sourceMs} playing={playing} rate={rate * speed}
              volume={muted ? 0 : (volume * (d.music.volume ?? 0.25) * 0.16) / (project.avatarVolume || 1.4)} />
          )}
          {previewActive && preset && captions?.presetId !== "none" && lineOn && (
            <div className="pointer-events-none absolute inset-x-[4%] text-center" style={{ bottom: `${captions?.bottomPercent ?? preset.bottomPercent}%` }}>
              <span style={captionCss(withOverrides(preset, captions), (captions?.fontSize ?? preset.fontSize) * previewScale, previewScale)}>
                <CaptionWords preset={withOverrides(preset, captions)} words={line.map((w) => w.word)} active={lastSpoken - lineStart} />
              </span>
            </div>
          )}
          {adjustingCaptions && <CaptionPositionOverlay ratio={frameRatio} />}
        </div>
      </div>

      <div className="flex items-center gap-1 border-t border-white/10 bg-stage-raised px-2 py-1.5 text-white sm:gap-2 sm:px-3">
        <IconButton label={playing ? "Pause (Space)" : "Play (Space)"} variant="on-dark" size="icon-sm" onClick={toggle} disabled={failed}>
          {playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}
        </IconButton>
        <span className="tabular w-[84px] shrink-0 text-center text-xs text-white/75">{timecode(time)} / {timecode(duration)}</span>
        <input
          type="range"
          className="range on-dark min-w-0 flex-1"
          min={0}
          max={duration || 0}
          step={0.01}
          value={time}
          disabled={failed || !duration}
          onChange={(e) => seek(Number(e.target.value))}
          style={{ ["--fill" as string]: `${fill}%` }}
          aria-label="Seek"
          aria-valuetext={`${timecode(time)} of ${timecode(duration)}`}
        />
        <IconButton label={muted ? "Unmute (M)" : "Mute (M)"} variant="on-dark" size="icon-sm" onClick={() => setMuted(!muted)}>
          {muted || volume === 0 ? <VolumeX /> : <Volume2 />}
        </IconButton>
        <input
          type="range"
          className="range on-dark hidden w-20 sm:block"
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }}
          style={{ ["--fill" as string]: `${(muted ? 0 : volume) * 100}%` }}
          aria-label="Volume"
        />
        <Menu
          trigger={
            <button type="button" aria-label={`Preview speed ${rate}×`} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-white/85 hover:bg-white/10">
              <Gauge className="size-4" /> <span className="tabular">{rate}×</span>
            </button>
          }
          items={[
            ...SPEEDS.map((s) => ({ label: `${s}×${s === 1 ? " (normal)" : ""}`, onSelect: () => setRate(s), icon: <span className={cn("size-1.5 rounded-full", s === rate ? "bg-accent" : "bg-transparent")} /> })),
            { label: "Only for watching", description: "To change the video itself, use More → Video speed", disabled: true, separatorBefore: true },
          ]}
        />
        <IconButton label={loop ? "Loop on" : "Loop off"} variant="on-dark" size="icon-sm" aria-pressed={loop} onClick={() => setLoop(!loop)}
          className={loop ? "bg-white/15 text-white" : undefined}>
          <Repeat />
        </IconButton>
        <IconButton label={fullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"} variant="on-dark" size="icon-sm" onClick={toggleFullscreen}>
          {fullscreen ? <Minimize /> : <Maximize />}
        </IconButton>
      </div>
      {(sourceClip || previewActive || preview.isError) && (
        <p className="bg-stage-raised px-3 pb-2 text-xs text-white/60">
          {sourceClip ? "The presenter's recording, before editing"
            : previewActive ? d?.music?.enabled !== false && d?.music?.file && d.music.startOffsetMs === undefined ? "Preview of your edits. Music is added when you update the video." : "Preview of your edits. Music level and colours can differ slightly in the finished video."
            : "Edits can't be previewed for this older video. Update it to see them."}
        </p>
      )}
      {!sourceClip && cutList && preview.data && !adjustingCaptions && (
        <CutStrip
          cuts={cutList.cuts}
          durationMs={cutList.durationMs}
          clips={clips}
          timeMs={sourceMs}
          edited={!!d?.edit}
          canShowPresenter={!voiceover}
          sourceName={project.imported ? "Original" : "Presenter"}
          disabled={draft.busy}
          note={changesSinceRender(project, d).includes("length") ? "You changed the length. Update video to join the pieces; until then these are the old cuts."
            : d?.edit && !editFits ? "Your edited cuts don't fit this voice or format, so the automatic cuts are used."
            : !d?.edit && !project.imported && changesSinceRender(project, d).some((c) => ["B-roll", "script", "format"].includes(c)) ? "These are the cuts of the last render. They are planned again when you render, because the settings changed."
            : undefined}
          onSeek={seekSource}
          onChange={(cuts, gesture) => changeCuts({ durationMs: cutList.durationMs, cuts }, gesture)}
          onReset={() => changeCuts(undefined, "reset")}
        />
      )}
    </div>
  );
}

const SNAPS = [10, 15, 18, 20, 25, 30, 35, 50];

/*
 * Drag (mouse, touch or pen) or use the arrow keys to place the caption baseline. The value is
 * saved with the project; Update video bakes it into the video.
 */
function CaptionPositionOverlay({ ratio }: { ratio: number }) {
  const { draft } = useStudio();
  const presets = usePresets().data ?? [];
  const area = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const preset = presets.find((p) => p.id === (draft.draft?.captions?.presetId ?? "meta-clean")) ?? presets[0];
  const pct = draft.draft?.captions?.bottomPercent ?? preset?.bottomPercent ?? 18;
  // Reels and Stories put their own controls over 9:16 videos only.
  const vertical = ratio < 0.6;

  const setPct = (value: number, snap: boolean) => {
    let next = Math.round(Math.min(85, Math.max(5, value)));
    if (snap) {
      const near = SNAPS.find((s) => Math.abs(s - value) <= 1.5);
      if (near !== undefined) next = near;
    }
    draft.updateCaptions({ bottomPercent: next });
  };

  const fromPointer = (e: ReactPointerEvent) => {
    const rect = area.current?.getBoundingClientRect();
    if (!rect) return;
    setPct((1 - (e.clientY - rect.top) / rect.height) * 100, !e.altKey);
  };

  return (
    <div ref={area} className="absolute inset-0 overflow-hidden rounded-lg bg-black/25 animate-fade-in"
      onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDragging(true); fromPointer(e); }}
      onPointerMove={(e) => { if (dragging) fromPointer(e); }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      style={{ touchAction: "none", cursor: "row-resize" }}
    >
      {vertical && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[14%] border-b border-dashed border-white/40 bg-[repeating-linear-gradient(135deg,rgb(255_255_255/0.07)_0_6px,transparent_6px_12px)]">
            <span className="absolute bottom-1 left-2 text-[11px] font-medium text-white/70">Top UI · keep clear (14%)</span>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[35%] border-t border-dashed border-white/30 bg-[repeating-linear-gradient(135deg,rgb(255_255_255/0.05)_0_6px,transparent_6px_12px)]">
            <span className="absolute top-1 left-2 text-[11px] font-medium text-white/60">Reels UI may overlap (Meta guidance: bottom 35%)</span>
          </div>
        </>
      )}
      {SNAPS.map((s) => (
        <div key={s} className="pointer-events-none absolute right-0 h-px w-2 bg-white/40" style={{ bottom: `${s}%` }} aria-hidden />
      ))}
      <div className="absolute inset-x-3 flex translate-y-1/2 items-center" style={{ bottom: `${pct}%` }}>
        <div className="h-0.5 flex-1 rounded bg-accent shadow-[0_0_0_1px_rgb(255_255_255/0.4)]" />
        <div
          role="slider"
          tabIndex={0}
          autoFocus
          aria-label="Caption position from bottom"
          aria-valuemin={5}
          aria-valuemax={85}
          aria-valuenow={pct}
          aria-valuetext={`${pct}% from bottom`}
          onKeyDown={(e) => {
            const delta = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
            if (!delta) return;
            e.preventDefault();
            setPct(pct + delta * (e.shiftKey ? 5 : 1), false);
          }}
          className="mx-2 flex shrink-0 cursor-row-resize items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-fg shadow-lg ring-2 ring-white/40 focus-visible:ring-white"
        >
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden><path d="m7 9 5-5 5 5M7 15l5 5 5-5" /></svg>
          Captions · {pct}%
        </div>
        <div className="h-0.5 flex-1 rounded bg-accent shadow-[0_0_0_1px_rgb(255_255_255/0.4)]" />
      </div>
      <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-xs text-white/85 whitespace-nowrap">
        Drag up or down to move the captions
      </div>
    </div>
  );
}
