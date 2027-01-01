import { test, expect } from "@playwright/test";
import { reachOf } from "./hit-reach";
import { switchOn } from "./workspace-modules";

// "Reagieren" and "Mehr" of a call on a phone: the bottom sheet of every menu
// there, with a title and rows a finger hits.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone", "camera"],
});

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

test("a call's menus are sheets on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Menus above the bar on larger screens (calls-media.spec.ts).");
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  const made = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Anruf am Handy", kind: "whiteboard" },
  });
  await page.goto(`/#page=${(await made.json()).id}`);
  // Phones do not show the button (they join from a meeting or a chat).
  await page.locator(".call-start").first().dispatchEvent("click", {}, { timeout: 30_000 });
  const panel = page.locator(".side-panel-call");
  await panel.getByRole("button", { name: "Direkt beitreten" }).click({ timeout: 15_000 });

  // The buttons on a tile, drawn small: a finger hits each (#2081).
  const onTile = panel.locator(".call-tile-action");
  await expect(onTile.first()).toBeVisible({ timeout: 30_000 });
  for (const button of await onTile.all()) {
    const { width, height } = await button.evaluate(reachOf);
    expect(Math.min(width, height), `${await button.getAttribute("aria-label")}: ${width} × ${height}`).toBeGreaterThanOrEqual(43);
  }

  await panel.getByRole("button", { name: "Reagieren oder Hand heben" }).click();
  const react = page.getByRole("dialog", { name: "Reagieren" });
  await expect(react.getByRole("heading", { name: "Reagieren" })).toBeVisible();
  for (const entry of await react.getByRole("menuitem").all()) expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await react.getByRole("menuitem", { name: "Hand heben" }).click();
  await expect(react).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Reagieren oder Hand senken" })).toBeVisible();

  await panel.getByRole("button", { name: "Mehr", exact: true }).click();
  const more = page.getByRole("dialog", { name: "Mehr" });
  await expect(more.getByRole("menuitemcheckbox", { name: "Nur Ton" })).toBeVisible();
  // What an entry opens comes after the sheet.
  await more.getByRole("menuitem", { name: "Geräte und Einstellungen" }).click();
  await expect(more).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Geräte und Einstellungen" })).toBeVisible();
});
