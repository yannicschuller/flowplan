// The person's sidebar (modules/shared/sidebar-layout.ts): the default with
// its fixed ids, the strict write schema and its caps, the lenient reader
// that keeps what a newer version wrote, the older tab layout both ways,
// which tabs show, and the browser's queue of named changes
// (modules/app-shell/ui/sidebar/sidebar-layout-client.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { JsonValue } from "../modules/shared/json-value";
import {
  defaultSidebarLayout,
  isDefaultSidebarLayout,
  legacyTabLayoutOf,
  moveSidebarLayoutTab,
  moveTabOp,
  resolveSidebarTabId,
  sameSidebarLayout,
  sidebarLayoutFromLegacy,
  sidebarLayoutInput,
  sidebarLayoutOf,
  sidebarLayoutSchema,
  stackedSidebarTabs,
  visibleSidebarTabs,
  withLegacyTabOrder,
  SIDEBAR_LAYOUT_MAX,
  addRowOp,
  findSidebarRow,
  moveRowOp,
  moveRowToTabOp,
  newActionShortcut,
  newPageShortcut,
  newSection,
  removeRowOp,
  setLimitOp,
  sidebarLayoutProblem,
  isStoredSidebarTab,
  shownLimit,
  sidebarRowTwin,
  newDatabaseViewSection,
  sectionDefaultLimit,
  sectionKindAvailable,
  LIMITED_SECTIONS,
  addTabOp,
  newCustomTab,
  presetTab,
  renameTabOp,
  setTabIconOp,
  removeTabOp,
  removableSidebarTab,
  neighbourSidebarTab,
  offeredSidebarPresets,
  sidebarTabRowIds,
  SidebarTabChangedError,
  type SidebarLayout,
  type SidebarLayoutOp,
} from "../modules/shared/sidebar-layout";
import { sidebarTabLayoutOf } from "../modules/chat/sidebar-tabs";
import {
  STALE_ATTEMPTS,
  STALL_RETRY_MS,
  SidebarLayoutRefusedError,
  createSidebarLayoutStore,
  storeSidebarTabId,
  storedSidebarTabId,
} from "../modules/app-shell/ui/sidebar/sidebar-layout-client";
import { shortcutAvailability } from "../modules/app-shell/ui/sidebar/shortcut-availability";
import { hasStatus } from "./helpers/rejection";
import { upcomingEntries } from "../modules/app-shell/ui/sidebar/upcoming-entries";
import { addTabAndChoose, createSelectionRevision, mountTabSelection, newSidebarMount, removeTabAndChoose, tabSelectionMounted, type TabSelection } from "../modules/app-shell/ui/sidebar/sidebar-tab-selection";

const ids = (layout: SidebarLayout) => layout.tabs.map((tab) => tab.id);
const withTabs = (
  layout: SidebarLayout,
  tabs: SidebarLayout["tabs"],
): SidebarLayout => ({ ...layout, tabs });
const customTab = (id: string) => ({
  id,
  kind: "custom",
  name: id,
  shortcuts: [],
  sections: [],
});

const untilStalled = async (store: { stalled: () => boolean }) => {
  while (!store.stalled()) await new Promise((r) => setImmediate(r));
};
test("the default: Home with its shortcuts and sections, then Meetings, every id fixed", () => {
  const layout = defaultSidebarLayout();
  assert.deepEqual(ids(layout), ["home", "meetings"]);
  assert.deepEqual(
    layout.tabs[0].shortcuts.map((s) => [s.id, s.action]),
    [
      ["sc-home", "home"],
      ["sc-meetings", "meetings"],
      ["sc-inbox", "inbox"],
      ["sc-tasks", "tasks"],
      ["sc-library", "library"],
      ["sc-new-page", "newPage"],
    ],
  );
  assert.deepEqual(
    layout.tabs[0].sections.map((s) => [s.id, s.kind]),
    [
      ["sec-favorites", "favorites"],
      ["sec-collections", "collections"],
      ["sec-chat", "chat"],
      ["sec-spaces", "spaces"],
    ],
  );
  assert.deepEqual(defaultSidebarLayout(), layout, "the same every time");
  assert.ok(sidebarLayoutSchema.safeParse(layout).success);
  assert.ok(isDefaultSidebarLayout(sidebarLayoutOf(JSON.stringify(layout))));
  // Key order does not matter.
  const reordered = JSON.parse(`{"tabs":${JSON.stringify(layout.tabs)},"v":1}`);
  assert.ok(sameSidebarLayout(sidebarLayoutOf(reordered), layout));
});

test("writes are validated strictly: caps, unique ids, required references", () => {
  const ok = (value: JsonValue) => sidebarLayoutSchema.safeParse(value).success;
  const base = defaultSidebarLayout();
  assert.equal(ok({ ...base, v: 2 }), false, "unknown version");
  assert.equal(ok(withTabs(base, [])), false, "no tab");
  assert.equal(
    ok(
      withTabs(
        base,
        Array.from({ length: 13 }, (_, i) => customTab(`t${i}`)),
      ),
    ),
    false,
    "13 tabs",
  );
  assert.equal(
    ok(
      withTabs(
        base,
        Array.from({ length: 12 }, (_, i) => customTab(`t${i}`)),
      ),
    ),
    true,
    "12 tabs",
  );
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `s${i}`, kind: "favorites" }));
  assert.equal(
    ok(withTabs(base, [{ ...customTab("c"), sections: rows(41) }])),
    false,
    "41 rows",
  );
  assert.equal(
    ok(withTabs(base, [{ ...customTab("c"), sections: rows(40) }])),
    true,
    "40 rows",
  );
  assert.equal(
    ok(withTabs(base, [customTab("same"), customTab("same")])),
    false,
    "an id twice",
  );
  assert.equal(
    ok(
      withTabs(base, [
        { ...customTab("c"), sections: [{ id: "c", kind: "favorites" }] },
      ]),
    ),
    false,
    "a row with its tab's id",
  );
  assert.equal(
    ok(withTabs(base, [customTab("bad id!")])),
    false,
    "an id with spaces",
  );
  assert.equal(
    ok(withTabs(base, [customTab("x".repeat(25))])),
    false,
    "an id of 25 characters",
  );
  let deep: JsonValue = [];
  for (let i = 0; i < 40; i++) deep = [deep];
  assert.throws(
    () => sidebarLayoutInput.parse({ ...base, extra: deep }),
    z.ZodError,
    "an unknown field nested 40 levels deep",
  );
  assert.throws(
    () => sidebarLayoutInput.parse({ ...base, extra: "x".repeat(9000) }),
    z.ZodError,
    "over 8192 bytes",
  );
  assert.deepEqual(
    sidebarLayoutInput.parse({ ...base, extra: [[1]] }).extra,
    [[1]],
    "a shallow unknown field is kept",
  );
  assert.equal(
    ok(
      withTabs(base, [
        { ...customTab("c"), shortcuts: [{ id: "a", kind: "action" }] },
      ]),
    ),
    false,
    "an action without its name",
  );
  assert.equal(
    ok(
      withTabs(base, [
        {
          ...customTab("c"),
          shortcuts: [{ id: "p", kind: "page", pageId: "x" }],
        },
      ]),
    ),
    false,
    "a page without its workspace",
  );
  assert.equal(
    ok(
      withTabs(base, [
        {
          ...customTab("c"),
          sections: [
            { id: "d", kind: "databaseView", workspaceId: "w", pageId: "p" },
          ],
        },
      ]),
    ),
    false,
    "a view without its id",
  );
  assert.equal(
    ok(
      withTabs(base, [
        {
          ...customTab("c"),
          sections: [
            {
              id: "d",
              kind: "databaseView",
              workspaceId: "w",
              pageId: "p",
              viewId: "v",
            },
          ],
        },
      ]),
    ),
    true,
  );
  assert.equal(
    ok(
      withTabs(base, [
        {
          ...customTab("c"),
          sections: [{ id: "f", kind: "favorites", limit: 51 }],
        },
      ]),
    ),
    false,
    "a limit over 50",
  );
  // At most 8 KB as JSON.
  const big = withTabs(base, [
    {
      ...customTab("c"),
      sections: rows(40).map((row) => ({ ...row, note: "x".repeat(200) })),
    },
  ]);
  assert.equal(ok(big), false, "over 8 KB");
});

test("unknown kinds and fields pass through, both strictly and leniently", () => {
  const newer = {
    v: 1,
    later: { flag: true },
    tabs: [
      {
        id: "home",
        kind: "home",
        colour: "teal",
        shortcuts: [
          { id: "sc-x", kind: "action", action: "timeline", hint: 1 },
        ],
        sections: [{ id: "sec-x", kind: "galaxy", depth: 3 }],
      },
      { id: "future", kind: "board", shortcuts: [], sections: [] },
    ],
  };
  const parsed = sidebarLayoutSchema.parse(newer);
  assert.deepEqual(parsed, newer, "nothing dropped");
  assert.deepEqual(sidebarLayoutOf(newer), newer);
  assert.deepEqual(
    sidebarLayoutOf(JSON.stringify(newer)),
    newer,
    "from the column",
  );
  // Shown: only what this version knows (the board tab is left out).
  assert.deepEqual(
    visibleSidebarTabs(parsed, { calendar: true }).map((tab) => tab.id),
    ["home"],
  );
  // An older client reorders a known tab beside an unknown one: the unknown stays, with its fields.
  const withMeetings = withTabs(parsed, [
    ...parsed.tabs,
    { id: "meetings", kind: "meetings", shortcuts: [], sections: [] },
  ]);
  const moved = moveSidebarLayoutTab(
    withMeetings,
    "meetings",
    { calendar: true },
    -1,
  );
  assert.deepEqual(ids(moved), ["meetings", "home", "future"]);
  assert.deepEqual(moved.tabs[1], newer.tabs[0]);
  assert.deepEqual(moved.later, { flag: true });
});

test("reading leniently: broken values are the default, broken rows drop out", () => {
  for (const value of [
    null,
    undefined,
    42,
    "",
    "{",
    "[]",
    { v: 1 },
    { v: 1, tabs: [] },
    { tabs: [] },
  ])
    assert.ok(
      isDefaultSidebarLayout(sidebarLayoutOf(value)),
      JSON.stringify(value),
    );
  const salvaged = sidebarLayoutOf({
    v: 1,
    tabs: [
      {
        id: "home",
        kind: "home",
        shortcuts: [
          { id: "a", kind: "action", action: "inbox" },
          { id: "a", kind: "action", action: "home" },
          { kind: "action" },
        ],
        sections: [{ id: "bad id", kind: "x" }],
      },
      { id: "home", kind: "custom", shortcuts: [], sections: [] },
      "nonsense",
    ],
  });
  assert.deepEqual(salvaged, {
    v: 1,
    tabs: [
      {
        id: "home",
        kind: "home",
        shortcuts: [{ id: "a", kind: "action", action: "inbox" }],
        sections: [],
      },
    ],
  });
});

test("the older tab layout both ways: only Home and Meetings carry over", () => {
  const calendarFirst = sidebarTabLayoutOf(
    "calendar,pages,chat,-tasks,-favorites",
  );
  assert.deepEqual(ids(sidebarLayoutFromLegacy(calendarFirst)), [
    "meetings",
    "home",
  ]);
  assert.deepEqual(ids(sidebarLayoutFromLegacy(sidebarTabLayoutOf(null))), [
    "home",
    "meetings",
  ]);
  // Back: Pages and Calendar follow Home and Meetings, everything else stays.
  const homeFirst = defaultSidebarLayout();
  assert.deepEqual(legacyTabLayoutOf(calendarFirst, homeFirst).order, [
    "pages",
    "calendar",
    "chat",
    "tasks",
    "favorites",
  ]);
  assert.deepEqual(
    legacyTabLayoutOf(calendarFirst, homeFirst).hidden,
    calendarFirst.hidden,
  );
  assert.deepEqual(
    legacyTabLayoutOf(calendarFirst, sidebarLayoutFromLegacy(calendarFirst)),
    calendarFirst,
    "unchanged when in step",
  );
  // An older client's order moves only the built-in tabs, in the places they hold.
  const mine = withTabs(homeFirst, [
    homeFirst.tabs[0],
    customTab("mine"),
    homeFirst.tabs[1],
  ]);
  assert.deepEqual(ids(withLegacyTabOrder(mine, calendarFirst)), [
    "meetings",
    "mine",
    "home",
  ]);
  const homeOnly = withTabs(homeFirst, [homeFirst.tabs[0], customTab("mine")]);
  assert.equal(
    withLegacyTabOrder(homeOnly, calendarFirst),
    homeOnly,
    "one built-in tab: nothing to order",
  );
});

test("which tabs show: Meetings with calendar, a custom-only layout as it is, else Home", () => {
  const layout = defaultSidebarLayout();
  assert.deepEqual(
    visibleSidebarTabs(layout, { calendar: true }).map((tab) => tab.id),
    ["home", "meetings"],
  );
  assert.deepEqual(
    visibleSidebarTabs(layout, { calendar: false }).map((tab) => tab.id),
    ["home"],
  );
  // After a reload with calendar off, a layout of custom tabs only keeps them.
  const custom = withTabs(layout, [customTab("a"), customTab("b")]);
  assert.deepEqual(
    visibleSidebarTabs(custom, { calendar: false }).map((tab) => tab.id),
    ["a", "b"],
  );
  // Nothing to show (Meetings alone, calendar off): the default Home stands in, with its fixed id.
  const meetingsOnly = withTabs(layout, [layout.tabs[1]]);
  assert.deepEqual(
    visibleSidebarTabs(meetingsOnly, { calendar: false }).map((tab) => tab.id),
    ["home"],
  );
  // The remembered tab: by its exact id – a custom tab called "pages" or
  // "calendar" is that tab, not Home or Meetings; an unknown or hidden one
  // falls back to the first shown.
  assert.equal(resolveSidebarTabId("pages", ["home", "pages"]), "pages");
  assert.equal(
    resolveSidebarTabId("calendar", ["home", "meetings", "calendar"]),
    "calendar",
  );
  assert.equal(resolveSidebarTabId("meetings", ["home"]), "home");
  assert.equal(resolveSidebarTabId("b", ["a", "b"]), "b");
  assert.equal(
    resolveSidebarTabId(null, ["a", "b"]),
    "a",
    "switching back from the stacked sidebar: the first",
  );
  assert.equal(resolveSidebarTabId("gone", ["a", "b"]), "a");
});

test("moving a tab: by a step among the shown ones, or onto another", () => {
  const layout = withTabs(defaultSidebarLayout(), [
    ...defaultSidebarLayout().tabs,
    customTab("c"),
  ]);
  const shown = { calendar: true };
  assert.deepEqual(ids(moveSidebarLayoutTab(layout, "home", shown, 1)), [
    "meetings",
    "home",
    "c",
  ]);
  assert.deepEqual(
    ids(moveSidebarLayoutTab(layout, "c", shown, { to: "home" })),
    ["c", "home", "meetings"],
  );
  assert.equal(
    moveSidebarLayoutTab(layout, "home", shown, -1),
    layout,
    "nothing before the first",
  );
  assert.equal(moveSidebarLayoutTab(layout, "nope", shown, 1), layout);
  // A hidden tab keeps its place between the shown ones.
  assert.deepEqual(
    ids(moveSidebarLayoutTab(layout, "home", { calendar: false }, 1)),
    ["meetings", "c", "home"],
  );
});

test("a move made again on a newer layout takes the neighbour shown there", () => {
  const start = withTabs(defaultSidebarLayout(), [
    ...defaultSidebarLayout().tabs,
    customTab("x"),
  ]);
  const op = moveTabOp("home", { calendar: true }, 1);
  assert.deepEqual(ids(op.apply(start)), ["meetings", "home", "x"]);
  // Another device removed Meetings before the move was sent.
  const without = withTabs(start, [start.tabs[0], start.tabs[2]]);
  assert.deepEqual(ids(op.apply(without)), ["x", "home"]);
  // A drop onto a tab keeps its target.
  assert.deepEqual(
    ids(moveTabOp("x", { calendar: true }, { to: "home" }).apply(start)),
    ["x", "home", "meetings"],
  );
});

test("a replayed move right (409 after Meetings was removed elsewhere) is sent", async () => {
  const start = withTabs(defaultSidebarLayout(), [
    ...defaultSidebarLayout().tabs,
    customTab("x"),
  ]);
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(start);
  const s = server(withTabs(start, [start.tabs[0], start.tabs[2]]));
  await store.edit(moveTabOp("home", { calendar: true }, 1), s.transport);
  assert.equal(s.state.saves, 2, "refused once, then sent again");
  assert.deepEqual(ids(s.state.layout), ["x", "home"]);
  assert.equal(store.pendingCount(), 0);
});

test("the device remembers the tab by its id, Home too; the older value is turned into an id once", () => {
  const stored = new Map<string, string>();
  const storage = {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => {
      stored.set(k, v);
    },
    removeItem: (k: string) => {
      stored.delete(k);
    },
  };
  storeSidebarTabId("meetings", storage);
  assert.equal(storedSidebarTabId(storage), "meetings");
  storeSidebarTabId("home", storage);
  assert.equal(storedSidebarTabId(storage), "home", "an explicit Home is kept");
  // Never chosen: nothing stored.
  stored.clear();
  assert.equal(storedSidebarTabId(storage), null);
  // Stored by a version before the layout: mapped once and moved to the new key.
  stored.set("flowplan.sidebar-tab", "calendar");
  assert.equal(storedSidebarTabId(storage), "meetings");
  assert.equal(stored.get("flowplan.sidebar-tab"), undefined);
  assert.equal(stored.get("flowplan.sidebar-tab-id"), "meetings");
  stored.clear();
  stored.set("flowplan.sidebar-tab", "pages");
  assert.equal(storedSidebarTabId(storage), "home");
  // From then on ids are exact: a custom tab with the id "pages" stays chosen.
  storeSidebarTabId("pages", storage);
  assert.equal(storedSidebarTabId(storage), "pages");
  assert.equal(
    resolveSidebarTabId(storedSidebarTabId(storage), ["home", "pages"]),
    "pages",
  );
});

// A server for the store: refuses a write made on another layout (409), or
// fails once when told to.
function server(start: SidebarLayout) {
  const state = { layout: start, fail: 0, saves: 0, conflicts: 0 };
  return {
    state,
    transport: {
      save: async (layout: SidebarLayout, base: SidebarLayout) => {
        state.saves++;
        if (state.fail > 0) {
          state.fail--;
          throw Object.assign(new Error("Server error"), { status: 500 });
        }
        // Another device changes the layout just before this write lands.
        if (state.conflicts > 0) {
          state.conflicts--;
          // (a field this version does not know: the tabs stay as they are)
          state.layout = { ...state.layout, touched: state.conflicts };
        }
        if (!sameSidebarLayout(base, state.layout))
          throw Object.assign(new Error("Changed meanwhile"), { status: 409 });
        state.layout = sidebarLayoutSchema.parse(layout);
        return { sidebarLayout: state.layout };
      },
      reload: async () => ({ sidebarLayout: state.layout }),
    },
  };
}
const renameOp = (id: string, name: string): SidebarLayoutOp => ({
  name: "renameTab",
  apply: (layout) =>
    withTabs(
      layout,
      layout.tabs.map((tab) => (tab.id === id ? { ...tab, name } : tab)),
    ),
});

test("queued changes: the first refused as stale (409) – reloaded, both made again on the fresh layout", async () => {
  const store = createSidebarLayoutStore();
  store.fromServer(defaultSidebarLayout());
  // Meanwhile another device added a tab.
  const fresh = withTabs(defaultSidebarLayout(), [
    ...defaultSidebarLayout().tabs,
    customTab("other"),
  ]);
  const s = server(fresh);
  const first = store.edit(
    moveTabOp("meetings", { calendar: true }, -1),
    s.transport,
  );
  const second = store.edit(renameOp("home", "Mine"), s.transport);
  // Shown at once, before the server answers.
  assert.deepEqual(ids(store.layout()), ["meetings", "home"]);
  assert.equal(store.layout().tabs[1].name, "Mine");
  // A bootstrap arriving now is older than what shows: ignored.
  store.fromServer(defaultSidebarLayout());
  assert.deepEqual(ids(store.layout()), ["meetings", "home"]);
  await Promise.all([first, second]);
  assert.deepEqual(
    ids(s.state.layout),
    ["meetings", "home", "other"],
    "the other device's tab is kept",
  );
  assert.equal(s.state.layout.tabs[1].name, "Mine");
  assert.ok(sameSidebarLayout(store.layout(), s.state.layout));
  assert.ok(sameSidebarLayout(store.confirmed(), s.state.layout));
  assert.equal(store.pendingCount(), 0);
});

test("queued changes: the first fails – only it is dropped, the second is saved", async () => {
  const store = createSidebarLayoutStore();
  store.fromServer(defaultSidebarLayout());
  const s = server(defaultSidebarLayout());
  s.state.fail = 1;
  const first = store.edit(
    moveTabOp("meetings", { calendar: true }, -1),
    s.transport,
  );
  const second = store.edit(renameOp("home", "Mine"), s.transport);
  await assert.rejects(first, /Server error/);
  await second;
  assert.deepEqual(
    ids(s.state.layout),
    ["home", "meetings"],
    "the failed move is not on the server",
  );
  assert.equal(s.state.layout.tabs[0].name, "Mine");
  assert.ok(
    sameSidebarLayout(store.layout(), s.state.layout),
    "shown: the confirmed layout, not an older snapshot",
  );
  // Idle again: a bootstrap applies.
  store.fromServer(defaultSidebarLayout());
  assert.ok(isDefaultSidebarLayout(store.layout()));
});

test("a change that changes nothing is not sent", async () => {
  const store = createSidebarLayoutStore();
  const s = server(defaultSidebarLayout());
  await store.edit(moveTabOp("home", { calendar: true }, -1), s.transport);
  assert.equal(s.state.saves, 0);
});

test("two 409s in a row: reloaded, waited and made again each time; the queued edit follows", async () => {
  const waits: number[] = [];
  const store = createSidebarLayoutStore({
    wait: async (ms) => {
      waits.push(ms);
    },
  });
  store.fromServer(defaultSidebarLayout());
  const s = server(defaultSidebarLayout());
  s.state.conflicts = 2;
  const first = store.edit(
    moveTabOp("meetings", { calendar: true }, -1),
    s.transport,
  );
  const second = store.edit(renameOp("home", "Mine"), s.transport);
  await Promise.all([first, second]);
  assert.deepEqual(waits, [100, 200], "a longer wait after each refusal");
  assert.equal(s.state.saves, 4, "3 tries of the move, 1 rename");
  assert.deepEqual(ids(s.state.layout), ["meetings", "home"]);
  assert.equal(
    s.state.layout.touched,
    0,
    "made on the other device's last change",
  );
  assert.equal(s.state.layout.tabs[1].name, "Mine");
  assert.equal(store.pendingCount(), 0);
  assert.ok(sameSidebarLayout(store.layout(), s.state.layout));
});

test("refused as stale every time: the 409 is told, the edit stays unsettled and shown, and is sent with the next edit", async () => {
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(defaultSidebarLayout());
  const s = server(defaultSidebarLayout());
  s.state.conflicts = STALE_ATTEMPTS;
  const told: (Error | JsonValue | undefined)[] = [];
  let settled = false;
  const first = store.edit(moveTabOp("meetings", { calendar: true }, -1), { ...s.transport, stalled: (cause) => told.push(cause) }).finally(() => (settled = true));
  await untilStalled(store);
  assert.equal(told.length, 1);
  assert.ok(hasStatus(told[0], 409));
  assert.equal(settled, false, "not settled at the stall");
  assert.equal(s.state.saves, STALE_ATTEMPTS);
  assert.equal(store.stalled(), true);
  assert.deepEqual(ids(store.layout()), ["meetings", "home"], "still shown");
  assert.deepEqual(ids(s.state.layout), ["home", "meetings"]);
  await store.edit(renameOp("home", "Mine"), s.transport);
  await first;
  assert.deepEqual(ids(s.state.layout), ["meetings", "home"]);
  assert.equal(s.state.layout.tabs[1].name, "Mine");
  assert.equal(store.pendingCount(), 0);
});

test("shortcut availability: Study needs flashcards, Ask the AI, New page the right to create", () => {
  const gates = {
    screen: "home",
    canAsk: true,
    canCreate: true,
    meetings: false,
    library: false,
    flashcards: true,
    placeShown: () => true,
  };
  const all = shortcutAvailability(gates);
  assert.equal(all.study, true);
  assert.equal(all.ask, true);
  assert.equal(all.newPage, true);
  assert.equal(all.meetings, false);
  assert.equal(
    shortcutAvailability({ ...gates, flashcards: false }).study,
    false,
  );
  assert.equal(
    shortcutAvailability({ ...gates, flashcards: false, screen: "study" })
      .study,
    true,
    "while open it stays",
  );
  assert.equal(shortcutAvailability({ ...gates, canAsk: false }).ask, false);
  assert.equal(
    shortcutAvailability({ ...gates, canCreate: false }).newPage,
    false,
  );
  assert.equal(
    shortcutAvailability({ ...gates, placeShown: () => false }).tasks,
    false,
  );
  assert.equal(
    shortcutAvailability({ ...gates, placeShown: () => false, screen: "tasks" })
      .tasks,
    true,
  );
});

test("stacked sidebar: Meetings beside others is left out, alone it shows", () => {
  const layout = defaultSidebarLayout();
  assert.deepEqual(
    stackedSidebarTabs(visibleSidebarTabs(layout, { calendar: true })).map(
      (tab) => tab.id,
    ),
    ["home"],
  );
  const meetingsOnly = withTabs(layout, [layout.tabs[1]]);
  assert.deepEqual(
    stackedSidebarTabs(
      visibleSidebarTabs(meetingsOnly, { calendar: true }),
    ).map((tab) => tab.id),
    ["meetings"],
  );
});

test("two opposite moves, the first refused as stale every time: nothing settles at the stall or out of turn, the last choice wins", async () => {
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(defaultSidebarLayout());
  const s = server(defaultSidebarLayout());
  s.state.conflicts = STALE_ATTEMPTS;
  const settled: string[] = [];
  const left = store
    .edit(moveTabOp("meetings", { calendar: true }, -1), s.transport)
    .then(
      () => settled.push("left saved"),
      () => settled.push("left failed"),
    );
  const right = store
    .edit(moveTabOp("meetings", { calendar: true }, 1), s.transport)
    .then(
      () => settled.push("right saved"),
      () => settled.push("right failed"),
    );
  await untilStalled(store);
  assert.deepEqual(settled, [], "neither settles at the stall");
  assert.equal(store.stalled(), true);
  assert.equal(store.pendingCount(), 2);
  assert.deepEqual(
    ids(store.layout()),
    ["home", "meetings"],
    "shown: both moves, in order",
  );
  const savesBefore = s.state.saves;
  // The next layout from the server starts the queue again, in order.
  store.fromServer(s.state.layout);
  await left;
  await right;
  assert.deepEqual(settled, ["left saved", "right saved"]);
  assert.equal(
    s.state.saves - savesBefore,
    2,
    "both moves sent, the first then the second",
  );
  assert.deepEqual(ids(s.state.layout), ["home", "meetings"]);
  assert.deepEqual(ids(store.layout()), ["home", "meetings"]);
  assert.equal(store.pendingCount(), 0);
  assert.equal(store.stalled(), false);
});

// Timers by hand: what is scheduled, run when the test says.
function timers() {
  const queue: { ms: number; run: () => void; cancelled: boolean }[] = [];
  return {
    queue,
    later: (ms: number, run: () => void) => {
      const entry = { ms, run, cancelled: false };
      queue.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
  };
}
const threeTabs = () =>
  withTabs(defaultSidebarLayout(), [
    ...defaultSidebarLayout().tabs,
    customTab("c"),
  ]);
const settledOf = async (promise: Promise<void>) => {
  try {
    await promise;
    return "saved";
  } catch {
    return "failed";
  }
};

test("a stalled queue starts again by itself once the contention ends: no edit, no bootstrap", async () => {
  const clock = timers();
  const store = createSidebarLayoutStore({
    wait: async () => {},
    later: clock.later,
  });
  store.fromServer(threeTabs());
  const s = server(threeTabs());
  s.state.conflicts = STALE_ATTEMPTS;
  const first = settledOf(
    store.edit(moveTabOp("meetings", { calendar: true }, -1), s.transport),
  );
  const second = settledOf(
    store.edit(moveTabOp("c", { calendar: true }, -1), s.transport),
  );
  await untilStalled(store);
  assert.deepEqual(ids(store.layout()), ["meetings", "c", "home"]);
  assert.equal(store.stalled(), true);
  assert.deepEqual(
    clock.queue.map((t) => t.ms),
    [STALL_RETRY_MS[0]],
    "one retry scheduled",
  );
  // The other device is quiet now; only the timer runs.
  clock.queue[0].run();
  assert.equal(await first, "saved");
  assert.equal(await second, "saved");
  assert.deepEqual(ids(s.state.layout), ["meetings", "c", "home"]);
  assert.equal(store.pendingCount(), 0);
  assert.equal(clock.queue.length, 1, "nothing more scheduled");
});

test("stalls in a row wait longer each time, up to the cap", async () => {
  const clock = timers();
  const store = createSidebarLayoutStore({
    wait: async () => {},
    later: clock.later,
  });
  store.fromServer(defaultSidebarLayout());
  const s = server(defaultSidebarLayout());
  s.state.conflicts = STALE_ATTEMPTS * (STALL_RETRY_MS.length + 1);
  const edit = settledOf(
    store.edit(moveTabOp("meetings", { calendar: true }, -1), s.transport),
  );
  await untilStalled(store);
  for (let i = 0; i < STALL_RETRY_MS.length; i++) {
    clock.queue[i].run();
    // The retry's run of the queue ends in the next stall.
    while (clock.queue.length === i + 1)
      await new Promise((r) => setImmediate(r));
  }
  assert.deepEqual(
    clock.queue.map((t) => t.ms),
    [...STALL_RETRY_MS, STALL_RETRY_MS[STALL_RETRY_MS.length - 1]],
  );
  clock.queue[clock.queue.length - 1].run();
  assert.equal(await edit, "saved");
  assert.deepEqual(ids(s.state.layout), ["meetings", "home"]);
});

test("an edit before the retry cancels it, and a late timer never runs a second queue", async () => {
  const clock = timers();
  const store = createSidebarLayoutStore({
    wait: async () => {},
    later: clock.later,
  });
  store.fromServer(threeTabs());
  const s = server(threeTabs());
  s.state.conflicts = STALE_ATTEMPTS;
  const stalledMove = settledOf(store.edit(moveTabOp("meetings", { calendar: true }, -1), s.transport));
  await untilStalled(store);
  // Saves in flight at once, counted while each one waits.
  let inFlight = 0;
  let most = 0;
  let release: () => void = () => {};
  const slow = {
    save: async (layout: SidebarLayout, base: SidebarLayout) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise<void>((r) => {
        release = r;
      });
      inFlight--;
      return s.transport.save(layout, base);
    },
    reload: s.transport.reload,
  };
  const next = settledOf(
    store.edit(moveTabOp("c", { calendar: true }, -1), slow),
  );
  assert.equal(
    clock.queue[0].cancelled,
    true,
    "the edit started the queue first",
  );
  // A timer that fires anyway (a cancel too late) finds the queue running.
  clock.queue[0].run();
  // The stalled move is saved first, then the new one waits on its save.
  while (inFlight === 0) await new Promise((r) => setImmediate(r));
  release();
  assert.equal(await next, "saved");
  assert.equal(await stalledMove, "saved");
  assert.equal(most, 1, "one save at a time");
  assert.deepEqual(ids(s.state.layout), ["meetings", "c", "home"]);
});

// Rows (P2): each change names its rows by id.
const rowIds = (layout: SidebarLayout, tab: string, list: "shortcuts" | "sections") =>
  layout.tabs.find((t) => t.id === tab)?.[list].map((row) => row.id) ?? [];
const home = (layout: SidebarLayout) => layout.tabs.find((tab) => tab.id === "home")!;

test("adding a row: at the end of its list with the id given when it was made; once only; not to a missing tab", () => {
  const layout = defaultSidebarLayout();
  const study = newActionShortcut("study");
  const op = addRowOp("home", "shortcuts", study);
  const added = op.apply(layout);
  assert.deepEqual(rowIds(added, "home", "shortcuts").slice(-2), ["sc-new-page", study.id]);
  assert.ok(sidebarLayoutSchema.safeParse(added).success);
  assert.equal(op.apply(added), added, "made again after a 409: not added twice");
  assert.equal(addRowOp("gone", "shortcuts", study).apply(layout), layout);
  const page = newPageShortcut("p1", "w1");
  const withPage = addRowOp("meetings", "shortcuts", page).apply(layout);
  assert.deepEqual(withPage.tabs[1].shortcuts, [{ id: page.id, kind: "page", pageId: "p1", workspaceId: "w1" }]);
  const space = newSection("space", "s1");
  assert.deepEqual(addRowOp("home", "sections", space).apply(layout).tabs[0].sections.at(-1), { id: space.id, kind: "space", spaceId: "s1" });
});

test("row changes keep what they do not know: unknown neighbours, fields and kinds", () => {
  const base = defaultSidebarLayout();
  const layout = sidebarLayoutOf({
    ...base,
    tabs: [
      {
        ...base.tabs[0],
        shortcuts: [{ id: "future", kind: "widget", size: 3 }, ...base.tabs[0].shortcuts],
        sections: [...base.tabs[0].sections, { id: "later", kind: "recents", tint: "blue" }],
      },
      base.tabs[1],
    ],
  });
  const moved = moveRowOp("home", "sc-home", -1).apply(layout);
  assert.deepEqual(rowIds(moved, "home", "shortcuts").slice(0, 2), ["sc-home", "future"]);
  assert.deepEqual(home(moved).shortcuts[1], { id: "future", kind: "widget", size: 3 });
  const removed = removeRowOp("home", "sec-chat").apply(layout);
  assert.deepEqual(home(removed).sections.at(-1), { id: "later", kind: "recents", tint: "blue" });
  const limited = setLimitOp("home", "sec-spaces", 5).apply(layout);
  assert.equal(home(limited).sections.find((row) => row.id === "sec-spaces")?.limit, 5);
  assert.deepEqual(home(limited).sections.at(-1), { id: "later", kind: "recents", tint: "blue" });
});

test("moving a row: up and down among the shown rows, onto another, nothing past the ends or when gone", () => {
  const layout = defaultSidebarLayout();
  assert.deepEqual(rowIds(moveRowOp("home", "sc-inbox", -1).apply(layout), "home", "shortcuts").slice(0, 3), ["sc-home", "sc-inbox", "sc-meetings"]);
  assert.deepEqual(rowIds(moveRowOp("home", "sec-favorites", 1).apply(layout), "home", "sections"), ["sec-collections", "sec-favorites", "sec-chat", "sec-spaces"]);
  // The chat is not shown: Move down from Collections passes it.
  const shown = (row: { kind: string }) => row.kind !== "chat";
  assert.deepEqual(rowIds(moveRowOp("home", "sec-collections", 1, shown).apply(layout), "home", "sections"), ["sec-favorites", "sec-chat", "sec-spaces", "sec-collections"]);
  // A drop: after the target moving down, before it moving up.
  assert.deepEqual(rowIds(moveRowOp("home", "sec-favorites", { to: "sec-chat" }).apply(layout), "home", "sections"), ["sec-collections", "sec-chat", "sec-favorites", "sec-spaces"]);
  assert.deepEqual(rowIds(moveRowOp("home", "sec-spaces", { to: "sec-collections" }).apply(layout), "home", "sections"), ["sec-favorites", "sec-spaces", "sec-collections", "sec-chat"]);
  assert.equal(moveRowOp("home", "sc-home", -1).apply(layout), layout);
  assert.equal(moveRowOp("home", "sec-spaces", 1).apply(layout), layout);
  assert.equal(moveRowOp("home", "gone", 1).apply(layout), layout);
  assert.equal(moveRowOp("home", "sec-chat", { to: "sc-home" }).apply(layout), layout, "not into the other list");
});

test("row changes made again on a newer layout: the neighbour shown there, nothing when the row is gone", () => {
  const layout = defaultSidebarLayout();
  // Elsewhere the collections were removed, then this device moves the chat up.
  const newer = removeRowOp("home", "sec-collections").apply(layout);
  assert.deepEqual(rowIds(moveRowOp("home", "sec-chat", -1).apply(newer), "home", "sections"), ["sec-chat", "sec-favorites", "sec-spaces"]);
  // Elsewhere the chat was removed: moving, limiting or moving it to a tab changes nothing.
  const without = removeRowOp("home", "sec-chat").apply(layout);
  for (const op of [moveRowOp("home", "sec-chat", -1), setLimitOp("home", "sec-chat", 3), moveRowToTabOp("home", "sec-chat", "meetings"), removeRowOp("home", "sec-chat")])
    assert.equal(op.apply(without), without, op.name);
  // The target tab was removed elsewhere: the row stays where it is.
  const oneTab = withTabs(layout, [layout.tabs[0]]);
  assert.equal(moveRowToTabOp("home", "sec-chat", "meetings").apply(oneTab), oneTab);
});

test("moving a row to another tab: to the end of the same list there", () => {
  const layout = defaultSidebarLayout();
  const moved = moveRowToTabOp("home", "sec-collections", "meetings").apply(layout);
  assert.deepEqual(rowIds(moved, "home", "sections"), ["sec-favorites", "sec-chat", "sec-spaces"]);
  assert.deepEqual(moved.tabs[1].sections, [{ id: "sec-collections", kind: "collections" }]);
  assert.deepEqual(rowIds(moveRowToTabOp("home", "sc-tasks", "meetings").apply(moved), "meetings", "shortcuts"), ["sc-tasks"]);
  assert.equal(moveRowToTabOp("home", "sec-chat", "home").apply(layout), layout, "its own tab: nothing");
  // With rows the Meetings tab is listed in the stacked sidebar too.
  assert.deepEqual(stackedSidebarTabs(visibleSidebarTabs(moved, { calendar: true })).map((tab) => tab.id), ["home", "meetings"]);
});

test("Show N: set and cleared on sections only", () => {
  const layout = defaultSidebarLayout();
  const five = setLimitOp("home", "sec-favorites", 5).apply(layout);
  assert.equal(home(five).sections[0].limit, 5);
  assert.ok(sidebarLayoutSchema.safeParse(five).success);
  const all = setLimitOp("home", "sec-favorites", undefined).apply(five);
  assert.equal("limit" in home(all).sections[0], false);
  assert.ok(sameSidebarLayout(all, layout));
  assert.equal(setLimitOp("home", "sc-home", 3).apply(layout), layout, "a shortcut has no limit");
});

test("caps: a change that would break one is refused before it shows or is sent, the queue goes on", async () => {
  const full = defaultSidebarLayout();
  full.tabs[1].shortcuts = Array.from({ length: SIDEBAR_LAYOUT_MAX.rows }, () => newActionShortcut("home"));
  assert.equal(sidebarLayoutProblem(full), null);
  const store = createSidebarLayoutStore();
  store.fromServer(full);
  const s = server(full);
  const extra = newActionShortcut("tasks");
  const refused = store.edit(addRowOp("meetings", "shortcuts", extra), s.transport);
  await assert.rejects(refused, (e: Error) => e instanceof SidebarLayoutRefusedError && e.problem === "rows");
  assert.equal(findSidebarRow(store.layout(), extra.id), null, "not shown");
  assert.equal(s.state.saves, 0, "not sent");
  assert.equal(store.pendingCount(), 0);
  // Moving one there from Home is refused too; Home keeps it.
  await assert.rejects(store.edit(moveRowToTabOp("home", "sc-home", "meetings"), s.transport), SidebarLayoutRefusedError);
  assert.ok(findSidebarRow(store.layout(), "sc-home")?.tab.id === "home");
  // The next change goes through.
  await store.edit(removeRowOp("home", "sc-inbox"), s.transport);
  assert.equal(findSidebarRow(s.state.layout, "sc-inbox"), null);
  assert.equal(s.state.layout.tabs[1].shortcuts.length, SIDEBAR_LAYOUT_MAX.rows);
  // Too large: page shortcuts with long ids, up to just below the byte cap.
  const big = defaultSidebarLayout();
  const longPage = (i: number) => ({ id: `p${i}`.padEnd(24, "x"), kind: "page", pageId: `${i}`.padEnd(64, "y"), workspaceId: "w".repeat(64), note: "n".repeat(60) });
  for (let i = 0; sidebarLayoutProblem({ ...big, tabs: [big.tabs[0], { ...big.tabs[1], shortcuts: [...big.tabs[1].shortcuts, longPage(i)] }] }) === null; i++)
    big.tabs[1].shortcuts.push(longPage(i));
  assert.equal(sidebarLayoutProblem(big), null);
  assert.equal(sidebarLayoutProblem(addRowOp("meetings", "shortcuts", longPage(99)).apply(big)), "bytes");
});

test("the Home put in when no tab shows is not the layout's own; a row change names its tab and leaves a hidden tab's row of the same id", () => {
  const base = defaultSidebarLayout();
  // Collections moved to Meetings, then Home removed: only Meetings is left.
  const meetingsOnly = withTabs(base, [{ ...base.tabs[1], sections: [{ id: "sec-collections", kind: "collections" }] }]);
  const shown = visibleSidebarTabs(meetingsOnly, { calendar: false });
  assert.deepEqual(shown.map((tab) => tab.id), ["home"]);
  assert.equal(isStoredSidebarTab(meetingsOnly, shown[0]), false, "the put-in Home is read-only");
  assert.equal(isStoredSidebarTab(base, visibleSidebarTabs(base, { calendar: false })[0]), true);
  // The put-in Home shows sec-collections too: its changes reach nothing.
  for (const op of [removeRowOp("home", "sec-collections"), moveRowOp("home", "sec-collections", 1), setLimitOp("home", "sec-collections", 3), moveRowToTabOp("home", "sec-collections", "meetings")])
    assert.equal(op.apply(meetingsOnly), meetingsOnly, op.name);
  assert.deepEqual(removeRowOp("meetings", "sec-collections").apply(meetingsOnly).tabs[0].sections, []);
});

test("adding what is there already does nothing, also when made again after a 409", async () => {
  const layout = removeRowOp("home", "sec-collections").apply(defaultSidebarLayout());
  // Two devices add Collections on the same layout.
  const s = server(layout);
  const first = createSidebarLayoutStore({ wait: async () => {} });
  const second = createSidebarLayoutStore({ wait: async () => {} });
  first.fromServer(layout);
  second.fromServer(layout);
  await first.edit(addRowOp("home", "sections", newSection("collections")), s.transport);
  await second.edit(addRowOp("meetings", "sections", newSection("collections")), s.transport);
  assert.equal(s.state.layout.tabs.flatMap((tab) => tab.sections).filter((row) => row.kind === "collections").length, 1);
  // A space once in the layout, a place or a page once in a tab.
  const space = addRowOp("home", "sections", newSection("space", "s1")).apply(layout);
  assert.equal(addRowOp("meetings", "sections", newSection("space", "s1")).apply(space), space);
  assert.notEqual(addRowOp("meetings", "sections", newSection("space", "s2")).apply(space), space);
  assert.equal(addRowOp("home", "shortcuts", newActionShortcut("inbox")).apply(layout), layout);
  assert.notEqual(addRowOp("meetings", "shortcuts", newActionShortcut("inbox")).apply(layout), layout);
  const page = addRowOp("home", "shortcuts", newPageShortcut("p1", "w1")).apply(layout);
  assert.equal(addRowOp("home", "shortcuts", newPageShortcut("p1", "w1")).apply(page), page);
  // Unknown kinds (later versions) are not held to this.
  const later = addRowOp("home", "sections", { id: "r1", kind: "later" }).apply(layout);
  assert.notEqual(addRowOp("home", "sections", { id: "r2", kind: "later" }).apply(later), later);
});

test("new section kinds (P4): recents, upcoming, private and shared once in the layout; a database view once per page and view", () => {
  const layout = defaultSidebarLayout();
  for (const kind of ["recents", "upcoming", "private", "shared"]) {
    const once = addRowOp("home", "sections", newSection(kind)).apply(layout);
    assert.notEqual(once, layout, kind);
    assert.equal(addRowOp("meetings", "sections", newSection(kind)).apply(once), once, `${kind} twice`);
    assert.equal(sidebarRowTwin(once, "meetings", "sections", newSection(kind))?.tab.id, "home");
  }
  const view = addRowOp("home", "sections", newDatabaseViewSection("w1", "p1", "v1")).apply(layout);
  assert.equal(addRowOp("meetings", "sections", newDatabaseViewSection("w1", "p1", "v1")).apply(view), view, "same view twice");
  assert.notEqual(addRowOp("home", "sections", newDatabaseViewSection("w1", "p1", "v2")).apply(view), view, "another view");
  assert.notEqual(addRowOp("home", "sections", newDatabaseViewSection("w1", "p2", "v1")).apply(view), view, "another database");
  assert.notEqual(addRowOp("home", "sections", newDatabaseViewSection("w2", "p1", "v1")).apply(view), view, "another workspace");
  // Show N: each lists a limited number.
  for (const kind of ["recents", "upcoming", "databaseView", "private", "shared"]) assert.ok(LIMITED_SECTIONS.includes(kind), kind);
  assert.equal(sectionDefaultLimit("recents"), 5);
  assert.equal(sectionDefaultLimit("upcoming"), 5);
  assert.equal(sectionDefaultLimit("databaseView"), 5);
  assert.equal(sectionDefaultLimit("chat"), 8);
  assert.equal(sectionDefaultLimit("private"), undefined);
  // Stored strictly: a database view names its workspace, page and view.
  const stored = sidebarLayoutInput.parse(view);
  assert.deepEqual(
    stored.tabs[0].sections.at(-1),
    view.tabs[0].sections.at(-1),
  );
  const broken = { ...view, tabs: [{ ...view.tabs[0], sections: [...view.tabs[0].sections.slice(0, -1), { id: "dv", kind: "databaseView", workspaceId: "w1", pageId: "p1" }] }, view.tabs[1]] };
  assert.equal(sidebarLayoutInput.safeParse(broken).success, false);
});

test("which section kinds can show: upcoming with the calendar or meetings, the chat while on, unknown kinds never", () => {
  const all = { calendar: true, chat: true };
  const none = { calendar: false, chat: false };
  for (const kind of ["favorites", "collections", "spaces", "space", "recents", "databaseView", "private", "shared"]) {
    assert.equal(sectionKindAvailable(kind, none), true, kind);
  }
  assert.equal(sectionKindAvailable("upcoming", all), true);
  assert.equal(sectionKindAvailable("upcoming", none), false);
  assert.equal(sectionKindAvailable("chat", all), true);
  assert.equal(sectionKindAvailable("chat", { calendar: true }), false);
  assert.equal(sectionKindAvailable("later", all), false);
});

test("upcoming: running and later meetings and events not over, earliest first, all-day before timed on a day", () => {
  const now = Date.parse("2026-12-17T10:00:00");
  const meeting = (id: string, start: string, end: string, status: "scheduled" | "poll" = "scheduled") =>
    ({ id, title: id, start: Date.parse(start), end: Date.parse(end), timeZone: "UTC", status, series: false, response: null, organizer: true, people: 1, call: false, callRunning: false }) as never;
  const entries = upcomingEntries(
    [meeting("past", "2026-12-17T08:00:00", "2026-12-17T09:00:00"), meeting("live", "2026-12-17T09:30:00", "2026-12-17T10:30:00"), meeting("later", "2026-12-18T09:00:00", "2026-12-18T10:00:00"), meeting("poll", "2026-12-18T11:00:00", "2026-12-18T12:00:00", "poll")],
    [
      { title: "done", day: "2026-12-17", start: "2026-12-17T07:00:00", end: "2026-12-17T08:00:00", timed: true, url: "/#page=a" },
      { title: "allday", day: "2026-12-18", start: "2026-12-18", end: "2026-12-19", timed: false, url: "/#page=b" },
      { title: "yesterday", day: "2026-12-16", start: "2026-12-16", end: "2026-12-17", timed: false, url: "/#page=c" },
      { title: "nolink", day: "2026-12-17", start: "2026-12-17T12:00:00", end: "2026-12-17T13:00:00", timed: true },
    ],
    now,
    "2026-12-17",
  );
  assert.deepEqual(entries.map((e) => e.title), ["live", "allday", "later"]);
  assert.equal(entries[0].live, true);
  assert.equal(entries[1].hash, "#page=b");
});

test("a section kept in a hidden tab is found and brought over with its id and settings", () => {
  const base = defaultSidebarLayout();
  const moved = setLimitOp("meetings", "sec-collections", 5).apply(moveRowToTabOp("home", "sec-collections", "meetings").apply(base));
  const twin = sidebarRowTwin(moved, "home", "sections", newSection("collections"));
  assert.equal(twin?.tab.id, "meetings");
  assert.equal(twin?.row.id, "sec-collections");
  const back = moveRowToTabOp("meetings", "sec-collections", "home").apply(moved);
  assert.deepEqual(back.tabs[0].sections.at(-1), { id: "sec-collections", kind: "collections", limit: 5 });
  assert.deepEqual(back.tabs[1].sections, []);
});

test("Show N as drawn: unset is all or the default, the chat's All (the cap) lists every one", () => {
  assert.equal(shownLimit(undefined), undefined);
  assert.equal(shownLimit(undefined, 8), 8);
  assert.equal(shownLimit(5, 8), 5);
  assert.equal(shownLimit(SIDEBAR_LAYOUT_MAX.limit, 8), undefined);
});

test("adding a tab: at the end with the id it was made with; once only, also after a 409; a built-in kind once", async () => {
  const layout = defaultSidebarLayout();
  const tab = newCustomTab("Projects");
  const added = addTabOp(tab).apply(layout);
  assert.deepEqual(ids(added), ["home", "meetings", tab.id]);
  assert.equal(added.tabs[2].name, "Projects");
  assert.equal(addTabOp(tab).apply(added), added, "made again: nothing");
  assert.equal(addTabOp(presetTab("meetings")).apply(layout), layout, "Meetings is there");
  // Two devices add a tab of their own on the same layout: both stay.
  const s = server(layout);
  const first = createSidebarLayoutStore({ wait: async () => {} });
  const second = createSidebarLayoutStore({ wait: async () => {} });
  first.fromServer(layout);
  second.fromServer(layout);
  const other = newCustomTab("Reading");
  await first.edit(addTabOp(tab), s.transport);
  await second.edit(addTabOp(other), s.transport);
  assert.deepEqual(ids(s.state.layout), ["home", "meetings", tab.id, other.id]);
  // Meetings removed elsewhere, then added back by both: once.
  const without = removeTabOp("meetings", { calendar: true }).apply(layout);
  assert.deepEqual(ids(without), ["home"]);
  const back = addTabOp(presetTab("meetings")).apply(without);
  assert.deepEqual(ids(back), ["home", "meetings"]);
  assert.equal(addTabOp(presetTab("meetings")).apply(back), back);
});

test("the Chat tab takes the chat section along with its id and settings, else gets a new one; it shows only with the chat on", () => {
  const layout = setLimitOp("home", "sec-chat", 4).apply(defaultSidebarLayout());
  const chat = addTabOp(presetTab("chat")).apply(layout);
  assert.deepEqual(ids(chat), ["home", "meetings", "chat"]);
  assert.deepEqual(chat.tabs[2].sections, [{ id: "sec-chat", kind: "chat", limit: 4 }]);
  assert.ok(!chat.tabs[0].sections.some((row) => row.kind === "chat"), "moved, not copied");
  const none = removeRowOp("home", "sec-chat").apply(defaultSidebarLayout());
  const fresh = addTabOp(presetTab("chat")).apply(none);
  assert.equal(fresh.tabs[2].sections.length, 1);
  assert.equal(fresh.tabs[2].sections[0].kind, "chat");
  assert.equal(sidebarLayoutProblem(fresh), null);
  assert.deepEqual(visibleSidebarTabs(chat, { calendar: true }).map((tab) => tab.id), ["home", "meetings"]);
  assert.deepEqual(visibleSidebarTabs(chat, { calendar: true, chat: true }).map((tab) => tab.id), ["home", "meetings", "chat"]);
});

test("the tab cap: a thirteenth tab is refused before it shows or is sent", async () => {
  const full = withTabs(defaultSidebarLayout(), [...defaultSidebarLayout().tabs, ...Array.from({ length: SIDEBAR_LAYOUT_MAX.tabs - 2 }, (_, i) => customTab(`t${i}`))]);
  assert.equal(sidebarLayoutProblem(full), null);
  const store = createSidebarLayoutStore();
  store.fromServer(full);
  const s = server(full);
  await assert.rejects(store.edit(addTabOp(newCustomTab("One more")), s.transport), (e: Error) => e instanceof SidebarLayoutRefusedError && e.problem === "tabs");
  assert.equal(store.layout().tabs.length, SIDEBAR_LAYOUT_MAX.tabs);
  assert.equal(s.state.saves, 0);
});

test("renaming a tab and its icon: trimmed, empty takes the default again; a gone tab is left alone, also when made again", async () => {
  const layout = addTabOp(customTab("t1")).apply(defaultSidebarLayout());
  const named = renameTabOp("home", "  Desk ").apply(layout);
  assert.equal(named.tabs[0].name, "Desk");
  assert.equal("name" in renameTabOp("home", "  ").apply(named).tabs[0], false, "the default name");
  assert.equal(renameTabOp("home", "x".repeat(80)).apply(layout).tabs[0].name?.length, 60);
  assert.equal(renameTabOp("gone", "A").apply(layout), layout);
  const star = setTabIconOp("t1", "star").apply(layout);
  assert.equal(star.tabs[2].icon, "star");
  assert.equal("icon" in setTabIconOp("t1", undefined).apply(star).tabs[2], false);
  assert.equal(setTabIconOp("gone", "star").apply(layout), layout);
  assert.equal(sidebarLayoutProblem(star), null);
  // Renamed here while another device moved the tab (409): made again there.
  const s = server(layout);
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(layout);
  s.state.layout = moveTabOp("t1", { calendar: true }, -1).apply(layout);
  await store.edit(renameTabOp("t1", "Projects"), s.transport);
  assert.deepEqual(ids(s.state.layout), ["home", "t1", "meetings"]);
  assert.equal(s.state.layout.tabs[1].name, "Projects");
  // Removed elsewhere meanwhile: nothing is sent back.
  const store2 = createSidebarLayoutStore({ wait: async () => {} });
  store2.fromServer(s.state.layout);
  s.state.layout = removeTabOp("t1", { calendar: true }).apply(s.state.layout);
  await store2.edit(renameTabOp("t1", "Again"), s.transport);
  assert.deepEqual(ids(s.state.layout), ["home", "meetings"]);
});

test("removing a tab: with its rows; never the last tab that shows; nothing when gone; the remembered tab falls back", () => {
  const layout = addTabOp(customTab("t1")).apply(defaultSidebarLayout());
  const rows = addRowOp("t1", "sections", { id: "sec-favorites2", kind: "recents" }).apply(layout);
  const removed = removeTabOp("t1", { calendar: true }).apply(rows);
  assert.deepEqual(ids(removed), ["home", "meetings"]);
  assert.equal(findSidebarRow(removed, "sec-favorites2"), null);
  // Home removed: its built-in sections are gone, so "Add section" offers them as new.
  const noHome = removeTabOp("home", { calendar: true }).apply(layout);
  assert.deepEqual(ids(noHome), ["meetings", "t1"]);
  assert.equal(findSidebarRow(noHome, "sec-spaces"), null);
  assert.notEqual(addRowOp("t1", "sections", newSection("spaces")).apply(noHome), noHome);
  // The last tab that shows stays: Meetings hidden without the calendar.
  const two = withTabs(layout, [layout.tabs[1], layout.tabs[2]]);
  assert.equal(removeTabOp("t1", { calendar: false }).apply(two), two);
  assert.equal(removableSidebarTab(two, "t1", { calendar: false }), false);
  assert.equal(removableSidebarTab(two, "t1", { calendar: true }), true);
  assert.deepEqual(ids(removeTabOp("meetings", { calendar: false }).apply(two)), ["t1"], "a hidden tab may go");
  const one = withTabs(layout, [layout.tabs[0]]);
  assert.equal(removeTabOp("home", { calendar: true }).apply(one), one);
  assert.equal(removeTabOp("gone", { calendar: true }).apply(layout), layout);
  // The neighbour shown after the chosen tab goes: right, else left.
  assert.equal(neighbourSidebarTab(["home", "t1", "meetings"], "t1"), "meetings");
  assert.equal(neighbourSidebarTab(["home", "t1"], "t1"), "home");
  assert.equal(neighbourSidebarTab(["home"], "gone"), null);
  // Another device remembered the removed tab: the first that shows.
  assert.equal(resolveSidebarTabId("t1", visibleSidebarTabs(removed, { calendar: true }).map((tab) => tab.id)), "home");
});

test("a delete confirmed for a tab that got rows since (another device) deletes nothing, is dropped and the queue goes on", async () => {
  const layout = defaultSidebarLayout();
  const s = server(layout);
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(layout);
  const meetings = layout.tabs[1];
  // Device B adds a section to Meetings before A's delete lands.
  s.state.layout = addRowOp("meetings", "sections", { id: "b-recents", kind: "recents" }).apply(layout);
  const removed = store.edit(removeTabOp("meetings", { calendar: true }, sidebarTabRowIds(meetings)), s.transport);
  const next = store.edit(renameTabOp("home", "Desk"), s.transport);
  await assert.rejects(removed, (e: Error) => e instanceof SidebarTabChangedError && e.tabId === "meetings");
  await next;
  assert.deepEqual(ids(s.state.layout), ["home", "meetings"], "nothing deleted");
  assert.deepEqual(s.state.layout.tabs[1].sections.map((row) => row.id), ["b-recents"]);
  assert.equal(s.state.layout.tabs[0].name, "Desk", "the next change is saved");
  assert.equal(store.pendingCount(), 0);
  assert.equal(store.stalled(), false);
  assert.deepEqual(ids(store.layout()), ["home", "meetings"]);
  // Rows seen at the confirmation, or fewer since: it deletes.
  const seen = sidebarTabRowIds(s.state.layout.tabs[1]);
  await store.edit(removeTabOp("meetings", { calendar: true }, seen), s.transport);
  assert.deepEqual(ids(s.state.layout), ["home"]);
  // Already changed in what shows: refused at once, nothing queued.
  const shown = addRowOp("meetings", "sections", { id: "c1", kind: "recents" }).apply(layout);
  const local = createSidebarLayoutStore();
  local.fromServer(shown);
  await assert.rejects(local.edit(removeTabOp("meetings", { calendar: true }, []), server(shown).transport), SidebarTabChangedError);
  assert.equal(local.pendingCount(), 0);
});

test("presets are offered only while their fixed id is free; taken during a replay, adding one does nothing", () => {
  const base = defaultSidebarLayout();
  const both = { calendar: true, chat: true };
  assert.deepEqual(offeredSidebarPresets(base, both), ["chat"]);
  const noMeetings = withTabs(base, [base.tabs[0]]);
  assert.deepEqual(offeredSidebarPresets(noMeetings, both), ["meetings", "chat"]);
  assert.deepEqual(offeredSidebarPresets(noMeetings, { calendar: false }), []);
  // A custom tab called "meetings", a row called "chat": neither is offered.
  const taken = withTabs(base, [{ ...base.tabs[0], sections: [...base.tabs[0].sections, { id: "chat", kind: "recents" }] }, customTab("meetings")]);
  assert.deepEqual(offeredSidebarPresets(taken, both), []);
  assert.equal(addTabOp(presetTab("meetings")).apply(taken), taken);
  assert.equal(addTabOp(presetTab("chat")).apply(taken), taken);
  // A row with the fixed id appears only on the fresh base: nothing added.
  const rowTaken = addRowOp("home", "shortcuts", { id: "meetings", kind: "action", action: "inbox2" }).apply(noMeetings);
  assert.equal(addTabOp(presetTab("meetings")).apply(rowTaken), rowTaken);
});

test("the delete hands over the layout it was made on: after a 409 the neighbours there", async () => {
  const mine = withTabs(defaultSidebarLayout(), [customTab("a"), customTab("b"), customTab("c")]);
  const s = server(mine);
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(mine);
  // Another device saved C, B, A first.
  s.state.layout = withTabs(mine, [customTab("c"), customTab("b"), customTab("a")]);
  // What shows here: B's right neighbour is C.
  assert.equal(neighbourSidebarTab(ids(mine), "b"), "c");
  let base: SidebarLayout | null = null;
  await store.edit(removeTabOp("b", { calendar: true }, [], (made) => (base = made)), s.transport);
  assert.deepEqual(ids(s.state.layout), ["c", "a"]);
  assert.ok(base);
  assert.equal(neighbourSidebarTab(ids(base), "b"), "a", "on the layout changed, its right neighbour is A");
});

// The mounted sidebar's choices, as the hook counts them: no storage
// unless given (a device's, shared by two mounts).
function chooser(first: string, device: { stored: string | null } = { stored: null }) {
  const counter = createSelectionRevision();
  const mount = newSidebarMount();
  const state = { chosen: first, unmount: mountTabSelection(mount) };
  const selection: TabSelection = {
    pick: (tab) => {
      counter.bump();
      state.chosen = tab;
      device.stored = tab;
    },
    revision: counter.revision,
    active: () => tabSelectionMounted(mount),
  };
  return { state, selection };
}

test("a preset add that stalls settles only when it leaves the queue: taken by then, the tab chosen before shows again", async () => {
  const clock = timers();
  const store = createSidebarLayoutStore({ wait: async () => {}, later: clock.later });
  const start = withTabs(defaultSidebarLayout(), [defaultSidebarLayout().tabs[0]]);
  store.fromServer(start);
  const s = server(start);
  s.state.conflicts = STALE_ATTEMPTS;
  const { state, selection } = chooser("home");
  let settled = false;
  const added = addTabAndChoose(presetTab("meetings"), { before: "home", edit: (op) => store.edit(op, s.transport), layoutNow: store.layout, selection }).finally(() => (settled = true));
  await untilStalled(store);
  assert.equal(state.chosen, "meetings", "chosen at once");
  assert.equal(settled, false, "the stall does not settle it");
  // Another device makes a tab of its own with the id "meetings".
  s.state.layout = withTabs(s.state.layout, [...s.state.layout.tabs, customTab("meetings")]);
  clock.queue[0].run();
  await added;
  assert.equal(state.chosen, "home");
  assert.deepEqual(ids(s.state.layout), ["home", "meetings"]);
  assert.equal(s.state.layout.tabs[1].kind, "custom");
  assert.equal(store.pendingCount(), 0);
});

test("a delete that stalls, then finds rows added meanwhile, rejects its caller with SidebarTabChangedError", async () => {
  const clock = timers();
  const store = createSidebarLayoutStore({ wait: async () => {}, later: clock.later });
  const start = addTabOp(customTab("t1")).apply(defaultSidebarLayout());
  store.fromServer(start);
  const s = server(start);
  s.state.conflicts = STALE_ATTEMPTS;
  const { state, selection } = chooser("t1");
  const removed = removeTabAndChoose("t1", { available: { calendar: true }, seen: [], shown: ["home", "meetings", "t1"], chosen: "t1", edit: (op) => store.edit(op, s.transport), selection });
  const outcome = removed.then(
    () => "saved",
    (e: Error) => e,
  );
  await untilStalled(store);
  assert.equal(state.chosen, "meetings", "its neighbour at once");
  s.state.layout = addRowOp("t1", "sections", { id: "late", kind: "recents" }).apply(s.state.layout);
  clock.queue[0].run();
  const result = await outcome;
  assert.ok(result instanceof SidebarTabChangedError);
  assert.deepEqual(ids(s.state.layout), ["home", "meetings", "t1"], "nothing deleted");
  assert.equal(store.pendingCount(), 0);
});

test("a delete made again on a reordered layout chooses its neighbour there, unless a tab was chosen meanwhile", async () => {
  const mine = withTabs(defaultSidebarLayout(), [customTab("a"), customTab("b"), customTab("c")]);
  const run = async (choose: (selection: TabSelection) => void) => {
    const s = server(mine);
    const store = createSidebarLayoutStore({ wait: async () => {} });
    store.fromServer(mine);
    // Another device saved B, A, C first: A's right neighbour there is C.
    s.state.layout = withTabs(mine, [customTab("b"), customTab("a"), customTab("c")]);
    const { state, selection } = chooser("a");
    const removed = removeTabAndChoose("a", { available: { calendar: true }, seen: [], shown: ["a", "b", "c"], chosen: "a", edit: (op) => store.edit(op, s.transport), selection });
    assert.equal(state.chosen, "b", "its neighbour here, at once");
    choose(selection);
    await removed;
    assert.deepEqual(ids(s.state.layout), ["b", "c"]);
    return state.chosen;
  };
  assert.equal(await run(() => {}), "c", "corrected from the layout the delete was made on");
  assert.equal(
    await run((selection) => {
      selection.pick("c");
      selection.pick("b");
    }),
    "b",
    "C then B chosen by hand: B stays",
  );
});

test("a correction from a sidebar that was mounted again chooses and stores nothing", async () => {
  const mine = withTabs(defaultSidebarLayout(), [customTab("a"), customTab("b"), customTab("c"), customTab("d")]);
  const s = server(mine);
  // One store for the document, shared by both mounts of the shell.
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(mine);
  s.state.layout = withTabs(mine, [customTab("b"), customTab("a"), customTab("c"), customTab("d")]);
  const device = { stored: "a" as string | null };
  const first = chooser("a", device);
  const removed = removeTabAndChoose("a", { available: { calendar: true }, seen: [], shown: ["a", "b", "c", "d"], chosen: "a", edit: (op) => store.edit(op, s.transport), selection: first.selection });
  assert.equal(device.stored, "b");
  // The shell mounts again; the person picks D there.
  first.state.unmount();
  const second = chooser("b", device);
  second.selection.pick("d");
  await removed;
  assert.deepEqual(ids(s.state.layout), ["b", "c", "d"]);
  assert.equal(device.stored, "d", "the old mount's neighbour (C) is not stored");
  assert.equal(second.state.chosen, "d");
  // Mounted, the same delete corrects to C (the regression's other side).
  const s2 = server(mine);
  const store2 = createSidebarLayoutStore({ wait: async () => {} });
  store2.fromServer(mine);
  s2.state.layout = withTabs(mine, [customTab("b"), customTab("a"), customTab("c"), customTab("d")]);
  const live = chooser("a");
  await removeTabAndChoose("a", { available: { calendar: true }, seen: [], shown: ["a", "b", "c", "d"], chosen: "a", edit: (op) => store2.edit(op, s2.transport), selection: live.selection });
  assert.equal(live.state.chosen, "c");
});
