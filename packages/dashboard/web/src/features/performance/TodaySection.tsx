import { useState } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BellOff, Check, Copy, ExternalLink, FileSearch, Megaphone, Pause, RefreshCw, Scissors, Sparkles, TrendingDown, TrendingUp, Trophy, Wrench, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";
import { keys } from "@/lib/queries";
import type { ChangeSummary, DiagnosisFix, Suggestion, TodayAction, TodayButton } from "@/lib/types";
import { Button, IconButton } from "@/components/ui/button";
import { SuggestionCard } from "./SuggestionCard";

const KIND_ICON: Record<TodayAction["kind"], LucideIcon> = {
  pause: Pause, scale: TrendingUp, refresh_hook: RefreshCw, fix: Wrench, clone: Trophy, sync: RefreshCw, teardowns: FileSearch,
};
const FIX_ICON: Record<DiagnosisFix, LucideIcon> = { new_hook: Sparkles, pacing: Scissors, new_cta: Megaphone, landing_page: Megaphone, clone: Copy, wait: Sparkles };
const TONE: Record<TodayAction["tone"], string> = {
  danger: "bg-danger-subtle text-danger", success: "bg-success-subtle text-success", warning: "bg-warning-subtle text-warning",
  accent: "bg-accent-subtle text-accent", neutral: "bg-subtle text-fg-muted",
};
const eur = (v: number) => `€${Math.round(v).toLocaleString()}`;
/** Per-result costs: cents below €100, so €12.40 → €11.60 doesn't read as "€12 → €12". */
const eurCost = (v: number) => (Math.abs(v) < 100
  ? `€${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  : eur(v));
const fmtDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * "Do this today": ranked actions, each with a button that does real work. Briefing from a card
 * accepts its suggestion (so the outcome is measured) or snoozes a fix card for a week, then opens
 * the Agent with the brief. Pause and scale stay on the ad platform: the card links there.
 */
export function TodaySection({ actions, stoppedOn, onSync, onRunTeardowns }: { actions: TodayAction[]; stoppedOn?: string; onSync: () => Promise<void>; onRunTeardowns: () => Promise<void> }) {
  if (!actions.length && !stoppedOn) return null;
  return (
    <section className="mt-6" data-testid="perf-today">
      <h2 className="text-base font-semibold text-fg">Do this today</h2>
      {stoppedOn ? (
        <p className="mt-0.5 text-xs text-fg-muted" data-testid="perf-stopped">
          <span className="font-medium text-warning">No ad has spent since {fmtDate(stoppedOn)}.</span> The last sync found nothing newer, so nothing needs pausing or scaling; use what won to brief the next ads.
        </p>
      ) : <p className="mt-0.5 text-xs text-fg-muted">Ranked by the money at stake. Only ads that are still running get pause, scale or fix cards.</p>}
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        {actions.map((a) => <TodayCard key={a.id} a={a} onSync={onSync} onRunTeardowns={onRunTeardowns} />)}
      </div>
    </section>
  );
}

function TodayCard({ a, onSync, onRunTeardowns }: { a: TodayAction; onSync: () => Promise<void>; onRunTeardowns: () => Promise<void> }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const Icon = KIND_ICON[a.kind];
  const refresh = () => client.invalidateQueries({ queryKey: keys.performance });

  async function run(b: TodayButton, key: string) {
    if (b.type === "link") return;
    setBusy(key);
    try {
      if (b.type === "brief") {
        if (!a.adId) return;
        const { brief } = await api.adBrief(a.adId, b.fix);
        // Briefing is the action: record it before leaving so the card doesn't come back.
        if (a.suggestionId) await api.suggestionAction(a.suggestionId, "accept");
        else await api.snoozeAction(a.id, 7);
        await refresh();
        navigate(`/agent?brief=${encodeURIComponent(brief)}`);
        return;
      }
      if (b.type === "mark_done" && a.suggestionId) {
        await api.suggestionAction(a.suggestionId, "accept");
        await refresh();
        toast.success("Marked done", { description: "Its outcome shows under Did it work? after the next sync." });
      } else if (b.type === "sync") await onSync();
      else if (b.type === "teardowns") await onRunTeardowns();
    } catch (err) { toast.error("Couldn't do that", { description: errorMessage(err) }); }
    finally { setBusy(null); }
  }

  async function snooze() {
    setBusy("snooze");
    try { await api.snoozeAction(a.id, 7); await refresh(); toast.success("Hidden for 7 days"); }
    catch (err) { toast.error("Couldn't snooze", { description: errorMessage(err) }); }
    finally { setBusy(null); }
  }

  const button = (b: TodayButton, key: string, primary: boolean) => {
    const variant = primary ? "primary" : "secondary";
    if (b.type === "link") {
      return (
        <Button key={key} size="sm" variant={variant} asChild>
          <a href={b.href} target="_blank" rel="noreferrer"><ExternalLink /> {b.label}</a>
        </Button>
      );
    }
    const BIcon = b.type === "brief" ? FIX_ICON[b.fix] : b.type === "mark_done" ? Check : b.type === "sync" ? RefreshCw : FileSearch;
    return (
      <Button key={key} size="sm" variant={variant} loading={busy === key} disabled={busy !== null && busy !== key} onClick={() => run(b, key)} data-testid={`today-${b.type}`}>
        <BIcon /> {b.label}
      </Button>
    );
  };

  return (
    <article className="flex gap-3 rounded-xl border border-line bg-surface p-4 shadow-xs" data-testid="today-card" data-kind={a.kind} data-id={a.id}>
      <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4", TONE[a.tone])}><Icon aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 text-sm font-semibold break-words text-fg">{a.title}</h3>
          <div className="flex shrink-0 items-center gap-1">
            {a.impactLabel && <span className="tabular rounded-md bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-fg-secondary">{a.impactLabel}</span>}
            <IconButton label="Hide for 7 days" size="icon-sm" onClick={snooze} disabled={busy !== null} data-testid="today-snooze"><BellOff /></IconButton>
          </div>
        </div>
        <p className="mt-1 text-sm text-fg-secondary">{a.body}</p>
        {a.why && <p className="mt-1 text-xs text-fg-muted">{a.why}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {button(a.primary, "primary", true)}
          {a.secondary.map((b, i) => button(b, `secondary-${i}`, false))}
        </div>
      </div>
    </article>
  );
}

/** One line under the header: what moved since the previous data date. Items filter the leaderboard. */
export function ChangesLine({ c, onFilter }: { c: ChangeSummary; onFilter: (f: "winners" | "fatigued" | "losers") => void }) {
  if (!c.ready) {
    return <p className="mt-2 text-xs text-fg-muted" data-testid="perf-changes">What changed shows here after the next sync with new data.</p>;
  }
  const items: React.ReactNode[] = [];
  const names = (list: Array<{ name: string }>) => list.map((x) => x.name).join(", ");
  const item = (key: string, n: number, word: string, list: Array<{ name: string }>, filter: "winners" | "fatigued" | "losers", tone: string) => {
    if (!n) return;
    items.push(
      <button key={key} type="button" onClick={() => onFilter(filter)} title={names(list)} className={cn("font-medium hover:underline", tone)}>
        {n} {word}
      </button>,
    );
  };
  item("win", c.newWinners.length, `new winner${c.newWinners.length === 1 ? "" : "s"}`, c.newWinners, "winners", "text-success");
  item("lost", c.lostWinners.length, `winner${c.lostWinners.length === 1 ? "" : "s"} dropped out`, c.lostWinners, "winners", "text-fg-secondary");
  item("fat", c.newlyFatigued.length, `started fading`, c.newlyFatigued, "fatigued", "text-warning");
  item("lose", c.newLosers.length, `new loser${c.newLosers.length === 1 ? "" : "s"}`, c.newLosers, "losers", "text-danger");
  if (c.spend) {
    const change = c.spend.before > 0 ? Math.round((c.spend.after / c.spend.before - 1) * 100) : undefined;
    items.push(<span key="spend">30-day spend {eur(c.spend.after)}{change !== undefined ? ` (${change >= 0 ? "+" : ""}${change}%)` : ""}</span>);
  }
  if (c.cpa) {
    const better = c.cpa.after < c.cpa.before;
    items.push(<span key="cpa" className="inline-flex items-center gap-1">CPA {eurCost(c.cpa.before)} → <span className={better ? "text-success" : "text-danger"}>{eurCost(c.cpa.after)}</span>{better ? <TrendingDown className="size-3 text-success" /> : <TrendingUp className="size-3 text-danger" />}</span>);
  }
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-muted" data-testid="perf-changes">
      <span className="font-medium text-fg-secondary">Since {c.since ? fmtDate(c.since) : "last sync"}:</span>
      {items.length ? items.flatMap((x, i) => (i ? [<span key={`sep-${i}`} aria-hidden>·</span>, x] : [x])) : <span>no winner, loser or fatigue changes</span>}
    </p>
  );
}

/** The actions you took and what happened since; the proof that the advice helps. */
export function DoneActionsSection({ done }: { done: Suggestion[] }) {
  if (!done.length) return null;
  return (
    <section className="mt-8" data-testid="perf-done">
      <h2 className="text-base font-semibold text-fg">Did it work?</h2>
      <p className="mt-0.5 text-xs text-fg-muted">Actions you took, measured against the ad's numbers on the day you took them. Updated on every sync.</p>
      <div className="mt-3 grid gap-2 lg:grid-cols-2">
        {done.map((s) => <SuggestionCard key={s.id} s={s} compact />)}
      </div>
    </section>
  );
}
