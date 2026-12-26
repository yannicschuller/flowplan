import { inflateRawSync } from "node:zlib";
import { test, expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { zipEntries } from "../../lib/office-doc-losses";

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
