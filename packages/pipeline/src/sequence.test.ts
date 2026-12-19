import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ProjectMetadata, adDir } from "@ai-ads/core";
import { resolveFfmpegBin } from "./ffmpeg-render.js";
import { importVideo, importedWords } from "./import-video.js";
import { probeMediaDurationMs, runMedia } from "./media-exec.js";
import { addClip, joinPieces, normalizePieces, originalFile, pieceStarts, piecesWords, suggestHookEnd } from "./sequence.js";

const words = (list: Array<[string, number, number]>) => list.map(([word, startMs, endMs]) => ({ word, startMs, endMs }));

test("pieces are kept inside their sources; the whole original counts as none", () => {
  const len = (s: string) => (s === "self" ? 10_000 : 4000);
  assert.equal(normalizePieces([{ source: "self", inMs: 0, outMs: 10_000 }], len), undefined);
  assert.equal(normalizePieces(undefined, len), undefined);
  assert.deepEqual(normalizePieces([{ source: "clip:a", inMs: 1000, outMs: 9000 }, { source: "self", inMs: 2000, outMs: 2100 }, { source: "self", inMs: 5000, outMs: 20_000 }], len),
    [{ source: "clip:a", inMs: 1000, outMs: 4000 }, { source: "self", inMs: 5000, outMs: 10_000 }]);
  assert.throws(() => normalizePieces([{ source: "self", inMs: 0, outMs: 100 }], len), /shorter than 0.3 s/);
  assert.deepEqual(pieceStarts([{ source: "clip:a", inMs: 1000, outMs: 4000 }, { source: "self", inMs: 5000, outMs: 10_000 }]), [0, 3000]);
});

test("words move with their piece; words cut in half are left out", () => {
  const own = words([["Alt", 0, 400], ["Hook.", 400, 900], ["Der", 3000, 3300], ["Körper", 3300, 3900]]);
  const hook = words([["Neuer", 100, 500], ["Hook!", 500, 1000], ["Rest", 1200, 1600]]);
  const joined = piecesWords([{ source: "clip:h", inMs: 0, outMs: 1100 }, { source: "self", inMs: 2900, outMs: 4000 }], (s) => (s === "self" ? own : hook));
  assert.deepEqual(joined, words([["Neuer", 100, 500], ["Hook!", 500, 1000], ["Der", 1200, 1500], ["Körper", 1500, 2100]]));
});

test("joining: a quiet new hook and a cut-out middle, with picture, sound and words in place; back to the original", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "seq-"));
  const id = `seq_test_${process.pid}`;
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(adDir(id), { recursive: true, force: true }); });
  const make = async (file: string, color: string, size: string, seconds: number, volume: number) =>
    runMedia(resolveFfmpegBin(), ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=${size}:d=${seconds}:r=25`, "-f", "lavfi", "-i", `sine=f=440:d=${seconds}`,
      "-af", `volume=${volume}`, "-pix_fmt", "yuv420p", "-shortest", file], { timeoutMs: 60_000 });
  await make(path.join(dir, "ad.mp4"), "red", "720x1280", 6, 0.5);
  await make(path.join(dir, "hook.mp4"), "blue", "1080x1080", 3, 0.15); // about 10 dB quieter
  const meta = await importVideo(path.join(dir, "ad.mp4"), "Ad", { from: "file" }, id);
  fs.writeFileSync(path.join(adDir(id), "transcript.json"), JSON.stringify({ words: words([["Körper", 4000, 4500]]) }));
  const clip = await addClip(id, path.join(dir, "hook.mp4"), "hook");

  const level = async (file: string, from: number, to: number) => {
    const { stderr } = await runMedia(resolveFfmpegBin(), ["-hide_banner", "-ss", String(from), "-t", String(to - from), "-i", file, "-af", "volumedetect", "-f", "null", "-"], { timeoutMs: 60_000 });
    return Number(stderr.match(/mean_volume: (-?[\d.]+)/)![1]);
  };
  const color = async (file: string, at: number) => {
    const { stdout } = await runMedia(resolveFfmpegBin(), ["-v", "error", "-ss", String(at), "-i", file, "-frames:v", "1", "-vf", "scale=1:1,format=rgb24", "-f", "rawvideo", "-"], { timeoutMs: 60_000 });
    return stdout;
  };
  const sequence = [{ source: clip.source, inMs: 0, outMs: 2000 }, { source: "self", inMs: 1000, outMs: 2000 }, { source: "self", inMs: 3500, outMs: 6000 }];
  const joinedMeta = ProjectMetadata.parse({ ...meta, sequence });
  assert.equal(await joinPieces(joinedMeta), true);
  assert.equal(await joinPieces(joinedMeta), false, "nothing changed, nothing joined");
  const main = path.join(adDir(id), "main.mp4");
  assert.ok(Math.abs(await probeMediaDurationMs(main) - 5500) < 80);
  const { stdout } = await runMedia("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", main], { timeoutMs: 60_000 });
  assert.equal(stdout.trim(), "720,1280", "the new hook fills the ad's own frame");
  assert.notEqual(await color(main, 1), await color(main, 4), "hook first, then the ad");
  assert.ok(Math.abs(await level(main, 0.2, 1.8) - await level(main, 3.2, 5.3)) < 1.5, "the quiet hook is brought to the ad's loudness");
  assert.deepEqual(importedWords(id), words([["Körper", 3500, 4000]]));
  assert.ok(fs.existsSync(path.join(adDir(id), "original.mp4")));

  assert.equal(await joinPieces({ id, sequence: undefined }), true);
  assert.ok(Math.abs(await probeMediaDurationMs(main) - 6000) < 80);
  assert.deepEqual(importedWords(id), words([["Körper", 4000, 4500]]));
  assert.equal(originalFile(id), path.join(adDir(id), "original.mp4"));

  await assert.rejects(joinPieces(ProjectMetadata.parse({ ...meta, sequence: [{ source: "clip:gone", inMs: 0, outMs: 1000 }] })), /missing/);
  const hookEnd = await suggestHookEnd(main, words([["Eins", 0, 500], ["zwei.", 500, 2200], ["drei", 2400, 2800]]), [], 6000);
  assert.deepEqual(hookEnd.from, "sentence");
  assert.ok(Math.abs(hookEnd.ms - 2320) < 400, String(hookEnd.ms));
});
