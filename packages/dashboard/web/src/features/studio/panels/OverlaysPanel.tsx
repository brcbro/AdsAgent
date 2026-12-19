import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Image, MousePointerClick, RectangleVertical, Trash2, Type, Upload } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";
import { keys, useBrand } from "@/lib/queries";
import { Button, IconButton } from "@/components/ui/button";
import { EmptyState, Hint, Input, Label, RangeField, Section, Select, SwitchRow, Textarea } from "@/components/ui/primitives";
import { OVERLAY_FONTS, OVERLAY_LABEL, describeTiming, newOverlay, type Brand, type Overlay, type OverlayFont, type OverlayTiming } from "../overlays";
import { usePlayhead } from "../playhead";
import { useStudio } from "../studio-context";

const ICON = { text: Type, logo: Image, cta: MousePointerClick, endcard: RectangleVertical };
const FONT_LABEL: Record<OverlayFont, string> = { Arial: "Clean (like Arial)", "Arial Black": "Heavy (like Arial Black)", Impact: "Condensed (like Impact)", Georgia: "Elegant (like Georgia)", Poppins: "Modern (Poppins)" };
const TYPES: Overlay["type"][] = ["text", "logo", "cta", "endcard"];

export function OverlaysPanel() {
  const { draft, selectedOverlay, setSelectedOverlay } = useStudio();
  const brand = useBrand().data;
  // Read when a button is pressed; whole seconds are enough to keep the panel from re-rendering during playback.
  const now = usePlayhead((ms) => Math.floor(ms / 1000) * 1000);
  const overlays = draft.draft!.overlays ?? [];

  const add = (type: Overlay["type"]) => {
    if (!brand) return;
    const o = newOverlay(type, brand, now);
    draft.update((d) => ({ overlays: [...(d.overlays ?? []), o] }), `overlay-add:${o.id}`);
    setSelectedOverlay(o.id);
  };
  const change = (id: string, patch: Partial<Overlay>) =>
    draft.update((d) => ({ overlays: d.overlays?.map((o) => (o.id === id ? { ...o, ...patch } : o)) }), `overlay:${id}:${Object.keys(patch).join()}`);
  const remove = (id: string) => {
    // An empty list is the same as none.
    draft.update((d) => { const rest = d.overlays?.filter((o) => o.id !== id); return { overlays: rest?.length ? rest : undefined }; }, `overlay-remove:${id}`);
    if (selectedOverlay === id) setSelectedOverlay(null);
  };
  const duplicate = (o: Overlay) => {
    const copy = { ...o, id: `o_${Date.now().toString(36)}`, y: Math.min(95, o.y + 6) };
    draft.update((d) => ({ overlays: [...(d.overlays ?? []), copy] }), `overlay-add:${copy.id}`);
    setSelectedOverlay(copy.id);
  };

  return (
    <>
      <Section title="Text & logo" description="Add something, then drag it into place on the video.">
        <div className="grid grid-cols-2 gap-2">
          {TYPES.map((type) => {
            const Icon = ICON[type];
            return <Button key={type} size="sm" variant="secondary" disabled={!brand || overlays.length >= 30} onClick={() => add(type)}><Icon /> Add {OVERLAY_LABEL[type].toLowerCase()}</Button>;
          })}
        </div>
        {!overlays.length ? <EmptyState icon={<Type />} title="Nothing added yet" description="A headline, your logo, a button, or a closing screen at the end." /> : (
          <ul className="space-y-2" aria-label="Overlays">
            {overlays.map((o) => {
              const Icon = ICON[o.type];
              const open = selectedOverlay === o.id;
              const name = o.type === "logo" ? "Logo" : o.text?.trim().split("\n")[0] || OVERLAY_LABEL[o.type];
              return (
                <li key={o.id} className={cn("rounded-lg border", open ? "border-accent" : "border-line")}>
                  <div className="flex items-center gap-1 pr-1">
                    <button type="button" aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left" onClick={() => setSelectedOverlay(open ? null : o.id)}>
                      <Icon className="size-4 shrink-0 text-fg-muted" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg">{name}</span>
                        <span className="block truncate text-xs text-fg-muted">{OVERLAY_LABEL[o.type]} · {describeTiming(o.timing)}</span>
                      </span>
                    </button>
                    <IconButton label={`Duplicate ${name}`} size="icon-sm" onClick={() => duplicate(o)}><Copy /></IconButton>
                    <IconButton label={`Remove ${name}`} size="icon-sm" onClick={() => remove(o.id)}><Trash2 /></IconButton>
                  </div>
                  {open && <OverlayEditor o={o} brand={brand} now={now} onChange={(patch) => change(o.id, patch)} />}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {brand && <BrandSection brand={brand} />}
    </>
  );
}

function OverlayEditor({ o, brand, now, onChange }: { o: Overlay; brand: Brand | undefined; now: number; onChange: (patch: Partial<Overlay>) => void }) {
  const id = `ov-${o.id}`;
  return (
    <div className="space-y-3 border-t border-line p-3">
      {o.type === "logo" && !brand?.logo && <Hint className="text-warning">Upload your logo under Brand below. Until then the video cannot be rendered with this overlay.</Hint>}
      {(o.type === "text" || o.type === "endcard") && (
        <div>
          <Label htmlFor={`${id}-text`}>{o.type === "endcard" ? "Headline" : "Text"}</Label>
          <Textarea id={`${id}-text`} rows={2} maxLength={300} lang="de" value={o.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} />
        </div>
      )}
      {o.type === "cta" && (
        <div>
          <Label htmlFor={`${id}-text`}>Button text</Label>
          <Input id={`${id}-text`} maxLength={80} lang="de" value={o.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} />
        </div>
      )}
      {o.type === "endcard" && (
        <>
          <div>
            <Label htmlFor={`${id}-sub`} hint="Optional">Smaller line</Label>
            <Input id={`${id}-sub`} maxLength={300} lang="de" value={o.subtext ?? ""} onChange={(e) => onChange({ subtext: e.target.value })} />
          </div>
          <div>
            <Label htmlFor={`${id}-button`} hint="Optional">Button text</Label>
            <Input id={`${id}-button`} maxLength={80} lang="de" value={o.button ?? ""} onChange={(e) => onChange({ button: e.target.value })} />
          </div>
          <SwitchRow title="Show logo" description={brand?.logo ? undefined : "Upload one under Brand first"} disabled={!brand?.logo} checked={!!o.showLogo && !!brand?.logo} onCheckedChange={(v) => onChange({ showLogo: v })} />
        </>
      )}

      <TimingField timing={o.timing} now={now} onChange={(timing) => onChange({ timing })} id={id} />

      {o.type === "logo"
        ? <RangeField label="Width" value={o.size} min={5} max={100} unit="%" defaultValue={22} onChange={(size) => onChange({ size })} />
        : <RangeField label={o.type === "endcard" ? "Headline size" : "Size"} value={o.size} min={24} max={180} unit="px" onChange={(size) => onChange({ size })} />}
      {o.type !== "logo" && (
        <>
          <div>
            <Label htmlFor={`${id}-font`}>Font</Label>
            <Select id={`${id}-font`} value={o.font ?? "Arial"} onChange={(e) => onChange({ font: e.target.value as OverlayFont })}>
              {OVERLAY_FONTS.map((f) => <option key={f} value={f}>{FONT_LABEL[f]}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <ColorField label="Text colour" value={o.color ?? "#FFFFFF"} onChange={(color) => onChange({ color })} />
            {o.type === "cta" && <ColorField label="Button colour" value={o.background ?? "#4F46E5"} onChange={(background) => onChange({ background })} />}
            {o.type === "endcard" && <ColorField label="Background" value={o.background ?? "#0F172A"} onChange={(background) => onChange({ background })} />}
            {o.type === "endcard" && <ColorField label="Button colour" value={o.accent ?? "#4F46E5"} onChange={(accent) => onChange({ accent })} />}
            {o.type === "text" && o.background && <ColorField label="Box colour" value={o.background} onChange={(background) => onChange({ background })} />}
          </div>
          {o.type === "text" && <SwitchRow title="Box behind the text" checked={!!o.background} onCheckedChange={(v) => onChange({ background: v ? brand?.background ?? "#000000" : undefined })} />}
        </>
      )}
      {o.type !== "endcard" && (
        <div className="grid grid-cols-2 gap-3">
          <RangeField label="Left – right" value={o.x} min={0} max={100} step={0.5} unit="%" onChange={(x) => onChange({ x })} />
          <RangeField label="Top – bottom" value={o.y} min={0} max={100} step={0.5} unit="%" onChange={(y) => onChange({ y })} />
        </div>
      )}
    </div>
  );
}

function TimingField({ timing, now, onChange, id }: { timing: OverlayTiming; now: number; onChange: (t: OverlayTiming) => void; id: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={`${id}-when`}>When</Label>
      <Select id={`${id}-when`} value={timing.mode} onChange={(e) => {
        const mode = e.target.value as OverlayTiming["mode"];
        onChange(mode === "all" ? { mode } : mode === "last" ? { mode, ms: 3000 } : { mode, startMs: now, endMs: now + 3000 });
      }}>
        <option value="all">The whole video</option>
        <option value="range">From … to …</option>
        <option value="last">At the end of the video</option>
      </Select>
      {timing.mode === "last" && <Seconds label="Last" value={timing.ms} onChange={(ms) => onChange({ mode: "last", ms: Math.max(300, ms) })} />}
      {timing.mode === "range" && (
        <div className="flex flex-wrap items-center gap-3">
          <Seconds label="From" value={timing.startMs} onChange={(startMs) => onChange({ mode: "range", startMs, endMs: Math.max(timing.endMs, startMs + 300) })} />
          <Seconds label="To" value={timing.endMs} onChange={(endMs) => onChange({ mode: "range", startMs: Math.min(timing.startMs, Math.max(0, endMs - 300)), endMs: Math.max(300, endMs) })} />
        </div>
      )}
    </div>
  );
}

/** Seconds with one decimal; applied on blur or Enter, so half-typed numbers change nothing. */
export function Seconds({ label, value, onChange }: { label: string; value: number; onChange: (ms: number) => void }) {
  const shown = String(Math.round(value / 100) / 10);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const apply = () => {
    const s = Number(text.replace(",", "."));
    if (text.trim() && Number.isFinite(s) && s >= 0 && s <= 3600) { if (text !== shown) onChange(Math.round(s * 1000)); } else setText(shown);
  };
  return (
    <label className="flex items-center gap-2 text-sm text-fg-secondary">
      {label}
      <Input className="h-8 w-20 text-right" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={apply}
        onKeyDown={(e) => { if (e.key === "Enter") apply(); }} aria-label={`${label} (seconds)`} />
      s
    </label>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-fg-secondary">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-7 w-9 cursor-pointer rounded border border-line bg-surface p-0.5" />
      {label}
    </label>
  );
}

/** Logo, colours and button text for new overlays in every project. A changed logo shows in existing ones too. */
function BrandSection({ brand }: { brand: Brand }) {
  const client = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(brand);
  useEffect(() => setForm(brand), [brand]);

  const run = async (work: () => Promise<Brand>, done?: string) => {
    setBusy(true);
    try {
      client.setQueryData(keys.brand, await work());
      if (done) toast.success(done);
    } catch (err) {
      toast.error("Couldn't save the brand", { description: errorMessage(err) });
      setForm(brand);
    } finally { setBusy(false); }
  };
  const saved = (next: Brand) => JSON.stringify({ ...next, logo: 0 }) === JSON.stringify({ ...brand, logo: 0 });
  const save = (next = form) => { if (!saved(next)) void run(() => api.saveBrand(next)); };
  // Colour pickers report every shade on the way; save once it settles.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const color = (patch: Partial<Brand>) => {
    const next = { ...form, ...patch };
    setForm(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(next), 500);
  };

  return (
    <Section title="Brand" description="Used by all projects. New overlays start with these.">
      <div className="flex items-center gap-3">
        <div className="grid h-16 w-28 shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-[repeating-conic-gradient(#8883_0_25%,transparent_0_50%)] bg-[length:14px_14px] p-1.5">
          {brand.logo ? <img src={`/api/brand/logo?v=${brand.logo.version}`} alt="Your logo" className="max-h-full max-w-full object-contain" /> : <Image className="size-5 text-fg-muted" aria-hidden />}
        </div>
        <div className="space-y-1.5">
          <input ref={file} type="file" accept=".png,.jpg,.jpeg,.webp,.svg,image/*" className="sr-only" aria-label="Logo file"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void run(() => api.uploadLogo(f), "Logo saved"); }} />
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" loading={busy} onClick={() => file.current?.click()}><Upload /> {brand.logo ? "Replace logo" : "Upload logo"}</Button>
            {brand.logo && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => api.removeLogo(), "Logo removed")}>Remove</Button>}
          </div>
          <Hint>PNG or SVG with a transparent background works best.</Hint>
        </div>
      </div>
      <div>
        <Label htmlFor="brand-name" hint="Optional">Brand name</Label>
        <Input id="brand-name" maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onBlur={() => save()} />
      </div>
      <div>
        <Label htmlFor="brand-cta">Button text</Label>
        <Input id="brand-cta" maxLength={80} lang="de" value={form.ctaText} onChange={(e) => setForm({ ...form, ctaText: e.target.value })} onBlur={() => save()} />
      </div>
      <div>
        <Label htmlFor="brand-font">Font</Label>
        <Select id="brand-font" value={form.font} onChange={(e) => { const next = { ...form, font: e.target.value as OverlayFont }; setForm(next); save(next); }}>
          {OVERLAY_FONTS.map((f) => <option key={f} value={f}>{FONT_LABEL[f]}</option>)}
        </Select>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <ColorField label="Main colour" value={form.primary} onChange={(primary) => color({ primary })} />
        <ColorField label="Text on it" value={form.onPrimary} onChange={(onPrimary) => color({ onPrimary })} />
        <ColorField label="End card" value={form.background} onChange={(background) => color({ background })} />
      </div>
    </Section>
  );
}
