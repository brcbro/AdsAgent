import { useState } from "react";
import { Lightbulb } from "lucide-react";
import { Segmented, Skeleton } from "@/components/ui/primitives";
import { Bars, ChartCard, Columns, type TableData } from "./charts";
import { InsightsNote } from "./widgets";
import { LoadError, type PageProps } from "./PerformancePage";
import { MIN_RESULTS, metric, metricMeta, rangeLabel, show, sliceLabel, sumTotals, useAudience, type BreakdownDim, type Breakdowns, type Goal, type MetricKey, type MetricTotals, type Slice } from "./data";

export function AudiencePage({ goal, overview }: PageProps) {
  const audience = useAudience();
  if (audience.error) return <LoadError error={audience.error} onRetry={() => void audience.refetch()} />;
  if (!audience.data) return <Skeleton className="h-96 rounded-xl" />;
  const { breakdowns, currency, window, insights } = audience.data;
  const empty = !Object.values(breakdowns).some((s) => s?.length);
  return (
    <div className="space-y-4">
      {!empty && window && <p className="text-sm text-fg-secondary">Who saw your ads, where and when, {rangeLabel(window)}. Meta reports these splits for the whole period, so the date range does not apply here.</p>}
      {!empty && <AudienceCharts breakdowns={breakdowns} goal={goal} currency={currency} />}
      <InsightsNote state={insights} empty={empty} configured={overview.meta.configured} />
    </div>
  );
}

const AGES = ["13-17", "18-24", "25-34", "35-44", "45-54", "55-64", "65+"];
const DIM_LABEL: Record<BreakdownDim, string> = { age_gender: "age group", placement: "placement", device: "device", country: "country", hour: "hour" };
const results = (t: MetricTotals, goal: Goal) => metric(t, "results", goal) ?? 0;

/** The clearest lesson per split: the cheapest slice with enough results and real money behind it, and the dearest one. */
function lessons(b: Breakdowns, goal: Goal, currency: string): Array<{ dim: BreakdownDim; text: string }> {
  const out: Array<{ dim: BreakdownDim; text: string }> = [];
  for (const dim of ["age_gender", "placement", "device", "country"] as const) {
    const slices = (b[dim] ?? []).filter((s) => !/unknown/i.test(s.key));
    const spend = slices.reduce((a, s) => a + s.spend, 0);
    const solid = slices.filter((s) => s.spend >= spend * 0.05 && results(s, goal) >= MIN_RESULTS * 2).sort((x, y) => metric(x, "costPerResult", goal)! - metric(y, "costPerResult", goal)!);
    const best = solid[0], worst = solid[solid.length - 1];
    if (!best || !worst || best === worst) continue;
    const cb = metric(best, "costPerResult", goal)!, cw = metric(worst, "costPerResult", goal)!;
    if (cw / cb < 1.15) continue;
    out.push({ dim, text: `${sliceLabel(dim, best.key)} is the cheapest ${DIM_LABEL[dim]} at ${show(cb, "money2", currency)} per ${goal === "leads" ? "lead" : "purchase"}; ${sliceLabel(dim, worst.key)} costs ${show(cw, "money2", currency)} and takes ${Math.round((worst.spend / spend) * 100)}% of the budget.` });
  }
  return out;
}

/** All splits, read through one metric at a time. Used for the whole account and for one ad. */
export function AudienceCharts({ breakdowns: b, goal, currency }: { breakdowns: Breakdowns; goal: Goal; currency: string }) {
  const [key, setKey] = useState<MetricKey>("costPerResult");
  const meta = metricMeta(key, goal), many = metricMeta("results", goal).label;
  const fmt = (v: number | undefined) => show(v, meta.format, currency);
  /** A cost from one or two results is luck; those slices show their counts instead. */
  const value = (t: MetricTotals | undefined) => (!t || (key === "costPerResult" && results(t, goal) < 3) || (key === "ctr" && t.impressions < 200) || (key === "hookRate" && t.impressions < 200) ? undefined : metric(t, key, goal));
  const extra = (t: MetricTotals | undefined) => (t ? [{ label: "spend", value: show(t.spend, "money", currency) }, { label: many.toLowerCase(), value: show(results(t, goal), "int") }] : []);
  const table = (dim: BreakdownDim, slices: Slice[]): TableData => ({
    columns: [DIM_LABEL[dim].replace(/^\w/, (c) => c.toUpperCase()), "Spend", many, metricMeta("costPerResult", goal).label, "Click rate", "Hook rate"],
    rows: slices.map((s) => [sliceLabel(dim, s.key), show(s.spend, "money", currency), show(results(s, goal), "int"), show(metric(s, "costPerResult", goal), "money2", currency), show(metric(s, "ctr"), "pct"), show(metric(s, "hookRate"), "pct")]),
  });
  const bars = (dim: BreakdownDim, limit = 8) => {
    const slices = b[dim] ?? [];
    const spend = slices.reduce((a, s) => a + s.spend, 0) || 1;
    return slices.filter((s) => s.spend > 0).slice(0, limit).map((s) => ({
      key: s.key, label: sliceLabel(dim, s.key), value: value(s), display: value(s) === undefined && s.spend ? "too few to judge" : fmt(value(s)), muted: s.spend / spend < 0.03,
      note: `${Math.round((s.spend / spend) * 100)}% of spend · ${show(results(s, goal), "int")} ${many.toLowerCase()}`,
    }));
  };

  const people = new Map((b.age_gender ?? []).map((s) => [s.key, s]));
  const ages = AGES.filter((a) => ["male", "female"].some((g) => people.get(`${a}|${g}`)?.spend));
  const hours = new Map((b.hour ?? []).map((s) => [s.key, s]));
  const everyHour = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
  const average = value(sumTotals(b.placement ?? b.device ?? b.country ?? []));
  const reference = average === undefined || key === "spend" || key === "results" ? undefined : { value: average, label: `Average ${fmt(average)}` };
  const learned = lessons(b, goal, currency);

  return (
    <div className="space-y-4" data-testid="audience">
      {learned.length > 0 && (
        <section className="rounded-xl border border-accent/20 bg-accent-subtle p-4" data-testid="audience-lessons">
          <h2 className="flex items-center gap-2 text-base font-semibold text-fg"><Lightbulb className="size-4 text-accent" aria-hidden /> What this tells you</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-fg-secondary">{learned.map((l) => <li key={l.dim}>{l.text}</li>)}</ul>
        </section>
      )}
      <div className="flex items-center gap-2 overflow-x-auto">
        <span className="shrink-0 text-xs text-fg-muted max-sm:hidden">Compare by</span>
        <Segmented<MetricKey> label="Compare by" size="sm" value={key} onChange={setKey} options={(["costPerResult", "results", "spend", "ctr", "hookRate"] as const).map((k) => ({ value: k, label: metricMeta(k, goal).label, title: metricMeta(k, goal).hint }))} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {ages.length > 0 && (
          <ChartCard title="Age and gender" hint={`${meta.label} per group`} table={table("age_gender", b.age_gender!)} data-testid="audience-age">
            <Columns label={`${meta.label} by age and gender`} categories={ages} format={fmt} height={240}
              series={[{ label: "Men", color: "var(--viz-1)", values: ages.map((a) => value(people.get(`${a}|male`))) }, { label: "Women", color: "var(--viz-2)", values: ages.map((a) => value(people.get(`${a}|female`))) }]}
              extra={(i) => [{ label: "spend on men", value: show(people.get(`${ages[i]}|male`)?.spend ?? 0, "money", currency) }, { label: "spend on women", value: show(people.get(`${ages[i]}|female`)?.spend ?? 0, "money", currency) }]} />
          </ChartCard>
        )}
        {hours.size > 0 && (
          <ChartCard title="Time of day" hint={`${meta.label} per hour, in the ad account's time zone`} table={table("hour", everyHour.flatMap((h) => hours.get(h) ?? []))}>
            <Columns label={`${meta.label} by hour`} categories={everyHour} format={fmt} height={264} everyLabel={3} series={[{ label: meta.label, color: "var(--viz-1)", values: everyHour.map((h) => value(hours.get(h))) }]} extra={(i) => extra(hours.get(everyHour[i]))} />
          </ChartCard>
        )}
        {!!b.placement?.length && <ChartCard title="Placement" hint={`${meta.label} where the ad was shown, biggest spend first`} table={table("placement", b.placement)}><Bars label={`${meta.label} by placement`} rows={bars("placement")} reference={reference} /></ChartCard>}
        <div className="space-y-4">
          {!!b.country?.length && <ChartCard title="Country" hint={meta.label} table={table("country", b.country)}><Bars label={`${meta.label} by country`} rows={bars("country", 5)} reference={reference} /></ChartCard>}
          {!!b.device?.length && <ChartCard title="Device" hint={meta.label} table={table("device", b.device)}><Bars label={`${meta.label} by device`} rows={bars("device", 5)} reference={reference} /></ChartCard>}
        </div>
      </div>
    </div>
  );
}
