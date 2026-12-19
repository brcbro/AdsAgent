import type { AdDetail, BreakdownDim, BreakdownRow } from "../insights.js";
import type { AdAccount, AdMetricsDaily, PlatformAd } from "../types.js";

/*
 * Meta Marketing API (Graph API) adapter. Read-only: ad accounts, ads with creatives, and daily
 * ad-level insights. Needs a system-user token with `ads_read` on the account(s).
 * Every request goes through an injectable `fetch`, so the mapping is tested without the network.
 */

export interface MetaConfig {
  /** Set when the adapter was built from a saved connection; reported with every account it syncs. */
  connectionId?: string;
  label?: string;
  accessToken: string;
  /** Ad account ids, with or without the `act_` prefix. */
  accountIds: string[];
  apiVersion: string;
  /** Action types that count as a conversion, first present wins. */
  conversionActions: string[];
  leadActions: string[];
}

export const DEFAULT_CONVERSION_ACTIONS = ["purchase", "omni_purchase", "offsite_conversion.fb_pixel_purchase", "onsite_conversion.purchase"];
export const DEFAULT_LEAD_ACTIONS = ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"];

export function metaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MetaConfig | undefined {
  const accessToken = env.META_ACCESS_TOKEN?.trim();
  const accountIds = (env.META_AD_ACCOUNT_IDS ?? "").split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  if (!accessToken || !accountIds.length) return undefined;
  const list = (v: string | undefined, fallback: string[]) => (v?.trim() ? v.split(",").map((s) => s.trim()).filter(Boolean) : fallback);
  return {
    accessToken, accountIds, apiVersion: env.META_API_VERSION?.trim() || "v21.0",
    conversionActions: list(env.META_CONVERSION_ACTIONS, DEFAULT_CONVERSION_ACTIONS),
    leadActions: list(env.META_LEAD_ACTIONS, DEFAULT_LEAD_ACTIONS),
  };
}

export const actId = (id: string) => (id.startsWith("act_") ? id : `act_${id}`);

/** The Meta action type behind each engagement column. */
export const ENGAGEMENT_ACTIONS = {
  landingViews: "landing_page_view", reactions: "post_reaction", comments: "comment", shares: "post", saves: "onsite_conversion.post_save",
} as const;

const BREAKDOWN_FIELDS: Record<BreakdownDim, string[]> = {
  age_gender: ["age", "gender"], placement: ["publisher_platform", "platform_position"], device: ["impression_device"],
  country: ["country"], hour: ["hourly_stats_aggregated_by_advertiser_time_zone"],
};
/** Placements Meta can render an ad preview in. */
export const PREVIEW_FORMATS = { reels: "INSTAGRAM_REELS", feed: "MOBILE_FEED_STANDARD", story: "INSTAGRAM_STORY" } as const;
export type PreviewFormat = keyof typeof PREVIEW_FORMATS;

type ActionList = Array<{ action_type: string; value: string }>;
export interface MetaInsightRow {
  ad_id: string; ad_name?: string; date_start: string; date_stop?: string;
  impressions?: string; reach?: string; spend?: string; clicks?: string; inline_link_clicks?: string;
  actions?: ActionList; action_values?: ActionList;
  video_play_actions?: ActionList; video_thruplay_watched_actions?: ActionList;
  video_p25_watched_actions?: ActionList; video_p50_watched_actions?: ActionList;
  video_p75_watched_actions?: ActionList; video_p100_watched_actions?: ActionList;
}
export interface MetaAdRow {
  id: string; name: string; status?: string; effective_status?: string;
  campaign?: { id?: string; name?: string }; adset?: { id?: string; name?: string };
  creative?: { id?: string; video_id?: string; thumbnail_url?: string };
}

const num = (v: string | number | undefined): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
/** Meta's video metrics are lists of one `video_view` action; totals are their sum. */
const actionTotal = (list: ActionList | undefined): number | undefined =>
  list?.length ? list.reduce((a, x) => a + (num(x.value) ?? 0), 0) : undefined;
const pickAction = (list: ActionList | undefined, preferred: string[]): number | undefined => {
  if (!list?.length) return undefined;
  for (const type of preferred) {
    const hit = list.find((a) => a.action_type === type);
    if (hit) return num(hit.value);
  }
  return undefined;
};

export const INSIGHT_FIELDS = [
  "ad_id", "ad_name", "date_start", "date_stop", "impressions", "reach", "spend", "clicks", "inline_link_clicks",
  "actions", "action_values", "video_play_actions", "video_thruplay_watched_actions",
  "video_p25_watched_actions", "video_p50_watched_actions", "video_p75_watched_actions", "video_p100_watched_actions",
].join(",");
export const AD_FIELDS = "id,name,status,effective_status,campaign{id,name},adset{id,name},creative{id,video_id,thumbnail_url}";

export function mapInsightRow(row: MetaInsightRow, cfg: Pick<MetaConfig, "conversionActions" | "leadActions">): AdMetricsDaily {
  return {
    adId: `meta:${row.ad_id}`, date: row.date_start,
    impressions: num(row.impressions), reach: num(row.reach), spend: num(row.spend),
    clicks: num(row.clicks), linkClicks: num(row.inline_link_clicks),
    // "3-second video plays" is the `video_view` action; `video_play_actions` counts every start (≈ impressions on autoplay feeds).
    videoPlays3s: pickAction(row.actions, ["video_view"]) ?? actionTotal(row.video_play_actions),
    videoPlaysAny: actionTotal(row.video_play_actions),
    videoThruplays: actionTotal(row.video_thruplay_watched_actions),
    videoP25: actionTotal(row.video_p25_watched_actions), videoP50: actionTotal(row.video_p50_watched_actions),
    videoP75: actionTotal(row.video_p75_watched_actions), videoP100: actionTotal(row.video_p100_watched_actions),
    conversions: pickAction(row.actions, cfg.conversionActions), conversionValue: pickAction(row.action_values, cfg.conversionActions),
    leads: pickAction(row.actions, cfg.leadActions),
    landingViews: pickAction(row.actions, [ENGAGEMENT_ACTIONS.landingViews]), reactions: pickAction(row.actions, [ENGAGEMENT_ACTIONS.reactions]),
    comments: pickAction(row.actions, [ENGAGEMENT_ACTIONS.comments]), shares: pickAction(row.actions, [ENGAGEMENT_ACTIONS.shares]),
    saves: pickAction(row.actions, [ENGAGEMENT_ACTIONS.saves]),
    raw: Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])),
  };
}

export function mapAdRow(row: MetaAdRow, accountId: string, seen: string): PlatformAd {
  return {
    id: `meta:${row.id}`, accountId, platform: "meta", externalId: row.id, name: row.name,
    campaignName: row.campaign?.name, adsetName: row.adset?.name,
    thumbnailUrl: row.creative?.thumbnail_url, creativeVideoUrl: row.creative?.video_id ? `meta-video:${row.creative.video_id}` : undefined,
    firstSeen: seen, lastSeen: seen, status: row.effective_status ?? row.status,
  };
}

/** Splits [from, to] into chunks of at most `days` days (Meta restates and paginates better on short ranges). */
export function dateChunks(from: string, to: string, days = 30): Array<{ since: string; until: string }> {
  const out: Array<{ since: string; until: string }> = [];
  let start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (start <= end) {
    const stop = new Date(start); stop.setUTCDate(stop.getUTCDate() + days - 1);
    const until = stop > end ? end : stop;
    out.push({ since: start.toISOString().slice(0, 10), until: until.toISOString().slice(0, 10) });
    start = new Date(until); start.setUTCDate(start.getUTCDate() + 1);
  }
  return out;
}

export class MetaApiError extends Error {
  constructor(message: string, readonly code?: number, readonly status?: number) { super(message); this.name = "MetaApiError"; }
  /** Codes 4, 17, 32 and 613 are the documented rate limits. */
  get rateLimited() { return [4, 17, 32, 613].includes(this.code ?? -1); }
}

const MAX_RETRIES = 3;

const DETAIL_FIELDS = "created_time,preview_shareable_link,campaign{name,objective},adset{name,optimization_goal,targeting{age_min,age_max,geo_locations}},"
  + "creative.thumbnail_width(480).thumbnail_height(480){title,body,call_to_action_type,thumbnail_url,object_story_spec,asset_feed_spec}";
export interface MetaDetailRow {
  created_time?: string; preview_shareable_link?: string; campaign?: { name?: string; objective?: string };
  adset?: { name?: string; optimization_goal?: string; targeting?: { age_min?: number; age_max?: number; geo_locations?: { countries?: string[] } } };
  creative?: {
    title?: string; body?: string; call_to_action_type?: string; thumbnail_url?: string;
    object_story_spec?: {
      video_data?: { title?: string; message?: string; call_to_action?: { type?: string; value?: { link?: string } } };
      link_data?: { name?: string; message?: string; link?: string };
    };
    asset_feed_spec?: { titles?: Array<{ text?: string }>; bodies?: Array<{ text?: string }>; call_to_action_types?: string[]; link_urls?: Array<{ website_url?: string }> };
  };
}
interface MetaWatchRow {
  ad_id: string; reach?: string; frequency?: string; video_avg_time_watched_actions?: ActionList; video_play_curve_actions?: Array<{ value?: number[] }>;
}

/** An ad's copy sits in one of three places, depending on how it was built. */
export function mapDetailRow(adId: string, row: MetaDetailRow | undefined): AdDetail {
  const c = row?.creative, video = c?.object_story_spec?.video_data, link = c?.object_story_spec?.link_data, feed = c?.asset_feed_spec;
  const targeting = row?.adset?.targeting;
  return {
    adId, createdTime: row?.created_time, previewLink: row?.preview_shareable_link, campaignName: row?.campaign?.name, adsetName: row?.adset?.name, objective: row?.campaign?.objective, optimizationGoal: row?.adset?.optimization_goal,
    ageMin: targeting?.age_min, ageMax: targeting?.age_max, countries: targeting?.geo_locations?.countries,
    title: c?.title ?? video?.title ?? link?.name ?? feed?.titles?.[0]?.text, body: c?.body ?? video?.message ?? link?.message ?? feed?.bodies?.[0]?.text,
    cta: c?.call_to_action_type ?? video?.call_to_action?.type ?? feed?.call_to_action_types?.[0],
    landingUrl: video?.call_to_action?.value?.link ?? link?.link ?? feed?.link_urls?.[0]?.website_url, thumbnailUrl: c?.thumbnail_url,
  };
}
function mapWatchRow(r: MetaWatchRow | undefined): Partial<AdDetail> {
  const curve = r?.video_play_curve_actions?.[0]?.value;
  return {
    reach: num(r?.reach), frequency: num(r?.frequency), avgWatchS: actionTotal(r?.video_avg_time_watched_actions),
    playCurve: Array.isArray(curve) && curve.some((v) => v > 0) ? curve : undefined,
  };
}

export class MetaAdapter {
  readonly platform = "meta" as const;
  constructor(private readonly cfg: MetaConfig, private readonly fetchImpl: typeof fetch = fetch, private readonly sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {}

  get connectionId() { return this.cfg.connectionId; }
  get label() { return this.cfg.label; }

  private get base() { return `https://graph.facebook.com/${this.cfg.apiVersion}`; }

  private async get<T>(pathOrUrl: string, params: Record<string, string> = {}, attempt = 0): Promise<T> {
    const url = new URL(pathOrUrl.startsWith("http") ? pathOrUrl : `${this.base}/${pathOrUrl}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set("access_token", this.cfg.accessToken);
    const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(90_000) });
    const text = await res.text();
    let body: { error?: { message?: string; code?: number; error_subcode?: number } } & T;
    try { body = JSON.parse(text); } catch { throw new MetaApiError(`Meta ${res.status}: ${text.slice(0, 200)}`, undefined, res.status); }
    if (!res.ok || body.error) {
      const err = new MetaApiError(`Meta API: ${body.error?.message ?? res.statusText} (code ${body.error?.code ?? res.status})`, body.error?.code, res.status);
      if (err.rateLimited && attempt < MAX_RETRIES) { await this.sleep(30_000 * (attempt + 1)); return this.get<T>(pathOrUrl, params, attempt + 1); }
      throw err;
    }
    return body;
  }

  /** Follows `paging.next` until exhausted. */
  private async getAll<T>(path: string, params: Record<string, string>): Promise<T[]> {
    const out: T[] = [];
    let page = await this.get<{ data: T[]; paging?: { next?: string } }>(path, params);
    out.push(...page.data);
    let guard = 0;
    while (page.paging?.next && guard++ < 500) {
      page = await this.get<{ data: T[]; paging?: { next?: string } }>(page.paging.next);
      out.push(...page.data);
    }
    return out;
  }

  async listAccounts(): Promise<AdAccount[]> {
    const accounts: AdAccount[] = [];
    for (const raw of this.cfg.accountIds) {
      const id = actId(raw);
      const a = await this.get<{ id: string; name?: string; currency?: string; timezone_name?: string; account_status?: number }>(id, { fields: "id,name,currency,timezone_name,account_status" });
      accounts.push({ id: `meta:${a.id.replace(/^act_/, "")}`, platform: "meta", externalId: a.id.replace(/^act_/, ""), name: a.name ?? a.id, currency: a.currency, timezone: a.timezone_name, status: "connected", connectionId: this.cfg.connectionId });
    }
    return accounts;
  }

  async listAds(accountId: string, seen = new Date().toISOString().slice(0, 10)): Promise<PlatformAd[]> {
    const rows = await this.getAll<MetaAdRow>(`${actId(accountId.replace(/^meta:/, ""))}/ads`, { fields: AD_FIELDS, limit: "200" });
    return rows.map((r) => mapAdRow(r, `meta:${accountId.replace(/^meta:/, "").replace(/^act_/, "")}`, seen));
  }

  async fetchDailyMetrics(accountId: string, from: string, to: string): Promise<AdMetricsDaily[]> {
    const out: AdMetricsDaily[] = [];
    for (const chunk of dateChunks(from, to)) {
      const rows = await this.getAll<MetaInsightRow>(`${actId(accountId.replace(/^meta:/, ""))}/insights`, {
        level: "ad", time_increment: "1", fields: INSIGHT_FIELDS, limit: "500",
        time_range: JSON.stringify(chunk),
      });
      out.push(...rows.map((r) => mapInsightRow(r, this.cfg)));
    }
    return out;
  }

  /** One row per ad and slice over the whole range, for every ad of the account in one paged call. */
  async fetchBreakdown(accountId: string, dim: BreakdownDim, from: string, to: string): Promise<BreakdownRow[]> {
    const fields = BREAKDOWN_FIELDS[dim];
    const rows = await this.getAll<MetaInsightRow>(`${actId(accountId.replace(/^meta:/, ""))}/insights`, {
      level: "ad", fields: "ad_id,impressions,spend,inline_link_clicks,actions", breakdowns: fields.join(","), limit: "500",
      time_range: JSON.stringify({ since: from, until: to }),
    });
    return rows.map((r) => {
      const values = fields.map((f) => (r as unknown as Record<string, string | undefined>)[f] ?? "unknown");
      return {
        adId: `meta:${r.ad_id}`, dim, key: dim === "hour" ? values[0].slice(0, 2) : values.join("|"),
        impressions: num(r.impressions) ?? 0, spend: num(r.spend) ?? 0, clicks: num(r.inline_link_clicks) ?? 0,
        plays: pickAction(r.actions, ["video_view"]) ?? 0, leads: pickAction(r.actions, this.cfg.leadActions) ?? 0,
        purchases: pickAction(r.actions, this.cfg.conversionActions) ?? 0,
      };
    });
  }

  /** Copy, objective, preview link and picture of the given ads, plus reach, watch time and play curve over the range. */
  async fetchAdDetails(accountId: string, adIds: string[], from: string, to: string): Promise<AdDetail[]> {
    const insights = await this.getAll<MetaWatchRow>(`${actId(accountId.replace(/^meta:/, ""))}/insights`, {
      level: "ad", fields: "ad_id,reach,frequency,video_avg_time_watched_actions,video_play_curve_actions", limit: "200",
      time_range: JSON.stringify({ since: from, until: to }),
    });
    const watch = new Map(insights.map((r) => [r.ad_id, r]));
    const rows: Record<string, MetaDetailRow> = {};
    for (let i = 0; i < adIds.length; i += 50) Object.assign(rows, await this.readAds(adIds.slice(i, i + 50).map((id) => id.replace(/^meta:/, ""))));
    return adIds.map((adId) => {
      const id = adId.replace(/^meta:/, "");
      return { ...mapDetailRow(adId, rows[id]), ...mapWatchRow(watch.get(id)), window: { from, to } };
    });
  }
  /** Meta refuses a whole batch when one id in it can't be read; halving the batch finds the others. */
  private async readAds(ids: string[]): Promise<Record<string, MetaDetailRow>> {
    if (!ids.length) return {};
    try { return await this.get<Record<string, MetaDetailRow>>("", { ids: ids.join(","), fields: DETAIL_FIELDS }); }
    catch (err) {
      if (!(err instanceof MetaApiError) || err.code !== 100) throw err;
      if (ids.length === 1) return {};
      const half = Math.ceil(ids.length / 2);
      return { ...await this.readAds(ids.slice(0, half)), ...await this.readAds(ids.slice(half)) };
    }
  }

  /** Meta's own playable rendering of the ad, for an iframe. A page is waiting for it, so a rate limit fails at once instead of sleeping. */
  async fetchPreviewUrl(adId: string, format: PreviewFormat): Promise<string | null> {
    const res = await this.get<{ data?: Array<{ body?: string }> }>(`${adId.replace(/^meta:/, "")}/previews`, { ad_format: PREVIEW_FORMATS[format] }, MAX_RETRIES);
    const src = res.data?.[0]?.body?.match(/src="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
    return src && /^https:\/\/(www|business)\.facebook\.com\//.test(src) ? src : null;
  }

  /** The titles of the ads' uploaded videos (Ads Manager uses the file name). Ads whose video can't be read are left out. */
  async videoTitles(adIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (let i = 0; i < adIds.length; i += 50) {
      const ids = adIds.slice(i, i + 50).map((id) => id.replace(/^meta:/, ""));
      const ads = await this.get<Record<string, { creative?: { video_id?: string; object_story_spec?: { video_data?: { video_id?: string } }; asset_feed_spec?: { videos?: Array<{ video_id?: string }> } } }>>("", {
        ids: ids.join(","), fields: "creative{video_id,object_story_spec{video_data{video_id}},asset_feed_spec{videos}}" });
      for (const id of ids) {
        const c = ads[id]?.creative;
        const video = c?.object_story_spec?.video_data?.video_id ?? c?.asset_feed_spec?.videos?.[0]?.video_id ?? c?.video_id;
        if (!video) continue;
        try {
          const { title } = await this.get<{ title?: string }>(video, { fields: "title" });
          out.set(`meta:${id}`, title ?? "");
        } catch (err) { if (err instanceof MetaApiError && err.rateLimited) throw err; }
      }
    }
    return out;
  }

  /**
   * Direct MP4 of an ad's video, or null for an ad without one. An ad names up to two copies: the one uploaded to the ad
   * account's library, readable with `ads_read`, and the one on the Page post, which needs access to the Page.
   */
  async fetchCreativeVideoUrl(adId: string): Promise<string | null> {
    const ad = await this.get<{ creative?: {
      video_id?: string; object_story_spec?: { video_data?: { video_id?: string } }; asset_feed_spec?: { videos?: Array<{ video_id?: string }> };
    } }>(adId.replace(/^meta:/, ""), { fields: "creative{video_id,object_story_spec{video_data{video_id}},asset_feed_spec{videos}}" });
    const c = ad.creative;
    const ids = [c?.object_story_spec?.video_data?.video_id, c?.asset_feed_spec?.videos?.[0]?.video_id, c?.video_id];
    let failure: unknown;
    for (const id of new Set(ids)) {
      if (!id) continue;
      try {
        const { source } = await this.get<{ source?: string }>(id, { fields: "source" });
        if (source) return source;
      } catch (err) {
        if (err instanceof MetaApiError && err.rateLimited) throw err;
        failure = err;
      }
    }
    if (failure) throw failure;
    return null;
  }
}
