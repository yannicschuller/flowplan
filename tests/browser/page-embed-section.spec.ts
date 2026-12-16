import type { Editor } from "@tiptap/core";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

// An embed by heading (#809) keeps the block id of the section it found,
// once the editor is editable; another page or heading chosen keeps no
// section of the old one (modules/documents/ui/page-embed-node.tsx, keepSection).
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
  return async (title: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id;
}

const storedHtml = async (page: Page, id: string) => z.string().parse((await (await page.request.get(`/api/pages/${id}`)).json()).html);

async function openEditor(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  await page.reload();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.locator(".page-layout .ProseMirror").count()).toBe(1);
}

async function prepare(page: Page, mark: string) {
  const create = await setup(page);
  const other = await create(`Andere ${mark}`);
  const source = await create(`Quelle ${mark}`);
  await openEditor(page, source);
  await page.evaluate((content) => {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    if (!dom?.editor) throw new Error("Missing ProseMirror editor");
    dom.editor.commands.insertContentAt(dom.editor.state.doc.content.size, content);
  }, `<h2>Einrichtung</h2><p>Schritt eins ${mark}</p><h2>Betrieb</h2><p>Schritt zwei ${mark}</p>`);
  await expect.poll(() => storedHtml(page, source), { timeout: 20_000 }).toMatch(/<h2 data-block-id="[^"]+">Einrichtung<\/h2>[\s\S]*<h2 data-block-id="[^"]+">Betrieb<\/h2>/);
  const host = await create(`Gastgeber ${mark}`);
  await openEditor(page, host);
  return { other, source, host };
}

// The embed of the source's "Einrichtung" by its heading only, as "![[Title#Heading]]" makes it.
async function insertEmbed(page: Page, source: string, editable: boolean) {
  await page.evaluate(
    ([id, on]) => {
      const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
      if (!dom?.editor) throw new Error("Missing ProseMirror editor");
      dom.editor.setEditable(on === "editable");
      dom.editor.commands.insertContentAt(dom.editor.state.doc.content.size, { type: "pageEmbed", attrs: { pageId: id, sectionId: "", heading: "Einrichtung" } });
    },
    [source, editable ? "editable" : "read-only"],
  );
}

const keptSection = /data-embed-block="[^"]+"/;

test("an embed by heading keeps the section's block id", async ({ page }, info) => {
  const mark = `Section${info.project.name}${Date.now()}`;
  const { source, host } = await prepare(page, mark);
  await insertEmbed(page, source, true);
  await expect(page.locator(".page-embed .page-embed-body")).toContainText(`Schritt eins ${mark}`, { timeout: 20_000 });
  await expect.poll(() => storedHtml(page, host), { timeout: 20_000 }).toMatch(keptSection);
});

test("read-only, the found section waits until the editor turns editable", async ({ page }, info) => {
  const mark = `SectionRo${info.project.name}${Date.now()}`;
  const { source, host } = await prepare(page, mark);
  await insertEmbed(page, source, false);
  await expect(page.locator(".page-embed .page-embed-body")).toContainText(`Schritt eins ${mark}`, { timeout: 20_000 });
  await expect.poll(() => storedHtml(page, host), { timeout: 20_000 }).toContain('data-embed-heading="Einrichtung"');
  await page.waitForTimeout(3000);
  expect(await storedHtml(page, host)).not.toMatch(keptSection);
  await page.evaluate(() => {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    dom?.editor?.setEditable(true);
  });
  await expect.poll(() => storedHtml(page, host), { timeout: 20_000 }).toMatch(keptSection);
});

test("another page chosen for the embed keeps no section of the old one", async ({ page }, info) => {
  const mark = `SectionSwap${info.project.name}${Date.now()}`;
  const { other, source, host } = await prepare(page, mark);
  await insertEmbed(page, source, true);
  await expect.poll(() => storedHtml(page, host), { timeout: 20_000 }).toMatch(keptSection);
  await page.evaluate((id) => {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    const editor = dom?.editor;
    if (!editor) throw new Error("Missing ProseMirror editor");
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name !== "pageEmbed") return true;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, pageId: id, sectionId: "", heading: "" }));
      return false;
    });
  }, other);
  await expect.poll(() => storedHtml(page, host), { timeout: 20_000 }).toContain(`data-page-embed="/#page=${other}"`);
  await page.waitForTimeout(3000);
  expect(await storedHtml(page, host)).not.toMatch(keptSection);
});

test("another heading chosen while read-only keeps no section of the old heading", async ({ page }, info) => {
  const mark = `SectionHeading${info.project.name}${Date.now()}`;
  const { source, host } = await prepare(page, mark);
  const second = /<h2 data-block-id="([^"]+)">Betrieb<\/h2>/.exec(await storedHtml(page, source))?.[1];
  if (!second) throw new Error("Missing the second heading's block id");
  await insertEmbed(page, source, false);
  await expect(page.locator(".page-embed .page-embed-body")).toContainText(`Schritt eins ${mark}`, { timeout: 20_000 });
  // The answer for the new heading waits until the editor is editable.
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  await page.route(
    (url) => url.pathname === "/api/page-embed" && url.searchParams.get("heading") === "Betrieb",
    async (route) => {
      held = true;
      await released;
      await route.continue();
    },
  );
  await page.evaluate(() => {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    const editor = dom?.editor;
    if (!editor) throw new Error("Missing ProseMirror editor");
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name !== "pageEmbed") return true;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, heading: "Betrieb" }));
      return false;
    });
  });
  await expect.poll(() => held, { timeout: 20_000 }).toBe(true);
  const sectionAfterEditable = await page.evaluate(() => {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    const editor = dom?.editor;
    if (!editor) throw new Error("Missing ProseMirror editor");
    editor.setEditable(true);
    let section = "";
    editor.state.doc.descendants((node) => {
      if (node.type.name === "pageEmbed") section = String(node.attrs.sectionId || "");
      return node.type.name !== "pageEmbed";
    });
    return section;
  });
  expect(sectionAfterEditable).toBe("");
  release();
  await expect(page.locator(".page-embed .page-embed-body")).toContainText(`Schritt zwei ${mark}`, { timeout: 20_000 });
  await expect.poll(() => storedHtml(page, host), { timeout: 20_000 }).toContain(`data-embed-block="${second}"`);
});

test("a section found read-only is dropped when undo brings its heading back", async ({ page }, info) => {
  const mark = `SectionUndo${info.project.name}${Date.now()}`;
  const { source, host } = await prepare(page, mark);
  await insertEmbed(page, source, false);
  await expect(page.locator(".page-embed .page-embed-body")).toContainText(`Schritt eins ${mark}`, { timeout: 20_000 });
  // From here the answers wait; the source meanwhile names another block for "Einrichtung".
  const moved = `moved-${mark}`;
  let holding = true;
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const held: string[] = [];
  await page.route(
    (url) => url.pathname === "/api/page-embed" && !url.searchParams.has("block"),
    async (route) => {
      if (!holding) return route.continue();
      const heading = new URL(route.request().url()).searchParams.get("heading") || "";
      held.push(heading);
      await released;
      const response = await route.fetch();
      const body = await response.json();
      if (heading === "Einrichtung" && body.section) body.section.id = moved;
      await route.fulfill({ response, json: body });
    },
  );
  const setHeading = (heading: string) =>
    page.evaluate((text) => {
      const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
      const editor = dom?.editor;
      if (!editor) throw new Error("Missing ProseMirror editor");
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== "pageEmbed") return true;
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, heading: text }));
        return false;
      });
    }, heading);
  const embedAttrs = () =>
    page.evaluate(() => {
      const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
      const editor = dom?.editor;
      if (!editor) throw new Error("Missing ProseMirror editor");
      let attrs = { heading: "", sectionId: "" };
      editor.state.doc.descendants((node) => {
        if (node.type.name === "pageEmbed") attrs = { heading: String(node.attrs.heading || ""), sectionId: String(node.attrs.sectionId || "") };
        return node.type.name !== "pageEmbed";
      });
      return attrs;
    });
  // Its own undo step, apart from the insert.
  await page.waitForTimeout(800);
  await setHeading("Betrieb");
  await expect.poll(() => held.includes("Betrieb"), { timeout: 20_000 }).toBe(true);
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    if (!dom?.editor?.commands.undo()) throw new Error("Nothing to undo");
  });
  await expect.poll(embedAttrs).toEqual({ heading: "Einrichtung", sectionId: "" });
  await expect.poll(() => held.includes("Einrichtung"), { timeout: 20_000 }).toBe(true);
  await page.evaluate(() => {
    const dom: (HTMLElement & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    dom?.editor?.setEditable(true);
  });
  expect((await embedAttrs()).sectionId).toBe("");
  holding = false;
  release();
  await expect.poll(() => storedHtml(page, host), { timeout: 20_000 }).toContain(`data-embed-block="${moved}"`);
});
