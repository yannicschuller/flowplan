import { z } from "zod";
import { test, expect } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { recordAction } from "./phone-record";

// Issue #22: records can be linked like pages. "@" finds them, the record
// has "Copy link", and it lists the pages that link to it.
test("records are linked from the text, copied as link and list their backlinks", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `${Date.now()}`;
  const create = async (title: string, kind = "document") =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id;
  const notes = await create(`Notizen ${tag}`, "database");
  const heating = createdResult(await command({ action: "row.create", pageId: notes, cells: { title: `Heizung Wartung ${tag}` } })).id;
  const doc = await create(`Haus ${tag}`);

  // "@" in the text: the record is found by its title and inserted as link.
  await page.goto(`/#page=${doc}`);
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.press("@");
  const dialog = page.getByRole("dialog", { name: "Seite, Eintrag oder Person erwähnen" });
  await dialog.getByRole("combobox").fill(`Heizung Wartung ${tag}`);
  await dialog.getByRole("option", { name: new RegExp(`Heizung Wartung ${tag}.*Notizen ${tag}`) }).click();
  const inserted = editor.getByRole("link", { name: `Heizung Wartung ${tag}` });
  await expect(inserted).toHaveAttribute("href", `/#page=${notes}&row=${heating}`);
  // Stored on the server before going on.
  await expect
    .poll(async () => z.string().parse((await (await page.request.get(`/api/pages/${doc}`)).json()).html).includes(`row=${heating}`), { timeout: 15000 })
    .toBe(true);

  // The record lists the page under "Linked from".
  await page.goto(`/#page=${notes}&row=${heating}`);
  const record = page.getByRole("dialog", { name: "Eintrag" });
  const linked = record.getByRole("region", { name: "Verknüpft von" });
  await expect(linked.getByRole("link", { name: `Haus ${tag}` })).toHaveAttribute("href", `#page=${doc}`);
  await expect(linked).toContainText("im Text verlinkt");

  // "Copy link" puts the record's address on the clipboard.
  await recordAction(page, record, "Link kopieren");
  // On the button itself, or as a toast from the phone's menu.
  await expect(record.locator('[data-confirm="done"]').or(page.getByRole("status").filter({ hasText: "Link kopiert" }))).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}/#page=${notes}&row=${heating}`);
  expect(errors).toEqual([]);
});

// Issues #191, #1015: the three switches under "Verwandte Seiten und
// Rückverweise" (Settings › Appearance) off hide Linked from, Related pages
// and Unlinked mentions below pages and records – not loaded either – for
// the account, so another device follows; "Standard" brings them back.
test("related pages and backlinks can be hidden below pages and records", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `${Date.now()}`;
  const create = async (title: string, kind = "document") =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id;
  const notes = await create(`Notizen ${tag}`, "database");
  const record = createdResult(await command({ action: "row.create", pageId: notes, cells: { title: `Heizung ${tag}` } })).id;
  const target = await create(`Ziel ${tag}`);
  const source = await create(`Quelle ${tag}`);
  const { htmlState } = await import("../../modules/document-model/document-server");
  await command({
    action: "document.sync",
    pageId: source,
    generation: (await (await page.request.get(`/api/pages/${source}`)).json()).generation,
    update: Buffer.from(
      htmlState(`<p><a href="/#page=${target}">Ziel ${tag}</a> und <a href="/#page=${notes}&amp;row=${record}">Heizung ${tag}</a></p>`),
    ).toString("base64"),
  });

  const pageLinks = page.locator(".backlinks");
  const recordLinks = () => page.getByRole("dialog", { name: "Eintrag" }).getByRole("region", { name: "Verknüpft von" });
  // On by default.
  await page.goto(`/#page=${target}`);
  await expect(pageLinks).toContainText(`Quelle ${tag}`, { timeout: 20_000 });
  await page.goto(`/#page=${notes}&row=${record}`);
  await expect(recordLinks().getByRole("link", { name: `Quelle ${tag}` })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Eintrag" })).toHaveCount(0);

  // Off: gone below the page and the record, also after a reload.
  await page.goto("/#settings/appearance");
  const switches = ["Verwandte Seiten", "Verlinkt von", "Nicht verlinkte Erwähnungen"].map((name) => page.getByRole("switch", { name, exact: true }));
  for (const shown of switches) {
    await expect(shown).toHaveAttribute("aria-checked", "true");
    await shown.click();
    await expect(shown).toHaveAttribute("aria-checked", "false");
  }
  // Saved for the account: every device gets it with the bootstrap.
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).discoveryPanels?.shown).toEqual({ related: false, backlinks: false, mentions: false });
  // Not loaded either.
  const loads: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (path === "/api/related" || /\/(backlinks|unlinked)$/.test(path)) loads.push(path);
  });
  await page.goto(`/#page=${target}`);
  await page.reload();
  await expect(page.locator(".ProseMirror").first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await expect(pageLinks).toHaveCount(0);
  await expect(page.locator(".related-pages, .unlinked-mentions")).toHaveCount(0);
  await page.goto(`/#page=${notes}&row=${record}`);
  const dialog = page.getByRole("dialog", { name: "Eintrag" });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByText(`Heizung ${tag}`).first()).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(dialog.locator(".row-backlinks, .related-pages, .unlinked-mentions")).toHaveCount(0);
  expect(loads).toEqual([]);

  // On again: back.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.goto("/#settings/appearance");
  await page.locator("#discovery").getByRole("button", { name: "Standard", exact: true }).click();
  for (const shown of switches) await expect(shown).toHaveAttribute("aria-checked", "true");
  await page.goto(`/#page=${notes}&row=${record}`);
  await expect(recordLinks().getByRole("link", { name: `Quelle ${tag}` })).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});
