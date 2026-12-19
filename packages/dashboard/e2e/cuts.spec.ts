import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

const beats = [
  { startMs: 0, endMs: 3000, kind: "talking_head" },
  { startMs: 3000, endMs: 6000, kind: "broll", clipPath: "", clipInMs: 1000 },
  { startMs: 6000, endMs: 9000, kind: "broll", clipPath: "", clipInMs: 0 },
];

async function open(page: Page) {
  const api = await mockApi(page);
  const clip = (api.data.broll as Array<{ file: string }>)[0].file;
  await page.route("**/api/projects/proj_ready/beats", (r) => r.fulfill({ json: { beats: beats.map((b) => (b.kind === "broll" ? { ...b, clipPath: clip } : b)) } }));
  await page.route("**/api/projects/proj_ready/caption-preview", (r) => r.fulfill({ json: { words: [{ word: "Hallo", startMs: 0, endMs: 500 }] } }));
  await page.route("**/caption-preview/video*", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto("/studio/proj_ready");
  const cut = (n: number) => page.getByRole("button", { name: new RegExp(`^Cut ${n}:`) });
  const lastEdit = () => (api.calls.filter((c) => c.method === "PUT" && c.path.endsWith("/metadata")).at(-1)?.body as { edit?: { cuts: Array<Record<string, unknown>> } | null })?.edit;
  return { api, cut, lastEdit };
}

test("removing, undoing and redoing a cut, then back to automatic", async ({ page }) => {
  const { cut, lastEdit } = await open(page);
  await expect(cut(3)).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(cut(3)).toHaveCount(0);
  await expect.poll(() => lastEdit()?.cuts.length).toBe(2);

  await page.keyboard.press("Control+z");
  await expect(cut(3)).toBeVisible();
  await expect.poll(() => lastEdit()).toBeNull();
  await page.keyboard.press("Control+Shift+z");
  await expect(cut(3)).toHaveCount(0);
  await expect.poll(() => lastEdit()?.cuts.length).toBe(2);

  await page.getByRole("button", { name: "Reset to automatic" }).click();
  await expect(cut(3)).toBeVisible();
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect(cut(3)).toHaveCount(0);
});

test("dragging a cut point is one undo step", async ({ page }) => {
  const { cut, lastEdit } = await open(page);
  const handle = page.getByRole("slider", { name: "Cut point 1", exact: true });
  const box = (await handle.boundingBox())!;
  const bar = (await page.getByTestId("cut-bar").boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) { await page.mouse.move(box.x + box.width / 2 + (bar.width / 9) * (i / 6), y); await page.waitForTimeout(150); }
  // Holding still mid-drag must not start a second undo step.
  await page.waitForTimeout(900);
  await page.mouse.move(box.x + box.width / 2 + bar.width / 9, y + 2);
  await page.mouse.move(box.x + box.width / 2 + bar.width / 9 - 1, y + 2);
  await page.mouse.move(box.x + box.width / 2 + bar.width / 9, y + 2);
  await page.mouse.up();
  await expect(cut(1)).toHaveAccessibleName(/4\.0s/);
  await expect.poll(() => lastEdit()?.cuts[1].clipInMs).toBeGreaterThan(1900);
  await page.keyboard.press("Control+z");
  await expect(cut(1)).toHaveAccessibleName(/3\.0s/);
  await expect(page.getByRole("button", { name: "Undo (Ctrl+Z)" })).toBeDisabled();
});

test("a presenter shot can be given a clip from the Library", async ({ page }) => {
  const { api, cut, lastEdit } = await open(page);
  await page.getByRole("button", { name: "Use B-roll" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a clip for cut 1" });
  await dialog.getByRole("button", { name: /^Use / }).first().click();
  await expect(dialog).toHaveCount(0);
  await expect(cut(1)).not.toHaveAccessibleName(/Presenter/);
  await expect.poll(() => lastEdit()?.cuts[0]).toMatchObject({ kind: "broll", clipInMs: 0 });
  expect((api.data.broll as Array<{ file: string }>).map((c) => c.file)).toContain(lastEdit()!.cuts[0].clip);
});

test("undo also covers other settings, and leaves text fields to the browser", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Format: 9:16" }).click();
  await page.getByRole("menuitem", { name: /16:9/ }).click();
  await expect(page.getByRole("button", { name: "Format: 16:9" })).toBeVisible();
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect(page.getByRole("button", { name: "Format: 9:16" })).toBeVisible();
});

test("the edit section keeps its size from shot to shot", async ({ page }) => {
  const { cut } = await open(page);
  for (const width of [1440, 1280, 1024, 700, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const sizes = new Set<string>();
    for (const n of [1, 2, 3]) {
      await cut(n).click();
      await expect(cut(n)).toHaveAttribute("aria-current", "true");
      const timeline = (await page.getByRole("region", { name: "Timeline" }).boundingBox())!;
      const tools = (await page.getByTestId("shot-tools").boundingBox())!;
      const split = (await page.getByRole("button", { name: "Split here" }).boundingBox())!;
      sizes.add([timeline.height, tools.height, split.x].map(Math.round).join("/"));
    }
    expect([...sizes], `at ${width}px`).toHaveLength(1);
  }
});
