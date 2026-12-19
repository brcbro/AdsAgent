import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Ear, Repeat, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";
import { keys, useAutopilot } from "@/lib/queries";
import type { AutopilotState } from "@/lib/types";
import { Button, DisabledReason } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/dialog";
import { EmptyState, Input, Skeleton, Spinner, Switch } from "@/components/ui/primitives";
import { BriefReview } from "./BriefReview";
import { RoundCard } from "./RoundCard";
import { SetupForm } from "./SetupForm";

const STEPS = ["Brief", "You approve", "Videos are made", "You check them", "Run on Meta", "Results"];

/** Which step the newest work is on, so the strip at the top answers "where are we?". */
function currentStep(s: AutopilotState): number {
  if (s.writing) return 0;
  const newest = s.briefs[0];
  if (!newest) return 0;
  if (newest.status === "review") return 1;
  const videos = newest.videos;
  if (videos.some((v) => v.state === "waiting" || v.state === "making" || v.state === "failed")) return 2;
  if (videos.some((v) => v.state === "check" || v.state === "changes")) return 3;
  if (newest.results?.complete) return 5;
  return newest.status === "skipped" ? 0 : 4;
}

/** The loop for the person who runs the ads: approve a brief, check the videos, put them on Meta; the rest happens by itself. */
export function AutopilotPage() {
  const q = useAutopilot();
  const client = useQueryClient();
  const confirm = useConfirm();
  const [editSetup, setEditSetup] = useState(false);
  const [wish, setWish] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: keys.autopilot });

  async function act(run: () => Promise<unknown>, failed: string) {
    setBusy(true);
    try { await run(); await refresh(); } catch (err) { toast.error(failed, { description: errorMessage(err) }); } finally { setBusy(false); }
  }

  if (q.isPending) return <div className="mx-auto max-w-4xl space-y-4 p-6"><Skeleton className="h-10 w-64" /><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;
  if (!q.data) return <EmptyState className="h-full" icon={<AlertTriangle />} title="Couldn't load Autopilot" description={errorMessage(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const s = q.data;
  const review = s.briefs.find((b) => b.status === "review");
  const rounds = s.briefs.filter((b) => b.status !== "review");
  const step = currentStep(s);

  async function hear() {
    const n = s.knows.toHear;
    if (!await confirm({ title: `Listen to ${n} of your ads?`, confirmLabel: `Listen to ${n} ad${n === 1 ? "" : "s"}`,
      description: "Downloads their videos from Meta and writes down what is said, so briefs can build on your own words and not only on numbers. Uses ElevenLabs credits for about a minute of audio per ad, or less." })) return;
    await act(() => api.autopilotLearn(), "Couldn't start listening");
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-fg">Autopilot</h1>
            <p className="mt-1 text-sm text-fg-muted">The app writes the brief and makes the videos. You approve. Meta's results shape the next brief.</p>
          </div>
          {s.setup && (
            <label className="flex items-center gap-2 text-sm text-fg-secondary" title="When a round has results and nothing waits for you, the next brief is written by itself. It still needs your approval.">
              <Switch label="Write the next brief by itself" checked={s.auto} disabled={busy} onCheckedChange={(on) => void act(() => api.autopilotAuto(on), "Couldn't save")} />
              Write the next brief by itself
            </label>
          )}
        </div>

        {s.setup && (
          <ol className="mt-5 grid grid-cols-3 gap-x-2 gap-y-3 sm:grid-cols-6" aria-label="Steps of a round">
            {STEPS.map((label, i) => (
              <li key={label} aria-current={i === step ? "step" : undefined} className={cn("border-t-2 pt-2 text-xs", i === step ? "border-accent font-semibold text-accent" : i < step ? "border-accent/40 text-fg-secondary" : "border-line text-fg-muted")}>
                {i + 1}. {label}
              </li>
            ))}
          </ol>
        )}

        {!s.setup || editSetup ? (
          <SetupForm className="mt-6" setup={s.setup} onCancel={s.setup ? () => setEditSetup(false) : undefined} onSaved={async () => { setEditSetup(false); await refresh(); }} />
        ) : (
          <>
            <section className="mt-5 rounded-xl border border-line bg-surface p-4 text-sm shadow-xs" aria-label="What the app knows">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <p className="min-w-0 flex-1 text-fg-secondary" data-testid="knows">
                  {s.knows.ads === 0
                    ? s.knows.accounts ? "No ad has enough data yet, so the first briefs use proven ad formulas." : "Meta is not connected yet, so briefs use proven ad formulas. Connect it on the Performance page."
                    : <>Learning from <strong className="font-semibold text-fg">{s.knows.ads} ad{s.knows.ads === 1 ? "" : "s"}</strong> with results: it knows the words of {s.knows.analysed}{s.knows.briefs > 0 && <> and the outcome of {s.knows.briefs} earlier brief{s.knows.briefs === 1 ? "" : "s"}</>}.</>}
                </p>
                {s.learn.running
                  ? <span className="inline-flex items-center gap-2 text-fg-secondary"><Spinner /> Listening to ad {Math.min(s.learn.done + 1, s.learn.total)} of {s.learn.total}</span>
                  : s.knows.toHear > 0 && <Button size="sm" disabled={busy} onClick={() => void hear()}><Ear /> Learn the words of {s.knows.toHear} more</Button>}
                <button type="button" className="text-sm font-medium text-accent hover:underline" onClick={() => setEditSetup(true)}>Edit offer and defaults</button>
              </div>
              {!s.learn.running && s.learn.failed.length > 0 && <p className="mt-2 text-xs text-warning">{s.learn.failed.length} ad{s.learn.failed.length === 1 ? "" : "s"} could not be read: {s.learn.error}</p>}
            </section>

            {s.writeError && !s.writing && (
              <p role="alert" className="mt-4 flex gap-2 rounded-lg border border-danger/30 bg-danger-subtle p-3 text-sm text-fg"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /> The brief could not be written: {s.writeError}</p>
            )}

            {review ? (
              <BriefReview key={`${review.id}:${review.notes?.length ?? 0}`} className="mt-5" brief={review} setup={s.setup} rewriting={s.writing?.what === "rewrite"} onDone={refresh} />
            ) : s.writing ? (
              <div className="mt-5 flex items-center gap-3 rounded-xl border border-line bg-surface p-6 text-sm text-fg-secondary shadow-xs" role="status"><Spinner className="size-5" /> Writing the next brief. This takes up to a minute.</div>
            ) : (
              <form className="mt-5 rounded-xl border border-line bg-surface p-5 shadow-xs" onSubmit={(e) => { e.preventDefault(); void act(async () => { await api.autopilotBrief(wish.trim() || undefined); setWish(""); }, "Couldn't start the brief"); }}>
                <h2 className="text-base font-semibold text-fg">{rounds.length ? "Ready for the next brief" : "Start with your first brief"}</h2>
                <p className="mt-1 text-sm text-fg-muted">Hooks, script and the reason behind them. Nothing is filmed or paid for until you approve it.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Input aria-label="A wish for this brief" className="min-w-52 flex-1" value={wish} maxLength={500} placeholder="Optional: a wish, e.g. focus on people with little time" onChange={(e) => setWish(e.target.value)} />
                  <DisabledReason reason={s.llmConfigured ? null : "No AI key is configured on this server"}>
                    <Button type="submit" variant="primary" loading={busy} disabled={!s.llmConfigured}><Sparkles /> Write a brief</Button>
                  </DisabledReason>
                </div>
              </form>
            )}

            {rounds.length > 0 && (
              <section className="mt-8">
                <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-fg"><Repeat className="size-4 text-fg-muted" aria-hidden /> Rounds</h2>
                <div className="space-y-4">{rounds.map((b, i) => <RoundCard key={b.id} brief={b} defaultOpen={i === 0 || b.videos.some((v) => v.state === "check")} onChanged={refresh} />)}</div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
export default AutopilotPage;
