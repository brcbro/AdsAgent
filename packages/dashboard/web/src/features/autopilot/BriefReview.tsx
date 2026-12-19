import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CircleCheck, PencilLine, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";
import type { AutopilotBrief, AutopilotSetup, BriefContent, HookCheck } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { Badge, Input, KeyValue, Label, Spinner, Textarea } from "@/components/ui/primitives";
import { FormatChoice } from "./SetupForm";

const MAX_HOOKS = 5;
const letter = (i: number) => String.fromCharCode(65 + i);
const contentOf = (b: AutopilotBrief): BriefContent => ({ title: b.title, angle: b.angle, persona: b.persona, painPoint: b.painPoint, promise: b.promise, tone: b.tone,
  hooks: b.hooks, bodyDe: b.bodyDe, ctaDe: b.ctaDe, visualDirection: b.visualDirection, brollCategories: b.brollCategories });

/** The one decision before money is spent: read, change or reject the brief, then have its videos made. */
export function BriefReview({ brief, setup, rewriting, onDone, className }: { brief: AutopilotBrief; setup: AutopilotSetup; rewriting: boolean; onDone: () => Promise<unknown>; className?: string }) {
  const confirm = useConfirm();
  const [content, setContent] = useState(() => contentOf(brief));
  const [checks, setChecks] = useState<HookCheck[]>(brief.checks);
  const [who, setWho] = useState({ format: brief.format, presenter: brief.presenter ?? setup.presenter });
  const [by, setBy] = useState(() => localStorage.getItem("reviewerName") ?? "");
  const [ask, setAsk] = useState<"rewrite" | "skip" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const edited = useRef(false);

  // Hand edits are kept as they are typed; the claim check comes back with every save.
  useEffect(() => {
    if (!edited.current || rewriting) return;
    const t = setTimeout(() => {
      api.autopilotSave(brief.id, content).then((r) => { setChecks(r.checks); setSaveFailed(false); }, () => setSaveFailed(true));
    }, 600);
    return () => clearTimeout(t);
  }, [brief.id, content, rewriting]);

  const change = (patch: Partial<BriefContent>) => { edited.current = true; setContent((c) => ({ ...c, ...patch })); };
  const setHook = (i: number, text: string) => change({ hooks: content.hooks.map((h, j) => (j === i ? { ...h, text } : h)) });
  const findings = [...new Map(checks.flatMap((c) => c.findings).map((f) => [f.rule + f.match, f])).values()];
  const blocked = findings.filter((f) => f.severity === "block");
  const warnings = findings.filter((f) => f.severity === "warn");
  const empty = content.hooks.some((h) => !h.text.trim()) || !content.bodyDe.trim() || !content.ctaDe.trim();
  const n = content.hooks.length;
  const why = empty ? "Fill in every hook and text" : blocked.length ? "Change the blocked claims first" : who.format === "presenter" && !who.presenter ? "Choose a presenter" : !by.trim() ? "Enter your name" : null;

  async function run(action: () => Promise<unknown>, failed: string) {
    setBusy(true);
    try { await action(); await onDone(); } catch (err) { toast.error(failed, { description: errorMessage(err) }); } finally { setBusy(false); }
  }

  async function approve() {
    const voice = who.format === "voiceover";
    if (!await confirm({
      title: `Make ${n} video${n === 1 ? "" : "s"} from this brief?`, confirmLabel: `Make ${n} video${n === 1 ? "" : "s"}`,
      description: voice ? `${n} voice recording${n === 1 ? "" : "s"} of about ${checks[0]?.seconds ?? setup.seconds} seconds will use ElevenLabs credits. They are made one after another; you can close this page.`
        : `${who.presenter?.name ?? "The presenter"} will record ${n} video${n === 1 ? "" : "s"} of about ${checks[0]?.seconds ?? setup.seconds} seconds each. This uses HeyGen credits for all ${n}. They are made one after another; you can close this page.`,
    })) return;
    localStorage.setItem("reviewerName", by.trim());
    await run(async () => {
      await api.autopilotApprove(brief.id, { content, by: by.trim(), format: who.format, presenterId: who.presenter?.id });
      toast.success("Approved. The videos are being made.");
    }, "Couldn't approve the brief");
  }

  if (rewriting) {
    return <div className={cn("flex items-center gap-3 rounded-xl border border-line bg-surface p-6 text-sm text-fg-secondary shadow-xs", className)} role="status"><Spinner className="size-5" /> Rewriting the brief. This takes up to a minute.</div>;
  }

  return (
    <section className={cn("rounded-xl border-2 border-accent/30 bg-surface shadow-sm", className)} aria-label={`Brief ${brief.number}`} data-testid="brief-review">
      <div className="border-b border-line p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent" dot>Waiting for your approval</Badge>
          <span className="text-xs text-fg-muted">Brief {brief.number}{brief.auto ? " · written by itself after the last results" : ""}</span>
        </div>
        <h2 className="mt-2 text-xl font-semibold text-fg">{content.title}</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="font-medium text-fg">Why this brief</dt><dd className="mt-0.5 text-fg-secondary">{brief.why}</dd></div>
          <div><dt className="font-medium text-fg">What it tests</dt><dd className="mt-0.5 text-fg-secondary">{brief.tests}</dd></div>
        </dl>
        {(brief.sources.length > 0 || brief.sourceBriefs.length > 0) && (
          <p className="mt-3 text-xs text-fg-muted">Based on: {[...brief.sourceBriefs.map((b) => `Brief ${b}`), ...brief.sources].join(" · ")}</p>
        )}
      </div>

      <div className="space-y-5 p-5">
        <div>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-fg">Hooks</h3>
            <span className="text-xs text-fg-muted">Each hook becomes its own video</span>
          </div>
          <ul className="space-y-2">
            {content.hooks.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-2 w-5 shrink-0 text-sm font-semibold text-accent" aria-hidden>{letter(i)}</span>
                <div className="min-w-0 flex-1">
                  <Textarea aria-label={`Hook ${letter(i)}`} rows={2} maxLength={300} value={h.text} onChange={(e) => setHook(i, e.target.value)} />
                  {h.idea && <p className="mt-1 text-xs text-fg-muted">{h.idea}</p>}
                </div>
                {n > 1 && <IconButton label={`Remove hook ${letter(i)}`} size="icon-sm" className="mt-1" onClick={() => change({ hooks: content.hooks.filter((_, j) => j !== i) })}><X /></IconButton>}
              </li>
            ))}
          </ul>
          {n < MAX_HOOKS && <Button size="sm" variant="ghost" className="mt-2" onClick={() => change({ hooks: [...content.hooks, { text: "", idea: "" }] })}><Plus /> Add a hook</Button>}
        </div>
        <div>
          <Label htmlFor="brief-body" hint="Same in every video">Main text</Label>
          <Textarea id="brief-body" rows={5} maxLength={1200} value={content.bodyDe} onChange={(e) => change({ bodyDe: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="brief-cta" hint={checks[0] ? `Each video is about ${checks[0].seconds} seconds` : undefined}>Call to action</Label>
          <Textarea id="brief-cta" rows={2} maxLength={300} value={content.ctaDe} onChange={(e) => change({ ctaDe: e.target.value })} />
        </div>
        {saveFailed && !empty && <p role="alert" className="text-sm text-danger">Your last change isn't saved yet. Check the connection.</p>}
        {blocked.length > 0 && (
          <div role="alert" className="flex gap-2 rounded-lg border border-danger/30 bg-danger-subtle p-3 text-sm text-fg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
            <ul>{blocked.map((f) => <li key={f.rule + f.match}>"{f.match}": {f.message}</li>)}</ul>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning-subtle p-3 text-sm text-fg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
            <ul>{warnings.map((f) => <li key={f.rule + f.match}>Please check "{f.match}". {f.message}</li>)}</ul>
          </div>
        )}
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-accent">The thinking behind it</summary>
          <div className="mt-3"><KeyValue items={[
            { label: "Angle", value: <Wrap>{content.angle}</Wrap> }, { label: "For", value: <Wrap>{content.persona}</Wrap> }, { label: "Problem", value: <Wrap>{content.painPoint}</Wrap> },
            { label: "Promise", value: <Wrap>{content.promise}</Wrap> }, { label: "Footage", value: <Wrap>{content.visualDirection.join(", ")}</Wrap> },
          ]} /></div>
        </details>
        <FormatChoice format={who.format} presenter={who.presenter} onChange={(patch) => setWho((w) => ({ ...w, ...patch }))} />
      </div>

      <div className="border-t border-line bg-bg/60 p-5">
        {ask ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(() => (ask === "rewrite" ? api.autopilotRewrite(brief.id, note.trim(), content) : api.autopilotSkip(brief.id, note.trim())), "Couldn't send it"); }}>
            <Label htmlFor="brief-note">{ask === "rewrite" ? "What should change?" : "Why not? The next brief takes it into account."}</Label>
            <Textarea id="brief-note" rows={2} maxLength={ask === "rewrite" ? 1000 : 500} autoFocus value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={ask === "rewrite" ? "e.g. shorter, less technical, start with the problem" : "Optional"} />
            <div className="flex justify-end gap-2">
              <Button onClick={() => { setAsk(null); setNote(""); }}>Back</Button>
              <Button type="submit" variant={ask === "skip" ? "danger" : "primary"} loading={busy} disabled={ask === "rewrite" && !note.trim()}>{ask === "rewrite" ? "Rewrite it" : "Reject this brief"}</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-48 max-sm:w-full"><Label htmlFor="brief-by">Your name</Label><Input id="brief-by" value={by} maxLength={80} placeholder="Who approves?" onChange={(e) => setBy(e.target.value)} /></div>
            <Button className="ml-auto max-sm:ml-0" variant="ghost" onClick={() => setAsk("skip")}>Reject</Button>
            <Button onClick={() => setAsk("rewrite")}><PencilLine /> Ask for changes</Button>
            <Button variant="primary" loading={busy} disabled={!!why} title={why ?? undefined} onClick={() => void approve()}><CircleCheck /> Approve and make {n} video{n === 1 ? "" : "s"}</Button>
            {why && <p className="w-full text-right text-xs text-fg-muted">{why}</p>}
          </div>
        )}
      </div>
    </section>
  );
}

const Wrap = ({ children }: { children: string }) => <span className="block whitespace-normal">{children}</span>;
