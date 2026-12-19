import assert from "node:assert/strict";
import test from "node:test";
import { ProjectMetadata, captionLines, getCaptionPreset, retextLine, voiceKey, type CaptionWord } from "@ai-ads/core";
import { correctedCaptions } from "./caption-text.js";
import { buildAss } from "./ffmpeg-render.js";
import { buildHookVariants } from "./hook-variants.js";

const words: CaptionWord[] = "Das sind fünf und zwanzig Euro im Monat für dich".split(" ").map((word, i) => ({ word, startMs: i * 400, endMs: i * 400 + 400 }));
const text = (w: CaptionWord[]) => w.map((x) => x.word).join(" ");
const rows = (w: CaptionWord[], n = 5) => captionLines(w, n).map((l) => text(w.slice(l.from, l.to)));
function ordered(w: CaptionWord[]) {
  w.forEach((x, i) => { assert.ok(x.endMs >= x.startMs, text(w)); if (i) assert.ok(x.startMs >= w[i - 1].endMs, text(w)); });
}

test("a corrected word keeps its timing", () => {
  const next = retextLine(words, 0, 5, "Das sind fünf oder zwanzig");
  assert.deepEqual(next[3], { word: "oder", startMs: 1200, endMs: 1600 });
  assert.equal(retextLine(words, 0, 5, " Das  sind fünf und zwanzig "), words, "nothing changed");
});

test("merging words keeps the line's time and leaves the other lines alone", () => {
  const next = retextLine(words, 0, 5, "Das sind 25");
  assert.deepEqual(rows(next), ["Das sind 25", "Euro im Monat für dich"]);
  assert.deepEqual([next[1].startMs, next[2].startMs, next[2].endMs, next[3].startMs], [400, 800, 2000, 2000]);
  ordered(next);
});

test("adding words anywhere stays in order", () => {
  for (const line of ["Das sind genau fünf und zwanzig", "Ja, das sind fünf und zwanzig", "Das sind fünf und zwanzig volle", "Ganz neu"]) {
    const next = retextLine(words, 0, 5, line);
    assert.equal(text(next.slice(0, next.length - 5)), line);
    assert.equal(next[0].startMs, 0);
    assert.equal(next[next.length - 6].endMs, 2000);
    ordered(next);
  }
});

test("clearing a line removes it; the next keeps its place", () => {
  assert.deepEqual(rows(retextLine(words, 0, 5, "  ")), ["Euro im Monat für dich"]);
  assert.deepEqual(rows(retextLine(words, 5, 10, "")), ["Das sind fünf und zwanzig"]);
  assert.deepEqual(retextLine(words.slice(0, 5), 0, 5, ""), []);
});

test("the export shows the corrected lines", () => {
  const ass = buildAss(retextLine(words, 0, 5, "Das sind 25"), getCaptionPreset("meta-clean"), 1920);
  assert.deepEqual(ass.split("\n").filter((l) => l.startsWith("Dialogue:")).map((l) => l.split(",,0,0,0,,")[1]), ["Das sind 25", "Euro im Monat für dich"]);
});

test("corrections count only for their own voice, and pass the claim check", () => {
  const next = retextLine(words, 0, 5, "Das sind 25");
  const captionText = { voice: voiceKey(words), words: next };
  assert.deepEqual(correctedCaptions({ captionText }, words), next);
  assert.equal(correctedCaptions({}, words), undefined);
  assert.equal(correctedCaptions({ captionText }, words.map((w) => ({ ...w, endMs: w.endMs + 30 }))), undefined);
  assert.throws(() => correctedCaptions({ captionText: { ...captionText, words: retextLine(words, 0, 5, "Das ist garantiert") } }, words), /^Error: Caption text: .*garantiert/);
});

test("hook variants start without corrections", () => {
  const parent = ProjectMetadata.parse({
    id: "cap_test", title: "T", scriptDe: "Hook hier. Rest danach.", avatar: { heygenAvatarId: "a" }, hookVariants: ["Anders."],
    captionText: { voice: voiceKey(words), words }, createdAt: "2026-12-17T10:00:00.000Z", updatedAt: "2026-12-17T10:00:00.000Z",
  });
  assert.equal(buildHookVariants(parent)[0].captionText, undefined);
});
