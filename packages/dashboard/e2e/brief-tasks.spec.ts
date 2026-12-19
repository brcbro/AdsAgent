import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

/* December brief: approval before export, presenter look settings, image finishing, shortest B-roll shot, shortlist. */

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
  [...api.calls].reverse().find((c) => c.method === "PUT" && c.path === `/api/projects/${id}/metadata`)?.body as Record<string, any> | undefined;

async function saved(page: Page) {
  await expect(page.getByText("All changes saved")).toBeVisible({ timeout: 5000 });
}

test("a video can be downloaded only after it is approved, in one step", async ({ page }) => {
  await page.goto("/studio/proj_ready");
  await page.getByTestId("review-button").click();
  const dialog = page.getByRole("dialog", { name: "Review and download" });
  await expect(dialog.getByRole("button", { name: "Download", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Approve and download" })).toBeDisabled();
  await dialog.getByLabel("Your name").fill("Jonas");
  // Asking for changes needs to say what.
  await expect(dialog.getByRole("button", { name: "Ask for changes" })).toBeDisabled();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Approve and download" }).click();
  await download;
  const call = api.calls.find((c) => c.method === "POST" && c.path === "/api/projects/proj_ready/approval");
  expect(call?.body).toMatchObject({ state: "approved", by: "Jonas" });
  await expect(page.getByRole("dialog", { name: "Approved and ready" }).getByRole("button", { name: "Download", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("review-button")).toHaveText(/Approved/);
});

test("presenter engine, motion, voice source, grain and colour match are saved with the project", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "Presenter" }).click();
  await page.getByRole("button", { name: /^More options/ }).click();
  await page.getByLabel("Presenter quality").selectOption("avatar_v");
  await page.getByLabel("Gestures & expression").selectOption("calm");
  await page.getByRole("radio", { name: "ElevenLabs" }).click();
  await page.getByLabel("ElevenLabs voice ID").fill("voice123");
  await page.getByRole("tab", { name: "More" }).click();
  await page.getByRole("button", { name: /^Picture finishing/ }).click();
  await page.getByRole("switch", { name: /Match presenter colours/ }).click();
  await page.getByLabel("File name").fill("Concept1");
  await saved(page);
  const body = lastSave("proj_draft");
  expect(body?.avatar).toMatchObject({ engine: "avatar_v", motionPreset: "calm", voiceSource: "elevenlabs", elevenLabsVoiceId: "voice123" });
  expect(body?.finish).toMatchObject({ matchColor: true });
  expect(body?.conceptName).toBe("Concept1");
});

test("the shortest B-roll shot is a per-project setting", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "B-roll" }).click();
  await page.getByRole("button", { name: /^More options/ }).click();
  await page.getByRole("group", { name: "Shortest B-roll shot" }).getByRole("radio", { name: "3s" }).click();
  await saved(page);
  expect(lastSave("proj_draft")?.brollMinClipMs).toBe(3000);
});

test("presenters can be added to the shortlist from the HeyGen library", async ({ page }) => {
  await page.goto("/studio/proj_draft");
  await page.getByRole("tab", { name: "Presenter" }).click();
  await page.locator("#avatar-change").click();
  const dialog = page.getByRole("dialog", { name: "Choose a presenter" });
  await dialog.getByRole("radio", { name: "HeyGen library" }).click();
  await dialog.getByRole("button", { name: /^Edit shortlist/ }).click();
  await dialog.getByRole("button", { name: "Add Anna Office to the shortlist" }).click();
  await expect(dialog.getByRole("button", { name: "Remove Anna Office from the shortlist" })).toBeVisible();
  const put = api.calls.find((c) => c.method === "PUT" && c.path === "/api/avatars/shortlist");
  expect(put?.body).toEqual({ avatarIds: ["av_1"] });
});
