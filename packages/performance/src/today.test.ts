import assert from "node:assert/strict";
import test from "node:test";
import { changesSince, rotateHistory, snapshotScores } from "./changes.js";
import { diagnoseAll } from "./diagnose.js";
import { PerformanceStore } from "./store.js";
import type { Suggestion } from "./suggest.js";
import { deliveryStoppedOn, isRunning, platformLink, todayActions, type AdActivity, type TodayInput } from "./today.js";
import type { Teardown } from "./teardown.js";
import type { AdAccount, AdScore, PlatformAd } from "./types.js";

const NOW = "2026-11-26T09:00:00Z";
const LATEST = "2026-11-25";
const score = (adId: string, over: Partial<AdScore> = {}): AdScore => ({
  adId, windowDays: 30, impressions: 20_000, spend: 300, hookRate: 0.25, holdRate: 0.3, ctr: 0.015, cpa: 30,
  score: 0, percentile: 0.5, isWinner: false, isLoser: false, isFatigued: false, confidence: "high", computedAt: NOW, ...over,
});
const ad = (id: string, over: Partial<PlatformAd> = {}): PlatformAd => ({ id, accountId: "meta:111", platform: "meta", externalId: id.split(":")[1], name: `Ad ${id}`, firstSeen: "2026-10-01", lastSeen: LATEST, status: "ACTIVE", ...over });
const account: AdAccount = { id: "meta:111", platform: "meta", externalId: "111", name: "Acc", status: "connected" };
const suggestion = (kind: Suggestion["kind"], adId: string, over: Partial<Suggestion> = {}): Suggestion => ({
  id: `${kind}_${adId}`, kind, title: `${kind} ${adId}`, body: "body", rationale: "why", patternIds: [], exampleAdIds: [adId], score: 1, status: "open", createdAt: NOW, ...over,
});
const active: AdActivity = { lastSpendDate: LATEST, activeDays: 10 };

function input(scores: AdScore[], over: Partial<TodayInput> = {}): TodayInput {
  const ads = over.ads ?? scores.map((s) => ad(s.adId));
  return {
    scores, ads, accounts: [account], diagnoses: diagnoseAll(scores, ads), suggestions: [], teardowns: [],
    activity: new Map(scores.map((s) => [s.adId, active])), latestMetricDate: LATEST, snoozed: {}, llmConfigured: true, now: NOW, ...over,
  };
}
const peers = [score("meta:1"), score("meta:2"), score("meta:3")];

test("A running loser becomes a Pause card with the Ads Manager link, weekly spend and the diagnosis fix", () => {
  const loser = score("meta:9", { isLoser: true, hookRate: 0.1, spend: 600 });
  const [card] = todayActions(input([...peers, loser], { suggestions: [suggestion("ad_to_kill", "meta:9")] }));
  assert.equal(card.kind, "pause");
  assert.equal(card.suggestionId, "ad_to_kill_meta:9");
  assert.equal(card.impactLabel, "€420/week at risk");
  assert.deepEqual(card.primary, { type: "link", href: "https://adsmanager.facebook.com/adsmanager/manage/ads?act=111&selected_ad_ids=9", label: "Pause in Ads Manager" });
  assert.deepEqual(card.secondary.map((b) => b.type === "brief" ? b.fix : b.type), ["mark_done", "new_hook"]);
});

test("Ads that are paused on the platform or stopped spending never get a card", () => {
  const loser = score("meta:9", { isLoser: true, hookRate: 0.1 });
  const scores = [...peers, loser];
  const paused = todayActions(input(scores, { ads: [...peers.map((s) => ad(s.adId)), ad("meta:9", { status: "CAMPAIGN_PAUSED" })], suggestions: [suggestion("ad_to_kill", "meta:9")] }));
  assert.equal(paused.filter((a) => a.adId === "meta:9").length, 0);
  const quiet = todayActions(input(scores, { activity: new Map([...peers.map((s) => [s.adId, active] as const), ["meta:9", { lastSpendDate: "2026-11-10", activeDays: 5 }]]), suggestions: [suggestion("ad_to_kill", "meta:9")] }));
  assert.equal(quiet.filter((a) => a.adId === "meta:9").length, 0);
  assert.equal(isRunning(ad("x"), { lastSpendDate: "2026-11-23", activeDays: 3 }, LATEST), true);
  assert.equal(isRunning(ad("x"), { lastSpendDate: "2026-11-22", activeDays: 3 }, LATEST), false);
});

test("Dismissed and accepted suggestions are not shown; snoozed cards stay hidden until the snooze ends", () => {
  const loser = score("meta:9", { isLoser: true, hookRate: 0.1 });
  const scores = [...peers, loser];
  const dismissed = todayActions(input(scores, { suggestions: [suggestion("ad_to_kill", "meta:9", { status: "dismissed" })] }));
  // The suggestion is gone, but the ad's diagnosis still earns a fix card.
  assert.deepEqual(dismissed.filter((a) => a.adId === "meta:9").map((a) => a.id), ["fix:meta:9:new_hook"]);
  const snoozed = todayActions(input(scores, { snoozed: { "fix:meta:9:new_hook": "2026-12-01T00:00:00Z" } }));
  assert.equal(snoozed.some((a) => a.adId === "meta:9"), false);
  const expired = todayActions(input(scores, { snoozed: { "fix:meta:9:new_hook": "2026-11-20T00:00:00Z" } }));
  assert.equal(expired.some((a) => a.id === "fix:meta:9:new_hook"), true);
});

test("One card per ad: a suggestion wins over the same ad's diagnosis fix", () => {
  const loser = score("meta:9", { isLoser: true, hookRate: 0.1 });
  const cards = todayActions(input([...peers, loser], { suggestions: [suggestion("ad_to_kill", "meta:9")] }));
  assert.equal(cards.filter((a) => a.adId === "meta:9").length, 1);
});

test("Fix cards carry the diagnosis and rank by euros at stake", () => {
  const small = score("meta:7", { ctr: 0.005, spend: 100 });
  const big = score("meta:8", { hookRate: 0.1, spend: 900 });
  const cards = todayActions(input([...peers, small, big]));
  assert.deepEqual(cards.map((a) => a.id), ["fix:meta:8:new_hook", "fix:meta:7:new_cta"]);
  assert.equal(cards[0].title, 'New hook for "Ad meta:8"');
  assert.deepEqual(cards[0].primary, { type: "brief", fix: "new_hook", label: "Brief new hooks" });
});

test("The best winner gets a Make more like this card even after it stopped running, unless a Scale card exists", () => {
  const win = score("meta:5", { isWinner: true, percentile: 1, hookRate: 0.5 });
  const ads = [...peers.map((s) => ad(s.adId)), ad("meta:5", { status: "PAUSED" })];
  const [card] = todayActions(input([...peers, win], { ads }));
  assert.equal(card.id, "clone:meta:5");
  assert.match(card.why ?? "", /Not running any more/);
  const withScale = todayActions(input([...peers, win, score("meta:6", { isWinner: true, percentile: 0.9 })], { suggestions: [suggestion("ad_to_scale", "meta:6")] }));
  assert.equal(withScale[0].kind, "scale");
  assert.equal(withScale.some((a) => a.kind === "clone"), false);
});

test("Stale data leads the strip; unanalysed winners close it; the limit holds", () => {
  const win = score("meta:5", { isWinner: true, percentile: 1 });
  const fixes = [4, 6, 7, 8, 9].map((n) => score(`meta:${n}`, { hookRate: 0.1, spend: 100 * n }));
  const cards = todayActions(input([...peers, win, ...fixes], { latestMetricDate: "2026-10-15", activity: new Map([...peers, win, ...fixes].map((s) => [s.adId, { lastSpendDate: "2026-10-15", activeDays: 10 }])) }));
  assert.equal(cards.length, 5);
  assert.equal(cards[0].id, "sync:2026-10-15");
  assert.equal(cards[0].title, "Your data stops on 15 Oct, 42 days ago");
  assert.equal(cards.at(-1)!.id, "teardowns");
  assert.equal(cards.at(-1)!.title, "1 winner not analysed yet");
  const analysed = todayActions(input([...peers, win], { teardowns: [{ adId: "meta:5", status: "needs_transcript" } as Teardown] }));
  assert.equal(analysed.some((a) => a.kind === "teardowns"), false, "a needs-transcript winner can't be fixed by one click");
  assert.equal(todayActions(input([...peers, win], { llmConfigured: false })).some((a) => a.kind === "teardowns"), false);
});

test("Platform links: Meta only with numeric ids, Google gets the plain Ads UI", () => {
  assert.equal(platformLink(ad("meta:abc"), account), undefined);
  assert.equal(platformLink(ad("meta:12"), { ...account, externalId: "act_111" })?.href, "https://adsmanager.facebook.com/adsmanager/manage/ads?act=111&selected_ad_ids=12");
  assert.equal(platformLink(ad("google:1", { platform: "google" }), undefined)?.label, "Open Google Ads");
});

test("Score history only rotates when the data moves forward", () => {
  const ads = [ad("meta:1"), ad("meta:2")];
  const s1 = snapshotScores([score("meta:1", { isWinner: true }), score("meta:2")], [{ adId: "meta:1", accountId: "a", platform: "meta", days: 30, impressions: 1, spend: 1000, clicks: 0, linkClicks: 0, conversions: 50 }], "2026-11-20", "t1");
  let h = rotateHistory(undefined, s1);
  assert.deepEqual(changesSince(h, ads), { ready: false, until: "2026-11-20", newWinners: [], lostWinners: [], newlyFatigued: [], newLosers: [] });
  const s2 = snapshotScores([score("meta:1"), score("meta:2", { isWinner: true, isFatigued: true })], [{ adId: "meta:1", accountId: "a", platform: "meta", days: 30, impressions: 1, spend: 1200, clicks: 0, linkClicks: 0, conversions: 80 }], "2026-11-25", "t2");
  h = rotateHistory(h, s2);
  // A sync without new data keeps the comparison.
  h = rotateHistory(h, { ...s2, at: "t3" });
  const c = changesSince(h, ads);
  assert.equal(c.ready, true);
  assert.equal(c.since, "2026-11-20");
  assert.deepEqual(c.newWinners, [{ adId: "meta:2", name: "Ad meta:2" }]);
  assert.deepEqual(c.lostWinners, [{ adId: "meta:1", name: "Ad meta:1" }]);
  assert.deepEqual(c.newlyFatigued.map((a) => a.adId), ["meta:2"]);
  assert.deepEqual(c.spend, { before: 1000, after: 1200 });
  assert.deepEqual(c.cpa, { before: 20, after: 15 });
});

test("Store: spend activity, snoozes and score history round-trip", () => {
  const store = new PerformanceStore(":memory:");
  store.upsertMetrics([
    { adId: "meta:1", date: "2026-11-01", spend: 10 }, { adId: "meta:1", date: "2026-11-24", spend: 5 }, { adId: "meta:1", date: "2026-11-25", spend: 0 },
    { adId: "meta:2", date: "2026-09-01", spend: 3 },
  ]);
  const act = store.spendActivity(LATEST);
  assert.deepEqual(act.get("meta:1"), { lastSpendDate: "2026-11-24", activeDays: 2 });
  assert.deepEqual(act.get("meta:2"), { lastSpendDate: "2026-09-01", activeDays: 0 });
  store.snoozeAction("old", "2026-11-01T00:00:00Z", "2026-10-01T00:00:00Z");
  assert.deepEqual(store.snoozedActions(), { old: "2026-11-01T00:00:00Z" });
  store.snoozeAction("x", "2026-12-03T00:00:00Z", NOW);
  assert.deepEqual(store.snoozedActions(), { x: "2026-12-03T00:00:00Z" }, "expired snoozes are dropped on write");
  assert.equal(store.scoreHistory(), undefined);
  store.setScoreHistory({ current: { until: LATEST, at: NOW, ads: [], spend: 0, conversions: 0 } });
  assert.equal(store.scoreHistory()?.current.until, LATEST);
  store.close();
});

test("Old data after a fresh sync means nothing has spent since: no Sync card, a delivery note instead", () => {
  const scores = [...peers, score("meta:5", { isWinner: true, percentile: 1 })];
  const cards = todayActions(input(scores, { latestMetricDate: "2026-10-15", lastSyncAt: "2026-11-26T08:30:00Z" }));
  assert.equal(cards.some((a) => a.kind === "sync"), false);
  assert.equal(deliveryStoppedOn("2026-10-15", "2026-11-26T08:30:00Z", NOW), "2026-10-15");
  assert.equal(deliveryStoppedOn("2026-10-15", "2026-11-01T08:30:00Z", NOW), undefined, "an old sync is a stale-data problem");
  assert.equal(deliveryStoppedOn(LATEST, "2026-11-26T08:30:00Z", NOW), undefined);
});
