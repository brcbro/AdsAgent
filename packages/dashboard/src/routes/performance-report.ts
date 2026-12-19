import fs from "node:fs";
import type express from "express";
import {
  MetaApiError, accountGoals, rescore, PREVIEW_FORMATS, THUMBS_DIR, buildReport, metaAdapters, parseCreativeName, sumBreakdowns, sumTotals, syncInsights, thumbFile,
  type AdDetail, type PerformanceStore, type PreviewFormat,
} from "@ai-ads/performance";
import { asyncHandler, rejectCrossSite } from "../http.js";

/** Meta signs preview links for a while; asking again for each tab switch would waste the small call budget. */
const PREVIEW_TTL_MS = 10 * 60_000;

/** Mean play curve over the ads, weighted by their plays, so one tiny ad doesn't bend it. */
function meanCurve(details: Iterable<AdDetail>, plays: Map<string, number>): number[] | undefined {
  const sums: number[] = [];
  let weight = 0;
  for (const d of details) {
    const w = plays.get(d.adId) ?? 0;
    if (!d.playCurve || !w) continue;
    d.playCurve.forEach((v, i) => { sums[i] = (sums[i] ?? 0) + v * w; });
    weight += w;
  }
  return weight ? sums.map((s) => s / weight) : undefined;
}

/** The multi-page dashboard's read side. Everything but the ad preview comes from the local database. */
export function registerPerformanceReportRoutes(app: express.Express, store: PerformanceStore): { refreshInsights: () => Promise<void>; state: () => object } {
  let running: Promise<void> | undefined;
  let lastError: string | undefined;
  const refreshInsights = () => {
    running ??= syncInsights(store, metaAdapters(store), { thumbsDir: THUMBS_DIR })
      .then(() => {
        lastError = undefined;
        // The campaigns' objectives arrive with the details: if they change what an account is judged by, its scores must follow.
        const goals = accountGoals(store.dailyRows(), store.ads(), store.adDetails());
        const accountOf = new Map(store.ads().map((a) => [a.id, a.accountId]));
        if (store.scores().some((s) => (s.goal ?? "purchases") !== goals.get(accountOf.get(s.adId) ?? ""))) rescore(store);
      }, (err) => { lastError = err instanceof Error ? err.message : String(err); console.error("[performance] insights:", lastError); })
      .finally(() => { running = undefined; });
    return running;
  };
  const state = () => ({ running: !!running, error: lastError, accounts: store.insightsStatus() });

  const query = (req: express.Request) => {
    const days = Number(req.query.days ?? 30);
    return {
      days: Number.isInteger(days) && days >= 0 && days <= 3650 ? days : 30,
      accountId: typeof req.query.account === "string" && req.query.account ? req.query.account : undefined,
    };
  };
  const report = (q: { days: number; accountId?: string }, details = store.adDetails()) =>
    buildReport({ rows: store.dailyRows(), ads: store.ads(), accounts: store.accounts(), details, ...q });
  const hasThumb = (adId: string) => fs.existsSync(thumbFile(THUMBS_DIR, adId));

  app.get("/api/performance/report", (req, res) => {
    const r = report(query(req));
    // Rows only draw a spend sparkline; the full series is on the ad's own page.
    res.json({ ...r, ads: r.ads.map(({ daily, ...a }) => ({ ...a, trend: daily.map((d) => d.spend), thumb: hasThumb(a.ad.id) })), insights: state() });
  });

  app.get("/api/performance/ads/:id/report", (req, res) => {
    const ad = store.ad(req.params.id);
    if (!ad) { res.status(404).json({ error: "Ad not found" }); return; }
    const details = store.adDetails();
    const r = report({ days: query(req).days, accountId: ad.accountId }, details);
    const own = r.ads.find((a) => a.ad.id === ad.id);
    const creative = parseCreativeName(ad.name);
    const inAccount = new Set(store.ads().filter((a) => a.accountId === ad.accountId).map((a) => a.id));
    const plays = new Map<string, number>();
    const rows = store.dailyRows().filter((x) => inAccount.has(x.adId));
    for (const x of rows) plays.set(x.adId, (plays.get(x.adId) ?? 0) + (x.plays ?? 0));
    const ownRows = rows.filter((x) => x.adId === ad.id);
    res.json({
      ad, creative, thumb: hasThumb(ad.id), range: r.range, previousRange: r.previousRange, currency: r.currency, goal: r.goal,
      totals: own?.totals ?? sumTotals([]), previous: own?.previous, account: r.totals,
      daily: own?.daily ?? r.daily.map((d) => ({ date: d.date, ...sumTotals([]) })),
      lifetime: ownRows.length ? { from: ownRows[0].date, to: ownRows[ownRows.length - 1].date, totals: sumTotals(ownRows) } : undefined,
      variants: r.ads.filter((a) => a.creative.key === creative.key).map((a) => ({ adId: a.ad.id, name: a.ad.name, campaignName: a.ad.campaignName, hook: a.creative.hook, totals: a.totals, thumb: hasThumb(a.ad.id) })),
      detail: details.get(ad.id),
      accountCurve: meanCurve([...details.values()].filter((d) => inAccount.has(d.adId)), plays),
      breakdowns: sumBreakdowns(store.breakdowns({ adId: ad.id })),
      insights: state(),
    });
  });

  app.get("/api/performance/audience", (req, res) => {
    const r = report({ days: 0, accountId: query(req).accountId });
    // Without a chosen account, only accounts in the report's currency may be added up; the report already decided that.
    const ids = r.accountId ? [r.accountId] : r.accounts.map((a) => a.id);
    const rows = ids.flatMap((accountId) => store.breakdowns({ accountId }));
    const status = store.insightsStatus();
    const windows = ids.flatMap((id) => (status[id] ? [status[id]] : []));
    res.json({
      accountId: r.accountId, accounts: r.accounts, currency: r.currency, goal: r.goal, breakdowns: sumBreakdowns(rows),
      window: windows.length ? { from: windows.map((w) => w.from).sort()[0], to: windows.map((w) => w.to).sort().at(-1) } : undefined, insights: state(),
    });
  });

  app.post("/api/performance/insights/refresh", (_req, res) => {
    if (!metaAdapters(store).length) { res.status(409).json({ error: "Connect Meta on the Sources page first" }); return; }
    void refreshInsights();
    res.status(202).json(state());
  });

  app.get("/api/performance/ads/:id/thumb", (req, res) => {
    const file = thumbFile(THUMBS_DIR, req.params.id);
    if (!store.ad(req.params.id) || !fs.existsSync(file)) { res.status(404).json({ error: "No picture" }); return; }
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.type("jpeg").send(fs.readFileSync(file));
  });

  const previews = new Map<string, { url: string; at: number }>();
  app.get("/api/performance/ads/:id/preview", rejectCrossSite, asyncHandler(async (req, res) => {
    const ad = store.ad(req.params.id);
    const format = String(req.query.format ?? "reels");
    if (!ad || ad.platform !== "meta") { res.status(404).json({ error: "Ad not found" }); return; }
    if (!Object.hasOwn(PREVIEW_FORMATS, format)) { res.status(400).json({ error: "Unknown preview format" }); return; }
    const key = `${ad.id}|${format}`;
    const known = previews.get(key);
    if (known && Date.now() - known.at < PREVIEW_TTL_MS) { res.json({ url: known.url }); return; }
    const connectionId = store.accounts().find((a) => a.id === ad.accountId)?.connectionId;
    const adapters = metaAdapters(store);
    const adapter = adapters.find((a) => a.connectionId === connectionId) ?? adapters[0];
    if (!adapter) { res.status(409).json({ error: "Connect Meta on the Sources page first" }); return; }
    try {
      const url = await adapter.fetchPreviewUrl(ad.id, format as PreviewFormat);
      if (!url) { res.status(404).json({ error: "Meta has no preview for this placement" }); return; }
      previews.set(key, { url, at: Date.now() });
      res.json({ url });
    } catch (err) {
      if (err instanceof MetaApiError && err.rateLimited) { res.status(429).json({ error: "Meta's request limit is reached. Try again in a few minutes." }); return; }
      res.status(424).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }));

  return { refreshInsights, state };
}
