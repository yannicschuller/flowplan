import { test, expect, type Browser, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Booking pages (#1655): a member adds an appointment type and switches the
// page on in the settings; a visitor without an account chooses a time,
// answers the question and confirms through the link of the e-mail – which
// opening alone does not do –, moves the appointment and cancels it.
//
// The specs' servers send no e-mail, and booking pages need it. As in
// unconfirmed-deletion.spec.ts one more server of the same build runs with
// SMTP_HOST at a closed local port: the e-mails stay in its queue, where the
// spec reads the link. Every day of the week is free around the clock, so
// nothing depends on today's date.
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const port = Number(new URL(base).port || 80) + 70;
const origin = `http://127.0.0.1:${port}`;
const dataDir = `${process.env.FLOWPLAN_DATA_DIR}appointments`;

function withDb<T>(fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
const linkFor = (email: string) =>
  withDb((db) => {
    const mails = db.prepare("SELECT text FROM mail_queue WHERE recipient=? ORDER BY seq").all(email) as { text: string }[];
    return /https?:\/\/[^\s/]+(\/book\/m\/[^\s"<]+)/.exec(mails.at(-1)?.text || "")?.[1] || "";
  });

let server: ChildProcess | null = null;
test.beforeAll(async () => {
  if (!process.env.FLOWPLAN_DATA_DIR) return;
  test.setTimeout(120_000);
  server = spawn(process.execPath, ["scripts/e2e-server.mjs"], {
    env: { ...process.env, PORT: String(port), FLOWPLAN_DATA_DIR: dataDir, APP_URL: origin, SMTP_HOST: "127.0.0.1", SMTP_PORT: "9", SMTP_FROM: "Flowplan <flowplan@example.test>" },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${origin}/api/health`)).ok) return;
    } catch {}
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error("The server with e-mail did not start.");
});
test.afterAll(async () => {
  if (!server) return;
  const stopped = new Promise((done) => server!.once("exit", done));
  server.kill("SIGTERM");
  await stopped;
});

// An owner of the demo's workspace, with the building block on.
async function host(page: Page, browser: Browser, phone: boolean) {
  await page.request.post(`${origin}/api/auth/demo`, { headers: { origin } });
  const boot = await (await page.request.get(`${origin}/api/bootstrap`)).json();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  withDb((db) => {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Mara Termin", `${uid}@test.invalid`, Date.now());
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "owner");
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  });
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    isMobile: phone,
    hasTouch: phone,
    locale: "de-DE",
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const command = async (data: Record<string, unknown>) => {
    const r = await context.request.post(`${origin}/api/command`, { data, headers: { origin } });
    expect(r.ok(), await r.text()).toBe(true);
    return await r.json();
  };
  await command({ action: "workspace.modules", workspaceId: boot.workspace.id, turnOn: ["scheduling", "appointments"] });
  return { context, command, workspaceId: boot.workspace.id as string };
}

test("setting up a page, booking, confirming, moving and cancelling without an account", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  const { context, command, workspaceId } = await host(page, browser, phone);
  const visitor = await browser.newContext({ viewport: page.viewportSize(), isMobile: phone, hasTouch: phone, locale: "de-DE", timezoneId: "America/New_York" });
  const errors: string[] = [];
  // The gallery's server sends no e-mail and has no such page: the pictures
  // of the visitor's steps are in this spec's report.
  const picture = async (of: Page, name: string) => info.attach(name, { body: await of.screenshot({ fullPage: true, animations: "disabled" }), contentType: "image/png" });
  try {
    // ---- The member's settings
    const slug = `mara-${randomBytes(4).toString("hex")}`;
    const own = await context.newPage();
    own.on("pageerror", (e) => errors.push(e.message));
    await own.goto(`${origin}/#settings/appointments`);
    await own.getByRole("button", { name: "Terminart hinzufügen" }).click({ timeout: 30_000 });
    const dialog = own.getByRole("dialog"); // its title is the name being typed
    // Closed without saving, a new type is gone again; typed text is asked about.
    const typeCount = () => withDb((db) => (db.prepare("SELECT COUNT(*) n FROM appt_types t JOIN appt_pages p ON p.id=t.page_id JOIN users u ON u.id=p.user_id WHERE u.name='Mara Termin' AND t.enabled<>0").get() as { n: number }).n);
    const bookable = typeCount();
    await dialog.getByLabel("Name", { exact: true }).fill("Doch nicht");
    expect(typeCount()).toBe(bookable);
    await own.keyboard.press("Escape");
    const question = own.getByRole("alertdialog");
    await question.getByRole("button", { name: "Abbrechen" }).click();
    await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("Doch nicht");
    await dialog.getByRole("button", { name: "Verwerfen", exact: true }).click();
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await expect(own.getByRole("dialog")).toHaveCount(0);
    await expect(own.getByText("Noch keine Terminart")).toBeVisible();
    await own.getByRole("button", { name: "Terminart hinzufügen" }).click();
    await dialog.getByLabel("Name", { exact: true }).fill("Kennenlernen");
    // On phones the fields of a card have one width.
    if (phone) expect((await dialog.getByLabel("Name", { exact: true }).boundingBox())!.width).toBeCloseTo((await dialog.getByLabel("Beschreibung", { exact: true }).boundingBox())!.width, 0);
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toContainText("Gespeichert");
    await own.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(own.getByRole("button", { name: /^Kennenlernen/ })).toContainText("Buchbar");
    await own.getByRole("textbox", { name: "Ende der Adresse" }).fill(slug);
    await own.getByRole("button", { name: "Speichern", exact: true }).click();
    await own.getByRole("switch", { name: "Buchungsseite einschalten" }).click();
    await expect(own.getByRole("link", { name: `${origin}/book/${slug}` })).toBeVisible();

    await picture(own, "1-settings");

    // Free around the clock, with a question.
    const settings = await (await context.request.get(`${origin}/api/scheduling/appointments?workspace=${workspaceId}`)).json();
    const weekly = Object.fromEntries(["1", "2", "3", "4", "5", "6", "7"].map((d) => [d, [["00:00", "24:00"]]]));
    await command({ action: "appointments.update", typeId: settings.types[0].id, slug: "kennenlernen", weekly, notice: 0, place: { kind: "address", value: "Hauptstr. 1" }, questions: [{ id: "topic", label: "Worum geht es?", kind: "short", required: true }] });

    // ---- The visitor
    const guest = await visitor.newPage();
    guest.on("pageerror", (e) => errors.push(e.message));
    guest.on("console", (m) => m.type() === "error" && /Content Security Policy/i.test(m.text()) && errors.push(m.text()));
    expect((await guest.goto(`${origin}/book/${slug}-x`))?.status()).toBe(404);
    await guest.goto(`${origin}/book/${slug}`);
    await expect(guest.getByRole("heading", { level: 1, name: "Mara Termin" })).toBeVisible();
    await picture(guest, "2-page");
    // Times that do not load are not "nothing free" (#2027).
    await guest.route("**/slots?*", (route) => route.abort("connectionreset"));
    await guest.getByRole("link", { name: /Kennenlernen/ }).click();
    const times = guest.locator(".booking-times");
    const again = guest.getByRole("button", { name: "Erneut versuchen" });
    await expect(again).toBeVisible({ timeout: 15_000 });
    await expect(guest.locator("main")).not.toContainText(/nichts frei|Keine freien Zeiten/);
    await guest.unroute("**/slots?*");
    await again.click();
    await expect(again).toHaveCount(0);
    await expect(times.getByRole("button").first()).toBeVisible({ timeout: 15_000 });
    await expect(guest.getByLabel("Zeitzone")).toHaveValue("America/New_York");
    // The calendar with the keyboard: the next free day.
    const grid = guest.getByRole("grid", { name: "Tag wählen" });
    const firstDay = await grid.locator(".booking-day").first().getAttribute("data-date");
    await grid.locator(".booking-day").first().focus();
    await guest.keyboard.press("ArrowRight");
    await expect(guest.locator(".dp-day:focus")).not.toHaveAttribute("data-date", firstDay!);
    await expect(grid.locator(".booking-day").first()).toBeVisible({ timeout: 15_000 });
    await guest.keyboard.press("Enter");
    // The chosen day is drawn as large as the free ones, with the same gap around it.
    await expect(grid.locator(".booking-day.selected")).toBeVisible();
    const drawn = await grid.evaluate((el) => [".booking-day.selected", ".booking-day:not(.selected)"].map((day) => el.querySelector(day)!.clientWidth));
    expect(drawn[0]).toBe(drawn[1]);
    await picture(guest, "3-times");
    const chosenDay = times.getByRole("heading");
    const dayName = (await chosenDay.textContent())!;
    await times.getByRole("button").last().click();
    await guest.getByLabel("Dein Name").fill("Eva Gast");
    // "Back" returns to the times of the chosen day, and what was typed stays.
    await guest.goBack();
    await expect(times.getByRole("button").last()).toBeVisible({ timeout: 15_000 });
    await expect(chosenDay).toHaveText(dayName);
    await expect(chosenDay).toBeFocused();
    await times.getByRole("button").last().click();
    await expect(guest.getByLabel("Dein Name")).toHaveValue("Eva Gast");
    await guest.getByRole("button", { name: "Andere Zeit wählen" }).click();
    await expect(chosenDay).toHaveText(dayName, { timeout: 15_000 });
    await expect(times.locator(":focus"), "back at the times").toHaveCount(1, { timeout: 15_000 });
    await times.getByRole("button").last().click();
    const email = `eva-${randomBytes(4).toString("hex")}@example.test`;
    await guest.getByLabel("Deine E-Mail-Adresse").fill(email);
    await guest.getByLabel("Worum geht es?").fill("Ein Boot");
    await picture(guest, "4-details");
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scrolling").toBe(true);
    await guest.getByRole("button", { name: "Termin anfragen" }).click();
    await expect(guest.getByRole("heading", { name: "Fast fertig: Bestätige deinen Termin" })).toBeFocused({ timeout: 30_000 });

    // The link: opening it twice confirms nothing.
    await expect.poll(() => linkFor(email)).toMatch(/^\/book\/m\//);
    const link = linkFor(email);
    const state = () => withDb((db) => (db.prepare("SELECT b.state FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE v.email=?").get(email) as { state: string }).state);
    await guest.goto(origin + link);
    await expect(guest.getByRole("button", { name: "Termin bestätigen" })).toBeVisible();
    await guest.reload();
    await expect(guest.getByRole("button", { name: "Termin bestätigen" })).toBeVisible();
    expect(state()).toBe("held");
    await picture(guest, "5-confirm");
    await guest.getByRole("button", { name: "Termin bestätigen" }).click();
    await expect(guest.getByRole("heading", { name: "Dein Termin ist gebucht" })).toBeVisible();
    await picture(guest, "6-booked");
    expect(state()).toBe("confirmed");

    // The member sees who booked, with the answer.
    await own.goto(`${origin}/#meetings`);
    // Shown before the way back, or the settings stay open with the list from before.
    await expect(own.getByRole("heading", { level: 1, name: "Meetings" })).toBeVisible({ timeout: 15_000 });
    await own.goto(`${origin}/#settings/appointments`);
    await own.getByRole("link", { name: "Eva Gast" }).click();
    await expect(own.getByText("Ein Boot")).toBeVisible({ timeout: 15_000 });
    await expect(own.getByRole("link", { name: email })).toBeVisible();
    // In person: the address as the place, no call.
    await expect(own.getByText("Hauptstr. 1")).toHaveCount(1);
    await expect(own.getByRole("button", { name: "Beitreten" })).toHaveCount(0);
    await picture(own, "7-meeting");

    // Moving, then cancelling with a reason.
    // Each part starts at its heading, and gives the focus back (#2025).
    await guest.getByRole("button", { name: "Absagen", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Termin wirklich absagen?" })).toBeFocused();
    await guest.getByRole("button", { name: "Behalten" }).click();
    await expect(guest.getByRole("button", { name: "Absagen", exact: true })).toBeFocused();
    await guest.getByRole("button", { name: "Verschieben", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Neue Zeit wählen" })).toBeFocused();
    await expect(times.getByRole("button").first()).toBeVisible({ timeout: 15_000 });
    await times.getByRole("button").first().click();
    await guest.getByRole("button", { name: "Auf diese Zeit verschieben" }).click();
    await expect(guest.getByText(/^Verschoben\. Mara Termin bekommt Bescheid/)).toBeVisible();
    await guest.getByRole("button", { name: "Absagen", exact: true }).click();
    await guest.getByLabel("Grund").fill("Krank");
    await guest.getByRole("button", { name: "Ja, absagen" }).click();
    await expect(guest.getByRole("heading", { name: "Dieser Termin ist abgesagt" })).toBeVisible();
    expect(state()).toBe("cancelled");
    expect(await visitor.cookies(), "no cookies").toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await visitor.close();
    await context.close();
  }
});

// The connected calendars (#1666) in the settings. No calendar provider is
// reached: the answers about them are made up, what the page sends is kept.
test("choosing calendars, connecting an account and answering a change made in the calendar", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const { context } = await host(page, browser, info.project.name === "mobile");
  const google = randomUUID(),
    start = Date.UTC(2031, 0, 13, 9);
  const calendars = { off: false, providers: ["google", "caldav"], accounts: [{ id: google, provider: "google", account: "mara@example.test", reads: true, enters: false, ended: false, synced: false }], calendars: [] as Record<string, unknown>[] };
  const booking = { id: randomUUID(), meetingId: null, type: "Kennenlernen", name: "Eva Gast", email: "eva@example.test", start, end: start + 1_800_000, state: "confirmed", question: { found: "moved", start: start + 3_600_000, end: start + 5_400_000, canMove: true } as unknown };
  const sent: Record<string, unknown>[] = [];
  try {
    await context.route("**/api/scheduling/appointments?*", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), calendars, upcoming: [booking] } });
    });
    await context.route("**/api/calendar-sync/account?*", (route) => route.fulfill({ json: { calendars: [{ id: "main", name: "Privat", writable: true }, { id: "team", name: "Team", writable: false }] } }));
    await context.route("**/api/calendar-sync/connect/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>Anbieter</title>" }));
    await context.route("**/api/command", async (route) => {
      const body = route.request().postDataJSON() as { action: string; busy?: { connection: string; calendar: string }[] };
      if (!body.action.startsWith("appointments.calendar")) return await route.fallback();
      sent.push(body);
      if (body.busy) calendars.calendars = body.busy.map((c) => ({ ...c, name: c.calendar === "main" ? "Privat" : "Team", busy: true, target: false, failing: false, closed: false }));
      if (body.action === "appointments.calendarAnswer") booking.question = null;
      await route.fulfill({ json: { ok: true } });
    });
    const own = await context.newPage();
    await own.goto(`${origin}/#settings/appointments`);
    const group = own.locator("#appointment-calendars");
    await group.getByLabel("Privat").click({ timeout: 30_000 });
    await expect.poll(() => sent.at(-1)).toEqual({ action: "appointments.calendars", busy: [{ connection: google, calendar: "main" }] });
    await expect(group.getByLabel("Privat")).toBeChecked();
    expect(await own.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scrolling").toBe(true);

    // Moved in the calendar: nothing happens before the answer.
    const question = own.getByRole("group", { name: "Im Kalender geändert" });
    await expect(question).toContainText("Die Buchung gilt noch zur alten Zeit");
    await question.getByRole("button", { name: "Buchung verschieben" }).click();
    await expect(question).toBeHidden();
    expect(sent.at(-1)).toMatchObject({ action: "appointments.calendarAnswer", bookingId: booking.id, answer: "move", start: start + 3_600_000 });

    await group.getByRole("button", { name: "CalDAV verbinden" }).click();
    await expect(group.getByLabel("App-Passwort")).toHaveAttribute("type", "password");
    await group.getByRole("button", { name: "Abbrechen" }).click();

    // Connecting for the booking page asks for busy times only.
    const asked = own.waitForRequest(/\/api\/calendar-sync\/connect\/google/);
    await group.getByRole("button", { name: /Google Calendar verbinden/ }).click();
    expect(new URL((await asked).url()).searchParams.get("for")).toBe("busy");
  } finally {
    await context.close();
  }
});

// The additions (#1667) against the real server: a link for one booking that
// fills in the form, one's own words afterwards, and what is left of the link
// for a second person. A booking of the past is set in the database.
test("a one-time link fills in the form, books once and shows one's own text; a no-show is marked and undone", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  const { context, command, workspaceId } = await host(page, browser, phone);
  const visitor = await browser.newContext({ viewport: page.viewportSize(), isMobile: phone, hasTouch: phone, locale: "de-DE" });
  const picture = async (of: Page, name: string) => info.attach(name, { body: await of.screenshot({ fullPage: true, animations: "disabled" }), contentType: "image/png" });
  const noOverflow = async (of: Page) => expect(await of.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scrolling").toBe(true);
  try {
    const slug = `mara-${randomBytes(4).toString("hex")}`;
    const weekly = Object.fromEntries(["1", "2", "3", "4", "5", "6", "7"].map((d) => [d, [["00:00", "24:00"]]]));
    await command({
      action: "appointments.create", workspaceId, name: "Kennenlernen", slug: "kennenlernen", weekly, notice: 0, confirm: false, place: { kind: "address", value: "Hauptstr. 1" },
      questions: [{ id: "topic", label: "Worum geht es?", kind: "short", required: true }],
      after: { kind: "text", text: "Bis bald! [So findest du uns](https://example.com/weg)" },
    });
    await command({ action: "appointments.page", workspaceId, slug, enabled: true });

    const own = await context.newPage();
    await own.goto(`${origin}/#settings/appointments`);
    const links = own.locator("#appointment-links");
    await links.getByLabel("Notiz, nur für dich").fill("Für Eva");
    await links.getByRole("button", { name: "Link erstellen" }).click();
    const url = (await links.locator(".booking-link-made .booking-url").textContent())!;
    expect(url).toContain("/book/link/");
    await expect(links.getByRole("listitem")).toContainText("Offen");
    await noOverflow(own);
    await picture(own, "1-link");

    // The type's new tabs.
    await own.getByRole("button", { name: /^Kennenlernen/ }).click();
    const dialog = own.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Zeiten" }).click();
    await dialog.getByLabel("Land").selectOption("DE");
    await dialog.getByLabel("Region").selectOption("BY");
    await expect(dialog.getByRole("list", { name: "Feiertage" }).getByRole("checkbox", { name: /Fronleichnam/ }).first()).toBeChecked();
    await noOverflow(own);
    await picture(own, "2-holidays");
    await dialog.getByRole("tab", { name: "Danach" }).click();
    await dialog.getByRole("checkbox", { name: "Danke sagen" }).click();
    await expect(dialog.getByLabel("Dein Dankestext")).toBeVisible();
    await picture(own, "3-afterwards");
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toContainText("Gespeichert");

    const guest = await visitor.newPage();
    // Only by one-time link from now on: the public address is gone.
    await dialog.getByRole("tab", { name: "Allgemein" }).click();
    await dialog.getByRole("radio", { name: /^Nur mit Einmal-Link/ }).check();
    await noOverflow(own);
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect.poll(async () => (await guest.goto(`${origin}/book/${slug}/kennenlernen`))?.status()).toBe(404);
    // What the link fills in never reaches the server before the form is sent.
    const asked: string[] = [];
    guest.on("request", (r) => asked.push(`${r.url()} ${r.headers().referer ?? ""}`));
    await guest.goto(`${url}#name=Eva%20Gast&email=eva@example.test&q1=Ein%20Boot`);
    await guest.locator(".booking-times").getByRole("button").first().click({ timeout: 30_000 });
    await expect(guest.getByLabel("Dein Name")).toHaveValue("Eva Gast");
    await expect(guest.getByLabel("Deine E-Mail-Adresse")).toHaveValue("eva@example.test");
    await guest.getByLabel("Worum geht es?").fill("Ein Schiff");
    expect(guest.url()).toBe(url);
    expect(asked.filter((r) => /Eva|eva@|Boot/.test(r))).toEqual([]);
    await picture(guest, "4-filled-in");
    await guest.getByRole("button", { name: "Termin buchen" }).click();
    await expect(guest.getByRole("heading", { name: "Dein Termin ist gebucht" })).toBeFocused({ timeout: 30_000 });
    const way = guest.getByRole("link", { name: "So findest du uns" });
    await expect(way).toHaveAttribute("href", "https://example.com/weg");
    await expect(way).toHaveAttribute("rel", /noreferrer/);
    await picture(guest, "5-own-text");

    // Used: the same answer as an address that never was.
    const text = async (address: string) => {
      const response = await guest.goto(address);
      expect(response?.status()).toBe(404);
      return await guest.locator("main").innerText();
    };
    expect(await text(url)).toBe(await text(`${origin}/book/${slug}-x`));

    // Over since an hour.
    withDb((db) => db.prepare("UPDATE appt_bookings SET starts_at=?,ends_at=? WHERE host_id=(SELECT user_id FROM appt_pages WHERE slug=?)").run(Date.now() - 5_400_000, Date.now() - 3_600_000, slug));
    await own.reload();
    const past = own.locator("#appointment-past");
    await past.getByRole("button", { name: "Nicht erschienen: Eva Gast" }).click({ timeout: 30_000 });
    await expect(past.getByRole("button", { name: "Rückgängig: Eva Gast" })).toBeVisible();
    await expect(own.locator("#appointment-numbers")).toContainText("Nicht erschienen");
    await expect(links.getByRole("listitem")).toContainText("Benutzt");
    await noOverflow(own);
    await picture(own, "6-past");
    await past.getByRole("button", { name: "Rückgängig: Eva Gast" }).click();
    await expect(past.getByRole("button", { name: "Nicht erschienen: Eva Gast" })).toBeVisible();
  } finally {
    await visitor.close();
    await context.close();
  }
});

// A booking page on one's own website (#1657): allowed in the settings, shown
// in a frame of a real page of another origin and booked there; the same page
// at an address that is not on the list gets nothing. Who booked becomes a
// contact.
test("a booking page in a frame of an allowed website, the visitor becomes a contact", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  const { context, command, workspaceId } = await host(page, browser, phone);
  const visitor = await browser.newContext({ viewport: page.viewportSize(), isMobile: phone, hasTouch: phone, locale: "de-DE" });
  const picture = async (of: Page, name: string) => info.attach(name, { body: await of.screenshot({ fullPage: true, animations: "disabled" }), contentType: "image/png" });
  // The other website: whatever code the dialog gives.
  let code = "";
  const website = createServer((_, res) => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Website</title><h1>Meine Website</h1>${code}`));
  await new Promise<void>((done) => website.listen(0, "127.0.0.1", done));
  const sitePort = (website.address() as AddressInfo).port;
  const site = `http://localhost:${sitePort}`;
  try {
    const slug = `mara-${randomBytes(4).toString("hex")}`;
    const weekly = Object.fromEntries(["1", "2", "3", "4", "5", "6", "7"].map((d) => [d, [["00:00", "24:00"]]]));
    await command({ action: "appointments.create", workspaceId, name: "Kennenlernen", slug: "kennenlernen", weekly, notice: 0, place: { kind: "address", value: "Hauptstr. 1" } });
    await command({ action: "appointments.page", workspaceId, slug, enabled: true });
    const boot = await (await context.request.get(`${origin}/api/bootstrap?workspace=${workspaceId}`)).json();
    const people = `Leute ${slug}`;
    const { id: contacts } = await command({ action: "page.create", workspaceId, spaceId: boot.spaces[0].id, kind: "database", databaseKind: "contacts", title: people });

    // ---- The settings
    const own = await context.newPage();
    await own.goto(`${origin}/#settings/appointments`);
    const sites = own.locator("#appointment-websites");
    await sites.getByLabel("Adresse der Website").fill("http://www.example.com/seite");
    await sites.getByRole("button", { name: "Erlauben" }).click({ timeout: 30_000 });
    await expect(sites.getByRole("alert")).toContainText("ohne Pfad");
    await sites.getByLabel("Adresse der Website").fill(site);
    await sites.getByRole("button", { name: "Erlauben" }).click();
    await expect(sites.getByRole("listitem")).toContainText(site);
    await sites.getByRole("button", { name: "Code anzeigen" }).click();
    const dialog = own.getByRole("dialog");
    await dialog.getByLabel("Was", { exact: true }).selectOption("kennenlernen");
    code = await dialog.getByLabel("Füge das in den HTML-Code deiner Website ein").inputValue();
    expect(code).toContain(`/book/${slug}/kennenlernen?`);
    expect(code).not.toContain("<script");
    expect(await own.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scrolling").toBe(true);
    await picture(own, "1-code");
    await dialog.getByRole("button", { name: "Schließen" }).last().click();
    await expect(dialog).toBeHidden();

    await own.getByRole("button", { name: /^Kennenlernen/ }).click();
    await dialog.getByRole("tab", { name: "Buchen" }).click();
    // Each reminder is a row for a finger.
    const reminders = dialog.getByRole("group", { name: "Erinnerungen" }).locator("label");
    await expect(reminders.first()).toBeVisible();
    if (phone) for (const row of await reminders.all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await dialog.getByLabel("Besucher eintragen in").selectOption({ label: people });
    await picture(own, "2-contacts");
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toContainText("Gespeichert");

    // ---- The website
    const guest = await visitor.newPage();
    // Not on the list: the browser shows nothing of the page.
    await guest.goto(`http://127.0.0.1:${sitePort}`);
    await guest.locator("iframe").scrollIntoViewIfNeeded();
    await expect.poll(() => guest.frames().some((f) => f.url().startsWith("chrome-error:"))).toBe(true);
    await guest.goto(site);
    await guest.locator("iframe").scrollIntoViewIfNeeded();
    const frame = guest.frameLocator("iframe");
    await frame.locator(".booking-times").getByRole("button").first().click({ timeout: 30_000 });
    await expect(frame.getByText(/als Kontakt gespeichert/)).toBeVisible();
    await frame.getByLabel("Dein Name").fill("Eva Gast");
    const email = `eva-${randomBytes(4).toString("hex")}@example.test`;
    await frame.getByLabel("Deine E-Mail-Adresse").fill(email);
    await picture(guest, "3-website");
    await frame.getByRole("button", { name: "Termin anfragen" }).click();
    await expect(frame.getByRole("heading", { name: "Fast fertig: Bestätige deinen Termin" })).toBeVisible({ timeout: 30_000 });
    expect(await visitor.cookies(), "no cookies").toEqual([]);

    // The link of the e-mail in a tab of its own, never in a frame.
    await expect.poll(() => linkFor(email)).toMatch(/^\/book\/m\//);
    const answer = await guest.goto(origin + linkFor(email));
    expect(answer?.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    await guest.getByRole("button", { name: "Termin bestätigen" }).click();
    await expect(guest.getByRole("heading", { name: "Dein Termin ist gebucht" })).toBeVisible();
    await expect.poll(() => withDb((db) => (db.prepare("SELECT cells FROM rows WHERE page_id=?").all(contacts) as { cells: string }[]).filter((r) => r.cells.includes(email) && r.cells.includes("Eva Gast")).length), { timeout: 30_000 }).toBe(1);
  } finally {
    website.closeAllConnections();
    website.close();
    await visitor.close();
    await context.close();
  }
});

// A team's page (#1656) against the real server: the owner asks a member,
// who agrees in their own settings; a visitor books without learning a name
// before, and the booking is handed over.
test("a team's page: asked, agreed, booked with nobody named before, handed over", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  const { context, command, workspaceId } = await host(page, browser, phone);
  const tag = randomBytes(4).toString("hex");
  const mate = randomUUID(),
    session = randomBytes(32).toString("hex"),
    mateName = `Jonas ${tag}`;
  withDb((db) => {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(mate, mate, mateName, `${mate}@test.invalid`, Date.now());
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, mate, "editor");
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(session).digest("hex"), mate, "[]", Date.now() + 3_600_000);
  });
  const screen = { viewport: page.viewportSize(), isMobile: phone, hasTouch: phone, locale: "de-DE" };
  const other = await browser.newContext(screen),
    visitor = await browser.newContext(screen);
  await other.addCookies([{ name: "flowplan_session", value: session, url: origin }]);
  const picture = async (of: Page, name: string) => info.attach(name, { body: await of.screenshot({ fullPage: true, animations: "disabled" }), contentType: "image/png" });
  const noOverflow = async (of: Page) => expect(await of.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scrolling").toBe(true);
  try {
    const own = await context.newPage();
    await own.goto(`${origin}/#settings/appointments`);
    const teams = own.locator("#appointment-teams");
    await teams.getByLabel("Name des Teams").fill(`Beratung ${tag}`);
    await teams.getByRole("button", { name: "Teamseite erstellen" }).click();
    const members = own.locator("#appointment-members");
    await members.getByLabel("Mitglied des Arbeitsbereichs").selectOption({ label: mateName }, { timeout: 30_000 });
    await members.getByRole("button", { name: "Fragen", exact: true }).click();
    await expect(members.getByRole("listitem").filter({ hasText: mateName })).toContainText("Gefragt");

    const settings = async () => {
      const mine = await (await context.request.get(`${origin}/api/scheduling/appointments?workspace=${workspaceId}`)).json();
      return mine.teams.find((x: { title: string }) => x.title === `Beratung ${tag}`) as { id: string; slug: string };
    };
    const team = await settings();
    const weekly = Object.fromEntries(["1", "2", "3", "4", "5", "6", "7"].map((d) => [d, [["00:00", "24:00"]]]));
    await command({ action: "appointments.create", workspaceId, teamId: team.id, name: "Erstberatung", slug: "erstberatung", weekly, notice: 0, confirm: false, place: { kind: "address", value: "Hauptstr. 1" } });
    await command({ action: "appointments.team", teamId: team.id, enabled: true });

    const guest = await visitor.newPage();
    const address = `${origin}/book/${team.slug}/erstberatung`;
    expect((await guest.goto(address))?.status(), "nobody has agreed yet").toBe(404);
    const his = await other.newPage();
    await his.goto(`${origin}/#settings/appointments`);
    await his.getByRole("button", { name: "Ich bin dabei" }).click({ timeout: 30_000 });
    await expect(his.locator("#appointment-teams")).toContainText("Du bist dabei");
    await noOverflow(his);

    await guest.goto(address);
    await guest.locator(".booking-times").getByRole("button").first().click({ timeout: 30_000 });
    expect(await guest.content()).not.toContain(mateName);
    await guest.getByLabel("Dein Name").fill("Eva Gast");
    await guest.getByLabel("Deine E-Mail-Adresse").fill(`eva-${tag}@example.test`);
    await guest.getByRole("button", { name: "Termin buchen" }).click();
    await expect(guest.getByRole("heading", { name: "Dein Termin ist gebucht" })).toBeFocused({ timeout: 30_000 });

    // The owner joins, then takes it over.
    const me = (await (await context.request.get(`${origin}/api/bootstrap`)).json()).user as { id: string; name: string };
    await command({ action: "appointments.teamMember", teamId: team.id, userId: me.id, hosts: true });
    await own.reload();
    await own.getByRole("button", { name: `Verwalten: Beratung ${tag}` }).click({ timeout: 30_000 });
    const booked = own.locator("#appointment-bookings").getByRole("listitem");
    await expect(booked).toContainText(`Bei: ${mateName}`);
    await booked.getByRole("button", { name: "Übergeben: Eva Gast" }).click();
    await noOverflow(own);
    await picture(own, "1-team");
    await booked.getByRole("button", { name: "Übergeben", exact: true }).click();
    await expect(booked).toContainText(`Bei: ${me.name}`);

    // Shown only where the page is to show them.
    await command({ action: "appointments.team", teamId: team.id, people: true });
    await guest.goto(`${origin}/book/${team.slug}`);
    await expect(guest.getByRole("region", { name: "Unser Team" })).toContainText(mateName);
    await noOverflow(guest);
    await picture(guest, "2-public");
    // And on the appointment itself, while a time is chosen.
    await guest.getByRole("link", { name: /^Erstberatung/ }).click();
    await expect(guest.getByRole("region", { name: /^Mit (dabei sind|einer dieser Personen)$/ })).toContainText(mateName, { timeout: 30_000 });
    await noOverflow(guest);
    await picture(guest, "3-times");
  } finally {
    await visitor.close();
    await other.close();
    await context.close();
  }
});

// notFound() while a page renders: built in the browser, without the
// scripts of <head> (components/theme-on-mount.tsx).
test("an address where nothing can be booked follows the device's dark mode", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark" });
  const page = await context.newPage();
  await page.goto(`${base}/book/link/unknown`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await context.close();
});
