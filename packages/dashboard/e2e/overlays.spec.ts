import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

type O = { id: string; type: string; x: number; y: number; text?: string; timing: Record<string, unknown> };

async function open(page: Page) {
  const api = await mockApi(page);
  await page.route("**/api/projects/proj_ready/beats", (r) => r.fulfill({ json: { beats: [{ startMs: 0, endMs: 9000, kind: "talking_head" }] } }));
  await page.route("**/api/projects/proj_ready/caption-preview", (r) => r.fulfill({ json: { words: [{ word: "Hallo", startMs: 0, endMs: 500 }] } }));
  await page.route("**/caption-preview/video*", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto("/studio/proj_ready");
  await page.getByRole("tab", { name: "Text & logo" }).click();
  const saved = () => (api.calls.filter((c) => c.method === "PUT" && c.path.endsWith("/metadata")).at(-1)?.body as { overlays?: O[] | null } | undefined)?.overlays;
  return { api, saved };
}

test("adding, editing, removing and undoing a text overlay", async ({ page }) => {
  const { saved } = await open(page);
  await page.getByRole("button", { name: "Add text" }).click();
  await page.getByLabel("Text", { exact: true }).fill("Nur heute");
  await expect.poll(() => saved()?.[0]).toMatchObject({ type: "text", text: "Nur heute", timing: { mode: "range", startMs: 0, endMs: 3000 } });
  await page.getByLabel("To (seconds)").fill("4,5");
  await page.getByLabel("To (seconds)").press("Enter");
  await expect.poll(() => saved()?.[0].timing).toEqual({ mode: "range", startMs: 0, endMs: 4500 });
  await page.getByRole("button", { name: "Remove Nur heute" }).click();
  await expect.poll(saved).toBeNull();
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect.poll(() => saved()?.[0].text).toBe("Nur heute");
});

test("an overlay can be dragged in the preview, as one undo step", async ({ page }) => {
  const { saved } = await open(page);
  await page.getByRole("button", { name: "Add logo" }).click();
  await expect(page.getByText("Upload your logo under Brand below.", { exact: false })).toBeVisible();
  await page.getByLabel("Logo file").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("x") });
  const logo = page.getByRole("img", { name: "Logo overlay" });
  await expect(logo).toBeVisible();
  await expect.poll(async () => (await logo.boundingBox())?.width ?? 0).toBeGreaterThan(20);
  const box = (await logo.boundingBox())!;
  const area = (await page.getByTestId("overlays").boundingBox())!;
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + area.width * 0.1, cy + area.height * 0.1, { steps: 4 });
  await page.mouse.move(area.x + area.width * 0.505, area.y + area.height * 0.3, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => saved()?.[0].x).toBe(50); // snapped to the middle
  expect(saved()![0].y).toBeGreaterThan(28);
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect.poll(() => saved()?.[0]).toMatchObject({ x: 18, y: 18 });
});

test("new buttons and end cards take the brand's settings and sit at the end", async ({ page }) => {
  const { api, saved } = await open(page);
  await page.locator("#brand-cta").fill("Zum Training");
  await page.locator("#brand-cta").blur();
  await expect.poll(() => api.calls.some((c) => c.method === "PUT" && c.path === "/api/brand")).toBe(true);
  await page.getByRole("button", { name: "Add button" }).click();
  await page.getByRole("button", { name: "Add end card" }).click();
  await expect.poll(() => saved()?.length).toBe(2);
  expect(saved()![0]).toMatchObject({ type: "cta", text: "Zum Training", background: "#4F46E5", timing: { mode: "last", ms: 4000 } });
  expect(saved()![1]).toMatchObject({ type: "endcard", button: "Zum Training", timing: { mode: "last", ms: 3000 } });
  await expect(page.getByRole("img", { name: /End card overlay/ })).toBeVisible();
});
