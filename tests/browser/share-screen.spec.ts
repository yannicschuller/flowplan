import { test, expect, type Page } from "@playwright/test";
import type { JsonMembers } from "../../modules/shared/json-value";

declare global {
  interface Window {
    __screen?: MediaStreamTrack;
  }
}

// The page a laptop shares its screen from (#1477, /share-screen/<code>):
// no account; the server's refusals, then – with its answers played, the
// test server has no media server – the way from the code to choosing a
// screen, and what the page says when sharing ends or cannot begin.
// The screen is a stand-in (getDisplayMedia answers with a drawn picture).
function fakeScreen() {
  if (!navigator.mediaDevices) return;
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement("canvas");
    canvas.getContext("2d")!.fillRect(0, 0, 10, 10);
    const stream = canvas.captureStream(5);
    window.__screen = stream.getVideoTracks()[0];
    return stream;
  };
}
type Answer = { status: number; json: JsonMembers };
const next = (page: Page) => page.getByRole("button", { name: "Weiter" });

test("a wrong code is refused by the server, without an account or a hint", async ({ page }) => {
  await page.context().clearCookies();
  await page.addInitScript(fakeScreen);
  await page.goto("/share-screen/7k-4m2 QXP");
  const code = page.getByLabel("Code auf dem Display");
  await expect(code).toHaveValue("7K4M 2QXP");
  await code.fill("12");
  await expect(next(page)).toBeDisabled();
  await code.fill("zzzzzzzz");
  await next(page).click();
  await expect(page.locator(".meet-error")).toBeVisible();
  await expect(page.getByLabel("Dein Name")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("code, name, screen; stopped at the display, the page says so", async ({ page }) => {
  await page.addInitScript(fakeScreen);
  const asked: JsonMembers[] = [];
  let start: Answer = { status: 200, json: { display: "Alster", room: "share.x", media: { url: "ws://127.0.0.1:9", token: "none" } } };
  await page.route("**/api/share-screen/*", async (route) => {
    const action = new URL(route.request().url()).pathname.split("/").pop();
    const body: JsonMembers = route.request().postDataJSON();
    asked.push({ action, ...body });
    if (action === "open") return route.fulfill({ json: { ticket: "ticket-1", display: "Alster", expiresAt: 0 } });
    if (action === "start") return route.fulfill(start);
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/share-screen/7K4M2QXP");
  // The address only fills the code in; the person goes on.
  await expect(next(page)).toBeEnabled({ timeout: 30_000 });
  expect(asked).toEqual([]);
  await next(page).click();
  await expect(page.getByRole("heading", { name: "Alster" })).toBeVisible();
  const choose = page.getByRole("button", { name: "Bildschirm auswählen" });
  await expect(choose).toBeDisabled();
  await page.getByLabel("Dein Name").fill("Ben");
  await choose.click();
  // No media server answers there: said, and tried again with the button;
  // the screen is not captured meanwhile.
  await expect(page.getByRole("alert").filter({ hasText: "Der Medienserver ist gerade nicht erreichbar" })).toBeVisible({ timeout: 40_000 });
  expect(asked).toContainEqual({ action: "start", ticket: "ticket-1", name: "Ben" });
  expect(await page.evaluate(() => window.__screen?.readyState)).toBe("ended");

  start = { status: 410, json: { error: "Das Teilen ist beendet.", code: "ended" } };
  await choose.click();
  await expect(page.getByRole("heading", { name: "Das Teilen ist beendet" })).toBeVisible();
  await page.getByRole("button", { name: "Erneut teilen" }).click();
  await expect(page.getByLabel("Code auf dem Display")).toHaveValue("");
});
