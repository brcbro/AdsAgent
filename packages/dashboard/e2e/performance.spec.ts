import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("leaderboard shows winners and losers, filters, and links an ad to a project", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  await expect(page.getByRole("heading", { level: 1, name: "Performance" })).toBeVisible();

  const table = page.getByTestId("perf-leaderboard");
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("proj_1_h1_c1_9x16");
  await expect(rows.first()).toContainText("Winner");
  await expect(rows.first().getByRole("link", { name: /Workday planning/ })).toHaveAttribute("href", "/studio/proj_1");
  await expect(rows.nth(1)).toContainText("low volume");
  await expect(rows.nth(2)).toContainText("Loser");

  const show = page.getByRole("group", { name: "Show" });
  await show.getByRole("radio", { name: /Winners/ }).click();
  await expect(rows).toHaveCount(1);
  await show.getByRole("radio", { name: "All" }).click();
  await expect(rows).toHaveCount(3);

  // Open the loser, link it to a project.
  await rows.nth(2).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Old creative");
  await expect(dialog.getByRole("img", { name: /Hook rate over 7 days/ })).toBeVisible();
  await dialog.getByLabel("Linked project").selectOption("proj_1");
  await dialog.getByRole("button", { name: "Save link" }).click();
  await expect(dialog).toBeHidden();
  expect(api.calls.find((c) => c.path === "/api/performance/ads/meta%3A2/link")?.body).toEqual({ projectId: "proj_1" });

  await page.getByTestId("perf-sync").click();
  await expect(page.getByText("3 ads re-scored")).toBeVisible();
  expect(api.unexpected).toEqual([]);
});

test("Meta card shows connection and nightly state; the toggle saves the setting", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  const card = page.getByTestId("perf-meta-card");
  await expect(card).toContainText("Configured · not synced yet");
  await expect(card).toContainText("Nightly sync after 03:00 · last 2026-10-30");
  await card.getByRole("switch", { name: "Nightly sync" }).click();
  await expect(page.getByText("Nightly sync off")).toBeVisible();
  expect(api.calls.find((c) => c.path === "/api/performance/settings")?.body).toEqual({ nightlyEnabled: false });
  expect(api.unexpected).toEqual([]);
});

test("winning patterns show lift and evidence, a pattern can be excluded, and an ad's teardown opens in its dialog", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  const patterns = page.getByTestId("perf-patterns");
  await expect(patterns).toContainText("6 torn down · 1 need a transcript · 1 competitor");
  const cards = patterns.getByTestId("pattern-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("loss_framed");
  await expect(cards.first()).toContainText("1.6× rank");
  await expect(cards.first()).toContainText("Used in prompts");
  await expect(cards.nth(1)).toContainText("Left out of prompts");
  await expect(patterns).toContainText("Hast du den NVDA-Run verpasst?");

  await cards.first().getByRole("switch", { name: /Use pattern loss_framed/ }).click();
  expect(api.calls.find((c) => c.path === "/api/performance/patterns/hook_type%3Aloss_framed/toggle")?.body).toEqual({ disabled: true });

  await patterns.getByTestId("perf-run-teardowns").click();
  await expect(page.getByText("3 ads torn down with 3 LLM calls")).toBeVisible();

  await page.getByTestId("perf-leaderboard").locator("tbody tr").first().click();
  const dialog = page.getByRole("dialog");
  const teardown = dialog.getByTestId("perf-teardown");
  await expect(teardown).toContainText("loss_framed");
  await expect(teardown).toContainText("Cuts/10s 4");
  await expect(teardown).toContainText("Loss framing with a concrete ticker.");
  await teardown.getByRole("button", { name: "Show transcript" }).click();
  await expect(teardown).toContainText("Hol dir den Plan.");
  await teardown.getByRole("button", { name: "Re-run teardown" }).click();
  expect(api.calls.find((c) => c.path === "/api/performance/teardowns/run" && Array.isArray((c.body as { adIds?: string[] }).adIds))?.body).toEqual({ adIds: ["meta:1"] });
  expect(api.unexpected).toEqual([]);
});

test("Google card shows its configuration, and the platform strip explains the per-platform ranking", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  const card = page.getByTestId("perf-google-card");
  await expect(card).toContainText("Configured · not synced yet");
  await expect(card).toContainText("Customers 1234567890 via MCC 9999999999");
  const strip = page.getByTestId("perf-platforms");
  await expect(strip).toContainText("Meta");
  await expect(strip).toContainText("3 ads · 2 eligible · 1 winner");
  await expect(strip).toContainText("hook 24.7%");
  await expect(strip).toContainText("rank 50.0%");
  await expect(strip).toContainText("Platforms ranked separately");
  expect(api.unexpected).toEqual([]);
});

test("the Performance page has no Suggestions section; KB briefings list, generate, and hand off to the Agent", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  await expect(page.getByTestId("perf-suggestions")).toHaveCount(0);

  const briefings = page.getByTestId("perf-briefings");
  const card = briefings.getByTestId("briefing-card");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Verpasste Chancen: Der Markt wartet nicht");
  await expect(card).toContainText("hook_type:loss_framed");
  await expect(card.getByRole("link", { name: "Send to Agent" })).toHaveAttribute("href", /\/agent\?brief=Briefing%20%E2%80%9EVerpasste/);

  await briefings.getByLabel("How many briefings").selectOption("5");
  await briefings.getByTestId("perf-generate-briefings").click();
  await expect(page.getByText("5 briefings written to data/briefings/")).toBeVisible();
  expect(api.calls.find((c) => c.path === "/api/performance/briefings" && c.method === "POST")?.body).toEqual({ count: 5 });
  expect(api.unexpected).toEqual([]);
});

test("Meta connections: the dialog lists .env and saved connections, tests a token, adds and pauses a connection", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  const card = page.getByTestId("perf-meta-card");
  await card.getByTestId("perf-meta-manage").click();
  const dialog = page.getByRole("dialog", { name: "Meta ad accounts" });
  const rows = dialog.getByTestId("meta-connection");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("From .env");
  await expect(rows.first()).toContainText(".env");
  await expect(rows.first().getByRole("button", { name: "Edit From .env" })).toHaveCount(0);
  await expect(rows.nth(1)).toContainText("Client B");
  await expect(rows.nth(1)).toContainText("Token …9f3a · accounts 456");

  // Pause the saved connection.
  await rows.nth(1).getByRole("switch", { name: "Enable Client B" }).click();
  expect(api.calls.find((c) => c.method === "PUT" && c.path === "/api/performance/connections/meta_client_b")?.body).toEqual({ enabled: false });
  await expect(page.getByText("Client B is paused")).toBeVisible();

  // Add a new one: a bad token fails the test, a good one is saved.
  await dialog.getByTestId("meta-add-connection").click();
  const form = dialog.getByTestId("meta-connection-form");
  await form.getByLabel("Name").fill("Client C");
  await form.getByLabel("Access token").fill("bad-token");
  await form.getByLabel("Ad account ids").fill("act_789");
  await form.getByRole("button", { name: "Test" }).click();
  await expect(page.getByText("Connection failed")).toBeVisible();
  await form.getByLabel("Access token").fill("good-token-1234");
  await form.getByRole("button", { name: "Test" }).click();
  await expect(form).toContainText("Readable: Client B DE (456, EUR)");
  await form.getByRole("button", { name: "Add connection" }).click();
  expect(api.calls.find((c) => c.method === "POST" && c.path === "/api/performance/connections")?.body).toMatchObject({ label: "Client C", accessToken: "good-token-1234", accountIds: "act_789" });
  await expect(page.getByText("Client C added")).toBeVisible();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText("Client C");
  expect(api.unexpected).toEqual([]);
});

test("each ad shows a one-line diagnosis; the dialog shows the funnel and turns the fix into an Agent brief", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  const rows = page.getByTestId("perf-leaderboard").locator("tbody tr");
  await expect(rows.first().getByTestId("perf-diagnosis")).toHaveText(/scale it and brief more ads like it/);
  await expect(rows.nth(1).getByTestId("perf-diagnosis")).toHaveText(/Too early to judge: needs ~€16 more spend/);
  await expect(rows.nth(2).getByTestId("perf-diagnosis")).toHaveAttribute("data-verdict", "weak_hook");

  // The low-volume ad has nothing to act on yet.
  await rows.nth(1).click();
  let panel = page.getByRole("dialog").getByTestId("perf-diagnosis-panel");
  await expect(panel).toContainText("Too early to judge");
  await expect(panel.getByRole("button")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();

  // The loser's bottleneck is the hook; the fix opens the Agent with a hook brief.
  await rows.nth(2).click();
  panel = page.getByRole("dialog").getByTestId("perf-diagnosis-panel");
  await expect(panel.locator('[data-stage="hook"]')).toHaveAttribute("data-level", "weak");
  await expect(panel.locator('[data-stage="hook"]')).toContainText("0.4× avg");
  await expect(panel.getByTestId("perf-fix-clone")).toHaveCount(0);
  await panel.getByTestId("perf-fix-new_hook").click();
  await expect(page).toHaveURL(/\/agent/);
  expect(api.calls.some((c) => c.method === "GET" && /\/api\/performance\/ads\/meta(%3A|:)2\/brief/.test(c.path))).toBe(true);
  await expect(page.locator("#agent-brief")).toHaveValue(/Aufgabe: new_hook/);
  expect(api.unexpected).toEqual([]);
});

test("a winner's dialog offers Write a brief like this", async ({ page }) => {
  await mockApi(page);
  await page.goto("/performance");
  await page.getByTestId("perf-leaderboard").locator("tbody tr").first().click();
  const panel = page.getByRole("dialog").getByTestId("perf-diagnosis-panel");
  await expect(panel.locator('[data-stage="hook"]')).toHaveAttribute("data-level", "strong");
  await panel.getByRole("button", { name: "Write a brief like this" }).click();
  await expect(page.locator("#agent-brief")).toHaveValue(/Aufgabe: clone/);
});

test("Do this today: ranked cards with real actions; snooze and Mark done remove a card; Did it work lists it", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  await expect(page.getByTestId("perf-suggestions")).toHaveCount(0);
  const today = page.getByTestId("perf-today");
  const cards = today.getByTestId("today-card");
  await expect(cards).toHaveCount(4);
  await expect(cards.first()).toHaveAttribute("data-kind", "sync");

  // Pause stays on the platform: the card links to the ad in Ads Manager, in a new tab.
  const pause = today.locator('[data-id="kill_1"]');
  await expect(pause).toContainText("€140/week at risk");
  await expect(pause.getByRole("link", { name: "Pause in Ads Manager" })).toHaveAttribute("href", "https://adsmanager.facebook.com/adsmanager/manage/ads?act=1&selected_ad_ids=2");
  await expect(pause.getByRole("link", { name: "Pause in Ads Manager" })).toHaveAttribute("target", "_blank");

  // Snooze hides the teardown nudge for 7 days.
  await today.locator('[data-id="teardowns"]').getByTestId("today-snooze").click();
  await expect(cards).toHaveCount(3);
  expect(api.calls.find((c) => c.path === "/api/performance/actions/teardowns/snooze")?.body).toEqual({ days: 7 });

  // Mark paused accepts the suggestion; it moves to Did it work? with a pending outcome.
  await pause.getByRole("button", { name: "Mark paused" }).click();
  await expect(cards).toHaveCount(2);
  expect(api.calls.some((c) => c.method === "POST" && c.path === "/api/performance/suggestions/kill_1/accept")).toBe(true);
  const done = page.getByTestId("perf-done");
  await expect(done.getByTestId("suggestion-card")).toHaveCount(2);
  await expect(done).toContainText('Pause "Old creative"');
  await expect(done).toContainText("Outcome pending");
  await expect(done).toContainText("Improved");

  // The sync card runs a sync.
  await cards.first().getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText("3 ads re-scored")).toBeVisible();
  expect(api.unexpected).toEqual([]);
});

test("a fix card builds the brief, snoozes itself and opens the Agent", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  await page.getByTestId("perf-today").locator('[data-id="fix:meta:4:new_cta"]').getByRole("button", { name: "Brief new CTAs" }).click();
  await expect(page).toHaveURL(/\/agent/);
  await expect(page.locator("#agent-brief")).toHaveValue(/Aufgabe: new_cta/);
  expect(api.calls.some((c) => c.method === "GET" && /\/api\/performance\/ads\/meta(%3A|:)4\/brief/.test(c.path))).toBe(true);
  expect(api.calls.some((c) => c.method === "POST" && /\/api\/performance\/actions\/fix(%3A|:)meta(%3A|:)4(%3A|:)new_cta\/snooze/.test(c.path))).toBe(true);
  expect(api.unexpected).toEqual([]);
});

test("the changes line summarises what moved and filters the leaderboard", async ({ page }) => {
  await mockApi(page);
  await page.goto("/performance");
  const line = page.getByTestId("perf-changes");
  await expect(line).toContainText("1 new winner");
  await expect(line).toContainText("1 new loser");
  await expect(line).toContainText("30-day spend €1,204 (+20%)");
  await line.getByRole("button", { name: "1 new loser" }).click();
  await expect(page.getByTestId("perf-leaderboard").locator("tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("perf-leaderboard").locator("tbody tr")).toContainText("Old creative");
});

test("Ask about your data: a preset question answers with cited ads and a follow-up brief", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  const ask = page.getByTestId("perf-ask");
  await ask.getByRole("button", { name: "Why are our winners winning?" }).click();
  const answer = ask.getByTestId("perf-ask-answer");
  await expect(answer).toContainText("loss-framed hook");
  expect(api.calls.find((c) => c.path === "/api/performance/ask")?.body).toEqual({ question: "Why are our winners winning?" });

  // Cited ads open their dialog.
  await expect(answer.getByTestId("perf-ask-cited")).toHaveText(["proj_1_h1_c1_9x16", "Old creative"]);
  await answer.getByTestId("perf-ask-cited").nth(1).click();
  await expect(page.getByRole("dialog")).toContainText("Old creative");
  await page.keyboard.press("Escape");

  // The follow-up turns into an Agent brief.
  await answer.getByTestId("perf-ask-followup").click();
  await expect(page).toHaveURL(/\/agent/);
  await expect(page.locator("#agent-brief")).toHaveValue(/Aufgabe: clone/);
  expect(api.unexpected).toEqual([]);
});

test("Ask about this ad scopes the question to the ad", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance");
  await page.getByTestId("perf-leaderboard").locator("tbody tr").nth(2).click();
  await page.getByRole("dialog").getByTestId("perf-ask-about-ad").click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const ask = page.getByTestId("perf-ask");
  await expect(ask).toContainText("About: Old creative");
  await expect(ask.getByLabel("Your question")).toBeFocused();
  await ask.getByLabel("Your question").fill("Why is it losing?");
  await ask.getByLabel("Your question").press("Enter");
  await expect(ask.getByTestId("perf-ask-answer")).toContainText("first 3 seconds");
  expect(api.calls.find((c) => c.path === "/api/performance/ask")?.body).toEqual({ question: "Why is it losing?", adId: "meta:2" });
  await expect(ask.getByTestId("perf-ask-followup")).toHaveText(/Brief new hooks/);

  // Clearing the focus asks about the whole account again.
  await ask.getByRole("button", { name: "Ask about the whole account" }).click();
  await expect(ask).not.toContainText("About: Old creative");
  expect(api.unexpected).toEqual([]);
});

test("Make more winners groups scripts, briefings and patterns, and remembers when it is closed", async ({ page }) => {
  await mockApi(page);
  await page.goto("/performance");
  const group = page.getByTestId("perf-make-more");
  for (const id of ["performance-scripts", "perf-briefings", "perf-patterns"]) await expect(group.getByTestId(id)).toBeVisible();
  await group.getByRole("button", { name: /Make more winners/ }).click();
  await expect(group.getByTestId("perf-briefings")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("perf-make-more").getByRole("button", { name: /Make more winners/ })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("perf-patterns")).toHaveCount(0);
});
