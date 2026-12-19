import { useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Plus, RotateCcw, Scissors, Trash2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Disclosure, Hint, KeyValue, ProgressBar, Section } from "@/components/ui/primitives";
import { IconButton } from "@/components/ui/button";
import type { SequencePiece } from "@/lib/types";
import { NewHookDialog } from "./NewHookDialog";
import { Seconds } from "./OverlaysPanel";
import { useCaptionWords } from "../useCaptionWords";
import { useStudio } from "../studio-context";

/** The Script tab of an imported video: there is no script to voice, only what it already says. */
export function ImportedPanel() {
  const { project } = useStudio();
  const { spoken } = useCaptionWords();
  const source = project.imported!;
  return (
    <>
      <HookSection />
      <LengthSection />
      {spoken.length > 0 && (
        <Section title="What the video says">
          <p className="text-sm leading-relaxed whitespace-pre-wrap text-fg-secondary" lang="de">{spoken.map((w) => w.word).join(" ")}</p>
        </Section>
      )}
      <Disclosure title="Where it came from" hint={source.from === "meta" ? "Meta ad" : "File"}>
        <KeyValue items={[
          ...(source.name ? [{ label: source.from === "meta" ? "Ad" : "File name", value: <span title={source.name}>{source.name}</span> }] : []),
          { label: "Original size", value: `${source.width} × ${source.height}` },
        ]} />
        <Hint>The untouched original stays under History.</Hint>
      </Disclosure>
    </>
  );
}

function HookSection() {
  const { project } = useStudio();
  const [open, setOpen] = useState(false);
  return (
    <Section title="Hook" description="Test another opening on this ad: from another imported ad, or a clip recorded later.">
      <Button variant="secondary" className="w-full" onClick={() => setOpen(true)}><Scissors /> Try a new hook</Button>
      <NewHookDialog projectId={project.id} open={open} onOpenChange={setOpen} />
    </Section>
  );
}

/** The pieces the video is joined from: shorten it, cut a part out, or add a clip. Update video joins them. */
function LengthSection() {
  const { project, draft } = useStudio();
  const own = useQuery({ queryKey: ["hook-end", project.id, "self"], queryFn: () => api.hookEnd(project.id), staleTime: 60_000 });
  const file = useRef<HTMLInputElement>(null);
  const [upload, setUpload] = useState<number | null>(null);
  const total = own.data?.durationMs;
  if (!total) return <Section title="Length"><ProgressBar indeterminate /></Section>;
  const pieces: SequencePiece[] = draft.draft!.sequence ?? [{ source: "self", inMs: 0, outMs: total, label: "Original", sourceMs: total }];
  const set = (next: SequencePiece[], gesture: string) => draft.update({ sequence: next }, gesture);
  const change = (i: number, patch: Partial<SequencePiece>) => set(pieces.map((p, k) => (k === i ? { ...p, ...patch } : p)), `piece:${i}`);
  const move = (i: number, by: number) => { const next = [...pieces]; [next[i], next[i + by]] = [next[i + by], next[i]]; set(next, `piece-move:${Date.now()}`); };
  const length = pieces.reduce((n, p) => n + p.outMs - p.inMs, 0);

  async function add(f: File) {
    setUpload(0);
    try {
      const clip = await api.addClip(project.id, f, setUpload);
      set([...pieces, { source: clip.source, inMs: 0, outMs: clip.durationMs, label: clip.name, sourceMs: clip.durationMs }], `piece-add:${clip.source}`);
    } catch (err) { toast.error("Couldn't add the clip", { description: errorMessage(err) }); } finally { setUpload(null); }
  }

  return (
    <Section title="Length" description={`${(length / 1000).toFixed(1)} s · the video plays these parts in order`}
      actions={draft.draft!.sequence ? <Button size="sm" variant="ghost" onClick={() => draft.update({ sequence: undefined }, "piece-reset")}><RotateCcw /> Back to the original</Button> : undefined}>
      <ol className="space-y-2" aria-label="Parts of the video">
        {pieces.map((p, i) => {
          const max = p.sourceMs ?? (p.source === "self" ? total : p.outMs);
          return (
            <li key={`${p.source}-${i}`} className="space-y-2 rounded-lg border border-line p-2.5">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg" title={p.label}>{i + 1}. {p.label || (p.source === "self" ? "Original" : "Clip")}</span>
                <IconButton label={`Move part ${i + 1} up`} size="icon-sm" disabled={!i} onClick={() => move(i, -1)}><ArrowUp /></IconButton>
                <IconButton label={`Move part ${i + 1} down`} size="icon-sm" disabled={i === pieces.length - 1} onClick={() => move(i, 1)}><ArrowDown /></IconButton>
                <IconButton label={`Remove part ${i + 1}`} size="icon-sm" disabled={pieces.length < 2} onClick={() => set(pieces.filter((_, k) => k !== i), `piece-remove:${Date.now()}`)}><Trash2 /></IconButton>
              </div>
              <div className="flex flex-wrap gap-3">
                <Seconds label="From" value={p.inMs} onChange={(v) => change(i, { inMs: Math.min(v, p.outMs - 300) })} />
                <Seconds label="To" value={p.outMs} onChange={(v) => change(i, { outMs: Math.min(max, Math.max(v, p.inMs + 300)) })} />
              </div>
            </li>
          );
        })}
      </ol>
      <input ref={file} type="file" accept="video/*,.mp4,.mov,.webm,.m4v" className="sr-only" aria-label="Clip to add"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void add(f); }} />
      <Button size="sm" variant="secondary" loading={upload !== null} onClick={() => file.current?.click()}><Plus /> Add a clip</Button>
      <Button size="sm" variant="ghost" onClick={() => set([...pieces, { source: "self", inMs: 0, outMs: total, label: "Original", sourceMs: total }], `piece-add:${Date.now()}`)}>
        <Plus /> Add a part of the original
      </Button>
      <Hint>To cut something out of the middle, split the original into two parts with a gap between them. Update video joins the parts; your cut edits and caption fixes then start fresh.</Hint>
    </Section>
  );
}
