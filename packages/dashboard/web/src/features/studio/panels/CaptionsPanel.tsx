import { useState } from "react";
import { toast } from "sonner";
import { Check, MoveVertical, Star } from "lucide-react";
import { cn } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { usePresets } from "@/lib/queries";
import type { CaptionPreset } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Chip, Hint, RangeField, Section, Skeleton, SwitchRow } from "@/components/ui/primitives";
import { useStudio } from "../studio-context";
import { CaptionSample } from "../captionStyle";
import { CaptionTextSection } from "./CaptionTextSection";
import { useCaptionWords } from "../useCaptionWords";

type Filter = "all" | "premium" | "word" | "phrase" | "favorites";

export function CaptionsPanel() {
  const { project, draft, adjustingCaptions, setAdjustingCaptions } = useStudio();
  const presetsQuery = usePresets();
  const presets = presetsQuery.data ?? [];
  const [prefs, setPrefs] = usePrefs();
  const tone = draft.draft!.creativeStrategy?.tone;
  const [filter, setFilter] = useState<Filter>(tone === "premium" || tone === "professional" ? "premium" : "all");
  const [all, setAll] = useState(false);
  const c = draft.draft!.captions ?? {};
  const on = c.presetId !== "none";
  const { spoken } = useCaptionWords();
  const preset = presets.find((p) => p.id === (c.presetId ?? "meta-clean")) ?? presets[0];
  const fontSize = c.fontSize ?? preset?.fontSize ?? 32;
  const bottom = c.bottomPercent ?? preset?.bottomPercent ?? 18;

  const visible = presets.filter((p) =>
    filter === "all" ? true : filter === "favorites" ? prefs.favoritePresets.includes(p.id)
      : filter === "premium" ? p.look === "premium" : p.mode === filter && p.look !== "premium");

  // The first few, and always the chosen one; the rest on request.
  const listed = all || filter !== "all" ? visible : [...new Set([...(preset ? [preset] : []), ...visible])].slice(0, 8);

  // A new style brings its own colours and box, not the ones set for the old style.
  const choose = (p: CaptionPreset) => draft.updateCaptions({ presetId: p.id, fontSize: p.fontSize, bottomPercent: p.bottomPercent, color: undefined, background: undefined });
  const toggleFavorite = (id: string) =>
    setPrefs((prev) => ({ favoritePresets: prev.favoritePresets.includes(id) ? prev.favoritePresets.filter((x) => x !== id) : [...prev.favoritePresets, id] }));

  // Captions are timed from the presenter's recording; an imported video has none.
  if (project.imported && !spoken.length) return <Section title="Captions"><Hint>Captions can only be added to videos made here. An imported video keeps the captions that are already in its picture.</Hint></Section>;

  const captionSwitch = (
    <Section title="Captions">
      <SwitchRow title="Show captions" description={project.imported ? "Leave off if the video already has captions in the picture" : undefined} checked={on}
        onCheckedChange={(v) => {
          if (!v) return draft.updateCaptions({ presetId: "none" });
          const p = presets.find((x) => x.id === prefs.defaultPresetId) ?? presets[0];
          if (p) choose(p);
        }} />
    </Section>
  );
  if (!on) return captionSwitch;

  return (
    <>
      {captionSwitch}
      <CaptionTextSection perLine={preset?.mode === "word" ? 1 : preset?.export?.words ?? 5} />

      <Section
        title="Style"
        description="The video shows your choice straight away."
        actions={preset && prefs.defaultPresetId !== preset.id ? (
          <Button size="sm" variant="ghost" onClick={() => { setPrefs({ defaultPresetId: preset.id }); toast.success(`"${preset.name}" is now the default for new videos`); }}>
            Set as default
          </Button>
        ) : undefined}
      >
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter presets">
          <Chip active={filter === "all"} onClick={() => setFilter("all")} count={presets.length}>All</Chip>
          <Chip active={filter === "premium"} onClick={() => setFilter("premium")} count={presets.filter((p) => p.look === "premium").length}>Premium</Chip>
          <Chip active={filter === "word"} onClick={() => setFilter("word")} count={presets.filter((p) => p.mode === "word" && p.look !== "premium").length}>Word by word</Chip>
          <Chip active={filter === "phrase"} onClick={() => setFilter("phrase")} count={presets.filter((p) => p.mode === "phrase" && p.look !== "premium").length}>Whole phrases</Chip>
          <Chip active={filter === "favorites"} onClick={() => setFilter("favorites")} count={prefs.favoritePresets.length}>Favourites</Chip>
        </div>
        <div role="radiogroup" aria-label="Caption style" className="grid grid-cols-2 gap-2">
          {presetsQuery.isPending && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}
          {listed.map((p) => {
            const active = p.id === preset?.id;
            const fav = prefs.favoritePresets.includes(p.id);
            return (
              <div key={p.id} className={cn(
                "group relative overflow-hidden rounded-lg border bg-surface transition-all duration-150",
                active ? "border-accent ring-2 ring-accent/20" : "border-line hover:border-line-strong hover:shadow-sm",
              )}>
                <button type="button" role="radio" aria-checked={active} onClick={() => choose(p)} className="block w-full text-left">
                  <div className="grid h-16 place-items-center bg-[linear-gradient(160deg,#1e293b_0%,#0b0b0f_70%)] px-2">
                    <CaptionSample preset={p} fontSize={Math.max(12, Math.round(p.fontSize * 0.42))} text="Die meisten Trader" />
                  </div>
                  <div className="px-2.5 py-2 pr-8">
                    <div className="truncate text-sm font-medium text-fg">{p.name}</div>
                    <div className="text-xs text-fg-muted">{p.look === "premium" ? "Premium · " : ""}{p.mode === "word" ? "Word by word" : "Phrase"}{prefs.defaultPresetId === p.id ? " · default" : ""}</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => toggleFavorite(p.id)}
                  aria-label={fav ? `Remove ${p.name} from favorites` : `Add ${p.name} to favorites`}
                  aria-pressed={fav}
                  className={cn("absolute right-1.5 bottom-2 grid size-6 place-items-center rounded transition-opacity hover:bg-subtle",
                    fav ? "text-warning" : "text-fg-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100")}
                >
                  <Star className={cn("size-3.5", fav && "fill-current")} />
                </button>
                {active && <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-accent text-accent-fg shadow-sm"><Check className="size-3" /></span>}
              </div>
            );
          })}
        </div>
        {listed.length < visible.length && <Button variant="secondary" className="w-full" onClick={() => setAll(true)}>Show all {visible.length} styles</Button>}
        {filter === "favorites" && !visible.length && <Hint>Star a preset to keep it here.</Hint>}
      </Section>

      <Section title="Size and position">
        <RangeField label="Font size" value={fontSize} onChange={(v) => draft.updateCaptions({ fontSize: v })} min={20} max={54} unit="px" defaultValue={preset?.fontSize} />
        <RangeField label="Height" value={bottom} onChange={(v) => draft.updateCaptions({ bottomPercent: v })} min={5} max={85} unit="%" defaultValue={preset?.bottomPercent} />
        <Button variant="secondary" className="w-full" disabled={project.status !== "done"} aria-pressed={adjustingCaptions} onClick={() => setAdjustingCaptions(!adjustingCaptions)}>
          <MoveVertical /> {adjustingCaptions ? "Done moving" : "Drag them on the video"}
        </Button>
      </Section>
    </>
  );
}
