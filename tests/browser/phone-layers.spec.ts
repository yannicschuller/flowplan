import { test, expect, type Page } from "@playwright/test";
import { onPhone } from "./phone-record";

// Small panels made by hand – a cell's sheet, a list, a tab's menu – close on
// back like every dialog (components/use-back-layer.ts), in the browser and
// in the apps, and the page under them stays. And the on-screen keyboard,
// which only changes the window's height, closes no menu
// (components/window-resize.ts). tests/back-layers.test.ts and
// tests/window-resize.test.ts look for the next forgotten place.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string, kind: string) => (await command({ action: "page.create", spaceId: boot.spaces[0].id, title, kind })).id as string;
  const write = async (id: string, html: string) => {
    const { htmlState } = await import("../../lib/document-server");
    const { generation } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  };
  return { command, create, write };
}
const title = (page: Page) => page.getByLabel("Seitentitel", { exact: true });

for (const way of ["browser", "app"] as const)
  test(`back closes a cell's sheet, the table stays (${way})`, async ({ page }) => {
    test.skip(!onPhone(page), "Phones only.");
    test.setTimeout(90_000);
    if (way === "app")
      await page.addInitScript(() => {
        (window as unknown as { FlowplanApp: unknown }).FlowplanApp = { platform: "android", version: "1.0.0", refresh: () => {}, haptic: () => {}, backState: () => {} };
      });
    const back = () => (way === "browser" ? page.goBack() : page.evaluate(() => void (window as unknown as { FlowplanNavigation: { back: () => boolean } }).FlowplanNavigation.back()));
    const { command, create } = await setup(page);
    const id = await create("Ebenen Tabelle", "database");
    const { database } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command({
      action: "database.update",
      pageId: id,
      version: database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "due", name: "Fällig", type: "date" },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    await command({ action: "row.create", pageId: id, cells: { title: "Angebot schreiben", due: "2026-12-10" } });
    await page.goto(`/#page=${id}`);
    const row = page.locator(".data-table tbody tr", { hasText: "Angebot schreiben" });
    await expect(row).toBeVisible({ timeout: LOAD });
    await page.waitForTimeout(1_000);
    const cell = row.locator("td:has(.date-cell)").first();
    await cell.evaluate((el) => el.scrollIntoView({ block: "center", inline: "end" }));
    const box = (await cell.boundingBox())!;
    await cell.click({ position: { x: box.width - 12, y: box.height / 2 } });
    const sheet = page.getByRole("dialog", { name: "Fällig ändern", exact: true });
    await expect(sheet).toBeVisible();
    await back();
    await expect(sheet).toHaveCount(0);
    await expect(row).toBeVisible();
    await expect(title(page)).toHaveValue("Ebenen Tabelle");
  });

test("back closes the menu of a tabs block, the page stays", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  test.setTimeout(90_000);
  const { create, write } = await setup(page);
  const id = await create("Ebenen Tabs", "document");
  await write(id, '<div data-tabs="true" data-block-id="ebenentabs"><section data-tab="true"><h4 class="editor-tab-title">Erster</h4><div data-tab-body="true"><p>Inhalt eins</p></div></section><section data-tab="true"><h4 class="editor-tab-title">Zweiter</h4><div data-tab-body="true"><p>Inhalt zwei</p></div></section></div><p>Ende</p>');
  await page.goto(`/#page=${id}`);
  await expect(page.getByText("Inhalt eins", { exact: true })).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(1_000);
  await page.getByRole("button", { name: "Tab-Aktionen" }).first().tap();
  const menu = page.getByRole("menu", { name: "Tab-Aktionen" });
  await expect(menu).toBeVisible();
  await page.goBack();
  await expect(menu).toHaveCount(0);
  await expect(title(page)).toHaveValue("Ebenen Tabs");
  await expect(page.getByText("Inhalt eins", { exact: true })).toBeVisible();
});

test("a chip's panel, a code block's options and the notebook's insert menu are sheets with a title and ✕", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  test.setTimeout(120_000);
  const { create, write } = await setup(page);
  // Along the bottom edge, the title in sight; ✕ and back close it and the page stays.
  const isSheet = async (name: string, open: () => Promise<void>) => {
    const sheet = page.getByRole("dialog", { name, exact: true });
    const close = sheet.getByRole("button", { name: "Schließen", exact: true });
    await open();
    await expect(sheet.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const box = await sheet.boundingBox();
        return box && [Math.round(box.x), Math.round(box.width), Math.round(box.y + box.height)];
      })
      .toEqual([0, 390, page.viewportSize()!.height]);
    const box = (await close.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await close.tap();
    await expect(sheet).toHaveCount(0);
    await open();
    await expect(sheet).toBeVisible();
    await page.goBack();
    await expect(sheet).toHaveCount(0);
    return sheet;
  };

  await page.goto("/#tasks");
  const target = page.getByRole("button", { name: /^Ziel: / }).first();
  await expect(target).toBeVisible({ timeout: LOAD });
  const choices = await isSheet("Neue Aufgaben landen in", () => target.tap());
  await expect(page.getByRole("combobox", { name: "Aufgabe hinzufügen" })).toBeVisible();
  // Tapped open, no keyboard comes up over the choices.
  await target.tap();
  await expect(choices.getByRole("combobox", { name: "Ziel suchen" })).toBeVisible();
  await expect(choices.getByRole("combobox", { name: "Ziel suchen" })).not.toBeFocused();
  await page.keyboard.press("Escape");

  const code = await create("Ebenen Code", "document");
  await write(code, '<pre><code class="language-ts">const eins = 1;\nconst zwei = 2;</code></pre><p>Ende</p>');
  await page.goto(`/#page=${code}`);
  const block = page.locator(".code-block-view");
  await expect(block).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(1_000);
  const more = block.getByRole("button", { name: "Codeblock-Optionen", exact: true });
  const options = await isSheet("Codeblock-Optionen", () => more.tap());
  // What was typed counts when the sheet is closed right after it.
  await more.tap();
  await options.getByLabel("Zeilen hervorheben").fill("2");
  await options.getByRole("button", { name: "Schließen", exact: true }).tap();
  await expect(options).toHaveCount(0);
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${code}`)).json()).html, { timeout: 15_000 }).toMatch(/highlight-lines="2"/);

  const notebook = await create("Ebenen Heft", "notebook");
  await page.goto(`/#page=${notebook}`);
  const insert = page.getByRole("button", { name: "Bild oder Sticker einfügen", exact: true });
  await expect(insert).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(1_000);
  const pictures = await isSheet("Einfügen", () => insert.tap());
  await insert.tap();
  await expect(pictures.getByRole("menuitem")).toHaveText(["Bild aus Datei …", "Foto aufnehmen …", "Bild dieser Seite …", "Sticker …"]);
  await pictures.getByRole("menuitem", { name: "Sticker …" }).tap();
  await expect(pictures).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Sticker", exact: true })).toBeVisible();
});

test("the keyboard's resize leaves a block's menu open, a turned tablet closes it", async ({ page }) => {
  test.skip(!onPhone(page), "The project with a touch screen, as a tablet.");
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 820, height: 1180 });
  const { create, write } = await setup(page);
  const id = await create("Ebenen Block", "document");
  await write(id, "<p>Alpha</p><p>Ende</p>");
  await page.goto(`/#page=${id}`);
  const alpha = page.getByLabel("Dokumentinhalt", { exact: true }).getByText("Alpha", { exact: true });
  await expect(alpha).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(1_000);
  await alpha.hover();
  await page.getByRole("button", { name: "Blockaktionen: Absatz · Alpha", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Absatz · Alpha" });
  await expect(menu).toBeVisible();
  // An Android tablet's keyboard: 400 px less, the same width.
  await page.setViewportSize({ width: 820, height: 780 });
  await page.waitForTimeout(400);
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(menu).toHaveCount(0);
});

test("a task's date picker stays on a phone's screen, whichever way it is held", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  test.setTimeout(90_000);
  const { create, write } = await setup(page);
  const id = await create("Ebenen Termin", "document");
  await write(id, `${"<p>Zeile</p>".repeat(4)}<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2026-12-10"><p>Mit Datum</p></li></ul>`);
  for (const size of [
    { width: 320, height: 640 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(size);
    await page.goto(`/#page=${id}`);
    await page.reload();
    const due = page.getByLabel("Dokumentinhalt", { exact: true }).locator(".task-due").first();
    await expect(due).toBeVisible({ timeout: LOAD });
    await page.waitForTimeout(1_000);
    await due.click();
    const picker = page.locator(".task-due-popover");
    await expect(picker.locator(".task-due-calendar button").first()).toBeVisible();
    await page.waitForTimeout(300);
    const box = (await picker.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    // Its last part can be reached.
    const last = picker.locator("select, input").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    // (Back closes layers up to 767 px, lib/phone-back.ts.)
    if (size.width < 768) await page.goBack();
    else await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await expect(due).toBeVisible();
  }
});

test("back closes the options of a board's tool, the board stays; sideways nothing lies over them", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  test.setTimeout(90_000);
  const { create } = await setup(page);
  const id = await create("Ebenen Tafel", "whiteboard");
  await page.goto(`/#page=${id}`);
  const dock = page.locator(".wb-dock");
  await expect(dock).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(1_000);
  for (const [tool, options] of [
    ["Notizzettel", "Zettelfarbe"],
    ["Form", "Formen"],
    ["Zeichnen", "Stift"],
  ]) {
    await dock.getByRole("button", { name: tool, exact: true }).click();
    const panel = page.locator(".wb-shape-menu").and(page.getByLabel(options, { exact: true }));
    await expect(panel).toBeVisible();
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expect(dock).toBeVisible();
    expect(page.url()).toContain(id);
  }
  // Held sideways the title card reaches down to the options.
  for (const height of [390, 340]) {
    await page.setViewportSize({ width: 844, height });
    const draw = dock.getByRole("button", { name: "Zeichnen", exact: true });
    if ((await draw.getAttribute("aria-expanded")) !== "true") await draw.click();
    const panel = page.locator(".wb-pen-menu");
    await expect(panel).toBeVisible();
    await expect
      .poll(() =>
        panel.locator(".wb-draw-switch button").evaluateAll((buttons) =>
          buttons.every((el) => {
            const r = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          }),
        ),
      )
      .toBe(true);
  }
});
