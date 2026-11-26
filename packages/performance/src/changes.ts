import type { AdScore, AdWindowTotals, PlatformAd } from "./types.js";

/*
 * "What changed since last sync". Every rescore stores a compact snapshot of the scores. The
 * previous snapshot only rotates out when the data moves forward (a later latest-metric date), so
 * clicking Sync without new data does not wipe the comparison.
 */

export interface SnapshotAd { adId: string; isWinner: boolean; isLoser: boolean; isFatigued: boolean; low: boolean }
export interface ScoreSnapshot {
  /** Latest metric date the scores were computed up to. */
  until: string;
  at: string;
  ads: SnapshotAd[];
  /** Raw 30-day totals over every ad (not the shrunk per-ad CPA). */
  spend: number;
  conversions: number;
}
export interface ScoreHistory { current: ScoreSnapshot; previous?: ScoreSnapshot }

export interface AdRef { adId: string; name: string }
export interface ChangeSummary {
  /** False until two snapshots with different data dates exist. */
  ready: boolean;
  since?: string;
  until?: string;
  newWinners: AdRef[];
  lostWinners: AdRef[];
  newlyFatigued: AdRef[];
  newLosers: AdRef[];
  spend?: { before: number; after: number };
  cpa?: { before: number; after: number };
}

export function snapshotScores(scores: AdScore[], totals: AdWindowTotals[], until: string, at: string): ScoreSnapshot {
  return {
    until, at,
    ads: scores.map((s) => ({ adId: s.adId, isWinner: s.isWinner, isLoser: s.isLoser, isFatigued: s.isFatigued, low: s.confidence === "low" })),
    spend: totals.reduce((a, t) => a + t.spend, 0),
    conversions: totals.reduce((a, t) => a + (t.conversions ?? 0), 0),
  };
}

export function rotateHistory(prev: ScoreHistory | undefined, next: ScoreSnapshot): ScoreHistory {
  if (!prev) return { current: next };
  if (next.until > prev.current.until) return { current: next, previous: prev.current };
  return { current: next, previous: prev.previous };
}

export function changesSince(history: ScoreHistory | undefined, ads: PlatformAd[]): ChangeSummary {
  const empty: ChangeSummary = { ready: false, newWinners: [], lostWinners: [], newlyFatigued: [], newLosers: [] };
  if (!history?.previous) return { ...empty, until: history?.current.until };
  const { previous: before, current: after } = history;
  const names = new Map(ads.map((a) => [a.id, a.name]));
  const prev = new Map(before.ads.map((a) => [a.adId, a]));
  const ref = (adId: string): AdRef => ({ adId, name: names.get(adId) ?? adId });
  const flipped = (flag: "isWinner" | "isLoser" | "isFatigued") => after.ads.filter((a) => a[flag] && !prev.get(a.adId)?.[flag]).map((a) => ref(a.adId));
  const now = new Map(after.ads.map((a) => [a.adId, a]));
  const cpa = (s: ScoreSnapshot) => (s.conversions > 0 ? s.spend / s.conversions : undefined);
  const cpaBefore = cpa(before), cpaAfter = cpa(after);
  return {
    ready: true, since: before.until, until: after.until,
    newWinners: flipped("isWinner"),
    lostWinners: before.ads.filter((a) => a.isWinner && !now.get(a.adId)?.isWinner).map((a) => ref(a.adId)),
    newlyFatigued: flipped("isFatigued"),
    newLosers: flipped("isLoser"),
    spend: { before: before.spend, after: after.spend },
    cpa: cpaBefore !== undefined && cpaAfter !== undefined ? { before: cpaBefore, after: cpaAfter } : undefined,
  };
}
