import assert from "node:assert/strict";
import test from "node:test";
import { adCode, adCodesIn, type ProjectMetadata } from "@ai-ads/core";
import { PerformanceStore, linkByVideoTitle, matchProject, rescore, type AdPlatformAdapter } from "@ai-ads/performance";
import { AgentStore } from "./agent-store.js";
import { AutopilotSetup, BriefStore, approveBrief, briefEvidence, briefProjects, briefVideos, measureAll, writeBrief, type AdBrief } from "./ad-briefs.js";
import { splitScript } from "./hook-variants.js";

/* Everything here runs on databases in memory and a pretend writer: no AI, HeyGen, ElevenLabs or Meta call is made. */

const setup = AutopilotSetup.parse({ offer: "Strukturierte Trading-Ausbildung mit klarem Regelwerk.", hooks: 3, seconds: 20, presenter: { id: "anna", name: "Anna", ownership: "private" } });
const content = {
  title: "Rules beat gut feeling", angle: "Discipline", persona: "Employees, 25 to 45", painPoint: "Trades on impulse", promise: "A clear set of rules", tone: "professional" as const,
  hooks: [{ text: "Handelst du noch nach Bauchgefühl?", idea: "Question" }, { text: "Hör auf zu raten. Fang an zu planen.", idea: "Command" }, { text: "Die meisten Trader haben keinen Plan.", idea: "Claim" }],
  bodyDe: "Wir zeigen dir ein festes Regelwerk für jeden Handelstag. Erst das Risiko, dann der Einstieg. Schritt für Schritt, auch neben dem Beruf. So weißt du immer, was als Nächstes kommt.",
  ctaDe: "Klick jetzt auf den Link und sieh dir das Training an.", visualDirection: ["Desk with charts"], brollCategories: ["Trading" as const],
};
const reply = { ...content, why: "Little data yet.", tests: "Which opening works best.", usedPatternIds: ["hook_type:invented"], sourceAdIds: ["meta:1", "meta:made-up"], sourceBriefs: [1, 99] };
const newBrief = (briefs: BriefStore) => briefs.add({ ...reply, usedPatternIds: ["hook_type:question"], learnedFrom: { ads: 0, analysed: 0, briefs: 0 }, format: "presenter", presenter: setup.presenter });

/** Daily numbers for one ad. */
function run(perf: PerformanceStore, id: string, name: string, days: string[], hookRate: number, ctr = 0.02, perDay = 2000) {
  perf.upsertAd({ id, accountId: "meta:acc", platform: "meta", externalId: id.slice(5), name, firstSeen: days[0], lastSeen: days.at(-1)! });
  perf.upsertMetrics(days.map((date) => ({ adId: id, date, impressions: perDay, spend: 40, linkClicks: Math.round(perDay * ctr), videoPlays3s: Math.round(perDay * hookRate), videoThruplays: Math.round(perDay * hookRate * 0.3), conversions: 0 })));
}
const days = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `2026-12-${String(from + i).padStart(2, "0")}`);

test("the code in a file name finds its video again, whatever is around it", () => {
  const ids = Array.from({ length: 3000 }, (_, i) => `brief${i}_mj3k_h${"bcde"[i % 4]}`);
  assert.equal(new Set(ids.map(adCode)).size, ids.length);
  assert.match(adCode("x"), /^AF[0-9A-HJKMNP-TV-Z]{6}$/);
  const code = adCode(ids[7]);
  assert.deepEqual(matchProject(`Batch #009 Ad 41_Hook B_${code.toLowerCase()}.mp4 | broad`, ids), { projectId: ids[7] });
  assert.equal(matchProject(`Batch #009 ${code}9`, ids), undefined);
  assert.deepEqual(adCodesIn("AFFILIATE AFTERNOON Batch_Ad"), []);
});

test("ads are also linked by the project made from them and by the uploaded file's name, once, and never against a person's choice", async () => {
  const perf = new PerformanceStore(":memory:");
  perf.upsertAccount({ id: "meta:acc", platform: "meta", externalId: "acc", name: "A", status: "connected" });
  run(perf, "meta:1", "Batch #004", days(5), 0.3);
  run(perf, "meta:2", "Renamed by the media buyer", days(5), 0.3);
  run(perf, "meta:3", "Unlinked by hand", days(5), 0.3);
  perf.setManualLink("meta:3", null, null);
  const asked: string[][] = [];
  const adapter = { platform: "meta", videoTitles: async (ids: string[]) => { asked.push(ids); return new Map(ids.map((id) => [id, id === "meta:2" ? `B1_Rules_${adCode("video_a")}.mp4` : "other.mp4"])); } } as unknown as AdPlatformAdapter;
  const opts = { projectIds: ["video_a", "import_1"], importedAds: new Map([["meta:1", "import_1"]]) };
  assert.equal(await linkByVideoTitle(perf, adapter, opts), 1);
  rescore(perf, opts);
  assert.equal(perf.ad("meta:1")?.projectId, "import_1");
  assert.equal(perf.ad("meta:2")?.projectId, "video_a");
  assert.equal(perf.ad("meta:3")?.projectId, undefined);
  assert.equal(await linkByVideoTitle(perf, adapter, opts), 0);
  assert.equal(asked.length, 1);
  assert.ok(!asked[0].includes("meta:3"));
  // A token that can't read videos must not break the sync.
  run(perf, "meta:4", "New", days(5), 0.3);
  assert.equal(await linkByVideoTitle(perf, { ...adapter, videoTitles: async () => { throw new Error("no permission"); } } as AdPlatformAdapter, opts), 0);
  perf.close();
});

test("the writer sees the evidence, gets one chance to fix a broken rule, and invented sources are dropped", async () => {
  const perf = new PerformanceStore(":memory:"), briefs = new BriefStore(":memory:");
  run(perf, "meta:1", "Best ad", days(6), 0.4); run(perf, "meta:2", "Other ad", days(6), 0.2);
  rescore(perf, { projectIds: [] });
  const earlier = newBrief(briefs);
  briefs.save({ ...earlier, status: "skipped", skippedReason: "Too technical" });
  const prompts: string[] = [];
  const ask = (async ({ user }: { user: string }) => { prompts.push(user); return prompts.length === 1 ? { ...reply, ctaDe: "Garantierte Gewinne, klick jetzt auf den Link." } : reply; }) as never;
  const written = await writeBrief({ setup, perf, briefs: briefs.list(), note: "More about evenings", ask });
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /Best ad/); assert.match(prompts[0], /rejected by the team: Too technical/); assert.match(prompts[0], /More about evenings/);
  assert.match(prompts[1], /Garantierte/); assert.match(prompts[1], /Guarantees are not allowed/);
  assert.deepEqual(written.sourceAdIds, ["meta:1"]); assert.deepEqual(written.sourceBriefs, [1]); assert.deepEqual(written.usedPatternIds, []);
  assert.deepEqual(written.learnedFrom, { ads: 2, analysed: 0, briefs: 0 });
  perf.close(); briefs.close();
});

test("approving makes one video per hook and queues them in order, exactly once", () => {
  const briefs = new BriefStore(":memory:"), agent = new AgentStore(":memory:");
  const saved = new Map<string, ProjectMetadata>();
  const deps = { briefs, agent, saveProject: (m: ProjectMetadata) => void saved.set(m.id, m) };
  const brief = newBrief(briefs);
  const input = { content, by: "Mia", format: "presenter" as const, presenter: setup.presenter };
  assert.throws(() => approveBrief(deps, brief.id, { ...input, content: { ...content, bodyDe: "Das ist völlig risikofrei für dich." } }), /risikofrei/);
  assert.throws(() => approveBrief(deps, brief.id, { ...input, presenter: null }), /Choose a presenter/);
  assert.throws(() => approveBrief(deps, brief.id, { ...input, by: " " }), /name/);
  assert.equal(saved.size, 0); assert.equal(agent.jobCount(), 0);

  const done = approveBrief(deps, brief.id, input);
  assert.throws(() => approveBrief(deps, brief.id, input), /already decided/);
  assert.equal(agent.jobCount(), 3);
  const videos = done.projectIds.map((id) => saved.get(id)!);
  assert.deepEqual(videos.map((v) => splitScript(v.scriptDe, v.hookDe).hook), content.hooks.map((h) => h.text));
  assert.ok(videos.every((v) => v.scriptDe.endsWith(content.ctaDe) && v.avatar.heygenAvatarId === "anna"));
  assert.deepEqual(videos.map((v) => v.title), ["Rules beat gut feeling · Hook A", "Rules beat gut feeling · Hook B", "Rules beat gut feeling · Hook C"]);
  // The worker takes them one at a time, without another script review, and the chat list stays clean.
  const first = agent.claim("w")!;
  assert.equal(first.projectId, done.projectIds[0]);
  assert.equal(AgentStore.needsScriptApproval(first), false);
  assert.equal(agent.claim("w2"), undefined);
  assert.equal(agent.sessionSummaries().length, 0);
  assert.equal(first.usedPatternIds?.[0], "hook_type:question"); // what outcome tracking reads
  briefs.close(); agent.close();
});

test("a failed queue leaves the brief undecided", () => {
  const briefs = new BriefStore(":memory:");
  const brief = newBrief(briefs);
  assert.throws(() => approveBrief({ briefs, agent: { enqueueProjects: () => { throw new Error("database is locked"); } }, saveProject: () => {} }, brief.id,
    { content, by: "Mia", format: "voiceover", presenter: null }), /locked/);
  assert.equal(briefs.get(brief.id).status, "review");
  const [voice] = briefProjects({ ...brief, format: "voiceover" });
  assert.equal(voice.videoFormat, "broll_voiceover"); assert.equal(voice.avatar.heygenAvatarId, "");
  briefs.close();
});

test("results: no verdict too early, then the best hook, kept after the ads leave the 30-day window, and the next brief sees it", () => {
  const perf = new PerformanceStore(":memory:"), briefs = new BriefStore(":memory:");
  const made = briefs.add({ ...reply, usedPatternIds: [], learnedFrom: { ads: 0, analysed: 0, briefs: 0 }, format: "presenter", presenter: setup.presenter });
  const ids = ["b1", "b1_hb", "b1_hc"];
  const brief: AdBrief = briefs.save({ ...made, status: "approved", projectIds: ids });
  const opts = { projectIds: ids };
  const name = (id: string) => `B1_Rules_${adCode(id)}`;
  run(perf, "meta:9", "Older ad", days(10), 0.28);
  assert.equal(measureAll(briefs, perf).length, 0);

  run(perf, "meta:1", name("b1"), days(2, 9), 0.25); run(perf, "meta:2", name("b1_hb"), days(2, 9), 0.42); // hook C is never launched
  rescore(perf, opts);
  assert.equal(measureAll(briefs, perf).length, 0);
  assert.match(briefs.get(brief.id).results!.summary, /Not enough data/);
  assert.deepEqual(videoStates(briefs.get(brief.id), perf), ["live", "live", "missing"]);

  run(perf, "meta:1", name("b1"), days(5, 9), 0.25); run(perf, "meta:2", name("b1_hb"), days(5, 9), 0.42); run(perf, "meta:9", "Older ad", days(13), 0.28);
  rescore(perf, opts);
  const ready = measureAll(briefs, perf);
  assert.equal(ready.length, 1);
  assert.equal(ready[0].results!.best, "b1_hb");
  assert.match(ready[0].results!.summary, /^Hook B did best: 3\d\.\d% .* Hook A did worst\.$/);
  assert.deepEqual(videoStates(ready[0], perf), ["measured", "measured", "missing"]);

  // Two months later only other ads have fresh numbers.
  run(perf, "meta:9", "Older ad", ["2027-02-10", "2027-02-11", "2027-02-12"], 0.28);
  rescore(perf, opts);
  measureAll(briefs, perf);
  assert.equal(briefs.get(brief.id).results!.best, "b1_hb");
  const evidence = briefEvidence(perf, briefs.list());
  // Rates are the corrected ones of the Performance page (few views are pulled towards the average), not the raw 42%.
  assert.match((evidence.earlierBriefs[0].hooks[1] as { hookRate?: string }).hookRate ?? "", /^3\d\.\d%$/);
  assert.deepEqual(evidence.earlierBriefs[0].hooks[2], { text: content.hooks[2].text, result: "no verdict yet" });

  briefs.save({ ...briefs.get(brief.id), followedUp: true });
  assert.equal(measureAll(briefs, perf).length, 0);
  perf.close(); briefs.close();
});

function videoStates(brief: AdBrief, perf: PerformanceStore) {
  const ads = new Map<string, Array<{ id: string; name: string }>>();
  for (const a of perf.ads()) if (a.projectId) ads.set(a.projectId, [{ id: a.id, name: a.name }]);
  return briefVideos(brief, { project: () => null, jobs: new Map(), ads }).map((v) => v.state);
}
