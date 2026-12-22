// CLD-08 [web]: the cloud's public pages, with no request leaving them, and pricing from billing's price texts.
import { expect, test } from "@playwright/test";
import { BILLED_APP } from "./support";

test("CLD-08 pricing and privacy render without any third-party request", async ({ page }) => {
  const hosts = new Set<string>();
  page.on("request", (request) => hosts.add(new URL(request.url()).host));
  await page.goto("/pricing");
  await expect(page.locator("main")).toContainText("This server gives every account everything in aisus cloud.");
  await page.goto("/privacy");
  await expect(page.locator("main")).toContainText("Maps, not code");
  await expect(page.locator("pre")).toContainText('"title": "aisus cloud upload"');
  await page.goto("/gallery");
  await expect(page.locator("h1")).toHaveText("404");
  expect([...hosts]).toEqual(["127.0.0.1:3210"]);
});

test("CLD-08 the Free plan's Get Started opens the guide", async ({ page }) => {
  await page.goto("/pricing");
  await expect(page.locator("#free").getByRole("link", { name: "Get Started" })).toHaveAttribute("href", "https://aisus.dev/get-started");
});

test("CLD-08 the upload schema stays folded until Show the upload schema is clicked", async ({ page }) => {
  await page.goto("/privacy");
  const schema = page.locator("pre");
  await expect(schema).toBeHidden();
  await page.getByText("Show the upload schema").click();
  await expect(schema).toBeVisible();
});

test("CLD-08 Copy puts the whole upload schema on the clipboard, and the button then reads Copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/privacy");
  await page.getByText("Show the upload schema").click();
  await page.getByRole("button", { name: "Copy the upload schema" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(copied).title).toBe("aisus cloud upload");
});

test("CLD-08 the billed app's pricing shows Pro's and Team's price texts", async ({ page }) => {
  await page.goto(`http://127.0.0.1:${BILLED_APP}/pricing`);
  const pricing = page.locator("main");
  await expect(pricing).toContainText("Pro costs $5 a month for your own repositories.");
  await expect(pricing).toContainText("Team costs $10 per seat a month for an organization, with the team dashboard.");
});
