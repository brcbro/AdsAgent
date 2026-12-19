import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CAPTION_PRESETS, FONTS_DIR, FONT_FACES, ProjectMetadata, captionExport, getCaptionPreset, type Beat } from "@ai-ads/core";
import { mergeClientMetadata, renderHasPresenter } from "../../dashboard/src/routes/projects.js";
import { assignSemanticBroll, type BrollCatalogEntry } from "./broll-match.js";
import { buildAss } from "./ffmpeg-render.js";
import { cutSettings, planSettings, readSavedBeats } from "./produce.js";

const NOW = "2026-12-17T10:00:00.000Z";
function project(over: Record<string, unknown> = {}): ProjectMetadata {
  return ProjectMetadata.parse({
    id: "stable_test", title: "T", scriptDe: "Hook hier. Rest danach.", introMs: 3000, avatarUntil: "hook", aspectRatio: "9:16",
    avatar: { heygenAvatarId: "a" }, music: { file: "data/music/a.mp3", volume: 0.2, startOffsetMs: 12000 },
    status: "done", createdAt: NOW, updatedAt: NOW, ...over,
  });
}

test("the music start survives an edit and is dropped only with the track", () => {
  const saved = project();
  const merge = (music: object) => mergeClientMetadata(saved, { music }, saved.id).music as { startOffsetMs?: number };
  assert.equal(merge({ ...saved.music, volume: 0.5 }).startOffsetMs, 12000);
  assert.equal(merge({ ...saved.music, file: "data/music/b.mp3" }).startOffsetMs, undefined);
  assert.equal(merge({ ...saved.music, startOffsetMs: undefined }).startOffsetMs, undefined, "Pick another part clears it");
});

test("clients cannot overwrite what the video was rendered with", () => {
  const merged = mergeClientMetadata(project({ renderedWith: { introMs: 3000 } }), { renderedWith: { introMs: 1 } }, "stable_test");
  assert.deepEqual(merged.renderedWith, { introMs: 3000 });
});

test("planning the same video twice picks the same clips at the same moments", () => {
  const catalog = Array.from({ length: 6 }, (_, i) => ({ file: `c${i}.mp4`, name: `c${i}`, category: "Trading", tags: [] })) as unknown as BrollCatalogEntry[];
  const beats: Beat[] = [{ startMs: 0, endMs: 2000, kind: "talking_head" }, { startMs: 2000, endMs: 4000, kind: "broll", clipInMs: 5 }, { startMs: 4000, endMs: 6000, kind: "broll", clipInMs: 9 }];
  const plan = (random: number) => assignSemanticBroll(beats.map((b) => (b.clipInMs ? { ...b, clipInMs: random } : b)), undefined, "eins zwei drei vier", "ad", 6000, { catalog });
  assert.deepEqual(plan(5), plan(2900));
});

test("saved cuts are kept for caption and music edits, and planned again when they no longer fit", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "beats-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clip = path.join(dir, "clip.mp4");
  fs.writeFileSync(clip, "x");
  const file = path.join(dir, "beats.json");
  const meta = project();
  const beats = [{ startMs: 0, endMs: 3000, kind: "talking_head" }, { startMs: 3000, endMs: 9000, kind: "broll", clipPath: clip, clipInMs: 700, query: "Rest" }];
  const write = (over: object = {}) => fs.writeFileSync(file, JSON.stringify({ scriptDe: meta.scriptDe, hookDe: "", cut: cutSettings(meta), plan: planSettings(meta, true), beats, ...over }));
  const read = (over: Record<string, unknown> = {}, ms = 9000) => readSavedBeats(file, project(over), ms, true);

  write();
  assert.deepEqual(read(), beats);
  assert.deepEqual(read({ captions: { presetId: "meta-bold" }, music: { file: "data/music/b.mp3" } }), beats);
  assert.equal(read({ brollPinned: ["x.mp4"] }), undefined);
  assert.equal(read({ brollExcluded: [clip] }), undefined);
  assert.equal(read({ videoFormat: "broll_voiceover" }), undefined);
  assert.equal(read({ creativeStrategy: { concept: "Neu" } }), undefined);
  assert.equal(read({ scriptDe: "Anders." }), undefined);
  assert.equal(read({ brollCutMs: 3500 }), undefined);
  assert.equal(read({}, 9600), undefined, "a new voice has other timings");

  // Saved before the plan was recorded: compared with the newest version's settings.
  write({ plan: undefined });
  assert.equal(read(), undefined, "nothing to compare with");
  fs.mkdirSync(path.join(dir, "versions"));
  fs.writeFileSync(path.join(dir, "versions", "v_1790000000000.mp4"), "x");
  fs.writeFileSync(path.join(dir, "versions", "index.json"), JSON.stringify([{ id: "v_1790000000000", file: "v_1790000000000.mp4", settings: { introMs: 3000, avatarUntil: "hook", fullAvatar: false } }]));
  assert.deepEqual(read(), beats);
  assert.equal(read({ brollPinned: ["x.mp4"] }), undefined);

  write();
  fs.rmSync(clip);
  assert.equal(read(), undefined, "a missing clip cannot be rendered");
});

test("renderHasPresenter reads the format the video was rendered with", () => {
  assert.equal(renderHasPresenter(project({ videoFormat: "broll_voiceover", renderedWith: { videoFormat: "avatar_broll" } })), true);
  assert.equal(renderHasPresenter(project({ renderedWith: { videoFormat: "broll_voiceover" } })), false);
  assert.equal(renderHasPresenter(project({ status: "draft" })), undefined);
});

const words = "Eins zwei drei vier fünf sechs".split(" ").map((word, i) => ({ word, startMs: i * 400, endMs: i * 400 + 300 }));

test("word styles export their signature colour", () => {
  const color = (id: string) => captionExport(getCaptionPreset(id)).color;
  assert.equal(color("karaoke-yellow"), "#FFEB3B");
  assert.equal(color("capcut-orange"), "#FF6B35");
  assert.equal(color("gold-luxury"), "#FFD700");
  assert.match(buildAss(words, getCaptionPreset("capcut-orange"), 1920), /Style: Pop,Archivo Black,48,&H00356BFF,/);
});

test("phrase styles group words as designed and highlight the spoken word without gaps", () => {
  const ass = buildAss(words, getCaptionPreset("meta-highlight"), 1920);
  const events = ass.split("\n").filter((l) => l.startsWith("Dialogue: 1"));
  assert.equal(events.length, 6);
  assert.match(events[0], /0:00:00\.00,0:00:00\.40,Pop,.*\{\\c&H0066E5FF&\}Eins\{\\c&H00FFFFFF&\} zwei/);
  assert.equal(ass.split("\n").filter((l) => l.startsWith("Dialogue: 0") && l.includes(",Box,")).length, 2);
  const two = buildAss(words, getCaptionPreset("two-word-pop"), 1920);
  assert.ok(!/drei/.test(two.split("\n").find((l) => l.startsWith("Dialogue:"))!));
});

test("every preset produces a valid style line", () => {
  for (const p of CAPTION_PRESETS) {
    const ass = buildAss(words, p, 1920);
    assert.ok(!/undefined|NaN/.test(ass), p.id);
    for (const line of ass.split("\n").filter((l) => l.startsWith("Style:"))) assert.equal(line.split(",").length, 23, p.id);
  }
});

test("every typeface ships with the app, with its licence", () => {
  const files = fs.readdirSync(FONTS_DIR);
  for (const [name, face] of Object.entries(FONT_FACES)) {
    const file = face.family.replace(/\s/g, "");
    assert.ok(files.some((f) => f.startsWith(`${file}-`) && f.endsWith(".ttf")), `${name} → ${face.family}`);
    assert.ok(files.includes(`OFL-${file.toLowerCase()}.txt`), `${face.family} licence`);
  }
  for (const p of CAPTION_PRESETS) assert.ok(Object.values(FONT_FACES).some((f) => f.family === captionExport(p).family), p.id);
  assert.equal(captionExport(getCaptionPreset("poppins-bold-italic-pop")).family, "Poppins");
});
