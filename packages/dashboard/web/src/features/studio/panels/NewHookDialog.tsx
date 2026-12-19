import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Film, Upload } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { timecode } from "@/lib/format";
import { keys, useProjects } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Hint, Label, ProgressBar, Segmented, Select } from "@/components/ui/primitives";
import { Seconds } from "./OverlaysPanel";

const enc = encodeURIComponent;
const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** A small player with a range on it: where a part of a video starts and ends. */
function RangePlayer({ src, label, inMs, outMs, durationMs, onChange, only }: {
  src: string; label: string; inMs: number; outMs: number; durationMs: number; onChange: (r: { inMs: number; outMs: number }) => void;
  /** Edit only one end; the other stays fixed (the body always runs to the end). */
  only?: "in" | "out";
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [at, setAt] = useState(0);
  const play = (fromMs: number, forMs: number) => {
    const el = video.current;
    if (!el) return;
    el.currentTime = fromMs / 1000;
    void el.play();
    const stopAt = (fromMs + forMs) / 1000;
    const check = () => { if (el.currentTime >= stopAt) el.pause(); else if (!el.paused) requestAnimationFrame(check); };
    requestAnimationFrame(check);
  };
  const pct = (ms: number) => `${(ms / Math.max(1, durationMs)) * 100}%`;
  return (
    <div className="space-y-2">
      <div className="flex gap-3">
        <video ref={video} src={src} playsInline preload="metadata" controls aria-label={label} onTimeUpdate={(e) => setAt(e.currentTarget.currentTime * 1000)}
          className="h-56 shrink-0 rounded-md bg-black" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="relative h-2 rounded-full bg-muted-surface" aria-hidden>
            <div className="absolute inset-y-0 rounded-full bg-accent" style={{ left: pct(inMs), width: pct(outMs - inMs) }} />
            <div className="absolute -inset-y-1 w-0.5 bg-fg" style={{ left: pct(at) }} />
          </div>
          <div className="flex flex-wrap gap-3">
            {only !== "out" && <Seconds label="From" value={inMs} onChange={(v) => onChange({ inMs: Math.min(v, outMs - 500), outMs })} />}
            {only !== "in" && <Seconds label="To" value={outMs} onChange={(v) => onChange({ inMs, outMs: Math.min(durationMs, Math.max(v, inMs + 500)) })} />}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => onChange(only === "out" || (only !== "in" && at > inMs) ? { inMs, outMs: Math.min(durationMs, Math.max(at, inMs + 500)) } : { inMs: Math.min(at, outMs - 500), outMs })}>
              Use {timecode(at / 1000)} {only === "in" ? "" : only === "out" ? "" : at > inMs ? "as the end" : "as the start"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => play(Math.max(0, (only === "in" ? inMs : outMs) - 2000), 4000)}>
              Play around {only === "in" ? "the start" : "the end"}
            </Button>
          </div>
          <Hint>{s(outMs - inMs)} of {s(durationMs)}</Hint>
        </div>
      </div>
    </div>
  );
}

const useHookEnd = (projectId: string | undefined, source = "self") => useQuery({
  queryKey: ["hook-end", projectId, source], enabled: !!projectId, staleTime: 60_000,
  queryFn: () => api.hookEnd(projectId!, source),
});

/**
 * A new version of this imported ad: another opening (from another imported ad, or a newly recorded clip), then this ad
 * from where its old hook ends. The ad itself is not changed.
 */
export function NewHookDialog({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const projects = useProjects().data ?? [];
  const title = projects.find((p) => p.id === projectId)?.title ?? "";
  // Ads of the same batch ("Batch #004 Ad 24_Hook A…") share a long start of their name: those come first.
  const shared = (a: string) => { let n = 0; while (n < a.length && a[n] === title[n]) n++; return n; };
  const others = projects.filter((p) => p.imported && p.id !== projectId).sort((a, b) => shared(b.title) - shared(a.title));
  const own = useHookEnd(open ? projectId : undefined);
  const [bodyFrom, setBodyFrom] = useState<number | null>(null);
  const [from, setFrom] = useState<"ad" | "clip">("ad");
  const [other, setOther] = useState("");
  const [clip, setClip] = useState<{ source: string; durationMs: number; name: string } | null>(null);
  const [upload, setUpload] = useState<number | null>(null);
  const [range, setRange] = useState<{ inMs: number; outMs: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const theirs = useHookEnd(from === "ad" && other ? other : undefined);

  useEffect(() => { if (open) { setBodyFrom(null); setRange(null); setClip(null); setOther(others[0]?.id ?? ""); setFrom(others.length ? "ad" : "clip"); } }, [open]);
  useEffect(() => { if (own.data && bodyFrom === null) setBodyFrom(own.data.ms); }, [own.data, bodyFrom]);
  // A new source starts with its own suggested hook: from the start to where its first sentence or shot ends.
  useEffect(() => { setRange(theirs.data ? { inMs: 0, outMs: theirs.data.ms } : null); }, [theirs.data, other]);
  useEffect(() => { if (from === "clip") setRange(clip ? { inMs: 0, outMs: clip.durationMs } : null); else setRange(theirs.data ? { inMs: 0, outMs: theirs.data.ms } : null); }, [from, clip]);

  const hookSrc = from === "ad" ? (other ? `/api/projects/${enc(other)}/original` : "") : clip ? `/api/projects/${enc(projectId)}/clips/${enc(clip.source.slice(5))}` : "";
  const hookMs = from === "ad" ? theirs.data?.durationMs : clip?.durationMs;

  async function addClip(f: File) {
    setUpload(0);
    try { setClip(await api.addClip(projectId, f, setUpload)); } catch (err) { toast.error("Couldn't add the clip", { description: errorMessage(err) }); }
    finally { setUpload(null); }
  }

  async function create() {
    if (bodyFrom === null || !range) return;
    setBusy(true);
    try {
      const { projectId: id, started } = await api.newHook(projectId, {
        bodyFromMs: bodyFrom, hook: { ...(from === "ad" ? { project: other } : { source: clip!.source }), ...range },
      });
      await client.invalidateQueries({ queryKey: keys.projects });
      toast.success("New version created", { description: started ? "It is being put together now. No credits are used." : "Click Update video to put it together once the other render has finished." });
      onOpenChange(false);
      navigate(`/studio/${id}`);
    } catch (err) {
      toast.error("Couldn't create the version", { description: errorMessage(err) });
    } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }} size="xl" title="Try a new hook"
      description="Makes a new version: the new hook, then this ad from where its old hook ends. This ad stays as it is."
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={bodyFrom === null || !range} onClick={() => void create()}>Create version</Button>
      </>}>
      <div className="space-y-6">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-fg">1. Where does this ad's hook end?</h3>
          <Hint>The new version continues from here. {own.data?.from === "sentence" ? "Suggested: the end of the first sentence." : own.data?.from === "cut" ? "Suggested: the first cut, moved into a pause in the voice." : ""}</Hint>
          {own.data && bodyFrom !== null
            ? <RangePlayer src={`/api/projects/${enc(projectId)}/original`} label="This ad" inMs={bodyFrom} outMs={own.data.durationMs} durationMs={own.data.durationMs} only="in"
                onChange={(r) => setBodyFrom(r.inMs)} />
            : <ProgressBar indeterminate />}
        </section>
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-fg">2. Where does the new hook come from?</h3>
          <Segmented<"ad" | "clip"> label="New hook from" value={from} onChange={setFrom} options={[
            { value: "ad", label: <><Film /> Another imported ad</> },
            { value: "clip", label: <><Upload /> A new clip</> },
          ]} />
          {from === "ad" ? (
            others.length ? (
              <div>
                <Label htmlFor="hook-ad">Ad</Label>
                <Select id="hook-ad" value={other} onChange={(e) => setOther(e.target.value)}>
                  {others.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </Select>
              </div>
            ) : <Hint>No other imported ads yet. Open another ad from the Performance page, or use a new clip.</Hint>
          ) : (
            <div className="space-y-2">
              <input ref={file} type="file" accept="video/*,.mp4,.mov,.webm,.m4v" className="sr-only" aria-label="Hook clip"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addClip(f); }} />
              <Button variant="secondary" loading={upload !== null} onClick={() => file.current?.click()}><Upload /> {clip ? `Replace ${clip.name}` : "Choose a clip"}</Button>
              {upload !== null && <ProgressBar value={upload * 100} indeterminate={upload >= 1} />}
            </div>
          )}
          {hookSrc && range && hookMs
            ? <RangePlayer key={hookSrc} src={hookSrc} label="New hook" inMs={range.inMs} outMs={range.outMs} durationMs={hookMs} onChange={setRange} />
            : from === "ad" && other ? <ProgressBar indeterminate /> : null}
          <Hint>Its picture fills the same frame as this ad, and its loudness is matched to the rest of the ad.</Hint>
        </section>
      </div>
    </Dialog>
  );
}
