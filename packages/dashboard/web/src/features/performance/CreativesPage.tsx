import { useMemo } from "react";
import { Link } from "react-router";
import { Images } from "lucide-react";
import { cn } from "@/lib/format";
import { Badge, EmptyState } from "@/components/ui/primitives";
import { Bars, ChartCard } from "./charts";
import { AdThumb, EfficiencyBadge } from "./widgets";
import { MIN_RESULTS, efficiency, metric, metricMeta, show, sumTotals, useFilters, type CreativeName, type Goal, type MetricTotals, type ReportAd } from "./data";
import type { PageProps } from "./PerformancePage";

export interface HookGroup { hook: string; ads: Array<{ adId: string; thumb: boolean }>; totals: MetricTotals }
interface Concept { creative: CreativeName; hooks: HookGroup[]; totals: MetricTotals }

/** Copies of one ad in several campaigns are the same creative: added up, they make a fairer sample. */
export function byHook(ads: Array<{ adId: string; hook?: string; totals: MetricTotals; thumb: boolean }>): HookGroup[] {
  const hooks = new Map<string, typeof ads>();
  for (const a of ads) hooks.set(a.hook ?? "—", [...(hooks.get(a.hook ?? "—") ?? []), a]);
  return [...hooks].map(([hook, list]) => ({ hook, ads: list.map(({ adId, thumb }) => ({ adId, thumb })), totals: sumTotals(list.map((a) => a.totals)) })).sort((a, b) => a.hook.localeCompare(b.hook, "en", { numeric: true }));
}

/** Names a winner only when both sides have enough results and the gap is clear. */
export function hookVerdict(hooks: HookGroup[], goal: Goal): { best?: string; text: string } {
  const solid = hooks.filter((h) => (metric(h.totals, "results", goal) ?? 0) >= MIN_RESULTS).sort((a, b) => metric(a.totals, "costPerResult", goal)! - metric(b.totals, "costPerResult", goal)!);
  const one = goal === "leads" ? "leads" : "purchases";
  if (solid.length < 2) return { text: hooks.length < 2 ? "Only one hook has run, so there is nothing to compare yet." : `Too early to pick a hook: at least two need ${MIN_RESULTS} ${one}.` };
  const [first, second] = solid.map((h) => metric(h.totals, "costPerResult", goal)!);
  const gap = 1 - first / second;
  return gap >= 0.15 ? { best: solid[0].hook, text: `Hook ${solid[0].hook} brings ${one} ${Math.round(gap * 100)}% cheaper than the next best hook.` } : { text: "The hooks perform about the same. Test a more different opening." };
}

export function CreativesPage({ report, goal }: PageProps) {
  const concepts = useMemo(() => {
    const groups = new Map<string, ReportAd[]>();
    for (const a of report.ads) groups.set(a.creative.key, [...(groups.get(a.creative.key) ?? []), a]);
    return [...groups.values()].map((ads): Concept => ({
      creative: ads[0].creative, totals: sumTotals(ads.map((a) => a.totals)),
      hooks: byHook(ads.map((a) => ({ adId: a.ad.id, hook: a.creative.hook, totals: a.totals, thumb: a.thumb }))),
    })).sort((a, b) => b.totals.spend - a.totals.spend);
  }, [report.ads]);
  const average = metric(report.totals, "costPerResult", goal);
  const cost = metricMeta("costPerResult", goal), many = metricMeta("results", goal).label.toLowerCase();
  const money2 = (v?: number) => show(v, "money2", report.currency);

  const rollup = (pick: (c: CreativeName) => string | undefined) => {
    const groups = new Map<string, MetricTotals[]>();
    for (const a of report.ads) { const k = pick(a.creative); if (k) groups.set(k, [...(groups.get(k) ?? []), a.totals]); }
    return [...groups].map(([name, list]) => ({ name, ads: list.length, t: sumTotals(list) })).sort((a, b) => b.t.spend - a.t.spend).slice(0, 7);
  };
  const splits = [{ title: "By theme", hint: "The story the ad tells", rows: rollup((c) => c.theme) }, { title: "By presenter", hint: "Who speaks in the opening", rows: rollup((c) => c.presenter) }].filter((s) => s.rows.length > 1);

  if (!concepts.length) return <EmptyState icon={<Images />} title="No ads in this range" description="Choose a longer date range." />;
  return (
    <div className="space-y-5">
      <p className="text-sm text-fg-secondary">Ads that test the same idea, side by side, so you can see which opening to reuse. Ads are grouped by their name, and copies of the same ad are added up.</p>
      {splits.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {splits.map((s) => (
            <ChartCard key={s.title} title={s.title} hint={`${s.hint} · ${cost.label.toLowerCase()}`} table={{ columns: [s.title.slice(3).replace(/^\w/, (c) => c.toUpperCase()), "Spend", metricMeta("results", goal).label, cost.label, "Hook rate"], rows: s.rows.map((x) => [x.name, show(x.t.spend, "money", report.currency), show(metric(x.t, "results", goal), "int"), money2(metric(x.t, "costPerResult", goal)), show(metric(x.t, "hookRate"), "pct")]) }}>
              <Bars label={`${cost.label} ${s.title.toLowerCase()}`} reference={average === undefined ? undefined : { value: average, label: `Average ${money2(average)}` }}
                rows={s.rows.map((x) => {
                  const early = efficiency(x.t, report.totals, goal).level === "early";
                  const c = metric(x.t, "costPerResult", goal);
                  return { key: x.name, label: x.name, value: early ? undefined : c, display: early ? "too early" : c === undefined ? `no ${many}` : money2(c), note: `${show(x.t.spend, "money", report.currency)} · ${show(metric(x.t, "results", goal), "int")} ${many} · ${x.ads} ad${x.ads === 1 ? "" : "s"}` };
                })} />
            </ChartCard>
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {concepts.map((c) => (
          <article key={c.creative.key} className="rounded-xl border border-line bg-surface p-4 shadow-xs" data-testid="concept-card">
            <header className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold text-fg" title={c.creative.concept}>{c.creative.concept}</h2>
                <p className="mt-0.5 truncate text-xs text-fg-muted">{[c.creative.batch, c.creative.presenter, c.creative.theme].filter(Boolean).join(" · ") || "Single ad"}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-base font-semibold text-fg">{money2(metric(c.totals, "costPerResult", goal))}</p>
                <EfficiencyBadge totals={c.totals} account={report.totals} goal={goal} />
              </div>
            </header>
            <HookTable hooks={c.hooks} goal={goal} currency={report.currency} className="mt-3" />
          </article>
        ))}
      </div>
    </div>
  );
}

/** The hooks of one idea with the two numbers a hook is judged by: does it stop people, and does it sell? */
export function HookTable({ hooks, goal, currency, current, className }: { hooks: HookGroup[]; goal: Goal; currency: string; current?: string; className?: string }) {
  const { adPath } = useFilters();
  const verdict = hookVerdict(hooks, goal);
  const maxHook = Math.max(0.0001, ...hooks.map((h) => metric(h.totals, "hookRate") ?? 0));
  return (
    <div className={className}>
      <table className="w-full text-sm">
        <thead className="text-xs text-fg-muted">
          <tr><th scope="col" className="pb-1 text-left font-medium">Hook</th><th scope="col" className="pb-1 text-left font-medium">Hook rate</th><th scope="col" className="pb-1 text-right font-medium">Spend</th><th scope="col" className="pb-1 text-right font-medium">{metricMeta("results", goal).label}</th><th scope="col" className="pb-1 text-right font-medium">{metricMeta("costPerResult", goal).label}</th></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {hooks.map((h) => {
            const rate = metric(h.totals, "hookRate");
            // Several copies: the one the user is on, or the first, which is the biggest.
            const target = h.ads.find((a) => a.adId === current) ?? h.ads[0];
            return (
              <tr key={h.hook} className={cn(h.ads.some((a) => a.adId === current) && "bg-accent-subtle")}>
                <td className="py-1.5 pr-2">
                  <Link to={adPath(target.adId)} className="flex items-center gap-2 hover:underline">
                    <AdThumb adId={target.adId} has={target.thumb} className="h-10 w-7" />
                    <span className="font-medium text-fg">{h.hook}</span>
                    {verdict.best === h.hook && <Badge tone="success">Best</Badge>}
                    {h.ads.length > 1 && <span className="text-xs text-fg-muted">{h.ads.length} copies</span>}
                  </Link>
                </td>
                <td className="w-1/4 py-1.5 pr-2">
                  <span className="tabular text-fg">{show(rate, "pct")}</span>
                  <span className="mt-1 block h-1.5 rounded-r bg-viz-1" style={{ width: `${((rate ?? 0) / maxHook) * 100}%` }} aria-hidden />
                </td>
                <td className="tabular py-1.5 text-right">{show(h.totals.spend, "money", currency)}</td>
                <td className="tabular py-1.5 text-right">{show(metric(h.totals, "results", goal), "int")}</td>
                <td className="tabular py-1.5 text-right font-medium text-fg">{show(metric(h.totals, "costPerResult", goal), "money2", currency)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 border-t border-line pt-2 text-xs text-fg-secondary" data-testid="hook-verdict">{verdict.text}</p>
    </div>
  );
}
