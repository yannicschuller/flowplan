import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";

// Tab sets (#1961, components/tab-sets.tsx): the open tabs saved under a
// name from the menu at the end of the tab bar, opened again in place of
// others (with undo for tabs in no set, and with what was just typed kept),
// updated, renamed, deleted with undo, on another device of the person, and
// from the quick search while a single tab shows no bar.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `tab-sets:${uid}`, "Tilda Tab", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  const cookie = { name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" as const };
  await page.context().addCookies([cookie]);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Tab-Sets" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })).id as string;
  const names = async () => ((await (await page.request.get("/api/bootstrap")).json()).tabSets as { name: string }[]).map((s) => s.name).sort();
  return { a: await create("Seite A"), b: await create("Seite B"), c: await create("Seite C"), d: await create("Seite D"), command, names, cookie, workspaceId: boot.workspace.id as string };
}

const tree = (page: Page, id: string) => page.locator(`.page-nav[data-page-id="${id}"] .page-nav-title`).first();
const titles = (page: Page, frame = 0) => page.locator(`.frame-tabs[data-tab-frame="${frame}"] .frame-tab-title`);
const mainTitle = (page: Page) => page.locator(".split-primary textarea.page-title");
const sets = (page: Page) => page.getByRole("button", { name: "Tab-Sets", exact: true });
const undo = (page: Page) => page.locator(".toast").getByRole("button", { name: "Rückgängig" });
async function choose(page: Page, action: string, set: string) {
  await sets(page).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  await page.getByRole("menu").last().getByRole("menuitem", { name: set, exact: true }).click();
}
async function name(page: Page, text: string, confirm: string) {
  await page.getByRole("textbox", { name: "Name des Tab-Sets:" }).fill(text);
  await page.getByRole("button", { name: confirm, exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Name des Tab-Sets:" })).toHaveCount(0);
}
async function search(page: Page, text: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Suchen oder Befehl").fill(`>${text}`);
  await expect(page.getByRole("option", { name: text }).first()).toBeVisible();
  await page.getByLabel("Suchen oder Befehl").press("Enter");
}

test("tab sets: save, switch with undo, update, rename, delete, another device", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "Tabs are for tablets and computers; phones are tested below.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { a, b, c, d, names, cookie } = await setup(page);

  // Development: A and B, with C beside them.
  await page.goto(`/#page=${a}`);
  await expect(mainTitle(page)).toHaveValue("Seite A", { timeout: 30_000 });
  await tree(page, b).click({ modifiers: ["ControlOrMeta"] });
  await tree(page, c).click({ modifiers: ["ControlOrMeta", "Shift"] });
  await expect(titles(page, 1)).toHaveText(["Seite C"]);
  // One button, in the main view's bar only.
  await expect(sets(page)).toHaveCount(1);
  await sets(page).click();
  await page.getByRole("menuitem", { name: "Offene Tabs als Tab-Set speichern …" }).click();
  await name(page, "Entwicklung", "Speichern");
  await expect.poll(names).toEqual(["Entwicklung"]);
  await sets(page).click();
  await expect(page.getByRole("menuitemradio", { name: "Entwicklung" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  // Other tabs, in no set: opening the set offers them back.
  await page.locator('.frame-tabs[data-tab-frame="1"]').getByRole("button", { name: "Seite C schließen" }).click();
  await expect(page.locator(".split-pane")).toHaveCount(0);
  await tree(page, d).click();
  await expect(titles(page)).toHaveText(["Seite A", "Seite D"]);
  await expect(mainTitle(page)).toHaveValue("Seite D");
  // Typed right before the switch: kept.
  const text = page.locator(".split-primary .ProseMirror");
  await expect(text).toBeVisible({ timeout: 30_000 });
  await text.click();
  await page.keyboard.type("Gerade getippt");
  await sets(page).click();
  await page.getByRole("menuitemradio", { name: "Entwicklung" }).click();
  await expect(titles(page)).toHaveText(["Seite A", "Seite B"]);
  await expect(titles(page, 1)).toHaveText(["Seite C"]);
  await undo(page).click();
  await expect(titles(page)).toHaveText(["Seite A", "Seite D"]);
  await expect(page.locator(".split-pane")).toHaveCount(0);
  await expect(mainTitle(page)).toHaveValue("Seite D");
  await expect(page.locator(".split-primary .ProseMirror")).toContainText("Gerade getippt");

  // Saved as a second set: switching loses nothing, so no undo.
  await sets(page).click();
  await page.getByRole("menuitem", { name: "Offene Tabs als Tab-Set speichern …" }).click();
  // The name of another set is refused.
  await page.getByRole("textbox", { name: "Name des Tab-Sets:" }).fill("entwicklung");
  await expect(page.getByText("Es gibt schon ein Tab-Set mit diesem Namen.")).toBeVisible();
  await name(page, "Design", "Speichern");
  await expect.poll(names).toEqual(["Design", "Entwicklung"]);
  await expect(page.locator(".toast")).toContainText("Tab-Set „Design“ gespeichert.");
  await sets(page).click();
  await page.getByRole("menuitemradio", { name: "Entwicklung" }).click();
  await expect(titles(page)).toHaveText(["Seite A", "Seite B"]);
  await expect(undo(page)).toHaveCount(0);

  // The mark and the tabs survive a reload.
  await page.reload();
  await expect(titles(page, 1)).toHaveText(["Seite C"], { timeout: 30_000 });
  await sets(page).click();
  await expect(page.getByRole("menuitemradio", { name: "Entwicklung" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Design" }).click();
  await expect(titles(page)).toHaveText(["Seite A", "Seite D"]);

  // Update Design with one more tab, rename it.
  await tree(page, b).click({ modifiers: ["ControlOrMeta"] });
  await expect(titles(page)).toHaveText(["Seite A", "Seite D", "Seite B"]);
  await choose(page, "Mit offenen Tabs aktualisieren", "Design");
  await expect(page.locator(".toast")).toContainText("Tab-Set „Design“ aktualisiert.");
  await choose(page, "Umbenennen", "Design");
  await name(page, "Gestaltung", "Umbenennen");
  await expect.poll(names).toEqual(["Entwicklung", "Gestaltung"]);

  // Another device of the person has them.
  const other = await browser.newContext({ locale: "de-DE", viewport: { width: 1280, height: 800 } });
  await other.addCookies([cookie]);
  const second = await other.newPage();
  await second.goto(`${origin}/#page=${c}`);
  await expect(mainTitle(second)).toHaveValue("Seite C", { timeout: 30_000 });
  await expect(second.locator(".frame-tabs")).toHaveCount(0);
  await search(second, "Tab-Set öffnen: Gestaltung");
  await expect(titles(second)).toHaveText(["Seite A", "Seite D", "Seite B"]);
  await other.close();

  // Delete, and back.
  await choose(page, "Löschen", "Gestaltung");
  await expect.poll(names).toEqual(["Entwicklung"]);
  await undo(page).click();
  await expect.poll(names).toEqual(["Entwicklung", "Gestaltung"]);
  expect(errors).toEqual([]);
});

test("phones have no tab sets", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's side of it.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const { a, command, workspaceId } = await setup(page);
  await command({ action: "tabSet.create", workspaceId, name: "Design", layout: { v: 1, focused: 0, frames: [{ active: 0, tabs: [{ stack: [`page=${a}`], index: 0 }] }] } });
  await page.goto(`/#page=${a}`);
  await expect(page.locator("textarea.page-title")).toHaveValue("Seite A", { timeout: 30_000 });
  await expect(sets(page)).toHaveCount(0);
  await expect(page.locator(".frame-tabs")).toHaveCount(0);
});
