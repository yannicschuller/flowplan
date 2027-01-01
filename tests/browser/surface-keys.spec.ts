import { test, expect, type Page } from "@playwright/test";
import { samplePdf } from "../helpers/pdf";
import { walksBar } from "./toolbar-keys";

// Surfaces with the keyboard and for screen readers (#2026): the calendar's
// hours, a chart's points and the journal's year are one Tab stop each with
// arrow keys inside; notebook sheets take Enter for what a pen or the mouse
// does, and what is selected has its size as numbers; the HTML preview
// scrolls, a PDF page and a sheet have their text.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "desktop", "a keyboard");
});

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (kind: string, title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind })).id as string;
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const database = async (title: string, fields: unknown[], view: Record<string, unknown>) => {
    const id = await create("database", title);
    await command({ action: "database.update", pageId: id, version: (await read(id)).database.version, fields, views: [{ id: "view", name: "Ansicht", filters: [], sorts: [], ...view }] });
    return id;
  };
  const upload = async (pageId: string, name: string, mimeType: string, buffer: Buffer) => {
    const response = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId, file: { name, mimeType, buffer } } });
    expect(response.ok(), await response.text()).toBe(true);
    return ((await response.json()) as { url: string }).url;
  };
  return { boot, command, create, read, database, upload };
}
// The element with the focus: one of its attributes.
const focused = (page: Page, attribute: string) => page.evaluate((name) => document.activeElement?.getAttribute(name) ?? null, attribute);

test("calendar: the hours are one Tab stop with arrow keys inside", async ({ page }) => {
  const { database } = await setup(page);
  const id = await database("Woche", [{ id: "title", name: "Name", type: "text" }, { id: "when", name: "Wann", type: "date" }], { type: "calendar", dateField: "when", calendar: { mode: "week", timeZone: "Europe/Berlin" } });
  await page.goto(`/#page=${id}`);
  const stop = page.locator(".calendar-hour[tabindex='0']");
  await expect(stop).toHaveCount(1, { timeout: 30_000 });
  await stop.focus();
  await page.keyboard.press("Home");
  expect(await focused(page, "data-hour")).toBe("0");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  expect(await focused(page, "data-hour")).toBe("2");
  // Still one stop, where the focus is.
  await expect(stop).toHaveCount(1);
  await expect(stop).toBeFocused();
  const day = () => page.evaluate(() => [...document.querySelectorAll(".calendar-hours-day")].indexOf(document.activeElement!.closest(".calendar-hours-day")!));
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowLeft");
  expect(await day()).toBe(0);
  await page.keyboard.press("ArrowRight");
  expect(await day()).toBe(1);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).rows.length).toBe(1);
});

test("chart: arrow keys go from column to column", async ({ page }) => {
  const { database, command } = await setup(page);
  const id = await database(
    "Tickets",
    [{ id: "title", name: "Name", type: "text" }, { id: "status", name: "Status", type: "select", options: ["Offen", "Wartet", "Erledigt"] }],
    { type: "chart", chart: { kind: "bar", xField: "status", aggregate: "count", dateBucket: "month", order: "label_asc", includeEmpty: false, showValues: true } },
  );
  for (const status of ["Offen", "Wartet", "Erledigt"]) await command({ action: "row.create", pageId: id, cells: { title: status, status } });
  await page.goto(`/#page=${id}`);
  const points = page.locator(".database-chart .chart-point");
  await expect(points).toHaveCount(3, { timeout: 30_000 });
  await expect(page.locator(".database-chart .chart-point[tabindex='0']")).toHaveCount(1);
  await points.first().focus();
  await page.keyboard.press("End");
  await expect(points.nth(2)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(points.nth(1)).toBeFocused();
  await expect(points.nth(1)).toHaveAttribute("tabindex", "0");
});

test("journal: the year overview is one Tab stop and names the words of a day", async ({ page }) => {
  const { create, command, boot } = await setup(page);
  const journal = await create("journal", "Tagebuch");
  const localDay = (offset: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const { htmlState } = await import("../../lib/document-server");
  for (const offset of [-1, 0]) {
    const { dayId } = await command({ action: "journal.roll", workspaceId: boot.workspace.id, pageId: journal, date: localDay(offset) });
    // Written on: an empty day goes when the next one is made.
    const { generation } = await (await page.request.get(`/api/pages/${dayId}`)).json();
    await command({ action: "document.sync", workspaceId: boot.workspace.id, pageId: dayId, generation, update: Buffer.from(htmlState("<p>Viel geschafft</p>")).toString("base64") });
  }
  await page.goto(`/#page=${journal}`);
  const days = page.locator(".journal-heatmap button");
  await expect(days).toHaveCount(2, { timeout: 30_000 });
  await expect(days.last()).toHaveAttribute("tabindex", "0");
  await expect(days.first()).toHaveAttribute("tabindex", "-1");
  await expect(days.last()).toHaveAccessibleName(/öffnen, .*(Wort|Wörter)$/);
  await days.last().focus();
  await page.keyboard.press("ArrowUp");
  await expect(days.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(days.last()).toBeFocused();
});

test("notebook: Enter writes text, picks it and sticks tape; its text is there to read", async ({ page }) => {
  const { create, read } = await setup(page);
  const id = await create("notebook", "Tasten");
  await page.goto(`/#page=${id}`);
  const sheet = page.locator(".notebook-sheet").first();
  await expect(sheet).toHaveAttribute("tabindex", "0", { timeout: 30_000 });
  await sheet.focus();
  await page.keyboard.press("t");
  const field = page.getByRole("textbox", { name: "Text auf der Seite" });
  for (const text of ["Zellen teilen sich", "Mitose"]) {
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    await expect(sheet).toBeFocused();
  }
  // Two boxes, the second below the first.
  await expect(sheet.locator(".ink-strokes text")).toHaveText(["Zellen teilen sich", "Mitose"]);
  await expect(sheet.locator("p.sr-only")).toHaveText(/^Zellen teilen sich\s+Mitose$/);
  const items = async () => (await read(id)).notebook.sheets[0];
  await page.keyboard.press("l");
  await page.keyboard.press("Enter");
  await expect(sheet.locator(".ink-selection")).toBeVisible();
  await expect(page.locator("[aria-live=polite]", { hasText: "Text Zellen teilen sich, 1 von 2 ausgewählt" })).toHaveCount(1);
  // The arrow keys move what is picked, as with a selection by the pen.
  const at = async () => Number(await sheet.locator(".ink-strokes text").first().getAttribute("y"));
  const before = await at();
  await page.keyboard.press("ArrowDown");
  await expect.poll(at).toBeCloseTo(before + 1, 1);
  await page.keyboard.press("Escape");

  await page.getByRole("toolbar", { name: "Notizbuch" }).getByRole("button", { name: "Klebeband" }).click();
  await sheet.focus();
  await page.keyboard.press("Enter");
  const strip = sheet.getByRole("button", { name: "Klebeband 1 auswählen" });
  await expect(strip).toBeFocused();
  await expect.poll(async () => (await items()).tapes?.length ?? 0).toBe(1);
  const stuck = (await items()).tapes[0];
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(async () => { const { x, h } = (await items()).tapes[0]; return [x, h]; }).toEqual([Math.round((stuck.x + 2) * 100) / 100, stuck.h + 1]);
  await expect(strip).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(strip).toHaveCount(0);
  await expect(sheet).toBeFocused();
});

test("notebook: a selection, a picture and a shape get their size and rotation as numbers", async ({ page }) => {
  const { create, read } = await setup(page);
  const id = await create("notebook", "Größe");
  const surface = (await read(id)).notebook.sheets[0].id as string;
  const doc = {
    format: "flowplan-ink", version: 1, unit: "pt",
    pages: {
      [surface]: [
        { id: "text", type: "text", color: "#1f1f1f", size: 20, x: 60, y: 60, text: "Zellen" },
        { id: "heart", type: "image", sticker: "heart", x: 60, y: 160, w: 80, h: 40 },
        { id: "box", type: "pen", color: "#1f1f1f", width: 2, shape: { kind: "rect", box: [160, 350, 200, 100, 0] }, points: [60, 300, 0.5, 260, 300, 0.5, 260, 400, 0.5, 60, 400, 0.5, 60, 300, 0.5] },
        { id: "arrow", type: "pen", color: "#1f1f1f", width: 2, shape: { kind: "line", pts: [60, 500, 160, 500], arrow: "end" }, points: [60, 500, 0.5, 160, 500, 0.5] },
      ],
    },
  };
  expect((await page.request.post(`/api/pages/${id}/ink?surface=${surface}`, { headers: { origin }, data: { base: 0, doc } })).ok()).toBe(true);
  await page.goto(`/#page=${id}`);
  const sheet = page.locator(".notebook-sheet").first();
  await expect(sheet.locator(".ink-strokes text")).toHaveCount(1, { timeout: 30_000 });
  const size = page.getByRole("dialog", { name: "Größe", exact: true });
  const field = (name: string) => size.getByLabel(name);
  const open = async (bar: string, first = "Breite") => {
    await page.keyboard.press("Enter");
    const more = sheet.getByRole("toolbar", { name: bar }).getByRole("button", { name: "Mehr", exact: true });
    await more.press("Enter");
    const entry = sheet.getByRole("menu", { name: "Mehr" }).getByRole("menuitem");
    await expect(entry).toHaveText(["Größe …"]);
    await expect(entry).toBeFocused();
    // Escape is the menu's and leaves the selection.
    await page.keyboard.press("Escape");
    await expect(entry).toHaveCount(0);
    await expect(more).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(entry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(field(first)).toBeFocused();
  };
  await sheet.focus();
  await page.keyboard.press("l");

  // The text: width and height follow each other, Escape changes nothing.
  await open("Auswahl");
  const width = Number(await field("Breite").inputValue()),
    height = Number(await field("Höhe").inputValue());
  await page.keyboard.type(String(width * 2));
  expect(Math.abs(Number(await field("Höhe").inputValue()) - height * 2)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(size).toHaveCount(0);
  await expect(sheet).toBeFocused();
  await expect(sheet.locator(".ink-strokes text")).toHaveAttribute("font-size", "20");

  // The sticker, turned around its middle; then its keys go on working.
  const sticker = sheet.locator('.ink-strokes [data-image="heart"]');
  await open("Sticker");
  await page.keyboard.type("160");
  await expect(field("Höhe")).toHaveValue("80");
  await field("Drehung").fill("90");
  await page.keyboard.press("Enter");
  await expect(sheet).toBeFocused();
  await expect(sticker).toHaveAttribute("transform", "rotate(90 100 180)");
  await expect(sticker.locator("svg").first()).toHaveAttribute("width", "160");
  await page.keyboard.press("ArrowRight");
  await expect(sticker).toHaveAttribute("transform", "rotate(90 101 180)");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(sticker).not.toHaveAttribute("transform");
  await expect(sticker.locator("svg").first()).toHaveAttribute("width", "80");

  // The shape: Undo dropped the selection, so it is the third again.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await open("Form bearbeiten");
  await expect(field("Breite")).toHaveValue("200");
  await page.keyboard.type("104");
  await expect(field("Höhe")).toHaveValue("100");
  await page.keyboard.press("Enter");
  await expect(sheet).toBeFocused();
  await expect.poll(async () => (await read(id)).notebook.sheets[0].ink.pages[surface].find((i: { id: string }) => i.id === "box").shape.box, { timeout: 15_000 }).toEqual([112, 350, 104, 100, 0]);

  // An arrow is a line: its one measure is its length.
  await open("Form bearbeiten", "Länge");
  await expect(field("Länge")).toHaveValue("100");
  await expect(field("Breite")).toHaveCount(0);
  await expect(field("Höhe")).toHaveCount(0);
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await expect(sheet).toBeFocused();
  await expect.poll(async () => (await read(id)).notebook.sheets[0].ink.pages[surface].find((i: { id: string }) => i.id === "arrow").shape.pts, { timeout: 15_000 }).toEqual([60, 500, 210, 500]);
});

test("notebook: the arrow keys go along a bar that has the focus, and move what is selected from the sheet", async ({ page }) => {
  const { create, read, command } = await setup(page);
  const id = await create("notebook", "Leisten");
  await command({ action: "notebook.sheet.add", pageId: id, count: 1 });
  const surface = (await read(id)).notebook.sheets[0].id as string;
  const doc = {
    format: "flowplan-ink", version: 1, unit: "pt",
    pages: {
      [surface]: [
        { id: "text", type: "text", color: "#1f1f1f", size: 20, x: 60, y: 60, text: "Zellen" },
        { id: "heart", type: "image", sticker: "heart", x: 60, y: 160, w: 80, h: 40 },
        { id: "box", type: "pen", color: "#1f1f1f", width: 2, shape: { kind: "rect", box: [160, 350, 200, 100, 0] }, points: [60, 300, 0.5, 260, 300, 0.5, 260, 400, 0.5, 60, 400, 0.5, 60, 300, 0.5] },
      ],
    },
  };
  expect((await page.request.post(`/api/pages/${id}/ink?surface=${surface}`, { headers: { origin }, data: { base: 0, doc } })).ok()).toBe(true);
  await page.goto(`/#page=${id}`);
  const sheet = page.locator(".notebook-sheet").first();
  const text = sheet.locator(".ink-strokes text");
  await expect(text).toHaveCount(1, { timeout: 30_000 });
  const bar = (name: string) => page.getByRole("toolbar", { name, exact: true });
  await page.keyboard.press("Tab");

  // The writing tools: Right only goes on, Down and Up choose in the group.
  const tools = bar("Schreibwerkzeuge"),
    tool = (name: string) => tools.getByRole("radio", { name, exact: true });
  await walksBar(tools);
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await expect(tool("Textmarker")).toBeFocused();
  await expect(tool("Stift")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(tool("Radierer")).toBeChecked();
  await page.keyboard.press("ArrowUp");
  await expect(tool("Textmarker")).toBeChecked();
  await walksBar(bar("Notizbuch"));

  // The bar of a text, a sticker and a shape.
  await sheet.focus();
  await page.keyboard.press("l");
  const before = Number(await text.getAttribute("x"));
  for (const name of ["Auswahl", "Sticker", "Form bearbeiten"]) {
    await sheet.focus();
    await page.keyboard.press("Enter");
    await walksBar(bar(name));
    await expect(text).toHaveAttribute("x", String(before));
  }
  await sheet.focus();
  await page.keyboard.press("Enter");
  await expect(bar("Auswahl")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Number(await text.getAttribute("x"))).toBeCloseTo(before + 1, 1);
  await page.keyboard.press("Escape");

  await bar("Notizbuch").getByRole("button", { name: "Klebeband" }).press("Enter");
  await walksBar(bar("Klebeband"));
  await bar("Klebeband").getByRole("button", { name: "Fertig" }).press("Enter");

  // The overview's bar for chosen sheets.
  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).press("Enter");
  const overview = page.getByRole("dialog", { name: "Seitenübersicht" });
  await overview.getByRole("button", { name: "Auswählen" }).press("Enter");
  const chosen = overview.getByRole("toolbar", { name: "Auswahl" });
  await chosen.getByRole("button", { name: "Alle", exact: true }).press("Enter");
  await expect(chosen.getByText("2 ausgewählt")).toBeVisible();
  await walksBar(chosen);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(overview).toHaveCount(0);

  // Presenting: from the sheet they turn it, in the bar they go along it.
  await page.getByRole("button", { name: "Präsentieren" }).press("Enter");
  const show = page.locator(".notebook-presentation"),
    count = show.locator(".notebook-presentation-count");
  await expect(count).toHaveText("1 / 2");
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("2 / 2");
  await walksBar(show.getByRole("toolbar", { name: "Präsentation" }));
  await expect(count).toHaveText("2 / 2");
});

test("notebook: the overview's tools are in the Tab order, the menu key opens a sheet's menu", async ({ page }) => {
  const { create, command } = await setup(page);
  const id = await create("notebook", "Übersicht");
  await command({ action: "notebook.sheet.add", pageId: id, count: 1 });
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(2, { timeout: 30_000 });
  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).click();
  const overview = page.getByRole("dialog", { name: "Seitenübersicht" });
  const first = overview.locator('.notebook-cell[data-index="0"]');
  await first.locator(".notebook-cell-open").focus();
  await expect(first.locator(".notebook-cell-mark")).toHaveAttribute("tabindex", "0");
  await expect(overview.locator('.notebook-cell[data-index="1"] .notebook-cell-mark')).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("Shift+F10");
  const menu = overview.getByRole("menu", { name: "Blatt 1", exact: true });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  // Escape closes the second level alone, then the menu only.
  const more = menu.getByRole("menuitem", { name: "Mehr", exact: true });
  await more.press("ArrowRight");
  const level = overview.getByRole("menu", { name: "Mehr", exact: true });
  await expect(level.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(level).toHaveCount(0);
  await expect(more).toBeFocused();
  // Opened by pointing at it, with the focus still on its entry: the same.
  await more.hover();
  await expect(level).toBeVisible();
  await expect(more).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(level).toHaveCount(0);
  await expect(more).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(overview).toBeVisible();
  await expect(first.locator(".notebook-cell-open")).toBeFocused();
});

test("viewer: a PDF page has its number and text; an HTML page reached with Tab keeps the keys", async ({ page }) => {
  const { create, upload } = await setup(page);
  const id = await create("document", "Dateien");
  const pdf = await upload(id, "Plan.pdf", "application/pdf", samplePdf(["Eins", "Zwei"]));
  const html = await upload(id, "lang.html", "text/html", Buffer.from(`<!doctype html><html><body><h1>Bericht</h1>${"<p>Zeile</p>".repeat(200)}<p id="ende">Ende</p></body></html>`));
  await page.goto(`/#page=${id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
  const open = (event: string, src: string, title: string) => page.evaluate(({ event, src, title }) => void window.dispatchEvent(new CustomEvent(event, { detail: { src, title } })), { event, src, title });

  await open("flowplan:pdf", pdf, "Plan.pdf");
  const viewer = page.getByRole("dialog", { name: "Plan.pdf" });
  const second = viewer.getByRole("group", { name: "Seite 2 von 2" });
  await expect(second.locator("p.sr-only")).toContainText("Zwei", { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);

  await open("flowplan:html", html, "lang.html");
  const preview = page.getByRole("dialog", { name: "lang.html" });
  const frame = page.frameLocator(".html-viewer-frame");
  await expect(frame.getByRole("heading", { name: "Bericht" })).toBeVisible({ timeout: 20_000 });
  // The last control before the frame, whatever the instance offers.
  await preview.locator("a[href], button, input").last().focus();
  await page.keyboard.press("Tab");
  await expect(preview).toContainText("mit Umschalt+Tab kommst du zurück");
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");
  await page.keyboard.press("End");
  // Not toBeInViewport: scripts are off in the frame.
  await expect.poll(async () => (await frame.locator("#ende").boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);
  // Tab past its end never lands on the page behind the viewer.
  await page.keyboard.press("Tab");
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest(".html-viewer"))).toBe(true);
});

test("image viewer: writing in the rename dialog does not zoom or turn the picture", async ({ page }) => {
  const { database, command, upload } = await setup(page);
  const id = await database("Bilder", [{ id: "title", name: "Name", type: "text" }, { id: "media", name: "Anhänge", type: "files" }], { type: "table", recordOpen: "side" });
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
  const src = await upload(id, "foto.png", "image/png", png);
  const row = await command({ action: "row.create", pageId: id, cells: { title: "Angebot", media: [src] } });
  await page.goto(`/#page=${id}&row=${row.id}`);
  await page.getByRole("link", { name: "foto.png", exact: true }).click({ timeout: 30_000 });
  const viewer = page.getByRole("dialog", { name: "foto.png", exact: true });
  await viewer.getByRole("button", { name: "Umbenennen", exact: true }).click();
  const name = page.locator(".confirm-prompt-field");
  await expect(name).toBeFocused();
  await name.fill("");
  await page.keyboard.type("a+0-1");
  await expect(name).toHaveValue("a+0-1");
});
