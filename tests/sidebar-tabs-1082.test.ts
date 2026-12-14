// Tabs in the sidebar (#1082, lib/sidebar-tabs.ts, lib/sidebar-tabs-pref.ts,
// lib/sidebar-month.ts): which tabs show, the tab remembered on the device,
// switching to Chat when a conversation opens, the keys, the badge, the
// "unread first" order, the small month and the setting saved per person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-sidebar-tabs-"));
const tabs = await import("../lib/sidebar-tabs");
const month = await import("../lib/sidebar-month");
const pref = { ...(await import("../lib/sidebar-tabs-pref")), ...(await import("../lib/sidebar-tabs-pref-client")) };

const key = (code: string, mods: Partial<Record<"altKey" | "ctrlKey" | "metaKey" | "shiftKey", boolean>> = {}) => ({
  key: code.replace("Digit", ""),
  code,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
});

test("tabs show only with chat or calendar, and only while switched on", () => {
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, chat: false, calendar: false }), [], "neither: one list as before");
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, chat: true, calendar: false }), ["pages", "chat"]);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, chat: false, calendar: true }), ["pages", "calendar"]);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, chat: true, calendar: true }), ["pages", "chat", "calendar"]);
  assert.deepEqual(tabs.sidebarTabsShown({ on: false, chat: true, calendar: true }), [], "switched off");
});

test("the tab in effect is the chosen one while it shows, else Pages", () => {
  assert.equal(tabs.currentSidebarTab("chat", ["pages", "chat"]), "chat");
  assert.equal(tabs.currentSidebarTab("calendar", ["pages", "chat"]), "pages", "calendar switched off");
  assert.equal(tabs.currentSidebarTab("nonsense", ["pages", "chat"]), "pages");
  assert.equal(tabs.currentSidebarTab(null, []), "pages");
});

test("opening a conversation asks for the Chat tab, other places leave the tab", () => {
  assert.equal(tabs.tabForPlace("chat"), "chat");
  for (const screen of ["page", "home", "inbox", "meetings", "tasks"]) assert.equal(tabs.tabForPlace(screen), null, screen);
});

test("the tab is remembered on the device; storage that fails means Pages", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  assert.equal(tabs.storedSidebarTab(storage), "pages");
  tabs.storeSidebarTab("calendar", storage);
  assert.equal(store.get(tabs.SIDEBAR_TAB_KEY), "calendar");
  assert.equal(tabs.storedSidebarTab(storage), "calendar");
  tabs.storeSidebarTab("pages", storage);
  assert.equal(store.has(tabs.SIDEBAR_TAB_KEY), false, "the default is not stored");
  store.set(tabs.SIDEBAR_TAB_KEY, "evil");
  assert.equal(tabs.storedSidebarTab(storage), "pages");
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
    removeItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(tabs.storedSidebarTab(broken), "pages");
  assert.doesNotThrow(() => tabs.storeSidebarTab("chat", broken));
  assert.equal(tabs.storedSidebarTab(null), "pages");
});

test("Alt + 1 / 2 / 3 choose the shown tabs; other chords and typing on the Mac do not", () => {
  const shown = ["pages", "chat", "calendar"] as const;
  assert.equal(tabs.sidebarTabShortcut(key("Digit1", { altKey: true }), shown, false, false), "pages");
  assert.equal(tabs.sidebarTabShortcut(key("Digit2", { altKey: true }), shown, false, true), "chat", "off the Mac Alt + digit types nothing");
  assert.equal(tabs.sidebarTabShortcut(key("Digit3", { altKey: true }), shown, true, false), "calendar");
  assert.equal(tabs.sidebarTabShortcut(key("Digit3", { altKey: true }), ["pages", "chat"], false, false), null, "no third tab");
  assert.equal(tabs.sidebarTabShortcut(key("Digit2", { altKey: true }), shown, true, true), null, "⌥ 2 writes a character while typing on the Mac");
  assert.equal(tabs.sidebarTabShortcut(key("Digit1", { ctrlKey: true }), shown, false, false), null, "Ctrl + 1 is the browser's");
  assert.equal(tabs.sidebarTabShortcut(key("Digit1", { metaKey: true }), shown, true, false), null, "⌘ 1 is the browser's");
  assert.equal(tabs.sidebarTabShortcut(key("Digit1", { altKey: true, ctrlKey: true }), shown, false, false), null, "Ctrl + Alt: favourites");
  assert.equal(tabs.sidebarTabShortcut(key("Digit1", { altKey: true, shiftKey: true }), shown, false, false), null);
  assert.equal(tabs.sidebarTabShortcut(key("Digit1"), shown, false, false), null);
  assert.equal(tabs.sidebarTabShortcut(key("Digit1", { altKey: true }), [], false, false), null, "no tabs");
  assert.equal(tabs.sidebarTabShortcut({ ...key("Digit1", { altKey: true }), isComposing: true }, shown, false, false), null);
});

test("the arrow keys, Home and End move within the tab row, wrapping around", () => {
  const shown = ["pages", "chat", "calendar"] as const;
  assert.equal(tabs.tabForKey("ArrowRight", shown, "pages"), "chat");
  assert.equal(tabs.tabForKey("ArrowRight", shown, "calendar"), "pages");
  assert.equal(tabs.tabForKey("ArrowLeft", shown, "pages"), "calendar");
  assert.equal(tabs.tabForKey("ArrowDown", shown, "chat"), "calendar");
  assert.equal(tabs.tabForKey("Home", shown, "calendar"), "pages");
  assert.equal(tabs.tabForKey("End", shown, "pages"), "calendar");
  assert.equal(tabs.tabForKey("Enter", shown, "pages"), null);
});

test("the Chat tab's badge and the unread-first order", () => {
  assert.equal(tabs.tabBadgeText(0), "");
  assert.equal(tabs.tabBadgeText(7), "7");
  assert.equal(tabs.tabBadgeText(120), "99+");
  const c = (id: string, unread: number, mentions = 0, kind: "channel" | "direct" = "channel") => ({ id, kind, unread, mentions, notify: "mentions" as const, archived: false });
  const order = tabs.unreadFirstOrder([c("a", 0), c("b", 3), c("c", 0, 0, "direct"), c("d", 2, 0, "direct"), c("e", 1, 1)]);
  assert.deepEqual(order.map((x) => x.id), ["b", "d", "e", "a", "c"]);
});

test("the small month: weeks of seven days from Monday or Sunday", () => {
  const dec = month.monthGrid(2026, 12, "monday");
  assert.deepEqual(dec.weeks[0], [null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  assert.ok(dec.weeks.every((w) => w.length === 7));
  assert.equal(dec.weeks.flat().filter(Boolean).length, 31);
  const sunday = month.monthGrid(2026, 12, "sunday");
  assert.deepEqual(sunday.weeks[0].slice(0, 3), [null, null, "2026-12-01"]);
  assert.equal(month.monthGrid(2028, 2).weeks.flat().filter(Boolean).length, 29, "leap year");
  assert.deepEqual(month.shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(month.shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.deepEqual(month.weekdayOrder("monday"), [1, 2, 3, 4, 5, 6, 0]);
  const now = Date.now();
  assert.equal(month.meetingLive({ status: "scheduled", start: now - 1000, end: now + 1000 }, now), true);
  assert.equal(month.meetingLive({ status: "scheduled", start: now + 60_000, end: now + 120_000, call: true }, now), true, "its call started early");
  assert.equal(month.meetingLive({ status: "scheduled", start: now + 60_000, end: now + 120_000 }, now), false);
  assert.equal(month.meetingLive({ status: "poll", start: now - 1000, end: now + 1000 }, now), false);
});

test("the stylesheet hides a tab's panel without unmounting it", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.sidebar-panel\[hidden\]\s*\{\s*display: none;/);
  const app = readFileSync(new URL("../components/workspace-app.tsx", import.meta.url), "utf8");
  assert.ok(app.includes('role="tabpanel"') && app.includes("hidden={!shown}"), "Pages stays mounted, hidden");
  assert.ok(app.includes('import("./sidebar-calendar")'), "the Calendar tab is loaded when needed");
});

test("the setting: on by default, saved per person, with the bootstrap, validated", async () => {
  assert.equal(pref.DEFAULT_SIDEBAR_TABS, true);
  for (const value of [0, false, "0"]) assert.equal(pref.sidebarTabsOf(value), false, String(value));
  for (const value of [1, true, null, undefined, "", 2]) assert.equal(pref.sidebarTabsOf(value), true, String(value));
  assert.equal(pref.sidebarTabsPref(), true);
  pref.setSidebarTabsLocal(false);
  assert.equal(pref.sidebarTabsPref(), false);
  pref.setSidebarTabsLocal(undefined);
  assert.equal(pref.sidebarTabsPref(), true);

  const { run, id, one } = await import("../lib/db");
  const { createWorkspace } = await import("../lib/seed");
  const { command, bootstrap } = await import("../lib/api");
  const { commandActionNames } = await import("../lib/openapi");
  assert.ok(commandActionNames.includes("profile.sidebarTabs"));
  const account = async (name: string) => {
    const uid = id();
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
    return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
  };
  const anna = await account("tabs-anna"),
    ben = await account("tabs-ben");
  const wid = await createWorkspace(anna.id, "Tabs");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).sidebarTabs, true, "never chosen: on");
  assert.equal((await one<{ sidebar_tabs: number | null }>("SELECT sidebar_tabs FROM users WHERE id=?", anna.id))?.sidebar_tabs, null);
  assert.deepEqual(await command(anna, { action: "profile.sidebarTabs", sidebarTabs: false }), { sidebarTabs: false });
  assert.equal((await bootstrap(anna, wid)).sidebarTabs, false);
  assert.equal((await bootstrap(ben, wid)).sidebarTabs, true, "only for that person");
  for (const bad of ["off", null, 0, undefined])
    await assert.rejects(() => command(anna, { action: "profile.sidebarTabs", sidebarTabs: bad }));
  assert.equal((await bootstrap(anna, wid)).sidebarTabs, false, "a rejected value changes nothing");
});

test("“unread first” is an icon toggle inside the Chat tab's filter field", () => {
  const nav = readFileSync(new URL("../components/chat/chat-nav.tsx", import.meta.url), "utf8");
  const field = nav.slice(nav.indexOf('className="tree-filter chat-nav-filter"'));
  const toggle = field.slice(field.indexOf("chat-nav-unread-first"), field.indexOf("</button>"));
  // Inside the field: the button comes before the field's closing tag.
  assert.ok(field.indexOf("chat-nav-unread-first") < field.indexOf("</div>"));
  assert.match(toggle, /aria-pressed=\{unreadFirst\}/);
  assert.match(toggle, /aria-label=\{t\("Ungelesene zuerst", "Unread first"\)\}/);
  assert.match(toggle, /title=\{t\("Ungelesene zuerst", "Unread first"\)\}/);
  assert.match(toggle, /<SortDescending /);
  assert.doesNotMatch(toggle, /style=/);
  const css = readFileSync(new URL("../app/chat.css", import.meta.url), "utf8");
  assert.match(css, /\.chat-nav-unread-first\.active \{[^}]*color: var\(--blue\)/);
  assert.match(css, /\.chat-nav-unread-first::after \{[^}]*44px/);
});
