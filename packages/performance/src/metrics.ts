/*
 * Metric totals and the ratios derived from them, shared by the server's reports and the dashboard UI.
 * Pure and import-free, because the browser bundle uses it too. Ratios are always computed from
 * summed counts (never averaged), and a missing value stays undefined, never 0.
 */

/** Additive counts only. Reach is left out on purpose: the same person on two days would count twice. */
export interface MetricTotals {
  spend: number;
  impressions: number;
  /** Link clicks (all clicks for CSVs without a link-click column). */
  clicks?: number;
  /** Meta: 3-second plays. Google: views. */
  plays?: number;
  /** Numerator and denominator of the hold rate. Meta: ThruPlays ÷ 3-second plays. Google: 100% ÷ 25% quartile. */
  holdNum?: number;
  holdDen?: number;
  p25?: number;
  p50?: number;
  p75?: number;
  p100?: number;
  landingViews?: number;
  leads?: number;
  purchases?: number;
  value?: number;
  reactions?: number;
  comments?: number;
  shares?: number;
  saves?: number;
}

const FIELDS = [
  "clicks", "plays", "holdNum", "holdDen", "p25", "p50", "p75", "p100", "landingViews", "leads", "purchases", "value",
  "reactions", "comments", "shares", "saves",
] as const;

export function sumTotals(rows: Iterable<MetricTotals>): MetricTotals {
  const out: MetricTotals = { spend: 0, impressions: 0 };
  for (const r of rows) {
    out.spend += r.spend; out.impressions += r.impressions;
    for (const f of FIELDS) if (r[f] !== undefined) out[f] = (out[f] ?? 0) + (r[f] as number);
  }
  return out;
}

/** What the ads are supposed to produce; decides which cost leads the page. */
export type Goal = "leads" | "purchases";
/** How a cost per result is named in sentences; "CPA" has always meant purchases here. */
export const costName = (goal: Goal | undefined) => (goal === "leads" ? "cost per lead" : "CPA");

export type MetricKey =
  | "spend" | "results" | "costPerResult" | "impressions" | "clicks" | "ctr" | "cpc" | "cpm"
  | "hookRate" | "holdRate" | "completionRate" | "landingViews" | "landingRate" | "resultRate" | "roas" | "purchases" | "leads";

const div = (a: number | undefined, b: number | undefined) => (a === undefined || !b || b <= 0 ? undefined : a / b);

export function metric(t: MetricTotals, key: MetricKey, goal: Goal = "leads"): number | undefined {
  const results = goal === "leads" ? t.leads : t.purchases;
  switch (key) {
    case "spend": return t.spend;
    case "impressions": return t.impressions;
    case "clicks": return t.clicks;
    case "landingViews": return t.landingViews;
    case "leads": return t.leads;
    case "purchases": return t.purchases;
    case "results": return results;
    case "costPerResult": return results ? t.spend / results : undefined;
    case "ctr": return div(t.clicks, t.impressions);
    case "cpc": return t.clicks ? t.spend / t.clicks : undefined;
    case "cpm": return t.impressions ? (t.spend / t.impressions) * 1000 : undefined;
    case "hookRate": return div(t.plays, t.impressions);
    case "holdRate": return div(t.holdNum, t.holdDen);
    case "completionRate": return div(t.p100, t.impressions);
    case "landingRate": return div(t.landingViews, t.clicks);
    case "resultRate": return div(results, t.clicks);
    // No value means value tracking is off, not a ROAS of 0.
    case "roas": return t.value ? div(t.value, t.spend) : undefined;
  }
}

/** Metrics where a smaller number is the better one. */
export const LOWER_IS_BETTER: ReadonlySet<MetricKey> = new Set<MetricKey>(["costPerResult", "cpc", "cpm"]);

/** Relative change, undefined without a usable base. */
export function change(now: number | undefined, before: number | undefined): number | undefined {
  return now === undefined || before === undefined || before <= 0 ? undefined : now / before - 1;
}
