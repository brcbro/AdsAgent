import assert from "node:assert/strict";
import test from "node:test";
import { endsSentence, hookEnd, hookEndMs, parseSilenceDetect, proportionalWords, validHookText, wordsFromSrt } from "./timing.js";

const SRT = `1
00:00:00,000 --> 00:00:01,800
Trading braucht klare Regeln.

2
00:00:02,000 --> 00:00:05,000
Plane dein Risiko, bevor du handelst.
`;

test("SRT cues give exact spans; words inside a cue are spread by length", () => {
  const words = wordsFromSrt(SRT);
  assert.deepEqual(words.map((w) => w.word), ["Trading", "braucht", "klare", "Regeln.", "Plane", "dein", "Risiko,", "bevor", "du", "handelst."]);
  assert.equal(words[0].startMs, 0);
  assert.equal(words[3].endMs, 1800);
  assert.equal(words[4].startMs, 2000);
  assert.equal(words.at(-1)!.endMs, 5000);
  for (let i = 1; i < words.length; i++) assert.ok(words[i].startMs >= words[i - 1].startMs);
});

test("SRT parsing tolerates CRLF and markup, and clamps to the clip length", () => {
  const words = wordsFromSrt(SRT.replace(/\n/g, "\r\n").replace("Plane", "<i>Plane</i>"), 4000);
  assert.equal(words[4].word, "Plane");
  assert.ok(words.every((w) => w.endMs <= 4000));
  assert.deepEqual(wordsFromSrt("not a subtitle file"), []);
});

test("hook hands over in the real pause, not at the estimated word time", () => {
  // Real clip: hook speech stops at 3.79 s, body resumes at 4.11 s; the estimate says 4.2 s.
  const words = [{ word: "einfach.", startMs: 3500, endMs: 4046 }];
  const pauses = [{ startMs: 1919, endMs: 2144 }, { startMs: 3792, endMs: 4112 }];
  assert.equal(hookEndMs(words, 26000, 6000, pauses), 3952);
  // The comma pause earlier in the hook is too far from the estimate to be picked.
  assert.equal(hookEndMs(words, 26000, 6000, [{ startMs: 1919, endMs: 2144 }]), 4196);
  // Breath-length gaps are ignored; no pauses at all keeps the estimate.
  assert.equal(hookEndMs(words, 26000, 6000, [{ startMs: 4100, endMs: 4200 }]), 4196);
  assert.equal(hookEndMs(words, 26000, 6000, []), 4196);
});

test("silencedetect output becomes pauses", () => {
  const log = `[silencedetect @ 0x1] silence_start: 0
[silencedetect @ 0x1] silence_end: 0.124083 | silence_duration: 0.124083
[silencedetect @ 0x1] silence_start: 3.791937
[silencedetect @ 0x1] silence_end: 4.112021 | silence_duration: 0.320083`;
  assert.deepEqual(parseSilenceDetect(log), [{ startMs: 0, endMs: 124 }, { startMs: 3792, endMs: 4112 }]);
});

test("hook ends with the first sentence and leaves room for B-roll", () => {
  const words = wordsFromSrt(SRT);
  assert.equal(hookEndMs(words, 5000, 6000), 1950);
  // No sentence end: the fixed length is used, clamped so B-roll still gets 1.5 s.
  assert.equal(hookEndMs(proportionalWords("ohne Punkt am Ende", 20000), 20000, 6000), 6000);
  assert.equal(hookEndMs(undefined, 5000, 9000), 3500);
  // A long hook is honoured; only the last 1.5 s are kept for B-roll.
  assert.equal(hookEndMs([{ word: "Lang.", startMs: 0, endMs: 14000 }], 30000, 6000), 14150);
  assert.equal(hookEndMs([{ word: "Lang.", startMs: 0, endMs: 29000 }], 30000, 6000), 28500);
});

test("abbreviations and ordinals do not end the hook", () => {
  assert.equal(endsSentence("z.B.", "Trading"), false);
  assert.equal(endsSentence("ca.", "5"), false);
  assert.equal(endsSentence("Dr.", "Müller"), false);
  assert.equal(endsSentence("3.", "Mai"), false);
  assert.equal(endsSentence("3.", "Platz"), true);
  assert.equal(endsSentence("usw.", "dann"), false);
  assert.equal(endsSentence("usw.", "Dann"), true);
  assert.equal(endsSentence("einfach.", "Ich"), true);
  assert.equal(endsSentence("verpasst?", "dann"), true);
  assert.equal(endsSentence("Hallo", "Welt."), false);
  const words = wordsFromSrt("1\n00:00:00,000 --> 00:00:05,000\nMit z.B. Trading startest du heute. Danach geht es weiter.\n");
  assert.equal(words.find((w, k) => endsSentence(w.word, words[k + 1]?.word))?.word, "heute.");
});

test("an explicit hook text decides where the hook ends, even with two sentences", () => {
  const words = wordsFromSrt("1\n00:00:00,000 --> 00:00:06,000\nHast du Angst? Dann lies weiter. Der Rest kommt jetzt.\n");
  const hook = "Hast du Angst? Dann lies weiter.";
  assert.equal(validHookText("Hast du Angst?  Dann lies weiter. Der Rest kommt jetzt.", hook), hook);
  assert.equal(validHookText("Ganz anderes Skript.", hook), undefined);
  const first = hookEnd(words, 30000, 6000);
  const explicit = hookEnd(words, 30000, 6000, undefined, hook);
  assert.equal(explicit.from, "hook text");
  assert.ok(explicit.ms > first.ms + 500, "the explicit hook runs past its first sentence");
  // A hook text that no longer matches the words falls back to the first sentence.
  assert.equal(hookEnd(words, 30000, 6000, undefined, "Ganz anders hier.").from, "first sentence");
  assert.equal(hookEnd(words, 30000, 6000, [{ startMs: 3000, endMs: 3600 }]).snapped, false);
});

test("the hook's end is found when TTS expands words (KI → K I, 20% → 20 Prozent)", () => {
  const script = "Kennst du das? KI handelt schneller als du. Dann lernst du, mit Regeln zu handeln.";
  const hook = validHookText(script, "Kennst du das? KI handelt schneller als du.");
  // ElevenLabs times the spoken form: "K I" is two words, so the written token count is off by one.
  const spokenWords = proportionalWords("Kennst du das? K I handelt schneller als du. Dann lernst du, mit Regeln zu handeln.", 9000);
  const end = hookEnd(spokenWords, 9000, 6000, [], hook);
  assert.equal(end.from, "hook text");
  assert.equal(end.ms, spokenWords[8].endMs + 150, "cut after the second sentence's 'du.', not at 'als' or the first 'du'");
  // Written-form timings (HeyGen subtitles, estimates) still resolve to the same word.
  const writtenWords = proportionalWords(script, 9000);
  assert.equal(hookEnd(writtenWords, 9000, 6000, [], hook).ms, writtenWords[7].endMs + 150);
  // Percent expansion: "20%" is spoken as "20 Prozent".
  const pct = "Nur 20% halten durch. Der Rest gibt auf.";
  const pctWords = proportionalWords("Nur 20 Prozent halten durch. Der Rest gibt auf.", 6000);
  assert.equal(hookEnd(pctWords, 6000, 4000, [], validHookText(pct, "Nur 20% halten durch.")).ms, pctWords[4].endMs + 150);
});
