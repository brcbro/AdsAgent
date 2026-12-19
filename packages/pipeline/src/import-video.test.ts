import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { adDir, overlayFrame } from "@ai-ads/core";
import { mergeClientMetadata } from "../../dashboard/src/routes/projects.js";
import { resolveFfmpegBin } from "./ffmpeg-render.js";
import {
  downloadMetaVideo, importVideo, importedBeats, importedWords, isMetaVideoUrl, nearestAspect, shotsFromScenes,
} from "./import-video.js";
import { probeMediaDurationMs, runMedia } from "./media-exec.js";
import { listRenderVersions } from "./versions.js";

test("a video gets the format closest to its own shape", () => {
  assert.deepEqual([[1080, 1920], [720, 1280], [1080, 1350], [1080, 1080], [1000, 1040], [1920, 1080], [2560, 1080]].map(([w, h]) => nearestAspect(w, h)),
    ["9:16", "9:16", "4:5", "1:1", "1:1", "16:9", "16:9"]);
  assert.deepEqual(overlayFrame("4:5"), { width: 1080, height: 1350 });
});

test("scene changes become cuts without gaps or flashes", () => {
  const beats = shotsFromScenes([5000, 2000, 2100, 8900], 9000);
  assert.deepEqual(beats.map((b) => [b.startMs, b.endMs]), [[0, 2000], [2000, 5000], [5000, 9000]]);
  assert.ok(beats.every((b) => b.kind === "talking_head"));
  assert.equal(shotsFromScenes([], 9000).length, 1);
});

test("videos are only downloaded from Meta, and never without a limit", async (t) => {
  assert.equal(isMetaVideoUrl("https://video-fra3-1.xx.fbcdn.net/v/a.mp4?x=1"), true);
  for (const bad of ["http://video.fbcdn.net/a.mp4", "https://fbcdn.net.evil.com/a.mp4", "https://evilfbcdn.net/a.mp4", "file:///etc/passwd", "x"]) assert.equal(isMetaVideoUrl(bad), false, bad);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dl-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "v");
  const fetchOk = (async () => new Response("12345")) as typeof fetch;
  await downloadMetaVideo("https://video.fbcdn.net/a.mp4", file, fetchOk);
  assert.equal(fs.readFileSync(file, "utf8"), "12345");
  await assert.rejects(downloadMetaVideo("https://video.fbcdn.net/a.mp4", file, fetchOk, 3), /too large/);
  await assert.rejects(downloadMetaVideo("https://example.com/a.mp4", file, fetchOk), /unexpected/);
});

test("import: a silent 4:5 clip becomes a ready project with its own cuts; bad files leave nothing behind", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "imp-"));
  const id = `import_test_${process.pid}`;
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(adDir(id), { recursive: true, force: true }); });
  const clip = path.join(dir, "ad.mp4");
  await runMedia(resolveFfmpegBin(), ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=800x1000:d=2:r=25", "-f", "lavfi", "-i", "color=c=blue:s=800x1000:d=2:r=25",
    "-filter_complex", "[0][1]concat=n=2", "-pix_fmt", "yuv420p", clip], { timeoutMs: 60_000 });

  const meta = await importVideo(clip, "  Sommer Ad ", { from: "meta", adId: "meta:1", name: "Sommer" }, id);
  assert.deepEqual([meta.title, meta.status, meta.aspectRatio, meta.captions?.presetId, meta.music?.enabled, meta.finish?.matchColor], ["Sommer Ad", "done", "4:5", "none", false, false]);
  const ms = await probeMediaDurationMs(path.join(adDir(id), "main.mp4"));
  const beats = importedBeats(id, ms);
  assert.equal(beats.length, 2);
  assert.ok(Math.abs(beats[0].endMs - 2000) < 80, String(beats[0].endMs));
  assert.equal(beats[1].endMs, ms);
  const { stdout } = await runMedia("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", path.join(adDir(id), "main.mp4")], { timeoutMs: 60_000 });
  assert.match(stdout, /h264,800,1000[\s\S]*aac/);
  assert.equal(listRenderVersions(id).length, 1, "the original is kept");
  assert.deepEqual(importedWords(id), []);
  assert.equal((mergeClientMetadata(meta, { imported: null }, id).imported as { adId: string }).adId, "meta:1", "the editor cannot change where it came from");

  process.env.ELEVENLABS_API_KEY ??= "test";
  // Videos transcribed while that was still offered keep their words.
  const words = [{ word: "Hallo", startMs: 0, endMs: 500 }];
  fs.writeFileSync(path.join(adDir(id), "transcript.json"), JSON.stringify({ words }));
  assert.deepEqual(importedWords(id), words);

  fs.writeFileSync(path.join(dir, "bad.mp4"), "not a video");
  await assert.rejects(importVideo(path.join(dir, "bad.mp4"), "x", { from: "file" }, `${id}_bad`), /could not be read as a video/);
  assert.equal(fs.existsSync(adDir(`${id}_bad`)), false);
});
