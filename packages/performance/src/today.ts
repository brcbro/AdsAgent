import type { AdDiagnosis, DiagnosisFix } from "./diagnose.js";
import type { Suggestion } from "./suggest.js";
import type { Teardown } from "./teardown.js";
import type { AdAccount, AdScore, PlatformAd } from "./types.js";

/*
 * "Do this today": at most a handful of ranked actions, each with a button that does real work.
 * Account suggestions (pause / scale / refresh) and diagnosis fixes only ever cite ads that are
 * still running, so the page never asks to pause an ad that is already off. One card per ad.
 * Setup nudges only appear when one click clears them.
 */

export type ActionKind = "pause" | "scale" | "refresh_hook" | "fix" | "clone" | "sync" | "teardowns";
export type ActionButton =
  | { type: "brief"; fix: DiagnosisFix; label: string }
  | { type: "link"; href: string; label: string }
  | { type: "mark_done"; label: string }
  | { type: "sync"; label: string }
  | { type: "teardowns"; label: string };

export interface TodayAction {
  /** Stable: the suggestion id, or `fix:<adId>:<fix>`, `clone:<adId>`, `sync:<date>`, `teardowns`. Snoozes key on it. */
  id: string;
  kind: ActionKind;
  title: string;
  body: string;
  why?: string;
  /** Weekly euros at stake; ranks the cards. */
  impactEur?: number;
  impactLabel?: string;
  adId?: string;
  /** Set when the card is an account suggestion: briefing from it or marking it done accepts it. */
  suggestionId?: string;
  primary: ActionButton;
  secondary: ActionButton[];
  tone: "danger" | "success" | "warning" | "accent" | "neutral";
}

export interface AdActivity { lastSpendDate?: string; activeDays: number }

export interface TodayInput {
  scores: AdScore[];
  ads: PlatformAd[];
  accounts: AdAccount[];
  diagnoses: Map<string, AdDiagnosis>;
  /** Account-scope suggestions, any status. Only open ones become cards. */
  suggestions: Suggestion[];
  teardowns: Teardown[];
  activity: Map<string, AdActivity>;
  latestMetricDate?: string;
  /** Action id → ISO time until which it stays hidden. */
  snoozed: Record<string, string>;
  llmConfigured: boolean;
  /** Most recent successful account sync or import. A recent sync with old data means nothing has spent since, so Sync won't help. */
  lastSyncAt?: string;
  now: string;
  limit?: number;
}

/** Platform statuses that mean the ad no longer delivers (Meta effective_status, Google status). */
const STOPPED = new Set(["PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "ARCHIVED", "DELETED", "DISAPPROVED", "REMOVED", "ENDED"]);
/** An ad counts as running when it spent within this many days of the latest data. */
const RECENT_DAYS = 2;
const STALE_DAYS = 2;

const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const daysBetween = (from: string, to: string) => Math.round((day(to) - day(from)) / 86_400_000);
const eur = (v: number) => `€${Math.round(v).toLocaleString("en")}`;
const fmtDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const FIX_LABEL: Record<DiagnosisFix, string> = {
  new_hook: "Brief new hooks", pacing: "Brief a tighter cut", new_cta: "Brief new CTAs", landing_page: "Brief an offer-matched CTA", clone: "Write a brief like this", wait: "",
};
const FIX_TITLE: Partial<Record<DiagnosisFix, (name: string) => string>> = {
  new_hook: (n) => `New hook for "${n}"`,
  pacing: (n) => `Tighter cut for "${n}"`,
  new_cta: (n) => `New CTA for "${n}"`,
  landing_page: (n) => `Check the landing page behind "${n}"`,
};

export function isRunning(ad: PlatformAd | undefined, activity: AdActivity | undefined, latestMetricDate: string | undefined): boolean {
  if (!ad || (ad.status && STOPPED.has(ad.status.toUpperCase()))) return false;
  if (!activity?.lastSpendDate || !latestMetricDate) return false;
  return daysBetween(activity.lastSpendDate, latestMetricDate) <= RECENT_DAYS;
}

/** Ads Manager link for one Meta ad when both ids are numeric; Google gets the plain Ads UI. */
export function platformLink(ad: PlatformAd, account: AdAccount | undefined): { href: string; label: string } | undefined {
  if (ad.platform === "meta") {
    const act = account?.externalId.replace(/^act_/, "");
    if (!act || !/^\d+$/.test(act) || !/^\d+$/.test(ad.externalId)) return undefined;
    return { href: `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${act}&selected_ad_ids=${ad.externalId}`, label: "Open in Ads Manager" };
  }
  return { href: "https://ads.google.com/aw/ads", label: "Open Google Ads" };
}

/** Set when the data is old although a sync just ran: no ad has spent since that date. */
export function deliveryStoppedOn(latestMetricDate: string | undefined, lastSyncAt: string | undefined, now: string): string | undefined {
  if (!latestMetricDate || !lastSyncAt) return undefined;
  return daysBetween(latestMetricDate, now) > STALE_DAYS && daysBetween(lastSyncAt, now) <= STALE_DAYS ? latestMetricDate : undefined;
}

export function todayActions(input: TodayInput): TodayAction[] {
  const limit = input.limit ?? 5;
  const adById = new Map(input.ads.map((a) => [a.id, a]));
  const accountById = new Map(input.accounts.map((a) => [a.id, a]));
  const scoreById = new Map(input.scores.map((s) => [s.adId, s]));
  const nowMs = Date.parse(input.now);
  const snoozed = (id: string) => { const until = input.snoozed[id]; return !!until && Date.parse(until) > nowMs; };
  const running = (adId: string) => isRunning(adById.get(adId), input.activity.get(adId), input.latestMetricDate);
  const weekly = (adId: string) => {
    const s = scoreById.get(adId);
    const days = input.activity.get(adId)?.activeDays ?? 0;
    return s && days > 0 ? (s.spend / days) * 7 : 0;
  };
  const link = (adId: string) => { const ad = adById.get(adId); return ad ? platformLink(ad, accountById.get(ad.accountId)) : undefined; };
  const linkButton = (adId: string, label?: string): ActionButton[] => { const l = link(adId); return l ? [{ type: "link", href: l.href, label: label ?? l.label }] : []; };

  const byAd = new Map<string, TodayAction>();
  // 1. Account suggestions for running ads.
  for (const s of input.suggestions) {
    const adId = s.exampleAdIds[0];
    if (s.status !== "open" || !adId || byAd.has(adId) || snoozed(s.id) || !running(adId)) continue;
    const d = input.diagnoses.get(adId);
    const w = weekly(adId);
    const base = { id: s.id, adId, suggestionId: s.id, title: s.title, body: s.body, why: s.rationale, impactEur: w, impactLabel: w ? `${eur(w)}/week` : undefined };
    if (s.kind === "ad_to_kill") {
      const fix = d && d.fix !== "wait" && d.fix !== "clone" ? d.fix : undefined;
      const [open] = linkButton(adId, "Pause in Ads Manager");
      byAd.set(adId, { ...base, kind: "pause", tone: "danger", impactLabel: w ? `${eur(w)}/week at risk` : undefined,
        primary: open ?? { type: "mark_done", label: "Mark paused" },
        secondary: [...(open ? [{ type: "mark_done", label: "Mark paused" } as ActionButton] : []), ...(fix ? [{ type: "brief", fix, label: FIX_LABEL[fix] } as ActionButton] : [])] });
    } else if (s.kind === "ad_to_scale") {
      byAd.set(adId, { ...base, kind: "scale", tone: "success", impactEur: w * 0.5,
        primary: { type: "brief", fix: "clone", label: FIX_LABEL.clone },
        secondary: [...linkButton(adId, "Raise budget in Ads Manager"), { type: "mark_done", label: "Mark scaled" }] });
    } else if (s.kind === "refresh_hook") {
      byAd.set(adId, { ...base, kind: "refresh_hook", tone: "warning",
        primary: { type: "brief", fix: "new_hook", label: FIX_LABEL.new_hook },
        secondary: [{ type: "mark_done", label: "Mark refreshed" }] });
    }
  }
  // 2. Diagnosis fixes for running ads with a clear bottleneck.
  for (const s of input.scores) {
    const d = input.diagnoses.get(s.adId);
    if (!d || byAd.has(s.adId) || s.confidence === "low" || !running(s.adId)) continue;
    if (!(d.verdict.startsWith("weak_") || d.verdict === "fatigued")) continue;
    const id = `fix:${s.adId}:${d.fix}`;
    const title = FIX_TITLE[d.fix];
    if (snoozed(id) || !title) continue;
    const name = adById.get(s.adId)?.name ?? s.adId;
    const weak = d.stages.find((r) => r.stage === d.weakStage);
    const w = weekly(s.adId);
    const share = weak?.ratio !== undefined ? Math.max(0.1, Math.min(1, 1 - weak.ratio)) : 0.5;
    byAd.set(s.adId, { id, kind: "fix", tone: "warning", adId: s.adId, title: title(name), body: d.summary,
      impactEur: w * share, impactLabel: w ? `${eur(w)}/week spend` : undefined,
      primary: { type: "brief", fix: d.fix, label: FIX_LABEL[d.fix] }, secondary: [] });
  }
  // 3. Make more like the best winner, running or not: it is the most reusable lesson.
  const best = input.scores.filter((s) => s.isWinner && s.confidence !== "low" && !byAd.has(s.adId)).sort((a, b) => b.percentile - a.percentile || b.spend - a.spend)[0];
  if (best && !snoozed(`clone:${best.adId}`) && ![...byAd.values()].some((a) => a.kind === "scale")) {
    const name = adById.get(best.adId)?.name ?? best.adId;
    const d = input.diagnoses.get(best.adId);
    byAd.set(best.adId, { id: `clone:${best.adId}`, kind: "clone", tone: "accent", adId: best.adId, title: `Make more ads like "${name}"`,
      body: d?.summary ?? "Top of its account.", why: running(best.adId) ? undefined : "Not running any more, but still your best-scoring creative.",
      impactEur: weekly(best.adId) * 0.3,
      primary: { type: "brief", fix: "clone", label: FIX_LABEL.clone }, secondary: [] });
  }
  const money = [...byAd.values()].sort((a, b) => (b.impactEur ?? 0) - (a.impactEur ?? 0));

  // 4. Nudges: stale data first (every number above depends on it), unanalysed winners last.
  const out: TodayAction[] = [];
  if (input.latestMetricDate) {
    const age = daysBetween(input.latestMetricDate, input.now);
    const id = `sync:${input.latestMetricDate}`;
    const syncedRecently = !!input.lastSyncAt && daysBetween(input.lastSyncAt, input.now) <= STALE_DAYS;
    if (age > STALE_DAYS && !syncedRecently && !snoozed(id)) {
      out.push({ id, kind: "sync", tone: "neutral", title: `Your data stops on ${fmtDate(input.latestMetricDate)}, ${age} days ago`,
        body: "Every number on this page is that old. Sync to judge the ads that are running now.", primary: { type: "sync", label: "Sync now" }, secondary: [] });
    }
  }
  const tornDown = new Set(input.teardowns.map((t) => t.adId));
  const unanalysed = input.scores.filter((s) => s.isWinner && !tornDown.has(s.adId)).length;
  const nudgeTeardowns: TodayAction | undefined = input.llmConfigured && unanalysed > 0 && !snoozed("teardowns") ? {
    id: "teardowns", kind: "teardowns", tone: "neutral", title: `${unanalysed} winner${unanalysed === 1 ? "" : "s"} not analysed yet`,
    body: "A teardown explains why an ad wins (hook type, angle, CTA) and makes every brief written from it sharper.",
    primary: { type: "teardowns", label: "Run teardowns" }, secondary: [],
  } : undefined;
  const room = limit - out.length - (nudgeTeardowns ? 1 : 0);
  out.push(...money.slice(0, Math.max(0, room)));
  if (nudgeTeardowns && out.length < limit) out.push(nudgeTeardowns);
  return out;
}
