import { test, expect, type Page } from "@playwright/test";
import { toggleReadingMode } from "./page-top-bar";

// "Seiten öffnen zum" (#938, lib/page-mode.ts): documents and records open
// for reading when the space or the person says so; the reading mode
// button switches the open page and the device remembers that switch –
// also "Bearbeiten" against a reading default; a page made in the app
// opens for editing; Settings → Appearance saves the personal choice in
// the account.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  return { boot, command };
}
const content = (page: Page) => page.getByLabel("Dokumentinhalt", { exact: true });

// The demo account is shared by every spec on this worker's server: the
// later files expect documents to open for editing as for someone who never
// chose ("edit" is stored as NULL). Put the personal setting back after
// each test, also after a failure.
test.afterEach(async ({ request }) => {
  await request.post("/api/auth/demo", { headers: { origin } });
  const response = await request.post("/api/command", { headers: { origin }, data: { action: "profile.pageMode", pageMode: "edit" } });
  expect(response.ok(), await response.text()).toBe(true);
});

test("a space that opens for reading; switching a page keeps the choice", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const wiki = (await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Wiki ${tag}` })).id as string;
  const space = async () => (await (await page.request.get("/api/bootstrap")).json()).spaces.find((s: { id: string }) => s.id === wiki);
  const setSpaceMode = async (pageMode: string) => {
    const s = await space();
    await command({ action: "space.update", spaceId: wiki, name: s.name, version: s.version, pageMode });
  };
  // Made through the API, not in this tab: the defaults count.
  const handbook = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: wiki, title: `Handbuch ${tag}`, kind: "document" })).id as string;
  const faq = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: wiki, title: `FAQ ${tag}`, kind: "document" })).id as string;
  await setSpaceMode("read");
  expect((await space()).page_mode).toBe("read");

  await page.goto(`/#page=${handbook}`);
  await expect(content(page)).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  // "Bearbeiten" switches this page and is kept on this device.
  await toggleReadingMode(page, "Bearbeiten");
  await expect(content(page)).toHaveAttribute("contenteditable", "true");
  await page.reload();
  await expect(content(page)).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
  expect(await page.evaluate(() => localStorage.getItem("flowplan-page-modes"))).toContain(`["${handbook}","edit"]`);

  // Another page of the space still opens for reading.
  await page.goto(`/#page=${faq}`);
  await expect(content(page)).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });

  // "Wie in den persönlichen Einstellungen": the person's choice counts.
  await setSpaceMode("personal");
  await command({ action: "profile.pageMode", pageMode: "edit" });
  await page.reload();
  await expect(content(page)).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
  await command({ action: "profile.pageMode", pageMode: "read" });
  await page.reload();
  await expect(content(page)).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  // The space's "Bearbeiten" beats the personal "Lesen".
  await setSpaceMode("edit");
  await page.reload();
  await expect(content(page)).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });

  // A locked page stays read-only whatever the mode.
  await command({ action: "page.update", pageId: faq, patch: { locked: true } });
  await page.reload();
  await expect(content(page)).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  expect(errors).toEqual([]);
});

// The editor stays the same when reading ends: "/", "@" and the handles
// worked only after the page was opened again (#1928).
test("a page opened for reading has the / menu and the block handles once one edits it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keys and handles under the mouse are for a computer.");
  const { boot, command } = await setup(page);
  const id = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Lesen ${Date.now()}`, kind: "document" })).id as string;
  await command({ action: "profile.pageMode", pageMode: "read" });
  await page.goto(`/#page=${id}`);
  await expect(content(page)).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  await toggleReadingMode(page, "Bearbeiten");
  await expect(content(page)).toHaveAttribute("contenteditable", "true");
  await content(page).locator("p").first().hover();
  await expect(page.locator(".document-block-handle").first()).toBeVisible();
  await content(page).locator("p").first().click();
  await page.keyboard.type("/");
  await expect(page.locator(".slash-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  // Esc in a block chooses it.
  await page.keyboard.press("Escape");
  await expect(page.locator(".document-block-marked")).toHaveCount(1);
  await content(page).locator("p").first().click();
  await page.keyboard.type("@");
  await expect(page.getByRole("dialog")).toBeVisible();
});

// The handles were made once, when the document opened (#1991).
test("images of a page opened for reading get their resize handles once one edits it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Handles under the mouse are for a computer.");
  const { boot, command } = await setup(page);
  const id = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Bild lesen ${Date.now()}`, kind: "document" })).id as string;
  await page.goto("about:blank");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 200;
    canvas.getContext("2d")!.fillRect(0, 0, 400, 200);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: id, file: { name: "plan.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") } } });
  const { url } = await upload.json();
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${id}`)).json();
  await command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(`<p>Plan</p><img src="${url}" alt="Plan">`)).toString("base64") });
  await command({ action: "profile.pageMode", pageMode: "read" });
  await page.goto(`/#page=${id}`);
  await expect(content(page)).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  const image = content(page).locator('img[alt="Plan"]');
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(400);
  const handles = content(page).locator("[data-resize-handle]");
  await expect(handles).toHaveCount(0);
  await toggleReadingMode(page, "Bearbeiten");
  await expect(content(page)).toHaveAttribute("contenteditable", "true");
  await expect(handles).toHaveCount(4);
  await image.hover();
  const before = (await image.boundingBox())!.width;
  const box = (await content(page).locator('[data-resize-handle="right"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 150, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await image.boundingBox())!.width).toBeLessThan(before - 100);
  // Reading again takes them away.
  await toggleReadingMode(page);
  await expect(handles).toHaveCount(0);
});

// The same for table columns, a toggle's title, tabs, formulas and footnotes.
test("tables, toggles, tabs, formulas and footnotes of a page opened for reading can be worked with once one edits it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pointing at a column border needs a mouse; the rest is the same code.");
  const { boot, command } = await setup(page);
  const id = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Erst lesen ${Date.now()}`, kind: "document" })).id as string;
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${id}`)).json();
  const html =
    '<p>Text<sup data-footnote="Anmerkung"></sup> und <span data-math="x^2"></span></p>' +
    "<table><tbody><tr><th><p>Aufgabe</p></th><th><p>Wer</p></th></tr><tr><td><p>Planen</p></td><td><p>Anna</p></td></tr></tbody></table>" +
    "<details><summary>Titel</summary><p>Inhalt</p></details>" +
    "<div data-tabs><section data-tab><p>Eins</p></section><section data-tab><p>Zwei</p></section></div>";
  await command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await command({ action: "profile.pageMode", pageMode: "read" });
  await page.goto("about:blank");
  await page.goto(`/#page=${id}`);
  const text = content(page);
  await expect(text).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  const cell = text.locator("table td").first();
  const title = text.locator(".toggle-title");
  const addTab = text.getByRole("button", { name: "Tab hinzufügen" });
  const note = text.locator(".footnote-text");
  await expect(cell).toBeVisible();
  const lines = text.locator(".column-resize-handle");
  const atBorder = async () => {
    const box = (await cell.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 4 });
    return box;
  };
  await atBorder();
  await expect(lines).toHaveCount(0);
  await expect(addTab).toBeHidden();

  await toggleReadingMode(page, "Bearbeiten");
  await expect(text).toHaveAttribute("contenteditable", "true");
  await expect(addTab).toBeVisible();
  await expect(note).toHaveAttribute("role", "button");
  await expect(text.locator(".math-inline")).toHaveAttribute("role", "button");
  const box = await atBorder();
  await expect(lines).toHaveCount(2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 80, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await cell.boundingBox())!.width).toBeGreaterThan(box.width + 60);
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" neu");
  await expect(title).toHaveText("Titel neu");
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).html, { timeout: 15_000 }).toContain("Titel neu");

  // Reading again: nothing of it.
  await toggleReadingMode(page);
  await expect(addTab).toBeHidden();
  await expect(note).not.toHaveAttribute("role", "button");
  await expect(title).not.toHaveAttribute("contenteditable", "plaintext-only");
});

test("records follow their database's space; a switch beats it", async ({ page }, info) => {
  test.setTimeout(180_000);
  test.skip(info.project.name !== "desktop", "The record dialog is the same on phones; once is enough.");
  const { boot, command } = await setup(page);
  const tag = `${Date.now()}`;
  const wiki = (await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Wissen ${tag}` })).id as string;
  const s = (await (await page.request.get("/api/bootstrap")).json()).spaces.find((x: { id: string }) => x.id === wiki);
  await command({ action: "space.update", spaceId: wiki, name: s.name, version: s.version, pageMode: "read" });
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: wiki, title: `Artikel ${tag}`, kind: "database" })).id as string;
  const row = (await command({ action: "row.create", pageId: db, cells: { title: "Heizung" } })).id as string;
  await page.goto(`/#page=${db}&row=${row}`);
  const record = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(record.getByLabel("Dokumentinhalt", { exact: true })).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  const toggle = record.locator(".read-mode-toggle").first();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveAttribute("aria-label", "Bearbeiten");
  await toggle.click();
  await expect(record.getByLabel("Dokumentinhalt", { exact: true })).toHaveAttribute("contenteditable", "true");
  await page.reload();
  await expect(record.getByLabel("Dokumentinhalt", { exact: true })).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
});

test("Settings → Appearance: open pages for reading; a page made here opens for editing", async ({ page }, info) => {
  test.setTimeout(180_000);
  test.skip(info.project.name !== "desktop", "The settings and the new-page dialog are covered on a computer.");
  const { boot, command } = await setup(page);
  const tag = `${Date.now()}`;
  const old = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Alt ${tag}`, kind: "document" })).id as string;

  await page.goto("/#settings/appearance/page-mode");
  const group = page.getByRole("radiogroup", { name: "Seiten öffnen zum" });
  await expect(group).toBeVisible({ timeout: 60_000 });
  await expect(group.getByRole("radio", { name: "Bearbeiten" })).toBeChecked();
  await group.getByText("Lesen", { exact: true }).click();
  await expect(group.getByRole("radio", { name: "Lesen" })).toBeChecked();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).pageMode).toBe("read");

  await page.goto(`/#page=${old}`);
  await expect(content(page)).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });

  // "Neue Seite": made in this tab, so it opens for editing.
  const title = `Neu ${tag}`;
  await page.goto("/#home");
  await page.getByRole("button", { name: /Neue Seite/ }).first().click();
  const create = page.getByRole("dialog", { name: "Neue Seite" });
  await create.getByPlaceholder("Wie heißt deine Seite?").fill(title);
  await create.getByRole("button", { name: "Seite erstellen" }).click();
  await expect(create).toHaveCount(0);
  await expect(content(page)).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
  // …also after a reload of this tab.
  await page.reload();
  await expect(content(page)).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
});
