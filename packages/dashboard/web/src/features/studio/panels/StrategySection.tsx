import { useState } from "react";
import { toast } from "sonner";
import { Wand2 } from "lucide-react";
import { useBroll, useMusic, usePresets } from "@/lib/queries";
import type { CreativeStrategy, MusicMood, StrategyTone } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Chip, Disclosure, Hint, Input, Label, Section, Segmented, Textarea } from "@/components/ui/primitives";
import { useStudio } from "../studio-context";
import { BROLL_CATEGORIES } from "../BrollBrowser";

const TONES: Array<{ value: StrategyTone; label: string; title: string }> = [
  { value: "energetic", label: "Energetic", title: "Punchy social style" },
  { value: "professional", label: "Professional", title: "Calm, credible, business" },
  { value: "premium", label: "Premium", title: "Elegant, high-end" },
  { value: "warm", label: "Warm", title: "Friendly, family, everyday" },
];

/** Same as TONE_CAPTION_PRESET / TONE_MUSIC_MOOD in packages/core. */
export const TONE_CAPTION_PRESET: Record<StrategyTone, string> = {
  energetic: "meta-highlight", professional: "clean-corporate", premium: "editorial-serif", warm: "quiet-sans",
};
export const TONE_MUSIC_MOOD: Record<StrategyTone, MusicMood> = {
  energetic: "energetic", professional: "corporate", premium: "premium", warm: "warm",
};

/** The idea behind the video. Concept, client and audience steer which B-roll is picked for every cut. */
export function StrategySection() {
  const { draft } = useStudio();
  const broll = useBroll().data ?? [];
  const [showEmpty, setShowEmpty] = useState(false);
  const presets = usePresets().data ?? [];
  const tracks = useMusic().data ?? [];
  const s: CreativeStrategy = draft.draft!.creativeStrategy ?? { concept: "" };
  const set = (patch: Partial<CreativeStrategy>) =>
    draft.update((d) => ({ creativeStrategy: { concept: "", ...d.creativeStrategy, ...patch } }));

  const counts = new Map<string, number>();
  for (const clip of broll) counts.set(clip.category, (counts.get(clip.category) ?? 0) + 1);
  const categories = [...new Set([...BROLL_CATEGORIES, ...counts.keys()])].filter((c) => c !== "Other" && c !== "Unsorted");
  const chosen = s.brollCategories ?? [];
  const toggle = (cat: string) => set({ brollCategories: chosen.includes(cat) ? chosen.filter((c) => c !== cat) : [...chosen, cat] });
  const emptyChosen = chosen.filter((c) => !counts.get(c));
  const usable = chosen.filter((c) => counts.get(c));

  function applyTone(tone: StrategyTone) {
    const preset = presets.find((p) => p.id === TONE_CAPTION_PRESET[tone]);
    const mood = TONE_MUSIC_MOOD[tone];
    const track = tracks.find((t) => t.available && (t.mood ?? "energetic") === mood);
    if (preset) draft.updateCaptions({ presetId: preset.id, fontSize: preset.fontSize, bottomPercent: preset.bottomPercent, color: undefined, background: undefined });
    if (track) draft.updateMusic({ file: track.file, title: `${track.title}${track.artist ? ` — ${track.artist}` : ""}`, ...(track.file !== draft.draft?.music?.file ? { startOffsetMs: undefined } : {}) });
    toast.success(`${preset?.name ?? "Captions"}${track ? ` and "${track.title}"` : ""} applied`, {
      description: track ? undefined : `No ${mood} music in the library yet — add tracks under Music.`,
    });
  }

  return (
    <>
      <Section title="What should the footage show?" description="Optional. Clips are picked for each sentence; this steers them.">
        <div>
          <Label htmlFor="strategy-concept">The idea, in any language</Label>
          <Textarea
            id="strategy-concept"
            rows={3}
            value={s.concept}
            maxLength={2000}
            placeholder="e.g. Busy parents lose track of their own health. Show calm, real family moments."
            onChange={(e) => set({ concept: e.target.value })}
          />
        </div>
        <div>
          <div className="mb-1.5 text-sm font-medium text-fg">Use clips from</div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="B-roll categories">
            <Chip active={!chosen.length} onClick={() => set({ brollCategories: [] })}>Everything</Chip>
            {categories.filter((cat) => showEmpty || counts.get(cat) || chosen.includes(cat)).map((cat) => (
              <Chip key={cat} active={chosen.includes(cat)} onClick={() => toggle(cat)} count={counts.get(cat) ?? 0}>{cat}</Chip>
            ))}
            {!showEmpty && categories.some((cat) => !counts.get(cat) && !chosen.includes(cat)) && (
              <button type="button" className="px-1 text-xs font-medium text-accent hover:underline" onClick={() => setShowEmpty(true)}>Show empty ones</button>
            )}
          </div>
          {chosen.length > 0 && (
            <Hint>
              {usable.length ? `Only ${usable.join(", ")} clips are used.` : "None of these categories has clips yet, so the whole library is used."}
              {emptyChosen.length > 0 && usable.length > 0 && ` ${emptyChosen.join(", ")} ${emptyChosen.length === 1 ? "has" : "have"} no clips yet.`}
            </Hint>
          )}
        </div>
      </Section>
      <Disclosure title="Brand, audience and tone" hint={[s.client, s.audience, s.tone].filter(Boolean).join(" · ") || "Optional"}>
        <div>
          <Label htmlFor="strategy-client">Client / brand</Label>
          <Input id="strategy-client" value={s.client ?? ""} maxLength={200} placeholder="e.g. Praxis Dr. Weber" onChange={(e) => set({ client: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="strategy-audience">Audience</Label>
          <Input id="strategy-audience" value={s.audience ?? ""} maxLength={500} placeholder="e.g. parents 30–45" onChange={(e) => set({ audience: e.target.value })} />
        </div>
        <div>
          <div className="mb-1.5 text-sm font-medium text-fg">Tone</div>
          <Segmented<StrategyTone>
            label="Tone"
            size="sm"
            className="w-full"
            value={s.tone ?? ("" as StrategyTone)}
            onChange={(tone) => set({ tone })}
            options={TONES.map((t) => ({ value: t.value, label: t.label, title: t.title }))}
          />
          {s.tone && (
            <Button size="sm" variant="ghost" className="mt-1.5" onClick={() => applyTone(s.tone!)}>
              <Wand2 /> Use {s.tone} captions and music
            </Button>
          )}
        </div>
      </Disclosure>
    </>
  );
}
