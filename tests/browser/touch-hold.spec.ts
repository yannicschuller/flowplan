import { test, expect, type Locator, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { onPhone } from "./phone-record";

// Long press where a right click was the only way (components/long-press.ts):
// the tabs and groups of a frame on a tablet, the pages of an overview. And
// chat text typed but not sent, kept on the device (lib/chat-drafts.ts).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

const open = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
function person(name: string) {
  const db = open();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `touch-hold:${uid}`, name, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
  db.close();
  return { uid, token };
}
const signIn = (page: Page, token: string) => page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
async function setup(page: Page) {
  const me = person("Hanna Halten");
  await signIn(page, me.token);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.create", name: "Halten" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { me, command, workspaceId: boot.workspace.id as string, spaceId: boot.spaces[0].id as string };
}
// A finger on the middle of an element, moved by `dx` and lifted after `ms`.
async function finger(page: Page, target: Locator, { ms = 750, dx = 0, during }: { ms?: number; dx?: number; during?: () => Promise<void> } = {}) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const at = { x: box.x + Math.min(box.width / 2, 60), y: box.y + box.height / 2, id: 1 };
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: (typeof at)[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  await send("touchStart", [at]);
  for (let i = 1; dx && i <= 6; i++) await send("touchMove", [{ ...at, x: at.x + (dx * i) / 6 }]);
  await page.waitForTimeout(ms);
  await during?.();
  await send("touchEnd", []);
  await cdp.detach();
}

test("a finger held on a tab or a group opens its menu", async ({ page }) => {
  test.skip(!onPhone(page) || !process.env.FLOWPLAN_DATA_DIR, "By touch, with the server's data.");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1180, height: 820 });
  const { command, workspaceId, spaceId } = await setup(page);
  const create = async (title: string) => (await command({ action: "page.create", workspaceId, spaceId, title, kind: "document" })).id as string;
  const a = await create("Seite A"),
    b = await create("Seite B");
  await page.goto(`/#page=${a}`);
  const inTree = page.locator(`.page-nav[data-page-id="${b}"] .page-nav-title`).first();
  await expect(inTree).toBeVisible({ timeout: LOAD });
  await inTree.click({ modifiers: ["ControlOrMeta"] });
  const tabs = page.locator('.frame-tabs[data-tab-frame="0"]').getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");

  // A finger that moves is no press.
  await finger(page, tabs.nth(0), { dx: 30 });
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Held: the menu, still there after the lift, and no other tab.
  const menu = page.getByRole("menu", { name: "Aktionen für den Tab Seite A" });
  await finger(page, tabs.nth(0), { during: () => expect(menu).toBeVisible() });
  await page.waitForTimeout(400);
  await expect(menu).toBeVisible();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await menu.getByRole("menuitem", { name: "Zu neuer Gruppe hinzufügen" }).tap();
  await page.getByLabel("Name der Gruppe").fill("Plan");
  await page.getByLabel("Name der Gruppe").press("Enter");

  // The group's label: its menu, and it does not fold.
  const label = page.locator(".frame-tab-group");
  await expect(label).toHaveAttribute("aria-expanded", "true");
  await finger(page, label);
  const groupMenu = page.getByRole("menu").filter({ hasText: "Gruppierung aufheben" });
  await expect(groupMenu).toBeVisible();
  await expect(label).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(groupMenu).toHaveCount(0);
  // A tap still does what it did.
  await tabs.nth(0).tap();
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
});

test("a finger held on a space's heading opens its menu, without folding it", async ({ page }) => {
  test.skip(!onPhone(page) || !process.env.FLOWPLAN_DATA_DIR, "By touch, with the server's data.");
  const { spaceId } = await setup(page);
  await page.goto("/#home");
  await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü|Navigation/ }).first().tap();
  const heading = page.locator(`.nav-section[data-space-id="${spaceId}"] .space-toggle`);
  await expect(heading).toBeInViewport({ timeout: LOAD });
  const folded = await heading.getAttribute("aria-expanded");
  await finger(page, heading);
  const menu = page.getByRole("menu", { name: /^Aktionen für / });
  await expect(menu.getByRole("menuitem", { name: "Bereichseinstellungen …", exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "In den Papierkorb …", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(heading).toHaveAttribute("aria-expanded", folded!);
});

test("a finger held on a page of an overview offers the ways to open it, back closes them", async ({ page }) => {
  test.skip(!onPhone(page) || !process.env.FLOWPLAN_DATA_DIR, "By touch, with the server's data.");
  test.setTimeout(90_000);
  const { command, workspaceId, spaceId } = await setup(page);
  const sub = (await command({ action: "space.create", workspaceId, name: "Handbuch", parentId: spaceId })).id as string;
  const id = (await command({ action: "page.create", workspaceId, spaceId: sub, title: "Anreise", kind: "document" })).id as string;
  await page.goto(`/#space/${sub}`);
  const entry = page.locator(`[data-open-page="${id}"]`).first();
  await expect(entry).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(1_000);
  await finger(page, entry);
  const full = page.getByText("Ganz öffnen", { exact: true });
  await expect(full).toBeVisible();
  await page.waitForTimeout(400);
  await expect(full).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#space/${sub}`));
  await page.goBack();
  await expect(full).toHaveCount(0);
  await expect(entry).toBeVisible();
  await entry.tap();
  await expect(page.getByLabel("Seitentitel", { exact: true })).toHaveValue("Anreise", { timeout: LOAD });
});

test("chat text not sent yet survives the end of the app, for this account and until it is sent", async ({ page }) => {
  test.skip(!onPhone(page) || !process.env.FLOWPLAN_DATA_DIR, "Phones, with the server's data.");
  test.setTimeout(180_000);
  const { me, command, workspaceId, spaceId } = await setup(page);
  await command({ action: "workspace.modules", workspaceId, turnOn: ["chat"] });
  // Reading the list makes the space's "Allgemein".
  expect((await page.request.get(`/api/chat/channels?workspace=${workspaceId}`)).ok()).toBe(true);
  const db = open();
  const channel = (db.prepare("SELECT id FROM chat_channels WHERE space_id=? AND general=1").get(spaceId) as { id: string }).id;
  expect(channel).toBeTruthy();
  const context = page.context();
  const field = (p: Page) => p.getByRole("textbox", { name: "Nachricht an #Allgemein" });
  // A new tab of the same browser: what the system ended starts anew.
  const chat = async () => {
    const next = await context.newPage();
    await next.goto(`/#workspace=${workspaceId}`);
    await expect(next.locator(".mobile-tab-bar")).toBeVisible({ timeout: LOAD });
    await expect(next).not.toHaveURL(/#workspace=/, { timeout: LOAD });
    await next.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    await next.evaluate((id) => void (location.hash = `chat/${id}`), channel);
    return next;
  };
  const start = async () => {
    const next = await chat();
    await expect(field(next)).toBeEnabled({ timeout: LOAD });
    await next.waitForTimeout(1_500);
    return next;
  };
  const stored = (p: Page) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("flowplan-chat-draft:")).length);

  let app = await start();
  await field(app).fill("Bin gleich da");
  await expect.poll(() => stored(app)).toBe(1);
  await app.close();

  app = await start();
  await expect(field(app)).toHaveValue("Bin gleich da");
  // Gone from the device before the server answered: ended now, it does not come back.
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await app.route("**/api/command", async (route) => {
    if (route.request().postData()?.includes("chat.send")) await held;
    await route.continue().catch(() => {});
  });
  await app.getByRole("button", { name: "Senden", exact: true }).tap();
  await expect.poll(() => stored(app)).toBe(0);
  answer();
  await expect(app.locator("[data-chat-message]").filter({ hasText: "Bin gleich da" })).toBeVisible();
  await expect(field(app)).toHaveValue("");
  await app.close();
  app = await start();
  await expect(field(app)).toHaveValue("");

  // Another account on this device sees nothing of it.
  await field(app).fill("Nur für mich");
  await expect.poll(() => stored(app)).toBe(1);
  await app.close();
  const other = person("Otto Anders");
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspaceId, other.uid, "editor");
  await signIn(page, other.token);
  app = await start();
  await expect(field(app)).toHaveValue("");
  await app.close();
  await signIn(page, me.token);
  app = await start();
  await expect(field(app)).toHaveValue("Nur für mich");
  await app.close();

  // The space is encrypted: nothing is shown, and what was there goes.
  db.prepare("UPDATE spaces SET encrypted=1 WHERE id=?").run(spaceId);
  db.close();
  app = await chat();
  await expect(app.locator(".chat-composer textarea")).toBeAttached({ timeout: LOAD });
  await expect.poll(() => stored(app), { timeout: 15_000 }).toBe(0);
  await expect(app.locator(".chat-composer textarea")).toHaveValue("");
});
