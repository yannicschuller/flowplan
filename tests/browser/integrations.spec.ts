import { test, expect } from "@playwright/test";

test("tokens, calendar subscriptions, e-mail channel and admin backup work from the interface", async ({ page, playwright }, info) => {
  test.skip(info.project.name !== "desktop", "Settings flows are the same on mobile.");
  test.setTimeout(90_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  // Settings levels (#294): these settings are for experts.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.settingsLevel", level: "expert" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();

  // Personal API token: created once, then usable without the cookie.
  await page.goto("/#settings/api");
  const name = `Skript ${Date.now()}`;
  await page.getByRole("textbox", { name: "Name des Tokens" }).fill(name);
  await page.getByRole("combobox", { name: "Gültigkeit des Tokens" }).selectOption("90");
  await page.getByRole("button", { name: "Token erstellen" }).click();
  const token = (await page.locator(".integration-secret code").textContent())!.trim();
  expect(token).toMatch(/^fp_/);
  await expect(page.locator(".integration-list", { hasText: name })).toBeVisible();
  // With an end the security check has nothing to say about it; the table shows it.
  await expect(page.locator(".integration-list").getByRole("columnheader", { name: "Gültig bis" })).toBeVisible();
  const stored = ((await (await page.request.get("/api/tokens")).json()) as { name: string; created_at: number; expires_at: number }[]).find((entry) => entry.name === name)!;
  expect(Math.round((stored.expires_at - stored.created_at) / 86400_000)).toBe(90);
  const bare = await playwright.request.newContext({ baseURL: origin });
  const withToken = await bare.get("/api/bootstrap", { headers: { Authorization: `Bearer ${token}` } });
  expect(withToken.ok()).toBe(true);
  expect((await withToken.json()).user.id).toBe(boot.user.id);
  const readOnly = await bare.post("/api/command", {
    headers: { Authorization: `Bearer ${token}` },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "x" },
  });
  expect(readOnly.status()).toBe(403);
  expect((await bare.get("/api/bootstrap", { headers: { Authorization: "Bearer fp_wrongwrongwrongwrongwrong" } })).status()).toBe(401);
  // Revoking asks and names the token; it works until the answer.
  const works = async () => (await bare.get("/api/bootstrap", { headers: { Authorization: `Bearer ${token}` } })).status();
  const revoke = page.getByRole("button", { name: `Token ${name} widerrufen` });
  await revoke.click();
  const ask = page.getByRole("alertdialog", { name: new RegExp(`^API-Token „${name}“ widerrufen\\?`) });
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  expect(await works()).toBe(200);
  await revoke.click();
  await ask.getByRole("button", { name: "Widerrufen" }).click();
  await expect(revoke).toHaveCount(0);
  expect(await works()).toBe(401);

  // E-mail channel per notification kind: offered where the instance sends any.
  await page.route("**/api/bootstrap*", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const json = await response.json();
    await route.fulfill({ response, json: { ...json, instance: { ...json.instance, mail: true } } });
  });
  // The timed refresh every 10 s, as without the live signal (#383): the page
  // itself comes without the route, its next answer has it.
  await page.route("**/api/live?*", (route) => route.abort());
  await page.goto("/#settings/notifications");
  await page.reload();
  const mention = page.getByRole("switch", { name: "Erwähnungen per E-Mail" });
  await expect(mention).toBeChecked({ timeout: 30_000 });
  await mention.uncheck();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).notificationPrefs.mention.email).toBe(false);
  await mention.check();
  // An answer on its way is waited for: unroute() lets its request go on, and
  // the handler above then fails with "Route is already handled".
  await page.unrouteAll({ behavior: "wait" });

  // Calendar subscription of a calendar view.
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Abo ${Date.now()}` },
  });
  const db = (await created.json()).id as string;
  const row = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "row.create", pageId: db, cells: { title: "Kalendertermin", date: "2026-10-12" } },
  });
  expect(row.ok()).toBe(true);
  await page.goto(`/#page=${db}`);
  await page.locator(".database-tabs").getByRole("button", { name: "Kalender", exact: true }).click();
  await page.getByRole("button", { name: "Abonnieren" }).click();
  await page.getByRole("button", { name: "Link erzeugen" }).click();
  const url = await page.getByRole("textbox", { name: "Abo-Link" }).inputValue();
  expect(url).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]+\.ics$/);
  const ics = await bare.get(new URL(url).pathname);
  expect(ics.headers()["content-type"]).toContain("text/calendar");
  expect(await ics.text()).toContain("SUMMARY:Kalendertermin");
  await bare.dispose();

  // Administration: backup now, audit export, e-mail status.
  await page.goto("/#settings/instance/mail");
  await expect(page.getByRole("heading", { name: "E-Mail-Versand" })).toBeVisible();
  await page.goto("/#settings/instance/storage");
  await page.getByRole("button", { name: "Jetzt sichern" }).click();
  await expect(page.getByText("Sicherung erstellt.")).toBeVisible({ timeout: 20_000 });
  await page.goto("/#settings/instance/audit");
  await expect(page.getByRole("heading", { name: "Aktivitätsprotokoll", level: 1 })).toBeVisible();
  const csv = await page.request.get("/api/admin/audit.csv");
  expect(csv.headers()["content-type"]).toContain("text/csv");
  expect(await csv.text()).toContain("\"Zeitpunkt\";\"Person\"");
});
