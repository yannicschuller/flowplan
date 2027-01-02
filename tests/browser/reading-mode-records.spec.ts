import { test, expect, type Page, type Browser } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { toggleReadingMode } from "./page-top-bar";
import { embedTools, openEmbedTool } from "./database-controls";

// Reading mode keeps a linked database's records editable (#1347): a field,
// a checkbox and a board card change while the view stays as saved. And
// filters of one's own on top of the view's: added and removed below the
// tabs, the filter icon highlighted while they narrow the view, kept in the
// account and seen by nobody else.
const LOAD = 30_000;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "test-results/reading-mode-records";

async function fixture(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async (pid: string) => (await page.request.get(`/api/pages/${pid}`)).json();
  const create = (kind: string, title: string) => command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title });
  const suffix = `${Date.now()}`;
  const source = await create("database", `Packliste ${suffix}`),
    host = await create("document", `Wochenende ${suffix}`);
  await command({
    action: "database.update",
    pageId: source.id,
    version: (await read(source.id)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "done", name: "Gepackt", type: "checkbox" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
      { id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "status" },
    ],
  });
  const rows: Record<string, string> = {};
  for (const [title, done, status] of [["Alpha", false, "Offen"], ["Beta", true, "Fertig"]] as const)
    rows[title] = (await command({ action: "row.create", pageId: source.id, cells: { title, done, status } })).id;
  const { htmlState, escaped } = await import("../../lib/document-server");
  const block = randomUUID();
  const views = escaped(JSON.stringify((await read(source.id)).database.views));
  const html = `<p>Für Samstag.</p><div data-linked-database="${block}" data-linked-source="${source.id}" data-linked-version="1" data-linked-views="${views}">Linked</div><p>Los um sieben.</p>`;
  await command({ action: "document.sync", pageId: host.id, generation: (await read(host.id)).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  const cells = async (row: string) => ((await read(source.id)).rows as { id: string; cells: Record<string, unknown> }[]).find((r) => r.id === row)!.cells;
  // The embed's saved views and their version, as the server keeps them.
  const linked = async () => (await page.request.get(`/api/pages/${host.id}/linked/${block}`)).json();
  const saved = async () => {
    const data = await linked();
    return JSON.stringify([data.database.version, data.database.views]);
  };
  return { boot, source, host, block, rows, cells, linked, saved };
}
// A reader of the workspace with a session of their own.
async function reader(browser: Browser, workspaceId: string) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Leserin", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, uid, "viewer");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "de-DE" });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  await context.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  return context.newPage();
}

test("reading mode: a field, a checkbox and a board card change, the view stays as saved", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Cells and cards by mouse.");
  test.setTimeout(120_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page);
  const before = await f.saved();
  await page.goto(`/#page=${f.host.id}`);
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(2, { timeout: LOAD });
  await toggleReadingMode(page, "Lesemodus");
  await expect(page.locator(".linked-database[data-reading]")).toHaveCount(1);
  // No view changes on offer: no new view, no toolbar of chips.
  await expect(block.getByRole("button", { name: "Ansicht hinzufügen", exact: true })).toHaveCount(0);
  await expect(block.locator(".database-toolbar")).toHaveCount(0);

  // Columns: selection, Name, Notiz, Gepackt, Status.
  const alpha = block.locator(`tr[data-row-id="${f.rows.Alpha}"]`);
  // A checkbox: one click ticks it.
  await alpha.locator("> td:nth-child(4)").click();
  await expect(alpha.locator("> td:nth-child(4) .check-display.checked")).toBeVisible();
  await expect.poll(async () => (await f.cells(f.rows.Alpha)).done, { timeout: 15_000 }).toBe(true);
  // And with the keyboard, named and with its state (#2024).
  const packed = alpha.getByRole("checkbox", { name: "Gepackt: Alpha" });
  await expect(packed).toHaveAttribute("aria-checked", "true");
  await packed.focus();
  await page.keyboard.press("Space");
  await expect(packed).toHaveAttribute("aria-checked", "false");
  await expect.poll(async () => !!(await f.cells(f.rows.Alpha)).done, { timeout: 15_000 }).toBe(false);
  // A text field: opened by a click, saved on leaving it.
  await alpha.locator("> td:nth-child(3)").click();
  const input = alpha.getByRole("textbox", { name: "Notiz" });
  await expect(input).toBeFocused();
  await input.fill("Wasserdicht");
  await page.keyboard.press("Tab");
  await expect.poll(async () => (await f.cells(f.rows.Alpha)).note, { timeout: 15_000 }).toBe("Wasserdicht");
  await expect(alpha).toContainText("Wasserdicht");

  // The board: a card goes to the other column, still in reading mode.
  await block.locator(".database-tabs").getByRole("button", { name: /Board/ }).click();
  const column = (name: string) => block.getByRole("region", { name: `Gruppe ${name}`, exact: true });
  await expect(column("Offen").locator(".record-card", { hasText: "Alpha" })).toBeVisible({ timeout: LOAD });
  await column("Offen").locator(".record-card", { hasText: "Alpha" }).hover();
  await page.mouse.down();
  const target = (await column("Fertig").locator(".record-card", { hasText: "Beta" }).boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height - 4, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await f.cells(f.rows.Alpha)).status, { timeout: 15_000 }).toBe("Fertig");
  await expect(column("Fertig").locator(".record-card", { hasText: "Alpha" })).toBeVisible();
  await block.screenshot({ path: `${shots}/board-${info.project.name}.png` });

  // The embed's views and their version are as they were.
  expect(await f.saved()).toBe(before);
  await toggleReadingMode(page, "Bearbeiten");
  expect(errors).toEqual([]);
});

test("reading mode on a phone: filters of one's own in the view's sheet, the order to look at", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones have the tools behind “Ansicht”.");
  test.setTimeout(120_000);
  const f = await fixture(page);
  const before = await f.saved();
  await page.goto(`/#page=${f.host.id}`);
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(2, { timeout: LOAD });
  await toggleReadingMode(page, "Lesemodus");
  await expect(page.locator(".linked-database[data-reading]")).toHaveCount(1);
  const view = embedTools(block).getByRole("button", { name: /^Ansicht/ });
  await expect(view).toHaveAccessibleName("Ansicht");
  // Only what helps to read: no grouping, no properties, no settings.
  await view.click();
  await expect(page.getByRole("menuitem")).toHaveText(["Sortieren", "Filtern"]);
  await page.getByRole("menuitem", { name: "Filtern", exact: true }).click();
  const sheet = page.locator(".phone-tool-sheet"),
    condition = page.locator(".chip-sheet");
  await sheet.getByRole("button", { name: "Filter hinzufügen", exact: true }).click();
  await page.getByRole("menuitem", { name: "Gepackt", exact: true }).click();
  // The new filter's own sheet, on top.
  await condition.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(condition).toHaveCount(0);
  await expect(sheet.locator(".personal-filter-badge")).toHaveCount(1);
  await sheet.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(block.locator("tbody tr")).toHaveCount(1);
  await expect(view).toHaveAccessibleName("Ansicht · eigene Filter aktiv");
  await openEmbedTool(page, block, /^Sortieren/);
  await expect(page.getByRole("dialog", { name: "Sortierung", exact: true })).toContainText("Noch keine Sortierung");
  expect(await f.saved()).toBe(before);
});

test("reading mode: filters of one's own, highlighted, kept and not seen by others", async ({ page, browser }, info) => {
  test.skip(info.project.name === "mobile", "Phones have the tools behind “Ansicht” (the test above).");
  test.setTimeout(120_000);
  mkdirSync(shots, { recursive: true });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await fixture(page);
  const before = await f.saved();
  await page.goto(`/#page=${f.host.id}`);
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(2, { timeout: LOAD });
  await toggleReadingMode(page, "Lesemodus");
  await expect(page.locator(".linked-database[data-reading]")).toHaveCount(1);
  const tools = block.locator(".database-tab-tools");
  const filter = tools.getByRole("button", { name: /^Filter/ });
  await expect(filter).toHaveAccessibleName("Filter");
  await expect(filter).not.toHaveClass(/active/);
  // The filter icon shows the badges below the tabs; "Filter hinzufügen"
  // lists the properties, "Erweiterter Filter" last.
  await filter.click();
  const bar = block.locator(".personal-filter-bar");
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Filter hinzufügen", exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem").last()).toHaveText("Erweiterter Filter");
  await menu.getByRole("menuitem", { name: "Gepackt", exact: true }).click();
  // A checkbox starts with "abgehakt": it filters at once.
  await expect(block.locator("tbody tr")).toHaveCount(1);
  await expect(block.locator("tbody tr")).toContainText("Beta");
  await page.keyboard.press("Escape");
  await expect(filter).toHaveClass(/active/);
  await expect(filter).toHaveAccessibleName("Filter · eigene Filter aktiv");
  await expect(bar.locator(".personal-filter-badge")).toHaveCount(1);
  await block.screenshot({ path: `${shots}/personal-filter-${info.project.name}.png` });
  // Kept in the account (shortly after the change), the view untouched.
  await expect.poll(async () => JSON.stringify((await f.linked()).personalFilters), { timeout: 15_000 }).toContain('"op":"checked"');
  expect(await f.saved()).toBe(before);

  // After a reload: still filtered, still highlighted.
  await page.reload();
  await expect(page.locator(".linked-database[data-reading]")).toHaveCount(1, { timeout: LOAD });
  await expect(block.locator("tbody tr")).toHaveCount(1, { timeout: LOAD });
  await expect(filter).toHaveClass(/active/);

  // Someone else sees every record and no highlight.
  const other = await reader(browser, f.boot.workspace.id);
  await other.goto(`${origin}/#page=${f.host.id}`);
  const theirs = other.locator(".linked-database");
  await expect(theirs.locator("tbody tr")).toHaveCount(2, { timeout: LOAD });
  const theirFilter = theirs.locator(".database-tab-tools").getByRole("button", { name: /^Filter/ });
  await expect(theirFilter).toBeVisible();
  await expect(theirFilter).not.toHaveClass(/active/);
  await other.close();

  // Removed from its badge: all records again, no highlight.
  await filter.click();
  await bar.getByRole("button", { name: /^Filter „.+“ entfernen$/ }).click();
  await expect(bar.getByRole("button", { name: "Filter hinzufügen" })).toBeFocused();
  await expect(block.locator("tbody tr")).toHaveCount(2);
  await expect(filter).not.toHaveClass(/active/);
  await expect.poll(async () => JSON.stringify((await f.linked()).personalFilters), { timeout: 15_000 }).toBe("{}");
  // Left with Tab before a value was given: no filter, and the focus is not
  // lost with the badge (on phones the panel is a sheet, which keeps it).
  if (info.project.name !== "mobile") {
    await bar.getByRole("button", { name: "Filter hinzufügen", exact: true }).click();
    await menu.getByRole("menuitem", { name: "Notiz", exact: true }).click();
    const panel = page.locator(".chip-popover");
    await expect(panel).toBeVisible();
    for (let i = 0; i < 8 && (await panel.count()); i++) {
      await page.keyboard.press("Tab");
      // The panel looks a frame later where the focus is.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    }
    await expect(bar.locator(".personal-filter-badge")).toHaveCount(0);
    await expect(bar.getByRole("button", { name: "Filter hinzufügen" })).toBeFocused();
  }
  // The sort icon shows the view's order to look at.
  await tools.getByRole("button", { name: "Sortierung", exact: true }).click();
  await expect(block.locator(".view-sort-line")).toContainText("Noch keine Sortierung");
  expect(await f.saved()).toBe(before);
  // Without a hit: the empty view names the filter as the reason, not an
  // empty database, and takes it away.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "row.delete", pageId: f.source.id, rowId: f.rows.Beta } });
  await page.reload();
  await expect(block.locator("tbody tr")).toHaveCount(1, { timeout: LOAD });
  await filter.click();
  await bar.getByRole("button", { name: "Filter hinzufügen", exact: true }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Gepackt", exact: true }).click();
  await page.keyboard.press("Escape");
  const nothing = block.locator(".database-empty");
  await expect(nothing).toContainText("Passe deine Suche oder Filter an.");
  await nothing.getByRole("button", { name: "Eigene Filter entfernen" }).click();
  await expect(block.locator("tbody tr")).toHaveCount(1);
  await expect.poll(async () => JSON.stringify((await f.linked()).personalFilters), { timeout: 15_000 }).toBe("{}");
  await toggleReadingMode(page, "Bearbeiten");
  expect(errors).toEqual([]);
});

test("edit mode: Sortieren | Filtern | Gruppieren … apart by lines, the search beside the tabs", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Phones show the view's tools in a row of their own.");
  const f = await fixture(page);
  await page.goto(`/#page=${f.host.id}`);
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(2, { timeout: LOAD });
  const chips = block.locator(".database-toolbar .toolbar-chips");
  // In order: Sortieren, a line, Filtern, a line, the view's tools.
  const order = await chips.locator(":scope > *").evaluateAll((els) =>
    els.map((el) => (el.classList.contains("toolbar-divider") ? "|" : (el.querySelector("button") || el).getAttribute("aria-label") || el.textContent?.trim() || "")),
  );
  expect(order[0]).toMatch(/^Sortieren/);
  expect(order[1]).toBe("|");
  expect(order[2]).toMatch(/^Filtern/);
  expect(order[3]).toBe("|");
  // The search at the end of the tabs' row, level with the tabs.
  const search = block.locator(".database-tab-tools").getByRole("button", { name: "Suchen", exact: true });
  await expect(search).toBeVisible();
  const tabs = (await block.locator(".database-tabs").boundingBox())!,
    box = (await search.boundingBox())!;
  expect(Math.abs(box.y + box.height / 2 - (tabs.y + tabs.height / 2))).toBeLessThan(6);
  expect(box.x).toBeGreaterThan(tabs.x + tabs.width - 1);
  await block.screenshot({ path: `${shots}/edit-toolbar.png` });
});

test("edit mode: in a narrow page the view's chips give way before one wraps, and the icon never stands alone (#2081)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Phones show the view's tools in a row of their own.");
  test.setTimeout(90_000);
  const f = await fixture(page);
  await page.goto(`/#page=${f.host.id}`);
  const block = page.locator(".linked-database");
  await expect(block.locator("tbody tr")).toHaveCount(2, { timeout: LOAD });
  const chips = block.locator(".database-toolbar .toolbar-chips");
  const icon = chips.getByRole("button", { name: "Ansicht und Eigenschaften", exact: true });
  await expect(icon).toBeVisible();
  const seen = new Set<number>();
  for (let width = 800; width <= 1440; width += 32) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // The buttons by line: how many stand on each.
    const row = await chips.evaluate((el) => {
      const lines = new Map<number, number>();
      for (const button of el.querySelectorAll("button")) {
        const r = button.getBoundingClientRect();
        const middle = Math.round((r.top + r.height / 2) / 8);
        lines.set(middle, (lines.get(middle) || 0) + 1);
      }
      return { room: el.clientWidth, lines: [...lines.values()], over: el.scrollWidth - el.clientWidth };
    });
    const at = `${width} px: ${JSON.stringify(row)}`;
    seen.add(row.lines.length);
    expect(row.over, at).toBeLessThanOrEqual(1);
    if (row.room >= 392) expect(row.lines, at).toHaveLength(1);
    expect(row.lines.at(-1), at).toBeGreaterThan(1);
  }
  expect(seen.has(1)).toBe(true);
});
