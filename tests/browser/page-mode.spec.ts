import { test, expect, type Page } from "@playwright/test";
import { toggleReadingMode } from "./page-top-bar";
import { createdResult } from "../helpers/created-result";

// "Seiten öffnen zum" (#938, modules/shared/page-mode.ts): documents and records open
// for reading when the space or the person says so; the reading mode
// button switches the open page and the device remembers that switch –
// also "Bearbeiten" against a reading default; a page made in the app
// opens for editing; Settings → Appearance saves the personal choice in
// the account.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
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
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const wiki = createdResult(await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Wiki ${tag}` })).id;
  const space = async () => (await (await page.request.get("/api/bootstrap")).json()).spaces.find((s: { id: string }) => s.id === wiki);
  const setSpaceMode = async (pageMode: string) => {
    const s = await space();
    await command({ action: "space.update", spaceId: wiki, name: s.name, version: s.version, pageMode });
  };
  // Made through the API, not in this tab: the defaults count.
  const handbook = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: wiki, title: `Handbuch ${tag}`, kind: "document" })).id;
  const faq = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: wiki, title: `FAQ ${tag}`, kind: "document" })).id;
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

test("records follow their database's space; a switch beats it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The record dialog is the same on phones; once is enough.");
  const { boot, command } = await setup(page);
  const tag = `${Date.now()}`;
  const wiki = createdResult(await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Wissen ${tag}` })).id;
  const s = (await (await page.request.get("/api/bootstrap")).json()).spaces.find((x: { id: string }) => x.id === wiki);
  await command({ action: "space.update", spaceId: wiki, name: s.name, version: s.version, pageMode: "read" });
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: wiki, title: `Artikel ${tag}`, kind: "database" })).id;
  const row = createdResult(await command({ action: "row.create", pageId: db, cells: { title: "Heizung" } })).id;
  await page.goto(`/#page=${db}&row=${row}`);
  const record = page.getByRole("dialog", { name: "Eintrag" });
  await expect(record.getByLabel("Dokumentinhalt", { exact: true })).toHaveAttribute("contenteditable", "false", { timeout: 60_000 });
  // Reading mode is a checkbox item of the record's "Weitere Aktionen" menu.
  await record.getByRole("button", { name: "Weitere Aktionen" }).click();
  const reading = page.getByRole("menuitemcheckbox", { name: /Lesemodus/ });
  await expect(reading).toHaveAttribute("aria-checked", "true");
  await reading.click();
  await expect(record.getByLabel("Dokumentinhalt", { exact: true })).toHaveAttribute("contenteditable", "true");
  await page.reload();
  await expect(record.getByLabel("Dokumentinhalt", { exact: true })).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
});

test("Settings → Appearance: open pages for reading; a page made here opens for editing", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The settings and the new-page dialog are covered on a computer.");
  const { boot, command } = await setup(page);
  const tag = `${Date.now()}`;
  const old = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Alt ${tag}`, kind: "document" })).id;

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
  await page.locator("aside.sidebar:not([inert]) .sidebar-new-page").click({ modifiers: ["Shift"] });
  const create = page.getByRole("dialog", { name: "Neue Seite" });
  await create.getByPlaceholder("Wie heißt deine Seite?").fill(title);
  await create.getByRole("button", { name: "Seite erstellen" }).click();
  await expect(create).toHaveCount(0);
  await expect(content(page)).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
  // …also after a reload of this tab.
  await page.reload();
  await expect(content(page)).toHaveAttribute("contenteditable", "true", { timeout: 60_000 });
});
