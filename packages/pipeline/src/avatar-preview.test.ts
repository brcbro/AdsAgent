import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { clipIdentity, sameAvatarClip } from "./avatar-preview.js";

test("a saved HeyGen clip is reused only for the same presenter and format", () => {
  const meta = { aspectRatio: "9:16" as const, avatar: { heygenAvatarId: "anna" } };
  assert.equal(sameAvatarClip({ avatarId: "anna", aspectRatio: "9:16" }, meta), true);
  assert.equal(sameAvatarClip({ avatarId: "bojan", aspectRatio: "9:16" }, meta), false, "presenter switched, same script and voice");
  assert.equal(sameAvatarClip({ avatarId: "anna", aspectRatio: "16:9" }, meta), false, "format switched");
  assert.equal(sameAvatarClip({}, meta), true, "very old clips with no record are kept as before");

  // Older heygen-words.json files carry no presenter; the HeyGen checkpoint's request body still does.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "avatar-preview-test-"));
  try {
    const checkpoint = path.join(dir, "main.mp4.heygen.json");
    fs.writeFileSync(checkpoint, JSON.stringify({ body: { avatar_id: "bojan", aspect_ratio: "9:16" } }));
    assert.deepEqual(clipIdentity({}, checkpoint), { avatarId: "bojan", aspectRatio: "9:16" });
    assert.equal(sameAvatarClip(clipIdentity({}, checkpoint), meta), false);
    assert.deepEqual(clipIdentity({ avatarId: "anna", aspectRatio: "9:16" }, checkpoint), { avatarId: "anna", aspectRatio: "9:16" });
    assert.deepEqual(clipIdentity(undefined, path.join(dir, "missing.json")), {});
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
