import { parsedJson } from "../../modules/shared/json-value";
import { openExportMenu } from "./database-controls";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";
import { menuLevel, searchPageMenu } from "./page-top-bar";

// Pages and files into a database (#905): a file page dragged from the
// sidebar onto a database view opens "In Datenbank verschieben" with that
// database chosen, and after the confirmation the record holds the picture
// in its Files property; files dropped from the computer onto a gallery
// become one record each. On phones nothing is dragged; the page menu's
// entry does the same, and the Import button picks files (#931); the
// records' documents show their files too (#949).

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function setup(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const space = namedBootstrapEntry(boot.spaces[0]);
  const command = async <Input extends { action: string }>(data: Input) => await (await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } })).json();
  const database = async (title: string, databaseKind: string) => createdResult(await command({ action: "page.create", spaceId: space.id, title, kind: "database", databaseKind })).id;
  return { origin, boot, space, command, database };
}

// Drag events reach no handler before the workspace has hydrated.
async function hydrated(page: Page) {
  await expect
    .poll(() => page.evaluate(() => window.__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
}

// Files (or a page of the sidebar) dragged over an element and dropped there.
async function drop(page: Page, selector: string, what: { files?: { name: string; type: string; data: Buffer }[]; pageId?: string }, release = true) {
  await page.locator(selector).first().evaluate(
    (el, { list, pageId, release }) => {
      const data = new DataTransfer();
      for (const f of list) data.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      if (pageId) data.setData("application/x-flowplan-page", pageId);
      const box = el.getBoundingClientRect();
      const at = { clientX: box.left + 20, clientY: box.top + 20, bubbles: true, cancelable: true, dataTransfer: data };
      el.dispatchEvent(new DragEvent("dragenter", at));
      el.dispatchEvent(new DragEvent("dragover", at));
      if (release) el.dispatchEvent(new DragEvent("drop", at));
    },
    { list: (what.files ?? []).map((f) => ({ ...f, data: f.data.toString("base64") })), pageId: what.pageId ?? "", release },
  );
}

test.describe("desktop", () => {
  test.beforeEach(() => test.skip(test.info().project.name !== "desktop", "Dragging pages and files: desktop."));

  test("a file page dragged from the sidebar onto a table becomes a record with its picture in a Files property", async ({ page }) => {
    const { origin, space, database } = await setup(page);
    const stamp = Date.now();
    const db = await database(`Fotos ${stamp}`, "empty");
    // A file page as "Datei hochladen …" makes it (#569).
    const upload = await (
      await page.request.post("/api/upload", { headers: { origin }, multipart: { purpose: "page", spaceId: space.id, file: { name: `Strand ${stamp}.png`, mimeType: "image/png", buffer: png } } })
    ).json();
    const filePage = z.string().parse(upload.page.id);
    await page.goto(`/#page=${db}`);
    const source = page.locator(`.page-nav[data-page-id="${filePage}"]`);
    await expect(source).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".database .data-table")).toBeVisible({ timeout: 20_000 });
    await hydrated(page);
    // Over the view: the drop target with its hint.
    await drop(page, ".database", { pageId: filePage }, false);
    await expect(page.locator(".database")).toHaveClass(/database-drop/);
    await expect(page.locator(".database-drop-hint")).toHaveText("Loslassen, um die Seite in diese Datenbank zu verschieben");
    await source.dragTo(page.locator(".database"), { targetPosition: { x: 40, y: 40 } });
    const dialog = page.getByRole("dialog", { name: "In Datenbank verschieben" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Datenbank")).toHaveValue(db);
    // No Files property yet: the dialog offers to add one.
    await expect(dialog.getByLabel("Dateien-Eigenschaft erstellen")).toBeChecked();
    await expect(dialog.getByText("Die Seite selbst kommt in den Papierkorb.")).toBeVisible();
    await page.screenshot({ path: `test-results/database-drop-dialog.png` });
    await dialog.getByRole("button", { name: "Verschieben" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    const data = await (await page.request.get(`/api/pages/${db}`)).json();
    const files = z.array(z.looseObject({ id: z.string(), type: z.string() })).parse(data.database.fields).find((f) => f.type === "files")!;
    const row = z.array(z.looseObject({ id: z.string(), cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows).find((r) => r.cells.title === `Strand ${stamp}`)!;
    expect(row.cells[files.id]).toEqual([upload.url]);
    // The record shows the picture in its Files property; the page is gone from the tree.
    await expect(page.locator(`img[src^="${upload.url}"]`).first()).toBeVisible({ timeout: 20_000 });
    await expect(source).toHaveCount(0);
  });

  test("two files dropped from the computer onto a gallery become two records", async ({ page }) => {
    const { database } = await setup(page);
    const db = await database(`Galerie ${Date.now()}`, "documents");
    await page.goto(`/#page=${db}`);
    const gallery = page.locator('.database-tabs [data-view-id="gallery"]');
    await gallery.click();
    // The previous view also matches .database while React switches tabs.
    await expect(gallery).toHaveAttribute("aria-current", "true");
    await hydrated(page);
    const files = [
      { name: "Hafen.png", type: "image/png", data: png },
      { name: "Leuchtturm.png", type: "image/png", data: png },
    ];
    await drop(page, ".database", { files }, false);
    await expect(page.locator(".database-drop-hint")).toHaveText("Loslassen: jede Datei wird ein Eintrag");
    await drop(page, ".database", { files });
    // The database has no Files property yet: ask, then add one.
    const dialog = page.getByRole("dialog", { name: "Dateien als Einträge erstellen" });
    await expect(dialog.getByLabel("Dateien-Eigenschaft erstellen")).toBeChecked();
    await dialog.getByRole("button", { name: "Einträge erstellen" }).click();
    const panel = page.getByRole("region", { name: "Dateien als Einträge hochladen" });
    await expect(panel.getByText("2 Einträge erstellt")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("2 Einträge aus Dateien erstellt.")).toBeVisible();
    await page.screenshot({ path: `test-results/database-drop-gallery.png` });
    await expect(page.locator(".database [data-row-id]", { hasText: "Hafen" }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".database [data-row-id]", { hasText: "Leuchtturm" }).first()).toBeVisible();
    const data = await (await page.request.get(`/api/pages/${db}`)).json();
    expect(z.array(z.unknown()).parse(data.rows).length).toBe(2);
  });
});

// Import → "Dateien (je ein Eintrag)" (#931): the file picker runs the
// same flow as dropping files – on phones too, where nothing is dragged.
test("the Import button picks files, one record each, on desktop and phones", async ({ page }, info) => {
  const { command, database } = await setup(page);
  const stamp = Date.now();
  const db = await database(`Belege ${stamp}`, "empty");
  await page.goto(`/#page=${db}`);
  await expect(page.locator(".database")).toBeVisible({ timeout: 20_000 });
  await hydrated(page);
  await openExportMenu(page, "Importieren");
  await expect(page.getByRole("menuitem", { name: "CSV, Excel, Numbers oder Markdown" })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Dateien (je ein Eintrag)" }).click();
  const picker = await chooser;
  expect(picker.isMultiple()).toBe(true);
  await picker.setFiles([
    { name: `Quittung ${stamp}.png`, mimeType: "image/png", buffer: png },
    { name: `Vertrag ${stamp}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n") },
  ]);
  // No Files property yet: the same question as for dropped files.
  const dialog = page.getByRole("dialog", { name: "Dateien als Einträge erstellen" });
  await expect(dialog.getByText("Jede der 2 Dateien wird ein Eintrag")).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByLabel("Dateien-Eigenschaft erstellen")).toBeChecked();
  await page.screenshot({ path: `test-results/database-import-files-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Einträge erstellen" }).click();
  const panel = page.getByRole("region", { name: "Dateien als Einträge hochladen" });
  await expect(panel.getByText("2 Einträge erstellt")).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () => z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse((await (await page.request.get(`/api/pages/${db}`)).json()).rows).map((r) => r.cells.title).sort())
    .toEqual([`Quittung ${stamp}`, `Vertrag ${stamp}`]);
  // Each record's document shows its file too (#949): the picture as an
  // image, the PDF as its card – the same file as in the Files property.
  const data = await (await page.request.get(`/api/pages/${db}`)).json();
  const filesField = z.array(z.looseObject({ id: z.string(), type: z.string() })).parse(data.database.fields).find((f) => f.type === "files")!;
  for (const row of z.array(z.looseObject({ id: z.string(), cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows)) {
    const [url] = z.array(z.string()).parse(row.cells[filesField.id]);
    const html = String((await (await page.request.get(`/api/pages/${db}/rows/${row.id}`)).json()).html);
    expect(html).toMatch(new RegExp(row.cells.title === `Quittung ${stamp}` ? `<img[^>]+src="${url}"` : `data-pdf="${url}"`));
  }
  await command({ action: "page.delete", pageId: db });
});

test("phones: no drop onto the view, the page menu moves the page", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones.");
  const { command, database, space } = await setup(page);
  const db = await database(`Ziel ${Date.now()}`, "empty");
  const board = createdResult(await command({ action: "page.create", spaceId: space.id, title: `Tafel ${Date.now()}`, kind: "whiteboard" })).id;
  await page.goto(`/#page=${db}`);
  await expect(page.locator(".database")).toBeVisible({ timeout: 20_000 });
  await hydrated(page);
  await drop(page, ".database", { pageId: board });
  await expect(page.locator(".database")).not.toHaveClass(/database-drop/);
  await expect(page.getByRole("dialog", { name: "In Datenbank verschieben" })).toHaveCount(0);
  await page.goto(`/#page=${board}`);
  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await searchPageMenu(page, "In Datenbank verschieben");
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "In Datenbank verschieben …" }).click();
  const dialog = page.getByRole("dialog", { name: "In Datenbank verschieben" });
  await expect(dialog.getByText("bleibt eine Seite und wird Unterseite")).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel("Datenbank").selectOption(db);
  await dialog.getByRole("button", { name: "Verschieben" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  expect(z.array(z.looseObject({ id: z.string(), parent_id: z.string().nullable() })).parse(boot.pages).find((p) => p.id === board)?.parent_id).toBe(db);
  // The demo account is shared by the specs: a whiteboard left behind makes
  // hiding whiteboards ask first (features.counts, feature-modules.spec.ts).
  await command({ action: "page.delete", pageId: board });
  await command({ action: "page.delete", pageId: db });
});
