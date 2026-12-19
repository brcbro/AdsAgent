import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

type P = Record<string, any>;
async function open(page: any, over: P) {
  const { data } = await mockApi(page) as any;
  const p = data.projects.find((x: P) => x.id === "proj_ready");
  Object.assign(p, over);
  await page.goto("/studio/proj_ready");
  return p;
}

test("warns before a render would drop the presenter, and can keep it", async ({ page }) => {
  await open(page, { videoFormat: "broll_voiceover", renderHasPresenter: true });
  await expect(page.getByText("The next render will replace the presenter with B-roll.")).toBeVisible();
  await page.getByRole("button", { name: "Apply edits", exact: true }).first().click();
  await expect(page.getByText("Remove the presenter?")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Keep the presenter" }).click();
  await expect(page.getByText("The next render will replace the presenter")).toHaveCount(0);
});

test("says what was edited since the render", async ({ page }) => {
  const music = { enabled: true, file: "data/music/a.mp3", volume: 0.25, startOffsetMs: 42_000 };
  const captions = { presetId: "meta-clean", fontSize: 32 };
  await open(page, { music, captions, renderedWith: { music, captions } });
  await page.getByRole("tab", { name: "Audio" }).click();
  await expect(page.getByTestId("music-start")).toContainText("0:42");
  await page.getByRole("button", { name: "Pick another part" }).click();
  await expect(page.getByTestId("music-start")).toContainText("new part");
  await expect(page.getByText(/Edited since this render: .*music/)).toBeVisible();
});
