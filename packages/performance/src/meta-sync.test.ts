import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { MetaAdapter } from "./adapters/meta.js";
import { PerformanceStore } from "./store.js";
import { rescore, startNightlySync, syncAll, syncFrom, syncMeta } from "./sync.js";
import type { AdMetricsDaily } from "./types.js";

const TEST_INBOX = path.join(os.tmpdir(), "nonexistent-inbox-for-test-" + process.pid);
test.after(() => fs.rmSync(TEST_INBOX, { recursive: true, force: true }));

function fakeMeta(opts: { failAds?: boolean; conversions?: (date: string) => number | undefined } = {}) {
  const calls: Array<{ account: string; from: string; to: string }> = [];
  const adapter = {
    platform: "meta",
    async listAccounts() { return [{ id: "meta:123", platform: "meta", externalId: "123", name: "Trading DE", currency: "EUR", status: "connected" }]; },
    async listAds(accountId: string, seen: string) {
      if (opts.failAds) throw new Error("Meta API: (#17) User request limit reached (code 17)");
      return [
        { id: "meta:1", accountId, platform: "meta", externalId: "1", name: "proj_a_h1_c1_9x16", firstSeen: seen, lastSeen: seen, status: "ACTIVE" },
        { id: "meta:2", accountId, platform: "meta", externalId: "2", name: "other", firstSeen: seen, lastSeen: seen, status: "ACTIVE" },
      ];
    },
    async fetchDailyMetrics(account: string, from: string, to: string) {
      calls.push({ account, from, to });
      const days: string[] = [];
      for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
      const rows: AdMetricsDaily[] = [];
      for (const date of days) {
        const conv = opts.conversions ? opts.conversions(date) : 2;
        rows.push({ adId: "meta:1", date, impressions: 3000, spend: 45, linkClicks: 60, videoPlays3s: 1000, videoThruplays: 300, conversions: conv, conversionValue: conv === undefined ? undefined : conv * 80 });
        rows.push({ adId: "meta:2", date, impressions: 3000, spend: 45, linkClicks: 30, videoPlays3s: 500, videoThruplays: 120, conversions: 1, conversionValue: 80 });
        // A deleted ad that only shows up in insights.
        rows.push({ adId: "meta:3", date, impressions: 2500, spend: 40, linkClicks: 10, videoPlays3s: 200, videoThruplays: 40, raw: { ad_name: "deleted creative" } });
      }
      return rows;
    },
    async fetchCreativeVideoUrl() { return null; },
  } as unknown as MetaAdapter;
  return { adapter, calls };
}

test("First Meta sync backfills 90 days, the next one re-pulls 3 days; deleted ads are kept from insights", async () => {
  const store = new PerformanceStore(":memory:");
  const { adapter, calls } = fakeMeta();
  const first = await syncMeta(store, adapter, { projectIds: ["proj_a"], today: "2026-10-21", backfillDays: 90 });
  assert.equal(first[0].status, "synced"); assert.equal(first[0].from, "2026-07-23"); assert.equal(first[0].to, "2026-10-20");
  assert.equal(store.accounts()[0].status, "connected"); assert.ok(store.accounts()[0].lastSyncAt);
  assert.equal(store.ad("meta:1")?.projectId, "proj_a"); assert.equal(store.ad("meta:1")?.variantKey, "h1_c1_9x16");
  assert.equal(store.ad("meta:3")?.name, "deleted creative"); assert.equal(store.ad("meta:3")?.status, "ARCHIVED");
  assert.equal(store.ad("meta:1")?.firstSeen, "2026-07-23"); assert.equal(store.ad("meta:1")?.lastSeen, "2026-10-21");

  const second = await syncMeta(store, adapter, { projectIds: ["proj_a"], today: "2026-10-22" });
  assert.equal(second[0].from, "2026-10-19"); assert.equal(second[0].to, "2026-10-21");
  assert.deepEqual(calls.map((c) => [c.from, c.to]), [["2026-07-23", "2026-10-20"], ["2026-10-19", "2026-10-21"]]);
  store.close();
});

test("syncAll combines inbox, Meta and scoring; an account error is reported without aborting", async () => {
  const store = new PerformanceStore(":memory:");
  const ok = await syncAll(store, { meta: fakeMeta().adapter, inboxDir: TEST_INBOX, projectIds: ["proj_a"], today: "2026-10-21", until: "2026-10-20" });
  assert.equal(ok.accounts[0].status, "synced"); assert.equal(ok.adsScored, 3); assert.equal(ok.winners, 1);
  assert.equal(store.scores()[0].adId, "meta:1");
  assert.deepEqual(Object.keys(store.projectSummaries()), ["proj_a"]);
  assert.equal(store.projectSummaries().proj_a.winners, 1); assert.equal(store.projectSummaries().proj_a.bestVariantKey, "h1_c1_9x16");

  const failed = await syncAll(store, { meta: fakeMeta({ failAds: true }).adapter, inboxDir: TEST_INBOX, projectIds: [], today: "2026-10-22", until: "2026-10-20" });
  assert.equal(failed.accounts[0].status, "error"); assert.match(failed.accounts[0].error!, /request limit/);
  assert.equal(failed.adsScored, 3, "old data is still scored");
  store.close();
});

test("Nightly scheduler runs once per local day after the hour, honours the enabled flag, and records failures", async () => {
  const store = new PerformanceStore(":memory:");
  let runs = 0;
  let clock = new Date(2026, 9, 21, 2, 30);
  const nightly = startNightlySync(store, async () => { runs++; if (runs === 2) throw new Error("boom"); }, { hour: 3, intervalMs: 60 * 60_000, now: () => clock });
  assert.equal(await nightly.check(), false, "before 03:00");
  clock = new Date(2026, 9, 21, 3, 5);
  assert.equal(await nightly.check(), true); assert.equal(runs, 1); assert.equal(store.setting("nightlyLastRun"), "2026-10-21");
  assert.equal(await nightly.check(), false, "already ran today");
  clock = new Date(2026, 9, 22, 4, 0);
  assert.equal(await nightly.check(), true); assert.equal(store.setting("nightlyLastResult"), "boom");
  store.setSetting("nightlyEnabled", "0"); clock = new Date(2026, 9, 23, 4, 0);
  assert.equal(await nightly.check(), false, "disabled"); assert.equal(runs, 2);
  nightly.stop(); store.close();
});

test("An incremental sync fetches every day since the last sync, clamped to the backfill", async () => {
  assert.equal(syncFrom("2026-11-25", "2026-11-01T03:00:00Z", 3, 90), "2026-10-29", "gap since the last sync plus the restatement window");
  assert.equal(syncFrom("2026-11-25", "2026-11-26T03:00:00Z", 3, 90), "2026-11-23", "a re-run the same day still re-pulls the last 3 days");
  assert.equal(syncFrom("2026-11-25", "2026-11-25T03:00:00Z", 3, 90), "2026-11-22", "yesterday's sync: its restatement window again");
  assert.equal(syncFrom("2026-11-25", "2025-01-01T00:00:00Z", 3, 90), "2026-08-28", "never further back than the backfill");
  assert.equal(syncFrom("2026-11-25", undefined, 3, 90), "2026-08-28");
  const store = new PerformanceStore(":memory:");
  store.upsertAccount({ id: "meta:123", platform: "meta", externalId: "123", name: "Trading DE", status: "connected", lastSyncAt: "2026-11-01T03:00:00Z" });
  const { adapter, calls } = fakeMeta();
  const r = await syncMeta(store, adapter, { projectIds: [], today: "2026-11-26" });
  assert.equal(r[0].from, "2026-10-29"); assert.equal(r[0].to, "2026-11-25"); assert.deepEqual(calls[0], { account: "meta:123", from: "2026-10-29", to: "2026-11-25" });
  store.close();
});

test("A CSV import of the same account does not make the first API sync skip its backfill", async () => {
  const store = new PerformanceStore(":memory:");
  // What importInbox writes for a Meta CSV carrying account id 123.
  store.upsertAccount({ id: "meta:123", platform: "meta", externalId: "123", name: "Trading DE", status: "csv", lastSyncAt: "2026-10-20T10:00:00Z" });
  const { adapter } = fakeMeta();
  const first = await syncMeta(store, adapter, { projectIds: [], today: "2026-10-21", backfillDays: 90 });
  assert.equal(first[0].from, "2026-07-23", "full backfill despite the CSV import time");
  assert.equal(store.accounts()[0].status, "connected");
  store.close();
});

test("A failed first API sync leaves a CSV-only account CSV-only, so the next sync still backfills", async () => {
  const store = new PerformanceStore(":memory:");
  store.upsertAccount({ id: "meta:123", platform: "meta", externalId: "123", name: "Trading DE", status: "csv", lastSyncAt: "2026-10-20T10:00:00Z" });
  await syncMeta(store, fakeMeta({ failAds: true }).adapter, { projectIds: [], today: "2026-10-21" });
  assert.equal(store.accounts()[0].status, "csv");
  const next = await syncMeta(store, fakeMeta().adapter, { projectIds: [], today: "2026-10-22", backfillDays: 90 });
  assert.equal(next[0].from, "2026-07-24");
  store.close();
});

test("Conversions restated to zero (Meta drops the action entry) overwrite the stale count", async () => {
  const store = new PerformanceStore(":memory:");
  await syncMeta(store, fakeMeta().adapter, { projectIds: [], today: "2026-10-21", backfillDays: 3 });
  assert.equal(store.windowTotals(1, "2026-10-20").find((t) => t.adId === "meta:1")?.conversions, 2);
  await syncMeta(store, fakeMeta({ conversions: () => undefined }).adapter, { projectIds: [], today: "2026-10-22" });
  const day = store.windowTotals(1, "2026-10-20").find((t) => t.adId === "meta:1")!;
  assert.equal(day.conversions, 0); assert.equal(day.conversionValue, 0);
  store.close();
});

test("An ad unlinked by hand stays unlinked through sync and rescore; linking again clears the memory", async () => {
  const store = new PerformanceStore(":memory:");
  const { adapter } = fakeMeta();
  await syncMeta(store, adapter, { projectIds: ["proj_a"], today: "2026-10-21", backfillDays: 3 });
  assert.deepEqual(store.adLink("meta:1"), { projectId: "proj_a", variantKey: "h1_c1_9x16" });
  store.setManualLink("meta:1", null, null);
  assert.deepEqual(store.adLink("meta:1"), { projectId: null, variantKey: null });
  assert.ok(store.manuallyUnlinkedAds().has("meta:1"));
  rescore(store, { projectIds: ["proj_a"], until: "2026-10-20" });
  assert.equal(store.adLink("meta:1")?.projectId, null, "rescore does not re-link it");
  await syncMeta(store, adapter, { projectIds: ["proj_a"], today: "2026-10-22" });
  assert.equal(store.adLink("meta:1")?.projectId, null, "sync does not re-link it");
  store.setManualLink("meta:1", "proj_b", "h2");
  assert.deepEqual(store.adLink("meta:1"), { projectId: "proj_b", variantKey: "h2" });
  assert.equal(store.manuallyUnlinkedAds().has("meta:1"), false);
  assert.equal(store.adLink("meta:nope"), undefined);
  assert.throws(() => store.setManualLink("meta:nope", null, null)); assert.equal(store.manuallyUnlinkedAds().has("meta:nope"), false);
  store.close();
});

test("A failed nightly run is retried the same day after the back-off instead of waiting until tomorrow", async () => {
  const store = new PerformanceStore(":memory:");
  let runs = 0;
  let clock = new Date(2026, 9, 21, 3, 5);
  const nightly = startNightlySync(store, async () => { runs++; if (runs === 1) throw new Error("token expired"); }, { hour: 3, intervalMs: 60 * 60_000, now: () => clock });
  assert.equal(await nightly.check(), true); assert.equal(store.setting("nightlyLastResult"), "token expired");
  assert.equal(store.setting("nightlyLastRun"), undefined, "a failure is not today's run");
  clock = new Date(2026, 9, 21, 3, 30);
  assert.equal(await nightly.check(), false, "within the back-off");
  clock = new Date(2026, 9, 21, 4, 10);
  assert.equal(await nightly.check(), true); assert.equal(runs, 2);
  assert.equal(store.setting("nightlyLastRun"), "2026-10-21"); assert.equal(store.setting("nightlyLastResult"), "ok");
  nightly.stop(); store.close();
});
