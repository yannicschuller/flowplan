import { expect, type Page, type Route } from "@playwright/test";
import { closeTab, commandSaves, createPage, dataLossTests, goTo, questions, saves, toBackground, withEditor, words, type Editor, type Server } from "./data-loss";

// A cell of a table, and a record's page: its title and its text
// (lib/row-queue.ts, components/offline-queue.tsx, components/row-document.tsx).
// The shared table of disturbances: ./data-loss.ts.
type Cells = { title: string; note?: string; amount?: number };
async function database(server: Server) {
  const { id } = await createPage(server, "database", "Verlust Datenbank");
  const read = async () => (await server.request.get(`/api/pages/${id}`)).json();
  await server.command({
    action: "database.update",
    pageId: id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "amount", name: "Zahl", type: "number" },
    ],
    views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const { id: rowId } = await server.command({ action: "row.create", pageId: id, cells: { title: "Alpha", note: "Alt" } });
  await server.command({ action: "page.snapshot", pageId: id });
  const rows = async () => (await read()).rows as { id: string; version: number; cells: Cells }[];
  const record = async () => (await (await server.request.get(`/api/pages/${id}/rows/${rowId}`)).json()) as { html: string; snapshots: { kind?: string }[] };
  const restore = async () => server.command({ action: "snapshot.restore", pageId: id, snapshotId: (await read()).snapshots.at(-1).id });
  return { id, rowId, rows, record, restore };
}
// Two people changed the same value: which one counts.
const question = (page: Page, mine: string, theirs: string) => {
  const dialog = page.getByRole("alertdialog", { name: /wurde inzwischen geändert/ });
  return {
    dialog,
    asked: async () => {
      await expect(dialog).toBeVisible({ timeout: 20_000 });
      await expect(dialog.getByRole("definition")).toHaveText([mine, theirs]);
    },
    mine: () => dialog.getByRole("button", { name: "Meine Änderung übernehmen" }).click(),
    theirs: () => dialog.getByRole("button", { name: "Aktuellen Wert behalten" }).click(),
  };
};
const pending = (page: Page) => page.locator(".offline-pending");

type Cell = Editor & { rows: () => Promise<{ version: number; cells: Cells }[]>; id: string; rowId: string; input: (page: Page) => ReturnType<Page["getByRole"]> };
async function cell(server: Server): Promise<Cell> {
  const { id, rowId, rows, restore } = await database(server);
  const row = (page: Page) => page.locator(`.data-table tbody tr[data-row-id="${rowId}"]`);
  const input = (page: Page) => row(page).getByRole("textbox", { name: "Notiz", exact: true });
  const editor: Cell = {
    id,
    rowId,
    rows,
    input,
    isSave: commandSaves("row.update"),
    open: async (page) => {
      await goTo(page, `#page=${id}`);
      await expect(row(page)).toContainText("Alpha", { timeout: 30_000 });
    },
    type: async (page, text, typed) => {
      await row(page).locator("td").nth(2).click();
      await expect(input(page)).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(text);
      if (typed === "done") await page.keyboard.press("Enter");
    },
    shows: (page, text) => expect(row(page)).toContainText(text, { timeout: 40_000 }),
    waiting: (page) => expect(pending(page)).toContainText("1 Offline-Änderung"),
    // A cell has no "Gespeichert" of its own: nothing waits any more.
    saved: (page) => expect(pending(page)).toHaveCount(0, { timeout: 40_000 }),
    arrived: (text, timeout) => expect.poll(async () => (await rows()).map((r) => r.cells.note), { timeout }).toEqual([text]),
    unsent: "kept",
    together: async (page, other) => {
      await Promise.all([editor.type(page, "Von der einen", "open"), editor.type(other, "Von der anderen", "open")]);
      // Both leave the cell before either hears of the other: both requests
      // are made on the same value.
      const both = await Promise.all([page, other].map((tab) => saves(tab.context(), editor, async (route) => {
        await new Promise((done) => setTimeout(done, 700));
        await route.fallback();
      })));
      await Promise.all([page.keyboard.press("Enter"), other.keyboard.press("Enter")]);
      await Promise.all(both.map((line) => line.tried()));
      await expect.poll(async () => (await rows())[0].cells.note, { timeout: 20_000 }).toMatch(/^Von der (einen|anderen)$/);
      // Whose change came second is asked, and nothing is written over
      // before the answer.
      const first = (await rows())[0].cells.note!;
      const [second, mine] = first === "Von der einen" ? [other, "Von der anderen"] : [page, "Von der einen"];
      const ask = question(second, mine, first);
      await ask.asked();
      expect((await rows())[0].cells.note).toBe(first);
      await ask.mine();
      await editor.arrived(mine, 20_000);
      await editor.shows(page, mine);
      await editor.shows(other, mine);
    },
    replaced: async (page, text, back) => {
      // The version has the old note; the change waits and is made on it.
      await restore();
      await back();
      await editor.arrived(text, 60_000);
      await editor.shows(page, text);
    },
  };
  return editor;
}
dataLossTests("Cell", cell);

// Sent again after a restart, the value stays in the cell while the page still
// loads the server's rows; the next change is made on it and asks nothing.
withEditor("Cell: changed again right after the change from offline was sent", "desktop", cell, async ({ page, context, editor }) => {
  const { id } = editor as Cell;
  await editor.open(page);
  const line = await saves(context, editor, "lose");
  await editor.type(page, "Unterwegs", "done");
  await line.tried();
  await editor.waiting(page);
  let answer = () => {};
  const answered = new Promise<void>((done) => (answer = done));
  const late = async (route: Route) => {
    await answered;
    await route.fallback();
  };
  const reload = new RegExp(`/api/pages/${id}(\\?|$)`);
  await page.route(reload, late);
  const said = await words(page);
  const asked = page.waitForRequest(reload);
  await line.back();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await editor.arrived("Unterwegs", 60_000);
  await asked;
  await editor.shows(page, "Unterwegs");
  expect(await said()).not.toContain("Alt");
  const held = await saves(context, editor, "lose");
  await editor.type(page, "Angekommen", "done");
  await held.tried();
  answer();
  await held.back();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await editor.arrived("Angekommen", 60_000);
  await editor.saved(page);
  await editor.shows(page, "Angekommen");
  await expect(page.getByRole("dialog", { name: "Konflikt mit Offline-Änderungen" })).toHaveCount(0);
});

// Somebody else's change on the server, and this window hears of it.
async function changed(page: Page, server: Server, editor: Editor, cells: Partial<Cells>) {
  const { id, rowId, rows } = editor as Cell;
  await server.command({ action: "row.update", pageId: id, rowId, version: (await rows())[0].version, cells });
  await page.evaluate(() => window.dispatchEvent(new Event("flowplan:pages-changed")));
}

withEditor("Cell: somebody else's value arrives while one is still typing", "desktop", cell, async ({ page, editor, server }) => {
  const { rowId, rows, input } = editor as Cell;
  const row = page.locator(`.data-table tbody tr[data-row-id="${rowId}"]`);
  const number = row.getByRole("textbox", { name: "Zahl", exact: true });
  const amount = async (text: string) => {
    await row.locator("td").nth(3).click();
    await expect(number).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
  };
  await editor.open(page);
  // What is typed stays; saving asks. Escape answers nothing.
  await amount("47");
  await changed(page, server, editor, { amount: 12, title: "Beta" });
  await expect(row).toContainText("Beta", { timeout: 20_000 });
  await expect(number).toHaveValue("47");
  await page.keyboard.press("Enter");
  let ask = question(page, "47", "12");
  await ask.asked();
  await page.keyboard.press("Escape");
  await expect(ask.dialog).toBeVisible();
  expect((await rows())[0].cells.amount).toBe(12);
  await ask.mine();
  await expect.poll(async () => (await rows())[0].cells.amount, { timeout: 20_000 }).toBe(47);
  await expect(row).toContainText("47");
  // Escape in the cell drops it, as ever: nothing to ask.
  await amount("1");
  await changed(page, server, editor, { amount: 13, title: "Gamma" });
  await expect(row).toContainText("Gamma", { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(row).toContainText("13");
  await expect(ask.dialog).toHaveCount(0);
  // A formatted text the same; the other value may stay.
  await editor.type(page, "Noch nicht fertig", "open");
  await changed(page, server, editor, { note: "Fremd", title: "Delta" });
  await expect(row).toContainText("Delta", { timeout: 20_000 });
  await expect(input(page)).toHaveText("Noch nicht fertig");
  await page.keyboard.press("Enter");
  ask = question(page, "Noch nicht fertig", "Fremd");
  await ask.asked();
  await ask.theirs();
  await expect(ask.dialog).toHaveCount(0);
  await editor.shows(page, "Fremd");
  expect((await rows())[0].cells.note).toBe("Fremd");
  // Another property changed meanwhile: no question.
  await editor.type(page, "Nur die Notiz", "open");
  await changed(page, server, editor, { title: "Epsilon" });
  await expect(row).toContainText("Epsilon", { timeout: 20_000 });
  await page.keyboard.press("Enter");
  await editor.arrived("Nur die Notiz", 20_000);
  await expect(ask.dialog).toHaveCount(0);
});

withEditor("Cell: the window closes while it asks which value counts", "desktop", cell, async ({ page, context, editor, server }) => {
  const { rows } = editor as Cell;
  questions(page);
  await editor.open(page);
  await editor.type(page, "Getippt", "open");
  await changed(page, server, editor, { note: "Fremd", title: "Beta" });
  await expect(page.locator(".data-table")).toContainText("Beta", { timeout: 20_000 });
  await page.keyboard.press("Enter");
  await question(page, "Getippt", "Fremd").asked();
  await closeTab(page);
  // The next visit asks again; until then the other value stays.
  const again = await context.newPage();
  await again.goto(`/#page=${(editor as Cell).id}`);
  const conflict = again.getByRole("dialog", { name: "Konflikt mit Offline-Änderungen" });
  await expect(conflict).toContainText("Getippt", { timeout: 60_000 });
  expect((await rows())[0].cells.note).toBe("Fremd");
  await conflict.getByRole("button", { name: "Meine Änderung übernehmen" }).click();
  await editor.arrived("Getippt", 20_000);
});

for (const project of ["desktop", "mobile"] as const)
  withEditor(`Record page: somebody else's value arrives while one is still typing (${project})`, project, recordPage, async ({ page, editor, server }) => {
    const { rows } = editor as Cell;
    await editor.open(page);
    const title = page.getByRole("textbox", { name: "Titel des Eintrags", includeHidden: true });
    await title.fill("Halb fertig");
    await changed(page, server, editor, { title: "Von anderen", amount: 12 });
    await expect(page.getByRole("button", { name: "Zahl: 12, ändern" })).toBeVisible({ timeout: 20_000 });
    await expect(title).toHaveValue("Halb fertig");
    await title.blur();
    let ask = question(page, "Halb fertig", "Von anderen");
    await ask.asked();
    await ask.theirs();
    await expect(title).toHaveValue("Von anderen");
    expect((await rows())[0].cells.title).toBe("Von anderen");
    // A property in its panel.
    await page.getByRole("button", { name: "Notiz: Alt, ändern" }).click();
    const note = page.getByRole("dialog", { name: "Notiz ändern" }).getByRole("textbox", { name: "Notiz" });
    await expect(note).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Getippt");
    await expect(note).toHaveText("Getippt");
    await changed(page, server, editor, { note: "Fremd", title: "Neu" });
    await expect(title).toHaveValue("Neu", { timeout: 20_000 });
    await expect(note).toHaveText("Getippt");
    await note.blur();
    ask = question(page, "Getippt", "Fremd");
    await ask.asked();
    await ask.mine();
    await expect.poll(async () => (await rows())[0].cells.note, { timeout: 20_000 }).toBe("Getippt");
  });

withEditor("Cell: two quick changes, the tab closed while the first is on its way", "desktop", cell, async ({ page, context, editor }) => {
  const { rows, rowId } = editor as Cell;
  questions(page);
  await editor.open(page);
  const line = await saves(context, editor, "hold");
  await editor.type(page, "Zuerst", "done");
  await line.tried();
  const title = page.locator(`tr[data-row-id="${rowId}"]`).getByRole("button", { name: "Eintrag öffnen: Alpha" });
  await title.click();
  const field = page.getByRole("dialog", { name: /^Eintrag „/ }).getByRole("textbox", { name: "Titel des Eintrags" });
  await field.fill("Beta");
  await field.press("Enter");
  await closeTab(page);
  await line.back();
  const again = await context.newPage();
  await again.goto(`/#page=${(editor as Cell).id}`);
  await expect.poll(async () => (await rows()).map((r) => `${r.cells.title}|${r.cells.note}`), { timeout: 60_000 }).toEqual(["Beta|Zuerst"]);
});

withEditor("Cell: a new record whose answer is lost is there once, and nothing says it was thrown away", "desktop", cell, async ({ page, context, editor }) => {
  const { rows } = editor as Cell;
  await editor.open(page);
  const said = await words(page);
  let lost = 0;
  const line = await saves(context, { ...editor, isSave: commandSaves("row.create") }, async (route) => {
    if (lost++) return await route.fallback();
    await route.fetch();
    await route.abort();
  });
  await page.locator(".data-table tfoot").getByRole("button", { name: "Neuer Eintrag", exact: true }).click();
  await line.tried(2);
  await expect.poll(async () => (await rows()).length, { timeout: 40_000 }).toBe(2);
  await editor.saved(page);
  expect((await rows()).length).toBe(2);
  expect(await said()).not.toContain("verworfen");
});

withEditor("Cell: the app goes to the background while one is still typing", "mobile", cell, async ({ page, context, editor }) => {
  await editor.open(page);
  await editor.type(page, "Weggewischt", "open");
  await toBackground(page);
  await editor.open(await context.newPage());
  await editor.arrived("Weggewischt", 60_000);
});

// The record as a page: the text goes the way of a document, the title that
// of a cell.
async function recordPage(server: Server): Promise<Editor> {
  const { id, rowId, rows, record, restore } = await database(server);
  const title = (page: Page) => page.getByRole("textbox", { name: "Titel des Eintrags" });
  const text = (page: Page) => page.locator(".row-document .tiptap");
  const status = (page: Page) => page.locator(".row-document-heading [role=status]");
  const editor: Editor = {
    isSave: commandSaves("row.update", "row.document.sync"),
    open: async (page) => {
      await goTo(page, `#page=${id}&row=${rowId}&full=1`);
      await expect(title(page)).toBeVisible({ timeout: 30_000 });
      await expect(text(page)).toBeVisible({ timeout: 30_000 });
      await expect(status(page)).toHaveText("Gespeichert", { timeout: 30_000 });
    },
    type: async (page, typed, how) => {
      await text(page).click();
      await page.keyboard.type(typed);
      await title(page).fill(typed);
      if (how === "done") await title(page).press("Enter");
    },
    shows: async (page, typed) => {
      await expect(title(page)).toHaveValue(typed, { timeout: 40_000 });
      await expect(text(page)).toContainText(typed, { timeout: 40_000 });
    },
    waiting: (page) => expect(status(page)).toHaveText(/Offline gespeichert|Ungespeicherte Änderungen|Verbindung unterbrochen/, { timeout: 20_000 }),
    saved: async (page) => {
      await expect(status(page)).toHaveText("Gespeichert", { timeout: 40_000 });
      await expect(pending(page)).toHaveCount(0, { timeout: 40_000 });
    },
    arrived: (typed, timeout) => expect.poll(async () => [(await rows())[0].cells.title, (await record()).html.includes(typed)], { timeout }).toEqual([typed, true]),
    unsent: "kept",
    together: async (page, other) => {
      // One writes the text, the other the title; then both the text.
      await Promise.all([(async () => (await text(page).click(), page.keyboard.type("Erster Satz.")))(), (async () => (await title(other).fill("Neuer Name"), title(other).press("Enter")))()]);
      await expect.poll(async () => [(await rows())[0].cells.title, (await record()).html.includes("Erster Satz.")], { timeout: 30_000 }).toEqual(["Neuer Name", true]);
      await expect(text(other)).toContainText("Erster Satz.", { timeout: 20_000 });
      const write = async (tab: Page, typed: string) => {
        await text(tab).click();
        await tab.keyboard.press("ControlOrMeta+End");
        await tab.keyboard.type(typed);
      };
      await Promise.all([write(page, " AAAA"), write(other, " BBBB")]);
      const count = async (letter: string) => (await record()).html.split(letter).length - 1;
      await expect.poll(async () => [await count("A"), await count("B")], { timeout: 30_000 }).toEqual([4, 4]);
    },
    replaced: async (page, typed, back) => {
      await restore();
      await back();
      // The title on the record as it is now; the text in it or, when it
      // does not fit any more, as a version – and the person is told.
      await expect(page.getByText(/Nicht gesendete Änderungen (übernommen|als Version gesichert)/)).toBeVisible({ timeout: 60_000 });
      await expect.poll(async () => (await rows())[0].cells.title, { timeout: 60_000 }).toBe(typed);
      const { html, snapshots } = await record();
      if (!html.includes(typed)) expect(snapshots.map((s) => s.kind)).toContain("unsent");
    },
  };
  return Object.assign(editor, { id, rowId, rows });
}
dataLossTests("Record page", recordPage);

withEditor("Cell: two tabs share what waits, and each change goes once", "desktop", cell, async ({ page, context, editor }) => {
  const { rows, rowId } = editor as Cell;
  const second = await context.newPage();
  await editor.open(page);
  await editor.open(second);
  const sent: { key: string; cells: string }[] = [];
  context.on("request", (request) => {
    if (commandSaves("row.update")(request)) sent.push({ key: request.headers()["idempotency-key"] ?? "", cells: JSON.stringify(request.postDataJSON().cells) });
  });
  const amount = async (tab: Page, value: string) => {
    const row = tab.locator(`.data-table tbody tr[data-row-id="${rowId}"]`);
    await row.locator("td").nth(3).click();
    await expect(row.getByRole("textbox", { name: "Zahl", exact: true })).toBeFocused();
    await tab.keyboard.press("ControlOrMeta+a");
    await tab.keyboard.type(value);
    await tab.keyboard.press("Enter");
  };
  await context.setOffline(true);
  // Each tab writes without having heard of the other's change.
  await Promise.all([editor.type(page, "Aus dem ersten", "done"), amount(second, "42")]);
  for (const tab of [page, second]) await expect(pending(tab)).toContainText("2 Offline-Änderungen", { timeout: 20_000 });
  await editor.type(second, "Aus dem zweiten", "done");
  for (const tab of [page, second]) await expect(pending(tab)).toContainText("3 Offline-Änderungen", { timeout: 20_000 });
  sent.length = 0;
  await context.setOffline(false);
  await expect.poll(async () => (await rows()).map((r) => `${r.cells.note}|${r.cells.amount}`), { timeout: 60_000 }).toEqual(["Aus dem zweiten|42"]);
  for (const tab of [page, second]) {
    await editor.saved(tab);
    await editor.shows(tab, "Aus dem zweiten");
  }
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("flowplan-offline-queue:")))).toEqual([]);
  // One key for each change, whichever tab sent it.
  const keys = new Map<string, Set<string>>();
  for (const { key, cells } of sent) keys.set(cells, (keys.get(cells) ?? new Set()).add(key.replace(/-merged$/, "")));
  expect([...keys.values()].map((all) => all.size)).toEqual([1, 1, 1]);
});

withEditor("Cell: a tab behind another keeps its save, and a refusal is told once", "desktop", cell, async ({ page, context, editor }) => {
  await editor.open(page);
  let release = () => {};
  const answered = new Promise<void>((done) => (release = done));
  let count = 0;
  const line = await saves(context, editor, async (route) => {
    count++;
    await answered;
    await route.fulfill({ status: 400, json: { error: "Das geht hier nicht." } });
  });
  const first = await words(page);
  await editor.type(page, "Abgelehnt", "done");
  await line.tried();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const waits = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":sending:")).length);
  expect(await waits()).toBe(1);
  const second = await context.newPage();
  await editor.open(second);
  const other = await words(second);
  // Longer than the second tab would need to send it.
  await second.waitForTimeout(3000);
  expect(count).toBe(1);
  release();
  await expect.poll(first, { timeout: 20_000 }).toContain("Das geht hier nicht.");
  await expect.poll(waits).toBe(0);
  await second.waitForTimeout(2000);
  expect(count).toBe(1);
  expect(await other()).not.toMatch(/Das geht hier nicht|verworfen/);
  await line.back();
});
