import { useMemo, useRef, useState } from "react";
import { SafeImage } from "@/components/ui/safe-image";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, ChevronLeft, ChevronRight, Clapperboard, FolderOpen, Pin, PinOff } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { clipTitle, cn } from "@/lib/format";
import { keys, useBroll } from "@/lib/queries";
import type { BrollClip } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Badge, Chip, EmptyState, KeyValue, SearchInput, Select, Skeleton } from "@/components/ui/primitives";
import { Tip } from "@/components/ui/tooltip";

/** The agent's categories; the Library may add folders, which show up through the catalog. */
/** Same as BROLL_CATEGORIES in packages/pipeline/src/broll-match.ts. */
export const BROLL_CATEGORIES = ["Trading", "Lifestyle", "Deep Work", "Community", "Business", "Office", "Family", "Daily Life", "Health"];
const NEEDS_REVIEW = "@review";

/** Categories offered for confirming or correcting a clip: the fixed four plus anything already in the catalog. */
export function categoryOptions(clips: BrollClip[]): string[] {
  const names = new Set(BROLL_CATEGORIES);
  for (const c of clips) if (c.category && c.category !== "Other" && c.category !== "Unsorted") names.add(c.category);
  return [...names];
}

/** Human confirm/correct of a clip's category; the catalog cache is patched from the server's reply. */
export function useSetClipCategory() {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  /** Resolves to the saved clip (its file moves to the new category's folder), or null. */
  const setCategory = async (clip: BrollClip, category: string): Promise<BrollClip | null> => {
    if (category === clip.category && !clip.needsReview) return null;
    setBusy(clip.file);
    try {
      const updated = await api.setBrollCategory(clip.file, category);
      queryClient.setQueryData<BrollClip[]>(keys.broll, (prev) => prev?.map((c) => (c.file === clip.file ? updated : c)));
      toast.success(`${clipTitle(clip.name)} → ${category}`);
      return updated;
    } catch (err) {
      toast.error("Couldn't change the category", { description: errorMessage(err) });
      return null;
    } finally { setBusy(null); }
  };
  return { setCategory, busy };
}

/** Per-project clip choices; when given, cards can be pinned or excluded. */
export interface ClipChoices {
  pinned: string[];
  excluded: string[];
  /** Set one clip's state; implemented against the latest saved lists so rapid clicks never drop a choice. */
  setState: (file: string, next: ClipState) => void;
}

export type ClipState = "pinned" | "excluded" | null;
type Filter = "" | "@pinned" | "@excluded" | typeof NEEDS_REVIEW;

function stateOf(choices: ClipChoices | undefined, file: string): ClipState {
  if (choices?.pinned.includes(file)) return "pinned";
  if (choices?.excluded.includes(file)) return "excluded";
  return null;
}

/** Pinning removes an exclusion and vice versa; null clears both. */
export function applyClipState(lists: { pinned: string[]; excluded: string[] }, file: string, next: ClipState) {
  const pinned = lists.pinned.filter((f) => f !== file);
  const excluded = lists.excluded.filter((f) => f !== file);
  if (next === "pinned") pinned.push(file);
  if (next === "excluded") excluded.push(file);
  return { pinned, excluded };
}

function setClipState(choices: ClipChoices, file: string, next: ClipState) {
  choices.setState(file, next);
}

/** Searchable B-roll grid with hover-to-play cards and a full preview dialog. */
export function BrollBrowser({ compact, choices, onPick }: {
  compact?: boolean; choices?: ClipChoices;
  /** Choosing mode: clicking a clip hands it over instead of opening its details. */
  onPick?: (clip: BrollClip) => void;
}) {
  const broll = useBroll();
  // Clips still waiting for the classifier move to another folder soon, so they cannot be chosen yet.
  const clips = useMemo(() => (onPick ? (broll.data ?? []).filter((c) => !c.pending) : broll.data ?? []), [broll.data, !!onPick]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("");
  // Track the open clip by file, not by position: confirming a category or a catalog poll can reorder the list.
  const [openFile, setOpenFile] = useState<string | null>(null);
  const review = useSetClipCategory();
  const options = useMemo(() => categoryOptions(clips), [clips]);
  const needsReview = useMemo(() => clips.filter((c) => c.needsReview && !c.pending).length, [clips]);

  const counts = useMemo(() => clips.reduce<Record<string, number>>((all, c) => ({ ...all, [c.category]: (all[c.category] ?? 0) + 1 }), {}), [clips]);
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    const byCategory = (c: BrollClip) => {
      const filter = category as Filter | string;
      if (filter === "@pinned") return stateOf(choices, c.file) === "pinned";
      if (filter === "@excluded") return stateOf(choices, c.file) === "excluded";
      if (filter === NEEDS_REVIEW) return !!c.needsReview && !c.pending;
      return !filter || c.category === filter;
    };
    return clips.filter((c) => byCategory(c) && (!q || [clipTitle(c.name), c.category, c.description ?? "", ...(c.tags ?? [])].join(" ").toLowerCase().includes(q)));
  }, [clips, query, category, choices]);

  // In the preview dialog, a category change that drops the clip out of the current filter
  // (e.g. confirming it under "Needs review") moves on to the next clip in the list.
  const dialogReview: Review = {
    busy: review.busy,
    setCategory: async (clip, next) => {
      const before = filtered;
      const index = before.findIndex((c) => c.file === clip.file);
      const updated = await review.setCategory(clip, next);
      if (!updated) return null;
      const leaves = category === NEEDS_REVIEW || (!!category && !category.startsWith("@") && next !== category);
      if (leaves && index !== -1) {
        const rest = before.filter((c) => c.file !== clip.file);
        setOpenFile(rest.length ? (rest[index] ?? rest[0]).file : null);
      } else {
        // Still in the list: follow the clip to its new path.
        setOpenFile((open) => (open === clip.file ? updated.file : open));
      }
      return updated;
    },
  };

  if (broll.isPending) {
    return <div className={cn("grid gap-2", compact ? "grid-cols-2" : "grid-cols-[repeat(auto-fill,minmax(180px,1fr))]")}>{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-video" />)}</div>;
  }
  if (!clips.length) {
    return (
      <EmptyState
        icon={<FolderOpen />}
        title="No B-roll clips yet"
        description={<>Copy MP4, MOV or WebM clips into <code className="font-mono">data/broll/clips/&lt;Category&gt;/</code>, then run <code className="font-mono">pnpm broll-catalog</code>.</>}
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className={cn("flex gap-2", compact ? "flex-col" : "flex-col sm:flex-row sm:items-center")}>
        <SearchInput value={query} onChange={setQuery} placeholder="Search clips and tags" className={compact ? undefined : "sm:w-72"} />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter clips">
          <Chip active={!category} onClick={() => setCategory("")} count={clips.length}>All</Chip>
          {choices && <Chip active={category === "@pinned"} onClick={() => setCategory(category === "@pinned" ? "" : "@pinned")} count={choices.pinned.length}>Pinned</Chip>}
          {choices && <Chip active={category === "@excluded"} onClick={() => setCategory(category === "@excluded" ? "" : "@excluded")} count={choices.excluded.length}>Excluded</Chip>}
          {needsReview > 0 && <Chip active={category === NEEDS_REVIEW} onClick={() => setCategory(category === NEEDS_REVIEW ? "" : NEEDS_REVIEW)} count={needsReview}>Needs review</Chip>}
          {Object.entries(counts).map(([name, n]) => (
            <Chip key={name} active={category === name} onClick={() => setCategory(category === name ? "" : name)} count={n}>{name}</Chip>
          ))}
        </div>
      </div>
      <p className="text-xs text-fg-muted" aria-live="polite">
        {filtered.length} clips · hover to play{choices ? ", pin to always use, exclude to never use" : onPick ? ", click to use" : ", click for details"}
      </p>
      {filtered.length ? (
        <ul className={cn("grid gap-2", compact ? "grid-cols-2" : "grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3")}>
          {filtered.map((clip) => (
            <li key={clip.file} className="[content-visibility:auto] [contain-intrinsic-size:auto_160px]">
              <ClipCard clip={clip} choices={choices} picking={!!onPick} onOpen={() => (onPick ? onPick(clip) : setOpenFile(clip.file))} options={options} review={review} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-fg-muted">No clips match. Try another search or filter.</p>
      )}
      <ClipPreviewDialog clips={filtered} all={clips} file={openFile} onFileChange={setOpenFile} choices={choices} options={options} review={dialogReview} />
    </div>
  );
}

type Review = ReturnType<typeof useSetClipCategory>;

/** Confidence as a percentage label, e.g. "54%". */
function pct(confidence: number | undefined): string { return `${Math.round((confidence ?? 0) * 100)}%`; }

/** Confirm/correct dropdown shown on flagged cards and in the preview dialog. */
function CategorySelect({ clip, options, review, className, id }: { clip: BrollClip; options: string[]; review: Review; className?: string; id?: string }) {
  const known = options.includes(clip.category) ? options : [clip.category, ...options];
  return (
    <Select id={id} aria-label={`Category for ${clipTitle(clip.name)}`} value={clip.category} disabled={review.busy === clip.file || !!clip.pending}
      onChange={(e) => void review.setCategory(clip, e.target.value)} className={cn("h-8 text-xs", className)}>
      {known.map((c) => <option key={c} value={c} disabled={c === "Other" || c === "Unsorted"}>{c === "Other" || c === "Unsorted" ? `${c} (choose one)` : c}</option>)}
    </Select>
  );
}

function ClipCard({ clip, onOpen, picking, choices, options, review }: { clip: BrollClip; onOpen: () => void; picking?: boolean; choices?: ClipChoices; options: string[]; review: Review }) {
  const video = useRef<HTMLVideoElement>(null);
  const [hover, setHover] = useState(false);
  const title = clipTitle(clip.name);
  const state = stateOf(choices, clip.file);
  const flagged = !!clip.needsReview && !clip.pending;

  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-lg border bg-surface transition-all duration-150 hover:shadow-md",
        state === "pinned" ? "border-accent ring-2 ring-accent/20" : flagged ? "border-warning/50" : "border-line hover:border-line-strong",
      )}
      data-needs-review={flagged || undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => { setHover(false); video.current?.pause(); }}
    >
      <button
        type="button"
        onClick={onOpen}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        className="block w-full text-left"
        aria-label={`${picking ? "Use" : "Preview"} ${title}${state ? ` (${state})` : ""}`}
      >
        <div className={cn("relative aspect-video overflow-hidden bg-stage", state === "excluded" && "opacity-40 grayscale")}>
          <SafeImage src={clip.previewUrl ?? undefined} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            fallback={<Clapperboard className="m-auto size-5 text-white/40" />} />
          {hover && clip.clipUrl && state !== "excluded" && (
            <video ref={video} src={clip.clipUrl} autoPlay muted loop playsInline className="absolute inset-0 size-full object-cover animate-fade-in" aria-hidden />
          )}
          <Badge className="absolute top-1.5 left-1.5 border-transparent bg-black/60 text-white">{clip.category}</Badge>
          {clip.pending && <Badge tone="info" dot pulse className="absolute bottom-1.5 left-1.5">Classifying…</Badge>}
          {flagged && <Badge tone="warning" className="absolute bottom-1.5 left-1.5">Review · {pct(clip.confidence)}</Badge>}
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-2">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg" title={title}>{title}</span>
          {state === "pinned" && <Badge tone="accent"><Pin className="size-3" /> Pinned</Badge>}
          {state === "excluded" && <Badge tone="danger"><Ban className="size-3" /> Excluded</Badge>}
        </div>
      </button>
      {flagged && (
        <div className="flex items-center gap-2 border-t border-warning/30 bg-warning-subtle px-2.5 py-1.5">
          <span className="shrink-0 text-xs text-warning">Confirm:</span>
          <CategorySelect clip={clip} options={options} review={review} className="min-w-0 flex-1" />
        </div>
      )}
      {choices && (
        <div className={cn("absolute top-1.5 right-1.5 flex gap-1 transition-opacity", state ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100")}>
          <Tip content={state === "pinned" ? "Unpin" : "Pin — always use this clip"}>
            <button type="button" aria-pressed={state === "pinned"} aria-label={state === "pinned" ? `Unpin ${title}` : `Pin ${title}`}
              onClick={() => setClipState(choices, clip.file, state === "pinned" ? null : "pinned")}
              className={cn("grid size-7 place-items-center rounded-md shadow-sm", state === "pinned" ? "bg-accent text-accent-fg" : "bg-surface/90 text-fg hover:bg-surface")}>
              {state === "pinned" ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
            </button>
          </Tip>
          <Tip content={state === "excluded" ? "Allow this clip again" : "Exclude — never use this clip"}>
            <button type="button" aria-pressed={state === "excluded"} aria-label={state === "excluded" ? `Allow ${title}` : `Exclude ${title}`}
              onClick={() => setClipState(choices, clip.file, state === "excluded" ? null : "excluded")}
              className={cn("grid size-7 place-items-center rounded-md shadow-sm", state === "excluded" ? "bg-danger text-danger-fg" : "bg-surface/90 text-fg hover:bg-surface")}>
              <Ban className="size-3.5" />
            </button>
          </Tip>
        </div>
      )}
    </div>
  );
}

function ClipPreviewDialog({ clips, all, file, onFileChange, choices, options, review }: {
  clips: BrollClip[]; all: BrollClip[]; file: string | null; onFileChange: (file: string | null) => void;
  choices?: ClipChoices; options: string[]; review: Review;
}) {
  const index = file === null ? -1 : clips.findIndex((c) => c.file === file);
  // A clip that left the filtered list stays open (looked up in the whole catalog) until the user moves on.
  const clip = file === null ? undefined : index !== -1 ? clips[index] : all.find((c) => c.file === file);
  const go = (delta: number) => {
    if (!clips.length) return;
    onFileChange(clips[index === -1 ? 0 : (index + delta + clips.length) % clips.length].file);
  };
  const state = clip ? stateOf(choices, clip.file) : null;
  return (
    <Dialog
      open={!!clip}
      onOpenChange={(o) => { if (!o) onFileChange(null); }}
      title={clip ? clipTitle(clip.name) : ""}
      description={clip ? (index !== -1 ? `${clip.category} · ${index + 1} of ${clips.length}` : clip.category) : undefined}
      size="lg"
      footer={<>
        {choices && clip && (
          <div className="mr-auto flex gap-2">
            <Button variant={state === "pinned" ? "primary" : "secondary"} aria-pressed={state === "pinned"}
              onClick={() => setClipState(choices, clip.file, state === "pinned" ? null : "pinned")}>
              <Pin /> {state === "pinned" ? "Pinned" : "Pin to project"}
            </Button>
            <Button variant={state === "excluded" ? "danger" : "secondary"} aria-pressed={state === "excluded"}
              onClick={() => setClipState(choices, clip.file, state === "excluded" ? null : "excluded")}>
              <Ban /> {state === "excluded" ? "Excluded" : "Exclude"}
            </Button>
          </div>
        )}
        <Button variant="secondary" onClick={() => go(-1)} disabled={clips.length < (index === -1 ? 1 : 2)}><ChevronLeft /> Previous</Button>
        <Button variant="secondary" onClick={() => go(1)} disabled={clips.length < (index === -1 ? 1 : 2)}>Next <ChevronRight /></Button>
      </>}
    >
      {clip && (
        <div
          className="grid gap-4 md:grid-cols-[1fr_220px]"
          onKeyDown={(e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); }}
        >
          <div className="grid max-h-[60vh] place-items-center overflow-hidden rounded-lg bg-stage">
            {clip.clipUrl
              ? <video key={clip.file} src={clip.clipUrl} controls autoPlay muted playsInline className="max-h-[60vh] w-full" />
              : <p className="p-8 text-sm text-white/60">This clip is outside the data folder and can't be previewed.</p>}
          </div>
          <div className="space-y-3">
            <div>
              <label htmlFor="clip-dialog-category" className="mb-1.5 block text-xs font-medium text-fg-muted">Category{clip.needsReview && !clip.pending ? " · needs review" : ""}</label>
              <CategorySelect id="clip-dialog-category" clip={clip} options={options} review={review} className="w-full" />
            </div>
            <KeyValue items={[
              ...(clip.pending ? [{ label: "Status", value: "Waiting for the classifier" }] : []),
              ...(clip.source ? [{ label: "Decided by", value: clip.source === "human" ? "You" : clip.source === "classifier" ? `Classifier (${pct(clip.confidence)})` : "Folder" }] : []),
              ...(clip.description ? [{ label: "Shows", value: clip.description }] : []),
              { label: "Source", value: clip.sourceFolder ?? "—" },
              { label: "File", value: <span title={clip.name}>{clip.name}</span> },
            ]} />
            {!!clip.tags?.length && (
              <div>
                <div className="mb-1.5 text-xs font-medium text-fg-muted">Tags</div>
                <div className="flex flex-wrap gap-1">{clip.tags.map((t) => <Badge key={t}>{t}</Badge>)}</div>
              </div>
            )}
            <p className="text-xs text-fg-muted">Use ← → to browse clips.</p>
          </div>
        </div>
      )}
    </Dialog>
  );
}
