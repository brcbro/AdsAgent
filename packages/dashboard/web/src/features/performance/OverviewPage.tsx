import { useNavigate } from "react-router";
import { ArrowRight, CircleAlert } from "lucide-react";
import { Link } from "react-router";
import { relativeTime } from "@/lib/format";
import { Bars, ChartCard, Scatter } from "./charts";
import { ChangesLine, TodaySection } from "./TodaySection";
import { TilesWithTrend } from "./TrendCard";
import { AdLink, AdName, AdThumb, EfficiencyBadge, Funnel } from "./widgets";
import { MIN_RESULTS, efficiency, metric, metricMeta, show, shortDate, sumTotals, useFilters, type MetricTotals, type ReportAd } from "./data";
import type { PageProps } from "./PerformancePage";

export function OverviewPage({ report: r, goal, overview: d, onSync, onRunTeardowns }: PageProps) {
  const filters = useFilters();
  const navigate = useNavigate();
  const cost = metricMeta("costPerResult", goal);
  const results = metricMeta("results", goal);
  const average = metric(r.totals, "costPerResult", goal);
  const money = (v?: number) => show(v, "money", r.currency), money2 = (v?: number) => show(v, "money2", r.currency);

  const judged = r.ads.map((a) => ({ a, e: efficiency(a.totals, r.totals, goal), cost: metric(a.totals, "costPerResult", goal) }));
  const best = judged.filter((x) => x.e.level !== "early" && (x.e.ratio ?? 9) < 1 && (metric(x.a.totals, "results", goal) ?? 0) >= MIN_RESULTS).sort((x, y) => x.e.ratio! - y.e.ratio!).slice(0, 5);
  /** Money paid above the average price: a small overspend on a big ad matters more than a big one on a tiny ad. */
  const overpaid = (t: MetricTotals) => (average === undefined ? 0 : t.spend - (metric(t, "results", goal) ?? 0) * average);
  const worst = judged.filter((x) => x.e.level === "expensive" && overpaid(x.a.totals) > 0).sort((x, y) => overpaid(y.a.totals) - overpaid(x.a.totals)).slice(0, 5);

  const groups = new Map<string, ReportAd[]>();
  for (const a of r.ads) { const name = a.ad.campaignName ?? "No campaign name"; groups.set(name, [...(groups.get(name) ?? []), a]); }
  const campaigns = [...groups].map(([name, ads]) => ({ name, ads: ads.length, t: sumTotals(ads.map((a) => a.totals)) })).sort((a, b) => b.t.spend - a.t.spend);
  // Meta also reports days with no spend; the last day that cost money is the day delivery ended.
  const stopped = d.deliveryStoppedOn && ([...r.daily].reverse().find((x) => x.spend > 0)?.date ?? d.deliveryStoppedOn);
  const lastSync = d.accounts.map((a) => a.lastSyncAt).filter(Boolean).sort().at(-1);

  return (
    <div>
      {stopped && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning-subtle px-4 py-3 text-sm text-fg" data-testid="perf-delivery">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p><span className="font-semibold">Your ads stopped running: the last spend was on {shortDate(stopped)}.</span> The last sync ({relativeTime(lastSync)}) found nothing newer, so this page shows the last days with data.</p>
        </div>
      )}
      {!!d.leaderboard.length && <div className="mb-4 -mt-1"><ChangesLine c={d.changes} onFilter={(show) => navigate(filters.to("/ads", { show }))} /></div>}

      <TilesWithTrend tiles={["spend", "results", "costPerResult", "hookRate", "ctr", "cpm"]} totals={r.totals} previous={r.previous} daily={r.daily} range={r.range} goal={goal} currency={r.currency}
        compare={`vs previous ${r.range.days} days`}
        side={<ChartCard title="From view to result" hint="Where people drop off, all ads together" data-testid="perf-funnel"><Funnel totals={r.totals} goal={goal} /></ChartCard>} />

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <RankCard title={`Cheapest ${results.label.toLowerCase()}`} hint={`Ads with at least ${MIN_RESULTS} ${results.label.toLowerCase()} below the average of ${money2(average)}`} testId="perf-best"
          empty={`No ad with ${MIN_RESULTS} or more ${results.label.toLowerCase()} beats the average in this range.`}
          rows={best.map((x) => ({ ad: x.a, value: money2(x.cost), note: `${show(metric(x.a.totals, "results", goal), "int")} ${results.label.toLowerCase()} · ${money(x.a.totals.spend)} spent` }))} r={r} goal={goal} />
        <RankCard title="Costing you the most" hint="Ranked by money paid above the average price" testId="perf-worst"
          empty="No ad is clearly more expensive than average in this range."
          rows={worst.map((x) => ({ ad: x.a, value: `${money(overpaid(x.a.totals))} extra`, note: `${money2(x.cost)} per ${goal === "leads" ? "lead" : "purchase"} · ${money(x.a.totals.spend)} spent` }))} r={r} goal={goal} />
      </div>

      {!!d.today.length && <TodaySection actions={d.today} onSync={onSync} onRunTeardowns={onRunTeardowns} />}

      <div className="mt-6 grid gap-4 lg:grid-cols-5">
        <ChartCard className="lg:col-span-3" title="Where the money goes" data-testid="perf-scatter"
          hint={`Each dot is an ad. Far right and above the line: you spend a lot for expensive ${results.label.toLowerCase()}. Click a dot to open the ad.`}
          table={{ columns: ["Ad", "Spend", results.label, cost.label], rows: r.ads.map((a) => [a.ad.name, money(a.totals.spend), show(metric(a.totals, "results", goal), "int"), money2(metric(a.totals, "costPerResult", goal))]) }}>
          {average === undefined ? <p className="py-16 text-center text-sm text-fg-muted">No {results.label.toLowerCase()} in this range.</p> : (
            <Scatter label={`Spend against ${cost.label.toLowerCase()}, one dot per ad`} xLabel="Spend" yLabel={cost.label} formatX={money} formatY={money} reference={{ value: average, label: `Average ${money2(average)}` }} onOpen={(id) => navigate(filters.adPath(id))}
              // An ad with two results can land anywhere; it is in the table, not in the picture.
              points={judged.flatMap(({ a, e, cost: c }) => (e.level === "early" || c === undefined ? [] : [{
                id: a.ad.id, x: a.totals.spend, y: c, label: `${a.creative.concept}${a.creative.hook ? ` · Hook ${a.creative.hook}` : ""}`,
                rows: [{ label: cost.label.toLowerCase(), value: money2(c) }, { label: "spend", value: money(a.totals.spend) }, { label: results.label.toLowerCase(), value: show(metric(a.totals, "results", goal), "int") }],
              }]))} />
          )}
        </ChartCard>
        <ChartCard className="lg:col-span-2" title="Campaigns" hint={`${cost.label}, biggest budget first`} data-testid="perf-campaigns"
          table={{ columns: ["Campaign", "Spend", results.label, cost.label, "Click rate"], rows: campaigns.map((c) => [c.name, money(c.t.spend), show(metric(c.t, "results", goal), "int"), money2(metric(c.t, "costPerResult", goal)), show(metric(c.t, "ctr"), "pct")]) }}>
          <Bars label={`${cost.label} per campaign`} reference={average === undefined ? undefined : { value: average, label: `Average ${money2(average)}` }}
            rows={campaigns.slice(0, 8).map((c) => ({
              key: c.name, label: c.name, title: c.name, value: metric(c.t, "costPerResult", goal), display: money2(metric(c.t, "costPerResult", goal)),
              note: `${money(c.t.spend)} · ${show(metric(c.t, "results", goal), "int")} ${results.label.toLowerCase()} · ${c.ads} ad${c.ads === 1 ? "" : "s"}`,
              onClick: () => navigate(filters.to("/ads", { campaign: c.name })),
            }))} />
        </ChartCard>
      </div>
    </div>
  );
}

function RankCard({ title, hint, empty, rows, r, goal, testId }: {
  title: string; hint: string; empty: string; rows: Array<{ ad: ReportAd; value: string; note: string }>; r: PageProps["report"]; goal: PageProps["goal"]; testId: string;
}) {
  const filters = useFilters();
  return (
    <ChartCard title={title} hint={hint} data-testid={testId} actions={<Link to={filters.to("/ads", { sort: "costPerResult" })} className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">All ads <ArrowRight className="size-3" aria-hidden /></Link>}>
      {!rows.length ? <p className="py-8 text-center text-sm text-fg-muted">{empty}</p> : (
        <ol className="-mx-2">
          {rows.map(({ ad: a, value, note }, i) => (
            <li key={a.ad.id}>
              <AdLink to={filters.adPath(a.ad.id)}>
                <span className="flex items-center gap-3">
                  <span className="tabular w-4 shrink-0 text-center text-xs text-fg-muted">{i + 1}</span>
                  <AdThumb adId={a.ad.id} has={a.thumb} className="h-12 w-9" />
                  <span className="min-w-0 flex-1">
                    <AdName creative={a.creative} className="text-sm" />
                    <span className="mt-0.5 block truncate text-xs text-fg-muted">{note}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="tabular block text-sm font-semibold text-fg">{value}</span>
                    <EfficiencyBadge totals={a.totals} account={r.totals} goal={goal} />
                  </span>
                </span>
              </AdLink>
            </li>
          ))}
        </ol>
      )}
    </ChartCard>
  );
}
