import { test, expect } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { CalDavMock } from "../caldav-server.test-utils";
import type { JsonMembers } from "../../modules/shared/json-value";

// A room's external calendar (#1472), on desktop and phone: an administrator
// connects a room to a CalDAV account (the local mock; the test server allows
// 127.0.0.1), a meeting is booked and turns up there, somebody there takes
// the same hour, and the administration shows it. Then it is disconnected
// and Flowplan's events are gone from there. An account, a room and a
// calendar of its own.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const database = () => {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("This spec writes into the server's database: it needs a throwaway data directory under /tmp.");
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
};
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, "") + "Z";

test("connect a room to a CalDAV calendar, book it, see who comes first", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const phone = info.project.name === "mobile";
  const roomName = `Trave ${randomBytes(3).toString("hex")}`;
  const username = `rooms${randomBytes(3).toString("hex")}`,
    password = randomBytes(18).toString("base64url");
  const mock = new CalDavMock(username, password);
  await mock.start();
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex"),
    roomId = randomUUID();
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `rooms:${uid}`, "Raum Verwaltung", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600_000);
  db.prepare("INSERT INTO rooms(id,name,capacity,time_zone,created_at,updated_at) VALUES(?,?,8,'Europe/Berlin',?,?)").run(roomId, roomName, Date.now(), Date.now());
  const context = await browser.newContext({
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    ...(phone && { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  try {
    await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name: string) => info.attach(name, { body: await page.screenshot(), contentType: "image/png" });
    const command = async (data: JsonMembers) => {
      const response = await context.request.post(`${origin}/api/command`, { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };

    await page.goto(`${origin}/#settings/instance/rooms`);
    const item = page.getByRole("listitem").filter({ hasText: roomName });
    await item.getByRole("button", { name: `Externer Kalender von ${roomName}` }).click({ timeout: 30_000 });
    const dialog = page.getByRole("dialog", { name: `Externer Kalender: ${roomName}` });
    await dialog.getByLabel("Server-Adresse").fill(mock.origin);
    await dialog.getByLabel("Benutzername").fill(username);
    // Refused first.
    await dialog.getByLabel("App-Passwort").fill("falsch");
    await dialog.getByRole("button", { name: "Kalender suchen" }).click();
    await expect(dialog.getByText(/abgelehnt/)).toBeVisible();
    await dialog.getByLabel("App-Passwort").fill(password);
    await dialog.getByRole("button", { name: "Kalender suchen" }).click();
    const calendars = dialog.getByRole("combobox", { name: "Kalender des Raums" });
    await expect(calendars.locator("option")).toHaveText(["Arbeit", "Geteilt (nur lesen) (nur lesen)"]);
    await expect(dialog.getByLabel("Buchungen aus Flowplan dort eintragen")).toBeChecked();
    await shot("connect");
    await dialog.getByRole("button", { name: "Verbinden", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Trennen" })).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toContainText("Arbeit");
    await expect(dialog).toContainText("CalDAV");
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

    // A meeting in three days, 10:00 in Berlin: written there without its title.
    const boot = await (await context.request.get(`${origin}/api/bootstrap`)).json();
    await command({ action: "workspace.modules", workspaceId: boot.workspace.id, turnOn: ["scheduling"] });
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const meeting = await command({ action: "scheduling.create", workspaceId: boot.workspace.id, title: "Geheimprojekt", start: `${day}T10:00`, timeZone: "Europe/Berlin", duration: 60, room: { id: roomId } });
    const events = () => [...mock.calendars.get("work")!.events.values()].map((e) => e.ics);
    await expect.poll(() => events().length, { timeout: 60_000 }).toBe(1);
    expect(events()[0]).toContain("SUMMARY:Belegt");
    expect(events()[0]).not.toContain("Geheim");

    // Somebody there takes the same hour: that calendar comes first.
    const start = /DTSTART:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/.exec(events()[0])!.slice(1).map(Number);
    const at = Date.UTC(start[0], start[1] - 1, start[2], start[3], start[4]);
    mock.putEvent("work", "clara.ics", ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:clara", `DTSTART:${utc(at + 900_000)}`, `DTEND:${utc(at + 2_700_000)}`, "SUMMARY:Vorstand", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));
    await dialog.getByRole("button", { name: "Jetzt lesen" }).click();
    await expect(dialog).toContainText("Doppelt vergeben", { timeout: 40_000 });
    await expect(dialog).toContainText("hat dann keinen Raum");
    await expect(dialog).toContainText("Raum Verwaltung");
    await dialog.getByText("Doppelt vergeben").scrollIntoViewIfNeeded();
    await shot("conflict");
    await dialog.locator(".button", { hasText: "Schließen" }).click();
    await expect(item).toContainText("1 Buchung überschneidet sich.");
    await shot("list");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // The organizer sees it at the meeting and in the inbox.
    await page.goto(`${origin}/#meeting/${meeting.id}`);
    await expect(page.locator(".room-taken")).toContainText("Ohne Raum", { timeout: 30_000 });
    await shot("meeting");
    await page.goto(`${origin}/#inbox`);
    await expect(page.getByText(`Kein Raum mehr: ${roomName} ist im externen Kalender belegt`).first()).toBeVisible({ timeout: 30_000 });

    // Disconnected: a booking of Flowplan's goes from there, the others stay.
    await command({ action: "scheduling.update", meetingId: meeting.id, start: `${day}T15:00`, timeZone: "Europe/Berlin", duration: 60 });
    await expect.poll(() => events().filter((e) => e.includes("SUMMARY:Belegt")).length, { timeout: 60_000 }).toBe(1);
    await page.goto(`${origin}/#settings/instance/rooms`);
    await item.getByRole("button", { name: `Externer Kalender von ${roomName}` }).click({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Trennen" }).click();
    await page.getByRole("button", { name: "Kalender trennen" }).click();
    await expect(dialog.getByLabel("Server-Adresse")).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => events().length, { timeout: 60_000 }).toBe(1);
    expect(events()[0]).toContain("Vorstand");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    db.prepare("DELETE FROM rooms WHERE id=?").run(roomId);
    db.prepare("DELETE FROM room_calendars WHERE room_id=?").run(roomId);
    db.close();
    await mock.stop();
  }
});
