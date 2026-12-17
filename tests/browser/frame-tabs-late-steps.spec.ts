import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// A tab's history follows the browser's when an address change's hashchange
// arrives only after a newer one (modules/app-shell/ui/frame-tabs.tsx): a
// replaced step takes the tab's current entry, a pushed one stays a step,
// and Back lands where the browser does.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, string>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const tag = `${Date.now()}`;
  const create = async (title: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${tag}`, kind: "document" })).id;
  return { a: await create("Seite A"), b: await create("Seite B"), c: await create("Seite C"), tag };
}

const title = (page: Page) => page.locator(".split-primary textarea.page-title");

test.skip(({ isMobile }) => isMobile, "Tabs and their history are the desktop's.");

test("a replaced step whose hashchange comes after a newer push is Back's target", async ({ page }) => {
  const { a, b, c, tag } = await setup(page);
  await page.goto(`/#page=${a}`);
  await expect(title(page)).toHaveValue(`Seite A ${tag}`);
  // A replaced by B, then C pushed, before B's hashchange runs.
  await page.evaluate(({ b, c }) => {
    location.replace(`#page=${b}`);
    location.hash = `page=${c}`;
  }, { b, c });
  await expect(title(page)).toHaveValue(`Seite C ${tag}`);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`page=${b}$`));
  await expect(title(page)).toHaveValue(`Seite B ${tag}`);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`page=${b}$`));
});

test("a pushed step whose state was rewritten before a newer push stays Back's target", async ({ page }) => {
  const { a, b, c, tag } = await setup(page);
  await page.goto(`/#page=${a}`);
  await expect(title(page)).toHaveValue(`Seite A ${tag}`);
  // B pushed, its state rewritten at the same address, then C pushed,
  // before B's hashchange runs.
  await page.evaluate(({ b, c }) => {
    location.hash = `page=${b}`;
    history.replaceState(history.state, "", location.href);
    location.hash = `page=${c}`;
  }, { b, c });
  await expect(title(page)).toHaveValue(`Seite C ${tag}`);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`page=${b}$`));
  await expect(title(page)).toHaveValue(`Seite B ${tag}`);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`page=${b}$`));
});
