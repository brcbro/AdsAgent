import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("a finished video can be imported and opens as an editable project", async ({ page }) => {
  const api = await mockApi(page);
  await page.route("**/api/projects/import_1/beats", (r) => r.fulfill({ json: { beats: [{ startMs: 0, endMs: 4000, kind: "talking_head" }, { startMs: 4000, endMs: 9000, kind: "talking_head" }] } }));
  let words: unknown[] = [];
  await page.route("**/api/projects/import_1/caption-preview", (r) => r.fulfill({ json: { words } }));
  await page.route("**/caption-preview/video*", (r) => r.fulfill({ status: 404, body: "" }));
  let transcribed = 0;
  await page.route("**/api/projects/import_1/transcribe", (r) => {
    transcribed++;
    words = [{ word: "Hallo", startMs: 0, endMs: 500 }];
    return r.fulfill({ json: { project: api.data.projects[0], words: 1 } });
  });
  await page.goto("/studio");
  await page.getByRole("button", { name: "New video" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "A finished video" }).click();
  await dialog.getByRole("button", { name: "Import video" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Choose a video first.");
  await dialog.getByLabel("Video file").setInputFiles({ name: "sommer.mp4", mimeType: "video/mp4", buffer: Buffer.from("x") });
  await dialog.getByLabel("Name").fill("Sommer");
  await dialog.getByRole("button", { name: "Import video" }).click();

  await expect(page).toHaveURL(/\/studio\/import_1/);
  await expect(page.getByRole("tab", { name: "Video" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Presenter" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cut 2: Original, 5.0s" })).toBeVisible();
  await expect(page.locator("#script")).toHaveCount(0);

  // Captions need the spoken words first, and getting them costs credits.
  await page.getByRole("tab", { name: "Captions" }).click();
  await page.getByRole("button", { name: "Get the spoken words" }).click();
  await expect(page.getByText("This uses ElevenLabs credits.")).toBeVisible();
  expect(transcribed).toBe(0);
  await page.getByRole("alertdialog").getByRole("button", { name: "Get the words" }).click();
  await expect(page.getByText("1 words found")).toBeVisible();
  await page.getByRole("switch", { name: /Show captions/ }).click();
  await expect(page.getByLabel("Caption line 1", { exact: true })).toHaveValue("Hallo");
});

test("a Meta ad opens in the Studio from its details", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance/ads");
  await page.locator("tbody tr").filter({ hasText: "Meta" }).filter({ hasNot: page.locator("a[href^='/studio/']") }).first().click();
  await page.getByRole("button", { name: "Edit this ad" }).click();
  await expect(page).toHaveURL(/\/studio\/proj_ready/);
  expect(api.calls.some((c) => c.path === "/api/import/meta")).toBe(true);
});
