import { test, expect, type Browser } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Settings → Kalender & Issues as one list (components/calendar-connections.tsx,
// components/device-calendars-settings.tsx, components/caldav-profile.tsx):
// "Kalender verbinden" on top, each connected calendar a row with its status
// (a failed sync with its message) and a ⋯ menu with its actions, the device
// calendars in the same list; "Auf iPhone, iPad und Mac" folded with the
// number chosen, inside one row per view (database, view, space) grouped by
// workspace and a filter once there are more than eight; the issues below.
// On a phone nothing is wider than the screen. The lists are answered here.
// Demo accounts connect no calendars: a real account with a session.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function account(browser: Browser, phone: boolean) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `callist:${uid}`, "Kalender Liste", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  db.close();
  const context = await browser.newContext({
    locale: "de-DE",
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}),
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return context;
}

const hour = 3_600_000;
const mapping = (id: string, connectionId: string, pageTitle: string, calendarName: string, extra: Record<string, unknown> = {}) => ({
  id,
  connectionId,
  pageId: randomUUID(),
  pageTitle,
  pageDeleted: false,
  viewId: "calendar",
  viewName: "Monat",
  viewMissing: false,
  calendarId: calendarName,
  calendarName,
  lastSyncAt: Date.now() - hour / 12,
  lastError: null,
  failures: 0,
  nextAt: 0,
  events: 3,
  unsynced: {},
  ...extra,
});

test("settings: the connected calendars as one list, the iPhone picker folded with a filter", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(90_000);
  const phone = info.project.name === "mobile";
  const context = await account(browser, phone);
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const synced: string[] = [];
    await page.route("**/api/calendar-sync/run", async (route) => {
      synced.push((route.request().postDataJSON() as { id: string }).id);
      await route.fulfill({ json: { ok: true } });
    });
    // A calendar by iCal link (#1924): renamed and removed here.
    let ical: string | null = "Proton";
    const changed: Record<string, unknown>[] = [];
    await page.route("**/api/command", (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (!String(body.action).startsWith("icalCalendar.")) return route.continue();
      changed.push(body);
      ical = body.action === "icalCalendar.remove" ? null : String(body.name ?? ical);
      return route.fulfill({ json: { ok: true } });
    });
    await page.route("**/api/calendar-sync/status", (route) =>
      route.fulfill({
        json: {
          providers: [
            { id: "google", configured: true },
            { id: "microsoft", configured: false },
            { id: "caldav", configured: true },
          ],
          connections: [
            { id: "c-google", provider: "google", account: "anna@example.com", lastError: null, createdAt: Date.now() - 24 * hour },
            { id: "c-caldav", provider: "caldav", account: "anna@cloud.example.org", lastError: null, createdAt: Date.now() - 24 * hour },
          ],
          mappings: [
            mapping("m-google", "c-google", "Teamkalender", "Arbeit"),
            mapping("m-caldav", "c-caldav", "Privat", "Persönlich", { lastError: "Anmeldung abgelehnt (401).", failures: 2, nextAt: Date.now() + hour }),
          ],
          subscriptions: ical ? [{ id: "i1", name: ical, color: "#7950f2", host: "calendar.proton.me", workspaceId: "w1", workspace: "Firma", state: "failed" }] : [],
        },
      }),
    );
    // The colour chosen in Flowplan (#1737); null: the device's.
    let customColor: string | null = null;
    const colors: unknown[] = [];
    await page.route("**/api/device-calendars/color", async (route) => {
      const body = route.request().postDataJSON() as { color: string | null };
      colors.push(body);
      customColor = body.color;
      await route.fulfill({ json: { ok: true, customColor } });
    });
    await page.route("**/api/device-calendars", (route) =>
      route.fulfill({
        json: [{ deviceId: "d1", deviceName: "Annas iPhone", platform: "ios", calendarId: "home", title: "Zuhause", account: "iCloud", color: "#ff9500", customColor, databaseId: randomUUID(), databaseTitle: "Zuhause (iPhone)", lastSync: Date.now() - hour, count: 7 }],
      }),
    );
    const views = Array.from({ length: 10 }, (_, n) => ({
      pageId: randomUUID(),
      viewId: "calendar",
      page: n < 3 ? "Belegte Zeiten" : `Kalender ${n}`,
      view: "Kalender",
      space: n < 3 ? ["Design", "Technik", "Marketing"][n] : "Teamspace",
      workspace: n < 8 ? "Firma" : "Zuhause",
      syncing: n === 0,
    }));
    await page.route("**/api/calendar-profile", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { calendars: views } }) : route.continue()));
    await page.goto(`${origin}/#settings/connections`);

    // One list: two accounts and a device calendar, each with its status.
    const list = page.getByRole("list", { name: "Verbundene Kalender" });
    await expect(list).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Kalender verbinden" })).toBeVisible();
    await expect(list.getByText("Google Calendar")).toBeVisible();
    await expect(list.getByText("anna@example.com")).toBeVisible();
    await expect(list.getByText("Anmeldung abgelehnt (401).").first()).toBeVisible();
    await expect(page.getByRole("list", { name: "Gerätekalender" }).getByText("Zuhause", { exact: true })).toBeVisible();

    // The iCal calendar: its server, that it does not answer, rename, remove.
    const icals = page.getByRole("list", { name: "iCal-Kalender" });
    await expect(icals.getByText("calendar.proton.me")).toBeVisible();
    await expect(icals.getByText(/Antwortet gerade nicht/)).toBeVisible();
    await icals.getByRole("button", { name: "Aktionen für Proton" }).click();
    await page.getByRole("menuitem", { name: "Umbenennen" }).click();
    await page.getByRole("alertdialog").getByRole("textbox").fill("Privat (Proton)");
    await page.getByRole("alertdialog").getByRole("button", { name: "Speichern" }).click();
    await expect(icals.getByText("Privat (Proton)")).toBeVisible();
    await icals.getByRole("button", { name: "Aktionen für Privat (Proton)" }).click();
    await page.getByRole("menuitem", { name: "Entfernen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Entfernen" }).click();
    await expect(icals).toHaveCount(0);
    expect(changed).toEqual([
      { action: "icalCalendar.update", id: "i1", name: "Privat (Proton)" },
      { action: "icalCalendar.remove", id: "i1" },
    ]);

    // A device calendar's colour: the device's, then a chosen one, and back.
    const color = page.getByLabel("Farbe von Zuhause", { exact: true });
    await expect(color).toHaveValue("#ff9500");
    await color.fill("#34c759");
    await expect.poll(() => colors).toEqual([{ deviceId: "d1", calendarId: "home", color: "#34c759" }]);
    await expect(color).toHaveValue("#34c759");
    await page.getByRole("button", { name: "Aktionen für Zuhause" }).click();
    await page.getByRole("menuitem", { name: "Farbe des Geräts verwenden" }).click();
    await expect.poll(() => colors.at(-1)).toEqual({ deviceId: "d1", calendarId: "home", color: null });
    await expect(color).toHaveValue("#ff9500");

    // The ⋯ menu holds the actions.
    await page.getByRole("button", { name: "Aktionen für Google Calendar" }).click();
    // (On a phone the same items in the sheet.)
    const menu = page.getByRole("menu", { name: "Aktionen für Google Calendar" });
    await expect(menu.getByRole("menuitem", { name: "Synchronisierung beenden" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Trennen" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Jetzt synchronisieren" }).click();
    await expect.poll(() => synced).toEqual(["m-google"]);

    // "Auf iPhone, iPad und Mac": folded, the number chosen in its summary.
    const summary = page.getByText(/Kalenderansichten wählen/);
    await expect(summary).toContainText("1 gewählt");
    const filter = page.getByRole("searchbox", { name: "Kalenderansichten filtern" });
    await expect(filter).toBeHidden();
    await summary.click();
    await expect(filter).toBeVisible();
    // Databases of the same name are told apart by their space.
    await expect(page.getByRole("checkbox", { name: /Belegte Zeiten.*Technik/ })).toBeVisible();
    await expect(page.getByRole("group", { name: "Zuhause" })).toBeVisible();
    await filter.fill("marketing");
    await expect(page.getByRole("checkbox", { name: /Belegte Zeiten/ })).toHaveCount(1);
    await page.getByRole("checkbox", { name: /Marketing/ }).check();
    await expect(summary).toContainText("2 gewählt");

    // The issues stay a section of their own below.
    await expect(page.locator("#issues")).toBeVisible();

    if (phone) {
      // Nothing is wider than the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      const button = await page.getByRole("button", { name: "Kalender verbinden" }).boundingBox();
      expect(button!.x + button!.width).toBeLessThanOrEqual(390);
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("two devices' calendars are merged from the ⋯ menu", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const context = await account(browser, info.project.name === "mobile");
  try {
    const page = await context.newPage();
    const [first, second, workspaceId] = [randomUUID(), randomUUID(), randomUUID()];
    let merged: unknown = null;
    await page.route("**/api/device-calendars/merge", async (route) => {
      merged = route.request().postDataJSON();
      await route.fulfill({ json: { ok: true, databaseId: first, trashedDatabaseId: second } });
    });
    const link = (deviceId: string, deviceName: string, databaseId: string, standby = false) => ({ deviceId, deviceName, platform: "ios", calendarId: "home", title: "Zuhause", account: "iCloud", color: null, customColor: null, workspaceId, databaseId, databaseTitle: `Zuhause (${deviceName})`, lastSync: Date.now(), count: 7, standby });
    await page.route("**/api/device-calendars", (route) => route.fulfill({ json: [link("d1", "iPhone", first), merged ? { ...link("d2", "iPad", first, true), databaseTitle: "Zuhause (iPhone)" } : link("d2", "iPad", second)] }));
    await page.goto(`${origin}/#settings/connections`);
    await page.getByRole("button", { name: "Aktionen für Zuhause (iPad)" }).click({ timeout: 30_000 });
    await page.getByRole("menuitem", { name: "Zusammenführen mit „Zuhause“ (iPhone)" }).click();
    await page.getByRole("button", { name: "Zusammenführen", exact: true }).click();
    await expect.poll(() => merged).toEqual({ deviceId: "d2", calendarId: "home", into: { deviceId: "d1", calendarId: "home" } });
    await expect(page.getByText("Zusammengeführt · Termine kommen von „iPhone“")).toBeVisible();
  } finally {
    await context.close();
  }
});
