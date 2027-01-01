import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { test, expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { zipEntries } from "../../lib/office-doc-losses";
import { movesWithArrows } from "./bar-keys";

// The text document editor: a document made in a folder opens in Flowplan's
// own editor, takes text and a style, keeps both after a reload, and somebody
// else reads and writes along at the same time.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// The pages as they are drawn; what is typed goes to a hidden field.
const pages = (tab: Page) => tab.locator(".office-doc-view[data-shown]");

async function ready(tab: Page) {
  await expect(pages(tab).locator(".superdoc-line").first()).toBeVisible({ timeout: 45_000 });
}
// The same account in a browser of its own.
async function visitor(browser: Browser, page: Page) {
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE", viewport: page.viewportSize() });
  await context.request.post("/api/auth/demo", { headers: { origin } });
  return await context.newPage();
}

test("a text document: made in a folder, written by two people", async ({ page: tab, browser }, info) => {
  test.setTimeout(150_000);
  tab.context().setDefaultTimeout(15_000);
  await tab.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await tab.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await tab.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Texte ${info.project.name}${Date.now()}` });
  const errors: string[] = [];
  tab.context().on("weberror", (e) => errors.push(e.error().message));
  const outside: string[] = [];
  tab.context().on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(origin)) outside.push(r.url());
  });

  await tab.goto(`/#page=${id}`);
  await tab.getByRole("button", { name: "Neue Office-Datei" }).click();
  await tab.getByRole("menuitem", { name: "Textdokument" }).click();
  await tab.getByRole("dialog").getByRole("textbox").fill("Angebot");
  await tab.getByRole("dialog").getByRole("button", { name: "Erstellen" }).click();
  await expect(tab).toHaveURL(/#office\//);
  await expect(tab.getByRole("heading", { name: "Angebot.docx" })).toBeVisible();
  await ready(tab);

  await pages(tab).locator(".superdoc-line").first().click();
  await tab.keyboard.type("Unser Angebot");
  await expect(pages(tab)).toContainText("Unser Angebot");
  await tab.screenshot({ path: `test-results/office-document/editor-${info.project.name}.png` });
  expect(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (info.project.name === "mobile") {
    // The zoom, its value included: a finger hits all three.
    const zoom = tab.locator(".office-doc-zoom button");
    await expect(zoom).toHaveCount(3);
    for (const button of await zoom.all()) {
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height), (await button.textContent()) || (await button.getAttribute("aria-label"))!).toBeGreaterThanOrEqual(43.5);
    }
  }
  await expect(tab.getByText("Gespeichert", { exact: true })).toBeAttached({ timeout: 30_000 });

  await tab.reload();
  await ready(tab);
  await expect(pages(tab)).toContainText("Unser Angebot");

  // Somebody else has it open too: each sees what the other writes.
  const other = await visitor(browser, tab);
  await other.goto(tab.url());
  await ready(other);
  await expect(pages(other)).toContainText("Unser Angebot");
  await pages(other).locator(".superdoc-line").first().click();
  await other.keyboard.press("End");
  await other.keyboard.type(" für alle");
  await expect(pages(tab)).toContainText("Unser Angebot für alle");
  await pages(tab).locator(".superdoc-line").first().click();
  await tab.keyboard.press("Home");
  await tab.keyboard.type("Neu: ");
  await expect(pages(other)).toContainText("Neu: Unser Angebot für alle");
  // Undo takes back the own words only.
  await tab.keyboard.press("ControlOrMeta+z");
  await expect(pages(other)).not.toContainText("Neu:");
  await expect(pages(other)).toContainText("Unser Angebot für alle");
  await other.context().close();

  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
  await command({ action: "page.delete", pageId: id });
});

// A new, empty document that is open; `file` reads a part of the saved docx.
async function fresh(tab: Page, info: TestInfo, title: string) {
  tab.context().setDefaultTimeout(15_000);
  await tab.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await tab.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await tab.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Texte ${info.project.name}${Date.now()}` });
  await tab.goto(`/#page=${id}`);
  await tab.getByRole("button", { name: "Neue Office-Datei" }).click();
  await tab.getByRole("menuitem", { name: "Textdokument" }).click();
  await tab.getByRole("dialog").getByRole("textbox").fill(title);
  await tab.getByRole("dialog").getByRole("button", { name: "Erstellen" }).click();
  await expect(tab).toHaveURL(/#office\//);
  await ready(tab);
  await pages(tab).locator(".superdoc-line").first().click();
  const fileId = /#office\/([^/?&]+)/.exec(tab.url())![1];
  return {
    file: async (name: string) => {
      const bytes = await (await tab.request.get(`/api/files/${fileId}`)).body();
      const entry = zipEntries(bytes).find((e) => e.name === name);
      if (!entry) return "";
      const from = entry.at + 30 + bytes.readUInt16LE(entry.at + 26) + bytes.readUInt16LE(entry.at + 28);
      const data = bytes.subarray(from, from + entry.size);
      return (entry.packed ? inflateRawSync(data) : data).toString("utf8");
    },
    done: () => command({ action: "page.delete", pageId: id }),
  };
}
// Lines with the style "Überschrift 1" and one of text under each.
async function chapters(tab: Page, names: string[]) {
  for (const name of names) {
    await tab.getByRole("combobox", { name: "Absatzformat" }).selectOption({ label: "Überschrift 1" });
    await tab.keyboard.type(name);
    await tab.keyboard.press("Enter");
    await tab.getByRole("combobox", { name: "Absatzformat" }).selectOption({ label: "Standard" });
    await tab.keyboard.type(`Text zu ${name}`);
    await tab.keyboard.press("Enter");
  }
}
const insert = async (tab: Page, item: string) => {
  await tab.getByRole("button", { name: "Einfügen", exact: true }).click();
  await tab.getByRole("menuitem", { name: item, exact: true }).click();
};
const saved = { timeout: 90_000, intervals: [2000] };

test("a text document: a menu stays open when somebody else begins to write", async ({ page: tab, browser }, info) => {
  test.setTimeout(120_000);
  const doc = await fresh(tab, info, "Menü");
  const other = await visitor(browser, tab);
  await other.goto(tab.url());
  await ready(other);
  await tab.getByRole("button", { name: "Zeilenabstand", exact: true }).click();
  const menu = tab.getByRole("menu", { name: "Zeilenabstand" });
  await expect(menu).toBeVisible();
  // With the first words the document of whoever wrote them is everybody's.
  await pages(other).locator(".superdoc-line").first().click();
  await other.keyboard.type("Hallo");
  await expect(pages(tab)).toContainText("Hallo");
  await tab.waitForTimeout(500);
  await expect(menu).toBeVisible();
  await other.context().close();
  await doc.done();
});

test("a text document: the tools and their menus with the arrow keys", async ({ page: tab }, info) => {
  test.skip(info.project.name !== "desktop", "a keyboard");
  test.setTimeout(120_000);
  const { done } = await fresh(tab, info, "Tasten");
  await tab.keyboard.type("Wort");
  const tools = tab.getByRole("toolbar", { name: "Formatierung" });
  await movesWithArrows(tools, /^Fett/, /^Kursiv/);
  // With the mouse a tool leaves the caret in the text.
  await tools.getByRole("button", { name: /^Fett/ }).click();
  await tab.keyboard.type("laut");
  await expect(pages(tab)).toContainText("Wortlaut");

  const insert = tools.getByRole("button", { name: "Einfügen", exact: true });
  await insert.focus();
  await tab.keyboard.press("Enter");
  const item = (name: string) => tab.getByRole("menuitem", { name });
  await expect(item("Seitenumbruch")).toBeFocused();
  await tab.keyboard.press("ArrowDown");
  await expect(item("Fußnote")).toBeFocused();
  await tab.keyboard.press("End");
  await expect(item("Inhaltsverzeichnis")).toBeFocused();
  await tab.keyboard.press("Escape");
  await expect(tab.getByRole("menu", { name: "Einfügen" })).toHaveCount(0);

  // The size of a table: a step to the side is a column, one down a row.
  await tools.getByRole("button", { name: "Tabelle einfügen" }).focus();
  await tab.keyboard.press("Enter");
  await expect(item("1 Zeilen, 1 Spalten")).toBeFocused();
  await tab.keyboard.press("ArrowRight");
  await tab.keyboard.press("ArrowDown");
  await expect(item("2 Zeilen, 2 Spalten")).toBeFocused();
  await tab.keyboard.press("ArrowLeft");
  await expect(item("2 Zeilen, 1 Spalten")).toBeFocused();
  await tab.keyboard.press("Enter");
  await expect(tools.getByRole("button", { name: "Tabelle", exact: true })).toBeVisible();
  await done();
});

test("a text document: table of contents", async ({ page: tab }, info) => {
  test.setTimeout(180_000);
  const { file, done } = await fresh(tab, info, "Verzeichnis");
  await chapters(tab, ["Lage", "Ausblick"]);
  await insert(tab, "Inhaltsverzeichnis");
  const entry = (name: string) => pages(tab).locator("a", { hasText: name });
  await expect(entry("Lage")).toBeVisible();
  await expect(entry("Ausblick")).toBeVisible();
  // It is Word's own field.
  await expect.poll(() => file("word/document.xml"), saved).toMatch(/<w:instrText[^>]*>\s*TOC \\o/);
  await insert(tab, "Inhaltsverzeichnis löschen");
  await expect(entry("Lage")).toHaveCount(0);
  await expect(pages(tab)).toContainText("Text zu Lage");
  await done();
});

test("a text document: page setup for everybody and in the file", async ({ page: tab, browser }, info) => {
  test.setTimeout(180_000);
  const { file, done } = await fresh(tab, info, "Querformat");
  await tab.keyboard.type("Breite Tabelle");
  const other = await visitor(browser, tab);
  await other.goto(tab.url());
  await ready(other);
  await expect(pages(other)).toContainText("Breite Tabelle");

  await tab.getByRole("button", { name: "Seite einrichten" }).click();
  const dialog = tab.getByRole("dialog", { name: "Seite einrichten" });
  await dialog.getByRole("combobox", { name: "Papierformat", exact: true }).selectOption("a5");
  await dialog.getByText("Querformat", { exact: true }).click();
  // Nothing left to write on is refused.
  await dialog.getByRole("textbox", { name: "Links (cm)" }).fill("30");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Übernehmen" })).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Links (cm)" }).fill("2");
  await dialog.getByRole("combobox", { name: "Position" }).selectOption("center");
  // A finger on a phone: a mouse pressed there takes the focus from the field
  // above, and the sheet moves with the keyboard before the button is let go.
  const total = dialog.getByRole("checkbox", { name: "Mit Gesamtzahl" });
  await (info.project.name === "mobile" ? total.tap() : total.click());
  await expect(total).toBeChecked();
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(dialog).toHaveCount(0);

  for (const window of [tab, other]) await expect(pages(window)).toContainText(/Seite\s*1\s*von\s*1/);
  await other.context().close();
  await expect.poll(() => file("word/document.xml"), saved).toMatch(/<w:pgSz(?=[^>]*w:w="11906")(?=[^>]*w:h="8391")(?=[^>]*w:orient="landscape")/);
  expect(await file("word/document.xml")).toMatch(/<w:sectPr[^>]*>\s*<w:footerReference/);
  expect(await file("word/footer1.xml")).toMatch(/PAGE[^]*NUMPAGES/);
  await done();
});

test("a text document: footnotes written, changed and deleted", async ({ page: tab, browser }, info) => {
  test.setTimeout(180_000);
  const { file, done } = await fresh(tab, info, "Fußnoten");
  await tab.keyboard.type("Eine Behauptung");
  const other = await visitor(browser, tab);
  await other.goto(tab.url());
  await ready(other);
  await insert(tab, "Fußnote");
  const dialog = tab.getByRole("dialog", { name: "Fußnote" });
  await dialog.getByRole("textbox").fill("Eigene Rechnung");
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(dialog).toHaveCount(0);
  for (const window of [tab, other]) await expect(pages(window)).toContainText("Eigene Rechnung");

  // It is changed where it is shown, the others get it after a pause.
  await pages(other).locator(".superdoc-line", { hasText: "Eigene Rechnung" }).click();
  await other.keyboard.press("End");
  await other.keyboard.type(" vom Mai");
  await expect(pages(tab)).toContainText("Eigene Rechnung vom Mai");
  await other.context().close();
  await expect.poll(() => file("word/footnotes.xml"), saved).toMatch(/Eigene Rechnung vom Mai/);
  expect(await file("word/document.xml")).toMatch(/<w:footnoteReference /);

  await pages(tab).locator(".superdoc-line", { hasText: "Eine Behauptung" }).click();
  await tab.keyboard.press("End");
  await insert(tab, "Fußnote löschen");
  await expect(pages(tab)).not.toContainText("Eigene Rechnung");
  await expect(pages(tab)).toContainText("Eine Behauptung");
  await done();
});

test("a text document: outline to jump with", async ({ page: tab }, info) => {
  test.setTimeout(120_000);
  const { done } = await fresh(tab, info, "Gliederung");
  await chapters(tab, ["Lage"]);
  for (let i = 0; i < 2; i++) await insert(tab, "Seitenumbruch");
  await chapters(tab, ["Ausblick"]);
  const toggle = tab.getByRole("button", { name: "Gliederung", exact: true });
  const nav = tab.getByRole("navigation", { name: "Gliederung" });
  const top = () => tab.locator(".office-doc-stage").evaluate((el) => el.scrollTop);
  await toggle.click();
  await nav.getByRole("button", { name: "Lage" }).click();
  await expect.poll(top).toBeLessThan(400);
  if (info.project.name === "mobile") {
    // A sheet over the pages: gone once it has done its work.
    await expect(nav).toHaveCount(0);
    await toggle.click();
  }
  await nav.getByRole("button", { name: "Ausblick" }).click();
  await expect.poll(top).toBeGreaterThan(600);
  if (info.project.name !== "mobile") {
    await expect(nav.getByRole("button", { name: "Ausblick" })).toHaveAttribute("aria-current", "location");
    await tab.reload();
    await ready(tab);
    await expect(nav).toBeVisible();
    await toggle.click();
    await expect(nav).toHaveCount(0);
  }
  await done();
});

test("a text document downloads in other formats, with what is only just typed", async ({ page }, info) => {
  test.setTimeout(120_000);
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Export ${info.project.name}${Date.now()}` });
  const made = await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: id, kind: "document", name: "Angebot" } });
  expect(made.ok(), await made.text()).toBe(true);
  // Nothing goes to a printer.
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto(`/#office/${((await made.json()) as { id: string }).id}`);
  await ready(page);
  const pick = async (item: RegExp) => {
    await page.getByRole("button", { name: "Herunterladen" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const file = async (item: RegExp) => {
    const download = page.waitForEvent("download", { timeout: 30_000 });
    await pick(item);
    const got = await download;
    return { name: got.suggestedFilename(), data: readFileSync((await got.path())!) };
  };

  await pages(page).locator(".superdoc-line").first().click();
  await page.keyboard.type("Unser Angebot 中文");
  await expect(pages(page)).toContainText("Unser Angebot 中文");
  const text = await file(/^Nur Text/);
  expect(text.name).toBe("Angebot.txt");
  expect(text.data.toString()).toContain("Unser Angebot 中文");
  expect((await file(/^Markdown/)).data.toString()).toContain("Unser Angebot 中文");
  expect((await file(/^Webseite/)).data.toString()).toContain("Unser Angebot 中文</");
  expect((await file(/^Word/)).name).toBe("Angebot.docx");
  // The PDF is a page of real text for the print dialog.
  await pick(/^PDF/);
  await expect(page.frameLocator("iframe.print-frame").locator(".print-leaf")).toContainText("Unser Angebot 中文", { timeout: 45_000 });
  await expect(page.locator(".office-doc-print")).toHaveCount(0);
  await command({ action: "page.delete", pageId: id });
});
