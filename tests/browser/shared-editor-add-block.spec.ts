import { test, expect } from "@playwright/test";

// A guest's editor of a shared page (modules/publishing/ui/shared-editor.tsx):
// the block's "+" opens the block picker in a new block below, without a "/"
// in the text, as in the app: what is typed there filters it, Escape closes
// it and leaves the empty block.
test("shared editor: the block “+” opens the picker, Escape leaves no “/”", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse only: touch screens have no “+”.");
  const errors: string[] = [];
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Plus ${Date.now()}` });
  const { htmlState } = await import("../../modules/document-model/document-server");
  const read = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({ action: "document.sync", pageId: p.id, generation: read.generation, update: Buffer.from(htmlState("<p>Erster Absatz</p>")).toString("base64") });
  const link = await command({ action: "share.create", pageId: p.id, role: "editor", name: "Plus" });
  const visitor = await browser.newContext({ viewport: page.viewportSize()! });
  try {
    const guest = await visitor.newPage();
    guest.on("pageerror", (e) => errors.push(e.message));
    await guest.goto(`${origin}/share/${link.token}`);
    await guest.getByRole("button", { name: "Inhalt bearbeiten", exact: true }).click();
    const editor = guest.getByLabel("Geteilten Inhalt bearbeiten");
    await expect(editor).toContainText("Erster Absatz", { timeout: 30_000 });
    const first = editor.locator(":scope > p").first();
    const box = (await first.boundingBox())!;
    await guest.mouse.move(box.x + 8, box.y + 6);
    const plus = guest.locator(".document-block-add");
    await expect(plus).toBeVisible();
    await plus.click();
    const menu = guest.locator(".slash-menu");
    await expect(menu).toBeVisible();
    await expect(editor.locator(":scope > p")).toHaveCount(2);
    await expect(editor).not.toContainText("/");
    await guest.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(editor).not.toContainText("/");
    // Typed in the new block: the menu filters, the new block becomes a
    // quote, and the text typed next lands in it.
    await guest.mouse.move(box.x + 8, box.y + 6);
    await plus.click();
    await expect(menu).toBeVisible();
    await guest.keyboard.type("Zitat");
    await expect(menu.locator('button[data-active="true"]')).toContainText("Zitat");
    await guest.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    await guest.keyboard.type("Neu");
    await expect(editor.locator(":scope > blockquote")).toHaveText("Neu");
    await expect(editor).not.toContainText("/");
    await expect(editor).not.toContainText("Zitat");
  } finally {
    await visitor.close();
  }
  expect(errors).toEqual([]);
});
