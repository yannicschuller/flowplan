import { test, expect } from "@playwright/test";
import { z } from "zod";

// #1741: a page that cannot be stored does not hold the whole offline copy
// at its old date; the settings name it until an update has fetched it.
test("offline settings: an update without one page counts, and names the page", async ({ page, context }) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // A page of its own: the bootstrap also names pages in the trash, which
  // the offline copy leaves out.
  const broken = { id: "", title: `Offline fehlt ${Date.now()}` };
  const made = await page.request.post("/api/command", { headers: { origin }, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: broken.title } });
  expect(made.ok(), await made.text()).toBe(true);
  broken.id = (await made.json()).id;
  await page.goto("/#settings/devices");
  await page.getByRole("button", { name: "Auf diesem Gerät offline verfügbar machen" }).click();
  const status = page.getByTestId("offline-sync");
  await expect(status).toHaveText(/offline verfügbar\./, { timeout: 30_000 });
  const missed = page.getByTestId("offline-missed");
  await expect(missed).toHaveCount(0);

  const old = Date.now() - 12 * 24 * 60 * 60_000;
  const lastRefresh = async () => z.number().parse(await page.evaluate(async () => (await (await (await caches.open("flowplan-settings")).match("/__flowplan-offline"))!.json()).lastRefresh));
  await page.evaluate(async (time) => {
    const settings = await caches.open("flowplan-settings");
    const marker = await (await settings.match("/__flowplan-offline"))!.json();
    marker.lastRefresh = marker.since = time;
    await settings.put("/__flowplan-offline", new Response(JSON.stringify(marker), { headers: { "Content-Type": "application/json" } }));
  }, old);
  await context.route(`**/api/pages/${broken.id}`, (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
  await page.getByRole("button", { name: "Jetzt aktualisieren" }).click();
  await expect(status).toHaveText("Offline-Kopie aktualisiert.", { timeout: 30_000 });
  await expect(missed).toContainText("1 Inhalt konnte nicht gespeichert werden:");
  await expect(missed).toContainText(`${broken.title} (Fehler 500)`);
  expect(await lastRefresh()).toBeGreaterThan(old);

  await context.unroute(`**/api/pages/${broken.id}`);
  await page.getByRole("button", { name: "Jetzt aktualisieren" }).click();
  await expect(status).toHaveText("Offline-Kopie ist auf dem neuesten Stand.", { timeout: 30_000 });
  await expect(missed).toHaveCount(0);
  await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId: broken.id } });
});
