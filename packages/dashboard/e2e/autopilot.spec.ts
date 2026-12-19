import { expect, test } from "@playwright/test";
import { autopilotBrief, mockApi } from "./mock-api";

const setup = { offer: "Strukturierte Trading-Ausbildung mit klarem Regelwerk.", audience: "", rules: "", hooks: 3, seconds: 25, format: "presenter", presenter: null };

test("from an empty start to an approved video: offer, brief, approval, check", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/studio");
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Autopilot" }).click();

  // The offer comes first; without it there is nothing to write about.
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await page.getByLabel("The offer").fill(setup.offer);
  await save.click();
  await expect(page.getByTestId("knows")).toContainText("Learning from 10 ads with results: it knows the words of 0.");
  await page.getByRole("button", { name: "Write a brief" }).click();

  const brief = page.getByTestId("brief-review");
  await expect(brief).toContainText("Your best ad opened with a question");
  await expect(brief).toContainText("Based on: Batch #004 Ad 24_Hook B");
  await expect(page.getByRole("navigation", { name: "Primary" }).getByLabel("1 waiting for you")).toBeVisible();

  // Dropping a hook drops its video; the spend is named before anything happens.
  const approve = brief.getByRole("button", { name: /Approve and make/ });
  await expect(approve).toHaveText(/3 videos/);
  await expect(approve).toBeDisabled();
  await brief.getByLabel("Your name").fill("Mia");
  await brief.getByRole("button", { name: "Remove hook C" }).click();
  await approve.click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Anna Office will record 2 videos of about 24 seconds each. This uses HeyGen credits for all 2.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  expect(api.calls.some((c) => c.path.endsWith("/approve"))).toBe(false);
  await approve.click();
  await confirm.getByRole("button", { name: "Make 2 videos" }).click();

  const round = page.getByTestId("round");
  await expect(round).toContainText("1 video to check");
  const sent = api.calls.find((c) => c.path === "/api/autopilot/briefs/brief_1/approve")!.body as { content: { hooks: unknown[] }; by: string; presenterId: string };
  expect(sent.content.hooks).toHaveLength(2);
  expect(sent).toMatchObject({ by: "Mia", presenterId: "presenter_1" });

  await round.getByRole("button", { name: "Watch and approve" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve video" }).click();
  await expect(page.getByText("It can go to Meta now")).toBeVisible();
  expect(api.calls.find((c) => c.path === "/api/projects/proj_ready/approval")?.body).toEqual({ state: "approved", by: "Mia" });
  expect(api.unexpected).toEqual([]);
});

test("a forbidden claim blocks the approval until it is gone, and edits are kept", async ({ page }) => {
  const api = await mockApi(page);
  Object.assign(api.data.autopilot, { setup, briefs: [autopilotBrief()] });
  await page.goto("/autopilot");
  const brief = page.getByTestId("brief-review");
  await brief.getByLabel("Your name").fill("Mia");
  const approve = brief.getByRole("button", { name: /Approve and make/ });
  await expect(approve).toBeEnabled();
  await brief.getByLabel("Main text").fill("Garantierte Gewinne für dich.");
  await expect(brief.getByRole("alert")).toContainText("Guarantees are not allowed");
  await expect(approve).toBeDisabled();
  await brief.getByLabel("Main text").fill("Ein klares Regelwerk für dich.");
  await expect(approve).toBeEnabled();
  expect(api.data.autopilot.briefs[0].bodyDe).toBe("Ein klares Regelwerk für dich.");
});

test("a brief can be sent back with a note or rejected with a reason", async ({ page }) => {
  const api = await mockApi(page);
  Object.assign(api.data.autopilot, { setup, briefs: [autopilotBrief()] });
  await page.goto("/autopilot");
  const brief = page.getByTestId("brief-review");
  await brief.getByRole("button", { name: "Ask for changes" }).click();
  await brief.getByLabel("What should change?").fill("Less technical");
  await brief.getByRole("button", { name: "Rewrite it" }).click();
  await expect(brief.getByRole("heading", { name: "Rewritten title" })).toBeVisible();
  await brief.getByRole("button", { name: "Reject", exact: true }).click();
  await brief.getByLabel(/Why not/).fill("Wrong audience");
  await brief.getByRole("button", { name: "Reject this brief" }).click();
  await expect(page.getByTestId("round")).toContainText("Rejected: Wrong audience");
  await expect(page.getByRole("button", { name: "Write a brief" })).toBeVisible();
  expect(api.unexpected).toEqual([]);
});

test("a round shows what to do on Meta, then which hook won", async ({ page }) => {
  const api = await mockApi(page);
  const result = (i: number, hookRate: number) => ({ projectId: `v${i}`, label: `Hook ${"AB"[i]}`, impressions: 12000, spend: 800, hookRate, ctr: 0.03, cpa: i ? 120 : undefined, percentile: i, settled: true });
  const videos = [0, 1].map((i) => ({ projectId: `v${i}`, label: `Hook ${"AB"[i]}`, hook: `Hook text ${i}`, state: "ready", fileName: `B1_Rules_H${i + 1}_AF00000${i}.mp4`, code: `AF00000${i}`, ads: [] as unknown[] }));
  const round = { ...autopilotBrief(), status: "approved", videos };
  Object.assign(api.data.autopilot, { setup, briefs: [round] });
  await page.goto("/autopilot");
  const card = page.getByTestId("round");
  await expect(card).toContainText("2 videos to put on Meta");
  await expect(page.getByTestId("meta-help")).toContainText("file names unchanged");
  await expect(card.getByRole("link", { name: "Download" }).first()).toHaveAttribute("download", "B1_Rules_H1_AF000000.mp4");

  const hooks = [result(0, 0.25), result(1, 0.42)];
  Object.assign(round, { videos: videos.map((v, i) => ({ ...v, state: "measured", result: hooks[i] })),
    results: { measuredAt: "2026-12-19T03:00:00Z", hooks, average: { hookRate: 0.3, ctr: 0.034 }, best: "v1", summary: "Hook B did best: 42.0% were still watching after 3 seconds.", complete: true } });
  await page.reload();
  await expect(card.getByText(/^Hook B did best/)).toHaveCount(1);
  await expect(card.getByTestId("round-video").nth(1)).toContainText("Best");
  await expect(card.getByRole("row", { name: /Hook B/ })).toContainText("42.0%");
  await expect(card.getByRole("row", { name: /Your ads on average/ })).toContainText("30.0%");

  // Nothing is ever sent to Meta, and learning from ads says what it costs first.
  await page.getByRole("button", { name: "Learn the words of 10 more" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Uses ElevenLabs credits");
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  expect(api.calls.some((c) => c.path === "/api/autopilot/learn")).toBe(false);
});

test("the page and its navigation fit every width, from a small phone to a desktop", async ({ page }) => {
  const api = await mockApi(page);
  Object.assign(api.data.autopilot, { setup, briefs: [autopilotBrief()] });
  await page.goto("/autopilot");
  await expect(page.getByTestId("brief-review")).toBeVisible();
  for (const width of [360, 390, 640, 700, 768, 814, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `page at ${width}px`).toBeLessThanOrEqual(0);
    const last = (await page.getByRole("button", { name: "Settings", exact: true }).boundingBox())!;
    expect(last.x + last.width, `Settings at ${width}px`).toBeLessThanOrEqual(width);
  }
});
