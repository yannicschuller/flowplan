import { test, expect, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { leaveMenuLevel } from "./page-top-bar";

// The order of pages in the sidebar's tree without dragging (#2033): "Nach
// oben"/"Nach unten" in the page's menu, under "Mehr", and
// Alt + ↑/↓ on the focused page.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// A workspace with the space Garten and the pages Anna, Bert and Carl, a
// favourite (Bert); someone who may write in it and someone who may only read.
// `more`: that many further pages below them.
function seed(more = 0) {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `pageorder:${uid}`, name, `${uid}@example.test`, Date.now());
    d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
    return { uid, token };
  };
  const owner = person("Olga Ordnung"),
    viewer = person("Vera Viewer");
  const wid = randomUUID(),
    sid = randomUUID();
  d.prepare("INSERT INTO workspaces(id,name,created_by) VALUES(?,?,?)").run(wid, "Seitenordnung", owner.uid);
  d.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)").run(wid, owner.uid, "owner");
  d.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)").run(wid, viewer.uid, "viewer");
  d.prepare("INSERT INTO spaces(id,workspace_id,name,owner_id,visibility) VALUES(?,?,?,?,?)").run(sid, wid, "Garten", owner.uid, "team");
  for (const [i, title] of ["Anna", "Bert", "Carl", ...Array.from({ length: more }, (_, n) => `Beet ${n + 1}`)].entries()) {
    const pid = randomUUID();
    d.prepare("INSERT INTO pages(id,workspace_id,space_id,title,created_by,position) VALUES(?,?,?,?,?,?)").run(pid, wid, sid, title, owner.uid, i);
    d.prepare("INSERT INTO documents(page_id,html) VALUES(?,?)").run(pid, "<p></p>");
    if (title === "Bert") d.prepare("INSERT INTO favorites(user_id,page_id) VALUES(?,?)").run(owner.uid, pid);
  }
  d.close();
  const stored = () => {
    const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
    const list = db.prepare("SELECT title FROM pages WHERE space_id=? ORDER BY position").all(sid).map((r) => String(r.title));
    db.close();
    return list;
  };
  return { owner, viewer, stored };
}
async function signIn(page: Page, token: string) {
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
}
// The tree comes from the server: a key pressed before the app has hydrated
// only scrolls it.
async function hydrated(page: Page) {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
}
const row = (page: Page, title: string) => page.locator(".sidebar .page-nav").filter({ hasText: title });
const titles = (page: Page) => page.locator(".sidebar .page-nav .page-nav-label").allTextContents();
const said = (page: Page, text: string) => expect(page.locator("[aria-live='polite']").filter({ hasText: text })).toHaveCount(1);

test("pages change places by their menu and with Alt + arrow, the focus stays on the page", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "The menu by right click and the keyboard.");
  const { owner, viewer, stored } = seed();
  await signIn(page, owner.token);
  await page.goto("/#home");
  await hydrated(page);
  await expect.poll(() => titles(page)).toEqual(["Anna", "Bert", "Carl"]);

  // First under "Mehr"; the first page has nowhere further up.
  await row(page, "Anna").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Aktionen für Anna" });
  await expect(menu.getByRole("menuitem", { name: "Verschieben …", exact: true })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Mehr", exact: true }).click();
  const more = page.getByRole("menu", { name: "Mehr", exact: true });
  await expect(more.getByRole("menuitem", { name: "Nach unten", exact: true })).toBeVisible();
  const entries = (await more.getByRole("menuitem").allTextContents()).map((x) => x.trim());
  expect(entries.slice(0, 2)).toEqual(["Nach oben", "Nach unten"]);
  await expect(more.getByRole("menuitem", { name: "Nach oben", exact: true })).toHaveAttribute("aria-disabled", "true");
  await more.getByRole("menuitem", { name: "Nach unten", exact: true }).click();
  await expect.poll(() => titles(page)).toEqual(["Bert", "Anna", "Carl"]);
  await said(page, "„Anna“ ist jetzt an Position 2 von 3.");
  await expect(row(page, "Anna")).toBeFocused();
  await expect.poll(stored).toEqual(["Bert", "Anna", "Carl"]);

  // Alt + ↓ from there, to the end and no further.
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => titles(page)).toEqual(["Bert", "Carl", "Anna"]);
  await said(page, "„Anna“ ist jetzt an Position 3 von 3.");
  await expect(row(page, "Anna")).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(row(page, "Anna")).toBeFocused();
  await expect.poll(stored).toEqual(["Bert", "Carl", "Anna"]);
  // Without Alt the arrows only move the focus, as before.
  await page.keyboard.press("ArrowUp");
  await expect(row(page, "Carl")).toBeFocused();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => titles(page)).toEqual(["Carl", "Bert", "Anna"]);
  await expect.poll(stored).toEqual(["Carl", "Bert", "Anna"]);

  // A favourite's menu is about the list of favourites: no order of pages there.
  await page.locator("#favorites-list .favorite-nav").filter({ hasText: "Bert" }).click({ button: "right" });
  const favourite = page.getByRole("menu", { name: "Aktionen für Bert" });
  await expect(favourite.getByRole("menuitem", { name: "Verschieben …", exact: true })).toBeVisible();
  await favourite.getByRole("menuitem", { name: "Mehr", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Unterseite hinzufügen …", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Nach oben", exact: true })).toHaveCount(0);
  // Opened with the mouse, too: Escape closes the level alone first.
  await leaveMenuLevel(page);

  // Who may only read moves nothing.
  await page.context().clearCookies();
  await signIn(page, viewer.token);
  await page.reload();
  await hydrated(page);
  await expect.poll(() => titles(page)).toEqual(["Carl", "Bert", "Anna"]);
  await row(page, "Bert").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await row(page, "Bert").click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Aktionen für Bert" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Nach oben", exact: true })).toHaveCount(0);
  expect(stored()).toEqual(["Carl", "Bert", "Anna"]);
});

test("a level of the menu that Escape closed right after the click stays closed", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "On phones the levels are in one sheet.");
  const { owner } = seed();
  await signIn(page, owner.token);
  await page.goto("/#home");
  await hydrated(page);
  await row(page, "Bert").click({ button: "right" });
  const entry = page.getByRole("menuitem", { name: "Mehr", exact: true });
  await expect(entry).toBeVisible();
  // In the page, as soon as the level is there: pointing at its entry opens it
  // after 100 ms as well, and that came after the Escape.
  await page.evaluate(() => {
    const menus = () => document.querySelectorAll("[role='menu']").length;
    document.addEventListener("click", () => {
      const look = () => {
        if (menus() < 2) return void requestAnimationFrame(look);
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        setTimeout(() => (document.body.dataset.menusAfter = String(menus())), 600);
      };
      look();
    }, { once: true });
  });
  await entry.click();
  await expect(page.locator("body")).toHaveAttribute("data-menus-after", "1");
  await expect(entry).toBeFocused();
  // Pointing at it again opens it again.
  await page.mouse.move(0, 0);
  await entry.hover();
  await expect(page.getByRole("menu")).toHaveCount(2);
});

test("a page moved past the visible part of the tree stays in view", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop" || !process.env.FLOWPLAN_DATA_DIR, "The keyboard.");
  const { owner, stored } = seed(24);
  await signIn(page, owner.token);
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto("/#home");
  await hydrated(page);
  await expect.poll(async () => (await titles(page)).length).toBe(27);
  await expect(row(page, "Beet 24")).not.toBeInViewport();
  await row(page, "Anna").focus();
  for (let i = 1; i < 27; i++) {
    await page.keyboard.press("Alt+ArrowDown");
    await expect.poll(() => stored().indexOf("Anna")).toBe(i);
  }
  await expect(row(page, "Anna")).toBeFocused();
  await expect(row(page, "Anna")).toBeInViewport({ ratio: 1 });
});

test("on phones the entries are under \"Mehr …\"", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile" || !process.env.FLOWPLAN_DATA_DIR, "The menu as a sheet.");
  const { owner, stored } = seed();
  await signIn(page, owner.token);
  await page.goto("/#home");
  await hydrated(page);
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
  await row(page, "Carl").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Aktionen für Carl" });
  await expect(menu.getByRole("menuitem", { name: "Verschieben …", exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Nach oben", exact: true })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Mehr …" }).click();
  const up = page.getByRole("menuitem", { name: "Nach oben", exact: true });
  await expect(page.getByRole("menuitem", { name: "Nach unten", exact: true })).toHaveAttribute("aria-disabled", "true");
  expect((await up.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await up.click();
  await expect.poll(() => titles(page)).toEqual(["Anna", "Carl", "Bert"]);
  await expect.poll(stored).toEqual(["Anna", "Carl", "Bert"]);
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
});
