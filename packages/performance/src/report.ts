import { parseCreativeName, type CreativeName } from "./creative-name.js";
import { sumTotals, type Goal, type MetricTotals } from "./metrics.js";
import type { AdDetail, BreakdownDim, BreakdownRow } from "./insights.js";
import type { AdAccount, PlatformAd } from "./types.js";

/*
 * The dashboard's reports: one date range over the daily rows, the range before it for comparison,
 * and the same numbers per day and per ad. Pure functions over rows the store reads.
 */

export interface DailyRow extends MetricTotals { adId: string; date: string }
export interface DateRange { from: string; to: string; days: number }
export interface DayPoint extends MetricTotals { date: string }

export interface ReportAd {
  ad: PlatformAd;
  creative: CreativeName;
  totals: MetricTotals;
  /** The range before; absent when the ad did not run then. */
  previous?: MetricTotals;
  daily: DayPoint[];
}
export interface PerformanceReport {
  range: DateRange;
  /** The range before this one; absent when the data does not reach back that far. */
  previousRange?: DateRange;
  /** First and last day with data. */
  bounds?: { from: string; to: string };
  accountId?: string;
  accounts: Array<Pick<AdAccount, "id" | "name" | "platform" | "currency">>;
  currency: string;
  /** What the account optimises for, from the campaigns' objectives or the numbers. */
  goal: Goal;
  totals: MetricTotals;
  previous?: MetricTotals;
  daily: DayPoint[];
  ads: ReportAd[];
}

export const shiftYmd = (ymd: string, days: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** `days` days up to the newest data (0 = everything). Anchored to the data, so a paused account still shows its last weeks. */
export function resolveRange(bounds: { from: string; to: string }, days: number): DateRange {
  const start = shiftYmd(bounds.to, -(days - 1));
  const from = days > 0 && start > bounds.from ? start : bounds.from;
  return { from, to: bounds.to, days: daysBetween(from, bounds.to) };
}
/** The equally long range right before; undefined when it would start before the first data day (a partial base would fake growth). */
export function previousRange(r: DateRange, bounds: { from: string }): DateRange | undefined {
  const to = shiftYmd(r.from, -1);
  const from = shiftYmd(to, -(r.days - 1));
  return from < bounds.from ? undefined : { from, to, days: r.days };
}

const groupBy = <T>(rows: T[], keyOf: (r: T) => string) => {
  const out = new Map<string, T[]>();
  for (const r of rows) { const key = keyOf(r); const list = out.get(key); if (list) list.push(r); else out.set(key, [r]); }
  return out;
};

/** One point per calendar day; days without delivery are zeros, not gaps. */
export function byDay(rows: DailyRow[], range: DateRange): DayPoint[] {
  const days = groupBy(rows, (r) => r.date);
  return Array.from({ length: range.days }, (_, i) => { const date = shiftYmd(range.from, i); return { date, ...sumTotals(days.get(date) ?? []) }; });
}

/** Meta's campaign objective when known (weighted by spend); otherwise whichever result there is more of. */
export function detectGoal(rows: DailyRow[], details: Map<string, AdDetail>): Goal {
  const spend = { leads: 0, purchases: 0 };
  for (const r of rows) {
    const objective = details.get(r.adId)?.objective ?? "";
    if (/LEAD/.test(objective)) spend.leads += r.spend;
    else if (/SALES|CONVERSIONS/.test(objective)) spend.purchases += r.spend;
  }
  if (spend.leads || spend.purchases) return spend.leads >= spend.purchases ? "leads" : "purchases";
  const t = sumTotals(rows);
  return (t.leads ?? 0) > (t.purchases ?? 0) ? "leads" : "purchases";
}

/** The goal of every account with data. Scores, diagnosis and advice judge its ads by this. */
export function accountGoals(rows: DailyRow[], ads: PlatformAd[], details: Map<string, AdDetail>): Map<string, Goal> {
  const accountOf = new Map(ads.map((a) => [a.id, a.accountId]));
  return new Map([...groupBy(rows, (r) => accountOf.get(r.adId) ?? "?")].map(([id, list]) => [id, detectGoal(list, details)]));
}

export function buildReport(input: {
  rows: DailyRow[]; ads: PlatformAd[]; accounts: AdAccount[]; details: Map<string, AdDetail>; days: number; accountId?: string;
}): PerformanceReport {
  const adsById = new Map(input.ads.map((a) => [a.id, a]));
  const accountSpend = new Map<string, number>();
  for (const r of input.rows) {
    const id = adsById.get(r.adId)?.accountId;
    if (id) accountSpend.set(id, (accountSpend.get(id) ?? 0) + r.spend);
  }
  const accounts = input.accounts.filter((a) => accountSpend.has(a.id)).sort((a, b) => accountSpend.get(b.id)! - accountSpend.get(a.id)!);
  // Amounts in different currencies cannot be added up: without a choice, the biggest account is shown.
  const mixed = new Set(accounts.map((a) => a.currency ?? "EUR")).size > 1;
  const chosen = accounts.find((a) => a.id === input.accountId) ?? (mixed ? accounts[0] : undefined);
  const rows = input.rows.filter((r) => { const ad = adsById.get(r.adId); return !!ad && (!chosen || ad.accountId === chosen.id); });

  const base = {
    accountId: chosen?.id, accounts: accounts.map(({ id, name, platform, currency }) => ({ id, name, platform, currency })),
    currency: chosen?.currency ?? accounts[0]?.currency ?? "EUR", goal: detectGoal(rows, input.details),
  };
  if (!rows.length) return { ...base, range: { from: "", to: "", days: 0 }, totals: sumTotals([]), daily: [], ads: [] };

  let bounds = { from: rows[0].date, to: rows[0].date };
  for (const { date } of rows) { if (date < bounds.from) bounds = { ...bounds, from: date }; if (date > bounds.to) bounds = { ...bounds, to: date }; }
  const range = resolveRange(bounds, input.days);
  const before = previousRange(range, bounds);
  const within = (x: DateRange) => (r: DailyRow) => r.date >= x.from && r.date <= x.to;
  const current = rows.filter(within(range));
  const earlier = before ? rows.filter(within(before)) : [];
  const earlierByAd = groupBy(earlier, (r) => r.adId);
  const ads = [...groupBy(current, (r) => r.adId)].flatMap(([id, list]): ReportAd[] => {
    const totals = sumTotals(list);
    if (!totals.spend && !totals.impressions) return [];
    const ad = adsById.get(id)!;
    const prev = earlierByAd.get(id);
    return [{ ad, creative: parseCreativeName(ad.name), totals, previous: prev && sumTotals(prev), daily: byDay(list, range) }];
  }).sort((a, b) => b.totals.spend - a.totals.spend);
  return { ...base, range, previousRange: before, bounds, totals: sumTotals(current), previous: before && sumTotals(earlier), daily: byDay(current, range), ads };
}

export interface BreakdownSlice extends MetricTotals { key: string }
export type Breakdowns = Partial<Record<BreakdownDim, BreakdownSlice[]>>;
/** Breakdown rows of one or many ads, summed per key, biggest spend first. */
export function sumBreakdowns(rows: BreakdownRow[]): Breakdowns {
  const out: Breakdowns = {};
  for (const [dim, list] of groupBy(rows, (r) => r.dim)) {
    out[dim as BreakdownDim] = [...groupBy(list, (r) => r.key)].map(([key, slices]) => ({ key, ...sumTotals(slices) })).sort((a, b) => b.spend - a.spend);
  }
  return out;
}
