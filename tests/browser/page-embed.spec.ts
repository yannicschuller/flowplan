import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";
import { bootstrapId } from "../helpers/bootstrap-result";

// Live embeds of pages and sections (#809): "/Seite einbetten" inserts the
// block with its page picker open; a section of the source shows, read-only.
// "![[Title]]" typed alone on a line becomes an embed of that page, which
// follows edits made at the source in another tab (the workspace's live
// signal). An embed of a page the reader may not read shows "Kein Zugriff".
// On phones too.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Tiptap = { commands: { insertContent: (html: string) => boolean; focus: (at: string) => boolean } };

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id;
  return { workspaceId: bootstrapId(boot.workspace), command, create };
}
// Content added at the end of the document open in `page`.
async function append(page: Page, html: string) {
  await page.evaluate((content) => {
    const dom = document.querySelector(".page-layout .ProseMirror") as HTMLElement & { editor: Tiptap };
    dom.editor.commands.focus("end");
    dom.editor.commands.insertContent(content);
  }, html);
}
const storedHtml = async (page: Page, id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).html as string;

test("an embed from the slash menu shows a section; ![[Title]] embeds a page that follows its source live", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await setup(page);
  const mark = `Spec809${info.project.name}${Date.now()}`;
  const source = await create(`Quelle ${mark}`);
  // The source's content, written in a tab of its own.
  const tab = await page.context().newPage();
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(`/#page=${source}`);
  await expect(tab.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
  await append(tab, `<h2>Einrichtung</h2><p>Schritt eins ${mark}</p><h2>Fragen</h2><p>Antwort ${mark}</p>`);
  await expect.poll(() => storedHtml(page, source), { timeout: 20_000 }).toContain(`Antwort ${mark}`);
  // The picker lists only headings with a block id. The editor names the new
  // blocks after the typing and sends the text before that change, in a save
  // of its own (modules/screens/ui/editor.tsx): the ids come with the next
  // save, up to 2 s later.
  await expect.poll(() => storedHtml(page, source), { timeout: 20_000 }).toMatch(/<h2 data-block-id="[^"]+">Einrichtung<\/h2>/);

  const host = await create(`Gastgeber ${mark}`);
  await page.goto(`/#page=${host}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/Seite einbetten");
  await expect(page.locator(".slash-menu")).toContainText("Seite einbetten");
  await page.keyboard.press("Enter");
  const first = editor.locator(".page-embed").first();
  const picker = first.locator(".page-embed-picker");
  await expect(picker).toBeVisible({ timeout: 20_000 });
  await picker.getByRole("searchbox", { name: "Seite suchen" }).fill(`Quelle ${mark}`);
  await picker.getByRole("button", { name: `Quelle ${mark}` }).click();
  const section = picker.getByRole("combobox", { name: "Abschnitt" });
  await expect(section.locator("option", { hasText: "Einrichtung" })).toHaveCount(1, { timeout: 20_000 });
  await section.selectOption({ label: "Einrichtung" });
  await picker.getByRole("button", { name: "Einbetten" }).click();
  await expect(picker).toHaveCount(0);
  const body = first.locator(".page-embed-body");
  await expect(body).toContainText(`Schritt eins ${mark}`, { timeout: 20_000 });
  await expect(body).not.toContainText(`Antwort ${mark}`);
  await expect(first.locator(".page-embed-head")).toContainText(`Quelle ${mark}`);
  await expect(first.locator(".page-embed-head")).toContainText("Einrichtung");
  await expect(first.getByRole("link", { name: "Öffnen" })).toHaveAttribute("href", new RegExp(`#page=${source}&block=`));
  // Read-only: the embedded text is no part of the host's editable text.
  await expect(body.locator("[contenteditable='true']")).toHaveCount(0);

  // "![[Title]]" alone on a line: the whole page.
  await page.evaluate(() => (document.querySelector(".page-layout .ProseMirror") as HTMLElement & { editor: Tiptap }).editor.commands.focus("end"));
  // The editor takes the focus in the next frame.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".ProseMirror"))).toBe(true);
  await page.waitForTimeout(200);
  await page.keyboard.type(`![[Quelle ${mark}]]`);
  await expect(editor.locator(".page-embed")).toHaveCount(2, { timeout: 10_000 });
  const whole = editor.locator(".page-embed").nth(1);
  await expect(whole.locator(".page-embed-body")).toContainText(`Antwort ${mark}`, { timeout: 20_000 });
  await expect
    .poll(() => storedHtml(page, host), { timeout: 20_000 })
    .toMatch(new RegExp(`data-page-embed="/#page=${source}"[^>]*data-embed-block="[^"]+"[^>]*data-embed-heading="Einrichtung"`));

  // Edited at the source: the embed follows without a reload.
  await append(tab, `<p>Neu ${mark}</p>`);
  await expect(whole.locator(".page-embed-body")).toContainText(`Neu ${mark}`, { timeout: 40_000 });
  // The source lists the host under "Linked from".
  await expect
    .poll(async () => JSON.stringify((await (await page.request.get(`/api/pages/${source}`)).json()).backlinks ?? []), { timeout: 20_000 })
    .toContain(host);
  await tab.close();
  expect(errors).toEqual([]);
});

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

test("an embed of a page the reader may not read shows only “Kein Zugriff”", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { workspaceId, create } = await setup(page);
  // Another member with a private space.
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Paula Privat", `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(sha(token), uid, "[]", Date.now() + 600000);
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, uid, "editor");
  } finally {
    db.close();
  }
  const other = await browser.newContext();
  await other.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const post = async <Input extends { action: string }>(data: Input) => {
    const response = await other.request.post(`${origin}/api/command`, { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const space = createdResult(await post({ action: "space.create", workspaceId, name: `Privat ${info.project.name}`, private: true })).id;
  const secret = createdResult(await post({ action: "page.create", workspaceId, spaceId: space, title: "Geheime Zahlen", kind: "document" })).id;
  await other.close();

  const host = await create(`Ohne Zugriff ${Date.now()}`);
  await page.goto(`/#page=${host}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await append(page, `<div data-page-embed="/#page=${secret}"></div>`);
  const embed = editor.locator(".page-embed");
  await expect(embed).toContainText("Kein Zugriff", { timeout: 20_000 });
  await expect(embed).not.toContainText("Geheime Zahlen");
  await expect(embed.getByRole("link", { name: "Öffnen" })).toHaveCount(0);
  // A page embedding itself shows a note instead.
  await append(page, `<div data-page-embed="/#page=${host}"></div>`);
  await expect(editor.locator(".page-embed").nth(1)).toContainText("Eine Seite kann sich nicht selbst einbetten.", { timeout: 20_000 });
  expect(errors).toEqual([]);
});
