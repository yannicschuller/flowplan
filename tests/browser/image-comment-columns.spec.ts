import type { Editor } from "@tiptap/core";
import { test, expect, type Page } from "@playwright/test";

// Comments on images in columns (#883): an image alone in its column, once
// resized, got an empty paragraph after it (every column keeps one), and a
// paragraph started below an image (↵ on the selected image, a click into
// the gap under it) did the same – the comment's passage then reached past
// the image: border, number and margin card were gone, and "Zur Textstelle"
// in the comment lists led nowhere. Now the passage stays the image through
// resizing, clicks, deselecting and a reload, and both lists lead to it.
const LOAD = 30_000;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

const editorOf = (page: Page) => page.locator(".tiptap.document-editor");
async function selectImage(page: Page, alt: string) {
  // Selected once its view has settled (see inline-comments.spec.ts).
  await expect
    .poll(() =>
      editorOf(page).evaluate((el, alt) => {
        const { editor: e }: Element & { editor?: Editor } = el;
        if (!e) throw new Error("Missing ProseMirror editor");
        const selectedAlt = () => {
          const selection: typeof e.state.selection & { node?: { attrs: { alt?: string } } } = e.state.selection;
          return selection.node?.attrs.alt;
        };
        if (selectedAlt() !== alt)
          e.state.doc.descendants((node, pos) => {
            if (node.type.name === "image" && node.attrs.alt === alt) e.commands.setNodeSelection(pos);
          });
        e.commands.focus();
        return new Promise((done) => setTimeout(() => done(selectedAlt() ?? null), 300));
      }, alt),
    )
    .toBe(alt);
}
// The image's column: what follows the image there.
const after = (page: Page, alt: string) =>
  editorOf(page).evaluate((el, alt) => {
    const { editor: e }: Element & { editor?: Editor } = el;
    if (!e) throw new Error("Missing ProseMirror editor");
    let found: string | null = null;
    e.state.doc.descendants((node, pos) => {
      if (node.type.name === "image" && node.attrs.alt === alt) {
        const $pos = e.state.doc.resolve(pos + 1);
        found = `${$pos.parent.type.name}:${$pos.nodeAfter?.type.name ?? "-"}`;
      }
    });
    return found;
  }, alt);

test("image comments in columns keep border, number, card and their passage (#883)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse resize and the margin on wide screens.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.commentMargin", commentMargin: true });
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Bildkommentare ${Date.now()}`,
  });
  await page.goto("about:blank");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 240;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#4f70d5";
    context.fillRect(0, 0, 400, 240);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const upload = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: p.id, file: { name: "bild.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") } },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { url } = await upload.json();
  // Imported here, not at the top: see playwright.config.ts.
  const { htmlState } = await import("../../modules/document-model/document-server");
  // The second column holds only its image, as Aurelie's did.
  const html =
    `<p>Einleitung</p><div data-columns="true">` +
    `<div data-column="true"><p>Links</p><img src="${url}" alt="Erstes"></div>` +
    `<div data-column="true"><img src="${url}" alt="Zweites"></div>` +
    `</div><p>Ende</p>`;
  const generation = (await (await page.request.get(`/api/pages/${p.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: p.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });

  const open = async () => {
    await page.goto("about:blank");
    await page.goto(`${origin}/#page=${p.id}`);
    await expect(editorOf(page)).toContainText("Einleitung", { timeout: LOAD });
    for (const alt of ["Erstes", "Zweites"])
      await expect.poll(() => editorOf(page).locator(`img[alt="${alt}"]`).evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: LOAD }).toBe(400);
  };
  const deselect = async () => {
    await editorOf(page).locator("p", { hasText: "Einleitung" }).click();
    await expect(page.locator(".comment-margin-card.active")).toHaveCount(0);
  };
  // Both images commented: border, number at the box, a card beside each.
  const intact = async () => {
    for (const alt of ["Erstes", "Zweites"]) {
      const image = editorOf(page).locator(`img[alt="${alt}"]`);
      await expect(image).toHaveClass(/inline-comment-mark/, { timeout: 10_000 });
      await expect(image.locator("xpath=ancestor::*[@data-resize-wrapper][1]")).toHaveAttribute("data-comment-count", "1");
    }
    await expect(page.locator(".comment-margin-card")).toHaveCount(2);
  };

  await open();
  for (const alt of ["Erstes", "Zweites"]) {
    await selectImage(page, alt);
    await page.keyboard.press("ControlOrMeta+Alt+m");
    const form = page.locator(".comment-margin .inline-comment-new");
    await expect(form).toBeVisible();
    await form.getByRole("textbox", { name: "Kommentar zur Textstelle" }).fill(`Anmerkung zum ${alt}`);
    await form.getByRole("button", { name: "Kommentar senden", exact: true }).click();
    await expect(page.locator(".comment-margin-card.active .inline-comment-message")).toContainText(`Anmerkung zum ${alt}`, { timeout: LOAD });
    await deselect();
  }
  await intact();
  expect(await after(page, "Zweites")).toBe("column:-");

  // Resized by its handles a few times, clicked and deselected.
  for (const [i, alt] of ["Zweites", "Erstes", "Zweites", "Erstes", "Zweites"].entries()) {
    const image = editorOf(page).locator(`img[alt="${alt}"]`);
    await image.hover();
    const handle = image.locator("xpath=ancestor::*[@data-resize-container][1]").locator('[data-resize-handle="right"]');
    const box = (await handle.boundingBox())!;
    const before = (await image.boundingBox())!.width;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 30 - 5 * i, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await image.boundingBox())!.width).toBeLessThan(before - 20);
    await image.click();
    await deselect();
    await intact();
  }
  // The resize gave the lone image's column its paragraph after the image.
  expect(await after(page, "Zweites")).toBe("column:paragraph");
  // A paragraph started below the first image (↵ on the selected image).
  await selectImage(page, "Erstes");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Unter dem Bild");
  await expect(editorOf(page)).toContainText("Unter dem Bild");
  await deselect();
  await intact();

  // After a reload.
  await open();
  await intact();

  // "Zur Textstelle" in the comments at the top right: the image is the
  // active passage, in view.
  await page.getByTitle("Kommentare", { exact: true }).click();
  await page.getByRole("menuitem", { name: "Alle anzeigen" }).click();
  const hub = page.locator(".comments-panel");
  const second = hub.getByRole("group", { name: /^Textkommentar zu/ }).filter({ hasText: "Anmerkung zum Zweites" });
  await second.getByRole("link", { name: /Zur Textstelle/ }).click();
  await expect(page).toHaveURL(/thread=/);
  await expect(editorOf(page).locator('img[alt="Zweites"]')).toHaveClass(/inline-comment-active/);
  await expect(editorOf(page).locator('img[alt="Zweites"]')).toBeInViewport();

  // The list below the document (without the margin): its "Zur Textstelle"
  // selects the image.
  await command({ action: "profile.commentMargin", commentMargin: false });
  await open();
  const toggle = page.getByRole("button", { name: /^Textkommentare \(/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  const panel = page.locator(".inline-comment-panel");
  await expect(panel.locator(".inline-thread-link")).toHaveCount(2);
  await expect(panel).not.toContainText("Textstelle nicht mehr verfügbar");
  await panel.locator(".inline-thread-link", { hasText: "Anmerkung zum Erstes" }).click();
  await panel.getByRole("button", { name: "Zur Textstelle", exact: true }).click();
  await expect
    .poll(() => editorOf(page).evaluate((el) => {
      const { editor }: Element & { editor?: Editor } = el;
      if (!editor) throw new Error("Missing ProseMirror editor");
      const selection: typeof editor.state.selection & { node?: { attrs: { alt?: string } } } = editor.state.selection;
      return selection.node?.attrs.alt ?? null;
    }))
    .toBe("Erstes");
  await expect(editorOf(page).locator('img[alt="Erstes"]')).toBeInViewport();
  await expect(editorOf(page).locator('img[alt="Erstes"]')).toHaveClass(/inline-comment-active/);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
