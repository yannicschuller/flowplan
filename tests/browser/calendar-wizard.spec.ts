import { test, expect, type Browser, type Locator } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { CalDavMock } from "../caldav-server-mock";

// "Kalender verbinden" as steps (components/calendar-wizard.tsx):
//   - the quick path: an iCal link pasted on the first step and "Verbinden"
//     – tested first; a link the server may not load is refused in words
//     and nothing is saved (the test server reaches no public calendar, so
//     a working link is checked by tests/scheduling-wizards.test.ts);
//   - the whole way with CalDAV against the local mock: access with a
//     wrong and a right app password (the password field stays a password
//     field and never reaches an address), the calendar, the database
//     view, the summary – the record lands in the CalDAV calendar;
//   - without a database, a new one is chosen (#1752): named like the
//     calendar, made with "Verbinden";
//   - a CalDAV account connected in the wizard and then cancelled is
//     disconnected again.
// Demo accounts connect no calendars: a real account with a session.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function account(browser: Browser, phone: boolean) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `calwiz:${uid}`, "Kalender Assistent", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  db.close();
  const context = await browser.newContext({
    locale: "de-DE",
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {}),
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const api = context.request;
  const command = async (data: Record<string, unknown>) => {
    const response = await api.post(`${origin}/api/command`, { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // The first visit gives the new account its workspace.
  const first = await context.newPage();
  await first.goto(`${origin}/#home`);
  await first.locator("aside.sidebar, .topbar").first().waitFor({ timeout: 30_000 });
  await first.close();
  const boot = await (await api.get(`${origin}/api/bootstrap`)).json();
  expect(boot.workspace?.id, "the account's workspace").toBeTruthy();
  return { context, api, command, boot };
}
const currentStep = (dialog: Locator) => dialog.getByRole("navigation", { name: "Schritte" }).locator('li[aria-current="step"]');

test("the quick path: an iCal link on the first step, refused in words when the server may not load it", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const phone = info.project.name === "mobile";
  const { context, api, command, boot } = await account(browser, phone);
  try {
    const journal = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Tagebuch", kind: "journal" });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${origin}/#settings/connections`);
    await page.getByRole("button", { name: "Kalender verbinden" }).click({ timeout: 30_000 });
    const wizard = page.getByRole("dialog", { name: "Kalender verbinden" });
    await expect(wizard.getByRole("radio", { name: /iCal-Link abonnieren/ })).toBeChecked();
    // The iCal field takes the focus; "Verbinden" waits for a link.
    await expect(wizard.getByLabel("iCal-Link", { exact: true })).toBeFocused();
    await expect(wizard.getByRole("button", { name: "Verbinden", exact: true })).toBeDisabled();
    if (phone) {
      await expect.poll(async () => Math.round((await wizard.boundingBox())!.width)).toBe(390);
      expect(await wizard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await wizard.getByLabel("iCal-Link", { exact: true }).fill("ftp://127.0.0.1:9/kalender.ics");
    // No web address: said in words before anything is asked.
    await wizard.getByRole("button", { name: "Verbinden", exact: true }).click();
    await expect(wizard.getByRole("alert")).toContainText("https://");
    // A webcal link of an address the server may not load: the server's reason, nothing saved.
    await wizard.getByLabel("iCal-Link", { exact: true }).fill("webcal://127.0.0.1/kalender.ics");
    await wizard.getByRole("button", { name: "Verbinden", exact: true }).click();
    await expect(wizard.getByRole("alert")).toContainText(/Interne Adressen|HTTPS|geladen/);
    await expect(wizard).toBeVisible();
    const settings = await (await api.get(`${origin}/api/pages/${journal.id}`)).json();
    expect(settings.journal.settings.icsUrl).toBe("");
    const status = await (await api.get(`${origin}/api/calendar-sync/status`)).json();
    expect(status.subscriptions).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("an iCal link as one's own calendar: name and colour, and the confirmation (#1924)", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const { context, boot } = await account(browser, info.project.name === "mobile");
  try {
    const page = await context.newPage();
    // The other server is played here: nothing leaves the machine.
    await page.route("**/api/calendar-sync/ical-test", (route) => route.fulfill({ json: { url: "https://cal.example.org/a.ics", name: "Proton", events: 12 } }));
    const added: Record<string, unknown>[] = [];
    await page.route("**/api/command", (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      if (body.action !== "icalCalendar.add") return route.continue();
      added.push(body);
      return route.fulfill({ json: { id: randomUUID(), name: body.name, events: 12 } });
    });
    await page.goto(`${origin}/#settings/connections`);
    await page.getByRole("button", { name: "Kalender verbinden" }).click({ timeout: 30_000 });
    const wizard = page.getByRole("dialog", { name: "Kalender verbinden" });
    // Without a journal the tile can be chosen too.
    await expect(wizard.getByRole("radio", { name: /iCal-Link abonnieren/ })).toBeChecked();
    await wizard.getByLabel("iCal-Link", { exact: true }).fill("webcal://cal.example.org/a.ics");
    await wizard.getByRole("button", { name: "Weiter einrichten" }).click();
    await wizard.getByRole("button", { name: "Verbindung testen" }).click();
    await expect(wizard.getByRole("status").filter({ hasText: "12 Termine gefunden" })).toBeVisible();
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(currentStep(wizard)).toContainText("Wo");
    await expect(wizard.getByLabel("Anzeigen in", { exact: true })).toHaveValue("");
    await expect(wizard.getByLabel("Name", { exact: true })).toHaveAttribute("placeholder", "Proton");
    await wizard.getByLabel("Name", { exact: true }).fill("Privat");
    await wizard.getByLabel("Farbe", { exact: true }).fill("#12b886");
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    await wizard.getByRole("button", { name: "Verbinden", exact: true }).click();
    await expect(wizard.getByText(/„Privat“ steht jetzt in „Alle Kalender“/)).toBeVisible();
    expect(added).toEqual([expect.objectContaining({ workspaceId: boot.workspace.id, url: "https://cal.example.org/a.ics", name: "Privat", color: "#12b886" })]);
  } finally {
    await context.close();
  }
});

test("the whole way with CalDAV: access, calendar, view, summary – and the record is in the calendar", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(120_000);
  const username = `anna${randomBytes(3).toString("hex")}`,
    password = randomBytes(18).toString("base64url");
  const mock = new CalDavMock(username, password);
  await mock.start();
  const { context, command, boot } = await account(browser, false);
  try {
    // A database with a calendar view.
    const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Termine Assistent", kind: "database" });
    const first = await (await context.request.get(`${origin}/api/pages/${created.id}`)).json();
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
    await command({ action: "row.create", pageId: created.id, cells: { title: "Planung", when: day } });

    const page = await context.newPage();
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto(`${origin}/#settings/connections`);
    await page.getByRole("button", { name: "Kalender verbinden" }).click({ timeout: 30_000 });
    const wizard = page.getByRole("dialog", { name: "Kalender verbinden" });
    // 1 Art: CalDAV.
    await wizard.locator('label[data-kind="caldav"]').click();
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    // 2 Zugang: a wrong password first – in words, and "Weiter" waits.
    await expect(currentStep(wizard)).toContainText("Zugang");
    await expect(wizard.locator("#step-dialog-title")).toBeFocused();
    await wizard.getByLabel("Server-Adresse").fill(mock.origin);
    await wizard.getByLabel("Benutzername").fill(username);
    await expect(wizard.getByLabel("App-Passwort")).toHaveAttribute("type", "password");
    await wizard.getByLabel("App-Passwort").fill("falsch");
    await wizard.getByRole("button", { name: "Verbinden und prüfen" }).click();
    await expect(wizard.getByRole("alert")).toContainText(/Benutzername oder App-Passwort abgelehnt/);
    await expect(wizard.getByRole("button", { name: "Weiter", exact: true })).toBeDisabled();
    await wizard.getByLabel("App-Passwort").fill(password);
    await wizard.getByRole("button", { name: "Verbinden und prüfen" }).click();
    const account = `${username}@${new URL(mock.origin).host}`;
    await expect(wizard.getByRole("status").filter({ hasText: `${account} verbunden (1 Kalender)` })).toBeVisible();
    // Accepted: the password is no longer held in the field.
    await expect(wizard.getByLabel("App-Passwort")).toHaveValue("");
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    // 3 Synchronisieren: the account's calendar, both ways.
    await expect(currentStep(wizard)).toContainText("Synchronisieren");
    await expect(wizard.getByLabel("Kalender", { exact: true })).toContainText("Arbeit");
    await expect(wizard).toContainText("In beide Richtungen");
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    // 4 Wo: the database, its calendar view picked.
    await expect(currentStep(wizard)).toContainText("Wo");
    await wizard.getByLabel("Datenbank", { exact: true }).selectOption(created.id);
    await expect(wizard.getByLabel("Ansicht", { exact: true })).toHaveValue("cal");
    await expect(wizard.getByRole("complementary", { name: "Deine Auswahl" })).toContainText("Termine Assistent");
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    // 5 Übersicht, then "Verbinden".
    await expect(currentStep(wizard)).toContainText("Übersicht");
    await expect(wizard.locator(".mw-summary.full")).toContainText(`CalDAV · ${account}`);
    await expect(wizard.locator(".mw-summary.full")).toContainText("Arbeit");
    await wizard.getByRole("button", { name: "Verbinden", exact: true }).click();
    await expect(wizard).toContainText("Verbunden und synchronisiert.");
    await wizard.getByRole("button", { name: "Fertig" }).click();
    await expect(wizard).toBeHidden();
    // The record is an event in the CalDAV calendar; the settings list the account.
    const events = [...mock.calendars.get("work")!.events.values()];
    expect(events).toHaveLength(1);
    expect(events[0].ics).toContain("SUMMARY:Planung");
    const row = page.getByRole("list", { name: "Verbundene Kalender" }).getByRole("listitem").filter({ hasText: account }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText("CalDAV");
    // The password never went into an address.
    expect(urls.filter((u) => u.includes(password))).toEqual([]);
  } finally {
    await context.close();
    await mock.stop();
  }
});

test("in the phone app the wizard leads to the device's calendars in the app's settings", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "mobile", "The phone app only.");
  const { context } = await account(browser, true);
  try {
    const page = await context.newPage();
    await page.addInitScript(`window.appSettingsOpened = 0;
      window.FlowplanApp = Object.freeze({ platform: "ios", version: "1.6.1", openSettings: () => { window.appSettingsOpened++; } });`);
    await page.goto(`${origin}/#settings/connections`);
    await page.getByRole("button", { name: "Kalender verbinden" }).click({ timeout: 30_000 });
    const wizard = page.getByRole("dialog", { name: "Kalender verbinden" });
    await wizard.locator('label[data-kind="device"]').click();
    await wizard.getByRole("button", { name: "App-Einstellungen öffnen" }).click();
    await expect(wizard).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { appSettingsOpened: number }).appSettingsOpened)).toBe(1);
  } finally {
    await context.close();
  }
});

test("without a database the wizard makes one, named like the calendar", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const phone = info.project.name === "mobile";
  const username = `cleo${randomBytes(3).toString("hex")}`,
    password = randomBytes(18).toString("base64url");
  const mock = new CalDavMock(username, password);
  await mock.start();
  const { context, api, command } = await account(browser, phone);
  try {
    // A new account has none; whatever it starts with goes to the trash.
    const databases = async () => (await (await api.get(`${origin}/api/bootstrap`)).json()).pages.filter((p: { kind: string; deleted_at: string | null }) => p.kind === "database" && !p.deleted_at) as { id: string; title: string; space_id: string }[];
    for (const p of await databases()) await command({ action: "page.delete", pageId: p.id });
    const page = await context.newPage();
    await page.goto(`${origin}/#settings/connections`);
    await page.getByRole("button", { name: "Kalender verbinden" }).click({ timeout: 30_000 });
    const wizard = page.getByRole("dialog", { name: "Kalender verbinden" });
    const next = wizard.getByRole("button", { name: "Weiter", exact: true });
    await wizard.locator('label[data-kind="caldav"]').click();
    await next.click();
    await wizard.getByLabel("Server-Adresse").fill(mock.origin);
    await wizard.getByLabel("Benutzername").fill(username);
    await wizard.getByLabel("App-Passwort").fill(password);
    await wizard.getByRole("button", { name: "Verbinden und prüfen" }).click();
    await expect(wizard.getByRole("status").filter({ hasText: "verbunden (1 Kalender)" })).toBeVisible();
    await next.click();
    await expect(currentStep(wizard)).toContainText("Synchronisieren");
    await next.click();
    // The new database is chosen already; an empty name holds "Weiter".
    await expect(wizard.getByLabel("Datenbank", { exact: true })).toHaveValue("new");
    const name = wizard.getByLabel("Name der Datenbank");
    await expect(name).toHaveValue("Arbeit");
    await name.fill("");
    await expect(next).toBeDisabled();
    await name.fill("Arbeitstermine");
    await expect(wizard.getByLabel("Bereich", { exact: true })).not.toHaveValue("");
    expect(await wizard.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await next.click();
    await expect(wizard.locator(".mw-summary.full")).toContainText("Arbeitstermine (neu)");
    expect(await databases(), "nothing is made before “Verbinden”").toEqual([]);
    await wizard.getByRole("button", { name: "Verbinden", exact: true }).click();
    await expect(wizard).toContainText("Verbunden und synchronisiert.");
    expect((await databases()).map((p) => p.title)).toEqual(["Arbeitstermine"]);
  } finally {
    await context.close();
    await mock.stop();
  }
});

test("an account connected in the wizard and then cancelled is disconnected again", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  const username = `ben${randomBytes(3).toString("hex")}`,
    password = randomBytes(18).toString("base64url");
  const mock = new CalDavMock(username, password);
  await mock.start();
  const { context, api } = await account(browser, false);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/#settings/connections`);
    await page.getByRole("button", { name: "Kalender verbinden" }).click({ timeout: 30_000 });
    const wizard = page.getByRole("dialog", { name: "Kalender verbinden" });
    await wizard.locator('label[data-kind="caldav"]').click();
    await wizard.getByRole("button", { name: "Weiter", exact: true }).click();
    await wizard.getByLabel("Server-Adresse").fill(mock.origin);
    await wizard.getByLabel("Benutzername").fill(username);
    await wizard.getByLabel("App-Passwort").fill(password);
    await wizard.getByRole("button", { name: "Verbinden und prüfen" }).click();
    await expect(wizard.getByRole("status").filter({ hasText: "verbunden (1 Kalender)" })).toBeVisible();
    const status = async () => (await (await api.get(`${origin}/api/calendar-sync/status`)).json()).connections.length;
    expect(await status()).toBe(1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog").or(page.getByRole("dialog").filter({ hasText: "wieder getrennt" })).last()).toContainText("wieder getrennt");
    await page.getByRole("button", { name: "Trennen", exact: true }).click();
    await expect(wizard).toBeHidden();
    await expect.poll(status).toBe(0);
  } finally {
    await context.close();
    await mock.stop();
  }
});
