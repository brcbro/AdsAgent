import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("a new hook from another imported ad becomes its own version", async ({ page }) => {
  const api = await mockApi(page);
  const at = new Date().toISOString();
  const base = { introMs: 6000, avatarZoom: 1, aspectRatio: "9:16", fullAvatar: true, avatar: { heygenAvatarId: "", name: "Imported video" }, captions: { presetId: "none" },
    music: { enabled: false }, status: "done", createdAt: at, updatedAt: at, hasSourceClip: true, scriptDe: "" };
  api.data.projects.unshift({ ...base, id: "import_b", title: "Ad · Hook B", imported: { from: "meta", name: "Hook B", width: 720, height: 1280 } } as never,
    { ...base, id: "import_a", title: "Ad · Hook A", imported: { from: "meta", name: "Hook A", width: 720, height: 1280 } } as never);
  for (const id of ["import_a", "import_b"]) {
    await page.route(`**/api/projects/${id}/hook-end*`, (r) => r.fulfill({ json: id === "import_b" ? { ms: 9700, from: "cut", durationMs: 29_000 } : { ms: 8200, from: "sentence", durationMs: 30_000 } }));
    await page.route(`**/api/projects/${id}/original`, (r) => r.fulfill({ status: 404, body: "" }));
    await page.route(`**/api/projects/${id}/beats`, (r) => r.fulfill({ json: { beats: [{ startMs: 0, endMs: 29_000, kind: "talking_head" }] } }));
    await page.route(`**/api/projects/${id}/caption-preview`, (r) => r.fulfill({ json: { words: [] } }));
  }
  let sent: unknown;
  await page.route("**/api/projects/import_b/new-hook", (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: { projectId: "import_a", started: true } }); });
  await page.goto("/studio/import_b");
  await page.getByRole("button", { name: "Try a new hook" }).click();
  const dialog = page.getByRole("dialog", { name: "Try a new hook" });
  await expect(dialog.getByLabel("From (seconds)").first()).toHaveValue("9.7");
  await dialog.getByLabel("From (seconds)").first().fill("9,5");
  await dialog.getByLabel("From (seconds)").first().press("Enter");
  await expect(dialog.getByLabel("To (seconds)")).toHaveValue("8.2");
  await dialog.getByRole("button", { name: "Create version" }).click();
  await expect(page).toHaveURL(/\/studio\/import_a/);
  expect(sent).toEqual({ bodyFromMs: 9500, hook: { project: "import_a", inMs: 0, outMs: 8200 } });
});

test("an imported ad can be shortened, and undo brings the parts back", async ({ page }) => {
  const api = await mockApi(page);
  const at = new Date().toISOString();
  api.data.projects.unshift({ id: "import_c", title: "Ad C", introMs: 6000, avatarZoom: 1, aspectRatio: "9:16", fullAvatar: true, scriptDe: "", hasSourceClip: true,
    avatar: { heygenAvatarId: "", name: "Imported video" }, captions: { presetId: "none" }, music: { enabled: false }, status: "done", createdAt: at, updatedAt: at,
    imported: { from: "file", name: "c.mp4", width: 1080, height: 1920 } } as never);
  await page.route("**/api/projects/import_c/hook-end*", (r) => r.fulfill({ json: { ms: 3000, from: "cut", durationMs: 20_000 } }));
  await page.route("**/api/projects/import_c/beats", (r) => r.fulfill({ json: { beats: [{ startMs: 0, endMs: 20_000, kind: "talking_head" }] } }));
  await page.route("**/api/projects/import_c/caption-preview", (r) => r.fulfill({ json: { words: [] } }));
  await page.goto("/studio/import_c");
  const parts = page.getByRole("list", { name: "Parts of the video" });
  await expect(parts.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Add a part of the original" }).click();
  await parts.getByLabel("To (seconds)").first().fill("8");
  await parts.getByLabel("To (seconds)").first().press("Enter");
  await parts.getByLabel("From (seconds)").nth(1).fill("12");
  await parts.getByLabel("From (seconds)").nth(1).press("Enter");
  const saved = () => (api.calls.filter((c) => c.method === "PUT" && c.path.endsWith("/metadata")).at(-1)?.body as { sequence?: unknown[] | null })?.sequence;
  await expect.poll(saved).toMatchObject([{ source: "self", inMs: 0, outMs: 8000 }, { source: "self", inMs: 12_000, outMs: 20_000 }]);
  await expect(page.getByText("16.0 s · the video plays these parts in order")).toBeVisible();
  await page.getByRole("button", { name: "Back to the original" }).click();
  await expect.poll(saved).toBeNull();
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect(parts.getByRole("listitem")).toHaveCount(2);
});
