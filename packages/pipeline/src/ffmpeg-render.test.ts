import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Beat } from "@ai-ads/core";
import { buildFfmpegOutputArgs, clampBrollToClipLengths, clampClipInMs } from "./ffmpeg-render.js";
import { applyOutputSpeed, stagedName } from "./render-ad.js";
import { ffmpegTimeoutMs, runMedia } from "./media-exec.js";

test("a B-roll start is clamped so the whole beat fits inside the clip", () => {
  // 4 s clip, 1.8 s beat: starting at 3 s would leave only 1 s of footage.
  assert.equal(clampClipInMs(3000, 4000, 1800), 2200);
  assert.equal(clampClipInMs(1000, 4000, 1800), 1000, "a start that fits is kept");
  assert.equal(clampClipInMs(2500, 1500, 1800), 0, "a clip shorter than the beat starts at 0");
  assert.equal(clampClipInMs(undefined, 4000, 1800), 0);
  assert.equal(clampClipInMs(3000, undefined, 1800), 3000, "unknown length leaves the start as it is");
});

test("beats are clamped per clip length, probing each clip once", async () => {
  const probed: string[] = [];
  const lengths: Record<string, number> = { "short.mp4": 2000, "long.mp4": 60_000 };
  const beats: Beat[] = [
    { kind: "talking_head", startMs: 0, endMs: 3000 },
    { kind: "broll", startMs: 3000, endMs: 4800, clipPath: "short.mp4", clipInMs: 1500 },
    { kind: "broll", startMs: 4800, endMs: 6600, clipPath: "long.mp4", clipInMs: 2500 },
    { kind: "broll", startMs: 6600, endMs: 8400, clipPath: "short.mp4", clipInMs: 900 },
    { kind: "broll", startMs: 8400, endMs: 9000, clipPath: "broken.mp4", clipInMs: 700 },
  ];
  const out = await clampBrollToClipLengths(beats, async (file) => {
    probed.push(file);
    if (!(file in lengths)) throw new Error("unreadable");
    return lengths[file];
  });
  assert.deepEqual(out.map((b) => b.clipInMs), [undefined, 200, 2500, 200, 700]);
  assert.deepEqual(probed, ["short.mp4", "long.mp4", "broken.mp4"]);
  assert.equal(beats[1].clipInMs, 1500, "the input beats are not mutated");
});

test("a muted avatar without music maps the video and puts -an before the output file", () => {
  const silent = buildFfmpegOutputArgs({ filterScript: "f.txt", muteAvatar: true, durSec: 12, outFile: "out.mp4" });
  assert.deepEqual(silent.slice(silent.indexOf("-map"), silent.indexOf("-map") + 2), ["-map", "[vout]"]);
  assert.equal(silent.filter((a) => a === "-map").length, 1);
  assert.ok(!silent.includes("0:a?") && !silent.includes("[aout]") && !silent.includes("-c:a"));
  assert.ok(silent.indexOf("-an") >= 0 && silent.indexOf("-an") < silent.indexOf("out.mp4"));
  assert.equal(silent.at(-1), "out.mp4");

  const withMusic = buildFfmpegOutputArgs({ filterScript: "f.txt", muteAvatar: true, musicPath: "m.mp3", durSec: 12, outFile: "out.mp4" });
  assert.deepEqual(withMusic.filter((_, i) => withMusic[i - 1] === "-map"), ["[vout]", "[aout]"]);
  assert.ok(!withMusic.includes("-an"));
  const voiced = buildFfmpegOutputArgs({ filterScript: "f.txt", muteAvatar: false, durSec: 12, outFile: "out.mp4" });
  assert.deepEqual(voiced.filter((_, i) => voiced[i - 1] === "-map"), ["[vout]", "[aout]"]);
});

test("staged B-roll names keep clips with the same file name in different folders apart", () => {
  const a = stagedName(path.join("clips", "Trading", "a.mp4"));
  const b = stagedName(path.join("clips", "Lifestyle", "a.mp4"));
  assert.notEqual(a, b);
  assert.ok(a.endsWith("_a.mp4") && b.endsWith("_a.mp4"));
  assert.equal(stagedName(path.join("clips", "Trading", "a.mp4")), a, "stable across renders");
});

test("a hung media process is killed with a clear error; encode timeouts scale with length", async () => {
  await assert.rejects(runMedia(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { timeoutMs: 300 }), /timed out after \d+s and was stopped/);
  assert.equal(ffmpegTimeoutMs(), 20 * 60_000);
  assert.equal(ffmpegTimeoutMs(60 * 60_000), 30 * 60 * 60_000);
});

test("a failed audio probe stops the speed change instead of exporting a silent video", async () => {
  const missing = path.join(os.tmpdir(), `no-such-render-${process.pid}.mp4`);
  await assert.rejects(applyOutputSpeed(missing, 1.2), /Could not read the audio streams/);
});
