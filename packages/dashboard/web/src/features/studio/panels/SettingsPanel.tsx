import { toast } from "sonner";
import { Copy, RectangleHorizontal, RectangleVertical } from "lucide-react";
import { dateTime, PROJECT_STATUS } from "@/lib/format";
import { copyText } from "@/lib/hooks";
import type { AspectRatio, AvatarConfig, HeyGenEnginePreference } from "@/lib/types";
import { Hint, Input, KeyValue, Label, RangeField, Section, Segmented, Select, SwitchRow } from "@/components/ui/primitives";
import { useMotionPresets } from "@/lib/queries";
import { useStudio } from "../studio-context";
import { Link } from "react-router";
import { useProjectPerformance, useSuggestions } from "@/lib/queries";
import { SuggestionCard } from "../../performance/SuggestionCard";

function CopyValue({ value, label }: { value?: string; label: string }) {
  if (!value) return <>—</>;
  return (
    <button
      type="button"
      className="group inline-flex max-w-full items-center gap-1.5 text-right"
      onClick={async () => { if (await copyText(value)) toast.success(`${label} copied`); }}
      aria-label={`Copy ${label}`}
      title={value}
    >
      <span className="truncate font-mono text-xs">{value}</span>
      <Copy className="size-3.5 shrink-0 text-fg-muted group-hover:text-fg" />
    </button>
  );
}

const ENGINES: Array<{ value: HeyGenEnginePreference | ""; label: string }> = [
  { value: "", label: "Default (.env HEYGEN_ENGINE)" },
  { value: "auto", label: "Newest the look supports" },
  { value: "avatar_v", label: "Avatar V" },
  { value: "heygen-avatar-6", label: "Avatar 6" },
  { value: "avatar_iv", label: "Avatar IV (as before)" },
];

/** HeyGen engine, blinking, gestures and who speaks the script. A new choice renders a new presenter clip. */
function PresenterLookSection() {
  const { draft } = useStudio();
  const d = draft.draft!;
  const motion = useMotionPresets().data ?? [];
  const voiceover = d.videoFormat === "broll_voiceover";
  const setAvatar = (patch: Partial<AvatarConfig>) => draft.update({ avatar: { ...d.avatar, ...patch } });
  const elevenLabs = voiceover || d.avatar.voiceSource === "elevenlabs";
  return (
    <Section title={voiceover ? "Voice" : "Presenter look & voice"}
      description={voiceover ? undefined : "Changing these renders a new HeyGen clip on the next Create video. Unset values follow .env."}>
      {!voiceover && <>
        <div>
          <Label htmlFor="heygen-engine">Avatar engine</Label>
          <Select id="heygen-engine" value={d.avatar.engine ?? ""} onChange={(e) => setAvatar({ engine: (e.target.value || undefined) as HeyGenEnginePreference | undefined })}>
            {ENGINES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <Hint>Avatar V needs a look that supports it (the picker marks those); otherwise the next newest engine is used.</Hint>
        </div>
        <SwitchRow title="More natural blinking" description="Avatar V only"
          checked={d.avatar.moreBlinking === true} onCheckedChange={(v) => setAvatar({ moreBlinking: v })} />
        <div>
          <Label htmlFor="motion-preset">Gestures & expression</Label>
          <Select id="motion-preset" value={d.avatar.motionPreset ?? ""} onChange={(e) => setAvatar({ motionPreset: e.target.value || undefined })}>
            <option value="">Default (.env HEYGEN_MOTION_PRESET)</option>
            <option value="none">None</option>
            {motion.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </Select>
          <Hint>{motion.find((p) => p.id === d.avatar.motionPreset)?.prompt ?? "A HeyGen motion prompt, used on Avatar V and Avatar 6."}</Hint>
        </div>
        <div>
          <div className="mb-1.5 text-sm font-medium text-fg">Who speaks the script</div>
          <Segmented<"heygen" | "elevenlabs">
            label="Voice source"
            className="w-full"
            value={d.avatar.voiceSource ?? "heygen"}
            onChange={(v) => setAvatar({ voiceSource: v })}
            options={[{ value: "heygen", label: "HeyGen voice" }, { value: "elevenlabs", label: "ElevenLabs audio" }]}
          />
          <Hint>ElevenLabs audio: ElevenLabs speaks the script (pronunciation dictionary applies) and HeyGen lip-syncs it.</Hint>
        </div>
      </>}
      {elevenLabs && (
        <div>
          <Label htmlFor="eleven-voice">ElevenLabs voice ID</Label>
          <Input id="eleven-voice" value={d.avatar.elevenLabsVoiceId ?? ""} placeholder="Default: ELEVENLABS_VOICE_ID" className="font-mono"
            onChange={(e) => setAvatar({ elevenLabsVoiceId: e.target.value.trim() || undefined })} />
        </div>
      )}
    </Section>
  );
}

export function SettingsPanel() {
  const { project, draft } = useStudio();
  const perf = useProjectPerformance().data?.[project.id];
  const suggestions = useSuggestions({ projectId: project.id }, !!perf).data?.suggestions ?? [];
  const d = draft.draft!;

  return (
    <>
      <Section title="Format">
        <Segmented<AspectRatio>
          label="Video format"
          className="w-full"
          value={d.aspectRatio ?? "16:9"}
          onChange={(v) => draft.update({ aspectRatio: v })}
          options={[
            { value: "9:16", label: <><RectangleVertical /> Vertical 9:16</> },
            { value: "16:9", label: <><RectangleHorizontal /> Horizontal 16:9</> },
          ]}
        />
        <p className="text-xs text-fg-muted">9:16 for Reels, TikTok and Stories with portrait talking-head avatars. 16:9 for feed placements and scene avatars.</p>
      </Section>

      <PresenterLookSection />

      <Section title="Image finishing" description="Makes the presenter sit with the B-roll: light film grain and matched colours. Empty settings follow LOOK_GRAIN and LOOK_MATCH_COLOR in .env; with those unset nothing is applied.">
        <RangeField
          label="Film grain"
          value={d.finish?.grain ?? 0}
          onChange={(v) => draft.update({ finish: { ...d.finish, grain: Math.round(v) } })}
          min={0}
          max={20}
          step={1}
          defaultValue={0}
          hint="0 is off. About 4–8 reads as natural camera noise. Captions stay sharp."
        />
        <SwitchRow
          title="Match presenter colours to the B-roll"
          description="Moves brightness, saturation and tint half-way towards the clips used in this video"
          checked={d.finish?.matchColor === true}
          onCheckedChange={(v) => draft.update({ finish: { ...d.finish, matchColor: v } })}
        />
        <RangeField
          label="Presenter crop"
          value={d.avatarZoom ?? 1}
          onChange={(v) => draft.update({ avatarZoom: Math.round(v * 100) / 100 })}
          min={1}
          max={1.6}
          step={0.05}
          unit="×"
          defaultValue={1}
          hint="1.15–1.3 gives a medium close-up. Applies to the presenter only."
        />
      </Section>

      <Section title="Export">
        <div>
          <Label htmlFor="concept-name">Concept name</Label>
          <Input id="concept-name" value={d.conceptName ?? ""} placeholder={project.exportName ?? "Uses the title"} maxLength={80}
            onChange={(e) => draft.update({ conceptName: e.target.value || undefined })} />
          <Hint>Approved exports are named after it, with the hook number for hook variants: Concept1_H1.mp4, Concept1_H2.mp4 …</Hint>
        </div>
        <RangeField
          label="Export speed"
          value={d.outputSpeed ?? 1}
          onChange={(v) => draft.update({ outputSpeed: Math.round(v * 100) / 100 })}
          min={0.5}
          max={2}
          step={0.05}
          unit="×"
          defaultValue={1}
          hint="Baked into the exported MP4 on the next render or Apply edits. The player's speed menu only changes preview playback."
        />
        <p className="text-xs text-fg-muted">The presenter is on screen for the hook, then B-roll plays for the body. Edit both under Hook and B-roll in the Script tab.</p>
      </Section>

      <Section title="Ad performance"
        description={perf ? "Last 30 days across the ads linked to this project." : "No linked ads yet. Name ads on Meta or Google after this project ID, or link them on the Performance page."}
        actions={<Link to="/performance" className="text-xs font-medium text-accent hover:underline">Open Performance</Link>}>
        {perf && (
          <KeyValue items={[
            { label: "Linked ads", value: `${perf.ads}${perf.winners ? ` · ${perf.winners} winner${perf.winners === 1 ? "" : "s"}` : ""}${perf.fatigued ? ` · ${perf.fatigued} fatigued` : ""}` },
            { label: "Spend", value: `€${perf.spend.toLocaleString(undefined, { maximumFractionDigits: 0 })}` },
            { label: "Impressions", value: perf.impressions.toLocaleString() },
            { label: "Best hook rate", value: perf.bestHookRate === undefined ? "—" : `${(perf.bestHookRate * 100).toFixed(1)}%` },
            { label: "Best CTR", value: perf.bestCtr === undefined ? "—" : `${(perf.bestCtr * 100).toFixed(2)}%` },
            ...(perf.bestVariantKey ? [{ label: "Best variant", value: <span className="font-mono text-xs">{perf.bestVariantKey}</span> }] : []),
          ]} />
        )}
        {!!suggestions.length && (
          <div className="space-y-2" data-testid="project-suggestions">
            {suggestions.map((s) => <SuggestionCard key={s.id} s={s} compact />)}
          </div>
        )}
      </Section>

      <Section title="Render info">
        <KeyValue items={[
          { label: "Project ID", value: <CopyValue value={project.id} label="Project ID" /> },
          { label: "Status", value: PROJECT_STATUS[project.status]?.label ?? project.status },
          { label: "Output file", value: <CopyValue value={project.outputFile} label="Output path" /> },
          { label: "Created", value: dateTime(project.createdAt) },
          { label: "Last updated", value: dateTime(project.updatedAt) },
        ]} />
        {project.error && (
          <div className="rounded-lg border border-danger/20 bg-danger-subtle p-3">
            <div className="text-xs font-semibold text-danger">Last error</div>
            <pre className="mt-1 max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap text-fg-secondary">{project.error}</pre>
          </div>
        )}
      </Section>
    </>
  );
}
