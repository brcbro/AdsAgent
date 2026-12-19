import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ApiError } from "@/lib/api";
import type { AdAccount, LeaderboardRow, PlatformAd } from "@/lib/types";
import { metric, type Goal, type MetricKey, type MetricTotals } from "../../../../../performance/src/metrics";

export { LOWER_IS_BETTER, change, metric, sumTotals } from "../../../../../performance/src/metrics";
export type { Goal, MetricKey, MetricTotals } from "../../../../../performance/src/metrics";

/* ---- What the server sends (packages/performance/src/report.ts and insights.ts) ---- */
export interface DateRange { from: string; to: string; days: number }
export interface DayPoint extends MetricTotals { date: string }
export interface CreativeName { key: string; concept: string; hook?: string; batch?: string; presenter?: string; theme?: string }
export interface ReportAd { ad: PlatformAd & { status?: string }; creative: CreativeName; totals: MetricTotals; previous?: MetricTotals; trend: number[]; thumb: boolean }
export interface InsightsState { running: boolean; error?: string; accounts: Record<string, { at: string; from: string; to: string; ads: number; errors: string[] }> }
type ReportAccount = Pick<AdAccount, "id" | "name" | "platform" | "currency">;
export interface Report {
  range: DateRange; previousRange?: DateRange; bounds?: { from: string; to: string }; accountId?: string; accounts: ReportAccount[];
  currency: string; goal: Goal; totals: MetricTotals; previous?: MetricTotals; daily: DayPoint[]; ads: ReportAd[]; insights: InsightsState;
}
export type BreakdownDim = "age_gender" | "placement" | "device" | "country" | "hour";
export interface Slice extends MetricTotals { key: string }
export type Breakdowns = Partial<Record<BreakdownDim, Slice[]>>;
export interface AdDetail {
  createdTime?: string; previewLink?: string; objective?: string; optimizationGoal?: string; ageMin?: number; ageMax?: number; countries?: string[];
  title?: string; body?: string; cta?: string; landingUrl?: string; reach?: number; frequency?: number; avgWatchS?: number; playCurve?: number[]; window?: { from: string; to: string };
}
export interface Variant { adId: string; name: string; campaignName?: string; hook?: string; totals: MetricTotals; thumb: boolean }
export interface AdReport {
  ad: PlatformAd & { status?: string }; creative: CreativeName; thumb: boolean; range: DateRange; previousRange?: DateRange; currency: string; goal: Goal;
  totals: MetricTotals; previous?: MetricTotals; account: MetricTotals; daily: DayPoint[]; lifetime?: { from: string; to: string; totals: MetricTotals };
  variants: Variant[]; detail?: AdDetail; accountCurve?: number[]; breakdowns: Breakdowns; insights: InsightsState;
}
export interface AudienceReport { accountId?: string; accounts: ReportAccount[]; currency: string; goal: Goal; breakdowns: Breakdowns; window?: { from: string; to: string }; insights: InsightsState }
export type PreviewFormat = "reels" | "feed" | "story";

async function read<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(path, { cache: "no-store", ...init }); }
  catch { throw new ApiError("Can't reach the dashboard server. Check that `pnpm dashboard` is running.", 0); }
  const body = await res.json().catch(() => undefined) as (T & { error?: string }) | undefined;
  if (!res.ok || !body) throw new ApiError(body?.error ?? `Request failed (${res.status})`, res.status);
  return body;
}
const enc = encodeURIComponent;
export const thumbUrl = (adId: string) => `/api/performance/ads/${enc(adId)}/thumb`;
export const refreshInsights = () => read<InsightsState>("/api/performance/insights/refresh", { method: "POST" });
export const adPreview = (adId: string, format: PreviewFormat) => read<{ url: string }>(`/api/performance/ads/${enc(adId)}/preview?format=${format}`);

/* ---- Filters live in the address, so every view can be bookmarked and survives a reload ---- */
export const RANGES = [{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "0", label: "All" }] as const;
const SHARED = ["days", "goal", "account"];

export function useFilters() {
  const [params, setParams] = useSearchParams();
  const days = RANGES.some((r) => r.value === params.get("days")) ? params.get("days")! : "30";
  const goalParam = params.get("goal");
  const goal: Goal | undefined = goalParam === "leads" || goalParam === "purchases" ? goalParam : undefined;
  const account = params.get("account") ?? undefined;
  const set = useCallback((patch: Record<string, string | undefined>) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    return next;
  }, { replace: true }), [setParams]);
  const shared = SHARED.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : []));
  /** A dashboard address that keeps the range, goal and account. */
  const to = (path: string, extra: Record<string, string> = {}) => {
    const qs = new URLSearchParams([...shared, ...Object.entries(extra)]).toString();
    return `/performance${path}${qs ? `?${qs}` : ""}`;
  };
  return { params, days, goal, account, set, to, adPath: (adId: string) => to(`/ads/${enc(adId)}`) };
}

/** Every report key starts with "performance", so a sync refreshes all of them. */
const scope = (days: string, account?: string) => `days=${days}${account ? `&account=${enc(account)}` : ""}`;
const pollWhileLoading = (q: { state: { data?: { insights: InsightsState } } }) => (q.state.data?.insights.running ? 4_000 : false);

export function useReport() {
  const { days, account } = useFilters();
  return useQuery({ queryKey: ["performance", "report", days, account], queryFn: () => read<Report>(`/api/performance/report?${scope(days, account)}`), staleTime: 30_000, placeholderData: keepPreviousData, retry: false, refetchInterval: pollWhileLoading });
}
export function useAdReport(adId: string) {
  const { days } = useFilters();
  return useQuery({
    queryKey: ["performance", "ad", adId, days], queryFn: () => read<AdReport>(`/api/performance/ads/${enc(adId)}/report?${scope(days)}`), staleTime: 30_000, retry: false, refetchInterval: pollWhileLoading,
    // Keep the frame while the range changes, but never show another ad's numbers.
    placeholderData: (prev) => (prev?.ad.id === adId ? prev : undefined),
  });
}
export function useAudience() {
  const { account } = useFilters();
  return useQuery({ queryKey: ["performance", "audience", account], queryFn: () => read<AudienceReport>(`/api/performance/audience${account ? `?account=${enc(account)}` : ""}`), staleTime: 30_000, retry: false, refetchInterval: pollWhileLoading });
}

/* ---- Metrics as people read them ---- */
export type Format = "money" | "money2" | "int" | "pct" | "x";
export interface MetricMeta { label: string; format: Format; hint: string }
export function metricMeta(key: MetricKey, goal: Goal): MetricMeta {
  const one = goal === "leads" ? "lead" : "purchase";
  const many = goal === "leads" ? "Leads" : "Purchases";
  const META: Record<MetricKey, MetricMeta> = {
    spend: { label: "Spend", format: "money", hint: "What the ads cost" },
    results: { label: many, format: "int", hint: `${many} Meta attributes to the ads` },
    costPerResult: { label: `Cost per ${one}`, format: "money2", hint: `Spend ÷ ${many.toLowerCase()}. Lower is better.` },
    impressions: { label: "Impressions", format: "int", hint: "Times the ads were shown" },
    clicks: { label: "Link clicks", format: "int", hint: "Clicks to the landing page" },
    ctr: { label: "Click rate", format: "pct", hint: "Link clicks ÷ impressions (CTR)" },
    cpc: { label: "Cost per click", format: "money2", hint: "Spend ÷ link clicks" },
    cpm: { label: "CPM", format: "money2", hint: "Cost of 1,000 impressions: how expensive the audience is" },
    hookRate: { label: "Hook rate", format: "pct", hint: "3-second plays ÷ impressions: did the opening stop the scroll?" },
    holdRate: { label: "Hold rate", format: "pct", hint: "ThruPlays ÷ 3-second plays: did they keep watching?" },
    completionRate: { label: "Watched to the end", format: "pct", hint: "Full plays ÷ impressions" },
    landingViews: { label: "Page views", format: "int", hint: "Landing page loads after a click" },
    landingRate: { label: "Page load rate", format: "pct", hint: "Landing page views ÷ link clicks. Low means a slow page." },
    resultRate: { label: `Click to ${one}`, format: "pct", hint: `${many} ÷ link clicks: does the page convert?` },
    roas: { label: "ROAS", format: "x", hint: "Purchase value ÷ spend" },
    purchases: { label: "Purchases", format: "int", hint: "Purchases Meta attributes to the ads" },
    leads: { label: "Leads", format: "int", hint: "Leads Meta attributes to the ads" },
  };
  return META[key];
}

const moneyFormats = new Map<string, Intl.NumberFormat>();
function moneyFormat(currency: string, digits: number): Intl.NumberFormat {
  const id = `${currency}${digits}`;
  let f = moneyFormats.get(id);
  if (!f) {
    const opts = { minimumFractionDigits: digits, maximumFractionDigits: digits };
    try { f = new Intl.NumberFormat("en", { style: "currency", currency, ...opts }); } catch { f = new Intl.NumberFormat("en", opts); }
    moneyFormats.set(id, f);
  }
  return f;
}
export function show(v: number | undefined, format: Format, currency = "EUR"): string {
  if (v === undefined || !Number.isFinite(v)) return "—";
  switch (format) {
    case "money": return moneyFormat(currency, 0).format(v);
    case "money2": return moneyFormat(currency, 2).format(v);
    case "pct": return `${(v * 100).toFixed(Math.abs(v) < 0.1 ? 2 : 1)}%`;
    case "x": return `${v.toFixed(2)}×`;
    case "int": return Math.round(v).toLocaleString("en");
  }
}
export const shortDate = (ymd: string) => new Date(`${ymd.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const rangeLabel = (r: { from: string; to: string }) => (r.from ? `${shortDate(r.from)} – ${shortDate(r.to)} ${r.to.slice(0, 4)}` : "");

/* ---- Is this ad buying results cheaply? ---- */
export type Efficiency = { level: "cheap" | "average" | "expensive" | "early"; ratio?: number; note: string };
/** Fewer results than this and a cost says more about luck than about the ad. */
export const MIN_RESULTS = 10;
export function efficiency(t: MetricTotals, account: MetricTotals, goal: Goal): Efficiency {
  const base = metric(account, "costPerResult", goal);
  const one = goal === "leads" ? "lead" : "purchase";
  if (base === undefined) return { level: "early", note: `No ${one}s in this range to compare with` };
  const results = metric(t, "results", goal) ?? 0;
  // Enough money for ten results at the usual price, and fewer came: that is a finding, not a lack of data.
  if (results < MIN_RESULTS && t.spend < base * MIN_RESULTS) return { level: "early", note: `Needs about ${MIN_RESULTS} ${one}s to judge` };
  if (!results) return { level: "expensive", note: `No ${one}s from this spend` };
  const ratio = t.spend / results / base;
  return { level: ratio <= 0.85 ? "cheap" : ratio >= 1.2 ? "expensive" : "average", ratio, note: `${ratio.toFixed(2)}× the average cost per ${one}` };
}

/** Where the score, flags and diagnosis of the last 30 days sit, by ad. */
export const useScoreMap = (rows: LeaderboardRow[] | undefined) => useMemo(() => new Map((rows ?? []).map((r) => [r.adId, r])), [rows]);

/* ---- Readable names for Meta's slices ---- */
const WORDS: Record<string, string> = {
  instagram_reels: "Reels", instagram_stories: "Stories", instagram_story: "Stories", instagram_explore: "Explore", instagram_explore_grid_home: "Explore grid", instagram_profile_feed: "Profile feed", instagram_search: "Search",
  facebook_reels: "Reels", facebook_reels_overlay: "Reels overlay", facebook_stories: "Stories", facebook_story: "Stories", facebook_profile_feed: "Profile feed", feed: "Feed", video_feeds: "Video feeds", marketplace: "Marketplace", search: "Search",
  right_hand_column: "Right column", an_classic: "Apps", rewarded_video: "Rewarded video", instream_video: "In-stream", audience_network: "Audience Network", messenger: "Messenger", threads: "Threads",
  iphone: "iPhone", ipad: "iPad", android_smartphone: "Android phone", android_tablet: "Android tablet", desktop: "Desktop", ipod: "iPod", other: "Other", unknown: "Unknown",
};
const words = (s: string) => WORDS[s] ?? s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const countries = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : undefined;
export function sliceLabel(dim: BreakdownDim, key: string): string {
  if (dim === "placement") { const [platform, position] = key.split("|"); return `${words(platform)} ${words(position ?? "")}`.trim(); }
  if (dim === "country") { try { return countries?.of(key) ?? key; } catch { return key; } }
  if (dim === "hour") return `${key}:00`;
  if (dim === "age_gender") { const [age, gender] = key.split("|"); return `${gender === "male" ? "Men" : gender === "female" ? "Women" : "Unknown"} ${age === "Unknown" || age === "unknown" ? "" : age.replace("-", "–")}`.trim(); }
  return words(key);
}

/** The time each of Meta's 22 play-curve points stands for, in seconds. */
export const CURVE_SECONDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20, 25, 30, 40, 50, 60];
