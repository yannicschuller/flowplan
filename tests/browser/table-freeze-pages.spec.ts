import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import type { JsonValue } from "../../modules/shared/json-value";

// #1172, #1173, #1174 on an order overview: "Spalte fixieren" in the column
// header menu keeps a second column at the left beside the title while the
// table scrolls sideways, and its cells stay editable; "Seiten" shows 20
// records per page with the pager in the footer (first/previous/next/last,
// "1–20 von 45"), back to page 1 when the sorting changes; the footer's
// count and calculations share one compact line under their columns.
// SHOTS=<folder> saves screenshots (light and dark, 115 % zoom).
async function setup(page: Page, name: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Bestellungen ${name}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Ticket", type: "text" },
      { id: "order", name: "Auftrag", type: "text" },
      { id: "customer", name: "Kunde", type: "text" },
      { id: "amount", name: "Betrag", type: "number" },
      ...["a", "b", "c", "d", "e"].map((l) => ({ id: l, name: `Spalte ${l.toUpperCase()}`, type: "text" })),
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], calculations: { amount: "sum" }, columnWidths: { title: 140, order: 140, customer: 180 } }],
  });
  for (let i = 1; i <= 45; i++)
    await command({ action: "row.create", pageId: db.id, cells: { title: `T-${String(i).padStart(2, "0")}`, order: `A-${1000 + i}`, customer: `Kunde ${i}`, amount: i, a: `a${i}`, b: `b${i}`, c: `c${i}`, d: `d${i}`, e: `e${i}` } });
  const view = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views[0];
  const stored = z.object({ database: z.object({ version: z.number(), fields: z.array(z.json()), views: z.array(z.record(z.string(), z.json())) }) });
  const update = async (patch: Record<string, JsonValue>) => {
    const current = stored.parse(await (await page.request.get(`/api/pages/${db.id}`)).json()).database;
    await command({ action: "database.update", pageId: db.id, version: current.version, fields: current.fields, views: current.views.map((v) => ({ ...v, ...patch })) });
  };
  return { id: z.object({ id: z.string() }).parse(db).id, view, update };
}

test("#1172 #1173 #1174: frozen columns stay editable, pages turn, the footer is one compact line", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop: the header menu with the mouse, sideways scrolling with room for two frozen columns.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = await setup(page, info.project.name);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto(`/#page=${db.id}`);
  const table = page.locator("table.configurable-table");
  await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(45, { timeout: 30_000 });

  // #1174: count and sum in one line below their columns, the whole footer compact.
  const foot = table.locator("tfoot");
  await expect(foot.locator(".record-count")).toHaveText("45 Einträge");
  await expect(foot.locator(".column-calculations")).toContainText("Betrag: Σ 1.035");
  const footHeight = (await foot.boundingBox())!.height;
  expect(footHeight).toBeLessThan(72);
  const amountHead = (await table.locator("th[data-field-id=amount]").boundingBox())!;
  const amountSum = (await foot.getByRole("button", { name: /^Betrag: / }).boundingBox())!;
  expect(amountSum.x).toBeGreaterThanOrEqual(amountHead.x - 1);
  expect(amountSum.x + amountSum.width).toBeLessThanOrEqual(amountHead.x + amountHead.width + 1);

  // #1172: freeze "Kunde" from its header menu – it moves next to the title.
  await table.locator("th[data-field-id=customer]").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Spalte fixieren" }).click();
  await expect.poll(async () => (await db.view()).frozenFields, { timeout: 15_000 }).toEqual(["title", "customer"]);
  await expect(table.locator("thead th[data-field-id]").nth(1)).toHaveAttribute("data-field-id", "customer");
  const scroller = page.locator(".data-table-scroll");
  const before = (await table.locator("th[data-field-id=customer]").boundingBox())!;
  await scroller.evaluate((el) => el.scrollBy({ left: 500 }));
  await page.waitForTimeout(200);
  const after = (await table.locator("th[data-field-id=customer]").boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(1.5);
  // "Auftrag" (not frozen) has scrolled under them.
  expect((await table.locator("th[data-field-id=order]").boundingBox())!.x).toBeLessThan(before.x);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/desktop-light-frozen-scrolled.png` });
  // A frozen cell is edited in place.
  const cell = table.locator("tbody tr[data-row-id]").first().getByRole("gridcell").filter({ hasText: "Kunde 1" });
  await cell.click();
  // A text cell edits in the formatted-text editor (a textbox named after
  // its column), not in an <input>.
  const input = page.getByRole("textbox", { name: "Kunde" });
  await expect(input).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Kunde Eins");
  await page.keyboard.press("Enter");
  await expect(table.locator("tbody tr[data-row-id]").first()).toContainText("Kunde Eins");
  await scroller.evaluate((el) => el.scrollTo({ left: 0 }));

  // #1173: pages of 20 with the pager in the footer.
  await db.update({ pageSize: 20 });
  await page.reload();
  await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(20, { timeout: 30_000 });
  const pager = page.getByRole("navigation", { name: "Seiten" });
  await expect(pager).toContainText("1–20 von 45");
  await expect(pager.getByRole("button", { name: "Erste Seite" })).toBeDisabled();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/desktop-light-pages.png` });
  await pager.getByRole("button", { name: "Nächste Seite" }).click();
  await expect(pager).toContainText("21–40 von 45");
  await expect(table.locator("tbody tr[data-row-id]").first()).toContainText("T-21");
  // With the keyboard: the focused button turns on.
  await pager.getByRole("button", { name: "Nächste Seite" }).focus();
  await page.keyboard.press("Enter");
  await expect(pager).toContainText("41–45 von 45");
  await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(5);
  await expect(pager.getByRole("button", { name: "Letzte Seite" })).toBeDisabled();
  // The sum stays over every record.
  await expect(foot.locator(".column-calculations")).toContainText("Betrag: Σ 1.035");
  // Another sorting starts on page 1 again.
  await db.update({ pageSize: 20, sorts: [{ field: "amount", direction: "desc" }] });
  await expect(pager).toContainText("1–20 von 45", { timeout: 15_000 });
  await expect(table.locator("tbody tr[data-row-id]").first()).toContainText("T-45");

  // "Select all" with pages (modules/documents/table-selection.ts): the header box takes
  // the page shown; the selection bar offers every record of the view.
  const selectAll = table.getByRole("checkbox", { name: "Alle sichtbaren Einträge auswählen" });
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Einträge" });
  await selectAll.check();
  await expect(bar).toContainText("20 auf dieser Seite ausgewählt");
  await expect(bar.getByRole("button", { name: "Duplizieren", exact: true })).toBeEnabled();
  await bar.getByRole("button", { name: "Alle 45 auswählen", exact: true }).click();
  await expect(bar).toContainText("Alle 45 ausgewählt");
  // The next page is selected too.
  await pager.getByRole("button", { name: "Nächste Seite" }).click();
  await expect(pager).toContainText("21–40 von 45");
  await expect(selectAll).toBeChecked();
  await bar.getByRole("button", { name: "Auswahl aufheben", exact: true }).first().click();
  await expect(bar).not.toBeVisible();
  await expect(selectAll).not.toBeChecked();
  // One record of the page: the header box is half ticked.
  await table.locator("tbody tr[data-row-id]").first().getByRole("checkbox").check();
  expect(await selectAll.evaluate((el) => el instanceof HTMLInputElement && el.indeterminate)).toBe(true);
  if (process.env.SHOTS) {
    await selectAll.check();
    await page.screenshot({ path: `${process.env.SHOTS}/desktop-light-select-page.png` });
  }
  await bar.getByRole("button", { name: "Auswahl aufheben", exact: true }).last().click();

  // Windows at 115 % and the dark theme.
  if (process.env.SHOTS) {
    await page.evaluate(() => (document.body.style.zoom = "1.15"));
    await page.screenshot({ path: `${process.env.SHOTS}/desktop-light-zoom115.png` });
    await page.evaluate(() => (document.body.style.zoom = ""));
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${process.env.SHOTS}/desktop-dark-pages.png` });
  }
  expect(errors).toEqual([]);
});

test("#1172 #1173 on a phone: only the first frozen column stays, the pager fits", async ({ page }, info) => {
  test.skip(info.project.name === "desktop", "Phones only.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = await setup(page, info.project.name);
  await db.update({ frozenFields: ["title", "customer"], pageSize: 20 });
  await page.goto(`/#page=${db.id}`);
  const table = page.locator("table.configurable-table");
  await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(20, { timeout: 30_000 });
  const pager = page.getByRole("navigation", { name: "Seiten" });
  await expect(pager).toContainText("1–20 von 45");
  const box = (await pager.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual((page.viewportSize()?.width ?? 400) + 1);
  const title = () => table.locator("th[data-field-id=title]").boundingBox();
  const customer = () => table.locator("th[data-field-id=customer]").boundingBox();
  const [t0, c0] = [(await title())!, (await customer())!];
  const scroller = page.locator(".data-table-scroll");
  await scroller.evaluate((el) => el.scrollBy({ left: 300 }));
  await page.waitForTimeout(200);
  // The selection column scrolls away on phones; the title stays at the
  // table's left edge.
  expect(Math.abs((await title())!.x - (await scroller.boundingBox())!.x)).toBeLessThan(1.5);
  expect(t0.x).toBeGreaterThan((await scroller.boundingBox())!.x);
  expect((await customer())!.x).toBeLessThan(c0.x - 100);
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/phone-light-frozen-pages.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${process.env.SHOTS}/phone-dark-frozen-pages.png` });
  }
  expect(errors).toEqual([]);
});
