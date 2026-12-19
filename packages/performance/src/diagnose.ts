import { costName, type Goal } from "./metrics.js";
import type { Teardown } from "./teardown.js";
import { DEFAULT_THRESHOLDS, type AdScore, type PlatformAd, type ScoreThresholds } from "./types.js";

/*
 * Ad diagnosis: why an ad wins or loses, in one sentence, and which part of our ad fixes it.
 * Each funnel stage (hook → hold → CTR → CPA) is compared with the other eligible ads in the same
 * account. The first weak stage in funnel order is the bottleneck, because everything after it
 * inherits the loss. Our ads are built from hook / body / CTA segments, so each bottleneck maps to
 * one concrete fix. Deterministic and free: no LLM call.
 */

export type FunnelStage = "hook" | "hold" | "ctr" | "cpa";
export type StageLevel = "strong" | "ok" | "weak" | "unknown";
export type DiagnosisVerdict = "needs_data" | "no_baseline" | "fatigued" | "weak_hook" | "weak_hold" | "weak_ctr" | "weak_cpa" | "strong" | "on_par";
/** What to do about it: a new hook segment, tighter pacing in the body, a new CTA, the landing page (not the video), clone the mechanism, or wait for data. */
export type DiagnosisFix = "new_hook" | "pacing" | "new_cta" | "landing_page" | "clone" | "wait";

export interface StageReading {
  stage: FunnelStage;
  value?: number;
  /** Mean of the other eligible ads in the same account. */
  baseline?: number;
  /** value ÷ baseline, inverted for CPA so that above 1 always means better. */
  ratio?: number;
  level: StageLevel;
}

export interface AdDiagnosis {
  verdict: DiagnosisVerdict;
  fix: DiagnosisFix;
  stages: StageReading[];
  /** What the last stage is the cost of; absent means purchases. */
  goal?: Goal;
  weakStage?: FunnelStage;
  strongStages: FunnelStage[];
  /** One plain sentence for the leaderboard row. */
  summary: string;
  /** Low-volume ads: how much more is needed before they can be judged. */
  needs?: { impressions: number; spend: number };
}

export interface AccountBaseline { sums: Record<FunnelStage, number>; counts: Record<FunnelStage, number> }

const STAGES: FunnelStage[] = ["hook", "hold", "ctr", "cpa"];
const STAGE_LABEL: Record<FunnelStage, string> = { hook: "hook", hold: "hold", ctr: "CTR", cpa: "CPA" };
const STRONG = 1.2;
const WEAK = 0.8;
/** Fewer peers than this and a stage is not compared. */
const MIN_PEERS = 2;

const valueOf = (s: AdScore, stage: FunnelStage) => (stage === "hook" ? s.hookRate : stage === "hold" ? s.holdRate : stage === "ctr" ? s.ctr : s.cpa);
const empty = (): Record<FunnelStage, number> => ({ hook: 0, hold: 0, ctr: 0, cpa: 0 });
const fmtRatio = (r: number) => `${r >= 10 ? Math.round(r) : r.toFixed(1)}×`;
/** "Strong hook (2.1× avg)", "High CPA (2.0× avg)": CPA is lower-is-better, so it is named by its raw ratio, not the inverted one. */
function phrase(r: StageReading, good: boolean, goal: Goal | undefined): string {
  if (r.stage === "cpa") return `${good ? "Low" : "High"} ${costName(goal)} (${fmtRatio(1 / r.ratio!)} avg)`;
  return `${good ? "Strong" : "Weak"} ${STAGE_LABEL[r.stage]} (${fmtRatio(r.ratio!)} avg)`;
}
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** Sums and counts of each KPI over the eligible (medium or high confidence) ads per account. */
export function accountBaselines(scores: AdScore[], ads: PlatformAd[]): Map<string, AccountBaseline> {
  const accountOf = new Map(ads.map((a) => [a.id, a.accountId]));
  const out = new Map<string, AccountBaseline>();
  for (const s of scores) {
    if (s.confidence === "low") continue;
    const acc = accountOf.get(s.adId) ?? "?";
    const b = out.get(acc) ?? { sums: empty(), counts: empty() };
    for (const stage of STAGES) {
      const v = valueOf(s, stage);
      if (v === undefined || !Number.isFinite(v)) continue;
      b.sums[stage] += v; b.counts[stage]++;
    }
    out.set(acc, b);
  }
  return out;
}

/** Reads one ad against its account; the ad itself is left out of its own baseline. */
function readStages(s: AdScore, baseline: AccountBaseline | undefined): StageReading[] {
  const self = s.confidence !== "low";
  return STAGES.map((stage) => {
    const value = valueOf(s, stage);
    if (value === undefined || !baseline) return { stage, value, level: "unknown" as const };
    const own = self && Number.isFinite(value) ? 1 : 0;
    const n = baseline.counts[stage] - own;
    if (n < MIN_PEERS) return { stage, value, level: "unknown" as const };
    const mean = (baseline.sums[stage] - own * value) / n;
    if (!(mean > 0) || !(value > 0)) return { stage, value, baseline: mean, level: "unknown" as const };
    const ratio = stage === "cpa" ? mean / value : value / mean;
    const level: StageLevel = ratio >= STRONG ? "strong" : ratio <= WEAK ? "weak" : "ok";
    return { stage, value, baseline: mean, ratio, level };
  });
}

const VERDICT_FOR: Record<FunnelStage, { verdict: DiagnosisVerdict; fix: DiagnosisFix; advice: string }> = {
  hook: { verdict: "weak_hook", fix: "new_hook", advice: "write a new hook, keep body and CTA" },
  hold: { verdict: "weak_hold", fix: "pacing", advice: "tighten the body and cut faster" },
  ctr: { verdict: "weak_ctr", fix: "new_cta", advice: "try a new CTA" },
  cpa: { verdict: "weak_cpa", fix: "landing_page", advice: "the video works; check the landing page or offer" },
};

export function diagnoseAd(s: AdScore, baseline: AccountBaseline | undefined, th: ScoreThresholds = DEFAULT_THRESHOLDS): AdDiagnosis {
  return { ...readDiagnosis(s, baseline, th), ...(s.goal ? { goal: s.goal } : {}) };
}
function readDiagnosis(s: AdScore, baseline: AccountBaseline | undefined, th: ScoreThresholds): AdDiagnosis {
  const stages = readStages(s, baseline);
  if (s.confidence === "low") {
    const needs = { impressions: Math.max(0, th.mediumImpressions - s.impressions), spend: Math.max(0, Math.ceil(th.mediumSpend - s.spend)) };
    const parts = [needs.spend > 0 ? `~€${needs.spend} more spend` : "", needs.impressions > 0 ? `~${needs.impressions.toLocaleString("en")} more impressions` : ""].filter(Boolean);
    return { verdict: "needs_data", fix: "wait", stages, strongStages: [], needs,
      summary: `Too early to judge: needs ${parts.join(" and ") || "a little more data"}.` };
  }
  const strong = stages.filter((r) => r.level === "strong");
  const strongStages = strong.map((r) => r.stage);
  if (stages.every((r) => r.level === "unknown")) {
    return { verdict: "no_baseline", fix: "wait", stages, strongStages, summary: "Not enough other ads in this account to compare against yet." };
  }
  const best = [...strong].sort((a, b) => b.ratio! - a.ratio!)[0];
  const strongPart = best ? phrase(best, true, s.goal) : "";

  if (s.isFatigued) {
    return { verdict: "fatigued", fix: "new_hook", stages, strongStages,
      summary: `${strongPart ? `${strongPart}, but` : "Was"} fading over the last 7 days → refresh the hook, keep body and CTA.` };
  }
  const weak = stages.find((r) => r.level === "weak");
  if (weak) {
    const v = VERDICT_FOR[weak.stage];
    // A strong stage upstream of the bottleneck is the useful contrast ("the opening works, the CTA doesn't").
    const upstream = strong.filter((r) => STAGES.indexOf(r.stage) < STAGES.indexOf(weak.stage)).sort((a, b) => b.ratio! - a.ratio!)[0];
    const weakPart = phrase(weak, false, s.goal);
    return { verdict: v.verdict, fix: v.fix, stages, weakStage: weak.stage, strongStages,
      summary: `${upstream ? `${phrase(upstream, true, s.goal)}, ${lower(weakPart)}` : weakPart} → ${v.advice}.` };
  }
  if (strong.length || s.isWinner) {
    const list = strong.map((r) => phrase(r, true, s.goal));
    return { verdict: "strong", fix: "clone", stages, strongStages,
      summary: `${list.length ? list.join(", ") : "Top of its account"} with no weak stage → scale it and brief more ads like it.` };
  }
  return { verdict: "on_par", fix: "new_hook", stages, strongStages,
    summary: "About average at every stage → test new hooks; the hook is the biggest lever." };
}

/** Diagnoses every scored ad against its own account. */
export function diagnoseAll(scores: AdScore[], ads: PlatformAd[], th: ScoreThresholds = DEFAULT_THRESHOLDS): Map<string, AdDiagnosis> {
  const baselines = accountBaselines(scores, ads);
  const accountOf = new Map(ads.map((a) => [a.id, a.accountId]));
  return new Map(scores.map((s) => [s.adId, diagnoseAd(s, baselines.get(accountOf.get(s.adId) ?? "?"), th)]));
}

const pct = (v?: number) => (v === undefined ? "—" : `${(v * 100).toFixed(1).replace(".", ",")} %`);
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const pretty = (v: string) => v.replace(/_/g, " ");

const TASK: Record<DiagnosisFix, string> = {
  clone: "Schreibe ein neues Ad nach dem Vorbild dieses Gewinners: gleicher Mechanismus, neuer Aufhänger. Nicht kopieren.",
  new_hook: "Schreibe ein neues Ad mit einem neuen Hook für die ersten 3 Sekunden. Body und CTA funktionieren; übernimm sie sinngemäß.",
  pacing: "Der Hook funktioniert, aber danach springen die Leute ab. Schreibe ein neues Ad mit demselben Hook und einem kürzeren, dichteren Body.",
  new_cta: "Die Leute schauen, klicken aber zu selten. Schreibe ein neues Ad mit demselben Hook und Body und einem neuen, klareren CTA.",
  landing_page: "Das Video funktioniert, die Conversion danach nicht. Schreibe eine Variante, deren CTA genau das Angebot der Landingpage verspricht.",
  wait: "Schreibe ein neues Ad, das den Mechanismus dieses Ads testet.",
};

/** A German Agent brief built from the ad, its diagnosis and its teardown. The Agent's prompt already carries the Winning Patterns KB. */
export function briefFromAd(input: { ad: PlatformAd; score: AdScore; diagnosis: AdDiagnosis; teardown?: Teardown; fix?: DiagnosisFix }): string {
  const { ad, score, diagnosis } = input;
  const fix = input.fix ?? diagnosis.fix;
  const t = input.teardown?.status === "done" ? input.teardown : undefined;
  const s = t?.structure;
  const hook = diagnosis.stages.find((r) => r.stage === "hook");
  const ctr = diagnosis.stages.find((r) => r.stage === "ctr");
  const vs = (r?: StageReading) => (r?.baseline !== undefined ? ` (Konto-Schnitt ${pct(r.baseline)})` : "");
  const lines = [
    `Vorlage: „${clip(ad.name, 120)}“${score.isWinner ? " – ein Gewinner" : ""}.`,
    `Zahlen (30 Tage): Hook-Rate ${pct(score.hookRate)}${vs(hook)} · CTR ${pct(score.ctr)}${vs(ctr)}${score.cpa !== undefined ? ` · ${score.goal === "leads" ? "Kosten pro Lead" : "CPA"} €${score.cpa.toFixed(2)}` : ""}.`,
    `Diagnose: ${diagnosis.summary}`,
    TASK[fix],
  ];
  if (s) {
    lines.push(`Mechanik: Hook-Typ ${pretty(s.hookType)} · Winkel ${pretty(s.angle)} · Zielgruppe ${pretty(s.persona)} · Trigger ${pretty(s.emotionalTrigger)} · CTA-Stil ${pretty(s.ctaStyle)} · Anrede ${s.addressForm}.`);
    lines.push(`Original-Hook: „${clip(s.hookText, 300)}“`);
    if (fix === "pacing" || fix === "new_cta" || fix === "landing_page") lines.push(`Original-Body: „${clip(s.bodyText, 900)}“`);
    lines.push(`Original-CTA: „${clip(s.ctaText, 300)}“`);
  }
  if (t?.visual.cutsPer10s !== undefined) lines.push(`Schnitt: ${t.visual.cutsPer10s} Schnitte pro 10 s${fix === "pacing" ? " – schneller schneiden" : ""}.`);
  return lines.join("\n");
}
