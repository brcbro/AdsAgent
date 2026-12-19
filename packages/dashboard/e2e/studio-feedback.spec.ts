import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

/* The Ad Studio feedback round: creative strategy, hook variants, video format, B-roll focus, music styles, premium captions. */

let api: Awaited<ReturnType<typeof mockApi>>;
let pageErrors: string[];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  api = await mockApi(page);
});

test.afterEach(() => {
  expect(api.unexpected, "the UI made API calls without a handler").toEqual([]);
  expect(pageErrors, "uncaught errors in the page").toEqual([]);
});

const lastSave = (id: string) =>
  [...api.calls].reverse().find((c) => c.method === "PUT" && c.path === `/api/projects/${id}/metadata`)?.body as Record<string, unknown> | undefined;

async function saved(page: Page) {
  await expect(page.getByText("All changes saved")).toBeVisible({ timeout: 5000 });
}

test("creative strategy is saved with the project and steers B-roll categories", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "B-roll" }).click();
  await page.getByLabel("The idea, in any language").fill("Busy parents neglect their own health; calm, real family moments.");
  await page.getByRole("button", { name: /^Brand, audience and tone/ }).click();
  await page.getByLabel("Client / brand").fill("Praxis Weber");
  await page.getByLabel("Audience").fill("Eltern 30–45");
  await page.getByRole("group", { name: "Tone" }).getByRole("radio", { name: "Warm" }).click();
  await page.getByRole("button", { name: "Show empty ones" }).click();
  await page.getByRole("group", { name: "B-roll categories" }).getByRole("button", { name: /^Health/ }).click();
  await page.getByRole("group", { name: "B-roll categories" }).getByRole("button", { name: /^Family/ }).click();
  await expect(page.getByText("None of these categories has clips yet, so the whole library is used.")).toBeVisible();
  await saved(page);
  expect(lastSave("proj_draft")?.creativeStrategy).toEqual({
    concept: "Busy parents neglect their own health; calm, real family moments.",
    client: "Praxis Weber", audience: "Eltern 30–45", tone: "warm", brollCategories: ["Health", "Family"],
  });
});

test("B-roll + voiceover needs no presenter and renders through the normal send route", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "Presenter" }).click();
  await page.getByRole("radio", { name: /^Voice only/ }).click();
  await expect(page.getByText("Voice only, no presenter")).toBeVisible();
  const create = page.getByRole("button", { name: "Create video", exact: true });
  await expect(create).toBeEnabled();
  await create.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("ElevenLabs");
  await dialog.getByRole("button", { name: "Create voiceover video" }).click();
  await expect.poll(() => api.calls.find((c) => c.path === "/api/projects/proj_draft/send")?.body).toMatchObject({ videoFormat: "broll_voiceover" });
});

test("several hooks for one script: one video per hook, confirmed with the number of paid renders", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "Presenter" }).click();
  await page.getByRole("radio", { name: /^Voice only/ }).click();
  await page.getByRole("tab", { name: "Script" }).click();
  await page.getByLabel("German script").fill("Kennst du das? Drei Regeln schützen dein Konto. Melde dich heute an.");
  // One hook: no variants yet.
  await expect(page.getByRole("button", { name: /hook videos/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Add hook B" }).click();
  await page.getByLabel("Hook B", { exact: true }).fill("Verlierst du ständig Geld?");
  await page.getByRole("button", { name: "Add hook C" }).click();
  await page.getByLabel("Hook C", { exact: true }).fill("Drei Regeln, die Profis nie brechen.");
  await expect(page.getByTestId("hook-quote")).toContainText("Kennst du das?");
  await page.getByRole("button", { name: "Create all 3 hook videos" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("3 videos");
  await expect(dialog).toContainText("ElevenLabs credits for 3 voiceovers");
  await dialog.getByRole("button", { name: "Create 3 videos" }).click();
  await expect.poll(() => api.calls.find((c) => c.path === "/api/projects/proj_draft/variants")?.body).toMatchObject({
    scriptDe: "Kennst du das? Drei Regeln schützen dein Konto. Melde dich heute an.",
    hookVariants: ["Verlierst du ständig Geld?", "Drei Regeln, die Profis nie brechen."],
  });
  expect(api.calls.some((c) => c.path.endsWith("/send"))).toBe(false);
});

test("premium caption styles have their own filter and save like any preset", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("group", { name: "Filter presets" }).getByRole("button", { name: /^Premium/ }).click();
  const styles = page.getByRole("radiogroup", { name: "Caption style" });
  await expect(styles.getByRole("radio")).toHaveCount(2);
  await styles.getByRole("radio", { name: /Editorial Serif/ }).click();
  await saved(page);
  expect(lastSave("proj_draft")?.captions).toMatchObject({ presetId: "editorial-serif", fontSize: 30, bottomPercent: 14 });
});

test("music is grouped by style, the tone suggests one, and licensed tracks can be added", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "B-roll" }).click();
  await page.getByRole("button", { name: /^Brand, audience and tone/ }).click();
  await page.getByRole("group", { name: "Tone" }).getByRole("radio", { name: "Premium" }).click();
  await page.getByRole("button", { name: "Use premium captions and music" }).click();
  await saved(page);
  expect(lastSave("proj_draft")).toMatchObject({ captions: { presetId: "editorial-serif" }, music: { file: "data/music/premium--Velvet.mp3" } });

  await page.getByRole("tab", { name: "Music" }).click();
  const styles = page.getByRole("group", { name: "Music style" });
  await expect(styles.getByRole("button", { name: /^Premium ★/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("radiogroup", { name: "Music track" }).getByRole("radio")).toHaveCount(1);
  await styles.getByRole("button", { name: /^Wellness/ }).click();
  await expect(page.getByText("No wellness tracks yet.", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Add your own track" }).click();
  await page.getByLabel("Music file").setInputFiles({ name: "calm.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("ID3") });
  await page.getByLabel("Title").fill("Breathe");
  await page.getByRole("button", { name: "Add track" }).click();
  await expect.poll(() => api.calls.find((c) => c.method === "PUT" && c.path === "/api/music/upload")).toBeTruthy();
  // "All changes saved" can still be showing from before the upload, so wait for the save itself.
  await expect.poll(() => lastSave("proj_draft")?.music).toMatchObject({ file: "data/music/wellness--Breathe.mp3" });
});
