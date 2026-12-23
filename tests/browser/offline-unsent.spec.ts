import { test, expect, type Page } from "@playwright/test";
import * as Y from "yjs";

// Issue #1561: text written without a connection stayed on the device until
// its page was opened again. Now it is sent as soon as the instance answers,
// with the page closed and after a reload too; until then the top bar shows
// "Nicht gesendet". Unit tests: tests/unsent.test.ts.
test.use({ actionTimeout: 20_000 });
const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const note = (page: Page) => page.locator(".topbar .unsent-note-button");

async function start(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin: origin() }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (name: string): Promise<string> =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: name, kind: "document" })).id;
  const id = await create(title);
  const html = async () => ((await (await page.request.get(`/api/pages/${id}`)).json()) as { html: string }).html;
  return { command, id, html };
}
async function open(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  return editor;
}
const leave = async (page: Page) => {
  await page.evaluate(() => (location.hash = "trash"));
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toHaveCount(0);
};
// The server is away for everything that writes (the page itself loads).
const away = async (page: Page) => {
  const handler = (route: import("@playwright/test").Route) => (/\.sync"/.test(route.request().postData() || "") ? route.abort() : route.fallback());
  await page.route("**/api/command", handler);
  return () => page.unroute("**/api/command", handler);
};

test("offline text of a closed page is sent once the connection is back, once (#1561)", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const { id, html } = await start(page, `Unterwegs ${info.project.name} ${Date.now()}`);
  await page.goto("/#trash"); // Its view's code is loaded.
  await expect(page.getByRole("heading", { name: "Papierkorb", level: 1 })).toBeVisible({ timeout: 30_000 });
  const editor = await open(page, id);
  await context.setOffline(true);
  await editor.click();
  await page.keyboard.type("Im Zug geschrieben.");
  await leave(page);
  await expect(note(page)).toHaveAccessibleName("Änderungen auf 1 Seite nicht gesendet", { timeout: 20_000 });
  await note(page).click();
  const dialog = page.getByRole("dialog", { name: "Nicht gesendet" });
  await expect(dialog).toContainText("Unterwegs");
  await expect(dialog).toContainText("sobald die Verbindung zurück ist");
  await page.keyboard.press("Escape");
  await context.setOffline(false);
  await expect.poll(html, { timeout: 40_000 }).toContain("Im Zug geschrieben.");
  await expect(note(page)).toHaveCount(0, { timeout: 15_000 });
  // Opened again: once, not twice.
  await page.evaluate((pageId) => (location.hash = `page=${pageId}`), id);
  await expect(editor).toHaveText("Im Zug geschrieben.", { timeout: 20_000 });
  await page.waitForTimeout(3000);
  expect((await html()).split("Im Zug geschrieben.").length).toBe(2);
});

test("after a reload the text is sent without opening the page (#1561)", async ({ page }, info) => {
  test.setTimeout(150_000);
  const { id, html } = await start(page, `Neustart ${info.project.name} ${Date.now()}`);
  const editor = await open(page, id);
  const back = await away(page);
  await editor.click();
  await page.keyboard.type("Vor dem Neustart.");
  await leave(page);
  await page.waitForTimeout(500); // Written to the device.
  await page.reload();
  await expect(note(page)).toBeVisible({ timeout: 40_000 });
  expect(await html()).not.toContain("Vor dem Neustart.");
  await back();
  await expect.poll(html, { timeout: 40_000 }).toContain("Vor dem Neustart.");
  await expect(note(page)).toHaveCount(0, { timeout: 15_000 });
});

test("a page deleted meanwhile: the text stays on the device with the reason, and goes once restored (#1561)", async ({ page }, info) => {
  test.setTimeout(150_000);
  const { id, command, html } = await start(page, `Gelöscht ${info.project.name} ${Date.now()}`);
  const editor = await open(page, id);
  const back = await away(page);
  await editor.click();
  await page.keyboard.type("Nur hier.");
  await leave(page);
  await command({ action: "page.delete", pageId: id });
  await back();
  await expect(note(page)).toBeVisible({ timeout: 40_000 });
  await note(page).click();
  const dialog = page.getByRole("dialog", { name: "Nicht gesendet" });
  await expect(dialog).toContainText("Die Seite wurde gelöscht", { timeout: 40_000 });
  await expect(dialog.getByRole("button", { name: "Text kopieren" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Verwerfen" })).toBeVisible();
  await command({ action: "page.restore", pageId: id });
  await dialog.getByRole("button", { name: "Jetzt senden" }).click();
  await expect(dialog).toContainText("Alle Änderungen sind gesendet.", { timeout: 20_000 });
  expect(await html()).toContain("Nur hier.");
});

test("text kept by another account is refused, not saved under this one's name (#1561)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A request, the same everywhere.");
  const { id } = await start(page, `Konto ${Date.now()}`);
  const headers = { origin: origin(), "X-Flowplan-Account": "someone-else" };
  const sync = await page.request.post("/api/command", { headers, data: { action: "document.sync", pageId: id, generation: "1", update: "" } });
  expect([sync.status(), (await sync.json()).code]).toEqual([409, "account_changed"]);
  const ink = await page.request.post(`/api/pages/${id}/ink?surface=x`, { headers, data: { base: 0, doc: {} } });
  expect([ink.status(), (await ink.json()).code]).toEqual([409, "account_changed"]);
});

test("a whiteboard changed without the server: sent after a reload with the board closed (#1561)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The selection by pointer is the desktop's; the storage is the same.");
  test.setTimeout(150_000);
  const { command } = await start(page, `Neben dem Board ${Date.now()}`);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Board ${Date.now()}`, kind: "whiteboard" });
  const read = async () => {
    const { whiteboard } = await (await page.request.get(`/api/pages/${id}`)).json();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
    return { doc, generation: whiteboard.generation as string };
  };
  const { doc, generation } = await read();
  doc.getMap("items").set("note-1", new Y.Map(Object.entries({ type: "sticky", x: 60, y: 60, w: 160, h: 160, z: 1, text: "Weg damit" })));
  await command({ action: "whiteboard.sync", pageId: id, generation, update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") });
  await page.goto(`/#page=${id}`);
  const sticky = page.locator(".whiteboard .wb-sticky", { hasText: "Weg damit" });
  await expect(sticky).toBeVisible({ timeout: 30_000 });
  // Only changes are held back: the board's own checks carry no update.
  const handler = (route: import("@playwright/test").Route) => (/"update"/.test(route.request().postData() || "") ? route.abort() : route.fallback());
  await page.route("**/api/command", handler);
  await sticky.click();
  await page.keyboard.press("Delete");
  await expect(sticky).toHaveCount(0);
  await page.waitForTimeout(2500); // The save fails, the device keeps the change.
  await page.evaluate(() => (location.hash = "trash"));
  await expect(page.locator(".whiteboard")).toHaveCount(0);
  await page.reload();
  await expect(note(page)).toBeVisible({ timeout: 40_000 });
  expect((await read()).doc.getMap("items").has("note-1")).toBe(true);
  await page.unroute("**/api/command", handler);
  await expect.poll(async () => (await read()).doc.getMap("items").has("note-1"), { timeout: 40_000 }).toBe(false);
  await expect(note(page)).toHaveCount(0, { timeout: 15_000 });
});
