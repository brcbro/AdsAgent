import { AudioLines, Film, UserRound } from "lucide-react";
import { cn } from "@/lib/format";
import { useMotionPresets } from "@/lib/queries";
import type { AvatarConfig, HeyGenEnginePreference, VideoFormat } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge, Disclosure, Hint, Input, Label, RangeField, Section, Segmented, Select, SwitchRow } from "@/components/ui/primitives";
import { SafeImage } from "@/components/ui/safe-image";
import { useStudio } from "../studio-context";

const ENGINES: Array<{ value: HeyGenEnginePreference | ""; label: string }> = [
  { value: "", label: "Standard" },
  { value: "auto", label: "Newest the presenter supports" },
  { value: "avatar_v", label: "Avatar V" },
  { value: "heygen-avatar-6", label: "Avatar 6" },
  { value: "avatar_iv", label: "Avatar IV" },
];

const KINDS: Array<{ value: VideoFormat; title: string; text: string; icon: typeof Film }> = [
  { value: "avatar_broll", title: "With a presenter", text: "A person says the hook on screen, then B-roll plays under the same voice.", icon: UserRound },
  { value: "broll_voiceover", title: "Voice only", text: "No person on screen: a voice speaks over B-roll the whole way.", icon: Film },
];

/** Who speaks: with a person on screen or voice only, which presenter, and their voice. */
export function PresenterPanel() {
  const { draft, openPresenterPicker } = useStudio();
  const d = draft.draft!;
  const motion = useMotionPresets().data ?? [];
  const kind = d.videoFormat ?? "avatar_broll";
  const voiceOnly = kind === "broll_voiceover";
  const avatar = d.avatar;
  const chosen = !!avatar?.heygenAvatarId;
  // Older projects made before local previews were retired.
  const isLocal = !chosen && avatar?.name === "Local waveform preview";
  const setAvatar = (patch: Partial<AvatarConfig>) => draft.update({ avatar: { ...d.avatar, ...patch } });
  const elevenLabs = voiceOnly || d.avatar.voiceSource === "elevenlabs";
  const voiceField = elevenLabs && (
    <div>
      <Label htmlFor="eleven-voice" hint="Optional">ElevenLabs voice ID</Label>
      <Input id="eleven-voice" value={d.avatar.elevenLabsVoiceId ?? ""} placeholder="Your standard voice" className="font-mono"
        onChange={(e) => setAvatar({ elevenLabsVoiceId: e.target.value.trim() || undefined })} />
    </div>
  );

  return (
    <>
      <Section title="Who speaks?">
        <div role="radiogroup" aria-label="Video type" className="space-y-2">
          {KINDS.map(({ value, title, text, icon: Icon }) => (
            <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => draft.update({ videoFormat: value })}
              className={cn("flex w-full items-start gap-3 rounded-lg border p-3 text-left", kind === value ? "border-accent bg-accent-subtle" : "border-line hover:border-line-strong")}>
              <Icon className={cn("mt-0.5 size-4 shrink-0", kind === value ? "text-accent" : "text-fg-muted")} aria-hidden />
              <span><span className="block text-sm font-medium text-fg">{title}</span><span className="mt-0.5 block text-xs text-fg-muted">{text}</span></span>
            </button>
          ))}
        </div>
      </Section>

      {voiceOnly ? <Section title="Voice">{voiceField}</Section> : (
        <Section title="Presenter">
          <div className="flex items-center gap-3 rounded-lg border border-line p-3">
            <div className="grid h-20 w-16 shrink-0 place-items-center overflow-hidden rounded-md bg-subtle text-fg-muted">
              <SafeImage src={avatar?.previewImageUrl} alt="" className="size-full object-cover" fallback={isLocal ? <AudioLines className="size-5" /> : <UserRound className="size-5" />} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-fg">{chosen ? avatar?.name || "Presenter" : isLocal ? "Waveform intro" : "Nobody chosen yet"}</div>
              {chosen && <div className="mt-0.5 truncate text-xs text-fg-muted" title={avatar?.voiceName}>Voice: {avatar?.voiceId ? avatar.voiceName || avatar.voiceId : "their own"}</div>}
              {chosen && avatar?.ownership === "private" && <div className="mt-1"><Badge tone="accent">My avatar</Badge></div>}
              <Button id="avatar-change" size="sm" variant={chosen ? "secondary" : "primary"} className="mt-2" onClick={openPresenterPicker}>{chosen ? "Change presenter or voice" : "Choose"}</Button>
            </div>
          </div>
        </Section>
      )}

      {!voiceOnly && (
        <Disclosure title="More options" hint="Close-up, gestures, quality, voice">
          <RangeField label="Close-up" value={d.avatarZoom ?? 1} onChange={(v) => draft.update({ avatarZoom: Math.round(v * 100) / 100 })} min={1} max={1.6} step={0.05} unit="×" defaultValue={1}
            hint="1.15–1.3 brings the presenter closer. Does not use credits." />
          <p className="rounded-md bg-subtle px-3 py-2 text-xs text-fg-secondary">The options below take effect when the presenter is recorded again, which uses HeyGen credits.</p>
          <div>
            <Label htmlFor="motion-preset">Gestures & expression</Label>
            <Select id="motion-preset" value={d.avatar.motionPreset ?? ""} onChange={(e) => setAvatar({ motionPreset: e.target.value || undefined })}>
              <option value="">Standard</option>
              <option value="none">None</option>
              {motion.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="heygen-engine">Presenter quality</Label>
            <Select id="heygen-engine" value={d.avatar.engine ?? ""} onChange={(e) => setAvatar({ engine: (e.target.value || undefined) as HeyGenEnginePreference | undefined })}>
              {ENGINES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <Hint>If a presenter does not support the chosen one, the next newest is used.</Hint>
          </div>
          <SwitchRow title="More natural blinking" description="Works with Avatar V only"
            checked={d.avatar.moreBlinking === true} onCheckedChange={(v) => setAvatar({ moreBlinking: v })} />
          <div>
            <div className="mb-1.5 text-sm font-medium text-fg">Voice from</div>
            <Segmented<"heygen" | "elevenlabs">
              label="Voice source"
              className="w-full"
              value={d.avatar.voiceSource ?? "heygen"}
              onChange={(v) => setAvatar({ voiceSource: v })}
              options={[{ value: "heygen", label: "The presenter" }, { value: "elevenlabs", label: "ElevenLabs" }]}
            />
            <Hint>With ElevenLabs, your own voice is used and the presenter's lips are matched to it.</Hint>
          </div>
          {voiceField}
        </Disclosure>
      )}
    </>
  );
}
