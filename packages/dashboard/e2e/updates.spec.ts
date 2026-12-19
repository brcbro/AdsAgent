import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

/** The server answers in a shape this page doesn't know, as after an update, until `fixed` says the page was reloaded. */
async function brokenData(page: Page, servedBundle: string | null) {
  await mockApi(page);
  let loads = 0;
  await page.route("**/studio", async (route) => {
    if (route.request().resourceType() === "document") { loads++; return route.fallback(); }
    // The page asking which build the server has.
    return servedBundle ? route.fulfill({ contentType: "text/html", body: `<script type="module" src="/assets/${servedBundle}"></script>` }) : route.fallback();
  });
  await page.route("**/api/autopilot", (route) => (loads > 1 ? route.fallback() : route.fulfill({ json: { setup: null } })));
  return () => loads;
}

test("a page left open across an update loads the new version by itself", async ({ page }) => {
  const loads = await brokenData(page, "index-NEWBUILD.js");
  await page.goto("/studio");
  await expect(page.getByRole("heading", { level: 1, name: "Videos" })).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  expect(loads()).toBe(2);
});

test("an error in the current version is shown, not reloaded away", async ({ page }) => {
  const loads = await brokenData(page, null);
  await page.goto("/studio");
  await expect(page.getByText("Something went wrong")).toBeVisible();
  await page.waitForTimeout(1000);
  expect(loads()).toBe(1);
});
