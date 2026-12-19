import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ProjectMetadata, REPO_ROOT, adDir, customTrackFileName, getCaptionPreset, listCustomMusicTracks, parseCustomTrackName,
  savedSourceClip, strategyText, voiceoverClipPath,
} from "@ai-ads/core";
import { buildHookVariants, projectHooks, splitScript, variantId } from "./hook-variants.js";
import { assignSemanticBroll, limitToCategories, pickClip, type BrollCatalogEntry } from "./broll-match.js";
import { planBeatsForAd } from "./beat-plan.js";
import { buildAss, cssColorToAss, type FfmpegCaptionStyle } from "./ffmpeg-render.js";

const NOW = "2026-12-07T10:00:00.000Z";

function project(over: Partial<ProjectMetadata> = {}): ProjectMetadata {
  return ProjectMetadata.parse({
    id: "video_1", title: "Praxis Spot", status: "done", createdAt: NOW, updatedAt: NOW, outputFile: "x.mp4",
    scriptDe: "Kennst du das? Du hast nie Zeit für dich. In unserer Praxis nehmen wir uns Zeit. Buch jetzt deinen Termin.",
    avatar: { heygenAvatarId: "av1", name: "Anna" },
    music: { enabled: true, file: "data/music/a.mp3", volume: 0.2, startOffsetMs: 12000 },
    captions: { presetId: "editorial-serif" },
    creativeStrategy: { concept: "Calm family health", tone: "warm", brollCategories: ["Health", "Family"] },
    videoFormat: "broll_voiceover",
    ...over,
  });
}

// ── P1: hooks ────────────────────────────────────────────────────────────────

test("splitScript: the saved hook wins, otherwise the first sentence", () => {
  const script = "Kennst du das? Du hast nie Zeit für dich. Buch jetzt.";
  assert.deepEqual(splitScript(script), { hook: "Kennst du das?", body: "Du hast nie Zeit für dich. Buch jetzt." });
  assert.deepEqual(splitScript(script, "Kennst du das? Du hast nie Zeit für dich."), { hook: "Kennst du das? Du hast nie Zeit für dich.", body: "Buch jetzt." });
  // A stale hook (script edited since) falls back to the first sentence.
  assert.equal(splitScript(script, "Ganz anderer Hook.").hook, "Kennst du das?");
  // "z.B." does not end the hook.
  assert.equal(splitScript("Zum Beispiel z.B. Yoga hilft. Rest.").hook, "Zum Beispiel z.B. Yoga hilft.");
});

test("hook variants: one project per extra hook, same body and settings, own script and hook", () => {
  const parent = project({ hookVariants: ["Wann warst du zuletzt beim Arzt?", "  ", "Gesund bleiben ist kein Luxus."] });
  assert.deepEqual(projectHooks(parent), ["Kennst du das?", "Wann warst du zuletzt beim Arzt?", "Gesund bleiben ist kein Luxus."]);
  const variants = buildHookVariants(parent, () => null, NOW);
  assert.equal(variants.length, 2);
  const [b, c] = variants;
  assert.equal(b.id, "video_1_hb");
  assert.equal(c.id, variantId("video_1", 2));
  assert.equal(b.scriptDe, "Wann warst du zuletzt beim Arzt? Du hast nie Zeit für dich. In unserer Praxis nehmen wir uns Zeit. Buch jetzt deinen Termin.");
  assert.equal(b.hookDe, "Wann warst du zuletzt beim Arzt?");
  assert.ok(c.scriptDe.endsWith("Buch jetzt deinen Termin.") && c.scriptDe.startsWith("Gesund bleiben ist kein Luxus. Du hast"));
  for (const v of variants) {
    assert.equal(v.variantOf, "video_1");
    assert.equal(v.status, "draft");
    assert.equal(v.outputFile, undefined);
    assert.equal(v.hookVariants, undefined);
    assert.equal(v.videoFormat, "broll_voiceover");
    assert.deepEqual(v.creativeStrategy, parent.creativeStrategy);
    assert.equal(v.captions?.presetId, "editorial-serif");
    assert.equal(v.avatar.heygenAvatarId, "av1");
    // A fresh music start point per video; the track and volume stay.
    assert.equal(v.music?.startOffsetMs, undefined);
    assert.equal(v.music?.file, "data/music/a.mp3");
  }
  assert.equal(b.title, "Praxis Spot · Hook B");
  assert.equal(c.variantLabel, "Hook C");
  // The parent itself is not modified.
  assert.equal(parent.music?.startOffsetMs, 12000);
});

test("hook variants keep an existing variant's creation date and need a body", () => {
  const parent = project({ hookVariants: ["Neuer Hook."] });
  const [v] = buildHookVariants(parent, (id) => (id === "video_1_hb" ? { createdAt: "2026-01-01T00:00:00.000Z" } as ProjectMetadata : null), NOW);
  assert.equal(v.createdAt, "2026-01-01T00:00:00.000Z");
  assert.throws(() => buildHookVariants(project({ scriptDe: "Nur ein Hook.", hookVariants: ["Zweiter."] })), /no body/);
  assert.equal(buildHookVariants(project()).length, 0);
});

// ── P1: creative strategy → B-roll ───────────────────────────────────────────

const library: BrollCatalogEntry[] = [
  { file: "/Trading/chart.mp4", name: "chart.mp4", preview: "", category: "Trading", tags: ["chart", "screen"] },
  { file: "/Lifestyle/yacht.mp4", name: "yacht.mp4", preview: "", category: "Lifestyle", tags: ["yacht", "luxury"] },
  { file: "/Health/doctor.mp4", name: "doctor.mp4", preview: "", category: "Health", tags: ["doctor", "clinic"], description: "A doctor talks calmly with a patient" },
  { file: "/Family/dinner.mp4", name: "dinner.mp4", preview: "", category: "Family", tags: ["family", "dinner"] },
  { file: "/Office/desk.mp4", name: "desk.mp4", preview: "", category: "Office", tags: ["office", "desk"] },
];

test("the strategy biases neutral sentences toward the concept (German or English)", () => {
  const neutral = "Starte heute und nimm dir Zeit";
  // Without a strategy, generic words pull toward Lifestyle / Deep Work.
  assert.notEqual(pickClip(neutral, library, new Set(), "ad", 0)?.category, "Health");
  for (let i = 0; i < 20; i++) {
    const en = pickClip(neutral, library, new Set(), `ad_${i}`, i, { text: "A clinic for busy parents who neglect their health" });
    assert.ok(en && ["Health", "Family"].includes(en.category), `English strategy picked ${en?.category}`);
    const de = pickClip(neutral, library, new Set(), `ad_${i}`, i, { text: "Gesundheit für Familien im Alltag" });
    assert.ok(de && ["Health", "Family"].includes(de.category), `German strategy picked ${de?.category}`);
  }
});

test("strategy categories keep off-topic footage out; an empty category falls back to the whole library", () => {
  const limited = limitToCategories(library, ["Health", "Family"]);
  assert.deepEqual(limited.map((c) => c.category).sort(), ["Family", "Health"]);
  const logs: string[] = [];
  assert.equal(limitToCategories(library, ["Daily Life"], (m) => logs.push(m)).length, library.length);
  assert.match(logs[0], /No B-roll clips in Daily Life/);

  const beats = [0, 1, 2, 3].map((i) => ({ startMs: i * 2000, endMs: (i + 1) * 2000, kind: "broll" as const }));
  const script = "Trading Charts und Aktien. Luxus Yacht und Freiheit. Mehr Trading. Noch mehr Börse.";
  const out = assignSemanticBroll(beats, undefined, script, "ad_health", 8000, {
    catalog: library, strategy: { categories: ["Health", "Family"] }, pinned: ["/Office/desk.mp4"],
  });
  const cats = out.map((b) => library.find((c) => c.file === b.clipPath)?.category);
  // Trading words in the script still never bring trading footage; the pinned office clip is the one exception.
  assert.ok(!cats.includes("Trading") && !cats.includes("Lifestyle"), cats.join(","));
  assert.ok(cats.includes("Office"));
});

test("hook variants get the same body B-roll and clip start points as their original", () => {
  const big: BrollCatalogEntry[] = Array.from({ length: 12 }, (_, i) => ({
    file: `/Health/clip${i}.mp4`, name: `clip${i}.mp4`, preview: "", category: "Health", tags: [],
  }));
  const body = "Du hast nie Zeit für dich und deine Gesundheit. In unserer Praxis nehmen wir uns Zeit. Buch jetzt deinen Termin.".split(" ");
  // Same body, spoken after hooks of different length.
  const render = (adId: string, hookMs: number) => {
    const words = body.map((word, i) => ({ word, startMs: hookMs + i * 400, endMs: hookMs + i * 400 + 380 }));
    const end = hookMs + body.length * 400;
    const beats = [{ startMs: 0, endMs: hookMs, kind: "talking_head" as const }];
    for (let t = hookMs; t < end; t += 1800) beats.push({ startMs: t, endMs: Math.min(t + 1800, end), kind: "broll" as const } as never);
    return assignSemanticBroll(beats, words, body.join(" "), adId, end, { catalog: big, seed: "video_1" })
      .filter((b) => b.kind === "broll").map((b) => `${b.clipPath}@${b.clipInMs}`);
  };
  const original = render("video_1", 2000);
  assert.deepEqual(render("video_1_hb", 3400), original);
  assert.deepEqual(render("video_1_hc", 1500), original);
});

test("clip descriptions from the vision pass count toward the match", () => {
  const twins: BrollCatalogEntry[] = [
    { file: "/Health/a.mp4", name: "a.mp4", preview: "", category: "Health", tags: [] },
    { file: "/Health/b.mp4", name: "b.mp4", preview: "", category: "Health", tags: [], description: "A patient stretches with a physiotherapist" },
  ];
  assert.equal(pickClip("Der Patient lernt neue Übungen", twins, new Set(), "ad", 0)?.file, "/Health/b.mp4");
});

test("strategyText joins concept, client and audience", () => {
  assert.equal(strategyText({ concept: " Ruhe ", client: "Praxis Weber", audience: "" }), "Ruhe. Praxis Weber");
  assert.equal(strategyText(undefined), "");
});

// ── P2: B-roll + voiceover ───────────────────────────────────────────────────

test("no-presenter beat plan: B-roll from 0 ms, no talking head, no zero-length beat", () => {
  const id = `_test_voiceover_${process.pid}`;
  const statePath = path.join(REPO_ROOT, "data", "broll-state.json");
  const state = fs.existsSync(statePath) ? fs.readFileSync(statePath) : undefined;
  fs.mkdirSync(adDir(id), { recursive: true });
  try {
    const beats = planBeatsForAd({ id: "main", role: "body", scriptDe: "Eins zwei drei.", durationMs: 9000, beats: [] }, 6000, id,
      { noPresenter: true, brollCutMs: 2000 });
    assert.ok(beats.length > 0);
    assert.equal(beats[0].startMs, 0);
    assert.ok(beats.every((b) => b.kind === "broll" && b.endMs > b.startMs), JSON.stringify(beats));
    assert.equal(beats.at(-1)!.endMs, 9000);
  } finally {
    fs.rmSync(adDir(id), { recursive: true, force: true });
    if (state) fs.writeFileSync(statePath, state);
  }
});

test("a voiceover project reuses its voiceover source, an avatar project never does", () => {
  const id = `_test_source_${process.pid}`;
  fs.mkdirSync(adDir(id), { recursive: true });
  try {
    fs.writeFileSync(voiceoverClipPath(id), "x");
    assert.equal(savedSourceClip(id, "broll_voiceover"), voiceoverClipPath(id));
    assert.equal(savedSourceClip(id, "avatar_broll"), undefined);
    assert.equal(savedSourceClip(id, undefined), undefined);
  } finally {
    fs.rmSync(adDir(id), { recursive: true, force: true });
  }
});

// ── P3: music styles ─────────────────────────────────────────────────────────

test("user tracks carry their style in the file name and read back", () => {
  const name = customTrackFileName("premium", "Morning Light: Ä/Ö", "Studio Nord", "MP3");
  assert.equal(name, "premium--Morning Light A O--Studio Nord.mp3");
  assert.deepEqual(parseCustomTrackName(name), { mood: "premium", title: "Morning Light A O", artist: "Studio Nord" });
  assert.equal(parseCustomTrackName("01-funk-abnormal.mp3"), null);
  assert.equal(parseCustomTrackName("jazz--Title.mp3"), null);
  assert.equal(parseCustomTrackName("corporate--Title.txt"), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "music-"));
  try {
    for (const f of ["wellness--Breathe.mp3", "corporate--Forward--Acme.m4a", "02-metamorphosis.mp3", "notes.txt"]) fs.writeFileSync(path.join(dir, f), "x");
    const tracks = listCustomMusicTracks(dir);
    assert.deepEqual(tracks.map((t) => [t.mood, t.title, t.artist, t.file]), [
      ["corporate", "Forward", "Acme", "data/music/corporate--Forward--Acme.m4a"],
      ["wellness", "Breathe", "", "data/music/wellness--Breathe.mp3"],
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── P3: premium captions export as previewed ─────────────────────────────────

function styleOf(id: string): FfmpegCaptionStyle {
  const p = getCaptionPreset(id);
  return { ...p, look: p.look, uppercase: false };
}
const words = "Ruhe für dich und deine Familie jeden Tag".split(" ").map((word, i) => ({ word, startMs: i * 400, endMs: i * 400 + 350 }));

test("premium captions: serif font, box, spacing, phrase length and fades reach the ASS file", () => {
  const serif = buildAss(words, styleOf("editorial-serif"), 1920);
  assert.match(serif, /Style: Pop,Georgia,38,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0\.4,0,1,0,1,2,/);
  assert.equal((serif.match(/^Dialogue:/gm) ?? []).length, 2); // 8 words, 5 per phrase
  assert.match(serif, /\{\\fad\(140,140\)\}Ruhe für dich und deine/);

  const italic = buildAss(words, styleOf("serif-italic-lower"), 1920);
  assert.match(italic, /Style: Pop,Georgia,34,[^,]+,[^,]+,[^,]+,[^,]+,0,-1,/);

  const box = buildAss(words, styleOf("soft-box"), 1920);
  // BorderStyle 3 draws the outline colour as a 55%-opaque box.
  assert.match(box, /Style: Pop,Arial,33,&H00FFFFFF,&H000000FF,&H730C0C0C,&H80000000,0,0,0,0,100,100,0\.7,0,3,11,0,2,/);
});

test("social presets export their own box, weight and spacing, without fades", () => {
  const social = buildAss(words, styleOf("meta-clean"), 1920);
  assert.match(social, /Style: Pop,Arial,32,&H00FFFFFF,&H000000FF,&H47000000,&H80000000,-1,0,0,0,100,100,0\.6,0,3,10,0,2,48,48,346,1/);
  assert.ok(!social.includes("\\fad"));
  assert.equal((social.match(/^Dialogue:/gm) ?? []).length, 2);
});

test("CSS colours convert to ASS colours with inverted alpha", () => {
  assert.equal(cssColorToAss("rgba(16,34,66,0.82)"), "&H2E422210");
  assert.equal(cssColorToAss("#FF8800"), "&H000088FF");
  assert.equal(cssColorToAss("transparent"), undefined);
});
