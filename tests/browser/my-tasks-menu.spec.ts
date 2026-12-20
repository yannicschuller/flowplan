import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
// My tasks → the menu of a task (#882, modules/tasks/ui/my-task-menu.tsx): a right
// click on a row or card, Shift+F10 on a focused row, a long press on
// phones. A task in a document gets the editor's five states, "Verschieben
// nach …", "Öffnen" and "Aufgabe löschen" (with "Rückgängig"); a record its
// status options, "Verschieben nach …", "Öffnen" and "In den Papierkorb".
// Someone who only reads the page sees no item that changes anything.
import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";
import { chooseSource } from "./my-tasks-filters";
import { createdResult } from "../helpers/created-result";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
const mention = (user: { id: string; name: string }) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const taskPage = (user: { id: string; name: string }, tasks: [string, string | null][]) =>
  `<ul data-type="taskList">${tasks
    .map(([text, due]) => `<li data-type="taskItem" data-checked="false"${due ? ` data-due="${due}"` : ""}><p>${text} ${mention(user)}</p></li>`)
    .join("")}</ul>`;
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
const row = (page: Page, text: string) => page.locator(".my-tasks-group li", { hasText: text });
const menu = (page: Page) => page.locator(".my-task-menu");
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

test("A document task: states, keyboard, delete and undo", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the phone has its own test below");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (shots) await page.emulateMedia({ colorScheme: "dark" });
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const today = await localToday(page);
  const first = `Fenster bestellen ${stamp}`;
  const second = `Angebot vergleichen ${stamp}`;
  const created = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Umbau ${stamp}`,
    content: taskPage(boot.user, [
      [first, today],
      [second, today],
    ]),
    format: "html",
  });
  const pageId = createdResult(created).id;
  const html = async () => z.string().parse((await (await page.request.get(`/api/pages/${pageId}`)).json()).html);
  const serverTask = async (text: string) =>
    z.array(z.looseObject({ text: z.string(), status: z.string().optional() })).parse((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}&done=1`)).json()).tasks).find((t) =>
      t.text.startsWith(text),
    );

  await page.goto("/#tasks");
  await chooseSource(page, "Dokumente");
  await expect(row(page, first)).toBeVisible();

  // Right click: the editor's states, the current one ticked, and the rest.
  await row(page, first).locator(".my-task-text").click({ button: "right" });
  await expect(menu(page)).toBeVisible();
  const items = menu(page).getByRole("menuitemradio");
  await expect(items).toHaveText([/Offen/, /In Arbeit/, /Erledigt/, /Abgebrochen/, /Verschoben/]);
  await expect(menu(page).getByRole("menuitemradio", { name: /Offen/ })).toHaveAttribute("aria-checked", "true");
  await expect(menu(page).locator(".task-status-hint")).toContainText(/L: nächster Status/);
  await expect(menu(page).getByRole("menuitem", { name: "Verschieben nach …" })).toBeVisible();
  await expect(menu(page).getByRole("menuitem", { name: "Öffnen" })).toBeVisible();
  await expect(menu(page).getByRole("menuitem", { name: "Aufgabe löschen" })).toBeVisible();
  await expect(row(page, first)).toHaveAttribute("data-menu-open", "true");
  await shot(page, "menu-task-desktop-dark");

  // In progress: shown on the row, written into the page.
  await menu(page).getByRole("menuitemradio", { name: /In Arbeit/ }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(row(page, first).locator('.my-task-status[data-status="progress"]')).toHaveText(/In Arbeit/);
  await expect.poll(html).toMatch(/data-status="progress"/);
  await expect.poll(async () => (await serverTask(first))?.status).toBe("progress");

  // Deferred.
  await row(page, first).locator(".my-task-text").click({ button: "right" });
  await expect(menu(page).getByRole("menuitemradio", { name: /In Arbeit/ })).toHaveAttribute("aria-checked", "true");
  await menu(page).getByRole("menuitemradio", { name: /Verschoben/ }).click();
  await expect(row(page, first).locator('.my-task-status[data-status="deferred"]')).toHaveText(/Verschoben/);
  await expect.poll(async () => (await serverTask(first))?.status).toBe("deferred");

  // From the keyboard: Shift+F10 on the focused row, "Abgebrochen" closes it.
  // (The mouse out of the way: an item under it takes the focus.)
  await page.mouse.move(1, 1);
  await row(page, first).getByRole("checkbox").focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeVisible();
  // The current state takes the focus; one up is "Abgebrochen".
  await expect(menu(page).getByRole("menuitemradio", { name: /Verschoben/ })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu(page).getByRole("menuitemradio", { name: /Abgebrochen/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await serverTask(first))?.status).toBe("cancelled");
  await expect(row(page, first)).toHaveCount(0);
  await expect.poll(html).toMatch(/data-status="cancelled"/);

  // Delete, and "Rückgängig" puts it back.
  await row(page, second).locator(".my-task-text").click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "Aufgabe löschen" }).click();
  await expect(row(page, second)).toHaveCount(0);
  await expect.poll(html).not.toContain(second);
  const toast = page.locator(".toast", { hasText: "gelöscht" });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect(row(page, second)).toBeVisible();
  await expect.poll(html).toContain(second);
  expect(errors).toEqual([]);
});

test("A record: its status, moving on the board, the trash and undo", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the phone has its own test below");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (shots) await page.emulateMedia({ colorScheme: "dark" });
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const today = await localToday(page);
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Bauteile ${stamp}` })).id;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: schema.views,
  });
  const title = `Türen prüfen ${stamp}`;
  const rowId = createdResult(await command({ action: "row.create", pageId: db, cells: { title, status: "Offen", who: boot.user.id, due: today } })).id;
  const cells = async () => {
    const data = await (await page.request.get(`/api/pages/${db}`)).json();
    return z.array(z.looseObject({ id: z.string(), cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows).find((x) => x.id === rowId)?.cells ?? null;
  };

  await page.goto("/#tasks");
  await chooseSource(page, "Datenbanken");
  const record = page.locator(".my-tasks-group li.my-record", { hasText: title });
  await expect(record).toBeVisible();
  await record.locator(".my-record-title").click({ button: "right" });
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole("menuitemradio")).toHaveText(["Offen", "In Arbeit", "Erledigt"]);
  await expect(menu(page).getByRole("menuitemradio", { name: "Offen" })).toHaveAttribute("aria-checked", "true");
  await expect(menu(page).getByRole("menuitem", { name: "In den Papierkorb" })).toBeVisible();
  await shot(page, "menu-record-desktop-dark");
  await menu(page).getByRole("menuitemradio", { name: "In Arbeit" }).click();
  await expect(record.locator(".my-record-status")).toHaveText("In Arbeit");
  await expect.poll(async () => (await cells())?.status).toBe("In Arbeit");

  // On the board: the menu of a card, "Verschieben nach …" as its submenu.
  await page.locator(".my-tasks-layout label", { hasText: "Board" }).click();
  const card = page.locator(".my-task-card", { hasText: title });
  await expect(card).toBeVisible();
  await card.locator(".my-task-card-source").click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "Verschieben nach …" }).click();
  await page.getByRole("menu", { name: "Verschieben nach" }).getByRole("menuitem", { name: "Kein Datum" }).click();
  await expect.poll(async () => (await cells())?.due || null).toBe(null);
  await expect(page.locator('.my-tasks-column[data-column="Ohne Datum"] .my-task-card', { hasText: title })).toBeVisible();

  // Into the trash, and back.
  await card.locator(".my-task-card-source").click({ button: "right" });
  await menu(page).getByRole("menuitem", { name: "In den Papierkorb" }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(cells).toBe(null);
  const toast = page.locator(".toast", { hasText: "in den Papierkorb gelegt" });
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect(card).toBeVisible();
  await expect.poll(async () => (await cells())?.status).toBe("In Arbeit");
  await page.locator(".my-tasks-layout label", { hasText: "Liste" }).click();
  expect(errors).toEqual([]);
});

test("Someone who only reads the page sees no item that changes it", async ({ page, browser }, info) => {
  test.skip(info.project.name !== "desktop", "once is enough");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "needs the server's data directory");
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const area = await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Lesen ${stamp}`, private: false });
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Lea Leserin", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "viewer");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600000);
  db.close();
  const text = `Plan lesen ${stamp}`;
  await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: area.id,
    title: `Leseplan ${stamp}`,
    content: taskPage({ id: uid, name: "Lea Leserin" }, [[text, await localToday(page)]]),
    format: "html",
  });
  const context = await browser.newContext({ viewport: page.viewportSize(), locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const reader = await context.newPage();
  const errors: string[] = [];
  reader.on("pageerror", (e) => errors.push(e.message));
  await reader.goto("/#tasks");
  await expect(row(reader, text)).toBeVisible();
  await row(reader, text).locator(".my-task-text").click({ button: "right" });
  await expect(menu(reader)).toBeVisible();
  // Nothing that changes the page: the own reminder (#973) and "Auswählen"
  // (#971 – the selection's actions skip what the person may not change)
  // touch only the reader's own things.
  await expect(menu(reader).getByRole("menuitem")).toHaveText(["Erinnerung", "Auswählen", "Öffnen"]);
  await expect(menu(reader).getByRole("menuitemradio")).toHaveCount(0);
  // Nor does the row offer to move it.
  await reader.keyboard.press("Escape");
  await expect(row(reader, text).getByRole("button", { name: /verschieben nach/ })).toHaveCount(0);
  await context.close();
  expect(errors).toEqual([]);
});

test("Phones: a long press opens the menu as the sheet, with fingers' targets", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "a touch screen");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const text = `Fliesen zählen ${stamp}`;
  const created = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Bad ${stamp}`,
    content: taskPage(boot.user, [[text, await localToday(page)]]),
    format: "html",
  });
  const html = async () => z.string().parse((await (await page.request.get(`/api/pages/${created.id}`)).json()).html);
  await page.goto("/#tasks");
  await chooseSource(page, "Dokumente");
  const target = row(page, text).locator(".my-task-text");
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const point = { x: Math.round(box.x + 20), y: Math.round(box.y + box.height / 2) };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await expect(menu(page)).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  // Lifting the finger chose nothing and opened nothing.
  await expect(menu(page)).toBeVisible();
  await expect(page).toHaveURL(/#tasks/);
  // The one sheet of menus on phones (#1354, modules/ui/ui/menu-sheet.tsx):
  // across the screen on its bottom edge, with the grab handle.
  await expect(menu(page)).toHaveClass(/menu-sheet/);
  await menu(page).evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  const menuBox = (await menu(page).boundingBox())!;
  expect(Math.round(menuBox.y + menuBox.height)).toBe(page.viewportSize()!.height);
  await expect(menu(page).locator(":scope > .sheet-handle")).toBeVisible();
  for (const item of await menu(page).locator(".dropdown-item").all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await shot(page, "menu-task-phone");
  // Settled (it fades in) before the finger comes back.
  await expect(menu(page)).toHaveCSS("opacity", "1");
  await menu(page).getByRole("menuitemradio", { name: /In Arbeit/ }).tap();
  await expect(menu(page)).toHaveCount(0);
  await expect.poll(html).toMatch(/data-status="progress"/);
  await expect(row(page, text).locator('.my-task-status[data-status="progress"]')).toBeVisible({ timeout: 10_000 });

  // A record: its status options, the trash.
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Material ${stamp}` })).id;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: schema.views,
  });
  const title = `Kleber kaufen ${stamp}`;
  await command({ action: "row.create", pageId: db, cells: { title, status: "Offen", who: boot.user.id, due: await localToday(page) } });
  await page.reload();
  await chooseSource(page, "Datenbanken");
  const record = page.locator(".my-tasks-group li.my-record", { hasText: title }).locator(".my-record-db");
  await expect(record).toBeVisible();
  await record.scrollIntoViewIfNeeded();
  const at = (await record.boundingBox())!;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(at.x + 10), y: Math.round(at.y + at.height / 2) }] });
  await expect(menu(page)).toBeVisible();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(menu(page).getByRole("menuitemradio")).toHaveText(["Offen", "In Arbeit", "Erledigt"]);
  await expect(menu(page).getByRole("menuitem", { name: "In den Papierkorb" })).toBeVisible();
  await shot(page, "menu-record-phone");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
