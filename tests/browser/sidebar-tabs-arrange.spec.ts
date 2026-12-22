import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// #1082 as the fork shows it, the two tabs of the person's sidebar layout:
// Start and Meetings. The tab row's menu switches to the stacked sidebar and
// a section heading's menu back; the menu, dragging and Alt + ← / → reorder
// the two tabs; all of it is kept for the person (profile.sidebarLayout,
// and the older sidebarTabLayout of the bootstrap follows; reload) and
// Alt + 1 / 2 follow the order. The Meetings tab shows a dot while a meeting begins within 15
// minutes. On a phone a sideways swipe on the tab strip shows the
// neighbouring tab; a swipe to the left in the list closes the drawer as
// always, and the pages filter is always shown.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
let restore: (() => Promise<void>) | null = null;
test.afterEach(async ({ page }) => {
  await restore?.();
  restore = null;
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
  const state = await (await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarLayoutState" } })).json();
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarLayout", sidebarLayout: null, base: state.sidebarLayout } });
  await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "profile.sidebarTabLayout", sidebarTabLayout: { order: ["pages", "chat", "calendar", "tasks", "favorites"], hidden: ["tasks", "favorites"] } },
  });
});

async function setUp(page: Page, modules: string[]) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, z.string().parse(boot.workspace.id), modules);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  return z.looseObject({ workspace: z.looseObject({ id: z.string() }), user: z.looseObject({ id: z.string() }), spaces: z.array(z.looseObject({ id: z.string() })) }).parse(boot);
}
const tabNames = async (page: Page) =>
  page
    .locator("aside.sidebar [role=tablist] [role=tab]")
    .evaluateAll((tabs) => tabs.map((t) => t.getAttribute("data-sidebar-tab") ?? undefined));
const savedLayout = async (page: Page) => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabLayout;
const savedTabs = async (page: Page) => z.object({ order: z.array(z.string()) }).parse(await savedLayout(page)).order.filter((t) => t === "pages" || t === "calendar");

test("sidebar tabs: menu to stacked and back, reorder, kept, Alt + n in order", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Arranging with the mouse and keys; the phone has its own test below.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setUp(page, ["chat"]);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const tablist = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => tablist.getByRole("tab", { name });
  await expect.poll(() => tabNames(page)).toEqual(["home", "meetings"]);
  const menu = page.getByRole("menu", { name: "Tabs der Seitenleiste" });

  // Right click on the row: "Alles untereinander anzeigen" – the stacked sidebar.
  await tab(/^Meetings/).click({ button: "right" });
  await expect(menu).toBeVisible();
  // The only switch in it: "Tabnamen ausblenden".
  await expect(menu.getByRole("menuitemcheckbox")).toHaveCount(1);
  await expect(menu.getByRole("menuitemcheckbox", { name: "Tabnamen ausblenden" })).toHaveAttribute("aria-checked", "false");
  await menu.getByRole("menuitem", { name: "Alles untereinander anzeigen" }).click();
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
  await expect(sidebar.locator("[data-chat-nav]")).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabs).toBe(false);

  // A section heading of the stacked sidebar: "Als Tabs anzeigen".
  await sidebar.locator("[data-chat-nav] .nav-section-title").click({ button: "right" });
  await page.getByRole("menu", { name: "Chat: Menü" }).getByRole("menuitem", { name: "Als Tabs anzeigen" }).click();
  await expect(tablist.getByRole("tab")).toHaveCount(2);
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabs).toBe(true);

  // Reorder: "Nach rechts" in the menu of Start (Shift+F10), Alt + ← back, dragging Meetings to the front.
  await tab(/^Start/).focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu.getByRole("menuitem", { name: "Nach links" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Nach rechts" }).click();
  await expect.poll(() => tabNames(page)).toEqual(["meetings", "home"]);
  // The moved tab takes the focus in the next frame.
  await expect(tab(/^Start/)).toBeFocused();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(() => tabNames(page)).toEqual(["home", "meetings"]);
  await expect(tab(/^Start/)).toBeFocused();
  // The saves go one after another: the drag starts once this one is kept.
  await expect.poll(() => savedTabs(page)).toEqual(["pages", "calendar"]);
  const from = (await tab(/^Meetings/).boundingBox())!;
  const to = (await tab(/^Start/).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2, { steps: 4 });
  await page.mouse.move(to.x + 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => tabNames(page)).toEqual(["meetings", "home"]);
  await expect.poll(() => savedTabs(page)).toEqual(["calendar", "pages"]);

  // Kept: after a reload the same row; Alt + 1 / 2 follow it.
  await page.reload();
  await expect.poll(() => tabNames(page)).toEqual(["meetings", "home"]);
  await Promise.allSettled([page.locator("main").first().click({ position: { x: 5, y: 5 } })]);
  await page.keyboard.press("Alt+Digit1");
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Digit2");
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  // The hint follows the device's system: ⌥ on Apple devices (modules/ui/keyboard-hints.ts).
  const mac = await page.evaluate(() => /Mac|iPhone|iPad|iPod/.test(navigator.platform));
  await expect(tab(/^Start/)).toHaveAttribute("title", mac ? "Start (⌥ 2)" : "Start (Alt + 2)");
  expect(errors).toEqual([]);
});

test("sidebar tabs: a dot for a meeting starting soon", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same row on phones.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const boot = await setUp(page, ["scheduling"]);
  const wid = boot.workspace.id;
  await page.goto("/#home");
  const tablist = page.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => tablist.getByRole("tab", { name });
  await expect(tab(/^Meetings/)).toBeVisible();
  await expect(tab(/^Meetings/).locator("[data-sidebar-tab-meeting]")).toHaveCount(0);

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
  await expect(tab(/^Meetings/).locator("[data-sidebar-tab-meeting=soon]")).toBeVisible({ timeout: 30_000 });
  await expect(tab(/^Meetings/)).toHaveAccessibleName(/Meeting beginnt bald/);

  // Start stays calm.
  await expect(tab(/^Start/).locator("[data-sidebar-tab-badge], [data-sidebar-tab-mention], [data-sidebar-tab-meeting]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("sidebar tabs on a phone: a sideways swipe on the tab strip shows the neighbouring tab, the list's closes the drawer", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Swiping is the phone's.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setUp(page, ["chat", "scheduling"]);
  await page.goto("/#home");
  const openDrawer = page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ });
  await openDrawer.click();
  const sidebar = page.locator("aside.sidebar");
  const strip = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => strip.getByRole("tab", { name });
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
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
  // On the strip, to the left: Meetings; to the right: back to Start.
  await swipe(strip, 0.8, 0.25);
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");
  await swipe(strip, 0.8, 0.25);
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");
  await swipe(strip, 0.25, 0.8);
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  // Before the first tab nothing changes, and the drawer stays.
  await swipe(strip, 0.25, 0.8);
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  await expect(drawerOpen).toHaveCount(1);
  // Up and down (a little sideways) in the list scrolls: no new tab, the drawer stays.
  await swipe(list, 0.6, 0.5, 200);
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  await expect(drawerOpen).toHaveCount(1);
  // Reduced motion: still switches, with nothing moving along.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await swipe(strip, 0.8, 0.25);
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");
  await expect(list).not.toHaveAttribute("data-swipe-enter", /./);
  await expect(list).not.toHaveAttribute("data-swiping");
  await swipe(strip, 0.25, 0.8);
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // In the list on the Start tab, with a tab after it: a swipe to the left
  // closes the drawer, and the tab stays.
  await swipe(list, 0.8, 0.25);
  await expect(drawerOpen).toHaveCount(0);
  await openDrawer.click();
  await expect(drawerOpen).toHaveCount(1);
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("the phone's compact drawer: one workspace row, chips, a slim tab strip, the pages filter shown", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const boot = await setUp(page, ["chat", "scheduling"]);
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Kompakt ${Date.now()}` },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const pageId = z.string().parse((await created.json()).id);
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
  // The bar's places are not repeated, nor the tabs' (Meetings); Meine Aufgaben is a chip (the Start tab's rows).
  const nav = sidebar.locator(".main-nav.sidebar-shortcuts.drawer-chips");
  for (const name of [/^Suchen/, /^Startseite/, /^Posteingang/, /^Meetings/]) await expect(nav.getByRole("button", { name })).toHaveCount(0);
  const tasks = nav.getByRole("button", { name: /^Meine Aufgaben/ });
  await expect(tasks).toBeVisible();
  const tk = (await tasks.boundingBox())!;
  expect(tk.height).toBeGreaterThanOrEqual(44);
  // Bibliothek, where it is on, in the same row.
  const library = nav.getByRole("button", { name: /^Bibliothek/ });
  if (await library.count()) expect(Math.abs((await library.boundingBox())!.y - tk.y)).toBeLessThan(1);
  const active = sidebar.locator(".sidebar-tab[aria-selected=true]");
  await expect(active).toHaveCSS("box-shadow", "none");
  await expect(active).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(sidebar.locator(".sidebar-tab-strip")).toHaveCSS("border-bottom-width", "0px");
  expect((await active.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const strip = (await sidebar.locator(".sidebar-tab-strip").boundingBox())!;
  expect(strip.height).toBeLessThanOrEqual(46);
  await expect(sidebar.locator(".sidebar-tab-name").filter({ hasText: "Meetings" })).toBeVisible();
  // The list starts in the upper part of the screen (it started near the
  // middle before): the drawer's own rows take less than a fifth of 844 px.
  const list = (await sidebar.locator(".sidebar-scroll").boundingBox())!;
  expect(list.y).toBeLessThan(844 / 5);
  // The pages filter is always shown; there is no funnel and no inbox button.
  await expect(sidebar.getByRole("searchbox", { name: "Seiten filtern" })).toBeVisible();
  await expect(sidebar.getByRole("button", { name: "Seiten filtern" })).toHaveCount(0);
  await expect(sidebar.getByRole("button", { name: "Posteingang öffnen" })).toHaveCount(0);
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
