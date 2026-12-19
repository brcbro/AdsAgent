import { Link } from "react-router";
import { ExternalLink } from "lucide-react";
import { useBroll } from "@/lib/queries";
import { Disclosure, Hint, Section, Segmented, SwitchRow } from "@/components/ui/primitives";
import { useStudio } from "../studio-context";
import { applyClipState, BrollBrowser } from "../BrollBrowser";
import { StrategySection } from "./StrategySection";

const CUTS = ["1800", "2500", "3500"] as const;
const PACE: Record<string, string> = { "1800": "Fast · 1.8 s", "2500": "Normal · 2.5 s", "3500": "Calm · 3.5 s" };

export function BrollPanel() {
  const { project, draft } = useStudio();
  const broll = useBroll();
  const d = draft.draft!;
  const cut = String(d.brollCutMs ?? 1800);
  const options = [...CUTS, ...(CUTS.includes(cut as (typeof CUTS)[number]) ? [] : [cut])];
  const pinned = d.brollPinned ?? [];
  const excluded = d.brollExcluded ?? [];
  const voiceover = d.videoFormat === "broll_voiceover";

  const library = (
    <>
      {(pinned.length > 0 || excluded.length > 0) && (
        <div className="flex items-center justify-between rounded-lg border border-line bg-bg px-3 py-2 text-xs text-fg-secondary">
          <span><strong className="font-semibold text-fg">{pinned.length}</strong> always · <strong className="font-semibold text-fg">{excluded.length}</strong> never</span>
          <button type="button" className="font-medium text-accent hover:underline" onClick={() => draft.update({ brollPinned: [], brollExcluded: [] })}>Clear all</button>
        </div>
      )}
      <BrollBrowser
        compact
        choices={{
          pinned,
          excluded,
          setState: (file, next) => draft.update((d) => {
            const lists = applyClipState({ pinned: d.brollPinned ?? [], excluded: d.brollExcluded ?? [] }, file, next);
            return { brollPinned: lists.pinned, brollExcluded: lists.excluded };
          }),
        }}
      />
    </>
  );

  return (
    <>
      <Section title="Change a shot">
        <p className="text-sm text-fg-secondary">
          {project.imported
            ? <>Click a shot in the timeline under the video, then <strong className="font-medium text-fg">Use B-roll</strong> to cover it with a clip.</>
            : <>Click a shot in the timeline under the video, then <strong className="font-medium text-fg">Change clip</strong>. Everything here is for all shots at once.</>}
        </p>
        <Link to="/library/broll" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">
          {broll.data ? `See all ${broll.data.length} clips` : "See all clips"} <ExternalLink className="size-3" />
        </Link>
      </Section>
      {project.imported ? null : (
        <>
          {d.edit && (
            <div role="status" className="border-b border-line bg-accent-subtle px-4 py-3 text-sm text-fg">
              You changed shots by hand, so the settings below are paused for this video.{" "}
              <button type="button" className="font-medium text-accent hover:underline" onClick={() => draft.update({ edit: undefined })}>Reset to automatic cuts</button>
            </div>
          )}
          <Section title="Pace" description="How long each clip stays on screen.">
            {/* Older projects without a presenter can still turn B-roll off; avatar videos always cut to B-roll after the hook. */}
            {!voiceover && !d.avatar?.heygenAvatarId && (
              <SwitchRow title="Use B-roll after the intro" checked={d.fullAvatar !== true} onCheckedChange={(v) => draft.update({ fullAvatar: !v })} />
            )}
            <Segmented
              label="Clip length"
              className="w-full"
              value={cut}
              disabled={d.fullAvatar === true}
              onChange={(v) => draft.update({ brollCutMs: Number(v) })}
              options={options.map((o) => ({ value: o, label: PACE[o] ?? `${Number(o) / 1000} s`, title: `${Number(o) / 1000} seconds per clip` }))}
            />
          </Section>
          <StrategySection />
          <Disclosure title="Always or never use certain clips" hint={pinned.length || excluded.length ? `${pinned.length} always, ${excluded.length} never` : "Pin or block single clips"}>{library}</Disclosure>
          <Disclosure title="More options" hint="Shortest shot">
            <div>
              <div className="mb-1.5 text-sm font-medium text-fg">Shortest shot</div>
              <Segmented
                label="Shortest B-roll shot"
                className="w-full"
                value={String(d.brollMinClipMs ?? "")}
                disabled={d.fullAvatar === true}
                onChange={(v) => draft.update({ brollMinClipMs: v ? Number(v) : undefined })}
                options={[
                  { value: "", label: "Standard" },
                  ...["2000", "2500", "3000", "4000"].map((o) => ({ value: o, label: `${Number(o) / 1000}s` })),
                  ...(d.brollMinClipMs && !["2000", "2500", "3000", "4000"].includes(String(d.brollMinClipMs)) ? [{ value: String(d.brollMinClipMs), label: `${d.brollMinClipMs / 1000}s` }] : []),
                ]}
              />
              <Hint>Shorter shots are joined to the one next to them.</Hint>
            </div>
          </Disclosure>
        </>
      )}
    </>
  );
}
