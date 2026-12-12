import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHash } from "node:crypto";
import { generateAvatarClip, isPublicHeyGenAvatar, listPrivateAvatars, listPublicAvatars, listVoices, pickEngine } from "./heygen.js";

test("engine choice: newest the look supports, a named preference first, Avatar IV when the look lists none", () => {
  assert.equal(pickEngine(["avatar_iv", "avatar_v", "heygen-avatar-6"]), "avatar_v");
  assert.equal(pickEngine(["avatar_iv", "heygen-avatar-6", "heygen-avatar-6-turbo"]), "heygen-avatar-6");
  assert.equal(pickEngine(["avatar_iii", "avatar_iv"]), "avatar_iv");
  assert.equal(pickEngine(["avatar_iv", "avatar_v"], "avatar_iv"), "avatar_iv");
  // A preference the look does not support falls back to the newest it does.
  assert.equal(pickEngine(["avatar_iv", "heygen-avatar-6"], "avatar_v"), "heygen-avatar-6");
  assert.equal(pickEngine(["something_else"]), undefined);
  assert.equal(pickEngine(undefined), "avatar_iv");
  assert.equal(pickEngine([], "avatar_v"), "avatar_v");
});

test("Avatar V renders with more_blinking when enabled; other engines never get it", async t => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heygen-engine-test-"));
  const out = path.join(dir, "avatar.mp4");
  t.after(() => {
    globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.HEYGEN_API_KEY = "test-key";
  let engines = ["avatar_iv", "avatar_v"]; let body: Record<string, unknown> | undefined;
  globalThis.fetch = async (url, init) => {
    const p = new URL(String(url)).pathname;
    if (p === "/v3/avatars/looks/presenter") return Response.json({ data: { id: "presenter", name: "Presenter", supported_api_engines: engines, default_voice_id: "v" } });
    if (p === "/v3/users/me") return Response.json({ data: { billing_type: "subscription" } });
    if (p === "/v3/videos") { body = JSON.parse(String(init?.body)); return Response.json({ data: { video_id: "vid" } }); }
    if (p === "/v3/videos/vid") return Response.json({ data: { status: "failed", failure_message: "Stop before download" } });
    throw new Error(`Unexpected endpoint: ${p}`);
  };
  await assert.rejects(generateAvatarClip("Hallo.", out, { avatarId: "presenter", engine: "auto", moreBlinking: true }), /Stop before download/);
  assert.deepEqual(body?.engine, { type: "avatar_v", more_blinking: true });
  fs.rmSync(`${out}.heygen.json`, { force: true });
  engines = ["avatar_iv", "heygen-avatar-6"];
  await assert.rejects(generateAvatarClip("Hallo.", out, { avatarId: "presenter", engine: "auto", moreBlinking: true }), /Stop before download/);
  assert.deepEqual(body?.engine, { type: "heygen-avatar-6" });
});

test("a clip saved before engine selection is still reused under the Avatar IV setting", async t => {
  const original = globalThis.fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heygen-legacy-test-"));
  const audio = path.join(dir, "voice.mp3"); const out = path.join(dir, "avatar.mp4");
  fs.writeFileSync(audio, "mock audio"); fs.writeFileSync(out, "finished clip");
  t.after(() => { globalThis.fetch = original; fs.rmSync(dir, { recursive: true, force: true }); });
  // The fingerprint exactly as it was computed before engine selection existed.
  const legacy = createHash("sha256").update(fs.readFileSync(audio))
    .update(JSON.stringify({ avatarId: "presenter", portrait: true, voiceId: undefined, gender: undefined, voiceModel: undefined })).digest("hex");
  fs.writeFileSync(`${out}.heygen.json`, JSON.stringify({ fingerprint: legacy, key: "k", createdAt: "x", videoId: "old",
    body: { engine: { type: "avatar_iv" } }, downloadedAt: "x", durationMs: 3000, bytes: fs.statSync(out).size }));
  globalThis.fetch = async () => { throw new Error("no network call expected"); };
  assert.deepEqual(await generateAvatarClip(audio, out, { avatarId: "presenter", engine: "avatar_iv", moreBlinking: false }),
    { durationMs: 3000, subtitlesPath: undefined, engine: "avatar_iv" });
});

test("v3 catalog follows cursors, maps look IDs, retains public UUIDs and rejects broken pagination", async t => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  t.after(() => { globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key; });
  process.env.HEYGEN_API_KEY = "test-key";
  let calls = 0;
  globalThis.fetch = async url => {
    calls++;
    const parsed = new URL(String(url));
    assert.equal(parsed.pathname, "/v3/avatars/looks"); assert.equal(parsed.searchParams.get("ownership"), "public");
    assert.equal(parsed.searchParams.get("avatar_type"), "studio_avatar");
    return Response.json(parsed.searchParams.has("token")
      ? { data: [{ id: "a", name: "A" }, { id: "b", name: "B" }], has_more: false }
      : { data: [{ id: "a", name: "A" }, { id: "abcdef0123456789abcdef0123456789", name: "Public photo" }], has_more: true, next_token: "page2" });
  };
  const avatars = await listPublicAvatars();
  assert.equal(calls, 2); assert.equal(avatars.length, 3); assert.equal(isPublicHeyGenAvatar(avatars[1]), true);
  globalThis.fetch = async () => Response.json({ data: [], has_more: true });
  await assert.rejects(listPublicAvatars(), /pagination did not advance/);
});

test("v3 multipart upload and idempotent submission persist; a failed video is forgotten so a retry submits a new one", async t => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heygen-v3-test-"));
  const audio = path.join(dir, "voice.mp3"); const out = path.join(dir, "avatar.mp4");
  fs.writeFileSync(audio, "mock audio");
  t.after(() => {
    globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key;
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir())); fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.HEYGEN_API_KEY = "test-key";
  let uploads = 0; let submissions = 0; let polls = 0; const requestKeys: string[] = [];
  globalThis.fetch = async (url, init) => {
    const p = new URL(String(url)).pathname;
    if (p === "/v3/avatars/looks/presenter") return Response.json({ data: { id: "presenter", name: "Presenter", supported_api_engines: ["avatar_iv"] } });
    if (p === "/v3/users/me") return Response.json({ data: { billing_type: "wallet", wallet: { remaining_balance: 15, currency: "usd" } } });
    if (p === "/v3/assets") {
      uploads++; assert.ok(init?.body instanceof FormData); assert.ok(init.body.get("file"));
      return Response.json({ data: { asset_id: "audio-asset" } });
    }
    if (p === "/v3/videos") {
      submissions++; requestKeys.push(new Headers(init?.headers).get("Idempotency-Key")!);
      const body = JSON.parse(String(init?.body));
      assert.equal(body.audio_asset_id, "audio-asset"); assert.equal(body.script, undefined);
      assert.equal(body.avatar_id, "presenter"); assert.equal(body.aspect_ratio, "9:16"); assert.equal(body.resolution, "1080p");
      if (submissions === 1) throw new Error("Connection lost after submit");
      return Response.json({ data: { video_id: "saved-video" } });
    }
    if (p === "/v3/videos/saved-video") { polls++; return Response.json({ data: { status: "failed", error: { message: "Mock render failure" } } }); }
    throw new Error(`Unexpected endpoint: ${p}`);
  };
  await assert.rejects(generateAvatarClip(audio, out, { avatarId: "presenter" }), /Connection lost/);
  // The lost submission is retried with the same key, so HeyGen does not bill twice.
  await assert.rejects(generateAvatarClip(audio, out, { avatarId: "presenter" }), /Mock render failure/);
  assert.equal(uploads, 1); assert.equal(submissions, 2); assert.equal(polls, 1); assert.equal(requestKeys[0], requestKeys[1]);
  let saved = JSON.parse(fs.readFileSync(`${out}.heygen.json`, "utf8"));
  assert.equal(saved.videoId, undefined); assert.equal(saved.submittedAt, undefined); assert.equal(saved.body, undefined);
  assert.notEqual(saved.key, requestKeys[0], "a failed video rotates the idempotency key");
  // The next attempt submits a new video under the new key instead of polling the dead one.
  await assert.rejects(generateAvatarClip(audio, out, { avatarId: "presenter" }), /Mock render failure/);
  assert.equal(submissions, 3); assert.equal(polls, 2); assert.equal(requestKeys[2], saved.key);
  saved = JSON.parse(fs.readFileSync(`${out}.heygen.json`, "utf8")); assert.equal(saved.videoId, undefined);
});

test("a HeyGen poll timeout keeps the video ID so a retry resumes polling, and a downloaded clip is reused offline", async t => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heygen-timeout-test-"));
  const audio = path.join(dir, "voice.mp3"); const out = path.join(dir, "avatar.mp4");
  fs.writeFileSync(audio, "mock audio");
  t.after(() => {
    globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key;
    assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir())); fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.HEYGEN_API_KEY = "test-key";
  let submissions = 0; let polls = 0;
  globalThis.fetch = async (url) => {
    const p = new URL(String(url)).pathname;
    if (p === "/v3/avatars/looks/presenter") return Response.json({ data: { id: "presenter", name: "Presenter", supported_api_engines: ["avatar_iv"] } });
    if (p === "/v3/users/me") return Response.json({ data: { billing_type: "wallet", wallet: { remaining_balance: 15, currency: "usd" } } });
    if (p === "/v3/assets") return Response.json({ data: { asset_id: "audio-asset" } });
    if (p === "/v3/videos") { submissions++; return Response.json({ data: { video_id: "slow-video" } }); }
    if (p === "/v3/videos/slow-video") { polls++; return Response.json({ data: { status: "processing" } }); }
    throw new Error(`Unexpected endpoint: ${p}`);
  };
  const opts = { avatarId: "presenter", pollTimeoutMs: 30, pollIntervalMs: 1 };
  await assert.rejects(generateAvatarClip(audio, out, opts), /timed out/);
  await assert.rejects(generateAvatarClip(audio, out, opts), /timed out/);
  assert.equal(submissions, 1, "a timeout never buys a second video"); assert.ok(polls >= 2);
  const saved = JSON.parse(fs.readFileSync(`${out}.heygen.json`, "utf8"));
  assert.equal(saved.videoId, "slow-video");

  // Once the clip for this exact audio is downloaded, a rerun returns it without any HeyGen request.
  fs.writeFileSync(out, "finished clip");
  fs.writeFileSync(`${out}.heygen.json`, JSON.stringify({ ...saved, status: "completed", downloadedAt: new Date().toISOString(), durationMs: 4200, bytes: fs.statSync(out).size }));
  globalThis.fetch = async () => { throw new Error("no network call expected"); };
  assert.deepEqual(await generateAvatarClip(audio, out, opts), { durationMs: 4200, subtitlesPath: undefined, engine: "avatar_iv" });
  // Another engine setting is a different video and is not reused.
  await assert.rejects(generateAvatarClip(audio, out, { ...opts, engine: "avatar_v" }), /no network call expected/);
  // Different audio (a new TTS take) is a different video and is not reused.
  fs.writeFileSync(audio, "other audio");
  await assert.rejects(generateAvatarClip(audio, out, opts), /no network call expected/);
});

test("own avatars are read without the studio filter and genders are normalised", async t => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  t.after(() => { globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key; });
  process.env.HEYGEN_API_KEY = "test-key";
  globalThis.fetch = async url => {
    const parsed = new URL(String(url));
    assert.equal(parsed.searchParams.get("ownership"), "private");
    assert.equal(parsed.searchParams.has("avatar_type"), false);
    return Response.json({ data: [{ id: "twin", name: "Me", gender: "Woman", avatar_type: "photo_avatar", default_voice_id: "v1" }], has_more: false });
  };
  const [mine] = await listPrivateAvatars();
  assert.equal(mine.ownership, "private"); assert.equal(mine.gender, "female"); assert.equal(mine.default_voice_id, "v1");
});

test("voices follow cursors, keep the type and drop duplicates", async t => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  t.after(() => { globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key; });
  process.env.HEYGEN_API_KEY = "test-key";
  const seen: string[] = [];
  globalThis.fetch = async url => {
    const parsed = new URL(String(url));
    assert.equal(parsed.pathname, "/v3/voices"); assert.equal(parsed.searchParams.get("type"), "public");
    assert.equal(parsed.searchParams.get("language"), "German");
    assert.equal(parsed.searchParams.get("engine"), "elevenlabs");
    seen.push(parsed.searchParams.get("token") ?? "first");
    return Response.json(parsed.searchParams.has("token")
      ? { data: [{ voice_id: "b", name: "B", gender: "male" }, { voice_id: "a", name: "A again" }], has_more: false }
      : { data: [{ voice_id: "a", name: "A", gender: "Female", preview_audio_url: "https://x/a.mp3" }], has_more: true, next_token: "p2" });
  };
  const voices = await listVoices("public", "German");
  assert.deepEqual(seen, ["first", "p2"]);
  assert.deepEqual(voices.map(v => v.voice_id), ["a", "b"]);
  assert.equal(voices[0].gender, "female"); assert.equal(voices[0].type, "public");
});

test("script mode: HeyGen speaks with ElevenLabs V4, in the chosen voice or the avatar's own", async t => {
  const original = globalThis.fetch; const key = process.env.HEYGEN_API_KEY;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "heygen-voice-test-"));
  const out = path.join(dir, "avatar.mp4");
  t.after(() => {
    globalThis.fetch = original; if (key === undefined) delete process.env.HEYGEN_API_KEY; else process.env.HEYGEN_API_KEY = key;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  process.env.HEYGEN_API_KEY = "test-key";
  let body: Record<string, unknown> | undefined;
  globalThis.fetch = async (url, init) => {
    const u = String(url); const p = new URL(u).pathname;
    if (p === "/v3/avatars/looks/presenter") return Response.json({ data: { id: "presenter", name: "Presenter", supported_api_engines: ["avatar_iv"], default_voice_id: "own-voice", group_id: "g1" } });
    if (p === "/v3/users/me") return Response.json({ data: { billing_type: "subscription" } });
    if (p === "/v3/videos") { body = JSON.parse(String(init?.body)); return Response.json({ data: { video_id: "vid" } }); }
    if (p === "/v3/videos/vid") return Response.json({ data: { status: "failed", failure_message: "Stop before download" } });
    throw new Error(`Unexpected endpoint: ${p}`);
  };
  await assert.rejects(generateAvatarClip("Hallo Welt.", out, { avatarId: "presenter", voiceId: "my-voice" }), /Stop before download/);
  assert.equal(body?.script, "Hallo Welt."); assert.equal(body?.voice_id, "my-voice"); assert.equal(body?.audio_asset_id, undefined);
  assert.deepEqual(body?.voice_settings, { engine_settings: { engine_type: "elevenlabs", model: "eleven_v4" } });
  // No voice chosen: the avatar's own voice (shared by all its looks) is used.
  fs.rmSync(`${out}.heygen.json`, { force: true });
  await assert.rejects(generateAvatarClip("Hallo Welt.", out, { avatarId: "presenter" }), /Stop before download/);
  assert.equal(body?.voice_id, "own-voice");
});
