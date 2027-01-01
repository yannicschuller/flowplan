import { test, expect, type Browser } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";

// Meeting rooms (#1472), on desktop and phone: an administrator adds a room
// under Settings → Instance → Rooms, a meeting books it in the planning
// steps, a second meeting at the same time finds it taken (without a word
// about the first), a calendar's record books it for another hour and gives
// it back, and "Räume" shows the day. An account of its own with its own
// workspace; the rooms belong to the instance and are deleted afterwards.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const database = () => {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("This spec writes into the server's database: it needs a throwaway data directory under /tmp.");
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
};
const room = `Alster ${randomBytes(3).toString("hex")}`;
test.afterEach(() => {
  if (!process.env.FLOWPLAN_DATA_DIR) return;
  const db = database();
  db.prepare("DELETE FROM rooms WHERE name=?").run(room);
  db.close();
});

async function admin(browser: Browser, phone: boolean) {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `rooms:${uid}`, "Raum Verwaltung", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  db.close();
  const context = await browser.newContext({
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}),
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const first = await context.newPage();
  await first.goto(`${origin}/#home`);
  await first.locator("aside.sidebar, .topbar").first().waitFor({ timeout: 30_000 });
  await first.close();
  const command = async (data: Record<string, unknown>) => {
    const response = await context.request.post(`${origin}/api/command`, { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await context.request.get(`${origin}/api/bootstrap`)).json();
  await command({ action: "workspace.modules", workspaceId: boot.workspace.id, turnOn: ["scheduling"] });
  return { context, command, boot };
}

test("add a room, book it for a meeting and a record, see it taken", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  const { context, command, boot } = await admin(browser, phone);
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // For a look at the screens in the run's report.
    const shot = async (name: string) => info.attach(name, { body: await page.screenshot(), contentType: "image/png" });
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Settings → Instance → Rooms.
    await page.goto(`${origin}/#settings/instance/rooms`);
    await page.getByRole("button", { name: "Raum hinzufügen …" }).first().click({ timeout: 30_000 });
    const form = page.getByRole("dialog", { name: "Raum hinzufügen" });
    await form.getByLabel("Name", { exact: true }).fill(room);
    await form.getByLabel("Plätze", { exact: true }).fill("8");
    await form.getByLabel("Gebäude", { exact: true }).fill("Haus 1");
    await form.getByRole("checkbox", { name: "Kamera" }).check();
    // Minutes typed digit by digit: the 1 of 15 is below the minimum of 5.
    await form.getByRole("checkbox", { name: "Einchecken nötig" }).click();
    const minutes = form.getByLabel("Zeit zum Einchecken", { exact: true });
    await minutes.press("ControlOrMeta+a");
    await minutes.pressSequentially("15");
    await expect(minutes).toHaveValue("15");
    await minutes.fill("3");
    await minutes.press("Tab");
    await expect(minutes).toHaveValue("5");
    await form.getByRole("checkbox", { name: "Einchecken nötig" }).click();
    // The guest Wi-Fi for the room's display.
    await expect(form.getByRole("button", { name: "Speichern" })).toBeEnabled();
    await form.getByRole("button", { name: "QR-Code hinzufügen" }).click();
    await expect(form.getByRole("button", { name: "Speichern" })).toBeDisabled();
    await form.getByLabel("Titel", { exact: true }).fill("Gäste-WLAN");
    await form.getByLabel("Inhalt des QR-Codes").fill("WIFI:T:WPA;S:Gast;P:beispiel;;");
    await shot("room-form");
    await form.getByRole("button", { name: "Speichern" }).click();
    await expect(form).toBeHidden();
    const listed = page.getByRole("listitem").filter({ hasText: room });
    await expect(listed).toContainText("8 Plätze · Haus 1 · Bildschirm, Kamera");
    await fits();
    await shot("rooms-list");
    // The question before deleting says which room.
    await listed.getByRole("button", { name: `${room} löschen` }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText(`Raum „${room}“ löschen? Der Raum hat keine kommenden Buchungen.`);
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(ask).toHaveCount(0);
    await expect(listed).toBeVisible();
    const kept = (await (await context.request.get(`${origin}/api/rooms/admin`)).json()).rooms.find((r: { name: string }) => r.name === room);
    expect(kept.guestQr).toEqual([{ title: "Gäste-WLAN", text: "", qr: "WIFI:T:WPA;S:Gast;P:beispiel;;" }]);

    // A meeting two days ahead at 10:00 books it, with its title for the room.
    const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const wizard = page.getByRole("dialog", { name: "Meeting planen" });
    const plan = async (title: string) => {
      await page.getByRole("button", { name: "Meeting planen", exact: true }).first().click({ timeout: 30_000 });
      await wizard.getByLabel("Titel").fill(title);
      await wizard.getByRole("button", { name: "Weiter einrichten" }).click();
      await wizard.getByLabel("Datum").fill(day);
      await wizard.getByLabel("Beginn", { exact: true }).fill("10:00");
      await wizard.getByLabel("Ende", { exact: true }).fill("11:00");
    };
    await page.goto(`${origin}/#meetings`);
    await plan("Sprintplanung");
    const choice = wizard.getByRole("combobox", { name: "Raum" });
    const option = choice.locator("option", { hasText: room });
    await expect(option).toHaveText(`${room} · 8 Plätze · frei`);
    await choice.selectOption({ label: `${room} · 8 Plätze · frei` });
    await expect(wizard).toContainText("Haus 1");
    const show = wizard.getByRole("checkbox", { name: /Titel und Organisator am Raum-Display zeigen/ });
    await expect(show).not.toBeChecked();
    await show.check();
    await show.scrollIntoViewIfNeeded();
    await shot("wizard-room");
    await wizard.getByRole("button", { name: "Jetzt planen" }).or(wizard.getByRole("button", { name: "Planen", exact: true })).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Sprintplanung" })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".room-state-name")).toContainText(room);
    await fits();
    await shot("meeting");

    // The same hour again: taken, and not by what.
    await page.goto(`${origin}/#meetings`);
    await plan("Anderes Treffen");
    await expect(option).toHaveText(`${room} · 8 Plätze · belegt`);
    await expect(option).toBeDisabled();
    await expect(choice).not.toContainText("Sprintplanung");
    await wizard.getByLabel("Ende", { exact: true }).fill("12:00");
    await wizard.getByLabel("Beginn", { exact: true }).fill("11:00");
    await expect(option).toBeEnabled();

    // A calendar's record, at 14:00 in Berlin.
    const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Termine", kind: "database" });
    const { database: stored } = await (await context.request.get(`${origin}/api/pages/${created.id}`)).json();
    await command({
      action: "database.update",
      pageId: created.id,
      version: stored.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "when", name: "Beginn", type: "date" },
        { id: "until", name: "Ende", type: "date" },
      ],
      views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "when", endDateField: "until", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] }],
    });
    const row = await command({ action: "row.create", pageId: created.id, cells: { title: "Workshop", when: `${day}T12:00:00Z`, until: `${day}T13:00:00Z` } });
    await page.goto(`${origin}/#page=${created.id}&row=${row.id}`);
    const property = page.locator(".record-room");
    await property.getByRole("button", { name: /^Raum/ }).click({ timeout: 30_000 });
    const pick = page.getByRole("combobox", { name: "Raum" });
    await expect(pick.locator("option", { hasText: room })).toHaveText(/frei$/);
    await pick.selectOption({ label: `${room} · 8 Plätze · frei` });
    await expect(property).toContainText(room);
    const booking = async () => (await (await context.request.get(`${origin}/api/rooms/booking?page=${created.id}&row=${row.id}`)).json()).room;
    await expect.poll(async () => (await booking())?.name).toBe(room);
    await shot("record");

    // "Räume" on the meetings page: both hours of that day.
    await page.goto(`${origin}/#meetings`);
    await page.getByRole("button", { name: "Räume", exact: true }).click({ timeout: 30_000 });
    const rooms = page.getByRole("dialog", { name: "Räume" });
    await rooms.getByLabel("Tag", { exact: true }).fill(day);
    const line = rooms.getByRole("listitem").filter({ hasText: room });
    await expect(line).toContainText("Belegt: 10:00 – 11:00");
    await expect(line).not.toContainText("Sprintplanung");
    await expect(line).not.toContainText("Workshop");
    await shot("rooms-day");
    if (phone) expect(await rooms.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");

    // Given back.
    await page.goto(`${origin}/#page=${created.id}&row=${row.id}`);
    await property.getByRole("button", { name: /^Raum/ }).click({ timeout: 30_000 });
    await pick.selectOption({ label: "Kein Raum" });
    await expect.poll(booking).toBe(null);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
