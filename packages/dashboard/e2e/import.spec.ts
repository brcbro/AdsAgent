import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("a finished video can be imported and opens as an editable project", async ({ page }) => {
  const api = await mockApi(page);
  await page.route("**/api/projects/import_1/beats", (r) => r.fulfill({ json: { beats: [{ startMs: 0, endMs: 4000, kind: "talking_head" }, { startMs: 4000, endMs: 9000, kind: "talking_head" }] } }));
  await page.route("**/api/projects/import_1/caption-preview", (r) => r.fulfill({ json: { words: [] } }));
  await page.route("**/caption-preview/video*", (r) => r.fulfill({ status: 404, body: "" }));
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

  // Captions are timed from a presenter's recording, which an imported video doesn't have.
  await page.getByRole("tab", { name: "Captions" }).click();
  await expect(page.getByText("Captions can only be added to videos made here.")).toBeVisible();
  await expect(page.getByRole("switch", { name: /Show captions/ })).toHaveCount(0);
});

test("a Meta ad opens in the Studio from its details", async ({ page }) => {
  const api = await mockApi(page);
  await page.goto("/performance/ads");
  await page.locator("tbody tr").filter({ hasText: "Meta" }).filter({ hasNot: page.locator("a[href^='/studio/']") }).first().click();
  await page.getByRole("button", { name: "Edit this ad" }).click();
  await expect(page).toHaveURL(/\/studio\/proj_ready/);
  expect(api.calls.some((c) => c.path === "/api/import/meta")).toBe(true);
});
