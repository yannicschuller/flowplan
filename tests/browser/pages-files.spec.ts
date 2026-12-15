import { test, expect, type Page } from "@playwright/test";
import { LETTER, pagesFile } from "../helpers/pages.fixture";
import { diagramPng } from "../helpers/png";

// Apple Pages documents (#799): a .pages dropped into a document becomes a
// text document card whose viewer shows its headings, lists and picture;
// a password-protected one says why it is not shown; the Microsoft Word
// import turns a .pages file into a page. The files are written at test
// time (tests/helpers/pages.fixture.ts). Desktop and phone.

const PNG = diagramPng(320, 200);

async function drop(page: Page, files: { name: string; type: string; data: Buffer }[]) {
  await page
    .locator(".page-content .ProseMirror")
    .first()
    .evaluate((el, list) => {
      const data = new DataTransfer();
      for (const f of list) data.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      const box = el.getBoundingClientRect();
      const at = { clientX: box.left + 20, clientY: box.bottom - 10, bubbles: true, cancelable: true, dataTransfer: data };
      el.dispatchEvent(new DragEvent("dragover", at));
      el.dispatchEvent(new DragEvent("drop", at));
    }, files.map((f) => ({ ...f, data: f.data.toString("base64") })));
}

test("a Pages file in a document: the card and the content preview; a locked one says why", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Pages ${info.project.name} ${Date.now()}`, kind: "document" },
  });
  await page.goto(`/#page=${(await created.json()).id}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
  const text = page.locator(".page-content .ProseMirror").first();
  await expect(text).toBeVisible({ timeout: 20_000 });
  await text.click();
  await page.keyboard.type("Unterlagen:");
  await page.keyboard.press("Enter");
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await drop(page, [{ name: "Protokoll.pages", type: "application/vnd.apple.pages", data: await pagesFile(LETTER, { pictures: { "skizze.png": PNG } }) }]);
  const card = editor.getByRole("button", { name: "Vorschau von „Protokoll.pages“ öffnen" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText("Textdokument · Vorschau öffnen");

  await card.click();
  const reader = page.getByRole("dialog", { name: "Protokoll.pages" });
  const pageView = reader.locator("article.office-page");
  await expect(pageView.locator("h2")).toHaveText("Protokoll der Sitzung", { timeout: 15_000 });
  await expect(pageView.locator("h3")).toHaveText("Beschlüsse");
  await expect(pageView.locator(".office-item")).toHaveText(["1.Das Budget wird freigegeben.", "2.Die Planung beginnt im Januar.", "1.Zuerst die Räume", "•Offene Fragen sammeln"]);
  await expect(pageView.getByText("Anwesend waren alle, die eingeladen waren.")).toBeVisible();
  const picture = pageView.locator("img.office-image");
  await expect(picture).toHaveAttribute("src", /\/office\/image\?name=Data%2Fskizze-500\.png$/);
  await expect.poll(async () => await picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(320);
  await expect(reader.getByText("Inhaltsvorschau – nicht das genaue Layout.", { exact: false })).toBeVisible();
  await page.screenshot({ path: `test-results/799-pages-viewer-${info.project.name}.png` });
  await reader.getByRole("button", { name: "Schließen" }).click();
  await expect(reader).toBeHidden();

  // Password-protected: the reason and the download.
  await drop(page, [{ name: "Geheim.pages", type: "application/vnd.apple.pages", data: await pagesFile(LETTER, { extra: { ".iwpv2": Buffer.from("x") } }) }]);
  const locked = editor.getByRole("button", { name: "Vorschau von „Geheim.pages“ öffnen" });
  await expect(locked).toBeVisible({ timeout: 20_000 });
  await locked.click();
  const lockedView = page.getByRole("dialog", { name: "Geheim.pages" });
  await expect(lockedView.getByRole("alert")).toContainText("Pages-Dateien mit Passwort zeigt die Vorschau nicht", { timeout: 15_000 });
  await expect(lockedView.getByRole("alert").getByRole("link", { name: "Herunterladen" })).toHaveAttribute("download", "Geheim.pages");
  await lockedView.getByRole("button", { name: "Schließen" }).click();
  expect(errors).toEqual([]);
});

test("the Microsoft Word import turns a Pages file into a page", async ({ page }, info) => {
  test.setTimeout(120_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const title = `Sitzung ${info.project.name} ${Date.now()}`;
  await page.goto("/#settings/data");
  await page.getByRole("button", { name: "Importieren …" }).click();
  const wizard = page.getByRole("dialog", { name: "Importieren" });
  await wizard
    .getByLabel("Datei für den Import")
    .setInputFiles({ name: `${title}.pages`, mimeType: "application/octet-stream", buffer: await pagesFile(LETTER, { pictures: { "skizze.png": PNG } }) });
  const preview = wizard.getByRole("region", { name: "Vorschau des Imports" });
  await expect(preview).toContainText("Microsoft Word", { timeout: 30_000 });
  await page.screenshot({ path: `test-results/799-pages-import-${info.project.name}.png` });
  await wizard.getByRole("button", { name: "Jetzt importieren" }).click();
  await wizard.getByRole("button", { name: "Öffnen" }).click({ timeout: 30_000 });
  await expect(page).toHaveURL(/#page=/, { timeout: 30_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const imported = boot.pages.find((p: { title: string }) => p.title === title) as { id: string };
  expect(imported).toBeTruthy();
  const html = (await (await page.request.get(`/api/pages/${imported.id}`)).json()).html as string;
  expect(html).toMatch(/<h1[^>]*>Protokoll der Sitzung<\/h1>/);
  expect(html).toMatch(/<h2[^>]*>Beschlüsse<\/h2>/);
  expect(html).toMatch(/<ol[^>]*>.*Das Budget wird freigegeben\./s);
  expect(html).toMatch(/<img[^>]+src="\/api\/files\//);
  await expect(page.locator(".page-content .ProseMirror h1").first()).toHaveText("Protokoll der Sitzung", { timeout: 20_000 });
});
