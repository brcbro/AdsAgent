import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Pause, Play, Upload } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { cn, timecode } from "@/lib/format";
import { useInView } from "@/lib/hooks";
import { keys, useMusic, useStudioConfig } from "@/lib/queries";
import { useWaveform } from "@/lib/waveform";
import { MUSIC_MOODS, type MusicMood, type MusicTrack } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge, Chip, Hint, Input, KeyValue, Label, RangeField, Section, Select, Skeleton, SwitchRow } from "@/components/ui/primitives";
import { TONE_MUSIC_MOOD } from "./StrategySection";
import { useStudio } from "../studio-context";

function trackUrl(track: MusicTrack) {
  return track.previewUrl || `/${track.file.replace(/^\/?/, "")}`;
}

/** One shared preview player: starting a track stops the previous one; leaving the panel stops it. */
export function useTrackPreview(volume = 0.6) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => () => { audio.current?.pause(); audio.current = null; }, []);
  useEffect(() => { if (audio.current) audio.current.volume = Math.min(1, Math.max(0, volume)); }, [volume]);

  const toggle = (track: MusicTrack, onError?: () => void) => {
    if (playing === track.file) {
      audio.current?.pause();
      setPlaying(null);
      return;
    }
    audio.current?.pause();
    const a = new Audio(trackUrl(track));
    a.volume = Math.min(1, Math.max(0, volume));
    a.onended = () => { setPlaying(null); setProgress(0); };
    a.ontimeupdate = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
    audio.current = a;
    setPlaying(track.file);
    setProgress(0);
    a.play().catch(() => { setPlaying(null); onError?.(); });
  };

  const seek = (fraction: number) => {
    const a = audio.current;
    if (a?.duration) a.currentTime = fraction * a.duration;
  };

  return { playing, progress, toggle, seek };
}

/** Bars of the track's real loudness; the played part is drawn in the accent colour. Click to seek while playing. */
function Waveform({ peaks, progress, onSeek, label }: { peaks: number[] | null; progress: number; onSeek?: (f: number) => void; label: string }) {
  if (!peaks) return <div className="h-6 rounded bg-subtle animate-pulse-soft" aria-hidden />;
  const played = Math.round(progress * peaks.length);
  return (
    <svg
      viewBox={`0 0 ${peaks.length * 3} 24`}
      preserveAspectRatio="none"
      className={cn("h-6 w-full", onSeek && "cursor-pointer")}
      role={onSeek ? "slider" : "img"}
      aria-label={onSeek ? `Seek ${label}` : `${label} waveform`}
      aria-valuemin={onSeek ? 0 : undefined}
      aria-valuemax={onSeek ? 100 : undefined}
      aria-valuenow={onSeek ? Math.round(progress * 100) : undefined}
      tabIndex={onSeek ? 0 : undefined}
      onClick={onSeek ? (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        onSeek(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
      } : undefined}
      onKeyDown={onSeek ? (e) => {
        if (e.key === "ArrowRight") onSeek(Math.min(1, progress + 0.05));
        if (e.key === "ArrowLeft") onSeek(Math.max(0, progress - 0.05));
      } : undefined}
    >
      {peaks.map((p, i) => {
        const h = Math.max(2, p * 22);
        return <rect key={i} x={i * 3} y={(24 - h) / 2} width={2} height={h} rx={1} className={i < played ? "fill-accent" : "fill-line-strong"} />;
      })}
    </svg>
  );
}

export function TrackRow({ track, selected, playing, progress = 0, onSeek, onSelect, onTogglePlay, disabled }: {
  track: MusicTrack; selected?: boolean; playing: boolean; progress?: number; onSeek?: (f: number) => void;
  onSelect?: () => void; onTogglePlay: () => void; disabled?: boolean;
}) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const peaks = useWaveform(track.available ? trackUrl(track) : undefined, inView);
  return (
    <div ref={ref} className={cn(
      "flex items-center gap-3 rounded-lg border px-2.5 py-2 transition-colors",
      selected ? "border-accent bg-accent-subtle" : "border-line bg-surface hover:border-line-strong",
      !track.available && "opacity-60",
    )}>
      <button
        type="button"
        onClick={onTogglePlay}
        disabled={!track.available}
        aria-label={playing ? `Pause ${track.title}` : `Play ${track.title}`}
        className={cn("grid size-8 shrink-0 place-items-center rounded-full transition-colors", playing ? "bg-accent text-accent-fg" : "bg-subtle text-fg hover:bg-muted-surface")}
      >
        {playing ? <Pause className="size-3.5 fill-current" /> : <Play className="ml-0.5 size-3.5 fill-current" />}
      </button>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          role={onSelect ? "radio" : undefined}
          aria-checked={onSelect ? !!selected : undefined}
          disabled={disabled || !track.available || !onSelect}
          onClick={onSelect}
          className="flex w-full min-w-0 items-center gap-2 text-left disabled:cursor-default"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-fg">{track.title}</span>
            <span className="block truncate text-xs text-fg-muted">
              {track.available ? track.artist || (track.custom ? "Your track" : "Unknown artist") : "Not downloaded — run pnpm music-sync"}
              {track.mood && <> · {MUSIC_MOODS.find((m) => m.id === track.mood)?.label ?? track.mood}</>}
            </span>
          </span>
          {selected && <Check className="size-4 shrink-0 text-accent" aria-hidden />}
        </button>
        {track.available && (
          <div className="mt-1.5">
            <Waveform peaks={peaks} progress={playing ? progress : 0} onSeek={playing ? onSeek : undefined} label={track.title} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Add a licensed track with its style; it is stored under data/music and kept in the Library database. */
function AddTrack({ defaultMood, onAdded }: { defaultMood: MusicMood; onAdded: (t: MusicTrack) => void }) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [mood, setMood] = useState<MusicMood>(defaultMood);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setMood(defaultMood), [defaultMood]);

  async function upload() {
    if (!file) return;
    setBusy(true);
    try {
      const { track } = await api.uploadMusic(file, { mood, title: title.trim() || undefined, artist: artist.trim() || undefined });
      await client.invalidateQueries({ queryKey: keys.music });
      toast.success("Track added", { description: track?.title });
      if (track) onAdded(track);
      setOpen(false); setFile(null); setTitle(""); setArtist("");
    } catch (err) {
      toast.error("Couldn't add the track", { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button size="sm" variant="secondary" className="w-full" onClick={() => setOpen(true)}>
        <Upload /> Add your own track
      </Button>
    );
  }
  return (
    <div className="space-y-3 rounded-lg border border-line bg-bg p-3">
      <input ref={input} type="file" accept=".mp3,.m4a,.wav,.aac,.ogg,audio/*" className="sr-only" aria-label="Music file"
        onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, "")); }} />
      <Button size="sm" variant="secondary" className="w-full" onClick={() => input.current?.click()}>
        <Upload /> {file ? file.name : "Choose an audio file"}
      </Button>
      <div>
        <Label htmlFor="track-mood">Style</Label>
        <Select id="track-mood" value={mood} onChange={(e) => setMood(e.target.value as MusicMood)}>
          {MUSIC_MOODS.map((m) => <option key={m.id} value={m.id}>{m.label} — {m.description}</option>)}
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><Label htmlFor="track-title">Title</Label><Input id="track-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></div>
        <div><Label htmlFor="track-artist" hint="Optional">Artist</Label><Input id="track-artist" value={artist} maxLength={80} onChange={(e) => setArtist(e.target.value)} /></div>
      </div>
      <Hint>Only add music you are licensed to use in paid ads.</Hint>
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" className="flex-1" onClick={() => setOpen(false)}>Cancel</Button>
        <Button size="sm" variant="primary" className="flex-1" disabled={!file} loading={busy} onClick={() => void upload()}>Add track</Button>
      </div>
    </div>
  );
}

export function AudioPanel() {
  const { project, draft } = useStudio();
  const config = useStudioConfig().data;
  const music = useMusic();
  const m = draft.draft!.music ?? {};
  const enabled = m.enabled !== false;
  const volume = m.volume ?? 0.25;
  const tracks = music.data ?? [];
  const selected = m.file ?? tracks.find((t) => t.available)?.file;
  const preview = useTrackPreview(volume);
  const [previewError, setPreviewError] = useState(false);
  const tone = draft.draft!.creativeStrategy?.tone;
  const suggested = tone ? TONE_MUSIC_MOOD[tone] : undefined;
  const selectedMood = tracks.find((t) => t.file === selected)?.mood;
  const [mood, setMood] = useState<MusicMood | "all">(() => suggested ?? selectedMood ?? "all");
  const moodOf = (t: MusicTrack) => t.mood ?? "energetic";
  const visible = tracks.filter((t) => mood === "all" || moodOf(t) === mood);
  const choose = (t: MusicTrack) => draft.updateMusic({ file: t.file, title: `${t.title}${t.artist ? ` — ${t.artist}` : ""}`, ...(t.file !== selected ? { startOffsetMs: undefined } : {}) });

  return (
    <>
      {project.imported && <Section title="Sound"><Hint>The video keeps its own sound. If it already has music, leave background music off.</Hint></Section>}
      {!project.imported && <Section title="Voice" description={draft.draft!.videoFormat === "broll_voiceover" ? "ElevenLabs voiceover for this project." : "HeyGen voice (ElevenLabs V4) for this project."}>
        <KeyValue items={[
          { label: "Voice model", value: config?.voiceModel ?? "—" },
          { label: "Language", value: config?.voiceLanguage ?? "—" },
          { label: "Script model", value: config?.scriptModel ?? "—" },
        ]} />
        <Hint>
          Apply edits reuses the saved narration. Changing the script creates new narration on the next preview or avatar render, which uses ElevenLabs credits.
          {" "}<Link to="/settings" className="font-medium text-accent hover:underline">Voice settings</Link>
        </Hint>
      </Section>}

      <Section title="Background music">
        <SwitchRow title="Background music" description="Music bed under the narration" checked={enabled} onCheckedChange={(v) => draft.updateMusic({ enabled: v })} />
        <div className={cn("space-y-4", !enabled && "pointer-events-none opacity-50")} aria-disabled={!enabled}>
          <RangeField
            label="Music volume"
            value={Math.round(volume * 100)}
            onChange={(v) => draft.updateMusic({ volume: v / 100 })}
            min={0}
            max={100}
            unit="%"
            defaultValue={25}
            disabled={!enabled}
          />
          <SwitchRow
            title="Duck under the voice"
            description="Lower the music automatically while the narration plays"
            checked={m.duck !== false}
            disabled={!enabled}
            onCheckedChange={(v) => draft.updateMusic({ duck: v })}
          />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-fg">Part of the track</div>
              <div className="text-xs text-fg-muted" data-testid="music-start">
                {m.startOffsetMs === undefined ? "A new part is picked on the next render" : `Starts at ${timecode(m.startOffsetMs / 1000)}, kept when you re-render`}
              </div>
            </div>
            <Button size="sm" variant="secondary" disabled={!enabled || m.startOffsetMs === undefined} onClick={() => draft.updateMusic({ startOffsetMs: undefined })}>
              Pick another part
            </Button>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-fg">Track</span>
              <Badge>{tracks.filter((t) => t.available).length} available</Badge>
            </div>
            <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Music style">
              <Chip active={mood === "all"} onClick={() => setMood("all")} count={tracks.length}>All</Chip>
              {MUSIC_MOODS.map((md) => (
                <Chip key={md.id} active={mood === md.id} onClick={() => setMood(md.id)} count={tracks.filter((t) => moodOf(t) === md.id).length}>
                  {md.label}{suggested === md.id ? " ★" : ""}
                </Chip>
              ))}
            </div>
            {mood !== "all" && <Hint className="-mt-1 mb-2">{MUSIC_MOODS.find((x) => x.id === mood)?.description}{suggested === mood ? " · suggested for this video's tone" : ""}</Hint>}
            <div role="radiogroup" aria-label="Music track" className="space-y-1.5">
              {music.isPending
                ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-12" />)
                : visible.map((t) => (
                  <TrackRow
                    key={t.file}
                    track={t}
                    selected={t.file === selected}
                    playing={preview.playing === t.file}
                    progress={preview.progress}
                    onSeek={preview.seek}
                    disabled={!enabled}
                    onSelect={() => choose(t)}
                    onTogglePlay={() => preview.toggle(t, () => setPreviewError(true))}
                  />
                ))}
            </div>
            {!music.isPending && !visible.length && mood !== "all" && (
              <Hint>No {MUSIC_MOODS.find((x) => x.id === mood)?.label.toLowerCase()} tracks yet. Add licensed tracks below.</Hint>
            )}
            <div className="mt-2"><AddTrack defaultMood={mood === "all" ? (suggested ?? "corporate") : mood} onAdded={(t) => { setMood(moodOf(t)); choose(t); }} /></div>
            {previewError && <Hint className="text-warning">That track couldn't be played. Run <code className="font-mono">pnpm music-sync</code> in the project folder.</Hint>}
          </div>
        </div>
      </Section>
    </>
  );
}
