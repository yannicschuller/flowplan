import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Mistakes of the document editor that came back in ever new places, once
// per cause (the many places are tried in tests/editor-edges.test.ts,
// tests/editor-turn-insert.test.ts and tests/held-positions.test.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function open(page: Page, title: string, html: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  // The text menu shows itself on a selection (other specs switch it off).
  await command({ action: "profile.textMenu", textMenu: "computer" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title });
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${host.id}`)).json();
  await command({ action: "document.sync", pageId: host.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  const address = `/#page=${host.id}`;
  await page.goto(address);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 20_000 });
  return { editor, address };
}
const TOGGLE = "<p>Davor</p><details><summary>Titel</summary><p>Inhalt</p></details><p>Danach</p>";

test("⌫ and ⌦ around a toggle move into its title, which stays", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keys of a keyboard: desktop.");
  const { editor } = await open(page, `Kanten ${Date.now()}`, TOGGLE);
  const title = editor.locator(".toggle-title");
  await editor.getByText("Inhalt", { exact: true }).click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Backspace");
  await expect(title).toBeFocused();
  await page.keyboard.type("!");
  await expect(title).toHaveText("Titel!");
  await expect(editor.locator("details > div > p")).toHaveText("Inhalt");
  // From the line before: ⌦ at its end.
  await editor.getByText("Davor", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Delete");
  await expect(title).toBeFocused();
  await page.keyboard.type("Mein ");
  await expect(title).toHaveText("Mein Titel!");
  // The line after a closed toggle joins it and stays in view.
  await editor.locator(".toggle-arrow").click();
  await expect(editor.locator("details")).not.toHaveAttribute("open", "");
  await editor.getByText("Danach", { exact: true }).click();
  // The caret has come from the title into the line, then to its start: keys
  // within the same few milliseconds would still belong to the old place.
  const caret = () => page.evaluate(() => `${getSelection()?.anchorNode?.textContent}:${getSelection()?.anchorOffset}`);
  await expect.poll(caret).toMatch(/^Danach:/);
  await page.keyboard.press("Home");
  await expect.poll(caret).toBe("Danach:0");
  await page.keyboard.press("Backspace");
  await expect(editor.locator("details")).toHaveAttribute("open", "");
  await expect(editor.getByText("Danach", { exact: true })).toBeVisible();
});

test("turning text inside a toggle into a heading keeps the toggle", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Selecting with the keyboard: desktop.");
  const { editor } = await open(page, `Umwandeln ${Date.now()}`, TOGGLE);
  await editor.getByText("Inhalt", { exact: true }).click();
  await page.keyboard.press("End");
  for (let i = 0; i < 6; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.locator(".text-menu.selection").getByRole("menuitem", { name: "Umwandeln in: Text" }).click();
  await page.getByRole("menuitem", { name: /Überschrift 2/ }).or(page.getByRole("menuitemradio", { name: /Überschrift 2/ })).first().click();
  await expect(editor.locator("details h2")).toHaveText("Inhalt");
  await expect(editor.locator(".toggle-title")).toHaveText("Titel");
});

test("a second picture does not replace the first one", async ({ page }) => {
  const { editor } = await open(page, `Bilder ${Date.now()}`, "<p>Text</p>");
  await editor.getByText("Text", { exact: true }).click();
  const buffer = readFileSync(join(process.cwd(), "tests/fixtures/images/landscape.jpg"));
  const input = page.locator(".editor-wrapper input[type=file]").first();
  for (const name of ["Eins", "Zwei"]) {
    await input.setInputFiles({ name, mimeType: "image/jpeg", buffer });
    await expect(editor.locator(`img[alt="${name}"]`)).toBeVisible();
  }
  await expect(editor.locator("img[alt]")).toHaveCount(2);
});

test("a footnote goes where it was asked for while someone writes above", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "Two windows next to each other: desktop.");
  const { editor, address } = await open(page, `Fußnote ${Date.now()}`, "<p>Oben</p><p>Hier</p><p>Unten</p>");
  await editor.getByText("Hier", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+Alt+f");
  const dialog = page.getByRole("dialog", { name: "Fußnote einfügen" });
  await dialog.getByLabel("Text der Fußnote").fill("Quelle");
  const second = await context.newPage();
  await second.goto(address);
  const theirs = second.getByLabel("Dokumentinhalt", { exact: true });
  await theirs.getByText("Oben", { exact: true }).click();
  await second.keyboard.press("End");
  await second.keyboard.type(" steht jetzt viel mehr Text");
  await expect(editor.getByText("Oben steht jetzt viel mehr Text")).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(editor.locator("p", { hasText: "Hier" }).locator("sup.footnote-ref")).toHaveCount(1);
  await expect(editor.locator("sup.footnote-ref")).toHaveCount(1);
});

test("a picture is replaced while someone writes above it with the file window open", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "Two windows next to each other: desktop.");
  const { editor, address } = await open(page, `Ersetzen ${Date.now()}`, "<p>Oben</p><p>Unten</p>");
  await editor.getByText("Unten", { exact: true }).click();
  const buffer = readFileSync(join(process.cwd(), "tests/fixtures/images/landscape.jpg"));
  await page.locator(".editor-wrapper input[type=file]").first().setInputFiles({ name: "Alt", mimeType: "image/jpeg", buffer });
  const image = editor.locator('img[alt="Alt"]');
  await expect(image).toBeVisible();
  const second = await context.newPage();
  await second.goto(address);
  const theirs = second.getByLabel("Dokumentinhalt", { exact: true });
  await expect(theirs.locator('img[alt="Alt"]')).toBeVisible({ timeout: 20_000 });
  await image.hover();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("toolbar", { name: "Bild", exact: true }).getByRole("button", { name: "Bild ersetzen", exact: true }).click();
  const window = await chooser;
  await theirs.getByText("Oben", { exact: true }).click();
  await second.keyboard.press("End");
  await second.keyboard.type(" steht jetzt viel mehr Text");
  await expect(editor.getByText("Oben steht jetzt viel mehr Text")).toBeVisible({ timeout: 20_000 });
  await window.setFiles({ name: "Neu", mimeType: "image/jpeg", buffer });
  await expect(editor.locator('img[alt="Neu"]')).toBeVisible();
  await expect(image).toHaveCount(0);
});
