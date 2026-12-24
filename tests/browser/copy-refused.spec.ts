import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { viewTabs } from "./database-controls";

// #747: when the browser refuses the clipboard (plain-http instances, a
// denied permission), a copy button says so and selects the text to copy by
// hand – the calendar subscription used to report "Link kopiert." anyway.
test("the calendar subscription does not claim a refused copy", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1440) <= 767, "Desktop toolbar.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route((url) => url.pathname === "/", async (route) => {
    const response = await route.fetch();
    const policy = response.headers()["permissions-policy"];
    await route.fulfill({ response, headers: { ...response.headers(), "permissions-policy": `${policy}, clipboard-write=()` } });
  });
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Abo kopieren ${Date.now()}` },
  });
  const db = createdResult(await created.json()).id;
  await page.goto(`/#page=${db}`);
  await viewTabs(page).getByRole("button", { name: "Kalender", exact: true }).click();
  // "Abonnieren" sits in the header, on a phone in the calendar's options.
  await page.locator(".calendar-nav").first().waitFor();
  if (!(await page.getByRole("button", { name: "Abonnieren" }).isVisible()))
    await page.getByRole("button", { name: "Kalenderoptionen", exact: true }).click();
  await page.getByRole("button", { name: "Abonnieren" }).click();
  const dialog = page.getByRole("dialog", { name: "Kalender abonnieren" });
  await dialog.getByRole("button", { name: "Link erzeugen" }).click();
  const link = dialog.getByRole("textbox", { name: "Abo-Link" });
  await expect(link).toHaveValue(/\/api\/calendar\/.+\.ics$/);
  await dialog.getByRole("button", { name: "Kopieren" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Kopieren ging nicht – der Text ist markiert, kopiere ihn selbst." })).toBeVisible();
  await expect(dialog.getByText("Link kopiert.")).toHaveCount(0);
  await expect(link).toBeFocused();
  expect(await link.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0))).toBe(await link.inputValue());
  expect(errors).toEqual([]);
});
