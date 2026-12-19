import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

const words = "Das sind fünf und zwanzig Euro im Monat für dich".split(" ").map((word, i) => ({ word, startMs: i * 400, endMs: i * 400 + 400 }));

async function open(page: Page) {
  const api = await mockApi(page);
  await page.route("**/api/projects/proj_ready/caption-preview", (r) => r.fulfill({ json: { words } }));
  await page.route("**/caption-preview/video*", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto("/studio/proj_ready");
  await page.getByRole("tab", { name: "Captions" }).click();
  const saved = () => {
    const body = api.calls.filter((c) => c.method === "PUT" && c.path.endsWith("/metadata")).at(-1)?.body as { captionText?: { words: Array<{ word: string }> } | null } | undefined;
    return body?.captionText === null ? null : body?.captionText?.words.map((w) => w.word).join(" ");
  };
  return { api, saved, line: (n: number) => page.getByLabel(`Caption line ${n}`, { exact: true }) };
}

test("correcting a caption line, undoing it, and going back to the spoken words", async ({ page }) => {
  const { saved, line } = await open(page);
  await expect(line(1)).toHaveValue("Das sind fünf und zwanzig");
  await line(1).fill("Das sind 25");
  await line(1).press("Enter");
  await expect(line(2)).toBeFocused();
  await expect(line(2)).toHaveValue("Euro im Monat für dich");
  await expect.poll(saved).toBe("Das sind 25 Euro im Monat für dich");

  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).click();
  await expect(line(1)).toHaveValue("Das sind fünf und zwanzig");
  await expect.poll(saved).toBeNull();
  await page.getByRole("button", { name: "Redo (Ctrl+Shift+Z)" }).click();
  await page.getByRole("button", { name: "Use spoken words" }).click();
  await expect(line(1)).toHaveValue("Das sind fünf und zwanzig");
});

test("Escape drops what was typed, and Ctrl+Enter renders with it", async ({ page }) => {
  const { api, line } = await open(page);
  await line(1).fill("Falsch");
  await line(1).press("Escape");
  await expect(line(1)).toHaveValue("Das sind fünf und zwanzig");
  await line(1).fill("Das sind 25");
  await line(1).press("Control+Enter");
  await expect.poll(() => api.calls.find((c) => c.path.endsWith("/recaption"))).toBeTruthy();
  const sent = api.calls.find((c) => c.path.endsWith("/recaption"))!.body as { captionText: { words: Array<{ word: string }> } };
  expect(sent.captionText.words[2].word).toBe("25");
});
