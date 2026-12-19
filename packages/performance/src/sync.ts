import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ADS_DIR, REPO_ROOT, adCode, adCodesIn } from "@ai-ads/core";
import { importCsv } from "./adapters/csv-adapter.js";
import type { AdAccount, AdMetricsDaily, Platform, PlatformAd as PlatformAdRow } from "./types.js";

/** What every platform adapter (Meta, Google) provides to the shared sync. */
export interface AdPlatformAdapter {
  platform: Platform;
  /** Which saved connection built this adapter, for the sync report. */
  connectionId?: string;
  label?: string;
  listAccounts(): Promise<AdAccount[]>;
  listAds(accountId: string, seen?: string): Promise<PlatformAdRow[]>;
  fetchDailyMetrics(accountId: string, from: string, to: string): Promise<AdMetricsDaily[]>;
  /** File names of the ads' uploaded videos, as far as they can be read. */
  videoTitles?(adIds: string[]): Promise<Map<string, string>>;
}
import { accountGoals } from "./report.js";
import { computeScores } from "./score.js";
import { evaluateOutcomes } from "./outcomes.js";
import { accountSuggestions } from "./suggest.js";
import { rotateHistory, snapshotScores } from "./changes.js";
import type { PerformanceStore } from "./store.js";
import type { PlatformAd, ScoreThresholds, ScoreWeights } from "./types.js";

export const PERFORMANCE_DIR = path.join(REPO_ROOT, "data", "performance");
export const INBOX_DIR = path.join(PERFORMANCE_DIR, "inbox");
/** Ad pictures kept from Meta, whose own links expire. */
export const THUMBS_DIR = path.join(PERFORMANCE_DIR, "thumbs");

export interface FileReport { file: string; status: "imported" | "unchanged" | "error"; platform?: string; ads?: number; rows?: number; warnings?: string[]; error?: string }
export interface AccountReport {
  accountId: string; name: string; status: "synced" | "error" | "skipped"; platform?: Platform; connectionId?: string; connectionLabel?: string;
  from?: string; to?: string; ads?: number; rows?: number; error?: string;
}
export interface SyncReport {
  files: FileReport[];
  accounts: AccountReport[];
  adsScored: number;
  winners: number;
  losers: number;
  fatigued: number;
  linked: number;
  at: string;
}

/** Project IDs are folder names under data/ads; an ad name that contains one is linked to it. */
export function knownProjectIds(adsDir = ADS_DIR): string[] {
  try {
    return fs.readdirSync(adsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort((a, b) => b.length - a.length);
  } catch { return []; }
}

/** Meta ads that were opened in the editor: the project was made from the ad itself, so the link needs no name. */
export function importedAdLinks(adsDir = ADS_DIR): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of knownProjectIds(adsDir)) {
    try {
      const adId = (JSON.parse(fs.readFileSync(path.join(adsDir, id, "metadata.json"), "utf8")) as { imported?: { adId?: string } }).imported?.adId;
      if (adId && !out.has(adId)) out.set(adId, id);
    } catch { /* no readable metadata */ }
  }
  return out;
}

/**
 * The project an ad name belongs to: by the project id in it (`{projectId}_{hook}_{cta}_{ratio}`; the longest id wins,
 * so prefixes can't steal a match), or by the code in an approved file's name.
 */
export function matchProject(adName: string, projectIds: string[]): { projectId: string; variantKey?: string } | undefined {
  // The code first: it is exact, while a short id could be part of another word.
  const codes = adCodesIn(adName);
  const byCode = codes.length ? projectIds.find((id) => codes.includes(adCode(id))) : undefined;
  if (byCode) return { projectId: byCode };
  const name = adName.toLowerCase();
  for (const id of projectIds) {
    const idx = name.indexOf(id.toLowerCase());
    if (idx === -1) continue;
    const rest = adName.slice(idx + id.length);
    const variant = rest.match(/^_((?:h\d+)(?:_c\d+)?(?:_\d+x\d+)?)/i);
    return { projectId: id, variantKey: variant?.[1] };
  }
  return undefined;
}

export interface SyncOptions {
  inboxDir?: string;
  projectIds?: string[];
  /** Ad id → project made from that ad; read from data/ads unless `projectIds` is given. */
  importedAds?: Map<string, string>;
  weights?: ScoreWeights;
  thresholds?: ScoreThresholds;
  /** Scoring window end (YYYY-MM-DD); defaults to the latest metric date so a stale export still scores. */
  until?: string;
  /** Connected platform adapters, one per connection; see `metaAdapters()`. */
  adapters?: AdPlatformAdapter[];
  /** Single adapters, kept for callers that predate connections. */
  meta?: AdPlatformAdapter;
  google?: AdPlatformAdapter;
  /** Accounts already synced in this run; a second connection listing the same account skips it. */
  skipAccounts?: Set<string>;
  /** First sync of an account pulls this many days; later syncs re-pull `refreshDays` (Meta restates ~72 h). */
  backfillDays?: number;
  refreshDays?: number;
  /** Today, for date math in tests. */
  today?: string;
}

const emptyReport = (): SyncReport => ({ files: [], accounts: [], adsScored: 0, winners: 0, losers: 0, fatigued: 0, linked: 0, at: new Date().toISOString() });

/** Imports every new or changed CSV in the inbox. */
export function importInbox(store: PerformanceStore, opts: SyncOptions = {}): FileReport[] {
  const inbox = opts.inboxDir ?? INBOX_DIR;
  fs.mkdirSync(inbox, { recursive: true });
  const projectIds = opts.projectIds ?? knownProjectIds();
  const now = new Date().toISOString();
  const files: FileReport[] = [];
  const unlinked = store.manuallyUnlinkedAds();

  for (const file of fs.readdirSync(inbox).filter((f) => /\.(csv|tsv)$/i.test(f)).sort()) {
    const text = fs.readFileSync(path.join(inbox, file), "utf8");
    const hash = createHash("sha256").update(text).digest("hex");
    if (store.importRecord(file)?.hash === hash) { files.push({ file, status: "unchanged" }); continue; }
    try {
      const r = importCsv(text, file);
      const accountId = `${r.platform}:${r.accountExternalId}`;
      // A CSV must not make an API account look synced (that would skip its backfill and hide the gap since its last API sync),
      // nor downgrade a connected account to "csv". Only CSV-only accounts get the import time as their sync time.
      const existing = store.accounts().find((a) => a.id === accountId);
      if (existing && existing.status !== "csv") store.upsertAccount({ ...existing, lastSyncAt: undefined });
      else store.upsertAccount({ id: accountId, platform: r.platform, externalId: r.accountExternalId, name: r.accountName, status: "csv", lastSyncAt: now });
      const dates = r.metrics.map((m) => m.date).sort();
      for (const ad of r.ads) {
        const link = unlinked.has(`${r.platform}:${ad.externalId}`) ? undefined : matchProject(ad.name, projectIds);
        const row: PlatformAd = {
          id: `${r.platform}:${ad.externalId}`, accountId, platform: r.platform, externalId: ad.externalId, name: ad.name,
          campaignName: ad.campaignName, adsetName: ad.adsetName, projectId: link?.projectId, variantKey: link?.variantKey,
          firstSeen: dates[0] ?? now.slice(0, 10), lastSeen: dates[dates.length - 1] ?? now.slice(0, 10),
        };
        store.upsertAd(row);
      }
      store.upsertMetrics(r.metrics.map(({ adExternalId, ...m }) => ({ ...m, adId: `${r.platform}:${adExternalId}` })));
      store.recordImport(file, hash, r.platform, r.metrics.length);
      files.push({ file, status: "imported", platform: r.platform, ads: r.ads.length, rows: r.metrics.length, warnings: r.warnings });
    } catch (e) {
      files.push({ file, status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  }
  return files;
}

const shiftDate = (ymd: string, days: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/**
 * Start of the range to pull. Never API-synced: the full backfill. Otherwise from `refreshDays` before the last
 * sync (every day since then plus the restatement window), at least the last `refreshDays` days, and never
 * further back than the backfill.
 */
export function syncFrom(to: string, lastSyncAt: string | undefined, refreshDays: number, backfillDays: number): string {
  const backfillStart = shiftDate(to, -(backfillDays - 1));
  if (!lastSyncAt) return backfillStart;
  const refreshStart = shiftDate(to, -(refreshDays - 1));
  const sinceLast = shiftDate(lastSyncAt.slice(0, 10), -refreshDays);
  const from = sinceLast < refreshStart ? sinceLast : refreshStart;
  return from < backfillStart ? backfillStart : from;
}

/*
 * Platforms leave a conversion field out when it is zero (Meta drops the action entry, Google's JSON omits zero
 * values). A returned API row is the whole truth for that day, so a missing count is 0; otherwise the metrics
 * upsert (COALESCE, needed for CSVs with missing columns) would keep a stale count after a restatement to zero.
 */
function withExplicitZeroConversions(m: AdMetricsDaily, platform: Platform): AdMetricsDaily {
  return {
    ...m, conversions: m.conversions ?? 0, conversionValue: m.conversionValue ?? 0,
    ...(platform === "meta" ? {
      leads: m.leads ?? 0, landingViews: m.landingViews ?? 0, reactions: m.reactions ?? 0, comments: m.comments ?? 0, shares: m.shares ?? 0, saves: m.saves ?? 0,
    } : {}),
  };
}

/** Pulls accounts, ads and daily metrics from one platform API. One account failing does not stop the others. */
export async function syncPlatform(store: PerformanceStore, meta: AdPlatformAdapter, opts: SyncOptions = {}): Promise<AccountReport[]> {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const projectIds = opts.projectIds ?? knownProjectIds();
  const reports: AccountReport[] = [];
  const tag = { platform: meta.platform, connectionId: meta.connectionId, connectionLabel: meta.label };
  let accounts;
  try { accounts = await meta.listAccounts(); } catch (e) {
    const name = meta.label ?? (meta.platform === "meta" ? "Meta" : "Google Ads");
    return [{ accountId: meta.connectionId ? `${meta.platform}:connection:${meta.connectionId}` : meta.platform, name, ...tag, status: "error", error: e instanceof Error ? e.message : String(e) }];
  }
  const known = new Map(store.accounts().map((a) => [a.id, a]));
  const unlinked = store.manuallyUnlinkedAds();
  for (const account of accounts) {
    if (opts.skipAccounts?.has(account.id)) {
      reports.push({ accountId: account.id, name: account.name, ...tag, status: "skipped", error: "Already synced through another connection in this run" });
      continue;
    }
    opts.skipAccounts?.add(account.id);
    const previous = known.get(account.id);
    // Only an API sync counts: a CSV-only account (status "csv") still needs its first backfill.
    const apiSyncedAt = previous?.lastSyncAt && previous.status !== "csv" ? previous.lastSyncAt : undefined;
    // Meta's insights lag and restate; "yesterday" is the last complete day.
    const to = shiftDate(today, -1);
    const from = syncFrom(to, apiSyncedAt, opts.refreshDays ?? 3, opts.backfillDays ?? 90);
    try {
      const ads = await meta.listAds(account.id, today);
      for (const ad of ads) {
        const link = unlinked.has(ad.id) ? undefined : matchProject(ad.name, projectIds);
        store.upsertAd({ ...ad, projectId: link?.projectId, variantKey: link?.variantKey });
      }
      const metrics = (await meta.fetchDailyMetrics(account.id, from, to)).map((m) => withExplicitZeroConversions(m, meta.platform));
      const knownIds = new Set(ads.map((a) => a.id));
      // Insights can reference deleted ads that /ads no longer lists; keep them visible under their last known name.
      for (const m of metrics) {
        if (knownIds.has(m.adId)) continue;
        knownIds.add(m.adId);
        const name = m.raw?.ad_name ?? m.adId;
        const link = unlinked.has(m.adId) ? undefined : matchProject(name, projectIds);
        store.upsertAd({ id: m.adId, accountId: account.id, platform: meta.platform, externalId: m.adId.replace(/^[a-z]+:/, ""), name, projectId: link?.projectId, variantKey: link?.variantKey, firstSeen: m.date, lastSeen: m.date, status: "ARCHIVED" });
      }
      store.upsertMetrics(metrics);
      store.touchAdsLastSeen(metrics);
      store.upsertAccount({ ...account, lastSyncAt: new Date().toISOString() });
      reports.push({ accountId: account.id, name: account.name, ...tag, status: "synced", from, to, ads: ads.length, rows: metrics.length });
    } catch (e) {
      // A failed first sync must not turn a CSV-only account into an API-synced one (it would skip the backfill next time).
      store.upsertAccount({ ...account, status: previous && !apiSyncedAt ? previous.status : account.status, lastSyncAt: previous?.lastSyncAt });
      reports.push({ accountId: account.id, name: account.name, ...tag, status: "error", from, to, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return reports;
}

const TITLE_LOOKUPS_PER_SYNC = 50;
/**
 * An ad can have any name; its uploaded video usually keeps the file's. Looks that up once for each running ad that has
 * no project yet. Best effort: a token that can't read videos changes nothing else about the sync.
 */
export async function linkByVideoTitle(store: PerformanceStore, adapter: AdPlatformAdapter, opts: SyncOptions = {}): Promise<number> {
  if (!adapter.videoTitles) return 0;
  const projectIds = opts.projectIds ?? knownProjectIds();
  const unlinked = store.manuallyUnlinkedAds();
  let checked: Set<string>;
  try { checked = new Set(JSON.parse(store.setting("videoTitlesChecked", "[]")) as string[]); } catch { checked = new Set(); }
  const running = new Set(store.windowTotals(30, opts.until ?? store.latestMetricDate()).map((t) => t.adId));
  const accounts = new Set(store.accounts().filter((a) => a.connectionId === adapter.connectionId).map((a) => a.id));
  const todo = store.ads().filter((a) => a.platform === adapter.platform && accounts.has(a.accountId) && !a.projectId && running.has(a.id)
    && !unlinked.has(a.id) && !checked.has(a.id) && !matchProject(a.name, projectIds)).slice(0, TITLE_LOOKUPS_PER_SYNC);
  if (!todo.length) return 0;
  let linked = 0;
  try {
    const titles = await adapter.videoTitles(todo.map((a) => a.id));
    for (const [adId, title] of titles) {
      checked.add(adId);
      const link = matchProject(title, projectIds);
      if (link) { store.linkAdToProject(adId, link.projectId, link.variantKey ?? null); linked++; }
    }
    store.setSetting("videoTitlesChecked", JSON.stringify([...checked]));
  } catch { /* tried again with the next sync */ }
  return linked;
}

/** Re-links unlinked ads to projects, then recomputes every score. */
export function rescore(store: PerformanceStore, opts: SyncOptions = {}): Pick<SyncReport, "adsScored" | "winners" | "losers" | "fatigued" | "linked"> {
  const projectIds = opts.projectIds ?? knownProjectIds();
  let linked = 0;
  // An ad the user unlinked by hand stays unlinked even though its name still matches a project.
  const unlinked = store.manuallyUnlinkedAds();
  const imported = opts.importedAds ?? (opts.projectIds ? new Map<string, string>() : importedAdLinks());
  for (const ad of store.ads()) {
    if (ad.projectId) { linked++; continue; }
    if (unlinked.has(ad.id)) continue;
    const fromImport = imported.get(ad.id);
    const link = matchProject(ad.name, projectIds) ?? (fromImport ? { projectId: fromImport, variantKey: undefined } : undefined);
    if (link) { store.linkAdToProject(ad.id, link.projectId, link.variantKey ?? null); linked++; }
  }
  const now = new Date().toISOString();
  const until = opts.until ?? store.latestMetricDate() ?? now.slice(0, 10);
  const totals = store.windowTotals(30, until);
  const scores = computeScores({ totals, recent: store.windowTotals(7, until), weights: opts.weights, thresholds: opts.thresholds, goals: accountGoals(store.dailyRows(), store.ads(), store.adDetails()), now });
  store.replaceScores(scores);
  store.setScoreHistory(rotateHistory(store.scoreHistory(), snapshotScores(scores, totals, until, now)));
  store.replaceSuggestions(accountSuggestions(scores, store.ads(), { now }), { scope: "account" });
  evaluateOutcomes(store, now);
  return {
    adsScored: scores.length, linked,
    winners: scores.filter((s) => s.isWinner).length, losers: scores.filter((s) => s.isLoser).length, fatigued: scores.filter((s) => s.isFatigued).length,
  };
}

/** CSV inbox only, then rescore. Kept for tests and for installs without any API. */
export function syncFromInbox(store: PerformanceStore, opts: SyncOptions = {}): SyncReport {
  const report = emptyReport();
  report.files = importInbox(store, opts);
  Object.assign(report, rescore(store, opts));
  return report;
}

/** Everything: inbox CSVs, every connected platform, then one rescore. */
export async function syncAll(store: PerformanceStore, opts: SyncOptions = {}): Promise<SyncReport> {
  const report = emptyReport();
  report.files = importInbox(store, opts);
  const adapters = [...(opts.adapters ?? []), ...(opts.meta ? [opts.meta] : []), ...(opts.google ? [opts.google] : [])];
  const run = { ...opts, skipAccounts: opts.skipAccounts ?? new Set<string>() };
  for (const adapter of adapters) {
    report.accounts.push(...await syncPlatform(store, adapter, run));
    await linkByVideoTitle(store, adapter, opts);
  }
  Object.assign(report, rescore(store, opts));
  return report;
}

/*
 * Nightly scheduler. Checks every few minutes whether today's run (at or after `hour` local time)
 * has happened; the last run date is persisted so a restart doesn't trigger a second run.
 */
export interface NightlyOptions { hour?: number; intervalMs?: number; now?: () => Date; retryAfterMs?: number }
export function startNightlySync(store: PerformanceStore, run: () => Promise<unknown>, opts: NightlyOptions = {}): { stop: () => void; check: () => Promise<boolean> } {
  const hour = opts.hour ?? 3;
  const now = opts.now ?? (() => new Date());
  let running = false;
  const check = async () => {
    if (running || store.setting("nightlyEnabled", "1") !== "1") return false;
    const t = now();
    const localDate = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
    if (t.getHours() < hour || store.setting("nightlyLastRun") === localDate) return false;
    // A failed run is not today's run: it is retried, but not more often than every `retryAfterMs`.
    const lastAttempt = Date.parse(store.setting("nightlyLastAttemptAt") ?? "");
    if (Number.isFinite(lastAttempt) && t.getTime() - lastAttempt < (opts.retryAfterMs ?? 60 * 60_000)) return false;
    running = true;
    store.setSetting("nightlyLastAttemptAt", t.toISOString());
    try { await run(); store.setSetting("nightlyLastRun", localDate); store.setSetting("nightlyLastResult", "ok"); }
    catch (e) { store.setSetting("nightlyLastResult", e instanceof Error ? e.message : String(e)); }
    finally { running = false; }
    return true;
  };
  const timer = setInterval(() => { void check(); }, opts.intervalMs ?? 5 * 60_000);
  timer.unref?.();
  return { stop: () => clearInterval(timer), check };
}

/** @deprecated use syncPlatform */
export const syncMeta = syncPlatform;
