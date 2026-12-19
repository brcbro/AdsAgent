# Ad Studio – handover (December 2026 brief)

Draft for the handover with Jonas on 30 December. **Before 28 December,** fill in the parts marked _TODO_: the
chosen defaults and the real costs. No passwords or API keys in this file or in Slack.

## 1. Accounts and access

| Service | Used for | Where the key lives | Owner |
|---|---|---|---|
| HeyGen (API v3) | Presenter video (avatar + lip sync), HeyGen voices | `.env` → `HEYGEN_API_KEY` | _TODO_ |
| ElevenLabs | Voiceover format, "ElevenLabs audio" voice option, voice clones | `.env` → `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | _TODO_ |
| Anthropic / OpenRouter | Script writing | `.env` → `ANTHROPIC_API_KEY` or `OPENROUTER_API_KEY` | _TODO_ |
| Meta Marketing API | **Read-only** ad performance (Performance page). Ad Studio never uploads or publishes to Meta | Dashboard → Performance → Manage connections | _TODO_ |

## 2. How to render a video

1. `pnpm dashboard`, then open **Videos**.
2. **New video**. The three steps in the middle of the screen lead you through it.
3. **Script**: write or paste the text. To test several hooks, add them under **Test other hooks**, then **Create all … hook videos**.
4. **Presenter**: choose **With a presenter** (says the hook on screen, then B-roll) or **Voice only** (ElevenLabs over B-roll the whole way). Only shortlisted stock presenters can be chosen; your own avatars (digital twins) always can.
5. **Create video** (uses HeyGen credits). After that, **Update video** re-renders captions, music and B-roll without buying a new presenter clip.
6. **Review & download**: enter your name and click **Approve and download**, or **Ask for changes** with a comment (*timestamp · what's off*).
7. Only an approved video can be downloaded. The file is named `<Concept>_H1_<code>.mp4`, `<Concept>_H2_<code>.mp4` … (keep the name when uploading to Meta: the code links the results back) (set **More → File name**). Approved files are also copied to `video/approved/`.

A new render (or restoring an older version) always needs a new approval.

## 3. Settings

Every setting can be changed per project in the editor. A value left on "Default" follows `.env`. With nothing set in `.env`, a render comes out exactly as it did before the December changes.

| What | In the editor | `.env` default | Chosen value (T7 round 2) |
|---|---|---|---|
| Avatar engine | Presenter → More options → Presenter quality | `HEYGEN_ENGINE=auto` (Avatar V → Avatar 6 → Avatar IV, per look) | _TODO_ |
| Blinking (Avatar V) | Presenter → More options → More natural blinking | `HEYGEN_MORE_BLINKING` | _TODO_ |
| Gestures / expression | Presenter → More options → Gestures & expression (Calm, Friendly explainer, Light emphasis) | `HEYGEN_MOTION_PRESET` | _TODO_ |
| Voice | Avatar picker (HeyGen voice), or Presenter → More options → Voice from → ElevenLabs + voice ID | `ELEVENLABS_VOICE_ID`, `HEYGEN_VOICE_MODEL` | _TODO_ |
| Pronunciation (brand names) | — | `ELEVENLABS_PRONUNCIATION_DICTIONARY_ID` | _TODO_ |
| Film grain | More → Picture finishing | `LOOK_GRAIN` (0–20) | _TODO_ |
| Colour match to B-roll | More → Picture finishing | `LOOK_MATCH_COLOR` | _TODO_ |
| Medium close-up crop | Presenter → More options → Close-up | — (per project, 1.15–1.3) | _TODO_ |
| Shortest B-roll shot | B-roll → Shortest shot | `BROLL_MIN_CLIP_MS` | _TODO_ (Jonas) |
| Approved presenters | Avatar picker → HeyGen library → Edit shortlist | `data/avatar-shortlist.json` | _TODO_ (IDs) |

To find stock looks that render on Avatar V, run `pnpm avatars` (refreshes the catalog), then `pnpm avatars --avatar-v`. This writes `data/avatar-v-candidates.csv`.

To reproduce the "before" baseline (T1), set `HEYGEN_ENGINE=avatar_iv` and leave every other setting above unset. Clips rendered earlier are then reused without buying them again.

## 4. Creator digital twin (T12)

Run these steps once the footage is ready. Footage needs: 15–600 s (about 2 minutes), mp4, 1080p, one person facing the camera, at most 200 MB.

```
pnpm twin create  "Andre" path/to/training.mp4
pnpm twin consent "Andre"            # send the link to Andre (valid 24 h)
pnpm twin status  "Andre" --wait     # until training "completed" and consent "accepted"
pnpm twin voice   "Andre" sample1.mp3 sample2.mp3   # optional: ElevenLabs voice clone
```

Then run **Settings → Refresh avatars**, pick the twin under **My avatars**, and render on Avatar V. Progress is saved in `data/twins/`.

## 5. Known issues and limits

- **Engine and gesture changes need a new presenter clip.** Changing them takes effect only on **Create video**; **Update video** keeps the existing clip.
- **Not yet verified with a real HeyGen render:**
  - the `motion_prompt` placement (taken from HeyGen's examples);
  - Avatar V with your own audio file. If it fails, choose Avatar 6.
- **The twin CLI is untested.** It follows HeyGen's docs and has not been run against real footage.
- **Hook variants render the whole script once per hook.** Rendering the body once and joining it to each hook would save HeyGen credits, but it is not built (it risks an audible seam at the join).
- **The two video formats can sound different.** Voiceover videos use ElevenLabs (`ELEVENLABS_VOICE_ID`). Avatar videos use the presenter's HeyGen voice unless "ElevenLabs audio" is chosen.
- **The approval is not a login.** There are no user accounts: the reviewer types their name. The plain preview link (`/api/video/...`) still plays unapproved renders; only Download/Export is gated.
- **Only `video/approved/` is safe to send to Meta.** Every render, approved or not, also lands in `video/final/` and `video/<session>/`. Two projects with the same concept name get separate files (the second gets its project ID appended), and "Request changes" takes a project's file back out of `video/approved/`.
- **The presenter crop cuts from the centre.** At 1.3× on 9:16 it trims headroom as well as the sides; check the framing on a real render before setting a default.
- **Image finishing needs the ffmpeg renderer.** It applies only there, which is what the dashboard uses.

## 6. Monthly costs

| Tool | Plan | Approx. per month | Approx. per video |
|---|---|---|---|
| HeyGen | _TODO_ | _TODO_ | _TODO_ |
| ElevenLabs | _TODO_ | _TODO_ | _TODO_ |
| Anthropic / OpenRouter | _TODO_ | _TODO_ | _TODO_ |

## 7. Brief status

| Task | Status in code |
|---|---|
| T2 Newest engine | Done. Engine per look, setting per project and in `.env` |
| T3 Shortlist | Done. Edit in the picker; enforced on render. Needs Jonas' 3–5 picks |
| T4 German voice | Done. HeyGen voice, or ElevenLabs audio with your own voice ID and a pronunciation dictionary. Needs Jonas' choice |
| T5 Gestures | Done. 3 presets; not yet checked on a real render |
| T6 Image finishing | Done. Grain, colour match, crop; off until defaults are chosen |
| T8 Cut speed | Done. Shortest shot per project and in `.env`. Needs Jonas' value |
| T9 B-roll + voiceover | Done |
| T10 Several hooks | Done. Exports named `<Concept>_H1…`; body is not rendered once (see known issues) |
| T11 Approval | Done (P2: Ad Studio does not publish to Meta) |
| T12 Digital twin | CLI built from the docs, untested |
| T13 B-roll library | Not started (P2). The existing classifier (`broll-classify.ts`) already tags clips with a vision model |
