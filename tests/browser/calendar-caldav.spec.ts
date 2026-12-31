import { test, expect } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { CalDavMock } from "../caldav-server-mock";

// A CalDAV account (server address, username, app password) against the
// local mock (#460), listed in the settings, then a database view synced
// with its calendar through "Kalender-Sync". The test server allows 127.0.0.1
// (FLOWPLAN_CALDAV_ALLOW_PRIVATE in scripts/e2e-server.mjs).
test("connecting a CalDAV calendar in the settings and syncing a view with it", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  // Demo accounts do not connect calendars: a real account with a session.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `caldav:${uid}`, "Kalender Person", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  db.close();
  // Throwaway credentials of this run.
  const username = `anna${randomBytes(3).toString("hex")}`,
    password = randomBytes(18).toString("base64url");
  const mock = new CalDavMock(username, password);
  await mock.start();
  const context = await browser.newContext({ locale: "de-DE" });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    // The account (connected step by step in calendar-wizard.spec.ts), here
    // through the wizard's own request: a wrong password is refused.
    const connectDav = (pw: string) => context.request.post(`${origin}/api/calendar-sync/caldav`, { headers: { origin }, data: { url: mock.origin, username, password: pw } });
    const refused = await connectDav("falsch");
    expect(refused.ok()).toBe(false);
    expect(await refused.text()).toMatch(/App-Passwort abgelehnt|refused the username or app password/);
    expect((await connectDav(password)).ok()).toBe(true);
    const account = `${username}@${new URL(mock.origin).host}`;
    await page.goto(`${origin}/#settings/connections`);
    // The settings' list of calendars: a CalDAV row with the account.
    const row = page.getByRole("list", { name: "Verbundene Kalender" }).getByRole("listitem").filter({ hasText: account }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(row).toContainText("CalDAV");

    // A database with a calendar view, synced with the account's calendar.
    const api = context.request;
    const boot = await (await api.get(`${origin}/api/bootstrap`)).json();
    const command = async (data: Record<string, unknown>) => {
      const response = await api.post(`${origin}/api/command`, { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Termine CalDAV", kind: "database" });
    const first = await (await api.get(`${origin}/api/pages/${created.id}`)).json();
    await command({
      action: "database.update",
      pageId: created.id,
      version: first.database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "when", name: "Wann", type: "date" },
      ],
      views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "when", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] }],
    });
    const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await command({ action: "row.create", pageId: created.id, cells: { title: "Review", when: day } });
    await page.goto(`${origin}/#page=${created.id}`);
    await page.locator(".calendar-nav").waitFor();
    // In the database's "⋯" menu (#605).
    await page.getByRole("button", { name: "Weitere Werkzeuge" }).first().click();
    await menuLevel(page, "Verbindungen");
    await page.getByRole("menuitem", { name: "Kalender-Sync" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Konto")).toContainText(`CalDAV · ${account}`);
    await expect(dialog.getByLabel("Kalender", { exact: true })).toContainText("Arbeit");
    await dialog.getByRole("button", { name: "Verbinden", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Verbunden und synchronisiert.");
    // The record is an event in the CalDAV calendar now.
    const events = [...mock.calendars.get("work")!.events.values()];
    expect(events).toHaveLength(1);
    expect(events[0].ics).toContain("SUMMARY:Review");
    expect(events[0].ics).toContain(`DTSTART;VALUE=DATE:${day.replace(/-/g, "")}`);
    expect(mock.requests.find((r) => r.method === "PUT")?.ifNoneMatch).toBe("*");
    await expect(dialog).toContainText("1 Termine");

    // #964: with a second view, the sync's controls stay in sight whichever
    // view is picked, and the calendar is named as taken instead of a dead end.
    await page.keyboard.press("Escape");
    const current = await (await api.get(`${origin}/api/pages/${created.id}`)).json();
    await command({
      action: "database.update",
      pageId: created.id,
      version: current.database.version,
      fields: current.database.fields,
      views: [{ ...current.database.views[0], id: "cal2", name: "Planung" }, ...current.database.views],
    });
    await page.reload();
    await page.locator(".calendar-nav").waitFor();
    await page.getByRole("button", { name: "Weitere Werkzeuge" }).first().click();
    await menuLevel(page, "Verbindungen");
    await page.getByRole("menuitem", { name: "Kalender-Sync" }).click();
    // It starts on the synced view …
    await expect(dialog.getByLabel("Ansicht")).toHaveValue("cal");
    await expect(dialog.getByRole("button", { name: "Jetzt synchronisieren" })).toBeVisible();
    // … and picking the other one keeps the controls and offers the move.
    await dialog.getByLabel("Ansicht").selectOption("cal2");
    await expect(dialog.getByRole("button", { name: "Jetzt synchronisieren" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Synchronisierung beenden" })).toBeVisible();
    await expect(dialog.getByRole("note")).toContainText("Dieser Kalender wird schon mit der Ansicht „Kalender“ synchronisiert.");
    await dialog.getByRole("button", { name: "Hierher verschieben: „Planung“" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Verbunden und synchronisiert.");
    await expect(dialog.getByRole("note")).toHaveCount(0);
    await expect(dialog.locator(".calendar-sync-current")).toContainText("Planung");
    await dialog.getByRole("button", { name: "Synchronisierung beenden" }).click();
    await page.getByRole("alertdialog", { name: /^Synchronisierung beenden\?/ }).getByRole("button", { name: "Synchronisierung beenden" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Synchronisierung beendet.");
    await expect(dialog.getByRole("button", { name: "Verbinden", exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await mock.stop();
  }
});
