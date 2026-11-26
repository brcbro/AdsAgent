import assert from "node:assert/strict";
import test from "node:test";
import { accountBaselines, briefFromAd, diagnoseAd, diagnoseAll } from "./diagnose.js";
import type { Teardown } from "./teardown.js";
import type { AdScore, PlatformAd } from "./types.js";

const score = (adId: string, over: Partial<AdScore> = {}): AdScore => ({
  adId, windowDays: 30, impressions: 20_000, spend: 300, hookRate: 0.25, holdRate: 0.3, ctr: 0.015, cpa: 30,
  score: 0, percentile: 0.5, isWinner: false, isLoser: false, isFatigued: false, confidence: "high", computedAt: "2026-11-01T00:00:00Z", ...over,
});
const ad = (id: string, accountId = "meta:acc"): PlatformAd => ({ id, accountId, platform: "meta", externalId: id, name: `Ad ${id}`, firstSeen: "2026-10-01", lastSeen: "2026-10-30" });
const peers = [score("p1"), score("p2"), score("p3")];
const ads = (scores: AdScore[]) => scores.map((s) => ad(s.adId));

function diagnose(target: AdScore, others = peers) {
  const all = [...others, target];
  return diagnoseAll(all, ads(all)).get(target.adId)!;
}

test("A weak hook is the bottleneck and asks for a new hook", () => {
  const d = diagnose(score("x", { hookRate: 0.1, ctr: 0.008 }));
  assert.equal(d.verdict, "weak_hook");
  assert.equal(d.fix, "new_hook");
  assert.equal(d.weakStage, "hook");
  assert.match(d.summary, /^Weak hook \(0\.4× avg\) → write a new hook/);
});

test("Strong hook with weak CTR names the contrast and asks for a new CTA", () => {
  const d = diagnose(score("x", { hookRate: 0.5, ctr: 0.006 }));
  assert.equal(d.verdict, "weak_ctr");
  assert.equal(d.fix, "new_cta");
  assert.deepEqual(d.strongStages, ["hook"]);
  assert.match(d.summary, /^Strong hook \(2\.0× avg\), weak CTR \(0\.4× avg\) → try a new CTA\.$/);
});

test("Weak hold points at pacing; weak CPA alone points at the landing page", () => {
  assert.equal(diagnose(score("x", { holdRate: 0.1 })).fix, "pacing");
  const cpa = diagnose(score("x", { cpa: 60 }));
  assert.equal(cpa.verdict, "weak_cpa");
  assert.equal(cpa.fix, "landing_page");
  assert.equal(cpa.summary, "High CPA (2.0× avg) → the video works; check the landing page or offer.");
});

test("CPA is inverted: a cheaper CPA is strong", () => {
  const d = diagnose(score("x", { cpa: 15 }));
  assert.equal(d.stages.find((r) => r.stage === "cpa")!.ratio, 2);
  assert.equal(d.verdict, "strong");
  assert.equal(d.fix, "clone");
  assert.equal(d.summary, "Low CPA (0.5× avg) with no weak stage → scale it and brief more ads like it.");
});

test("Average everywhere suggests testing new hooks", () => {
  const d = diagnose(score("x"));
  assert.equal(d.verdict, "on_par");
  assert.equal(d.fix, "new_hook");
});

test("Fatigue wins over the funnel reading", () => {
  const d = diagnose(score("x", { hookRate: 0.5, isWinner: true, isFatigued: true }));
  assert.equal(d.verdict, "fatigued");
  assert.match(d.summary, /^Strong hook \(2\.0× avg\), but fading/);
});

test("Low-volume ads say how much more data they need", () => {
  const d = diagnose(score("x", { confidence: "low", impressions: 400, spend: 6.5 }));
  assert.equal(d.verdict, "needs_data");
  assert.equal(d.fix, "wait");
  assert.deepEqual(d.needs, { impressions: 600, spend: 14 });
  assert.equal(d.summary, "Too early to judge: needs ~€14 more spend and ~600 more impressions.");
});

test("The ad is left out of its own baseline, and too few peers means no comparison", () => {
  const all = [score("a", { hookRate: 0.1 }), score("b", { hookRate: 0.4 })];
  const d = diagnoseAll(all, ads(all)).get("a")!;
  assert.equal(d.verdict, "no_baseline");
  const b = accountBaselines(all, ads(all)).get("meta:acc")!;
  assert.equal(b.counts.hook, 2);
});

test("Accounts never share a baseline", () => {
  const other = [score("o1", { hookRate: 0.05 }), score("o2", { hookRate: 0.05 }), score("o3", { hookRate: 0.05 })];
  const target = score("x", { hookRate: 0.1 });
  const all = [...peers, ...other, target];
  const allAds = [...ads(peers), ...other.map((s) => ad(s.adId, "meta:other")), ad("x")];
  assert.equal(diagnoseAll(all, allAds).get("x")!.verdict, "weak_hook");
  const baselines = accountBaselines(all, allAds);
  assert.equal(diagnoseAd(target, baselines.get("meta:other")).verdict, "strong");
});

test("Low-confidence peers are not part of the baseline", () => {
  const noisy = [score("n1", { confidence: "low", hookRate: 0.9 }), score("n2", { confidence: "low", hookRate: 0.9 })];
  const all = [...peers, ...noisy];
  assert.equal(accountBaselines(all, ads(all)).get("meta:acc")!.counts.hook, 3);
});

test("The brief carries the numbers, the diagnosis, the task and the teardown", () => {
  const s = score("x", { hookRate: 0.5, ctr: 0.006, isWinner: true });
  const d = diagnose(s);
  const teardown = {
    adId: "x", source: "own", status: "done",
    structure: { hookText: "Hast du den Run verpasst?", bodyText: "Body text", ctaText: "Jetzt testen", hookType: "loss_framed", angle: "fomo", persona: "beginner",
      emotionalTrigger: "fear", claimStructure: "promise", ctaStyle: "direct", addressForm: "du", usesNumbers: false, hookNote: "" },
    visual: { visualStyle: "mixed", musicEnergy: "medium", cutsPer10s: 4 },
  } as unknown as Teardown;
  const brief = briefFromAd({ ad: ad("x"), score: s, diagnosis: d, teardown });
  assert.match(brief, /Vorlage: „Ad x“ – ein Gewinner\./);
  assert.match(brief, /Hook-Rate 50,0 % \(Konto-Schnitt 25,0 %\)/);
  assert.match(brief, /neuen, klareren CTA/);
  assert.match(brief, /Hook-Typ loss framed · Winkel fomo/);
  assert.match(brief, /Original-Body: „Body text“/);
  assert.match(brief, /Original-Hook: „Hast du den Run verpasst\?“/);
  const clone = briefFromAd({ ad: ad("x"), score: s, diagnosis: d, teardown, fix: "clone" });
  assert.match(clone, /nach dem Vorbild dieses Gewinners/);
  assert.doesNotMatch(clone, /Original-Body/);
  assert.ok(briefFromAd({ ad: ad("x"), score: s, diagnosis: d }).length < 4000);
});
