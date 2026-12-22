// Tabs in the sidebar (#1082, modules/chat/sidebar-tabs.ts, modules/shared/sidebar-tabs-pref.ts,
// modules/shared/sidebar-month.ts): which tabs show, the tab remembered on the device,
// switching to Chat when a conversation opens, the keys, the badge, the
// "unread first" order, the small month and the setting saved per person;
// which tabs show in which order (the layout: parsing, showing and hiding,
// moving, dragging, swiping), the status dots and the layout saved per
// person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shellSource } from "./helpers/shell-source";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-sidebar-tabs-"));
const tabs = await import("../modules/chat/sidebar-tabs");
const month = await import("../modules/shared/sidebar-month");
const pref = { ...(await import("../modules/shared/sidebar-tabs-pref")), ...(await import("../modules/chat/sidebar-tabs-pref-client")) };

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

const layout = (text: string | null) => tabs.sidebarTabLayoutOf(text);
const all = { chat: true, calendar: true, tasks: true };

test("the layout: read leniently from the column or the API, written compactly, the default as NULL", () => {
  assert.deepEqual(layout(null), { order: ["pages", "chat", "calendar", "mail", "tasks", "favorites"], hidden: ["tasks", "favorites"] });
  assert.equal(tabs.formatSidebarTabLayout(layout(null)), null, "the default is not stored");
  const mine = layout("calendar,-chat,pages,favorites,-tasks");
  assert.deepEqual(mine, { order: ["calendar", "chat", "pages", "favorites", "tasks", "mail"], hidden: ["chat", "tasks"] });
  assert.equal(tabs.formatSidebarTabLayout(mine), "calendar,-chat,pages,favorites,-tasks,mail");
  assert.deepEqual(tabs.sidebarTabLayoutOf({ order: mine.order, hidden: mine.hidden }), mine, "the API's object");
  // Unknown ids and repeats drop out; a tab the stored order lacks follows
  // at the end with its default visibility.
  assert.deepEqual(layout("chat,evil,chat,pages"), { order: ["chat", "pages", "calendar", "mail", "tasks", "favorites"], hidden: ["tasks", "favorites"] });
  assert.deepEqual(layout("calendar,pages"), { order: ["calendar", "pages", "chat", "mail", "tasks", "favorites"], hidden: ["tasks", "favorites"] });
  assert.deepEqual(tabs.sidebarTabLayoutOf(42), layout(null));
  assert.deepEqual(tabs.sidebarTabLayoutOf({ order: "x", hidden: [1] }), layout(null));
});

test("tabs shown follow the order, skip hidden and unavailable ones, and one always stays", () => {
  const mine = layout("calendar,chat,pages,-tasks,favorites");
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: mine, ...all }), ["calendar", "chat", "pages", "favorites"]);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: mine, chat: false, calendar: true }), ["calendar", "pages", "favorites"]);
  // Without chat and calendar the extra tabs alone bring the tabs.
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: mine, chat: false, calendar: false }), ["pages", "favorites"]);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: layout(null), chat: false, calendar: false }), [], "the default: one list as before");
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: layout("-pages,-chat,-calendar,-tasks,-favorites"), ...all }), ["pages"], "never none");
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: layout("pages,chat,calendar,tasks,-favorites"), chat: true, calendar: true, tasks: false }), ["pages", "chat", "calendar"], "My tasks hidden in the workspace");
  assert.deepEqual(tabs.sidebarTabsOffered(mine, { chat: false, calendar: true }), ["calendar", "pages", "tasks", "favorites"]);
});

test("showing and hiding a tab; the last one shown stays", () => {
  let l = layout(null);
  l = tabs.setSidebarTabShown(l, "tasks", true, all);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: l, ...all }), ["pages", "chat", "calendar", "tasks"]);
  l = tabs.setSidebarTabShown(l, "chat", false, all);
  l = tabs.setSidebarTabShown(l, "calendar", false, all);
  l = tabs.setSidebarTabShown(l, "tasks", false, all);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: l, ...all }), ["pages"]);
  assert.equal(tabs.setSidebarTabShown(l, "pages", false, all), l, "Pages is the last one shown");
  // Chat off in the workspace: hiding Pages with only a hidden Chat besides it is refused too.
  const onlyChat = layout("pages,chat,-calendar,-tasks,-favorites");
  assert.equal(tabs.setSidebarTabShown(onlyChat, "pages", false, { chat: false, calendar: false }), onlyChat);
  assert.deepEqual(tabs.setSidebarTabShown(onlyChat, "pages", false, all).hidden, ["pages", "calendar", "tasks", "favorites"]);
});

test("the Mail tab: only while the instance offers the mail client, hidden like any other", () => {
  const l = layout(null);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: l, ...all }), ["pages", "chat", "calendar"], "mail off: no tab");
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: l, ...all, mail: true }), ["pages", "chat", "calendar", "mail"]);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: l, chat: false, calendar: false, mail: true }), ["pages", "mail"], "mail alone makes tabs");
  const hidden = tabs.setSidebarTabShown(l, "mail", false, { ...all, mail: true });
  assert.deepEqual(hidden.hidden, ["mail", "tasks", "favorites"]);
  assert.deepEqual(tabs.sidebarTabsShown({ on: true, layout: hidden, ...all, mail: true }), ["pages", "chat", "calendar"], "the person hid it");
  assert.deepEqual(tabs.sidebarTabsOffered(l, all), ["pages", "chat", "calendar", "tasks", "favorites"], "not offered while off");
});

test("moving a tab among the ones shown: a step, to another tab, by dragging", () => {
  const l = layout("pages,chat,-calendar,tasks,-favorites");
  const shown = tabs.sidebarTabsShown({ on: true, layout: l, ...all });
  assert.deepEqual(shown, ["pages", "chat", "tasks"]);
  // Right past Chat; the hidden Calendar keeps its place among the others.
  assert.deepEqual(tabs.moveSidebarTab(l, "pages", shown, 1).order, ["chat", "pages", "calendar", "tasks", "favorites", "mail"]);
  assert.deepEqual(tabs.moveSidebarTab(l, "tasks", shown, -1).order, ["pages", "tasks", "chat", "calendar", "favorites", "mail"]);
  assert.equal(tabs.moveSidebarTab(l, "pages", shown, -1), l, "already first");
  assert.equal(tabs.moveSidebarTab(l, "tasks", shown, 1), l, "already last");
  assert.equal(tabs.moveSidebarTab(l, "calendar", shown, 1), l, "a hidden tab does not move");
  assert.deepEqual(tabs.moveSidebarTab(l, "pages", shown, { to: "tasks" }).order, ["chat", "calendar", "tasks", "pages", "favorites", "mail"]);
  assert.deepEqual(tabs.moveSidebarTab(l, "tasks", shown, { to: "pages" }).order, ["tasks", "pages", "chat", "calendar", "favorites", "mail"]);
  assert.deepEqual(tabs.moveSidebarTab(l, "tasks", shown, -1).hidden, l.hidden, "hidden stays hidden");
  // Dragging: past the middle of a neighbour.
  const mids = [20, 60, 100];
  assert.equal(tabs.sidebarTabDropTarget(shown, "pages", 50, mids), null, "not past Chat's middle");
  assert.equal(tabs.sidebarTabDropTarget(shown, "pages", 70, mids), "chat");
  assert.equal(tabs.sidebarTabDropTarget(shown, "pages", 140, mids), "tasks");
  assert.equal(tabs.sidebarTabDropTarget(shown, "tasks", 10, mids), "pages");
  assert.equal(tabs.sidebarTabDropTarget(shown, "tasks", 10, [1, 2]), null, "measured wrong: nothing");
});

test("Alt + digit and swiping follow the order shown", () => {
  const shown = tabs.sidebarTabsShown({ on: true, layout: layout("calendar,pages,chat,favorites,-tasks"), ...all });
  const alt = (n: number) => tabs.sidebarTabShortcut(key(`Digit${n}`, { altKey: true }), shown, false, false);
  assert.deepEqual([alt(1), alt(2), alt(3), alt(4), alt(5)], ["calendar", "pages", "chat", "favorites", null]);
  assert.equal(tabs.swipeSidebarTab(shown, "pages", "left"), "chat", "to the left: the next one");
  assert.equal(tabs.swipeSidebarTab(shown, "pages", "right"), "calendar");
  assert.equal(tabs.swipeSidebarTab(shown, "favorites", "left"), null, "none past the last");
  assert.equal(tabs.swipeSidebarTab(shown, "calendar", "right"), null);
  assert.equal(tabs.swipeSidebarTab(shown, "tasks", "left"), null, "a tab not shown");
});

test("the Calendar tab's dot: a meeting on now or within 15 minutes; the Chat tab's mention dot", () => {
  const now = Date.UTC(2026, 11, 14, 10);
  const m = (start: number, end: number, extra: Partial<{ status: string; call: boolean }> = {}) => ({ status: "scheduled", start: now + start * 60_000, end: now + end * 60_000, call: false, ...extra });
  assert.equal(tabs.meetingStatus([], now), null);
  assert.equal(tabs.meetingStatus([m(-10, 20)], now), "live");
  assert.equal(tabs.meetingStatus([m(14, 60)], now), "soon");
  assert.equal(tabs.meetingStatus([m(15, 60)], now), "soon", "exactly 15 minutes");
  assert.equal(tabs.meetingStatus([m(16, 60)], now), null);
  assert.equal(tabs.meetingStatus([m(30, 60, { call: true })], now), "live", "its call started early");
  assert.equal(tabs.meetingStatus([m(-60, -1)], now), null, "over");
  assert.equal(tabs.meetingStatus([m(-60, -1, { call: true })], now), null, "over, even with a call left open");
  assert.equal(tabs.meetingStatus([m(5, 30, { status: "poll" })], now), null, "a poll is no meeting yet");
  assert.equal(tabs.meetingStatus([m(5, 30), m(-5, 30)], now), "live", "live wins");
  assert.equal(tabs.mentionTotal([]), 0);
  assert.equal(tabs.mentionTotal([{ mentions: 2, notify: "all" }, { mentions: 1, notify: "muted" }, { mentions: 3, notify: "mentions" }]), 5, "muted ones do not count");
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
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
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

test("the agenda: events and meetings in one list per day, all-day first, then by time", () => {
  const at = (day: string, time: string) => Date.parse(`${day}T${time}:00Z`);
  const now = at("2031-03-10", "10:30");
  const meeting = (id: string, title: string, start: number, end: number, extra: { callRunning?: boolean; status?: string } = {}) => ({ id, title, status: "scheduled", start, end, ...extra });
  const days = month.agendaDays({
    days: ["2031-03-10", "2031-03-11", "2031-03-12"],
    events: [
      { title: "Dentist", day: "2031-03-10", start: "2031-03-10T14:00:00Z", end: "2031-03-10T15:00:00Z", timed: true, calendar: "Home", url: "#page=a" },
      { title: "Holiday", day: "2031-03-10", start: "2031-03-10", end: "2031-03-10", timed: false, calendar: "Team" },
      { title: "Outside", day: "2031-03-20", start: "2031-03-20", end: "2031-03-20", timed: false },
      { title: "Review", day: "2031-03-11", start: "2031-03-11T09:00:00Z", end: "2031-03-11T10:00:00Z", timed: true, calendar: "Home" },
    ],
    meetings: [
      meeting("m1", "Stand-up", at("2031-03-10", "10:00"), at("2031-03-10", "10:45")),
      meeting("m2", "Over", at("2031-03-10", "08:00"), at("2031-03-10", "09:00")),
      // Its call still runs from yesterday: on today, with "Beitreten".
      meeting("m3", "Late call", at("2031-03-09", "20:00"), at("2031-03-09", "21:00"), { callRunning: true }),
      meeting("m4", "Poll", at("2031-03-12", "09:00"), at("2031-03-12", "10:00"), { status: "poll" }),
    ],
    now,
  });
  assert.deepEqual(
    days.map((d) => [d.day, d.entries.map((e) => e.title)]),
    [
      ["2031-03-10", ["Holiday", "Late call", "Stand-up", "Dentist"]],
      ["2031-03-11", ["Review"]],
      ["2031-03-12", []],
    ],
  );
  const today = days[0].entries;
  assert.equal(today.find((e) => e.title === "Stand-up")?.tone, "meeting");
  assert.equal(today.find((e) => e.title === "Dentist")?.tone, month.sourceTone("Home"), "a calendar keeps its colour");
  assert.equal(days[1].entries[0].tone, month.sourceTone("Home"));
  assert.ok([1, 2, 3, 4, 5].includes(month.sourceTone("")));
});

test("the stylesheet hides a tab's panel without unmounting it", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  assert.match(css, /\.sidebar-panel\[hidden\]\s*\{\s*display: none;/);
  const app = [shellSource(), readFileSync(new URL("../modules/app-shell/ui/lazy-views.tsx", import.meta.url), "utf8")].join("\n");
  assert.ok(app.includes('role="tabpanel"') && app.includes("hidden={!shown}"), "Pages stays mounted, hidden");
  // The panels' chunks: loaded when needed or hovered (modules/app-shell/ui/sidebar-tab-preload.ts
  // asks for the same modules ahead).
  const preload = readFileSync(new URL("../modules/app-shell/ui/sidebar-tab-preload.ts", import.meta.url), "utf8");
  const calendar = 'import("@/modules/scheduling/ui/sidebar-calendar")';
  const tasks = 'import("@/modules/tasks/ui/sidebar-tasks")';
  assert.ok(preload.includes(calendar) && app.includes("dynamic(loadSidebarCalendar,"), "the Calendar tab is loaded when needed");
  assert.ok(preload.includes(tasks) && app.includes("dynamic(loadSidebarTasks,"), "so is the Aufgaben tab");
  // Swiping never moves the list with reduced motion, and the stylesheet
  // animates only without "reduce motion".
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.sidebar-scroll\[data-swipe-enter="left"\]/);
  assert.match(css, /var\(--sidebar-swipe-x, 0px\) \* var\(--motion-move\)/);
});

test("phones: the tabs swipe on the tab strip, the list's swipe closes the drawer", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const bar = read("modules/app-shell/ui/sidebar-tabs.tsx");
  assert.match(bar, /useSidebarTabSwipe\(row, list, tabs, current, onChoose\)/, "listened for on the tab row");
  assert.match(bar, /role="tablist"[\s\S]*?data-no-edge-swipe=""/, "the row is never the drawer's");
  const app = shellSource();
  assert.ok(!app.includes("useSidebarTabSwipe"), "not on the list");
  assert.ok(!app.includes("data-tab-swipe-next"), "the list leaves a swipe to the left to the drawer");
  assert.ok(app.includes("list={treeRoot}"), "the list only follows the finger");
  const drawer = read("modules/app-shell/ui/drawer-swipe.ts");
  assert.ok(!drawer.includes("tab-swipe"), "the drawer closes from the list as before");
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

  const { run, id, one } = await import("../modules/platform/db");
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const { command, bootstrap } = await import("../modules/api/api");
  const { commandActionNames } = await import("../modules/api/openapi");
  assert.ok(commandActionNames.includes("profile.sidebarTabs"));
  const account = async (name: string) => {
    const uid = id();
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
    return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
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

  // Which tabs show in which order (users.sidebar_tab_layout, a new
  // nullable column: modules/platform/db.ts migrateSidebarTabLayout).
  assert.ok(commandActionNames.includes("profile.sidebarTabLayout"));
  assert.deepEqual((await bootstrap(anna, wid)).sidebarTabLayout, tabs.DEFAULT_SIDEBAR_TAB_LAYOUT, "never chosen: the default");
  const mine = { order: ["calendar", "pages", "chat", "mail", "favorites", "tasks"], hidden: ["tasks"] };
  assert.deepEqual(await command(anna, { action: "profile.sidebarTabLayout", sidebarTabLayout: mine }), { sidebarTabLayout: mine });
  assert.equal((await one<{ sidebar_tab_layout: string | null }>("SELECT sidebar_tab_layout FROM users WHERE id=?", anna.id))?.sidebar_tab_layout, "calendar,pages,chat,mail,favorites,-tasks");
  assert.deepEqual((await bootstrap(anna, wid)).sidebarTabLayout, mine);
  assert.deepEqual((await bootstrap(ben, wid)).sidebarTabLayout, tabs.DEFAULT_SIDEBAR_TAB_LAYOUT, "only for that person");
  // A partial order is completed; the default is stored as NULL.
  assert.deepEqual(await command(anna, { action: "profile.sidebarTabLayout", sidebarTabLayout: { order: ["chat"], hidden: [] } }), {
    sidebarTabLayout: { order: ["chat", "pages", "calendar", "mail", "tasks", "favorites"], hidden: ["tasks", "favorites"] },
  });
  await command(anna, { action: "profile.sidebarTabLayout", sidebarTabLayout: tabs.DEFAULT_SIDEBAR_TAB_LAYOUT });
  assert.equal((await one<{ sidebar_tab_layout: string | null }>("SELECT sidebar_tab_layout FROM users WHERE id=?", anna.id))?.sidebar_tab_layout, null);
  for (const bad of [null, "pages,chat", { order: ["pages", "pages"], hidden: [] }, { order: ["evil"], hidden: [] }, { order: [], hidden: ["x"] }, { order: [] }])
    await assert.rejects(() => command(anna, { action: "profile.sidebarTabLayout", sidebarTabLayout: bad }), Error, JSON.stringify(bad));
  // The browser's copy.
  pref.setSidebarTabLayoutLocal(mine);
  assert.deepEqual(pref.sidebarTabLayoutPref(), mine);
  pref.setSidebarTabLayoutLocal(undefined);
  assert.deepEqual(pref.sidebarTabLayoutPref(), tabs.DEFAULT_SIDEBAR_TAB_LAYOUT);
});

test("an older answer does not undo a tab choice that is still being saved", async () => {
  const layoutOf = (hidden: string[]) => tabs.sidebarTabLayoutOf({ order: [...tabs.SIDEBAR_TABS], hidden });
  const first = layoutOf(["favorites"]);
  const second = layoutOf([]);
  let answer = () => {};
  const saved = pref.saveSidebarTabLayoutWith(first, async () => {});
  const saving = pref.saveSidebarTabLayoutWith(second, () => new Promise<void>((resolve) => (answer = resolve)));
  await saved;
  pref.receiveSidebarTabLayout(first);
  assert.deepEqual(pref.sidebarTabLayoutPref(), second);
  answer();
  await saving;
  // Afterwards the server's word counts again (another device).
  pref.receiveSidebarTabLayout(first);
  assert.deepEqual(pref.sidebarTabLayoutPref(), first);
  // A save that fails is undone.
  await assert.rejects(pref.saveSidebarTabLayoutWith(second, () => Promise.reject(new Error("offline"))));
  assert.deepEqual(pref.sidebarTabLayoutPref(), first);
  pref.setSidebarTabLayoutLocal(undefined);
});

test("“unread first” is an icon toggle inside the Chat tab's filter field", () => {
  const nav = readFileSync(new URL("../modules/chat/ui/chat-nav.tsx", import.meta.url), "utf8");
  const field = nav.slice(nav.indexOf('className="tree-filter chat-nav-filter"'));
  const toggle = field.slice(field.indexOf("chat-nav-unread-first"), field.indexOf("</button>"));
  // Inside the field: the button comes before the field's closing tag.
  assert.ok(field.indexOf("chat-nav-unread-first") < field.indexOf("</div>"));
  assert.match(toggle, /aria-pressed=\{unreadFirst\}/);
  assert.match(toggle, /aria-label=\{t\("Ungelesene zuerst", "Unread first"\)\}/);
  assert.match(toggle, /title=\{t\("Ungelesene zuerst", "Unread first"\)\}/);
  assert.match(toggle, /<SortDescending /);
  assert.doesNotMatch(toggle, /style=/);
  const css = readFileSync(new URL("../modules/chat/ui/chat.css", import.meta.url), "utf8");
  assert.match(css, /\.chat-nav-unread-first\.active \{[^}]*color: var\(--blue\)/);
  assert.match(css, /\.chat-nav-unread-first::after \{[^}]*44px/);
});

test("tab names: all while every full name fits, else the chosen one's, else icons; never cut; no flicker at the edge", () => {
  const { sidebarTabLabels: labels, sidebarTabWidths: widths, SIDEBAR_TAB_LABELS_SLACK: slack } = tabs;
  // The phone's drawer: 16 px padding, a 15 px icon, 4 px gap, 40 px minimum; six names.
  const names = [44, 30, 60, 28, 63, 65];
  const need = widths({ names, active: 2, icon: 15, padding: 16, gap: 4, between: 0, min: 40 });
  assert.equal(need.all, names.reduce((s, w) => s + 35 + w, 0));
  assert.equal(need.active, 5 * 40 + 35 + 60);
  // Chosen tab "Mail" (short): less room needed than for "Kalender".
  assert.ok(widths({ names, active: 3, icon: 15, padding: 16, gap: 4, between: 0, min: 40 }).active < need.active);
  // Gaps between the tabs count.
  assert.equal(widths({ names, active: 2, icon: 15, padding: 16, gap: 4, between: 2, min: 40 }).active, need.active + 10);
  // 338 px (a 390 px phone): only the chosen tab named.
  assert.equal(labels({ width: 338, ...need, current: null }), "active");
  assert.equal(labels({ width: need.all, ...need, current: null }), "all");
  assert.equal(labels({ width: need.active - 1, ...need, current: null }), "icons");
  // Growing past the edge by less than the slack keeps what shows; shrinking below it drops at once.
  assert.equal(labels({ width: need.all + slack - 1, ...need, current: "active" }), "active");
  assert.equal(labels({ width: need.all + slack, ...need, current: "active" }), "all");
  assert.equal(labels({ width: need.all - 1, ...need, current: "all" }), "active");
  assert.equal(labels({ width: need.active + 2, ...need, current: "icons" }), "icons");
  assert.equal(labels({ width: need.active, ...need, current: "active" }), "active");
});
