import { test, expect } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { diagramPng } from "../helpers/png";

// A long text question with formatting and pictures (#1269): a visitor of
// a public form writes bold text and a list, pastes a picture, and the
// record's document holds them as blocks with an image block of a new file.
// Every field of the form uses its full width, on a phone too (#1261).
test("public forms take formatted long text with a pasted picture into the record's document", async ({ page, browser }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Service desk ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  const initial = await read();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Betreff", type: "text" },
      { id: "desc", name: "Beschreibung", type: "text" },
      { id: "notes", name: "Notiz", type: "text" },
    ],
    views: initial.database.views,
  });
  await command({
    action: "form.update",
    pageId: p.id,
    enabled: true,
    internal: false,
    anonymous: true,
    config: { questionStyles: { desc: "long", notes: "long" }, richText: { desc: "document" } },
  });
  const token = (await read()).form.token;

  const phone = testInfo.project.name === "mobile";
  const visitor = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  const form = await visitor.newPage();
  form.on("pageerror", (e) => errors.push(e.message));
  await form.goto(`${origin}/forms/${token}`);
  const subject = form.getByRole("textbox", { name: "Betreff" });
  await subject.fill("Drucker offline");
  const editor = form.getByRole("textbox", { name: "Beschreibung" });
  await expect(editor).toHaveAttribute("contenteditable", "true");

  // Full width: the formatted field, the plain long text field and the
  // one-line field are as wide as each other (the textarea was half as wide).
  const width = async (locator: ReturnType<typeof form.locator>) => (await locator.boundingBox())!.width;
  const full = await width(subject);
  expect(Math.abs((await width(editor)) - full)).toBeLessThanOrEqual(2);
  expect(Math.abs((await width(form.getByRole("textbox", { name: "Notiz" }))) - full)).toBeLessThanOrEqual(2);

  await editor.click();
  await form.keyboard.type("Seit heute ");
  await form.getByRole("button", { name: /^Fett/ }).click();
  await form.keyboard.type("keine Antwort");
  await form.getByRole("button", { name: /^Fett/ }).click();
  await form.keyboard.press("Enter");
  await form.keyboard.type("- Neu gestartet");
  await form.keyboard.press("Enter");
  await form.keyboard.type("Kabel geprüft");
  await form.keyboard.press("Enter");
  await form.keyboard.press("Enter");
  // A picture from the clipboard.
  const png = [...diagramPng(60, 40)];
  await editor.evaluate((el, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "anzeige.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, png);
  await expect(editor.locator("img.form-rich-image")).toHaveCount(1);
  await form.getByRole("textbox", { name: "Notiz" }).fill("*bleibt* Text");
  await form.screenshot({ path: `test-results/form-rich-text/${testInfo.project.name}-form.png`, fullPage: true });
  await form.getByRole("button", { name: "Antwort senden" }).click();
  await expect(form.getByRole("heading", { name: "Vielen Dank!" })).toBeVisible();

  const rows = (await read()).rows;
  expect(rows).toHaveLength(1);
  // The document holds the answer; the property stays empty.
  expect(rows[0].cells.desc).toBeUndefined();
  expect(rows[0].cells.notes).toBe("\\*bleibt\\* Text");
  await page.goto(`/#page=${p.id}&row=${rows[0].id}`);
  const record = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(record.locator(".ProseMirror strong", { hasText: "keine Antwort" })).toBeVisible();
  await expect(record.locator(".ProseMirror li")).toHaveCount(2);
  const image = record.locator('.ProseMirror img[src^="/api/files/"]');
  await expect(image).toHaveCount(1);
  const src = await image.getAttribute("src");
  const file = await page.request.get(src!);
  expect(file.ok()).toBe(true);
  expect(file.headers()["content-type"]).toContain("image/png");
  // The visitor cannot open the picture afterwards.
  expect((await visitor.request.get(`${origin}${src}`)).ok()).toBe(false);

  await visitor.close();
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
