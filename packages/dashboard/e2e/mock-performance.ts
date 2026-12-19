/*
 * Fixtures for the Performance dashboard's report endpoints. The same three ads as the overview in
 * mock-api.ts, plus a second hook of the winner, over ten days of data.
 */
const INSIGHTS = { running: false, accounts: { "meta:1": { at: "2026-10-30T08:00:00Z", from: "2026-08-02", to: "2026-10-30", ads: 4, errors: [] } } };
const RANGE = { from: "2026-10-01", to: "2026-10-30", days: 30 };
const PREVIOUS = { from: "2026-09-01", to: "2026-09-30", days: 30 };
const ACCOUNTS = [{ id: "meta:1", name: "Meta (CSV import)", platform: "meta", currency: "EUR" }];

const totals = (spend: number, impressions: number, plays: number, clicks: number, leads: number, purchases = 0) => ({
  spend, impressions, plays, holdNum: Math.round(plays * 0.3), holdDen: plays, clicks, landingViews: Math.round(clicks * 0.9), leads, purchases, value: purchases * 100,
  p25: plays, p50: Math.round(plays * 0.6), p75: Math.round(plays * 0.4), p100: Math.round(plays * 0.3), reactions: 12, comments: 3, shares: 2, saves: 4,
});
const sum = (list: Array<ReturnType<typeof totals>>) => list.reduce((a, t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v + ((a as Record<string, number>)[k] ?? 0)])) as ReturnType<typeof totals>);

const ad = (id: string, name: string, campaignName: string, projectId?: string) => ({
  id, accountId: "meta:1", platform: "meta", externalId: id.slice(5), name, campaignName, projectId, variantKey: projectId ? "h1_c1_9x16" : undefined,
  firstSeen: "2026-10-01", lastSeen: "2026-10-30", status: id === "meta:1" ? "ACTIVE" : "PAUSED",
});
const ADS = [
  { ad: ad("meta:1", "proj_1_h1_c1_9x16", "Trading DE", "proj_1"), creative: { key: "proj_1", concept: "proj_1", hook: "h1 c1" }, totals: totals(600, 40_000, 15_200, 600, 120, 20) },
  { ad: ad("meta:2", "Old creative", "Trading DE"), creative: { key: "old creative", concept: "Old creative" }, totals: totals(590, 40_000, 4_400, 300, 30, 2) },
  { ad: ad("meta:5", "proj_1_h2_c1_9x16", "Testing DE", "proj_1"), creative: { key: "proj_1", concept: "proj_1", hook: "h2 c1" }, totals: totals(300, 20_000, 5_000, 200, 30, 3) },
  { ad: ad("meta:3", "Tiny test", "Testing DE"), creative: { key: "tiny test", concept: "Tiny test" }, totals: totals(4, 300, 90, 5, 0) },
].map((a) => ({ ...a, trend: [1, 3, 2, 4], thumb: false }));

const share = (t: ReturnType<typeof totals>, f: number) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v * f)])) as ReturnType<typeof totals>;
const daily = (t: ReturnType<typeof totals>) => Array.from({ length: 30 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, ...share(t, i % 2 ? 1 / 40 : 1 / 25) }));
const breakdowns = {
  age_gender: [{ key: "25-34|male", ...totals(500, 40_000, 9_000, 500, 100) }, { key: "45-54|female", ...totals(500, 40_000, 9_000, 300, 40) }],
  placement: [{ key: "instagram|instagram_reels", ...totals(700, 50_000, 12_000, 600, 120) }, { key: "facebook|feed", ...totals(300, 20_000, 4_000, 200, 20) }],
  device: [{ key: "iphone", ...totals(600, 50_000, 12_000, 600, 100) }],
  country: [{ key: "DE", ...totals(900, 70_000, 12_000, 600, 130) }],
  hour: [{ key: "07", ...totals(100, 9_000, 2_000, 90, 20) }, { key: "20", ...totals(300, 9_000, 2_000, 90, 40) }],
};

/** The answer for a report endpoint, or undefined when `path` is not one. */
export function performanceReport(path: string, params: URLSearchParams): { status?: number; body: unknown } | undefined {
  const account = sum(ADS.map((a) => a.totals));
  if (path === "/api/performance/report") {
    const days = Number(params.get("days") ?? 30);
    return { body: {
      range: days === 7 ? { from: "2026-10-24", to: "2026-10-30", days: 7 } : RANGE, previousRange: PREVIOUS, bounds: { from: "2026-09-01", to: "2026-10-30" }, accounts: ACCOUNTS, currency: "EUR", goal: "leads",
      totals: account, previous: share(account, 0.8), daily: daily(account), ads: ADS, insights: INSIGHTS,
    } };
  }
  if (path === "/api/performance/audience") return { body: { accounts: ACCOUNTS, currency: "EUR", goal: "leads", breakdowns, window: { from: "2026-08-02", to: "2026-10-30" }, insights: INSIGHTS } };
  if (path === "/api/performance/insights/refresh") return { status: 202, body: { ...INSIGHTS, running: true } };
  const m = path.match(/^\/api\/performance\/ads\/([^/]+)\/(report|preview|thumb)$/);
  if (!m) return undefined;
  const a = ADS.find((x) => x.ad.id === decodeURIComponent(m[1]));
  if (!a) return { status: 404, body: { error: "Ad not found" } };
  if (m[2] === "thumb") return { status: 404, body: { error: "No picture" } };
  if (m[2] === "preview") return { status: 429, body: { error: "Meta's request limit is reached. Try again in a few minutes." } };
  return { body: {
    ad: a.ad, creative: a.creative, thumb: false, range: RANGE, previousRange: PREVIOUS, currency: "EUR", goal: "leads", totals: a.totals, previous: share(a.totals, 0.5), account, daily: daily(a.totals),
    lifetime: { from: "2026-09-12", to: "2026-10-30", totals: a.totals },
    variants: ADS.filter((x) => x.creative.key === a.creative.key).map((x) => ({ adId: x.ad.id, name: x.ad.name, campaignName: x.ad.campaignName, hook: (x.creative as { hook?: string }).hook, totals: x.totals, thumb: false })),
    detail: { previewLink: "https://fb.me/x", objective: "OUTCOME_LEADS", ageMin: 18, ageMax: 65, countries: ["DE", "AT"], title: "Dein System", body: "Kein Bauchgefühl mehr.", cta: "LEARN_MORE", landingUrl: "https://example.com/start",
      reach: 21_000, frequency: 1.9, avgWatchS: 5, playCurve: [100, 80, 50, 38, 30, 27, 25, 23, 21, 20, 19, 18, 17, 16, 15, 14, 10, 6, 2, 0, 0, 0], window: { from: "2026-08-02", to: "2026-10-30" } },
    accountCurve: [100, 75, 45, 33, 27, 24, 22, 20, 18, 17, 16, 15, 14, 13, 12, 11, 8, 5, 2, 0, 0, 0], breakdowns, insights: INSIGHTS,
  } };
}
