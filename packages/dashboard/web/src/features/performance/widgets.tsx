import { Link } from "react-router";
import { ArrowDown, ArrowDownRight, ArrowUpRight, Film, Loader2, Minus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "@/lib/api";
import { cn, relativeTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/primitives";
import { SafeImage } from "@/components/ui/safe-image";
import { Sparkline } from "./charts";
import {
  LOWER_IS_BETTER, change, efficiency, metric, metricMeta, refreshInsights, show, thumbUrl,
  type CreativeName, type Goal, type InsightsState, type MetricKey, type MetricTotals,
} from "./data";

/** The ad's picture, or a film icon when Meta gave none. */
export function AdThumb({ adId, has, className }: { adId: string; has: boolean; className?: string }) {
  const box = cn("shrink-0 overflow-hidden rounded-md border border-line bg-subtle", className);
  return (
    <span className={box}>
      <SafeImage src={has ? thumbUrl(adId) : undefined} alt="" loading="lazy" className="size-full object-cover" fallback={<span className="grid size-full place-items-center text-fg-muted"><Film className="size-4" aria-hidden /></span>} />
    </span>
  );
}

/** "Ad 24 · Erste Woche [Hook A]": what the ad tests, readable where the full name is not. */
export function AdName({ creative, className }: { creative: CreativeName; className?: string }) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <span className="truncate font-medium text-fg">{creative.concept}</span>
      {creative.hook && <Badge tone="neutral" className="shrink-0">{/^h\d/.test(creative.hook) ? creative.hook : `Hook ${creative.hook}`}</Badge>}
    </span>
  );
}

/** Change against an earlier value. Colour follows good or bad, the arrow follows up or down. */
export function Delta({ now, before, metricKey, className, suffix }: { now?: number; before?: number; metricKey: MetricKey; className?: string; suffix?: string }) {
  const c = change(now, before);
  if (c === undefined) return null;
  const flat = Math.abs(c) < 0.005;
  // More spend is neither good nor bad in itself.
  const neutral = flat || metricKey === "spend" || metricKey === "impressions";
  const good = LOWER_IS_BETTER.has(metricKey) ? c < 0 : c > 0;
  const Icon = flat ? Minus : c > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("tabular inline-flex items-center gap-0.5 text-xs font-medium whitespace-nowrap", neutral ? "text-fg-muted" : good ? "text-success" : "text-danger", className)}>
      <Icon className="size-3.5" aria-hidden />{`${c > 0 ? "+" : ""}${(c * 100).toFixed(Math.abs(c) < 0.1 ? 1 : 0)}%`}{suffix && <span className="font-normal text-fg-muted max-sm:hidden"> {suffix}</span>}
    </span>
  );
}

/** A number worth watching. Clicking it puts that metric in the chart below. */
export function StatTile({ metricKey, totals, previous, goal, currency, trend, active, onClick, compare }: {
  metricKey: MetricKey; totals: MetricTotals; previous?: MetricTotals; goal: Goal; currency: string; trend?: Array<number | undefined>;
  active?: boolean; onClick?: () => void; compare: string;
}) {
  const meta = metricMeta(metricKey, goal);
  // An ad that only trickled before has no base to compare with: "+34,000%" says nothing.
  const thin = !!previous && previous.impressions < totals.impressions * 0.1;
  const value = metric(totals, metricKey, goal), before = previous && !thin ? metric(previous, metricKey, goal) : undefined;
  return (
    <button type="button" aria-pressed={active} onClick={onClick} title={meta.hint} data-testid={`stat-${metricKey}`}
      className={cn("flex min-w-0 flex-col rounded-xl border bg-surface p-3.5 text-left shadow-xs transition-colors", active ? "border-accent ring-1 ring-accent" : "border-line hover:border-line-strong")}>
      <span className="truncate text-xs font-medium text-fg-muted">{meta.label}</span>
      <span className="mt-1 truncate text-2xl font-semibold tracking-tight text-fg">{show(value, meta.format, currency)}</span>
      <span className="mt-1 flex h-4 max-w-full items-center overflow-hidden">
        {before !== undefined && change(value, before) !== undefined ? <Delta now={value} before={before} metricKey={metricKey} suffix={compare} /> : <span className="truncate text-xs text-fg-muted">{thin ? "barely ran before" : "no earlier data"}</span>}
      </span>
      {trend && <Sparkline values={trend} width={140} height={28} stretch className="mt-2 h-7 w-full" />}
    </button>
  );
}

export function EfficiencyBadge({ totals, account, goal }: { totals: MetricTotals; account: MetricTotals; goal: Goal }) {
  const e = efficiency(totals, account, goal);
  const label = e.level === "early" ? "Too early" : e.ratio === undefined ? "No results" : `${e.ratio.toFixed(1)}× avg`;
  return <span title={e.note}><Badge tone={e.level === "cheap" ? "success" : e.level === "expensive" ? "danger" : "neutral"}>{label}</Badge></span>;
}

/** From seeing the ad to the result: how many are left after each step, and how that step compares with the account. */
export function Funnel({ totals, account, goal }: { totals: MetricTotals; account?: MetricTotals; goal: Goal }) {
  const steps = (t: MetricTotals) => [
    { key: "impressions", label: "Saw the ad", value: t.impressions as number | undefined, step: "" },
    { key: "plays", label: "Watched 3 seconds", value: t.plays, step: "stopped scrolling" },
    { key: "clicks", label: "Clicked the link", value: t.clicks, step: "of viewers clicked" },
    // Without the pixel Meta reports zero page views; the step would only confuse.
    ...(t.landingViews ? [{ key: "landing", label: "Page loaded", value: t.landingViews as number | undefined, step: "of clicks loaded the page" }] : []),
    { key: "results", label: goal === "leads" ? "Became a lead" : "Bought", value: metric(t, "results", goal), step: t.landingViews ? "of page visits converted" : "of clicks converted" },
  ].filter((s) => s.value !== undefined) as Array<{ key: string; label: string; value: number; step: string }>;
  const own = steps(totals);
  const peers = account ? new Map(steps(account).map((s, i, all) => [s.key, i && all[i - 1].value ? s.value / all[i - 1].value : undefined])) : undefined;
  return (
    <ol className="space-y-1" aria-label="Funnel">
      {own.map((s, i) => {
        const rate = i && own[i - 1].value ? s.value / own[i - 1].value : undefined;
        const peer = peers?.get(s.key);
        const ratio = rate !== undefined && peer ? rate / peer : undefined;
        return (
          <li key={s.key}>
            {i > 0 && (
              <div className="flex items-center gap-1.5 py-1 pl-1 text-xs text-fg-muted">
                <ArrowDown className="size-3" aria-hidden />
                <span className="tabular font-medium text-fg-secondary">{show(rate, "pct")}</span> {s.step}
                {ratio !== undefined && (
                  <span className={cn("ml-auto font-medium", ratio >= 1.15 ? "text-success" : ratio <= 0.85 ? "text-danger" : "text-fg-muted")}>
                    {ratio >= 1.15 ? "above" : ratio <= 0.85 ? "below" : "near"} avg {show(peer, "pct")}
                  </span>
                )}
              </div>
            )}
            <div className="relative overflow-hidden rounded-md bg-subtle px-2.5 py-1.5">
              {/* Square-root widths: true ones would make everything after the click invisible. The numbers are exact. */}
              <span className="absolute inset-y-0 left-0 bg-viz-1/20" style={{ width: `${Math.sqrt(s.value / (own[0].value || 1)) * 100}%` }} aria-hidden />
              <span className="relative flex items-baseline justify-between gap-2 text-sm"><span className="text-fg">{s.label}</span><span className="tabular font-semibold text-fg">{show(s.value, "int")}</span></span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function AdLink({ to, children, className, testId }: { to: string; children: React.ReactNode; className?: string; testId?: string }) {
  return <Link to={to} className={cn("block rounded-lg px-2 py-2 hover:bg-subtle", className)} data-testid={testId}>{children}</Link>;
}

/** State of the audience, copy and picture data, with the button that loads it. */
export function InsightsNote({ state, empty, configured }: { state: InsightsState; empty: boolean; configured: boolean }) {
  const client = useQueryClient();
  const accounts = Object.values(state.accounts);
  const at = accounts.map((a) => a.at).sort().at(-1);
  const errors = [...(state.error ? [state.error] : []), ...accounts.flatMap((a) => a.errors)];
  async function load() {
    try { await refreshInsights(); await client.invalidateQueries({ queryKey: ["performance"] }); }
    catch (err) { toast.error("Couldn't load from Meta", { description: errorMessage(err) }); }
  }
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-fg-muted", empty && "rounded-xl border border-dashed border-line-strong p-5 text-sm")} data-testid="insights-note">
      {state.running ? <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin text-accent" aria-hidden /> Loading audience, ad copy and pictures from Meta. This takes about a minute.</span>
        : <>
          <span className="min-w-0 flex-1">{empty ? "Who saw your ads, on which placement and at what time is not loaded yet." : `Loaded from Meta ${relativeTime(at)}; refreshed with every sync.`}</span>
          {configured && <Button size="sm" variant={empty ? "primary" : "ghost"} onClick={() => void load()} data-testid="insights-refresh"><RefreshCw /> {empty ? "Load from Meta" : "Refresh"}</Button>}
        </>}
      {!state.running && errors.length > 0 && <p className="w-full text-warning">Some parts could not be refreshed: {errors.join(" · ")}</p>}
    </div>
  );
}
