import { useState } from "react";
import { Select } from "@/components/ui/primitives";
import { ChartCard, LineChart } from "./charts";
import { StatTile } from "./widgets";
import { metric, metricMeta, shortDate, show, type DateRange, type DayPoint, type Goal, type MetricKey, type MetricTotals } from "./data";

const CHOICES: MetricKey[] = ["spend", "results", "costPerResult", "resultRate", "hookRate", "holdRate", "ctr", "cpm", "cpc", "impressions", "clicks", "landingRate"];
/** A cost or a rate of a day with almost no delivery is noise that flattens the rest of the chart. */
const COUNTS = new Set<MetricKey>(["spend", "results", "impressions", "clicks"]);

function valueOn(d: DayPoint, key: MetricKey, goal: Goal, floor: number) {
  return !COUNTS.has(key) && d.impressions < floor ? undefined : metric(d, key, goal);
}

/** Headline numbers and one chart: clicking a number draws it. */
export function TilesWithTrend({ tiles, totals, previous, daily, range, goal, currency, side, compare, chartClassName }: {
  tiles: MetricKey[]; totals: MetricTotals; previous?: MetricTotals; daily: DayPoint[]; range: DateRange; goal: Goal; currency: string;
  side?: React.ReactNode; compare: string; chartClassName?: string;
}) {
  const [key, setKey] = useState<MetricKey>("costPerResult");
  const floor = Math.max(50, (totals.impressions / Math.max(1, daily.filter((d) => d.impressions > 0).length)) * 0.1);
  const meta = metricMeta(key, goal);
  const values = daily.map((d) => valueOn(d, key, goal, floor));
  const average = metric(totals, key, goal);
  const days = Math.max(1, range.days);
  const level = average === undefined ? undefined : COUNTS.has(key) ? average / days : average;
  const fmt = (v: number | undefined) => show(v, meta.format, currency);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="perf-stats">
        {tiles.map((k) => (
          <StatTile key={k} metricKey={k} totals={totals} previous={previous} goal={goal} currency={currency} active={k === key} onClick={() => setKey(k)} compare={compare}
            trend={daily.map((d) => valueOn(d, k, goal, floor))} />
        ))}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <ChartCard title={`${meta.label} per day`} hint={meta.hint} data-testid="perf-trend" className={chartClassName ?? (side ? "lg:col-span-2" : "lg:col-span-3")}
          actions={<Select aria-label="Metric in the chart" className="h-8 w-auto text-xs" value={key} onChange={(e) => setKey(e.target.value as MetricKey)}>{CHOICES.map((k) => <option key={k} value={k}>{metricMeta(k, goal).label}</option>)}</Select>}
          table={{ columns: ["Day", meta.label, "Spend", metricMeta("results", goal).label], rows: daily.map((d, i) => [shortDate(d.date), fmt(values[i]), show(d.spend, "money2", currency), show(metric(d, "results", goal), "int")]).reverse() }}>
          {values.some((v) => v !== undefined) ? (
            <LineChart label={`${meta.label} per day`} labels={daily.map((d) => shortDate(d.date))} format={fmt} height={260}
              series={[
                { label: meta.label, values, color: "var(--viz-1)", fill: COUNTS.has(key) },
                ...(level !== undefined && daily.length > 1 ? [{ label: COUNTS.has(key) ? "Daily average" : "Average of the range", values: daily.map(() => level), color: "var(--fg-muted)", dashed: true }] : []),
              ]}
              extra={(i) => [
                ...(key !== "spend" ? [{ label: "spend", value: show(daily[i].spend, "money", currency) }] : []),
                ...(key !== "results" ? [{ label: metricMeta("results", goal).label.toLowerCase(), value: show(metric(daily[i], "results", goal), "int") }] : []),
              ]} />
          ) : <p className="py-16 text-center text-sm text-fg-muted">No data for this number in the selected range.</p>}
        </ChartCard>
        {side}
      </div>
    </>
  );
}
