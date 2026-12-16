import { z } from "zod";
import { test, expect } from "@playwright/test";

// #746: the meeting settings change at once and go back to what the server
// still has when saving fails (offline, expired session, server error).
test("meeting settings roll back a change that could not be saved", async ({ page }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const settings = async () =>
    z.looseObject({ retention: z.string(), consentRequired: z.boolean() }).parse(await (await page.request.get(`/api/meetings/settings?workspaceId=${boot.workspace.id}`)).json());
  const before = await settings();
  await page.goto("/#settings/meetings");
  const consent = page.getByRole("switch", { name: "Einwilligung erforderlich" });
  const audio = page.getByLabel("Audio", { exact: true });
  await expect(consent).toBeVisible({ timeout: 30_000 });
  await expect(consent).toHaveAttribute("aria-checked", String(before.consentRequired));
  await expect(audio).toHaveValue(before.retention);

  // Every save fails.
  let refused = 0;
  await page.route("**/api/meetings/settings", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    refused++;
    return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Gespeichert wurde nichts." }) });
  });
  await consent.click();
  await expect.poll(() => refused).toBe(1);
  await expect(consent).toHaveAttribute("aria-checked", String(before.consentRequired));
  const other = before.retention === "keep" ? "delete" : "keep";
  await audio.selectOption(other);
  await expect.poll(() => refused).toBe(2);
  // The styled Select puts a choice its owner did not take back after its
  // grace period (modules/ui/ui/select.tsx).
  await expect(audio).toHaveValue(before.retention, { timeout: 5000 });
  await expect(page.locator(".fp-select", { has: audio }).locator(".fp-select-value")).not.toHaveText(
    other === "keep" ? "Behalten" : "Nach dem Transkript löschen",
  );
  // With "Nach einigen Tagen löschen" refused, no "Tage" row is left behind.
  if (before.retention !== "days") {
    await audio.selectOption("days");
    await expect.poll(() => refused).toBe(3);
    await expect(page.getByLabel("Tage", { exact: true })).toHaveCount(0);
  }
  expect(await settings()).toMatchObject({ retention: before.retention, consentRequired: before.consentRequired });

  // Saved again: the change stays.
  await page.unroute("**/api/meetings/settings");
  await consent.click();
  await expect(consent).toHaveAttribute("aria-checked", String(!before.consentRequired));
  await expect.poll(async () => (await settings()).consentRequired).toBe(!before.consentRequired);
  await consent.click();
  await expect.poll(async () => (await settings()).consentRequired).toBe(before.consentRequired);
});
