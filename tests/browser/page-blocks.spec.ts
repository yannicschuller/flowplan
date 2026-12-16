import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { createdResult } from "../helpers/created-result";

// Knowledge-base blocks (#807): the table of contents, the sub-page list,
// "recently updated" and the status badge inserted with "/", each showing
// the right items.
test("table of contents, sub-pages, recently updated and a status badge from the / menu", async ({ page }, info) => {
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
  const stamp = `${info.project.name} ${Date.now()}`;
  const create = async (title: string, parentId?: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document", ...(!!parentId && { parentId }) })).id;
  const host = await create(`Handbuch ${stamp}`);
  await create(`Kind A ${stamp}`, host);
  await create(`Kind B ${stamp}`, host);
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${host}`)).json()).generation;
  await command({
    action: "document.sync",
    pageId: host,
    generation,
    update: Buffer.from(htmlState("<h2>Abschnitt Eins</h2><p>eins</p><p>zwei</p><p>drei</p><p>vier</p><h2>Abschnitt Zwei</h2>")).toString("base64"),
  });

  await page.goto(`/#page=${host}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true }).first();
  await expect(editor.locator("h2").first()).toHaveText("Abschnitt Eins");
  // Empties the paragraph with this text and inserts a block there.
  const insert = async (word: string, query: string, name: string, editorPage: Page = page) => {
    await editor.locator("p", { hasText: new RegExp(`^${word}$`) }).click();
    await editorPage.keyboard.press("End");
    for (let i = 0; i < word.length; i++) await editorPage.keyboard.press("Backspace");
    await editorPage.keyboard.type(`/${query}`);
    await expect(editorPage.locator(".slash-menu [role=option]").first()).toContainText(name);
    await editorPage.keyboard.press("Enter");
  };

  await insert("eins", "inhaltsverzeichnis", "Inhaltsverzeichnis");
  const toc = editor.locator(".page-list-toc");
  await expect(toc.getByRole("button", { name: /^Abschnitt / })).toHaveText(["Abschnitt Eins", "Abschnitt Zwei"]);

  await insert("zwei", "unterseiten", "Unterseiten");
  const children = editor.locator(".page-list-sub-pages");
  await expect(children.locator(".page-list a")).toHaveText([`Kind A ${stamp}`, `Kind B ${stamp}`]);

  await insert("drei", "zuletzt", "Zuletzt geändert");
  const recent = editor.locator(".page-list-recent");
  await expect(recent.locator(".page-list a").filter({ hasText: `Kind B ${stamp}` })).toBeVisible();
  await expect(recent.locator(".page-list a").filter({ hasText: `Handbuch ${stamp}` })).toHaveCount(0);

  await insert("vier", "status", "Status-Badge");
  const popover = page.getByRole("dialog", { name: "Status bearbeiten" });
  await expect(popover).toBeVisible();
  await popover.getByLabel("Text", { exact: true }).fill(`Fertig`);
  await popover.getByRole("radio", { name: "Grün" }).click();
  await popover.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(popover).toHaveCount(0);
  const badge = editor.locator('.status-badge[data-status-badge="green"]');
  await expect(badge).toHaveText("Fertig");

  // Saved: the stored document holds the blocks and the badge, not the lists.
  await expect
    .poll(async () => z.string().parse((await (await page.request.get(`/api/pages/${host}`)).json()).html), { timeout: 15_000 })
    .toMatch(/data-toc-block="3"[\s\S]*data-sub-pages=[\s\S]*data-recent-pages=[\s\S]*data-status-badge="green"[^>]*>Fertig</);
  const html = z.string().parse((await (await page.request.get(`/api/pages/${host}`)).json()).html);
  expect(html).not.toContain("Kind A");

  // A new sub-page shows up live.
  await create(`Kind C ${stamp}`, host);
  await expect(children.locator(".page-list a").filter({ hasText: `Kind C ${stamp}` })).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

// #1104: the sub-page block's entries show one icon each – the page's own
// (or its kind's) – not also the generic page symbol of the editor's
// page-link chips (app/globals.css) in front of it, in light and dark.
test("the sub-page list shows only each page's own icon, not the link chip's page symbol", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const stamp = `${info.project.name} ${Date.now()}`;
  const create = async (title: string, parentId?: string, icon?: string) => {
    const id = z.string().parse((await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document", ...(!!parentId && { parentId }) })).id);
    if (icon) await command({ action: "page.update", pageId: id, patch: { icon } });
    return id;
  };
  const host = await create(`Folder 1 ${stamp}`);
  await create(`Folder A ${stamp}`, host, "icon:Folder:#cb912f");
  await create(`Folder B ${stamp}`, host, "icon:Calendar:#337ea9");
  await create(`Folder C ${stamp}`, host);
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${host}`)).json()).generation;
  await command({ action: "document.sync", pageId: host, generation, update: Buffer.from(htmlState(`<p>Oben</p><div data-sub-pages='{"depth":1,"sort":"tree"}'></div>`)).toString("base64") });

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`/#page=${host}`);
    const links = page.getByLabel("Dokumentinhalt", { exact: true }).first().locator(".page-list-sub-pages .page-list a");
    await expect(links).toHaveText([`Folder A ${stamp}`, `Folder B ${stamp}`, `Folder C ${stamp}`]);
    for (const link of await links.all()) {
      await expect(link.locator("svg")).toHaveCount(1);
      const drawn = await link.evaluate((a) => {
        const before = getComputedStyle(a, "::before");
        const style = getComputedStyle(a);
        return { icons: a.querySelectorAll("svg, img, .page-link-icon").length, before: before.content, border: style.borderTopWidth };
      });
      // One icon (the page's own, or the document default) and no symbol in front.
      expect(drawn.icons, `${scheme}: one icon`).toBe(1);
      expect(["none", "normal"], `${scheme}: no link symbol before the icon`).toContain(drawn.before);
      expect(drawn.border, `${scheme}: no chip frame`).toBe("0px");
    }
  }
});
