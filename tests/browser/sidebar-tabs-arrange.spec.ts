import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// #1082, the tabs arranged by the person: the tab row's menu switches to
// the stacked sidebar and a section heading's menu back; it shows and hides
// tabs (the extra Aufgaben and Favoriten too; the last one stays) and moves
// them, as do dragging and Alt + ← / →; all of it is kept for the person
// (bootstrap, reload) and Alt + 1 … follow the order. The Calendar tab shows
// a dot while a meeting begins within 15 minutes, the Chat tab a mention
// dot for an unread @mention. On a phone a sideways swipe on the tab strip
// shows the neighbouring tab; a swipe to the left in the list closes the
// drawer as always.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
let restore: (() => Promise<void>) | null = null;
test.afterEach(async ({ page }) => {
  await restore?.();
  restore = null;
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
  await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "profile.sidebarTabLayout", sidebarTabLayout: { order: ["pages", "chat", "calendar", "mail", "tasks", "favorites"], hidden: ["tasks", "favorites"] } },
  });
});

async function setUp(page: Page, modules: string[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id as string, modules);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  return boot as { workspace: { id: string }; user: { id: string }; spaces: { id: string; name: string; visibility: string; library?: unknown; deleted_at?: string | null }[] };
}
const tabNames = async (page: Page) =>
  page
    .locator("aside.sidebar [role=tablist] [role=tab]")
    .evaluateAll((tabs) => tabs.map((t) => (t as HTMLElement).dataset.sidebarTab));
const savedLayout = async (page: Page) => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabLayout;

test("sidebar tabs: menu to stacked and back, show and hide, reorder, kept, Alt + n in order", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Arranging with the mouse and keys; the phone has its own test below.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setUp(page, ["chat"]);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const tablist = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => tablist.getByRole("tab", { name });
  await expect(tablist.getByRole("tab")).toHaveCount(3);
  const menu = page.getByRole("menu", { name: "Tabs der Seitenleiste" });

  // Right click on the row: "Alles untereinander anzeigen" – the stacked sidebar.
  await tab(/^Chat/).click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemcheckbox", { name: "Seiten" })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitemcheckbox", { name: "Aufgaben" })).toHaveAttribute("aria-checked", "false");
  await menu.getByRole("menuitem", { name: "Alles untereinander anzeigen" }).click();
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
  await expect(sidebar.locator("[data-chat-nav]")).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabs).toBe(false);

  // A section heading of the stacked sidebar: "Als Tabs anzeigen".
  await sidebar.locator("[data-chat-nav] .ui-section-header").click({ button: "right" });
  await page.getByRole("menu", { name: "Seitenleiste" }).getByRole("menuitem", { name: "Als Tabs anzeigen" }).click();
  await expect(tablist.getByRole("tab")).toHaveCount(3);
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabs).toBe(true);

  // The keyboard opens the same menu (Shift+F10 on a tab); show Aufgaben
  // and Favoriten, hide Kalender – the menu stays open for more boxes.
  await tab(/^Seiten/).focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitemcheckbox", { name: "Aufgaben" }).click();
  await menu.getByRole("menuitemcheckbox", { name: "Favoriten" }).click();
  await menu.getByRole("menuitemcheckbox", { name: "Kalender" }).click();
  await expect(menu.getByRole("menuitemcheckbox", { name: "Kalender" })).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect.poll(() => tabNames(page)).toEqual(["pages", "chat", "tasks", "favorites"]);
  // The favourites moved to their own tab; Aufgaben shows My tasks' list.
  await tab(/^Aufgaben/).click();
  await expect(sidebar.locator("#sidebar-panel-tasks .my-tasks-compact")).toBeVisible({ timeout: 30_000 });
  await tab(/^Favoriten/).click();
  await expect(sidebar.locator("#sidebar-panel-favorites")).toBeVisible();
  await expect(sidebar.locator("#sidebar-panel-pages .favorites-section")).toHaveCount(0);

  // Hide all but one: the last box cannot be cleared.
  await tab(/^Favoriten/).click({ button: "right" });
  for (const name of ["Chat", "Aufgaben", "Favoriten"]) await menu.getByRole("menuitemcheckbox", { name }).click();
  await expect(menu.getByRole("menuitemcheckbox", { name: "Seiten" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect.poll(() => tabNames(page)).toEqual(["pages"]);
  // Back: Chat, Kalender, Aufgaben.
  await tab(/^Seiten/).click({ button: "right" });
  for (const name of ["Chat", "Kalender", "Aufgaben"]) await menu.getByRole("menuitemcheckbox", { name }).click();
  await page.keyboard.press("Escape");
  await expect.poll(() => tabNames(page)).toEqual(["pages", "chat", "calendar", "tasks"]);

  // Reorder: "Nach rechts" in the menu of Seiten, Alt + ← on Aufgaben, dragging Kalender to the front.
  await tab(/^Seiten/).click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Nach links" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Nach rechts" }).click();
  await expect.poll(() => tabNames(page)).toEqual(["chat", "pages", "calendar", "tasks"]);
  await tab(/^Aufgaben/).focus();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(() => tabNames(page)).toEqual(["chat", "pages", "tasks", "calendar"]);
  await expect(tab(/^Aufgaben/)).toBeFocused();
  const from = (await tab(/^Kalender/).boundingBox())!;
  const to = (await tab(/^Chat/).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => tabNames(page)).toEqual(["calendar", "chat", "pages", "tasks"]);
  await expect.poll(() => savedLayout(page)).toEqual({ order: ["calendar", "chat", "pages", "tasks", "mail", "favorites"], hidden: ["favorites"] });

  // Kept: after a reload the same row; Alt + 1 … follow it.
  await page.reload();
  await expect.poll(() => tabNames(page)).toEqual(["calendar", "chat", "pages", "tasks"]);
  await page.locator("main").first().click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press("Alt+Digit1");
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Digit3");
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Digit4");
  await expect(tab(/^Aufgaben/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(/^Aufgaben/)).toHaveAttribute("title", "Aufgaben (Alt + 4)");
  expect(errors).toEqual([]);
});

test("sidebar tabs: a dot for a meeting starting soon, a mention dot on Chat", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same row on phones.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Another member is made in the test server's database.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const boot = await setUp(page, ["chat", "scheduling"]);
  const wid = boot.workspace.id;
  await page.goto("/#home");
  const tablist = page.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => tablist.getByRole("tab", { name });
  await expect(tab(/^Kalender/)).toBeVisible();
  await expect(tab(/^Kalender/).locator("[data-sidebar-tab-meeting]")).toHaveCount(0);

  // A meeting in ten minutes: the dot comes with the next look at the list
  // (the window shown again).
  const pad = (n: number) => String(n).padStart(2, "0");
  const at = new Date(Date.now() + 10 * 60_000);
  const start = `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}T${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "scheduling.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Gleich", start, duration: 30, timeZone: "UTC", agenda: "" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.reload();
  await expect(tab(/^Kalender/).locator("[data-sidebar-tab-meeting=soon]")).toBeVisible({ timeout: 30_000 });
  await expect(tab(/^Kalender/)).toHaveAccessibleName(/Meeting beginnt bald/);

  // An @mention from someone else: the mention dot besides the count.
  const { DatabaseSync } = await import("node:sqlite");
  const { join } = await import("node:path");
  const { randomUUID, randomBytes, createHash } = await import("node:crypto");
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `tabs:${uid}`, "Mia Mention", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, uid, "editor");
  db.close();
  const dm = await page.request.post("/api/command", { headers: { origin }, data: { action: "chat.dm.open", workspaceId: wid, userIds: [uid] } });
  expect(dm.ok(), await dm.text()).toBe(true);
  const sent = await page.request.post("/api/command", {
    headers: { origin, cookie: `flowplan_session=${token}` },
    data: { action: "chat.send", channelId: (await dm.json()).id, messageId: randomUUID(), text: `Schau mal, <@${boot.user.id}>` },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  await expect(tab(/^Chat/).locator("[data-sidebar-tab-mention]")).toBeVisible({ timeout: 30_000 });
  await expect(tab(/^Chat/).locator("[data-sidebar-tab-badge]")).toBeVisible();
  await expect(tab(/^Chat/)).toHaveAccessibleName(/1 Erwähnung/);
  // Pages stays calm.
  await expect(tab(/^Seiten/).locator("[data-sidebar-tab-badge], [data-sidebar-tab-mention], [data-sidebar-tab-meeting]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("sidebar tabs on a phone: a sideways swipe on the tab strip shows the neighbouring tab, the list's closes the drawer", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Swiping is the phone's.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setUp(page, ["chat"]);
  await page.goto("/#home");
  const openDrawer = page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ });
  await openDrawer.click();
  const sidebar = page.locator("aside.sidebar");
  const strip = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => strip.getByRole("tab", { name });
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  const list = sidebar.locator(".sidebar-scroll");
  const drawerOpen = page.locator(".app-shell.nav-open");

  // A touch on `on` from (x0, y) to (x1, y + dy) in steps, as the finger
  // sends it; x0 and x1 are fractions of its width.
  const swipe = (on: typeof list, x0: number, x1: number, dy = 0) =>
    on.evaluate(
      (el, [x0, x1, dy]) => {
        const box = el.getBoundingClientRect();
        const y = box.top + Math.min(160, box.height / 2);
        const [a, b] = [box.left + box.width * x0, box.left + box.width * x1];
        const target = document.elementFromPoint(a, y) ?? el;
        const touch = (x: number, yy: number) => new Touch({ identifier: 1, target, clientX: x, clientY: yy });
        const send = (type: string, x: number, yy: number) => {
          const t = touch(x, yy);
          target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [t], changedTouches: [t] }));
        };
        send("touchstart", a, y);
        for (let i = 1; i <= 8; i++) send("touchmove", a + ((b - a) * i) / 8, y + (dy * i) / 8);
        send("touchend", b, y + dy);
      },
      [x0, x1, dy] as const,
    );
  // On the strip, to the left: Chat; again: Kalender; to the right: back to Chat.
  await swipe(strip, 0.8, 0.25);
  await expect(tab(/^Chat/)).toHaveAttribute("aria-selected", "true");
  await swipe(strip, 0.8, 0.25);
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");
  await swipe(strip, 0.25, 0.8);
  await expect(tab(/^Chat/)).toHaveAttribute("aria-selected", "true");
  // Back to Seiten; before the first tab nothing changes, and the drawer stays.
  await swipe(strip, 0.25, 0.8);
  await swipe(strip, 0.25, 0.8);
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  await expect(drawerOpen).toHaveCount(1);
  // Up and down (a little sideways) in the list scrolls: no new tab, the drawer stays.
  await swipe(list, 0.6, 0.5, 200);
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  await expect(drawerOpen).toHaveCount(1);
  // Reduced motion: still switches, with nothing moving along.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await swipe(strip, 0.8, 0.25);
  await expect(tab(/^Chat/)).toHaveAttribute("aria-selected", "true");
  await expect(list).not.toHaveAttribute("data-swipe-enter", /./);
  await expect(list).not.toHaveAttribute("data-swiping");
  await swipe(strip, 0.25, 0.8);
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // In the list on the Pages tab, with tabs after it: a swipe to the left
  // closes the drawer, and the tab stays.
  await swipe(list, 0.8, 0.25);
  await expect(drawerOpen).toHaveCount(0);
  await openDrawer.click();
  await expect(drawerOpen).toHaveCount(1);
  await expect(tab(/^Seiten/)).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("the phone's compact drawer: one workspace row, chips, a slim tab strip, the filter behind a magnifier", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const boot = await setUp(page, ["chat", "scheduling"]);
  // Specs before this one on the same server may have left AI on or a shelf
  // behind: their chips ("KI fragen", "Bibliothek") would begin a second row.
  const without = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
  };
  await without({ action: "admin.ai", settings: { enabled: false } });
  for (const shelf of boot.spaces.filter((space) => space.library && !space.deleted_at)) await without({ action: "space.update", spaceId: shelf.id, name: shelf.name, private: shelf.visibility === "private", library: false });
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Kompakt ${Date.now()}` },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const pageId = (await created.json()).id as string;
  await page.goto("/#home");
  await page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ }).click();
  const sidebar = page.locator("aside.sidebar");
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  await expect(sidebar).toHaveAttribute("data-drawer-compact", "");
  // No logo header; the workspace one row of 44 px without its subtitle.
  await expect(sidebar.locator(".sidebar-top")).toBeHidden();
  await expect(sidebar.locator(".workspace-switch small")).toBeHidden();
  const ws = (await sidebar.locator(".workspace-switch").boundingBox())!;
  expect(ws.height).toBeGreaterThanOrEqual(44);
  expect(ws.height).toBeLessThan(50);
  // The bar's places are not repeated; Meetings and Meine Aufgaben are chips in one row.
  const nav = sidebar.locator(".main-nav.drawer-chips");
  for (const name of [/^Suchen/, /^Startseite/, /^Posteingang/]) await expect(nav.getByRole("button", { name })).toHaveCount(0);
  const meetings = nav.getByRole("button", { name: /^Meetings/ });
  const tasks = nav.getByRole("button", { name: /^Meine Aufgaben/ });
  await expect(meetings).toBeVisible();
  await expect(tasks).toBeVisible();
  const [m, tk] = [(await meetings.boundingBox())!, (await tasks.boundingBox())!];
  expect(Math.abs(m.y - tk.y)).toBeLessThan(1);
  expect(m.height).toBeGreaterThanOrEqual(44);
  // The tab strip: slim, every tab named, the chosen one underlined.
  const strip = (await sidebar.locator(".sidebar-tab-strip").boundingBox())!;
  expect(strip.height).toBeLessThanOrEqual(46);
  await expect(sidebar.locator(".sidebar-tab-name").filter({ hasText: "Kalender" })).toBeVisible();
  // The list starts in the upper part of the screen (it started near the
  // middle before): the drawer's own rows take less than a fifth of 844 px.
  const list = (await sidebar.locator(".sidebar-scroll").boundingBox())!;
  expect(list.y).toBeLessThan(844 / 5);
  // The filter field is folded until the magnifier opens it, and folds again when left empty.
  const field = sidebar.getByRole("searchbox", { name: "Seiten filtern" });
  await expect(field).toBeHidden();
  await sidebar.getByRole("button", { name: "Seiten filtern" }).tap();
  await expect(field).toBeFocused();
  await field.blur();
  await expect(field).toBeHidden();
  // Page rows show no handle and "+" until held.
  const row = sidebar.locator(`.page-nav[data-page-id="${pageId}"]`);
  await row.scrollIntoViewIfNeeded();
  await expect(row.locator(".nav-drag")).toBeHidden();
  await expect(row.locator(".nav-add")).toBeHidden();
  // The stacked sidebar keeps the chips and no logo header.
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: false } });
  await page.reload();
  await page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ }).click();
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
  await expect(sidebar.locator(".sidebar-top")).toBeHidden();
  await expect(sidebar.locator(".main-nav.drawer-chips").getByRole("button", { name: /^Meine Aufgaben/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// #1742: after the start the phone's drawer named only the chosen tab until
// another one was opened, and the tabs changed their widths; on a computer
// the chosen tab took nearly the whole row.
test("sidebar tabs: with room every tab is named from the start, and choosing one moves nothing", async ({ page }, info) => {
  test.setTimeout(120_000);
  await setUp(page, []);
  await page.goto("/#home");
  if (info.project.name === "mobile") await page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ }).click();
  const row = page.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => row.getByRole("tab", { name });
  await expect(row.getByRole("tab")).toHaveCount(2);
  await expect(row).toHaveAttribute("data-labels", "all");
  const widths = () => row.getByRole("tab").evaluateAll((tabs) => tabs.map((el) => Math.round((el as HTMLElement).offsetWidth)));
  const before = await widths();
  expect(Math.abs(before[0] - before[1])).toBeLessThanOrEqual(1);
  for (const name of [/^Kalender/, /^Seiten/]) {
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    await expect(row).toHaveAttribute("data-labels", "all");
    expect(await widths()).toEqual(before);
    for (const label of ["Seiten", "Kalender"]) await expect(row.locator(".sidebar-tab-name").filter({ hasText: label })).toBeVisible();
  }
});

// #1735: the menu was cut off at the sidebar's edge.
test("the Aufgaben tab's destination menu lies above the page, whole", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The sidebar beside the page is the computer's.");
  test.setTimeout(120_000);
  await setUp(page, []);
  const layout = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "profile.sidebarTabLayout", sidebarTabLayout: { order: ["pages", "tasks", "calendar", "chat", "mail", "favorites"], hidden: [] } },
  });
  expect(layout.ok(), await layout.text()).toBe(true);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await sidebar.getByRole("tab", { name: /^Aufgaben/ }).click();
  const chip = sidebar.locator(".my-tasks-target button").first();
  await chip.click({ timeout: 30_000 });
  const panel = page.getByRole("dialog", { name: "Neue Aufgaben landen in" });
  await expect(panel).toBeVisible();
  await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => null))));
  const box = (await panel.boundingBox())!;
  const edge = (await sidebar.boundingBox())!;
  // Wider than the sidebar leaves room for, below its chip and in the window …
  expect(box.x + box.width).toBeGreaterThan(edge.x + edge.width);
  const from = (await chip.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(from.y + from.height);
  expect(box.x).toBeGreaterThanOrEqual(8);
  // … and on top at its right edge, not under the page.
  expect(await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.right - 12, r.top + 20));
  })).toBe(true);
  // The search: icon and field on one line.
  const search = (await panel.getByRole("combobox", { name: "Ziel suchen" }).boundingBox())!;
  expect(search.y).toBeLessThan(box.y + 20);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(chip).toBeFocused();
});

// All six tabs on (Mail needs a person of their own with the mail client
// on for the instance; not for demo accounts): no name is cut short
// ("Sei…", "Kal…"). Where not every full name fits, the other tabs show
// their icon – still named for screen readers, at least 40 px wide on a
// phone – and the chosen tab its whole name; choosing another moves it.
test("sidebar tabs: with all six on, icons and the chosen tab's whole name, nothing cut short", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "A person of their own and the mail client are made in the test server's database.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { DatabaseSync } = await import("node:sqlite");
  const { join } = await import("node:path");
  const { randomUUID, randomBytes, createHash } = await import("node:crypto");
  const database = () => {
    const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
    db.exec("PRAGMA busy_timeout=5000;");
    return db;
  };
  // The demo's workspace with chat and meetings on (its owner, the demo,
  // switches them on and, in afterEach, off again); the person a member of it.
  const boot = await setUp(page, ["chat", "scheduling"]);
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  const db = database();
  try {
    db.prepare("INSERT INTO instance_settings(key,value) VALUES('mailClient','true') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.prepare("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,?)").run(uid, `local:${uid}`, "Tara Tabs", `${uid.slice(0, 8)}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  } finally {
    db.close();
  }
  try {
    await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
    expect((await (await page.request.get("/api/bootstrap")).json()).workspace.id).toBe(boot.workspace.id);
    await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
    const all = ["pages", "chat", "calendar", "tasks", "favorites", "mail"];
    const layout = await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabLayout", sidebarTabLayout: { order: all, hidden: [] } } });
    expect(layout.ok(), await layout.text()).toBe(true);
    await page.goto("/#home");
    const mobile = info.project.name === "mobile";
    if (mobile) await page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ }).click();
    const tablist = page.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" });
    await expect(tablist.getByRole("tab")).toHaveCount(6);
    expect(await tabNames(page)).toEqual(all);
    const names = { pages: "Seiten", chat: "Chat", calendar: "Kalender", tasks: "Aufgaben", favorites: "Favoriten", mail: "Mail" } as Record<string, string>;
    // Every tab keeps its name for screen readers.
    for (const [tab, name] of Object.entries(names)) await expect(tablist.locator(`[data-sidebar-tab=${tab}]`)).toHaveAccessibleName(new RegExp(`^${name}`));

    const look = () =>
      tablist.evaluate((row) => ({
        labels: (row as HTMLElement).dataset.labels ?? null,
        rowOverflows: row.scrollWidth > row.clientWidth + 1,
        tabs: [...row.querySelectorAll<HTMLElement>("[data-sidebar-tab]")].map((tab) => {
          const name = tab.querySelector<HTMLElement>(".sidebar-tab-name")!;
          const box = tab.getBoundingClientRect(),
            text = name.getBoundingClientRect();
          return {
            tab: tab.dataset.sidebarTab!,
            active: tab.getAttribute("aria-selected") === "true",
            shown: text.width > 2,
            // Shown whole: the name inside its tab, the tab not overflowing.
            whole: name.scrollWidth <= name.clientWidth + 1 && text.left >= box.left - 0.5 && text.right <= box.right + 0.5 && tab.scrollWidth <= tab.clientWidth + 1,
            width: box.width,
            height: box.height,
          };
        }),
      }));
    const check = async (active: string) => {
      await expect.poll(async () => (await look()).labels).not.toBeNull();
      const state = await look();
      expect(state.rowOverflows).toBe(false);
      for (const tab of state.tabs) {
        if (tab.shown) expect(tab.whole, `${tab.tab} cut short`).toBe(true);
        if (mobile) {
          expect(tab.width, `${tab.tab} wide enough to tap`).toBeGreaterThanOrEqual(40);
          expect(tab.height).toBeGreaterThanOrEqual(44);
        }
      }
      if (mobile) {
        // A 390 px phone: not every name fits, the chosen one does.
        expect(state.labels).toBe("active");
        expect(state.tabs.filter((tab) => tab.shown).map((tab) => tab.tab)).toEqual([active]);
      } else if (state.labels !== "icons") {
        // The desktop names only the chosen tab, where it fits.
        expect(state.tabs.filter((tab) => tab.shown).map((tab) => tab.tab)).toEqual([active]);
      }
    };
    await check("pages");
    const calendar = tablist.locator("[data-sidebar-tab=calendar]");
    if (mobile) await calendar.tap();
    else await calendar.click();
    await expect(calendar).toHaveAttribute("aria-selected", "true");
    await check("calendar");
    if (mobile) await expect(tablist.locator("[data-sidebar-tab=calendar] .sidebar-tab-name")).toBeVisible();
    // The keys as before: Alt + 6 is Mail.
    if (!mobile) {
      await page.keyboard.press("Alt+Digit6");
      await expect(tablist.locator("[data-sidebar-tab=mail]")).toHaveAttribute("aria-selected", "true");
      await check("mail");
    }
    expect(errors).toEqual([]);
  } finally {
    const off = database();
    try {
      off.prepare("DELETE FROM instance_settings WHERE key='mailClient'").run();
    } finally {
      off.close();
    }
    // The demo again, for afterEach (switching the modules off is its).
    await page.request.post("/api/auth/demo", { headers: { origin } });
  }
});
