import { test, expect, type Page, type Browser } from "@playwright/test";
import { blockMenuLevel, closeBlockMenu } from "./block-menu";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { toggleReadingMode } from "./page-top-bar";
import { embedTools, openEmbedTool } from "./database-controls";

// Block options of a linked database (#852): "Kompakt" hides the header
// and the view's toolbar for the editor (a handle stays) and for a reader;
// "Volle Breite" makes the block wider than the text column on desktop and
// leaves it in the column on phones. And a page's "+ Eigenschaft" (#853):
// searching the type list for "formula" shows the note about databases, and
// its button opens the linked database's properties. Quieter views
// (#1347): no "Entfernen" in the header, "Ohne Rahmen" keeps header and
// toolbar, the page's formatting toolbar rests while one works in the
// view, and reading mode leaves out Group, Properties and the settings
// (filter, sort and search as plain icons beside the tabs). Phones have one
// row of tools beside the tabs (#2063).
const LOAD = 30_000;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "test-results/linked-database-options";

async function fixture(page: Page, suffix: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async (pid: string) => (await page.request.get(`/api/pages/${pid}`)).json();
  const create = (kind: string, title: string) => command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title });
  const source = await create("database", `VA Lines ${suffix}`),
    host = await create("document", `Script ${suffix}`);
  await command({
    action: "database.update",
    pageId: source.id,
    version: (await read(source.id)).database.version,
    fields: [
      { id: "title", name: "Line", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  for (const [title, status] of [["Alpha", "Open"], ["Beta", "Done"], ["Gamma", "Done"]]) await command({ action: "row.create", pageId: source.id, cells: { title, status } });
  const { htmlState, escaped } = await import("../../lib/document-server");
  const views = escaped(JSON.stringify((await read(source.id)).database.views));
  const linked = (extra = "") => `<div data-linked-database="${randomUUID()}" data-linked-source="${source.id}" data-linked-version="1" data-linked-views="${views}"${extra}>Linked</div>`;
  const seed = async (html: string) =>
    command({ action: "document.sync", pageId: host.id, generation: (await read(host.id)).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return { boot, source, host, command, read, seed, linked };
}
// A reader of the workspace with a session of their own.
async function reader(browser: Browser, workspaceId: string) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Voice Actor", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, uid, "viewer");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const mobile = test.info().project.name === "mobile";
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile, locale: "de-DE" });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  return context.newPage();
}
const opacity = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).opacity);

test("Kompakt hides header and toolbar for editors (a handle stays) and for readers", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "The block menu by mouse; phones are covered by the reader and the handle below.");
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `${Date.now()}`);
  await f.seed(`<p>Lines for the recording.</p>${f.linked()}<p>End of the script.</p>`);
  // What a reader sees without the option (documented in the PR).
  const other = await reader(browser, f.boot.workspace.id);
  await other.goto(`${origin}/#page=${f.host.id}`);
  const theirs = other.locator(".linked-database");
  await expect(theirs.locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
  await expect(theirs.locator(".linked-database-header")).toBeVisible();
  const readerToolbar = await theirs.locator(".database-tabs button, .database-toolbar button").evaluateAll((buttons) =>
    buttons.filter((b) => (b as HTMLElement).offsetParent).map((b) => b.getAttribute("aria-label") || b.textContent?.trim() || ""),
  );
  console.log(`reader toolbar before #852: ${JSON.stringify(readerToolbar)}`);
  await theirs.screenshot({ path: `${shots}/reader-before.png` });

  await page.goto(`/#page=${f.host.id}`);
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
  await expect(block.locator(".linked-database-header")).toBeVisible();
  await expect(block.locator(".database-toolbar")).toBeVisible();
  await page.getByRole("button", { name: "Blockaktionen: Verknüpfte Datenbank", exact: true }).click();
  // Its look is one level of the menu.
  await blockMenuLevel(page, "Anzeige");
  const compact = page.getByRole("menuitemcheckbox", { name: "Kompakt", exact: true });
  await expect(compact).toHaveAttribute("aria-checked", "false");
  await compact.click();
  await expect(compact).toHaveAttribute("aria-checked", "true");
  // Search stays in the block menu while the toolbar is hidden.
  await expect(page.getByRole("menuitem", { name: "Suchen", exact: true })).toBeVisible();
  await closeBlockMenu(page);
  await expect(block.locator(".linked-database-header")).toHaveCount(0);
  await expect(block.locator(".database-tabs, .database-toolbar")).toHaveCount(0);
  await expect(block.locator("tbody tr")).toHaveCount(3);
  // The handle: hidden until hovered or focused, reachable by keyboard.
  const handle = block.getByRole("button", { name: "Optionen der verknüpften Datenbank", exact: true });
  await page.mouse.move(5, 5);
  await expect.poll(() => opacity(page, ".linked-database-handle")).toBe("0");
  await block.locator("tbody tr").first().hover();
  await expect.poll(() => opacity(page, ".linked-database-handle")).toBe("1");
  await block.screenshot({ path: `${shots}/compact-editor-hover.png` });
  await page.mouse.move(5, 5);
  await handle.focus();
  await expect.poll(() => opacity(page, ".linked-database-handle")).toBe("1");
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Suchen", exact: true }).click();
  const search = block.getByRole("searchbox", { name: "Datenbank durchsuchen" }).or(block.getByLabel("Datenbank durchsuchen", { exact: true }));
  await expect(search).toBeFocused();
  await search.fill("Beta");
  await expect(block.locator("tbody tr")).toHaveCount(1);
  await search.fill("");
  await expect(block.locator("tbody tr")).toHaveCount(3);
  // Records open as before.
  await block.locator("tbody tr", { hasText: "Alpha" }).getByText("Alpha", { exact: true }).click();
  await expect(page.getByRole("dialog", { name: /^Eintrag „/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /^Eintrag „/ })).toHaveCount(0);
  await expect.poll(async () => (await f.read(f.host.id)).html as string, { timeout: 15_000 }).toContain('data-linked-compact="true"');
  // The reader: the table alone, no handle.
  await other.reload();
  await expect(theirs.locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
  await expect(theirs.locator(".linked-database-header")).toHaveCount(0);
  await expect(theirs.locator(".database-tabs, .database-toolbar")).toHaveCount(0);
  await expect(theirs.locator(".linked-database-handle")).toHaveCount(0);
  await theirs.screenshot({ path: `${shots}/compact-reader.png` });
  // Off again from the handle.
  await block.locator("tbody tr").first().hover();
  await handle.click();
  await blockMenuLevel(page, "Anzeige");
  await page.getByRole("menuitemcheckbox", { name: "Kompakt", exact: true }).click();
  await expect(block.locator(".linked-database-header")).toBeVisible();
  await expect(block.locator(".database-toolbar")).toBeVisible();
  await other.close();
  expect(errors).toEqual([]);
});

test("Volle Breite: wider than the text column on desktop, unchanged on phones; a compact reader on the phone", async ({ page, browser }, info) => {
  mkdirSync(shots, { recursive: true });
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `${Date.now()}`);
  await f.seed(`<p>Lines for the recording, a paragraph as wide as the text column of the page.</p>${f.linked(' data-linked-width="full"')}<p>Between.</p>${f.linked()}`);
  await page.goto(`/#page=${f.host.id}`);
  if (mobile) {
    const shade = page.locator(".nav-shade");
    if (await shade.isVisible()) await shade.click({ position: { x: 300, y: 600 } });
  }
  const blocks = page.locator(".linked-database");
  await expect(blocks.nth(0).locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
  await expect(blocks.nth(1).locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
  const text = (await page.locator(".ProseMirror > p").first().boundingBox())!;
  const wide = (await blocks.nth(0).boundingBox())!,
    normal = (await blocks.nth(1).boundingBox())!;
  const main = (await page.locator(".main-scroll").boundingBox())!;
  if (mobile) {
    expect(Math.abs(wide.width - normal.width)).toBeLessThan(2);
    expect(Math.abs(wide.x - normal.x)).toBeLessThan(2);
  } else {
    expect(Math.abs(normal.width - text.width)).toBeLessThan(2);
    expect(wide.width).toBeGreaterThan(text.width + 200);
    // About 40 px from either edge of the main area (its scrollbar counts on the right).
    expect(wide.x - main.x).toBeGreaterThanOrEqual(30);
    expect(wide.x - main.x).toBeLessThanOrEqual(50);
    expect(main.x + main.width - (wide.x + wide.width)).toBeGreaterThanOrEqual(20);
    expect(main.x + main.width - (wide.x + wide.width)).toBeLessThanOrEqual(50);
  }
  // Nothing scrolls sideways.
  expect(await page.locator(".main-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${shots}/full-width-${info.project.name}.png`, fullPage: false });
  if (!mobile) {
    // Switched on from the block menu, the second block widens as well.
    await page.getByRole("button", { name: "Blockaktionen: Verknüpfte Datenbank", exact: true }).nth(1).click();
    await blockMenuLevel(page, "Anzeige");
    await page.getByRole("menuitemcheckbox", { name: "Volle Breite", exact: true }).click();
    await closeBlockMenu(page);
    await expect.poll(async () => (await blocks.nth(1).boundingBox())!.width).toBeGreaterThan(text.width + 200);
  } else {
    // A compact block on a phone (a page of its own): the handle is always
    // there for editors, a reader sees the table alone.
    const g = await fixture(page, `phone ${Date.now()}`);
    await g.seed(`<p>Phone.</p>${g.linked(' data-linked-compact="true"')}`);
    await page.goto(`/#page=${g.host.id}`);
    const shade = page.locator(".nav-shade");
    if (await shade.isVisible()) await shade.click({ position: { x: 300, y: 600 } });
    const mine = page.locator(".linked-database");
    await expect(mine.locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
    await expect(mine.locator(".database-toolbar, .linked-database-header")).toHaveCount(0);
    await expect.poll(() => opacity(page, ".linked-database-handle")).toBe("1");
    await page.screenshot({ path: `${shots}/compact-editor-mobile.png` });
    const other = await reader(browser, g.boot.workspace.id);
    await other.goto(`${origin}/#page=${g.host.id}`);
    const otherShade = other.locator(".nav-shade");
    if (await otherShade.isVisible({ timeout: 3000 }).catch(() => false)) await otherShade.click({ position: { x: 300, y: 600 } });
    const theirs = other.locator(".linked-database");
    await expect(theirs.locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
    await expect(theirs.locator(".linked-database-header, .database-toolbar, .linked-database-handle")).toHaveCount(0);
    await other.screenshot({ path: `${shots}/compact-reader-mobile.png` });
    await other.close();
  }
  expect(errors).toEqual([]);
});

test("a page at Volle Breite widens its linked databases too, as a table and as a list", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Phones have no page width.");
  mkdirSync(shots, { recursive: true });
  const f = await fixture(page, `${Date.now()}`);
  const views = (await f.read(f.source.id)).database.views;
  await f.command({
    action: "database.update",
    pageId: f.source.id,
    version: (await f.read(f.source.id)).database.version,
    fields: (await f.read(f.source.id)).database.fields,
    views: [...views, { id: "list", name: "Liste", type: "list", filters: [], sorts: [] }],
  });
  const { escaped } = await import("../../lib/document-server");
  const list = escaped(JSON.stringify([{ id: "list", name: "Liste", type: "list", filters: [], sorts: [] }]));
  await f.seed(`<p>Lines.</p>${f.linked()}<div data-linked-database="${randomUUID()}" data-linked-source="${f.source.id}" data-linked-version="1" data-linked-views="${list}">Linked</div>`);
  const widths = async () => {
    await page.goto("about:blank");
    await page.goto(`/#page=${f.host.id}`);
    const blocks = page.locator(".linked-database");
    await expect(blocks.nth(0).locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
    await expect(blocks.nth(1).locator(".record-list-item")).toHaveCount(3, { timeout: LOAD });
    const measure = (i: number) =>
      blocks.nth(i).evaluate((el) => {
        const view = el.querySelector(".data-table, .record-list") as HTMLElement | null;
        return { block: el.getBoundingClientRect().width, view: view?.getBoundingClientRect().width ?? 0 };
      });
    return { table: await measure(0), list: await measure(1), text: (await page.locator(".ProseMirror > p").first().boundingBox())!.width };
  };
  const normal = await widths();
  await f.command({ action: "page.update", pageId: f.host.id, patch: { full_width: true } });
  const wide = await widths();
  console.log(`page width normal ${JSON.stringify(normal)} full ${JSON.stringify(wide)}`);
  await page.screenshot({ path: `${shots}/page-full-width-desktop.png` });
  expect(wide.text).toBeGreaterThan(normal.text + 200);
  for (const kind of ["table", "list"] as const) {
    expect(wide[kind].block).toBeGreaterThan(normal[kind].block + 200);
    expect(Math.abs(wide[kind].block - wide.text)).toBeLessThan(2);
  }
  // The list fills its block; the table is as wide as its columns.
  expect(wide.list.view).toBeGreaterThan(wide.list.block - 40);
});

test("+ Eigenschaft: searching the types for a formula shows the note, its button opens the database's properties", async ({ page }, info) => {
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `${Date.now()}`);
  await f.seed(`<p>Script with a linked database.</p>${f.linked()}`);
  await page.goto(`/#page=${f.host.id}`);
  if (info.project.name === "mobile") {
    const shade = page.locator(".nav-shade");
    if (await shade.isVisible()) await shade.click({ position: { x: 300, y: 600 } });
  }
  await expect(page.locator(".linked-database tbody tr, .linked-database .database").first()).toBeVisible({ timeout: LOAD });
  const bar = page.getByRole("region", { name: "Tags und Eigenschaften" });
  await bar.getByRole("button", { name: "Eigenschaft", exact: true }).click();
  await page.getByRole("menuitem", { name: "Neue Eigenschaft …", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Neue Eigenschaft", exact: true });
  const types = dialog.getByRole("radiogroup", { name: "Typ", exact: true });
  await expect(types.getByRole("radio", { name: "Text", exact: true })).toHaveAttribute("aria-checked", "true");
  // The note is always at the end of the list.
  const note = dialog.locator(".property-type-note");
  await expect(note).toContainText("Formeln sind Eigenschaften von Datenbanken.");
  await expect(note.getByRole("link", { name: "Mehr dazu" })).toHaveAttribute("href", "https://docs.flowplan.org/de/properties-and-formulas");
  const search = dialog.getByRole("searchbox", { name: "Typ suchen", exact: true });
  await search.fill("Zahl");
  await expect(types.getByRole("radio")).toHaveCount(1);
  await types.getByRole("radio", { name: "Zahl", exact: true }).click();
  await expect(types.getByRole("radio", { name: "Zahl", exact: true })).toHaveAttribute("aria-checked", "true");
  for (const query of ["formula", "Formel"]) {
    await search.fill(query);
    await expect(types).toBeHidden();
    await expect(note).toHaveClass(/found/);
    await expect(dialog.getByText("Kein passender Typ.")).toHaveCount(0);
  }
  await search.fill("formula");
  await dialog.screenshot({ path: `${shots}/property-type-formula-${info.project.name}.png` });
  await search.fill("xyz");
  await expect(dialog.locator(".property-type-empty")).toHaveText("Kein passender Typ.");
  await expect(note).not.toHaveClass(/found/);
  await search.fill("formula");
  await note.getByRole("button", { name: new RegExp(`^Eigenschaften von „VA Lines`) }).click();
  await expect(page).toHaveURL(new RegExp(`#page=${f.source.id}$`));
  const add = page.getByRole("dialog", { name: "Eigenschaft hinzufügen", exact: true });
  await expect(add).toBeVisible({ timeout: LOAD });
  await expect(page).toHaveURL(new RegExp(`#page=${f.source.id}$`));
  // Without column headers (a list, a board) the ⋯ menu adds a property too.
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);
  await page.getByRole("button", { name: "Weitere Werkzeuge", exact: true }).click();
  await page.getByRole("menuitem", { name: "Eigenschaft hinzufügen …", exact: true }).click();
  await expect(add).toBeVisible();
  expect(errors).toEqual([]);
});

test("quieter linked views (#1347): no Entfernen, Ohne Rahmen, the toolbar rests, reading mode without disabled tools", async ({ page }, info) => {
  mkdirSync(shots, { recursive: true });
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `${Date.now()}`);
  await f.seed(`<p>Lines for the recording.</p>${f.linked()}<p>End of the script.</p>`);
  await page.goto(`/#page=${f.host.id}`);
  if (mobile) {
    const shade = page.locator(".nav-shade");
    if (await shade.isVisible()) await shade.click({ position: { x: 300, y: 600 } });
  }
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
  const header = block.locator(".linked-database-header");
  await expect(header).toBeVisible();
  // The header names the source; removing goes by the block menu or the keyboard.
  await expect(header.getByRole("link")).toContainText("VA Lines");
  await expect(header.getByRole("button")).toHaveCount(0);
  if (!mobile) {
    await expect(block.locator(".database-toolbar").getByRole("button", { name: "Ansicht und Eigenschaften", exact: true })).toBeVisible();
    // The formatting toolbar: there for the text, resting (its place kept)
    // while one works in the linked view, back with a click in the text.
    const toolbar = page.getByRole("toolbar", { name: "Textformatierung" });
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    await editor.getByText("Lines for the recording.", { exact: true }).click();
    await expect(toolbar).toBeVisible();
    const before = (await page.locator(".page-layout .editor-toolbar").boundingBox())!;
    await header.locator("span").first().click();
    await expect(page.locator(".page-layout .editor-toolbar")).toBeHidden();
    await expect(page.locator(".page-layout .editor-toolbar")).toHaveCount(1);
    await page.screenshot({ path: `${shots}/toolbar-resting.png` });
    await block.getByRole("button", { name: /^Filtern/ }).focus();
    await expect(page.locator(".page-layout .editor-toolbar")).toBeHidden();
    await editor.getByText("End of the script.", { exact: true }).click();
    await expect(toolbar).toBeVisible();
    // Nothing moved meanwhile.
    expect(Math.abs((await page.locator(".page-layout .editor-toolbar").boundingBox())!.x - before.x)).toBeLessThan(1);

    // "Ohne Rahmen" from the block menu: the frame goes, header and toolbar stay.
    await page.getByRole("button", { name: "Blockaktionen: Verknüpfte Datenbank", exact: true }).click();
    await blockMenuLevel(page, "Anzeige");
    const borderless = page.getByRole("menuitemcheckbox", { name: "Ohne Rahmen", exact: true });
    await expect(borderless).toHaveAttribute("aria-checked", "false");
    await borderless.click();
    await expect(borderless).toHaveAttribute("aria-checked", "true");
    await closeBlockMenu(page);
    await expect(block).toHaveClass(/borderless/);
    await expect(header).toBeVisible();
    await expect(block.locator(".database-tabs")).toBeVisible();
    await expect(block.locator(".database-toolbar")).toBeVisible();
    expect(await block.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgba(0, 0, 0, 0)");
    await block.screenshot({ path: `${shots}/borderless.png` });
    await expect.poll(async () => (await f.read(f.host.id)).html as string, { timeout: 15_000 }).toContain('data-linked-border="none"');
    // Kompakt has no frame anyway: the option is not offered there.
    await page.getByRole("button", { name: "Blockaktionen: Verknüpfte Datenbank", exact: true }).click();
    await blockMenuLevel(page, "Anzeige");
    await page.getByRole("menuitemcheckbox", { name: "Kompakt", exact: true }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Ohne Rahmen", exact: true })).toHaveCount(0);
    await page.getByRole("menuitemcheckbox", { name: "Kompakt", exact: true }).click();
    await closeBlockMenu(page);
    await expect(header).toBeVisible();
  }

  // Reading mode: filter, sort and search stay, as plain icons beside the
  // view tabs; Group, Properties and the view's settings are left out
  // instead of shown disabled.
  await toggleReadingMode(page, "Lesemodus");
  await expect(page.locator(".linked-database[data-reading]")).toHaveCount(1);
  if (!mobile) {
    const tools = block.locator(".database-tab-tools");
    await expect(tools.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
    await expect(tools.getByRole("button", { name: "Sortierung", exact: true })).toBeVisible();
    await expect(tools.getByRole("button", { name: "Suchen", exact: true })).toBeVisible();
    await expect(block.locator(".database-toolbar")).toHaveCount(0);
    await expect(block.getByRole("button", { name: /^Gruppieren/ })).toHaveCount(0);
    await expect(block.getByRole("button", { name: /^Eigenschaften/ })).toHaveCount(0);
    await expect(block.getByRole("button", { name: "Ansicht und Eigenschaften", exact: true })).toHaveCount(0);
  } else {
    await embedTools(block).getByRole("button", { name: "Ansicht", exact: true }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Sortieren", "Filtern"]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem")).toHaveCount(0);
  }
  await block.screenshot({ path: `${shots}/reading-${info.project.name}.png` });
  await toggleReadingMode(page, "Bearbeiten");
  if (!mobile) {
    await expect(block.locator(".database-toolbar").getByRole("button", { name: "Ansicht und Eigenschaften", exact: true })).toBeVisible();
    // Removing the block: from its block menu.
    await page.getByRole("button", { name: "Blockaktionen: Verknüpfte Datenbank", exact: true }).click();
    await page.getByRole("menuitem", { name: "Löschen", exact: true }).click();
    await expect(block).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("on a phone a linked database has one row: tabs, Suchen, Ansicht, Neu and …", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Computers keep the toolbar below the tabs.");
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page, `${Date.now()}`);
  await f.seed(`<p>Lines for the recording.</p>${f.linked()}<p>End of the script.</p>`);
  await page.goto(`/#page=${f.host.id}`);
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(3, { timeout: LOAD });
  await expect(block.locator(".database-toolbar")).toHaveCount(0);
  const tools = embedTools(block);
  const buttons = tools.getByRole("button");
  await expect(buttons).toHaveCount(4);
  for (const [i, name] of ["Suchen", "Ansicht", "Neu", "Weitere Werkzeuge"].entries()) await expect(buttons.nth(i)).toHaveAccessibleName(name);
  // Beside the tabs on one line, all of them on screen, 44 px for a finger.
  const tab = (await block.locator(".database-tabs").getByRole("button", { name: "Tabelle", exact: true }).boundingBox())!;
  for (const button of await buttons.all()) {
    const box = (await button.boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - (tab.y + tab.height / 2))).toBeLessThan(6);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(box.width).toBeGreaterThanOrEqual(43.5);
    expect(box.height).toBeGreaterThanOrEqual(43.5);
  }
  await block.screenshot({ path: `${shots}/one-row-mobile.png` });

  // "Ansicht" names the tools; each opens its sheet.
  await tools.getByRole("button", { name: "Ansicht", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Sortieren", "Filtern", "Gruppieren", "Eigenschaften", "Ansicht und Eigenschaften"]);
  await page.getByRole("menuitem", { name: "Eigenschaften", exact: true }).click();
  const properties = page.getByRole("dialog", { name: "Sichtbare Eigenschaften", exact: true });
  // Shown once the document has taken it: click(), not uncheck()/check().
  await properties.getByRole("checkbox", { name: "Status", exact: true }).click();
  await expect(block.locator("thead")).not.toContainText("Status");
  await properties.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(properties).toHaveCount(0);
  await openEmbedTool(page, block, /^Gruppieren/);
  const grouping = page.getByRole("dialog", { name: "Gruppierung", exact: true });
  await grouping.getByRole("radio", { name: "Status", exact: true }).click();
  await expect(grouping.getByRole("radio", { name: "Status", exact: true })).toBeChecked();
  await grouping.getByRole("button", { name: "Fertig", exact: true }).click();
  // What is set stands in the menu; a grouped table folds from there.
  await tools.getByRole("button", { name: "Ansicht", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /^Gruppieren/ })).toContainText("Nach Status");
  await expect(page.getByRole("menuitem", { name: "Alle Gruppen einklappen", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  // Import and export are in the "…".
  await tools.getByRole("button", { name: "Weitere Werkzeuge", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Importieren …", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Exportieren …", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "CSV (aktuelle Ansicht)", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Zurück", exact: true }).click();
  await page.keyboard.press("Escape");

  await tools.getByRole("button", { name: "Suchen", exact: true }).click();
  const search = page.getByRole("dialog", { name: "Suchen", exact: true });
  await search.getByRole("searchbox", { name: "Datenbank durchsuchen" }).fill("Beta");
  await search.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(block.locator("tbody .title-cell")).toHaveText(["Beta"]);
  await expect(tools.getByRole("button", { name: "„Beta“", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
