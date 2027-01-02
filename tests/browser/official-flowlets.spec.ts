import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { ZipFile } from "yazl";

// The official Flowlets (official-flowlets/) in the real frame of a page:
// each starts without an error under the frame's sandbox and policy, those
// with a database show its records, those with a state of their own keep it.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const command = async (page: Page, data: Record<string, unknown>) => {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), `${data.action}: ${await response.text()}`).toBe(true);
  return await response.json();
};
function account() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `official-flowlets:${uid}`, "Flo Official", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 900_000);
  } finally {
    db.close();
  }
  return token;
}
const zipOf = (files: [string, Buffer][]): Promise<Buffer> => {
  const zip = new ZipFile();
  for (const [name, bytes] of files) zip.addBuffer(bytes, name);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
};
type Field = { id: string; name: string; type: string; options?: string[] };

async function setup(page: Page) {
  await page.context().addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
  const workspaceId = (await command(page, { action: "workspace.create", name: `Official ${Date.now()}` })).id as string;
  const spaceId = (await (await page.request.get(`/api/bootstrap?workspace=${workspaceId}`)).json()).spaces[0].id as string;
  const create = async (title: string, kind: string) => (await command(page, { action: "page.create", workspaceId, spaceId, title, kind })).id as string;
  const database = async (title: string, fields: Field[], rows: Record<string, unknown>[]) => {
    const id = await create(title, "database");
    const { database: made } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command(page, { action: "database.update", pageId: id, version: made.version, fields, views: made.views });
    for (const cells of rows) await command(page, { action: "row.create", pageId: id, cells });
    return id;
  };
  // The Flowlet in a page of its own, approved, bound to its database.
  const open = async (id: string, bindings: Record<string, unknown> = {}) => {
    const { flowletFiles } = await import("../../lib/marketplace-official-extra/flowlets");
    const { htmlState } = await import("../../lib/document-server");
    const response = await page.request.post("/api/flowlets", { headers: { origin }, multipart: { workspaceId, file: { name: `${id}.zip`, mimeType: "application/zip", buffer: await zipOf(flowletFiles(id)) } } });
    expect(response.ok(), await response.text()).toBe(true);
    const { id: pluginId, hash } = (await response.json()) as { id: string; hash: string };
    const doc = await create(`Page ${id}`, "document");
    await command(page, { action: "flowlet.approve", pluginId, hash, pageId: doc });
    const { generation } = await (await page.request.get(`/api/pages/${doc}`)).json();
    const attribute = JSON.stringify(bindings).replace(/"/g, "&quot;");
    const html = `<p>Oben</p><div data-plugin="${pluginId}" data-plugin-type="${id}" data-plugin-label="${id}" data-plugin-data="null" data-plugin-bindings="${attribute}" class="plugin-block">${id}</div><p>Unten</p>`;
    await command(page, { action: "document.sync", pageId: doc, generation, update: Buffer.from(htmlState(html)).toString("base64") });
    await page.goto(`/#page=${doc}`);
    await expect(page.locator(".document-editor iframe.plugin-block-frame")).toHaveAttribute("sandbox", "allow-scripts", { timeout: 30_000 });
    return page.frameLocator(".document-editor .flowlet-block iframe.plugin-block-frame").locator("#app");
  };
  // The same Flowlet as a view of its database that also stands in the records.
  const view = async (id: string, databaseId: string, source: string, properties: Record<string, string>, data = "null") => {
    const { plugins } = await (await page.request.get(`/api/plugins?page=${databaseId}`)).json();
    const { id: pluginId } = plugins.find((p: { blocks: { type: string }[] }) => p.blocks.some((b) => b.type === id));
    const { database: made } = await (await page.request.get(`/api/pages/${databaseId}`)).json();
    const flowlet = { pluginId, blockType: id, label: id, bindings: JSON.stringify({ [source]: { database: databaseId, properties } }), data };
    await command(page, { action: "database.update", pageId: databaseId, version: made.version, fields: made.fields, views: [...made.views, { id: "flow", name: "Flowlet", type: "flowlet", filters: [], sorts: [], flowlet, flowletInRecords: true }] });
  };
  return { database, open, view };
}

let errors: string[] = [];
test.beforeEach(({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(async ({ page }, info) => {
  if (info.status === "passed") await page.screenshot({ path: info.outputPath("flowlet.png") });
  expect(errors).toEqual([]);
});
const SLOW = { timeout: 30_000 };

test("Eisenhower matrix: a task of high priority without a near due date is to be scheduled", async ({ page }) => {
  const { database, open } = await setup(page);
  const tasks = await database(
    "Aufgabenliste",
    [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "priority", name: "Priorität", type: "select", options: ["Hoch", "Mittel", "Niedrig"] },
      { id: "due", name: "Fällig am", type: "date" },
    ],
    [
      { title: "Angebot schreiben", priority: "Hoch", due: "2020-01-02" },
      { title: "Strategie planen", priority: "Hoch", due: "2090-01-02" },
    ],
  );
  const app = await open("eisenhower", { tasks: { database: tasks, properties: { title: "title", priority: "priority", due: "due" } } });
  await expect(app.locator("section.quadrant.do")).toContainText("Angebot schreiben", SLOW);
  await expect(app.locator("section.quadrant.plan")).toContainText("Strategie planen");
});

test("Budget overview: planned, spent and left", async ({ page }) => {
  const { database, open } = await setup(page);
  const budget = await database(
    "Budget",
    [
      { id: "title", name: "Posten", type: "text" },
      { id: "category", name: "Kategorie", type: "select", options: ["Software", "Reisen"] },
      { id: "plan", name: "Plan", type: "number" },
      { id: "actual", name: "Ist", type: "number" },
    ],
    [
      { title: "Lizenzen", category: "Software", plan: 500, actual: 400 },
      { title: "Konferenz", category: "Reisen", plan: 300, actual: 350 },
    ],
  );
  const app = await open("budget", { budget: { database: budget, properties: { title: "title", category: "category", plan: "plan", actual: "actual" } } });
  await expect(app.getByText("Geplant", { exact: true }).first()).toBeVisible(SLOW);
  await expect(app.getByText("Software").first()).toBeVisible(SLOW);
  await expect(app).toContainText("800");
});

test("Absence planner: a long absence is there today", async ({ page }) => {
  const { database, open } = await setup(page);
  const absences = await database(
    "Abwesenheiten",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Von", type: "date" },
      { id: "end", name: "Bis", type: "date" },
      { id: "type", name: "Art", type: "select", options: ["Urlaub", "Elternzeit"] },
    ],
    [{ title: "Mara", start: "2020-01-01", end: "2090-01-01", type: "Elternzeit" }],
  );
  const app = await open("absences", { absences: { database: absences, properties: { title: "title", start: "start", end: "end", type: "type" } } });
  await expect(app.getByText("Mara").first()).toBeVisible(SLOW);
  await expect(app).toContainText("Heute abwesend: ");
});

test("Habit tracker: a new habit stays after loading the page again", async ({ page }) => {
  const { open } = await setup(page);
  const app = await open("habits");
  await expect(app.getByText("Was möchtest du regelmäßig tun?")).toBeVisible(SLOW);
  const name = app.getByRole("textbox").first();
  await name.fill("Spazieren");
  await name.press("Enter");
  await expect(app.getByText("Noch keine Serie").first()).toBeVisible();
  await expect(page.getByText("Gespeichert").first()).toBeAttached(SLOW);
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(app.getByText("Noch keine Serie").first()).toBeVisible(SLOW);
});

test("Retro board: columns, a card and a vote", async ({ page }) => {
  const { open } = await setup(page);
  const app = await open("retro-board");
  await app.getByRole("button", { name: "Lief gut · Lief nicht gut · Maßnahmen" }).click(SLOW);
  await expect(app.locator("section.column")).toHaveCount(3);
  // The content keeps a distance to the block's frame (#2063).
  await expect(app.locator("xpath=..")).toHaveCSS("padding", "12px");
  const first = app.locator("section.column").first();
  await expect(first).toContainText("Noch keine Karten.");
  await first.getByRole("textbox", { name: "Neue Karte" }).fill("Gutes Release");
  await first.getByRole("textbox", { name: "Neue Karte" }).press("Enter");
  await expect(first.locator("li.card")).toContainText("Gutes Release");
  await first.locator("button.vote").click();
  await expect(first.locator("button.vote")).toHaveAttribute("aria-pressed", "true");
  await expect(app).toContainText("Noch 4 von 5 Stimmen");
});

test("Decision matrix: a winner once every option is rated", async ({ page }) => {
  const { open } = await setup(page);
  const app = await open("decision-matrix");
  await app.getByRole("button", { name: "Mit einem Gerüst starten" }).click(SLOW);
  await expect(app).toContainText("8 Bewertungen fehlen noch.");
  for (const criterion of ["Kosten", "Nutzen", "Aufwand", "Risiko"]) {
    await app.getByLabel(`„Option A“ bei „${criterion}“`).selectOption("5");
    await app.getByLabel(`„Option B“ bei „${criterion}“`).selectOption("2");
  }
  await expect(app.locator("li.winner")).toContainText("Option A");
  await expect(app).toContainText("Option A gewinnt mit 60 Prozentpunkten Vorsprung vor Option B.");
});

test("Custom calendar: an event of the database, a new one by clicking a day, both moved without a mouse", async ({ page }, info) => {
  const { database, open } = await setup(page);
  const events = await database(
    "Ereignisse",
    [
      { id: "title", name: "Event", type: "text" },
      { id: "day", name: "Day", type: "number" },
      { id: "text", name: "Date as text", type: "text" },
    ],
    [{ title: "Rat der Neun", day: 12 }],
  );
  const rows = async () => ((await (await page.request.get(`/api/pages/${events}`)).json()).rows as { cells: Record<string, unknown> }[]).map((r) => r.cells);
  const app = await open("custom-calendar", { events: { database: events, properties: { title: "title", day: "day", dateText: "text" } } });
  await app.getByRole("button", { name: /Zehntage/ }).click(SLOW);
  await expect(app.locator(".chip")).toHaveText("Rat der Neun", SLOW);
  await app.locator('[data-focus="day-22"]').click();
  await app.getByRole("textbox", { name: "Neues Ereignis" }).fill("Duell <b>");
  await app.getByRole("textbox", { name: "Neues Ereignis" }).press("Enter");
  await expect(app.locator(".chip").getByText("Duell <b>")).toBeVisible();
  await expect.poll(rows, SLOW).toContainEqual(expect.objectContaining({ title: "Duell <b>", day: 22, text: "3-ten of 3rd, Tethmarifrin, Jahr 1" }));
  await app.getByRole("button", { name: "Datum von „Duell <b>“ ändern" }).press("Enter");
  // Dates written with the week are given by weekday and week.
  await app.getByRole("combobox", { name: "Woche", exact: true }).selectOption({ label: "4th" });
  await app.getByRole("combobox", { name: "Wochentag", exact: true }).selectOption({ label: "10-ten" });
  await app.getByRole("button", { name: "Datum speichern" }).press("Enter");
  await expect.poll(rows, SLOW).toContainEqual(expect.objectContaining({ title: "Duell <b>", day: 39, text: "10-ten of 4th, Tethmarifrin, Jahr 1" }));
  // A name for the year, as the last piece of a date.
  await app.getByRole("button", { name: "Einrichten" }).click();
  await app.getByRole("button", { name: "Einem Jahr einen Namen geben" }).click();
  await app.getByRole("textbox", { name: "Name in Zeile 1" }).fill("Jahr der Schreie");
  await app.getByRole("textbox", { name: "Text nach Stück 4" }).fill(", ");
  await app.getByRole("button", { name: "Stück hinzufügen" }).click();
  await app.getByRole("combobox", { name: "Stück 5", exact: true }).selectOption({ label: "Name des Jahres" });
  await app.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(app.getByRole("heading", { name: "Tethmarifrin, Jahr 1, Jahr der Schreie" })).toBeVisible();
  // A day shows three events until somebody wants more, and long names on
  // several lines (#2016).
  await app.getByRole("button", { name: "Einrichten" }).click();
  await app.getByRole("combobox", { name: "Ereignisse je Tag" }).selectOption("5");
  await app.getByRole("checkbox", { name: "Lange Namen in mehreren Zeilen zeigen" }).check();
  await app.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(app.locator(".chip.whole")).toHaveCount(2);
  // An era before it: today's dates stay, the earlier one counts for itself.
  await app.getByRole("button", { name: "Einrichten" }).click();
  await app.getByRole("textbox", { name: "Zeitalter", exact: true }).fill("n. R.");
  await app.getByRole("button", { name: "Früheres Zeitalter hinzufügen" }).click();
  await app.getByRole("textbox", { name: "Name von Zeitalter 1" }).fill("v. R.");
  await app.getByRole("spinbutton", { name: "Erstes Jahr von Zeitalter 1" }).fill("");
  await app.getByRole("spinbutton", { name: "Letztes Jahr von Zeitalter 1" }).fill("1");
  await app.getByRole("button", { name: /^Speichern/ }).click();
  await expect(app.getByRole("heading", { name: "Tethmarifrin, Jahr 1, Jahr der Schreie n. R." })).toBeVisible();
  await app.getByRole("button", { name: "Monat davor" }).click();
  await expect(app.getByRole("heading", { name: "Monat 15, Jahr 1, v. R." })).toBeVisible();
  await app.getByRole("button", { name: "Monat danach" }).click();
  // The calendar is the block's state: there after loading the page again.
  await expect(page.getByText("Gespeichert").first()).toBeAttached(SLOW);
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(app.locator(".chip")).toHaveText(["Rat der Neun", "Duell <b>"], SLOW);
  // Added and opened: the record, for everything the calendar does not ask.
  await app.locator('[data-focus="day-5"]').click();
  await app.getByRole("textbox", { name: "Neues Ereignis" }).fill("Vorgeschichte");
  await app.getByRole("button", { name: "Hinzufügen und öffnen" }).click();
  // Over the page the calendar is on, on a phone in its database (#2075).
  if (info.project.name === "mobile") await expect(page).toHaveURL(new RegExp(`page=${events}&row=`), SLOW);
  else {
    await expect(page.locator(".record-dialog")).toBeVisible(SLOW);
    expect(page.url()).not.toContain("row=");
  }
  await expect.poll(rows, SLOW).toContainEqual(expect.objectContaining({ title: "Vorgeschichte", day: 5 }));
});

test("Custom calendar: a date changed in the record, and a second calendar with the same settings", async ({ page }, info) => {
  const { database, open } = await setup(page);
  const events = await database(
    "Ereignisse",
    [
      { id: "title", name: "Event", type: "text" },
      { id: "day", name: "Day", type: "number" },
      { id: "text", name: "Date as text", type: "text" },
      { id: "short", name: "Short date as text", type: "text" },
      { id: "third", name: "Third date as text", type: "text" },
      { id: "year", name: "Year", type: "number" },
      { id: "month", name: "Month", type: "number" },
      { id: "week", name: "Week", type: "number" },
      { id: "weekday", name: "Weekday", type: "number" },
      { id: "era", name: "Era", type: "select", options: ["Andere"] },
    ],
    [{ title: "Rat der Neun", day: 12 }],
  );
  const record = async () => ((await (await page.request.get(`/api/pages/${events}`)).json()).rows as { id: string; version: number; cells: Record<string, unknown> }[])[0];
  const cells = async () => (await record()).cells;
  const change = async (values: Record<string, unknown>) => {
    const { id, version } = await record();
    await command(page, { action: "row.update", pageId: events, rowId: id, version, cells: values });
  };
  const app = await open("custom-calendar", { events: { database: events, properties: { title: "title", day: "day", dateText: "text", shortText: "short", thirdText: "third", year: "year", month: "month", week: "week", weekday: "weekday", era: "era" } } });
  await app.getByRole("button", { name: /Zehntage/ }).click(SLOW);
  await app.getByRole("button", { name: "Einrichten" }).click();
  await app.getByRole("textbox", { name: "Zeitalter", exact: true }).fill("n. R.");
  await app.getByRole("button", { name: /^Speichern/ }).click();
  // An event from before gets its numbers with a click.
  await app.getByRole("button", { name: "Datum eintragen" }).click(SLOW);
  await expect.poll(cells, SLOW).toMatchObject({ day: 12, year: 1, month: 1, week: 2, weekday: 3, text: "3-ten of 2nd, Tethmarifrin, Jahr 1", short: "3-ten of 2nd, Tethmarifrin", third: "3-ten of 2nd, Tethmarifrin" });
  // The select has no option with the era's name: everything else is written,
  // and with the option the era is too.
  const missing = app.getByText("Die verknüpfte Eigenschaft für das Zeitalter kennt „n. R.“ nicht.");
  await expect(missing).toBeVisible(SLOW);
  const { database: made } = await (await page.request.get(`/api/pages/${events}`)).json();
  await command(page, { action: "database.update", pageId: events, version: made.version, fields: made.fields.map((f: Field) => (f.id === "era" ? { ...f, options: ["Andere", "n. R."] } : f)), views: made.views });
  await app.getByRole("button", { name: "Noch einmal versuchen" }).click();
  await expect(missing).toHaveCount(0);
  await app.getByRole("button", { name: "Datum eintragen" }).click(SLOW);
  await expect.poll(cells, SLOW).toMatchObject({ day: 12, era: "n. R." });
  // Typed into the record: the event moves, the rest follows by itself, and
  // so does the month shown, as nobody has turned the page yet.
  await change({ month: 2, week: 4 });
  await expect(app.getByRole("heading", { name: "Monat 2, Jahr 1" })).toBeVisible(SLOW);
  await expect.poll(cells, SLOW).toMatchObject({ day: 72, month: 2, week: 4, weekday: 3, text: "3-ten of 4th, Monat 2, Jahr 1" });
  await expect(app.locator(".chip")).toHaveText("Rat der Neun");
  // A date the calendar does not have changes nothing, and is said.
  await change({ month: 16 });
  await expect(app.getByText("Das Datum im Eintrag „Rat der Neun“ gibt es nicht.")).toBeVisible(SLOW);
  await expect(app.locator(".chip")).toHaveText("Rat der Neun");
  await change({ month: 2 });
  await expect(app.getByText("Das Datum im Eintrag „Rat der Neun“ gibt es nicht.")).toHaveCount(0, SLOW);

  // The block duplicated: its settings and the story's today come along, and
  // from then on each has its own.
  if (info.project.name !== "desktop") return;
  await app.locator('[data-focus="day-41"]').click();
  await app.getByRole("button", { name: "Als Heute der Geschichte setzen" }).click();
  await expect(app.getByRole("button", { name: "Heute", exact: true })).toBeVisible();
  await page.locator(".document-editor .flowlet-block").hover({ position: { x: 20, y: 5 } });
  await page.getByRole("button", { name: "Blockaktionen: pluginBlock" }).click();
  await page.getByRole("menuitem", { name: "Duplizieren" }).click();
  const frames = page.locator(".document-editor .flowlet-block iframe.plugin-block-frame");
  await expect(frames).toHaveCount(2, SLOW);
  const second = frames.nth(1).contentFrame().locator("#app");
  await expect(second.getByRole("button", { name: "Heute", exact: true })).toBeVisible(SLOW);
  const era = (app: typeof second) => app.getByRole("textbox", { name: "Zeitalter", exact: true });
  // The frame grows and shrinks with what is open and the page scrolls along.
  // Playwright only waits for a button to stand still inside its frame, and a
  // click while the frame moves goes to the page around it.
  const press = async (frame: number, name: string | RegExp) => {
    const button = frames.nth(frame).contentFrame().locator("#app").getByRole("button", { name });
    await button.scrollIntoViewIfNeeded();
    await frames.nth(frame).evaluate(async (el) => {
      for (let same = 0, last = ""; same < 10; ) {
        await new Promise(requestAnimationFrame);
        const { top, height } = el.getBoundingClientRect();
        same = last === `${top} ${height}` ? same + 1 : 0;
        last = `${top} ${height}`;
      }
    });
    await button.click();
  };
  await press(1, "Einrichten");
  await expect(era(second)).toHaveValue("n. R.");
  await era(second).fill("anders");
  await press(1, /^Speichern/);
  await expect(era(second)).toHaveCount(0);
  const first = frames.nth(0).contentFrame().locator("#app");
  await press(0, "Einrichten");
  await expect(era(first)).toHaveValue("n. R.");
});

// The date in the record itself (#2092): the block of the database's view,
// with the settings taken from a calendar on a page.
test("Custom calendar: the date picked in the record, with the settings of another calendar", async ({ page }) => {
  const { database, open, view } = await setup(page);
  const properties = { title: "title", day: "day", dateText: "text", month: "month" };
  const events = await database(
    "Ereignisse",
    [
      { id: "title", name: "Event", type: "text" },
      { id: "day", name: "Day", type: "number" },
      { id: "text", name: "Date as text", type: "text" },
      { id: "month", name: "Month", type: "number" },
    ],
    [{ title: "Rat der Neun", day: 12, text: "3-ten of 2nd, Tethmarifrin, Jahr 1", month: 1 }, { title: "Ohne Tag" }],
  );
  const rows = async () => (await (await page.request.get(`/api/pages/${events}`)).json()).rows as { id: string; cells: Record<string, unknown> }[];
  const row = async (title: string) => (await rows()).find((r) => r.cells.title === title)!;
  const app = await open("custom-calendar", { events: { database: events, properties } });
  await app.getByRole("button", { name: /Zehntage/ }).click(SLOW);
  await app.getByRole("button", { name: "Einrichten" }).click();
  await app.getByText("Einstellungen in einen anderen Kalender übernehmen").click();
  const text = await app.getByRole("textbox", { name: "Einstellungen als Text" }).inputValue();
  expect(JSON.parse(text).months).toHaveLength(15);

  // The calendar as the database's view: no settings yet, so a record says so.
  await view("custom-calendar", events, "events", properties);
  await page.goto("about:blank");
  await page.goto(`/#page=${events}&view=flow`);
  const calendar = page.frameLocator(".flowlet-host.is-database iframe.plugin-block-frame").locator("#app");
  await calendar.getByText("Einstellungen aus einem anderen Kalender übernehmen").click(SLOW);
  const field = calendar.getByRole("textbox", { name: "Einstellungen als Text" });
  await field.fill(text.slice(0, 40));
  await expect(calendar.getByText("Das ist kein vollständiger Text eines Kalenders.")).toBeVisible();
  await expect(field).toHaveValue(text.slice(0, 40));
  await field.fill(text);
  await expect(calendar.getByRole("heading", { name: "Tethmarifrin, Jahr 1" })).toBeVisible();
  await expect.poll(async () => JSON.parse((await (await page.request.get(`/api/pages/${events}`)).json()).database.views.find((v: { id: string }) => v.id === "flow").flowlet.data)?.cal?.months.length, SLOW).toBe(15);

  const openRecord = async (title: string) => {
    await page.goto("about:blank");
    await page.goto(`/#page=${events}&row=${(await row(title)).id}`);
    return page.frameLocator(".flowlet-host.is-record iframe.plugin-block-frame").locator("#app");
  };
  let record = await openRecord("Rat der Neun");
  await expect(record.getByText("3-ten of 2nd, Tethmarifrin, Jahr 1")).toBeVisible(SLOW);
  await record.getByRole("button", { name: "Datum ändern" }).click();
  await record.getByRole("combobox", { name: "Monat", exact: true }).selectOption({ label: "Monat 2" });
  await record.getByRole("button", { name: "Datum speichern" }).click();
  await expect.poll(async () => (await row("Rat der Neun")).cells, SLOW).toMatchObject({ day: 52, month: 2, text: "3-ten of 2nd, Monat 2, Jahr 1" });
  // A number typed into the record's own property counts at once.
  const { version } = (await row("Rat der Neun")) as unknown as { version: number };
  await command(page, { action: "row.update", pageId: events, rowId: (await row("Rat der Neun")).id, version, cells: { month: 3 } });
  await expect(record.getByText("3-ten of 2nd, Monat 3, Jahr 1")).toBeVisible(SLOW);
  await expect.poll(async () => (await row("Rat der Neun")).cells.day, SLOW).toBe(92);

  record = await openRecord("Ohne Tag");
  await record.getByRole("button", { name: "Datum setzen" }).click(SLOW);
  await record.getByRole("button", { name: "Datum speichern" }).click();
  await expect.poll(async () => (await row("Ohne Tag")).cells.day, SLOW).toBe(0);
});
