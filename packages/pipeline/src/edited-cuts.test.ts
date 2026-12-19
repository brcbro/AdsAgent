import assert from "node:assert/strict";
import test from "node:test";
import { CutEdit, ProjectMetadata, type Cut } from "@ai-ads/core";
import { mergeClientMetadata, renderHasPresenter } from "../../dashboard/src/routes/projects.js";
import {
  canSplit, clampClipIn, cutAt, cutsFromBeats, moveBoundary, removeCut, setClip, setPresenter, splitAt, swapContent,
} from "../../dashboard/web/src/features/studio/cuts.js";
import { editedBeats } from "./edited-cuts.js";
import { buildHookVariants } from "./hook-variants.js";

const cuts: Cut[] = [
  { startMs: 0, endMs: 3000, kind: "talking_head" },
  { startMs: 3000, endMs: 6000, kind: "broll", clip: "E:\\lib\\Trading\\a.mp4", clipInMs: 1000 },
  { startMs: 6000, endMs: 9000, kind: "broll", clip: "E:\\lib\\Trading\\b.mp4", clipInMs: 0 },
];
const edit = { durationMs: 9000, cuts };
const library = [{ file: "E:\\lib\\Trading\\a.mp4" }, { file: "E:\\lib\\Lifestyle\\b.mp4" }];
const yes = () => true;
const valid = (c: Cut[]) => assert.ok(CutEdit.safeParse({ durationMs: 9000, cuts: c }).success, JSON.stringify(c));

test("edited cuts render as they are; a moved clip is found by name, a removed one is named in the error", () => {
  const beats = editedBeats({ edit }, 9040, library, yes)!;
  assert.deepEqual(beats.map((b) => [b.startMs, b.endMs, b.kind, b.clipPath, b.clipInMs]), [
    [0, 3000, "talking_head", undefined, undefined],
    [3000, 6000, "broll", "E:\\lib\\Trading\\a.mp4", 1000],
    [6000, 9040, "broll", "E:\\lib\\Lifestyle\\b.mp4", 0],
  ]);
  assert.throws(() => editedBeats({ edit }, 9000, library.slice(0, 1), yes), /Cut 3 .*b\.mp4/);
  assert.throws(() => editedBeats({ edit }, 9000, library, () => false), /no longer in the Library/);
});

test("edited cuts are dropped when the voice or the format no longer fits them", () => {
  assert.equal(editedBeats({}, 9000, library, yes), undefined);
  assert.equal(editedBeats({ edit }, 9600, library, yes), undefined);
  assert.equal(editedBeats({ edit, videoFormat: "broll_voiceover" }, 9000, library, yes), undefined);
});

test("a cut list with gaps, a missing clip or the wrong end is refused", () => {
  valid(cuts);
  const bad = (c: Cut[]) => assert.equal(CutEdit.safeParse({ durationMs: 9000, cuts: c }).success, false);
  bad([cuts[0], cuts[2]]);
  bad(cuts.slice(0, 2));
  bad([cuts[0], { ...cuts[1], clip: undefined }, cuts[2]]);
});

test("cut tools keep the list valid and the footage in sync", () => {
  const moved = moveBoundary(cuts, 0, 3500);
  valid(moved);
  assert.deepEqual([moved[0].endMs, moved[1].startMs, moved[1].clipInMs], [3500, 3500, 1500]);
  assert.equal(moveBoundary(cuts, 0, 99_999)[0].endMs, 5700, "a cut keeps its shortest length");
  assert.equal(moveBoundary(cuts, 0, 0)[0].endMs, 300);

  const split = splitAt(cuts, 4000);
  valid(split);
  assert.deepEqual([split.length, split[2].startMs, split[2].clipInMs], [4, 4000, 2000]);
  assert.equal(canSplit(cuts, 3100), false);
  assert.equal(splitAt(cuts, 3100), cuts);

  for (const i of [0, 1, 2]) { valid(removeCut(cuts, i)); assert.equal(removeCut(cuts, i).length, 2); }
  assert.equal(removeCut(cuts, 0)[0].clip, cuts[1].clip);
  assert.equal(removeCut([cuts[0]], 0).length, 1);

  const swapped = swapContent(cuts, 0, 1);
  valid(swapped);
  assert.deepEqual([swapped[0].kind, swapped[0].endMs, swapped[1].kind], ["broll", 3000, "talking_head"]);
  valid(setClip(cuts, 0, "x.mp4"));
  assert.equal("clip" in setPresenter(cuts, 1)[1], false);
  assert.equal(cutAt(cuts, 3000), 1);
  assert.equal(cutAt(cuts, 99_999), 2);
  assert.equal(clampClipIn(4000, 5000, 3000), 2000);
  assert.equal(cutsFromBeats([]), null);
});

const project = (over: object = {}) => ProjectMetadata.parse({
  id: "cuts_test", title: "T", scriptDe: "Hook hier. Rest danach.", avatar: { heygenAvatarId: "a" }, status: "done",
  createdAt: "2026-12-17T10:00:00.000Z", updatedAt: "2026-12-17T10:00:00.000Z", ...over,
});

test("null from the editor clears a setting; leaving it out keeps it", () => {
  const saved = project({ edit, brollMinClipMs: 2000 });
  assert.deepEqual(mergeClientMetadata(saved, { title: "Neu" }, saved.id).edit, edit);
  const cleared = mergeClientMetadata(saved, { edit: null, brollMinClipMs: null }, saved.id);
  assert.equal("edit" in cleared || "brollMinClipMs" in cleared, false);
  assert.ok(ProjectMetadata.safeParse(cleared).success);
});

test("hook variants plan their own cuts, and an all-B-roll edit has no presenter", () => {
  const [variant] = buildHookVariants(project({ edit, hookVariants: ["Anderer Hook."] }));
  assert.equal(variant.edit, undefined);
  assert.equal(renderHasPresenter(project({ renderedWith: { edit } })), true);
  assert.equal(renderHasPresenter(project({ renderedWith: { edit: { ...edit, cuts: cuts.slice(1) } } })), false);
});
