// profile.sidebarLayout (modules/app-shell/user-sidebar-layout.ts): the
// default as NULL, a write on an older layout refused (409), a malformed or
// oversized one refused (400) without touching what is stored, the reset,
// and the older profile.sidebarTabLayout kept in step both ways.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasStatus, statusOrZod } from "./helpers/rejection";
import type { Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-sidebar-layout-"),
);
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { commandActionNames } = await import("../modules/api/openapi");
const {
  defaultSidebarLayout,
  moveSidebarLayoutTab,
  sameSidebarLayout,
  sidebarLayoutSchema,
} = await import("../modules/shared/sidebar-layout");

const account = async (name: string): Promise<Identity> => {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@example.test`,
  );
  return {
    id: uid,
    name,
    email: `${name}@example.test`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
};
const stored = async (userId: string) =>
  await one<{
    sidebar_layout: string | null;
    sidebar_layout_set: number | null;
    sidebar_tab_layout: string | null;
  }>(
    "SELECT sidebar_layout,sidebar_layout_set,sidebar_tab_layout FROM users WHERE id=?",
    userId,
  );
const layoutOf = (value: JsonValue) => sidebarLayoutSchema.parse(value);

test("profile.sidebarLayout: default, stale base, invalid writes, reset", async () => {
  assert.ok(commandActionNames.includes("profile.sidebarLayout"));
  assert.ok(commandActionNames.includes("profile.sidebarLayoutState"));
  const anna = await account("layout-anna"),
    ben = await account("layout-ben");
  const wid = await createWorkspace(anna.id, "Layout");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  const start = defaultSidebarLayout();
  const boot = await bootstrap(anna, wid);
  assert.deepEqual(boot.sidebarLayout, start, "never saved: the default");

  // Meetings first, made on the layout in effect.
  const meetingsFirst = moveSidebarLayoutTab(
    start,
    "meetings",
    { calendar: true },
    -1,
  );
  const answer = await command(anna, {
    action: "profile.sidebarLayout",
    sidebarLayout: meetingsFirst,
    base: start,
  });
  const saved = z
    .object({ sidebarLayout: sidebarLayoutSchema })
    .parse(answer).sidebarLayout;
  assert.ok(sameSidebarLayout(saved, meetingsFirst));
  assert.equal((await stored(anna.id))?.sidebar_layout_set, 1);
  assert.ok(
    sameSidebarLayout(
      layoutOf(JSON.parse((await stored(anna.id))?.sidebar_layout ?? "")),
      meetingsFirst,
    ),
  );
  assert.deepEqual((await bootstrap(anna, wid)).sidebarLayout, meetingsFirst);
  assert.deepEqual(
    (await bootstrap(ben, wid)).sidebarLayout,
    start,
    "only for that person",
  );
  assert.deepEqual(
    await command(anna, { action: "profile.sidebarLayoutState" }),
    { sidebarLayout: meetingsFirst },
  );

  // Another tab still on the old layout: refused, nothing written.
  const renamed = {
    ...start,
    tabs: [{ ...start.tabs[0], name: "Mine" }, start.tabs[1]],
  };
  await assert.rejects(
    () =>
      command(anna, {
        action: "profile.sidebarLayout",
        sidebarLayout: renamed,
        base: start,
      }),
    (e) => hasStatus(e, 409),
  );
  assert.deepEqual((await bootstrap(anna, wid)).sidebarLayout, meetingsFirst);

  // Malformed or over the caps: 400, the stored bytes unchanged.
  const before = (await stored(anna.id))?.sidebar_layout;
  const tooMany = {
    v: 1,
    tabs: Array.from({ length: 13 }, (_, i) => ({
      id: `t${i}`,
      kind: "custom",
      shortcuts: [],
      sections: [],
    })),
  };
  const tooBig = {
    v: 1,
    tabs: [
      {
        id: "c",
        kind: "custom",
        shortcuts: [],
        sections: Array.from({ length: 40 }, (_, i) => ({
          id: `s${i}`,
          kind: "favorites",
          note: "x".repeat(200),
        })),
      },
    ],
  };
  for (const bad of [
    tooMany,
    tooBig,
    { v: 1, tabs: [] },
    {
      v: 1,
      tabs: [
        { id: "a", kind: "home", shortcuts: [], sections: [] },
        { id: "a", kind: "home", shortcuts: [], sections: [] },
      ],
    },
    "home,meetings",
    42,
  ])
    await assert.rejects(
      () =>
        command(anna, {
          action: "profile.sidebarLayout",
          sidebarLayout: bad,
          base: meetingsFirst,
        }),
      statusOrZod(400),
      JSON.stringify(bad).slice(0, 60),
    );
  assert.equal((await stored(anna.id))?.sidebar_layout, before);

  // Unknown kinds and fields are kept as written.
  const newer = {
    ...meetingsFirst,
    tabs: [
      ...meetingsFirst.tabs,
      {
        id: "future",
        kind: "board",
        colour: "teal",
        shortcuts: [],
        sections: [{ id: "g", kind: "galaxy", depth: 2 }],
      },
    ],
  };
  await command(anna, {
    action: "profile.sidebarLayout",
    sidebarLayout: newer,
    base: meetingsFirst,
  });
  assert.deepEqual((await bootstrap(anna, wid)).sidebarLayout, newer);

  // An unknown row (a later version's) beside known ones: a client that
  // swaps two known rows keeps it in its place, with its fields.
  const unknownRow = { id: "u1", kind: "widget", size: 3 };
  const withUnknownRow = layoutOf({
    ...newer,
    tabs: newer.tabs.map((tab) =>
      tab.id === "home"
        ? {
            ...tab,
            shortcuts: [
              tab.shortcuts[0],
              unknownRow,
              ...tab.shortcuts.slice(1),
            ],
          }
        : tab,
    ),
  });
  await command(anna, {
    action: "profile.sidebarLayout",
    sidebarLayout: withUnknownRow,
    base: newer,
  });
  const read = layoutOf(
    z
      .object({ sidebarLayout: z.custom<JsonValue>() })
      .parse(await command(anna, { action: "profile.sidebarLayoutState" }))
      .sidebarLayout,
  );
  const reordered = {
    ...read,
    tabs: read.tabs.map((tab) => {
      if (tab.id !== "home") return tab;
      const rows = [...tab.shortcuts];
      const library = rows.findIndex((row) => row.id === "sc-library");
      const tasks = rows.findIndex((row) => row.id === "sc-tasks");
      [rows[library], rows[tasks]] = [rows[tasks], rows[library]];
      return { ...tab, shortcuts: rows };
    }),
  };
  await command(anna, {
    action: "profile.sidebarLayout",
    sidebarLayout: reordered,
    base: read,
  });
  const home = (await bootstrap(anna, wid)).sidebarLayout?.tabs.find(
    (tab) => tab.id === "home",
  );
  assert.deepEqual(
    home?.shortcuts.slice(0, 4).map((row) => row.id),
    ["sc-library", "u1", "sc-tasks", "sc-new-page"],
  );
  assert.deepEqual(home?.shortcuts[1], unknownRow);

  // Without a base (a write or the reset): refused (400), nothing written –
  // a client with a stale copy cannot overwrite another device's change.
  const kept = (await stored(anna.id))?.sidebar_layout;
  for (const sidebarLayout of [start, null])
    await assert.rejects(
      () => command(anna, { action: "profile.sidebarLayout", sidebarLayout }),
      statusOrZod(400),
    );
  assert.equal((await stored(anna.id))?.sidebar_layout, kept);

  // Reset (null) and a layout equal to the default: stored as NULL, kept as "set".
  await command(anna, {
    action: "profile.sidebarLayout",
    sidebarLayout: null,
    base: reordered,
  });
  assert.deepEqual(await stored(anna.id), {
    sidebar_layout: null,
    sidebar_layout_set: 1,
    sidebar_tab_layout: null,
  });
  assert.deepEqual((await bootstrap(anna, wid)).sidebarLayout, start);
  await command(anna, {
    action: "profile.sidebarLayout",
    sidebarLayout: meetingsFirst,
    base: start,
  });
  await command(anna, {
    action: "profile.sidebarLayout",
    sidebarLayout: start,
    base: meetingsFirst,
  });
  assert.equal((await stored(anna.id))?.sidebar_layout, null);
});

test("the older profile.sidebarTabLayout and the layout stay in step both ways", async () => {
  const cleo = await account("layout-cleo");
  const wid = await createWorkspace(cleo.id, "Legacy");
  const start = defaultSidebarLayout();
  const legacyOrder = async () =>
    (await bootstrap(cleo, wid)).sidebarTabLayout?.order.filter(
      (tab) => tab === "pages" || tab === "calendar",
    );
  // Never saved: the older order converts on read, nothing is written.
  await command(cleo, {
    action: "profile.sidebarTabLayout",
    sidebarTabLayout: {
      order: ["calendar", "pages", "chat", "tasks", "favorites"],
      hidden: ["tasks", "favorites"],
    },
  });
  assert.deepEqual(
    (await bootstrap(cleo, wid)).sidebarLayout?.tabs.map((tab) => tab.id),
    ["meetings", "home"],
  );
  assert.equal((await stored(cleo.id))?.sidebar_layout_set, null);

  // New write (Home first, a tab of their own) → old bootstrap follows.
  const converted = layoutOf((await bootstrap(cleo, wid)).sidebarLayout ?? {});
  const mine = {
    ...start,
    tabs: [
      start.tabs[0],
      { id: "mine", kind: "custom", name: "Mine", shortcuts: [], sections: [] },
      start.tabs[1],
    ],
  };
  await command(cleo, {
    action: "profile.sidebarLayout",
    sidebarLayout: mine,
    base: converted,
  });
  assert.deepEqual(await legacyOrder(), ["pages", "calendar"]);
  assert.equal(
    (await stored(cleo.id))?.sidebar_tab_layout,
    "calendar,pages,chat,-tasks,-favorites,mail",
    "the older column as it was",
  );

  // Old write (Calendar first) → new bootstrap: Home and Meetings swap in their places, the own tab stays.
  const back = await command(cleo, {
    action: "profile.sidebarTabLayout",
    sidebarTabLayout: {
      order: ["calendar", "pages", "chat", "tasks", "favorites"],
      hidden: ["tasks", "favorites"],
    },
  });
  assert.deepEqual(back, {
    sidebarTabLayout: {
      order: ["calendar", "pages", "chat", "tasks", "favorites", "mail"],
      hidden: ["tasks", "favorites"],
    },
  });
  assert.deepEqual(
    (await bootstrap(cleo, wid)).sidebarLayout?.tabs.map((tab) => tab.id),
    ["meetings", "mine", "home"],
  );
  assert.deepEqual(await legacyOrder(), ["calendar", "pages"]);
});
