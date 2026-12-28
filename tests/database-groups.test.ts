import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  databaseGroups,
  configuredGroups,
  groupKey,
  groupCellValue,
  groupingField,
} from "../modules/database-model/database-groups";
import { queryRows } from "../modules/database-model/database";
import { view as viewSchema } from "../modules/databases/database-schema";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Field, View, Row, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  {
    id: "status",
    name: "Status",
    type: "select",
    options: ["Open", "Done", "Empty"],
  },
  { id: "tags", name: "Tags", type: "multiselect", options: ["A", "B", "C"] },
  { id: "amount", name: "Aufwand", type: "number" },
];
const view: View = {
  id: "table",
  name: "Tabelle",
  type: "table",
  filters: [],
  sorts: [],
  groupBy: "status",
  groupSettings: { hideEmpty: true, sort: "manual", collapsed: ['"Open"'] },
};
const sample = (id: string, cells: Row["cells"]): Row => ({
  id,
  cells,
  page_id: "p",
  position: 0,
  version: 1,
  created_at: "",
  updated_at: "",
  created_by: "",
  updated_by: "",
});
test("table/list groups retain configured options, deduplicate memberships and hide empty groups by default", () => {
  const rows = [
    sample("a", { status: "Open", tags: ["A", "B", "A"] }),
    sample("b", { status: "Done", tags: [null, ""] }),
  ];
  const groups = databaseGroups(rows, fields[1], {});
  assert.deepEqual(
    groups.map((g) => g.label),
    ["Open", "Done", "Empty", "Ohne Gruppe"],
  );
  assert.deepEqual(
    configuredGroups(groups, { ...view, groupSettings: undefined }).map(
      (g) => g.label,
    ),
    ["Open", "Done"],
  );
  assert.equal(
    configuredGroups(groups, {
      ...view,
      type: "list",
      groupSettings: undefined,
    }).length,
    2,
  );
  assert.equal(
    configuredGroups(groups, {
      ...view,
      type: "gallery",
      groupSettings: undefined,
    }).length,
    2,
  );
  assert.equal(
    configuredGroups(groups, {
      ...view,
      type: "board",
      groupSettings: undefined,
    }).length,
    4,
  );
  assert.deepEqual(
    configuredGroups(groups, {
      ...view,
      groupSettings: { ...view.groupSettings!, sort: "asc" },
    }).map((g) => g.label),
    ["Done", "Open"],
  );
  assert.deepEqual(
    databaseGroups(rows, fields[2], {})
      .find((g) => g.key === '"A"')!
      .rows.map((r) => r.id),
    ["a"],
  );
  assert.equal(
    databaseGroups(rows, fields[2], {}).find((g) => g.key === "empty")!.rows
      .length,
    1,
  );
  assert.deepEqual(groupCellValue(fields[2], "C", ["A", "B"], '"A"'), [
    "B",
    "C",
  ]);
});
test("group keys are bounded for long values; member/checkbox groups are meaningful and non-groupable fields stay flat", () => {
  const raw = "Very long ".repeat(1000),
    key = groupKey(raw);
  assert.ok(key.length < 100);
  assert.notEqual(key, groupKey(raw + "!"));
  assert.equal(
    databaseGroups([sample("a", { title: raw })], fields[0], {})[0].key,
    key,
  );
  assert.deepEqual(groupCellValue(fields[2], "Next", [raw, "Keep"], key), [
    "Keep",
    "Next",
  ]);
  const person: Field = { id: "who", name: "Who", type: "person" },
    checkbox: Field = { id: "check", name: "Check", type: "checkbox" };
  assert.equal(
    databaseGroups([sample("a", { who: "u" })], person, {}, [
      { id: "u", name: "Ada" },
    ])[0].label,
    "Ada",
  );
  const checks = databaseGroups(
    [sample("a", {}), sample("b", { check: true })],
    checkbox,
    {},
  );
  assert.deepEqual(
    checks.map((g) => [g.label, g.rows.length]),
    [
      ["Nicht abgehakt", 1],
      ["Abgehakt", 1],
    ],
  );
  assert.equal(groupingField(fields, { ...view, groupBy: "" }), undefined);
  assert.equal(
    groupingField(fields, { ...view, groupBy: "", type: "board" })?.id,
    "status",
  );
  assert.equal(
    groupingField([{ id: "file", name: "File", type: "files" }], {
      ...view,
      groupBy: "file",
    }),
    undefined,
  );
  assert.equal(
    viewSchema.safeParse({
      ...view,
      groupSettings: { ...view.groupSettings, collapsed: ["same", "same"] },
    }).success,
    false,
  );
});
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-groups-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, rows, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@test.invalid`,
  );
  return {
    id: uid,
    name,
    email: `${name}@test.invalid`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
}
const owner = await user("owner"),
  viewer = await user("viewer"),
  wid = await createWorkspace(owner.id, "Grouped views"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async <Input extends { action: string }>(body: Input, as = owner): Promise<any> =>
  await command(as, body);
const create = async () =>
  createdResult(await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: boot.spaces[0].id,
    title: "Grouped database",
    kind: "database",
  })).id;
async function schema(pageId: string, views: View[], nextFields = fields) {
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: nextFields,
    views,
  });
}
async function fixture() {
  const page = await create();
  await schema(page, [
    view,
    { ...view, id: "list", type: "list", groupBy: "tags" },
    { ...view, id: "plain", groupBy: undefined },
  ]);
  const a = (await act({
      action: "row.create",
      pageId: page,
      cells: { title: "Alpha", status: "Open", tags: ["A", "B"], amount: 4 },
    })).id,
    b = (await act({
      action: "row.create",
      pageId: page,
      cells: { title: "Beta", status: "Done", tags: ["C"], amount: 2 },
    })).id;
  return { page, a, b };
}
test("grouped table/list moves atomically update membership and order while preserving other memberships and view independence", async () => {
  const { page, a, b } = await fixture();
  await act({
    action: "row.move",
    pageId: page,
    viewId: "table",
    version: (await database(page)).version,
    rowId: a,
    rowVersion: 1,
    targetId: b,
    placement: "after",
    group: { from: '"Open"', to: '"Done"' },
  });
  assert.equal((await rows(page)).find((r) => r.id === a)!.cells.status, "Done");
  assert.deepEqual((await database(page)).views[0].rowOrder, [b, a]);
  assert.equal((await database(page)).views[1].rowOrder, undefined);
  await act({
    action: "row.move",
    pageId: page,
    viewId: "list",
    version: (await database(page)).version,
    rowId: a,
    rowVersion: 2,
    targetId: b,
    placement: "before",
    group: { from: '"A"', to: '"C"' },
  });
  assert.deepEqual((await rows(page)).find((r) => r.id === a)!.cells.tags, ["B", "C"]);
  assert.deepEqual((await database(page)).views[1].rowOrder, [a, b]);
  assert.deepEqual(
    queryRows(await rows(page), fields, (await database(page)).views[0]).map((r) => r.id),
    [b, a],
  );
});
test("grouped moves reject stale/foreign groups, plain views, viewers and locked pages without partial changes", async () => {
  const { page, a, b } = await fixture(),
    d = await database(page),
    before = await rows(page);
  const move = {
    action: "row.move",
    pageId: page,
    viewId: "table",
    version: d.version,
    rowId: a,
    rowVersion: 1,
    targetId: b,
    placement: "before",
    group: { from: '"Open"', to: '"Done"' },
  };
  await assert.rejects(async () => await act(move, viewer), /Berechtigung/);
  await assert.rejects(async () => await act({ ...move, viewId: "plain" }), /Gruppe/);
  await assert.rejects(
    async () => await act({ ...move, group: { from: '"Done"', to: '"Open"' } }),
    /Gruppenzuordnung/,
  );
  await assert.rejects(async () => await act({ ...move, version: 0 }));
  assert.deepEqual(await rows(page), before);
  assert.deepEqual(await database(page), d);
  await act({ action: "page.update", pageId: page, patch: { locked: true } });
  await assert.rejects(async () => await act(move), /schreibgeschützt/);
});
test("collapsed relation groups remap through page copies, templates, JSON/ZIP and snapshots", async () => {
  const page = await create(),
    nextFields: Field[] = [
      fields[0],
      { id: "link", name: "Relation", type: "relation", relationPage: page },
    ];
  await schema(page, [{ ...view, groupBy: "link" }], nextFields);
  const a = (await act({
    action: "row.create",
    pageId: page,
    cells: { title: "Referenced" },
  })).id;
  await act({
    action: "row.create",
    pageId: page,
    cells: { title: "Linked", link: [a] },
  });
  await schema(
    page,
    [
      {
        ...view,
        groupBy: "link",
        groupSettings: {
          hideEmpty: false,
          sort: "desc",
          collapsed: [JSON.stringify(a)],
        },
      },
    ],
    nextFields,
  );
  const check = async (target: string) => {
    const d = await database(target),
      targetId = (await rows(target)).find((r) => r.cells.title === "Referenced")!.id;
    assert.equal(d.views[0].groupBy, "link");
    assert.deepEqual(d.views[0].groupSettings, {
      hideEmpty: false,
      sort: "desc",
      collapsed: [JSON.stringify(targetId)],
    });
    if (target !== page) assert.notEqual(targetId, a);
  };
  await act({ action: "page.snapshot", pageId: page });
  await check((await act({ action: "page.duplicate", pageId: page })).id);
  const template = (await act({
    action: "template.save",
    pageId: page,
    name: "Grouped template",
  })).id;
  await check(
    (await act({
      action: "page.create",
      workspaceId: wid,
      spaceId: boot.spaces[0].id,
      title: "Grouped copy",
      templateId: template,
    })).id,
  );
  await check(
    (await act({
      action: "workspace.import",
      workspaceId: wid,
      spaceId: boot.spaces[0].id,
      backup: {
        format: "flowplan-1",
        pages: [
          {
            id: page,
            parent_id: null,
            title: "Grouped JSON",
            kind: "database",
            data: { database: await database(page), rows: await rows(page) },
          },
        ],
      },
    })).pageIds[page],
  );
  const dest = await createWorkspace(owner.id, "Restored groups"),
    imported = await importArchive(
      owner,
      dest,
      await exportArchive(owner, wid),
    ),
    restored = imported.pageIds[page];
  await check(restored);
  const snapshot = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=?",
    restored,
  ))!.id;
  await schema(
    restored,
    [{ ...view, groupBy: undefined }],
    (await database(restored)).fields,
  );
  await act({ action: "snapshot.restore", pageId: restored, snapshotId: snapshot });
  await check(restored);
});

test("a grouped gallery moves records between groups and subgroups with the rights and locks of the other views", async () => {
  const { page, a, b } = await fixture();
  await schema(page, [
    { ...view, id: "table", type: "gallery", groupBy: "tags", subGroupBy: "status" },
    { ...view, id: "plain", type: "gallery", groupBy: undefined },
  ]);
  // Alpha is in A and B, Beta in C: from B to C it keeps A.
  const move = async (extra: JsonMembers = {}, as = owner) =>
    await act(
      {
        action: "row.move",
        pageId: page,
        viewId: "table",
        version: (await database(page)).version,
        rowId: a,
        rowVersion: (await rows(page)).find((r) => r.id === a)!.version,
        targetId: b,
        placement: "before",
        group: { from: '"B"', to: '"C"' },
        subgroup: { from: '"Open"', to: '"Done"' },
        ...extra,
      },
      as,
    );
  const before = await rows(page);
  await assert.rejects(async () => await move({}, viewer), /Berechtigung/);
  await assert.rejects(async () => await move({ viewId: "plain" }), /Gruppe kann nicht bearbeitet werden/);
  await run("UPDATE pages SET locked=1 WHERE id=?", page);
  await assert.rejects(async () => await move(), /schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", page);
  assert.deepEqual(await rows(page), before);
  await move();
  const cells = async () => (await rows(page)).find((r) => r.id === a)!.cells;
  assert.deepEqual((await cells()).tags, ["A", "C"]);
  assert.equal((await cells()).status, "Done");
  assert.deepEqual((await database(page)).views[0].rowOrder, [a, b]);
  assert.equal((await database(page)).views[0].groupRowOrder, undefined);
});

test("manual group order keeps unlisted groups in their natural slot and survives relation remaps", async () => {
  const { orderedGroups, moveGroupOrder } =
    await import("../modules/database-model/database-groups");
  const { remapViewReferences } = await import("../modules/database-model/view-references");
  const groups = databaseGroups(
    [sample("a", { status: "Open" }), sample("b", { status: "Done" })],
    fields[1],
    {},
  );
  const keys = groups.map((g) => g.key);
  assert.deepEqual(keys, ['"Open"', '"Done"', '"Empty"', "empty"]);
  const ordered = (order: string[]) =>
    configuredGroups(groups, {
      ...view,
      type: "board",
      groupSettings: { hideEmpty: false, sort: "manual", collapsed: [], order },
    }).map((g) => g.key);
  assert.deepEqual(ordered(['"Done"', '"Open"']), [
    '"Done"',
    '"Open"',
    '"Empty"',
    "empty",
  ]);
  // A new option inserted between saved keys keeps its property slot.
  assert.deepEqual(ordered(['"Empty"', '"Open"']), [
    '"Empty"',
    '"Done"',
    '"Open"',
    "empty",
  ]);
  // Stale keys of removed options are ignored.
  assert.deepEqual(ordered(['"Gone"', "empty", '"Open"']), [
    "empty",
    '"Done"',
    '"Empty"',
    '"Open"',
  ]);
  // Alphabetical sort still overrides the saved order.
  assert.deepEqual(
    configuredGroups(groups, {
      ...view,
      type: "board",
      groupSettings: {
        hideEmpty: false,
        sort: "asc",
        collapsed: [],
        order: ["empty"],
      },
    }).map((g) => g.label),
    ["Done", "Empty", "Ohne Gruppe", "Open"],
  );
  assert.deepEqual(orderedGroups([{ key: "x" }], []), [{ key: "x" }]);

  // Moving within displayed groups retains saved keys of hidden groups.
  assert.deepEqual(
    moveGroupOrder(['"Open"', '"Done"'], ['"Hidden"', '"Done"'], '"Done"', 0),
    ['"Done"', '"Open"', '"Hidden"'],
  );
  assert.equal(moveGroupOrder(['"Open"'], [], '"Open"', 1), null);
  assert.equal(moveGroupOrder(['"Open"'], [], '"Missing"', 0), null);

  assert.equal(
    viewSchema.safeParse({
      ...view,
      groupSettings: { ...view.groupSettings, order: ["a", "a"] },
    }).success,
    false,
  );
  assert.equal(
    viewSchema.safeParse({
      ...view,
      groupSettings: { ...view.groupSettings, order: ['"Done"'] },
    }).success,
    true,
  );

  const relationFields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "rel", name: "Projekt", type: "relation", relationPage: "p2" },
  ];
  const [remapped] = remapViewReferences(
    [
      {
        ...view,
        groupBy: "rel",
        groupSettings: {
          hideEmpty: false,
          sort: "manual",
          collapsed: ['"old-1"'],
          order: ['"old-2"', '"old-1"', "empty"],
        },
      },
    ],
    relationFields,
    new Map([
      ["old-1", "new-1"],
      ["old-2", "new-2"],
    ]),
  );
  assert.deepEqual(remapped.groupSettings?.order, [
    '"new-2"',
    '"new-1"',
    "empty",
  ]);
  assert.deepEqual(remapped.groupSettings?.collapsed, ['"new-1"']);
});

test("subgroups nest a second property, move across both levels atomically and remap collapsed keys", async () => {
  const {
    subgroupingField,
    databaseSubgroups,
    nestedKey,
    splitNestedKey,
    subgroupCollapseKey,
  } = await import("../modules/database-model/database-groups");
  const { remapViewReferences } = await import("../modules/database-model/view-references");
  const sub: View = { ...view, subGroupBy: "tags" };
  assert.equal(subgroupingField(fields, sub, fields[1])?.id, "tags");
  // Same field and missing primaries have no second level.
  assert.equal(
    subgroupingField(fields, { ...sub, subGroupBy: "status" }, fields[1]),
    undefined,
  );
  // Boards use the second level as swimlanes; other layouts have none.
  assert.equal(
    subgroupingField(fields, { ...sub, type: "board" }, fields[1])?.id,
    "tags",
  );
  assert.equal(
    subgroupingField(fields, { ...sub, type: "gallery" }, fields[1])?.id,
    "tags",
  );
  assert.equal(
    subgroupingField(fields, { ...sub, type: "calendar" }, fields[1]),
    undefined,
  );
  assert.equal(subgroupingField(fields, sub, undefined), undefined);
  const key = nestedKey('"Open"', "empty");
  assert.deepEqual(splitNestedKey(key), { group: '"Open"', subgroup: "empty" });
  assert.deepEqual(splitNestedKey('"Open"'), {
    group: '"Open"',
    subgroup: undefined,
  });
  // Values containing the control character are escaped by JSON keys.
  assert.equal(
    splitNestedKey(nestedKey(groupKey("a\u001fb"), '"x"')).subgroup,
    '"x"',
  );
  assert.ok(subgroupCollapseKey("x".repeat(1900), "y").startsWith("long:"));

  const [group] = databaseGroups(
    [
      sample("a", { status: "Open", tags: ["A", "B"] }),
      sample("b", { status: "Open", tags: [] }),
    ],
    fields[1],
    {},
  );
  assert.deepEqual(
    databaseSubgroups(group, fields[2], {}).map((g) => [
      g.label,
      g.rows.map((r) => r.id),
    ]),
    [
      ["A", ["a"]],
      ["B", ["a"]],
      ["Ohne Gruppe", ["b"]],
    ],
  );

  const { page, a, b } = await fixture();
  await schema(page, [sub, { ...view, id: "list", type: "list", groupBy: "tags" }]);
  const move = {
    action: "row.move",
    pageId: page,
    viewId: "table",
    version: (await database(page)).version,
    rowId: a,
    rowVersion: 1,
    targetId: b,
    placement: "after",
    group: { from: '"Open"', to: '"Done"' },
    subgroup: { from: '"B"', to: '"C"' },
  };
  // Stale subgroup memberships are rejected without partial changes.
  const before = await rows(page);
  await assert.rejects(
    async () => await act({ ...move, subgroup: { from: '"C"', to: '"C"' } }),
    /Gruppenzuordnung/,
  );
  await assert.rejects(
    async () => await act({ ...move, subgroup: { from: '"B"', to: '"A"' } }),
    /Gruppenzuordnung/,
  );
  await assert.rejects(async () => await act({ ...move, group: undefined }), /Untergruppe/);
  await assert.rejects(async () => await act(move, viewer), /Berechtigung/);
  assert.deepEqual(await rows(page), before);
  await act(move);
  const moved = (await rows(page)).find((r) => r.id === a)!;
  assert.equal(moved.cells.status, "Done");
  assert.deepEqual(moved.cells.tags, ["A", "C"]);
  assert.equal(moved.version, 2);
  assert.deepEqual((await database(page)).views[0].rowOrder, [b, a]);

  const relationFields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Open"] },
    { id: "rel", name: "Projekt", type: "relation", relationPage: "p2" },
  ];
  const [remapped] = remapViewReferences(
    [
      {
        ...view,
        groupBy: "status",
        subGroupBy: "rel",
        groupSettings: {
          hideEmpty: true,
          sort: "manual",
          collapsed: [
            subgroupCollapseKey('"Open"', '"old"'),
            '"Open"',
            "not json",
          ],
        },
      },
    ],
    relationFields,
    new Map([["old", "new"]]),
  );
  assert.deepEqual(remapped.groupSettings?.collapsed, [
    subgroupCollapseKey('"Open"', '"new"'),
    '"Open"',
    "not json",
  ]);
  assert.equal(
    viewSchema.safeParse({ ...sub, subGroupBy: "x".repeat(201) }).success,
    false,
  );
});
test("board columns keep their own card order for rows listed in several columns", async () => {
  const page = await create();
  await schema(page, [{ ...view, id: "board", type: "board", groupBy: "tags" }]);
  const cell = async (title: string, tags: string[]) =>
    (await act({ action: "row.create", pageId: page, cells: { title, tags } })).id;
  const a = await cell("Alpha", ["A", "B"]),
    b = await cell("Beta", ["A", "B"]),
    c = await cell("Gamma", ["B"]);
  const move = async (
    rowId: string,
    targetId: string,
    placement: string,
    key: string,
  ) =>
    await act({
      action: "row.move",
      pageId: page,
      viewId: "board",
      version: (await database(page)).version,
      rowId,
      rowVersion: (await rows(page)).find((r) => r.id === rowId)!.version,
      targetId,
      placement,
      group: { from: key, to: key },
    });
  const columns = async () =>
    Object.fromEntries(
      configuredGroups(
        databaseGroups(
          queryRows(await rows(page), fields, (await database(page)).views[0]),
          fields[2],
          {},
        ),
        (await database(page)).views[0],
      ).map((g) => [g.label, g.rows.map((r) => r.cells.title)]),
    );
  // Column A: Beta above Alpha; column B: Alpha after Gamma.
  await move(b, a, "before", '"A"');
  await move(a, c, "after", '"B"');
  const shown = await columns();
  assert.deepEqual(shown.A, ["Beta", "Alpha"]);
  assert.deepEqual(shown.B, ["Beta", "Gamma", "Alpha"]);
  // A new card keeps its natural slot without disturbing saved orders.
  await cell("Delta", ["A"]);
  assert.deepEqual((await columns()).A, ["Beta", "Alpha", "Delta"]);
  // Deleted rows leave the saved column orders.
  await act({ action: "row.delete", pageId: page, rowId: b });
  const saved = (await database(page)).views[0].groupRowOrder!;
  assert.ok(Object.values(saved).every((ids) => !ids.includes(b)));
  assert.deepEqual((await columns()).A, ["Alpha", "Delta"]);
});

test("up to three further group levels nest below the subgroups", async () => {
  const { deeperGroupingFields, pathCollapseKey, subgroupCollapseKey } =
    await import("../modules/database-model/database-groups");
  const more: Field[] = [
    ...fields,
    { id: "owner", name: "Team", type: "select", options: ["X", "Y"] },
    { id: "done", name: "Erledigt", type: "checkbox" },
    { id: "files", name: "Dateien", type: "files" },
  ];
  const nested = {
    ...view,
    groupBy: "status",
    subGroupBy: "tags",
    groupLevels: ["owner", "done", "amount"],
  };
  assert.deepEqual(
    deeperGroupingFields(more, nested, [more[1], more[2]]).map((f) => f.id),
    ["owner", "done", "amount"],
  );
  // Levels stop at a repeated, unknown or ungroupable property.
  assert.deepEqual(
    deeperGroupingFields(
      more,
      { ...nested, groupLevels: ["owner", "status", "done"] },
      [more[1], more[2]],
    ).map((f) => f.id),
    ["owner"],
  );
  assert.deepEqual(
    deeperGroupingFields(more, { ...nested, groupLevels: ["files"] }, [
      more[1],
      more[2],
    ]),
    [],
  );
  // Without a subgroup there are no deeper levels.
  assert.deepEqual(
    deeperGroupingFields(more, nested, [more[1], undefined]),
    [],
  );
  // Collapse keys for two levels are unchanged; deeper paths extend them.
  assert.equal(pathCollapseKey(["a", "b"]), subgroupCollapseKey("a", "b"));
  assert.equal(
    pathCollapseKey(["a", "b", "c"]),
    JSON.stringify(["sub", "a", "b", "c"]),
  );
  assert.equal(
    viewSchema.safeParse({ ...nested, groupLevels: ["a", "b", "c", "d"] })
      .success,
    false,
  );
  assert.equal(viewSchema.safeParse(nested).success, true);
});
test("moving a card between alias columns swaps the alias and keeps the others (#889)", async () => {
  const { parseAliases } = await import("../modules/documents/page-aliases");
  const aliases: Field = { id: "aka", name: "Aliasse", type: "aliases" };
  const moved = groupCellValue(aliases, "Beta", ["Alpha", "Keep"], groupKey("Alpha"));
  assert.deepEqual(moved, ["Keep", "Beta"]);
  assert.deepEqual(parseAliases(moved), ["Keep", "Beta"], "the server takes it");
  assert.deepEqual(groupCellValue(aliases, null, ["Alpha"], groupKey("Alpha")), [], "No group: no aliases");
});
