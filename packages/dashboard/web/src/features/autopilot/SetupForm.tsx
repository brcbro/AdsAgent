import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import type { SavedAvatar } from "@/lib/prefs";
import type { AutopilotSetup } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Hint, Label, Segmented, Select, Textarea } from "@/components/ui/primitives";
import { PresenterPicker } from "../agent/PresenterPicker";

export const toPresenter = (a: SavedAvatar | null): AutopilotSetup["presenter"] => (a ? { id: a.id, name: a.name, image: a.image, gender: a.gender, ownership: a.ownership } : null);

/** What every brief starts from. Asked once; can be changed any time. */
export function SetupForm({ setup, onSaved, onCancel, className }: { setup: AutopilotSetup | null; onSaved: () => void; onCancel?: () => void; className?: string }) {
  const [form, setForm] = useState<AutopilotSetup>(setup ?? { offer: "", audience: "", rules: "", hooks: 3, seconds: 25, format: "presenter", presenter: null });
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<AutopilotSetup>) => setForm((f) => ({ ...f, ...patch }));

  async function save() {
    setBusy(true);
    try { await api.autopilotSetup(form); onSaved(); }
    catch (err) { toast.error("Couldn't save", { description: errorMessage(err) }); }
    finally { setBusy(false); }
  }

  return (
    <form className={`space-y-5 rounded-xl border border-line bg-surface p-5 shadow-xs ${className ?? ""}`} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div>
        <h2 className="text-base font-semibold text-fg">What are you advertising?</h2>
        <p className="mt-1 text-sm text-fg-muted">Every brief is built on this, so the app never has to guess or make something up.</p>
      </div>
      <div>
        <Label htmlFor="ap-offer">The offer</Label>
        <Textarea id="ap-offer" rows={4} maxLength={2000} value={form.offer} onChange={(e) => set({ offer: e.target.value })}
          placeholder="What is it, what does the customer get, what does it cost, what happens after the click?" />
        <Hint>Only facts you can stand behind. The script won't claim anything that isn't here.</Hint>
      </div>
      <div>
        <Label htmlFor="ap-audience" hint="Optional">Who should see it?</Label>
        <Textarea id="ap-audience" rows={2} maxLength={800} value={form.audience} onChange={(e) => set({ audience: e.target.value })} placeholder="e.g. employees aged 25 to 45 with little time" />
      </div>
      <div>
        <Label htmlFor="ap-rules" hint="Optional">Always or never say</Label>
        <Textarea id="ap-rules" rows={2} maxLength={1000} value={form.rules} onChange={(e) => set({ rules: e.target.value })} placeholder="e.g. always mention that the first call is free; never name competitors" />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="ap-hooks">Hooks to test per brief</Label>
          <Select id="ap-hooks" value={String(form.hooks)} onChange={(e) => set({ hooks: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} {n === 1 ? "hook = 1 video" : `hooks = ${n} videos`}</option>)}
          </Select>
        </div>
        <div>
          <Label htmlFor="ap-seconds">Length of each video</Label>
          <Select id="ap-seconds" value={String(form.seconds)} onChange={(e) => set({ seconds: Number(e.target.value) })}>
            {[15, 20, 25, 30, 40].map((n) => <option key={n} value={n}>About {n} seconds</option>)}
          </Select>
        </div>
      </div>
      <FormatChoice format={form.format} presenter={form.presenter} onChange={set} />
      <div className="flex justify-end gap-2 border-t border-line pt-4">
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
        <Button type="submit" variant="primary" loading={busy} disabled={form.offer.trim().length < 20}>Save</Button>
      </div>
    </form>
  );
}

/** Who speaks: shared by the defaults and the approval. */
export function FormatChoice({ format, presenter, onChange }: {
  format: AutopilotSetup["format"]; presenter: AutopilotSetup["presenter"]; onChange: (patch: Pick<Partial<AutopilotSetup>, "format" | "presenter">) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 text-sm font-medium text-fg">Who speaks?</div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Who speaks" value={format} onChange={(v) => onChange({ format: v })} options={[{ value: "presenter", label: "A presenter" }, { value: "voiceover", label: "Voice only" }]} />
        {format === "presenter" && <PresenterPicker className="h-9" value={presenter} onChange={(a) => onChange({ presenter: toPresenter(a) })} />}
      </div>
      <Hint>{format === "presenter" ? "The presenter says the hook, then B-roll takes over. Each hook uses HeyGen credits for a full video." : "A voice over B-roll the whole way. Cheaper: ElevenLabs credits only."}</Hint>
    </div>
  );
}
