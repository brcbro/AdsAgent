import fs from "node:fs";
import path from "node:path";
import type { MetricTotals } from "./metrics.js";
import { shiftYmd } from "./report.js";
import type { PerformanceStore } from "./store.js";

/*
 * The slower half of the Meta data: who saw each ad and where (breakdowns), its copy, its play curve
 * and a picture that does not expire. Breakdowns come account-wide in one paged call each, so the
 * whole refresh costs about a dozen requests and the pages never call Meta themselves.
 */

export const BREAKDOWN_DIMS = ["age_gender", "placement", "device", "country", "hour"] as const;
export type BreakdownDim = (typeof BREAKDOWN_DIMS)[number];
/** Totals of one ad within one slice. Keys: "25-34|male", "instagram|instagram_reels", "iphone", "DE", "07". */
export interface BreakdownRow extends MetricTotals { adId: string; dim: BreakdownDim; key: string }

/** What Meta knows about an ad beyond its daily numbers. `window` is the range that reach, watch time and the curve cover. */
export interface AdDetail {
  adId: string;
  createdTime?: string;
  previewLink?: string;
  /** Archived ads are missing from Meta's ad list, so their campaign is only known from here. */
  campaignName?: string;
  adsetName?: string;
  objective?: string;
  optimizationGoal?: string;
  ageMin?: number;
  ageMax?: number;
  countries?: string[];
  title?: string;
  body?: string;
  cta?: string;
  landingUrl?: string;
  thumbnailUrl?: string;
  reach?: number;
  frequency?: number;
  avgWatchS?: number;
  /** Percent of plays still watching, 22 points: seconds 0–14, then 15–20, 20–25, 25–30, 30–40, 40–50, 50–60 and 60+. */
  playCurve?: number[];
  window?: { from: string; to: string };
}

export interface InsightsAdapter {
  platform: string;
  connectionId?: string;
  fetchBreakdown?(accountId: string, dim: BreakdownDim, from: string, to: string): Promise<BreakdownRow[]>;
  fetchAdDetails?(accountId: string, adIds: string[], from: string, to: string): Promise<AdDetail[]>;
}

export interface InsightsStatus { at: string; from: string; to: string; ads: number; errors: string[] }

const WINDOW_DAYS = 90;

/** Refreshes breakdowns and ad details of every account the adapters synced. A failing part keeps its old data and is reported. */
export async function syncInsights(
  store: PerformanceStore, adapters: InsightsAdapter[], opts: { thumbsDir?: string; fetchImpl?: typeof fetch; now?: string } = {},
): Promise<Record<string, InsightsStatus>> {
  const status = store.insightsStatus();
  for (const adapter of adapters) {
    if (!adapter.fetchBreakdown && !adapter.fetchAdDetails) continue;
    const accounts = store.accounts().filter((a) => a.platform === adapter.platform && a.connectionId === adapter.connectionId && a.status === "connected");
    for (const account of accounts) {
      const to = store.latestMetricDate(account.id);
      if (!to) continue;
      const from = shiftYmd(to, -(WINDOW_DAYS - 1));
      const errors: string[] = [];
      const fail = (what: string, e: unknown) => errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
      const adIds = store.adsWithMetrics(account.id, from, to);
      if (adapter.fetchAdDetails) {
        try {
          const details = await adapter.fetchAdDetails(account.id, adIds, from, to);
          store.saveAdDetails(details);
          store.fillCampaigns(details);
          if (opts.thumbsDir) await saveThumbnails(details, opts.thumbsDir, opts.fetchImpl);
        } catch (e) { fail("ad details", e); }
      }
      if (adapter.fetchBreakdown) {
        for (const dim of BREAKDOWN_DIMS) {
          try { store.replaceBreakdown(account.id, dim, await adapter.fetchBreakdown(account.id, dim, from, to)); }
          catch (e) { fail(dim, e); }
        }
      }
      status[account.id] = { at: opts.now ?? new Date().toISOString(), from, to, ads: adIds.length, errors };
      store.setSetting("insightsStatus", JSON.stringify(status));
    }
  }
  return status;
}

export const thumbFile = (dir: string, adId: string) => path.join(dir, `${adId.replace(/[^\w-]/g, "_")}.jpg`);

/** Meta's image links are signed and expire within days, so each picture is kept. Only Meta's own image hosts are read. */
async function saveThumbnails(details: AdDetail[], dir: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  const todo = details.filter((d) => d.thumbnailUrl && !fs.existsSync(thumbFile(dir, d.adId)));
  const save = async (d: AdDetail) => {
    try {
      const url = new URL(d.thumbnailUrl!);
      if (url.protocol !== "https:" || !/(^|\.)(fbcdn\.net|facebook\.com)$/.test(url.hostname)) return;
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
      if (!res.ok || !/^image\/(jpeg|png|webp)/.test(res.headers.get("content-type") ?? "")) return;
      fs.writeFileSync(thumbFile(dir, d.adId), Buffer.from(await res.arrayBuffer()));
    } catch { /* the page shows a placeholder; tried again with the next sync */ }
  };
  for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map(save));
}
