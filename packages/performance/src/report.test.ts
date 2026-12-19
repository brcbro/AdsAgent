import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { MetaAdapter, mapDetailRow } from "./adapters/meta.js";
import { changesSince } from "./changes.js";
import { parseCreativeName } from "./creative-name.js";
import { diagnoseAll } from "./diagnose.js";
import { syncInsights, thumbFile } from "./insights.js";
import { change, metric, sumTotals } from "./metrics.js";
import { buildReport, previousRange, resolveRange, sumBreakdowns, type DailyRow } from "./report.js";
import { computeScores } from "./score.js";
import { PerformanceStore } from "./store.js";
import type { AdAccount, PlatformAd } from "./types.js";

const account = (id: string, currency = "EUR"): AdAccount => ({ id, platform: "meta", externalId: id.slice(5), name: id, currency, status: "connected" });
const ad = (id: string, accountId = "meta:1", name = id): PlatformAd => ({ id, accountId, platform: "meta", externalId: id.slice(5), name, firstSeen: "2026-10-01", lastSeen: "2026-10-30" });
const row = (adId: string, date: string, over: Partial<DailyRow> = {}): DailyRow => ({ adId, date, spend: 10, impressions: 1000, clicks: 20, plays: 300, leads: 2, ...over });

test("ratios come from summed counts and stay undefined without a base", () => {
  const t = sumTotals([{ spend: 10, impressions: 100, clicks: 10, leads: 1 }, { spend: 30, impressions: 900, clicks: 10, leads: 3 }]);
  assert.equal(metric(t, "ctr"), 0.02);
  assert.equal(metric(t, "costPerResult", "leads"), 10);
  assert.equal(metric(t, "costPerResult", "purchases"), undefined);
  assert.equal(metric(t, "hookRate"), undefined);
  assert.equal(metric(sumTotals([]), "cpm"), undefined);
  assert.equal(change(12, 10)?.toFixed(2), "0.20");
  assert.equal(change(12, 0), undefined);
});

test("names: hook variants of one idea share a key; copies collapse; unknown names stand alone", () => {
  const a = parseCreativeName("Batch #006 Ad 33_Hook A_Creator 2 Kueche Hook + Voice Over/B-Roll_Moment_Reingeschaut");
  const b = parseCreativeName("Batch #006 Ad 33_Hook B_Creator 2 Kueche Hook + Voice Over/B-Roll_Moment_Reingeschaut - Copy");
  assert.equal(a.key, b.key);
  assert.deepEqual([a.hook, b.hook, a.concept, a.presenter, a.theme], ["A", "B", "Ad 33 · Reingeschaut", "Creator 2 Kueche", "Moment"]);
  assert.equal(parseCreativeName("Batch #004 Ad 24_Hook C_Creator 2 Hook + Voice Over/B-Roll_FreiheitStatus_ErsteWoche").presenter, "Creator 2");
  assert.equal(parseCreativeName("Batch #002_Ad 6_Hook B - Copy").concept, "Ad 6");
  assert.deepEqual(parseCreativeName("proj_1_h1_c2_9x16"), { key: "proj_1", concept: "proj_1", hook: "h1 c2" });
  assert.deepEqual(parseCreativeName("Old creative"), { key: "old creative", concept: "Old creative" });
});

test("ranges are anchored to the data, and a comparison needs a complete earlier range", () => {
  const bounds = { from: "2026-10-01", to: "2026-10-20" };
  assert.deepEqual(resolveRange(bounds, 7), { from: "2026-10-14", to: "2026-10-20", days: 7 });
  assert.deepEqual(resolveRange(bounds, 0), { from: "2026-10-01", to: "2026-10-20", days: 20 });
  assert.equal(resolveRange(bounds, 90).from, "2026-10-01");
  assert.deepEqual(previousRange(resolveRange(bounds, 7), bounds), { from: "2026-10-07", to: "2026-10-13", days: 7 });
  assert.equal(previousRange(resolveRange(bounds, 14), bounds), undefined);
});

test("a report sums the range, compares with the one before, fills empty days and leaves out ads without delivery", () => {
  const rows = [row("meta:a", "2026-10-07"), row("meta:a", "2026-10-14", { spend: 40, leads: 4 }), row("meta:a", "2026-10-20"), row("meta:b", "2026-10-20", { spend: 0, impressions: 0, leads: 0 }), row("meta:a", "2026-10-01")];
  const r = buildReport({ rows, ads: [ad("meta:a"), ad("meta:b")], accounts: [account("meta:1")], details: new Map(), days: 7 });
  assert.equal(r.totals.spend, 50);
  assert.equal(r.previous?.spend, 10);
  assert.equal(r.daily.length, 7);
  assert.deepEqual(r.daily.map((d) => d.spend), [40, 0, 0, 0, 0, 0, 10]);
  assert.deepEqual(r.ads.map((a) => a.ad.id), ["meta:a"]);
  assert.equal(r.goal, "leads");
});

test("currencies are never added up: the account with the most spend is shown until one is chosen", () => {
  const input = {
    rows: [row("meta:a", "2026-10-20", { spend: 5 }), row("meta:b", "2026-10-20", { spend: 50 })], ads: [ad("meta:a", "meta:1"), ad("meta:b", "meta:2")],
    accounts: [account("meta:1", "EUR"), account("meta:2", "USD")], details: new Map(), days: 30,
  };
  const r = buildReport(input);
  assert.deepEqual([r.accountId, r.currency, r.totals.spend], ["meta:2", "USD", 50]);
  assert.equal(buildReport({ ...input, accountId: "meta:1" }).totals.spend, 5);
});

test("the campaign objective decides the goal even when the other result is more frequent", () => {
  const details = new Map([["meta:a", { adId: "meta:a", objective: "OUTCOME_SALES" }]]);
  assert.equal(buildReport({ rows: [row("meta:a", "2026-10-20", { purchases: 1 })], ads: [ad("meta:a")], accounts: [account("meta:1")], details, days: 7 }).goal, "purchases");
});

test("a lead account is scored and diagnosed by cost per lead, a sales account by purchases", () => {
  const t = (adId: string, accountId: string, leads: number, conversions: number) =>
    ({ adId, accountId, platform: "meta" as const, days: 30, impressions: 50_000, spend: 1000, clicks: 1000, linkClicks: 1000, videoPlays3s: 10_000, videoThruplays: 3000, leads, conversions, conversionValue: conversions * 500 });
  // "a" brings cheap leads, "c" happens to have the purchases.
  const totals = ["meta:1", "meta:2"].flatMap((acc) => [t(`${acc}a`, acc, 200, 1), t(`${acc}b`, acc, 100, 2), t(`${acc}c`, acc, 40, 9)]);
  const scores = computeScores({ totals, goals: new Map([["meta:1", "leads" as const]]) });
  const winner = (acc: string) => scores.find((s) => s.adId.startsWith(acc) && s.isWinner)!;
  assert.deepEqual([winner("meta:1").adId, winner("meta:1").goal], ["meta:1a", "leads"]);
  assert.deepEqual([winner("meta:2").adId, winner("meta:2").goal], ["meta:2c", undefined]);
  const ads = totals.map((x) => ad(x.adId, x.accountId));
  assert.match(diagnoseAll(scores, ads).get("meta:1c")!.summary, /^High cost per lead \(/);
  assert.match(diagnoseAll(scores, ads).get("meta:2a")!.summary, /^High CPA \(/);

  const store = new PerformanceStore(":memory:");
  store.replaceScores(scores);
  assert.equal(store.scores().find((s) => s.adId === "meta:1a")?.goal, "leads");
  store.close();
});

test("a small ad with cheap impressions and dear leads is not credited with a cheap cost per lead", () => {
  const t = (adId: string, impressions: number, spend: number, leads: number) =>
    ({ adId, accountId: "meta:1", platform: "meta" as const, days: 30, impressions, spend, clicks: 300, linkClicks: 300, leads });
  const scores = computeScores({ totals: [t("big", 20_000, 3000, 330), t("mid", 10_000, 1500, 165), t("small", 1300, 120, 8)], goals: new Map([["meta:1", "leads" as const]]) });
  const cost = (id: string) => scores.find((s) => s.adId === id)!.cpa!;
  // €15 a lead against €9: pulled toward the average for lack of data, but never below it.
  assert.ok(cost("small") > cost("big") && cost("small") < 15);
});

test("a cost per purchase is never compared with a cost per lead", () => {
  const snap = (until: string, goal?: "leads") => ({ until, at: until, ads: [], spend: 100, conversions: 10, goal });
  assert.equal(changesSince({ current: snap("2026-10-20", "leads"), previous: snap("2026-10-10") }, []).cpa, undefined);
  assert.deepEqual(changesSince({ current: snap("2026-10-20", "leads"), previous: snap("2026-10-10", "leads") }, []).cpa, { before: 10, after: 10 });
});

test("an existing database gains the landing-page and engagement columns from its raw rows", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "perf-")), "old.sqlite");
  const first = new PerformanceStore(file);
  first.upsertAccount(account("meta:1")); first.upsertAd(ad("meta:a"));
  first.upsertMetrics([{ adId: "meta:a", date: "2026-10-20", spend: 1, impressions: 10, raw: { ad_id: "a", actions: JSON.stringify([{ action_type: "landing_page_view", value: "7" }]) } }]);
  first.close();
  const old = new DatabaseSync(file);
  for (const c of ["landing_views", "reactions", "comments", "shares", "saves"]) old.exec(`ALTER TABLE ad_metrics_daily DROP COLUMN ${c}`);
  old.close();
  const store = new PerformanceStore(file);
  const [r] = store.dailyRows();
  assert.deepEqual([r.landingViews, r.reactions, r.clicks], [7, 0, 0]);
  store.close();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("insights: account-wide breakdowns, ad copy, play curve and a kept picture; one failing part keeps its old data", async () => {
  const store = new PerformanceStore(":memory:");
  store.upsertAccount({ ...account("meta:1"), connectionId: "c" });
  store.upsertAd(ad("meta:a")); store.upsertAd(ad("meta:gone"));
  store.upsertMetrics(["meta:a", "meta:gone"].map((adId) => ({ adId, date: "2026-10-20", spend: 1, impressions: 10 })));
  store.replaceBreakdown("meta:1", "country", [{ adId: "meta:a", dim: "country", key: "DE", spend: 9, impressions: 1 }]);
  const asked: string[] = [];
  const fetchImpl = (async (input: URL | string) => {
    const url = new URL(String(input));
    if (url.hostname.endsWith("fbcdn.net")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
    const breakdown = url.searchParams.get("breakdowns");
    const ids = url.searchParams.get("ids");
    asked.push(breakdown ?? ids ?? url.pathname);
    if (breakdown === "country") return json({ error: { message: "nope", code: 1 } }, 500);
    if (breakdown === "age,gender") return json({ data: [{ ad_id: "a", age: "25-34", gender: "male", impressions: "5", spend: "2.5", actions: [{ action_type: "lead", value: "2" }] }] });
    if (breakdown?.startsWith("hourly")) return json({ data: [{ ad_id: "a", hourly_stats_aggregated_by_advertiser_time_zone: "07:00:00 - 07:59:59", impressions: "5", spend: "1" }] });
    if (breakdown) return json({ data: [] });
    if (ids) return ids.includes("gone") ? json({ error: { message: "unreadable", code: 100 } }, 400)
      : json({ a: { campaign: { name: "Found", objective: "OUTCOME_LEADS" }, creative: { body: "Text", thumbnail_url: "https://scontent.x.fbcdn.net/p.jpg" } } });
    return json({ data: [{ ad_id: "a", reach: "8", frequency: "1.25", video_avg_time_watched_actions: [{ action_type: "video_view", value: "4" }], video_play_curve_actions: [{ value: [100, 70, 40] }] }] });
  }) as typeof fetch;
  const thumbsDir = fs.mkdtempSync(path.join(os.tmpdir(), "thumbs-"));
  const adapter = new MetaAdapter({ connectionId: "c", accessToken: "t", accountIds: ["1"], apiVersion: "v21.0", conversionActions: ["purchase"], leadActions: ["lead"] }, fetchImpl, async () => {});
  const status = await syncInsights(store, [adapter], { thumbsDir, fetchImpl });

  assert.equal(status["meta:1"].errors.length, 1);
  assert.match(status["meta:1"].errors[0], /^country: /);
  const slices = sumBreakdowns(store.breakdowns({ accountId: "meta:1" }));
  assert.deepEqual([slices.age_gender?.[0].key, slices.age_gender?.[0].leads, slices.hour?.[0].key, slices.country?.[0].spend], ["25-34|male", 2, "07", 9]);
  const detail = store.adDetails().get("meta:a")!;
  assert.deepEqual([detail.body, detail.objective, detail.reach, detail.avgWatchS, detail.playCurve], ["Text", "OUTCOME_LEADS", 8, 4, [100, 70, 40]]);
  assert.ok(store.adDetails().has("meta:gone"));
  assert.equal(store.ad("meta:a")?.campaignName, "Found");
  assert.ok(fs.existsSync(thumbFile(thumbsDir, "meta:a")));
  store.close();
});

test("copy is read from the creative, its story or its asset feed", () => {
  assert.equal(mapDetailRow("meta:1", { creative: { object_story_spec: { video_data: { message: "M", call_to_action: { type: "LEARN_MORE", value: { link: "https://x.de" } } } } } }).body, "M");
  const feed = mapDetailRow("meta:1", { creative: { asset_feed_spec: { bodies: [{ text: "B" }], titles: [{ text: "T" }], call_to_action_types: ["SIGN_UP"], link_urls: [{ website_url: "https://y.de" }] } } });
  assert.deepEqual([feed.title, feed.body, feed.cta, feed.landingUrl], ["T", "B", "SIGN_UP", "https://y.de"]);
});

test("a preview fails at once on a rate limit and only returns Facebook iframes", async () => {
  const cfg = { accessToken: "t", accountIds: ["1"], apiVersion: "v21.0", conversionActions: [], leadActions: [] };
  let calls = 0;
  const limited = new MetaAdapter(cfg, (async () => { calls++; return json({ error: { message: "limit", code: 17 } }, 400); }) as typeof fetch, async () => { throw new Error("slept"); });
  await assert.rejects(limited.fetchPreviewUrl("meta:1", "reels"), /limit/);
  assert.equal(calls, 1);
  const body = (src: string) => new MetaAdapter(cfg, (async () => json({ data: [{ body: `<iframe src="${src}"></iframe>` }] })) as typeof fetch);
  assert.equal(await body("https://business.facebook.com/p?a=1&amp;b=2").fetchPreviewUrl("meta:1", "feed"), "https://business.facebook.com/p?a=1&b=2");
  assert.equal(await body("https://evil.example/").fetchPreviewUrl("meta:1", "feed"), null);
});
