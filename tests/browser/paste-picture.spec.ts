import { test, expect } from "@playwright/test";
import { allowClipboard } from "./engines";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// A copied picture gets into a document with the keys and with "Einfügen" of
// the right-click menu, which makes the paste event itself (pasteEvent,
// lib/text-menu-clipboard.ts). Both from the browser's real clipboard.
test("a picture and a text from the clipboard: pasted with the keys and from the right-click menu", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A right click with the mouse.");
  await allowClipboard(page, origin);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const made = await page.request.post("/api/command", { headers: { origin }, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Einfügen ${Date.now()}`, kind: "document" } });
  await page.goto(`/#page=${(await made.json()).id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 20_000 });
  const paste = async () => {
    await editor.locator("p").last().click({ button: "right" });
    await page.locator(".text-menu.context").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  };
  // Copying is something a person does: right after a click.
  await editor.click();
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 60, height: 40 });
    canvas.getContext("2d")!.fillRect(5, 5, 20, 20);
    const picture = new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!)));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
  });
  const pictures = editor.locator('img[src*="/api/files/"]');
  await page.keyboard.press("ControlOrMeta+v");
  await expect(pictures).toHaveCount(1);
  await paste();
  await expect(pictures).toHaveCount(2);
  await editor.locator("p").last().click();
  await page.evaluate(() => navigator.clipboard.writeText("Aus dem Menü"));
  await paste();
  await expect(editor).toContainText("Aus dem Menü");
});
