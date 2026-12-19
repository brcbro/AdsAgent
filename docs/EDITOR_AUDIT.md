# Ad Studio: editor audit

17 December 2026, at commit `4d11718` plus the uncommitted image-fallback changes.

**Question:** what is missing before this is a proper app for editing our ads?

**Answer:** today it is a good ad *generator* with settings. It is not yet an *editor*: you cannot see or change
an individual cut, and "Apply edits" changes things you did not touch. Fix that first, then build a timeline on it.

How each finding was checked: **Tested** = ran the real code or app. **Read** = follows from the code, not run.
Nothing was rendered and no API credits were used. Items already listed in [HANDOVER.md](HANDOVER.md) section 5 are not repeated.

## What already works

- Script to finished video, in two formats, with hook variants.
- Autosave, the last 10 renders kept per project, side-by-side compare, restore, and approval before export.
- B-roll library with 169 categorised clips, search, pin and exclude.
- Meta performance data, with a diagnosis for each ad.
- Type checks pass, and so do all 184 unit tests (97 pipeline, 87 performance). The browser tests were not run.

## 1. Bugs that make editing unreliable (P0)

**Status, 17 December 2026: all four fixed** (not committed yet). Two re-renders of a copy of `brieftest_a`, changing only the
caption style, kept the music start and all seven B-roll shots identical. Tests: `pipeline/src/stable-edits.test.ts`
and `dashboard/e2e/stable-edits.spec.ts`. Still open in 1.4: Poppins exports, and is previewed, as Arial until its font
files are added. The table below describes the state before the fix.

| # | Finding | Evidence | Fix |
|---|---|---|---|
| 1.1 | **"Apply edits" moves the music.** Changing only a caption restarts the track at a new random point. | Tested: in `brieftest_a`, three renders on 12 December with the same track and caption style start at 2.4 s, 15.0 s and 55.8 s. Cause: `production.ts:36` deletes `startOffsetMs` on every render. | Keep the saved start. Pick a new one only when the track changes or the user asks. |
| 1.2 | **"Apply edits" changes the B-roll footage.** The same clips are chosen, but each plays from a different moment. | Tested: two identical runs gave start points 2549/1568/2813/2318 ms, then 2797/32/2914/1748 ms. Cause: `render-state.ts:101` always passes `--semantic-broll`, so the saved cuts are never reused (`produce.ts:255`), and start points are random (`beat-plan.ts:140`). | Reuse `beats.json` unless the script, hook or cut settings changed. Use a fixed seed. |
| 1.3 | **Switching the format can silently remove the presenter.** "Trading Regeln – Testvideo" is in this state now: the player shows a presenter, while the settings say "B-roll + voiceover, no presenter". Apply edits would replace the presenter with B-roll, with no warning. | Read: `savedSourceClip` falls back to the avatar clip for its voice, and `noPresenter` starts B-roll at 0 s. Older versions stay restorable. | Warn when a switch drops the presenter. Mark the preview as out of date when settings no longer match the render. |
| 1.4 | **Captions do not export as previewed**, although the panel says the final render uses the same font and colours. | Tested on all 47 presets: 18 of the 19 with a separate highlight colour lose it. Poppins, Impact, Arial Black and Helvetica Neue all become Arial. `karaoke-white` and `capcut-orange` export identically. The live preview always groups 5 words, whatever the preset says. | Use one caption renderer for preview and export, and ship the font files with the app. |

## 2. What an editor needs and the app lacks (P1)

**Status, 17 December 2026 (not committed yet):**

- **2.1 done for cuts.** Edited cuts are saved with the project (`edit`, see `core/src/cuts.ts`) and rendered exactly as edited
  (`pipeline/src/edited-cuts.ts`). Overlays have their own list (2.6).
- **2.2 started.** The cut strip under the player can move a cut point, split, remove, swap with the next cut, change the clip
  and choose where it starts. Still missing: separate tracks, zoom, and dragging a shot to another place.
- **2.3 done.** The player shows cuts, captions and music live. Not shown: film grain, colour matching and music ducking.
- **2.5 done for text.** Captions tab, **Caption text**: correct, shorten or remove a line (`captionText`, see
  `core/src/captionLines.ts`). Corrections pass the same claim check as the script. The timing of a line cannot be moved yet.
- **2.6 done.** Overlays tab: text, logo, button and end card, placed by dragging, with a shared brand kit (`data/brand/`,
  not in Git). One picture is drawn per overlay and used by both the player and the renderer
  (`pipeline/src/overlay-image.ts`, timing in `core/src/overlayModel.ts`). Emoji are single-coloured, and an end card
  covers the last seconds of the voice; it cannot run on after it yet.
- **2.4 done.** Undo and redo cover every project setting, until the project is closed.

The table below describes the state before this work.

| # | Missing | Today | Proposal |
|---|---|---|---|
| 2.1 | **A saved edit list** | Cuts are recalculated on each render. | Store the cuts, captions, overlays and audio as the project's own editable document. Everything below depends on this. |
| 2.2 | **A timeline** | None. `GET /api/projects/:id/beats` returns the cuts, but no screen uses it. | Tracks for presenter, B-roll, captions, overlays and music. Trim, split, move, swap a clip, choose its start point. |
| 2.3 | **Instant preview** | A full render is needed to see B-roll or music changes. The live preview shows only the presenter and captions. | Play the edit list in the browser. `packages/remotion` already has a composition, but the dashboard does not use it. |
| 2.4 | **Undo and redo** | None. Autosave makes a mistake permanent within 0.8 s; only scripts have a history. | Undo stack on the edit list, with Ctrl+Z and Ctrl+Shift+Z. |
| 2.5 | **Caption text editing** | Words come from the voice timing. A wrong word or number cannot be corrected. | Edit the text and timing of each caption, separately from the spoken script. |
| 2.6 | **Text, logo, CTA and end card** | None in the app. A CTA button renderer exists, but only behind the `--cta` command-line flag, with fixed text. | Overlay track plus a brand kit: logo, colours, fonts, CTA text. |
| 2.7 | **Audio control** | Music volume and ducking only. | Choose the music section, fades, sound effects, a volume level per clip. |
| 2.8 | **More formats** | 9:16 and 16:9. | Add 4:5 and 1:1, with framing set per format. |

## 3. Working on our real ads (P1)

**Status, 17 December 2026 (not committed yet):**

- **3.1 done.** New video → A finished video. The footage becomes the project's source, split at its own cuts
  (`pipeline/src/import-video.ts`). Captions need a transcript (ElevenLabs, paid, always asks first; not yet run against the real service).
- **3.2 done.** Performance → an ad → Edit this ad. The video is read from the ad account's library, which needs only `ads_read`.
- **2.8 done.** 4:5 and 1:1 are available for every project.
- **3.3 done for imported ads.** Script tab → Try a new hook: the opening of another imported ad or a new clip, then this ad
  from where its old hook ends, as a new project (`pipeline/src/sequence.ts`). The new hook's loudness is matched to the ad
  (within ±12 dB). Tested with Hook A's opening on Hook B's body: the hook matches the real Hook A ad frame for frame.
- **Length done.** Script tab → Length: an imported ad plays a list of parts (shorten, cut out the middle, reorder, add a clip),
  joined with picture and sound together on Apply edits.
- **Still missing:** a new hook made by a HeyGen presenter or voice, and a new hook for videos made in the app (they use the
  older "Create hook variants", which renders the whole script again).

The Performance page shows 11 Meta ads, made with real creators ("Creator 2 Hook + Voice Over/B-Roll"). None of them
is linked to a project, and no ad can be opened in the Studio unless it was made here.

| # | Missing | Today | Proposal |
|---|---|---|---|
| 3.1 | **Import a finished ad or creator footage** | Projects start from a script. Uploads go only to the B-roll and music libraries. | "New project from video": upload, transcribe, detect the cuts, open on the timeline. |
| 3.2 | **Open a Meta ad in the Studio** | `fetchCreativeVideoUrl` in `meta.ts` can get an ad's video, but nothing calls it. | "Edit this ad" on the Performance page. Needs video read permission on the Meta token. |
| 3.3 | **Remix a winner** | "Write a brief like this" starts a new AI video. | Keep the winning body; swap the hook, CTA or captions. |
| 3.4 | **Campaigns and folders** | One flat list that mixes real ads with test projects. | Group by client, campaign and batch, with bulk render and export. |

## 4. Making it an app for a team (P2)

| # | Finding | Proposal |
|---|---|---|
| 4.1 | It runs only on this computer, with no logins (`security.ts` accepts local requests only). | Decide whether others need access. If so: hosting, accounts, and a share link for review. |
| 4.2 | One render at a time. While one runs, every other project is blocked. | A render queue that accepts several jobs and shows their order. |
| 4.3 | Editing is locked while a video renders. | Render a snapshot, so editing can continue. |
| 4.4 | Output goes to a folder named "16th June" unless `VIDEO_SESSION` is set. | Name folders by campaign or date. |
| 4.5 | Review is one comment box with hand-typed timestamps. | Comments pinned to a moment on the timeline. |

## 5. Setup to check

- **ElevenLabs:** `video_1793856336038` failed because its voice (`UAS5i40GxtrU4p2NE3Ag`) is disabled. Check `ELEVENLABS_VOICE_ID`.
- **HeyGen:** `test_2026_10_11` failed with "insufficient API credits". Check the current balance.
- **Performance data ends on 15 October 2026**, although the last Meta sync was five days ago. Either no ads have run since, or the connection covers the wrong account.

## Suggested order

1. **Trustworthy edits:** 1.1 to 1.4. Small changes to existing code, and each can be covered by a test.
2. **Edit list, undo and instant preview:** 2.1, 2.3, 2.4. The foundation.
3. **Timeline:** 2.2 and 2.5, starting with swapping a clip, trimming, and moving a cut.
4. **Brand and formats:** 2.6, 2.7, 2.8.
5. **Our real ads:** 3.1 to 3.4. Move this ahead of step 4 if editing existing creator ads matters more than making new ones.
6. **Team use:** section 4, depending on the answer to 4.1.
