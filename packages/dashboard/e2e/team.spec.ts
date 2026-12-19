import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

async function teamApi(page: Page) {
  const api = await mockApi(page);
  Object.assign(api.data.projects[0], { createdBy: "Anna Schmidt" });
  Object.assign(api.data.projects[1], { createdBy: "Jürgen" });
  Object.assign(api.data.team, {
    unattributed: 0,
    people: [
      { name: "Anna Schmidt", videos: 1, approvals: 0, chats: 1, lastActiveAt: ago(5) },
      { name: "Jürgen", videos: 1, approvals: 1, chats: 0, lastActiveAt: ago(60) },
    ],
    activity: [
      { id: "created:proj_ready", kind: "created", person: "Anna Schmidt", at: ago(5), title: "Trading FOMO — Hook A", projectId: "proj_ready" },
      { id: "changes_requested:proj_ready", kind: "changes_requested", person: "Jürgen", at: ago(60), title: "Trading FOMO — Hook A", projectId: "proj_ready", comment: "Lips out of sync" },
    ],
  });
  return api;
}
const named = (page: Page, name: string) => page.addInitScript((n) => localStorage.setItem("reviewerName", n), name);

test("the Team page shows everyone's videos and activity, and one person's on a click", async ({ page }) => {
  const api = await teamApi(page);
  await named(page, "jürgen");
  await page.goto("/team");
  const people = page.getByRole("list", { name: "People" });
  await expect(people.getByRole("button")).toHaveText([/Everyone/, /Jürgen \(you\)/, /Anna Schmidt/]);
  const videos = page.getByRole("list", { name: "Videos" });
  await expect(videos.getByTestId("made-by")).toHaveCount(2);
  await expect(page.getByText("asked for changes to")).toBeVisible();
  await people.getByRole("button", { name: /Anna/ }).click();
  await expect(page).toHaveURL(/person=Anna/);
  await expect(videos.getByTestId("made-by")).toHaveText(["by Anna Schmidt"]);
  await expect(page.getByText("asked for changes to")).toHaveCount(0);
  // A colleague's video opens like your own.
  await videos.getByRole("link", { name: /Trading FOMO/ }).click();
  await expect(page).toHaveURL(/\/studio\/proj_ready/);
  expect(api.unexpected).toEqual([]);
});

test("a new browser is asked for a name once, and it goes along with every request", async ({ page }) => {
  const api = await teamApi(page);
  await page.goto("/studio");
  const question = page.getByText("Add your name so your team");
  await page.getByRole("button", { name: "Add name" }).click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("  Jürgen  Groß ");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(question).toHaveCount(0);
  const before = api.calls.length;
  await page.reload();
  await expect(page.getByRole("list", { name: "Videos" })).toBeVisible();
  await expect(question).toHaveCount(0);
  // The browser loads videos and images itself, without the name; nothing is recorded for those.
  const after = api.calls.slice(before).filter((c) => !c.path.startsWith("/api/video/"));
  expect(after.length).toBeGreaterThan(0);
  expect([...new Set(after.map((c) => decodeURIComponent(c.user ?? "")))]).toEqual(["Jürgen Groß"]);
});

test("with a login the name comes from it: no question, and approvals can't carry another name", async ({ page }) => {
  const api = await teamApi(page);
  api.data.team.login = "Mia Weber";
  await page.goto("/team");
  await expect(page.getByRole("button", { name: /Mia Weber \(you\)/ })).toBeVisible();
  await expect(page.getByText("Add your name so your team")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /your name/ })).toHaveCount(0);
  await page.goto("/studio/proj_ready");
  await page.getByRole("button", { name: /Review/ }).first().click();
  const by = page.getByRole("dialog").getByLabel("Your name");
  await expect(by).toHaveValue("Mia Weber");
  await expect(by).not.toBeEditable();
});

test("Videos shows everyone's by default and can be narrowed to one maker", async ({ page }) => {
  await teamApi(page);
  await named(page, "Anna Schmidt");
  await page.goto("/studio");
  const videos = page.getByRole("list", { name: "Videos" });
  await expect(videos.getByTestId("made-by")).toHaveCount(2);
  await page.getByLabel("Made by").selectOption("Jürgen");
  await expect(videos.getByTestId("made-by")).toHaveText(["by Jürgen"]);
});

test("the Team page fits every width", async ({ page }) => {
  await teamApi(page);
  await page.goto("/team");
  await expect(page.getByRole("list", { name: "People" })).toBeVisible();
  for (const width of [360, 390, 640, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `page at ${width}px`).toBeLessThanOrEqual(0);
  }
});
