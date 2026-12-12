import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { exportBaseName, isApproved, type Beat } from "@ai-ads/core";
import { enforceMinBroll } from "./beat-plan.js";
import { colorMatchFilter, grainFilter, parseSignalStats } from "./ffmpeg-render.js";
import { generateAvatarClip } from "./heygen.js";
import { avatarAllowed } from "./avatar-catalog.js";
import { cutSettings } from "./produce.js";

const broll = (startMs: number, endMs: number): Beat => ({ startMs, endMs, kind: "broll", clipPath: `c${startMs}.mp4` });
const head = (startMs: number, endMs: number): Beat => ({ startMs, endMs, kind: "talking_head" });

test("T8: no B-roll shot under the minimum, total length unchanged, nothing changes without a minimum", () => {
  const beats = [head(0, 3000), broll(3000, 4000), broll(4000, 7000), broll(7000, 7800)];
  assert.deepEqual(enforceMinBroll(beats, undefined), beats);
  const out = enforceMinBroll(beats, 2500);
  // The 1 s shot after the presenter joins the next one; the 0.8 s tail joins the one before.
  assert.deepEqual(out.map((b) => [b.kind, b.startMs, b.endMs]), [["talking_head", 0, 3000], ["broll", 3000, 7800]]);
  assert.ok(out.filter((b) => b.kind === "broll").every((b) => b.endMs - b.startMs >= 2500));
  // A lone short B-roll shot between two presenter shots stays (there is nothing to join it to).
  assert.equal(enforceMinBroll([head(0, 2000), broll(2000, 2500), head(2500, 5000)], 2000).length, 3);
});

test("T8: the cut settings recorded with the beats include the minimum only when set", () => {
  const before = process.env.BROLL_MIN_CLIP_MS;
  try {
    delete process.env.BROLL_MIN_CLIP_MS;
    assert.deepEqual(cutSettings({}), {});
    assert.deepEqual(cutSettings({ brollCutMs: 2500 }), { cutMs: 2500 });
    process.env.BROLL_MIN_CLIP_MS = "3000";
    assert.deepEqual(cutSettings({}), { minMs: 3000 });
    assert.deepEqual(cutSettings({ brollMinClipMs: 2000 }), { minMs: 2000 });
  } finally { if (before === undefined) delete process.env.BROLL_MIN_CLIP_MS; else process.env.BROLL_MIN_CLIP_MS = before; }
});

test("T6: colour match moves half-way within limits; grain off at 0", () => {
  const stats = parseSignalStats("lavfi.signalstats.YAVG=160\nlavfi.signalstats.UAVG=126\nlavfi.signalstats.VAVG=126\nlavfi.signalstats.SATAVG=60\n"
    + "lavfi.signalstats.YAVG=170\nlavfi.signalstats.UAVG=126\nlavfi.signalstats.VAVG=126\nlavfi.signalstats.SATAVG=60\n");
  assert.deepEqual(stats, { y: 165, u: 126, v: 126, sat: 60 });
  assert.equal(colorMatchFilter(stats!, stats!), "");
  const f = colorMatchFilter({ y: 180, u: 120, v: 140, sat: 40 }, { y: 100, u: 140, v: 120, sat: 80 });
  // Brightness change is capped at 20 levels, saturation at ×1.25, tint at ±6.
  assert.match(f, /eq=brightness=-0\.0784:saturation=1\.250/);
  assert.match(f, /lutyuv=u='clip\(val\+6,16,240\)':v='clip\(val-6,16,240\)'/);
  assert.equal(grainFilter(0), "");
  assert.equal(grainFilter(6), "noise=alls=6:allf=t+u");
});

test("T10: export names are Concept_H1, _H2 … for hook sets and the concept alone otherwise", () => {
  const parent = { id: "video_1", title: "Trading Kurs", conceptName: "Concept 1 · Ärger", hookVariants: ["Zweiter Hook"] };
  assert.equal(exportBaseName(parent), "Concept_1_Arger_H1"); // accents are dropped
  assert.equal(exportBaseName({ id: "video_1_hb", title: "Trading Kurs · Hook B", variantLabel: "Hook B" }, parent), "Concept_1_Arger_H2");
  assert.equal(exportBaseName({ id: "x", title: "Mein Video" }), "Mein_Video");
});

test("T11: an approval counts only for the render it was given for", () => {
  const approval = { state: "approved" as const, by: "Jonas", at: "t", renderAt: "r1" };
  assert.equal(isApproved({ status: "done", renderedAt: "r1", approval }), true);
  assert.equal(isApproved({ status: "done", renderedAt: "r2", approval }), false, "a new render needs a new approval");
  assert.equal(isApproved({ status: "rendering", renderedAt: "r1", approval }), false);
  assert.equal(isApproved({ status: "done", renderedAt: "r1", approval: { ...approval, state: "changes_requested" } }), false);
});

test("T3: own avatars are never restricted; stock looks only when shortlisted", () => {
  assert.equal(avatarAllowed("any", "public", { avatarIds: [] }), true, "no shortlist, no restriction");
  assert.equal(avatarAllowed("a", "public", { avatarIds: ["a"] }), true);
  assert.equal(avatarAllowed("b", "public", { avatarIds: ["a"] }), false);
  assert.equal(avatarAllowed("b", "private", { avatarIds: ["a"] }), true);
});

test("T5: motion prompt on Avatar V and Avatar 6 (with expressiveness), skipped on Avatar IV", async (t) => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heygen-motion-test-"));
  const out = path.join(dir, "avatar.mp4");
  t.after(() => {
    globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.HEYGEN_API_KEY = "test-key";
  let engines: string[] = []; let body: Record<string, any> | undefined;
  globalThis.fetch = async (url, init) => {
    const p = new URL(String(url)).pathname;
    if (p === "/v3/avatars/looks/presenter") return Response.json({ data: { id: "presenter", name: "P", supported_api_engines: engines, default_voice_id: "v" } });
    if (p === "/v3/users/me") return Response.json({ data: { billing_type: "subscription" } });
    if (p === "/v3/videos") { body = JSON.parse(String(init?.body)); return Response.json({ data: { video_id: "vid" } }); }
    if (p === "/v3/videos/vid") return Response.json({ data: { status: "failed", failure_message: "Stop" } });
    throw new Error(`Unexpected endpoint: ${p}`);
  };
  const run = async (list: string[]) => {
    engines = list; fs.rmSync(`${out}.heygen.json`, { force: true });
    await assert.rejects(generateAvatarClip("Hallo.", out, { avatarId: "presenter", engine: "auto", motionPreset: "calm" }), /Stop/);
  };
  await run(["avatar_iv", "avatar_v"]);
  assert.match(body?.motion_prompt, /relaxed posture/); assert.deepEqual(body?.engine, { type: "avatar_v" });
  await run(["avatar_iv", "heygen-avatar-6"]);
  assert.match(body?.motion_prompt, /relaxed posture/); assert.deepEqual(body?.engine, { type: "heygen-avatar-6", motion_expressiveness: "less" });
  await run(["avatar_iv"]);
  assert.equal(body?.motion_prompt, undefined); assert.deepEqual(body?.engine, { type: "avatar_iv" });
  await assert.rejects(generateAvatarClip("Hallo.", out, { avatarId: "presenter", motionPreset: "wild" }), /Unknown motion preset/);
});

test("T11: approved exports never overwrite another project's file, and asking for changes takes the file back out", async () => {
  const { publishApproved, withdrawApproved, approvedExportName } = await import("./approved-exports.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "approved-test-"));
  try {
    const render = path.join(dir, "render.mp4"); fs.writeFileSync(render, "video");
    const out = path.join(dir, "approved");
    assert.equal(path.basename(publishApproved("a", render, "New_Video", out)), "New_Video.mp4");
    // Another project with the same title gets its own file.
    assert.equal(path.basename(publishApproved("b", render, "New_Video", out)), "New_Video_b.mp4");
    // Re-approving under a new concept name replaces this project's old file.
    publishApproved("a", render, "Concept1", out);
    assert.equal(fs.existsSync(path.join(out, "New_Video.mp4")), false);
    assert.equal(approvedExportName("a", out), "Concept1");
    withdrawApproved("a", out);
    assert.equal(fs.existsSync(path.join(out, "Concept1.mp4")), false);
    assert.equal(fs.existsSync(path.join(out, "New_Video_b.mp4")), true, "other projects keep their files");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
