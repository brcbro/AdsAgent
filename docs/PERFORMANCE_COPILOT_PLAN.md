# Performance Copilot: from "showing data" to "telling us what to do"

**Problem.** The Performance page is a good scoreboard: sources, a leaderboard, patterns,
briefings. But you still have to read the table and work out what it means yourself. The
original exit criterion in [PERFORMANCE_LOOP_PLAN.md](PERFORMANCE_LOOP_PLAN.md) was:

> the Performance page answers "what should I scale, kill or refresh today" without opening Ads Manager.

It doesn't do that yet. This plan closes that gap.

**Good news: most of the brain already exists.** This is mainly presentation and wiring, not new
analytics:

| Already built | Where | Used on the page today? |
|---|---|---|
| Scale / pause / refresh-hook actions | `accountSuggestions` in `packages/performance/src/suggest.ts` | No (inbox removed in `3fa86e1`) |
| Variant / pacing / hook advice per project | `projectSuggestions` | Only in Studio settings |
| Brief ideas from the KB | `briefSuggestions` | Only in Agent ideas |
| Outcome tracking after an action ("did it work?") | `packages/performance/src/outcomes.ts` | No |
| Scripts from winners | `POST /api/performance/scripts` | Yes |
| KB briefings | `POST /api/performance/briefings` | Yes |
| Teardown (hook type, angle, CTA, pacing) | `teardown.ts` | Only inside the ad dialog |

---

## 0. Why the old Suggestions inbox was removed, and what's different now

Commit `3fa86e1` removed the Suggestions section. Those cards were **passive**: *Accept* and
*Dismiss* only recorded a decision, and nothing happened. It felt like homework, not help.

**New rule: every item on the page has one primary button that does real work in the app**, or
it doesn't ship. Examples: "Make 3 new hooks", "Write a brief like this", "Open in Studio". For
things we can't do (we stay read-only on Meta/Google), the button gives the exact change and a
deep link to the ad in Ads Manager. *Mark done* starts outcome tracking.

---

## 1. Diagnosis per ad: "why is it winning or losing?" (the core idea)

Deterministic, no LLM cost. For each ad, compare each funnel stage with the account mean:

```
Hook (3s plays / impr.) → Hold (thruplays / 3s) → CTR (clicks / impr.) → CPA (spend / conv.)
```

Find the **weakest stage** and map it to the part of *our* ad that fixes it. Our ads are built
from modular segments (hook / body / CTA), so the fix is very concrete:

| Weak link | What it means | Fix in the factory | Button |
|---|---|---|---|
| Hook rate low | People scroll past the first 3 s | New hook segment, same body + CTA | **Make 3 new hooks** → Studio `HookSection` on the linked project |
| Hook good, hold low | Opening works, middle loses them | Tighter body, faster B-roll cuts (compare with winners' cuts/10s) | **Open pacing in Studio** |
| Hold good, CTR low | They watch but don't click | New CTA / offer line | **Try new CTAs** → new CTA variants |
| CTR good, CPA high | Ad works, the landing page/offer doesn't | Not a creative problem. Say so plainly | Note only: "check the landing page" |
| Everything strong | Winner | Scale + clone the mechanism | **Write a brief like this** |
| Not enough data | Below thresholds | Don't judge yet | "Needs ~€X / ~N impressions more" |

New pure function: `diagnoseAd(score, accountMeans, teardown?) → { weakStage, strongStage, verdict, fix, confidence }`
in `packages/performance/src/diagnose.ts`, with unit tests in the same style as `score.test.ts`.

Shown in:
- **Leaderboard row:** one plain sentence under the ad name, e.g. *"Strong hook (2.1× avg), weak CTA (CTR 0.5× avg) → try a new CTA"*.
- **Ad dialog:** a small funnel bar (hook → hold → CTR → CPA, each vs account) above the stats grid, plus the fix button.

---

## 2. "Do this today" strip at the top of the page

3–5 ranked action cards **above** the leaderboard. This is the first thing you see.

| Card | Source | Primary button |
|---|---|---|
| **Pause** "Ad X: €140 spent, CPA €38 vs €14 avg" | `accountSuggestions` (`ad_to_kill`) | *Open in Ads Manager* (deep link) + *Mark paused* |
| **Scale** "Ad Y: top 5%, high confidence" | `ad_to_scale` | *Open in Ads Manager* + *Write a brief like this* |
| **Refresh hook** "Ad Z is fatiguing: hook rate −35% in 7 days" | `refresh_hook` | *Make 3 new hooks* (keeps body + CTA) |
| **Fix weak link** from §1 | `diagnoseAd` | Fix button from the table |
| **Setup nudge** "4 winners not analysed yet", "Last sync 3 days ago" | new, from `/overview` data | *Run teardowns* / *Sync now* |

Ranking: estimated € impact first (wasted spend for pauses, spend × percentile gap for
scale/refresh), then confidence. Low-confidence items never appear here.

*Dismiss* hides a card for 7 days, so the strip doesn't nag.

---

## 3. "What changed since last sync"

A one-line summary under the header, computed by diffing the previous and current `ad_scores`
(store the previous snapshot at each rescore):

> Since Mon: **1 new winner** (Ad A) · **2 ads started fatiguing** · spend €1,240 (+12%) · avg CPA €17 → €15

Each item is clickable and filters the leaderboard.

---

## 4. Turn winners into new ads (close the loop)

- **"Write a brief like this"** in the ad dialog (§8 of the old plan; never built). It prefills an
  Agent chat via `brief-draft.ts` (`setBriefDraft`) with the winner's teardown (hook type, angle,
  persona, CTA, hook text) and the matching KB patterns, then navigates to `/agent`.
- **"Make 3 new hooks"** for a linked project: opens `/studio/:id` with `HookSection` focused and
  the winning hook types passed as hints.
- The existing *Scripts inspired by winners* and *Briefings* sections move into a collapsible
  **"Make more winners"** panel below the leaderboard, so they're not competing with the action strip.

---

## 5. "Did it work?" (the actions you took last week)

A small panel: *Actions you took* → outcome badge (Improved / No change / Got worse / Won / Lost),
using the `evaluateOutcomes` data that's already computed on every rescore. This is the proof the
copilot is helping, and it already feeds the KB as a meta-signal.

---

## 6. Ask about your data (optional, phase 3)

An **"Ask"** button on the page and in the ad dialog opens an Agent chat seeded with a compact
performance context: top/bottom ads, account means, diagnoses, last-week delta. Example
questions: "Why did CPA go up this week?", "Which hook type should the next 5 ads use?". It reuses
the Agent chat. One LLM call per question, under the existing spend safeguards. Performance data
goes in a delimited data block, the same guardrail the KB prompt uses.

---

## 7. Page layout after the change

```
Header  · Sync now · "What changed since last sync" line
[ Do this today ]  3–5 action cards
Sources (collapsed to one line once connected)
Leaderboard  (each row: badges + one-line diagnosis)
Did it work?  (accepted actions → outcomes)
Make more winners ▸  (scripts from winners · briefings · winning patterns)
```

---

## 8. API changes

- `GET /api/performance/overview` adds:
  - `today: ActionCard[]` (ranked account suggestions + diagnosis fixes + setup nudges)
  - `changes: ChangeSummary` (since the previous rescore)
  - `diagnosis` on each `LeaderboardRow`
- `POST /api/performance/suggestions/:id/accept`: already snapshots KPIs. Reuse it as *Mark done*.
- `POST /api/performance/suggestions/:id/snooze` (new; hides the card for 7 days).
- `GET /api/performance/ads/:id/brief-draft` (new) returns the prefilled brief text for "Write a brief like this".
- Deep link builder: Meta `https://adsmanager.facebook.com/adsmanager/manage/ads?act=<acct>&selected_ad_ids=<id>`, Google via the ad group URL.

---

## 9. Phases

| Phase | What ships | Size |
|---|---|---|
| **1** | `diagnoseAd` + tests · one-line diagnosis in the leaderboard · funnel bar + fix button in the ad dialog · "Write a brief like this" | ~1–2 days |
| **2** | "Do this today" strip (account suggestions + diagnosis fixes + setup nudges, with real buttons) · snooze · "What changed since last sync" · "Did it work?" panel · re-add the e2e tests removed in `3fa86e1` (`e2e/performance.spec.ts`, `e2e/mock-api.ts`) | ~2 days |
| **3** | "Ask about your data" via the Agent · "Make more winners" panel regroup | ~1 day |
| **Optional** | Write actions on Meta (pause / budget change from the app) | Separate decision, see below |

### Open decision: stay read-only on the ad platforms?

The existing plan's principle 0 is **read-only**. We pull insights, we never change ads. This
plan keeps that: *Pause* and *Scale* give the exact change and a deep link, and you click it in
Ads Manager.

Allowing one-click **Pause / budget change from our app** would need the Meta `ads_management`
permission (new token scope, app review) and a confirm dialog per action. It's more convenient but
riskier. Recommendation: ship phases 1–2 read-only first, then decide.
