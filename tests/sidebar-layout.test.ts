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
  type SidebarLayout,
  type SidebarLayoutOp,
} from "../modules/shared/sidebar-layout";
import { sidebarTabLayoutOf } from "../modules/chat/sidebar-tabs";
import {
  STALE_ATTEMPTS,
  STALL_RETRY_MS,
  createSidebarLayoutStore,
  storeSidebarTabId,
  storedSidebarTabId,
} from "../modules/app-shell/ui/sidebar/sidebar-layout-client";
import { shortcutAvailability } from "../modules/app-shell/ui/sidebar/shortcut-availability";
import { hasStatus } from "./helpers/rejection";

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

test("refused as stale every time: the edit fails with the 409, the change stays shown and is sent with the next edit", async () => {
  const store = createSidebarLayoutStore({ wait: async () => {} });
  store.fromServer(defaultSidebarLayout());
  const s = server(defaultSidebarLayout());
  s.state.conflicts = STALE_ATTEMPTS;
  await assert.rejects(
    store.edit(moveTabOp("meetings", { calendar: true }, -1), s.transport),
    (e: Error) => hasStatus(e, 409),
  );
  assert.equal(s.state.saves, STALE_ATTEMPTS);
  assert.equal(store.stalled(), true);
  assert.deepEqual(ids(store.layout()), ["meetings", "home"], "still shown");
  assert.deepEqual(ids(s.state.layout), ["home", "meetings"]);
  await store.edit(renameOp("home", "Mine"), s.transport);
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

test("two opposite moves, the first refused as stale every time: nothing settles out of turn, the last choice wins", async () => {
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
  await left;
  assert.deepEqual(
    settled,
    ["left failed"],
    "the second move waits behind the first",
  );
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
  await right;
  assert.deepEqual(settled, ["left failed", "right saved"]);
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
  assert.equal(await first, "failed");
  assert.deepEqual(ids(store.layout()), ["meetings", "c", "home"]);
  assert.equal(store.stalled(), true);
  assert.deepEqual(
    clock.queue.map((t) => t.ms),
    [STALL_RETRY_MS[0]],
    "one retry scheduled",
  );
  // The other device is quiet now; only the timer runs.
  clock.queue[0].run();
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
  assert.equal(await edit, "failed");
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
  while (store.pendingCount()) await new Promise((r) => setImmediate(r));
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
  assert.equal(
    await settledOf(
      store.edit(moveTabOp("meetings", { calendar: true }, -1), s.transport),
    ),
    "failed",
  );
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
  assert.equal(most, 1, "one save at a time");
  assert.deepEqual(ids(s.state.layout), ["meetings", "c", "home"]);
});
