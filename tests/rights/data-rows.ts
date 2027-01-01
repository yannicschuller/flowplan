// Records: written by editors, read by everyone who opens the database. A
// record only its owner may open and properties only the owners read do not
// exist for an editor – not by their value, their order, their totals or
// whether a change of them succeeds.
import * as Y from "yjs";
import type { Area, Case } from "./matrix";
import { EDITORS } from "./matrix";
import { as, owner, rowVersion, SECRET, version, type Content } from "./world";
import { at } from "./data-world";
import { groupKey } from "../../lib/database-groups";
const { one } = await import("../../lib/db");
const { rowDocumentData } = await import("../../lib/row-documents");

const OWNER = ["owner"] as const;
const saveTemplate = async (pageId: string, rowId: string) => {
  await as(owner, { action: "row.template.save", pageId, rowId, name: "Template" });
};
const templateOf = async (pageId: string) => (await one<{ id: string }>("SELECT id FROM row_templates WHERE page_id=?", pageId))?.id;
const remove = async (pageId: string, rowId: string) => {
  await as(owner, { action: "row.delete", pageId, rowId, version: await rowVersion(rowId) });
};
const update = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())).toString("base64");
const generation = async (pageId: string, rowId: string) => (await rowDocumentData(owner, pageId, rowId).catch(() => null))?.generation;
const snapshotOf = async (rowId: string) => (await one<{ id: string }>("SELECT id FROM row_snapshots WHERE row_id=?", rowId))?.id;

// The same command once with a record every member sees (editors) and once
// with the record only the owner may open.
const both = (item: Omit<Case, "as" | "body" | "before">, body: (c: Content, rowId: string) => Promise<Record<string, unknown>> | Record<string, unknown>, before?: (c: Content, rowId: string) => Promise<unknown>): Case[] => [
  { ...item, as: EDITORS, before: before && ((c) => before(c, c.first)), body: (c) => body(c, c.first) },
  { ...item, name: `${item.name ? `${item.name}, ` : ""}a record of the owner's own`, as: OWNER, before: before && ((c) => before(c, c.locked)), body: (c) => body(c, c.locked) },
];
// Two button properties, one only owners may press, and a rule on each.
const withButtons = async (c: Content) => {
  const { database } = await import("../../lib/api");
  const d = await database(c.plan);
  const fields = [...d.fields, { id: "press", name: "Press", type: "button" }, { id: "ownersPress", name: "Owners press", type: "button", access: { write: "owners" } }];
  await as(owner, { action: "database.update", pageId: c.plan, version: d.version, fields, views: d.views });
  const automations = ["press", "ownersPress"].map((field) => ({ id: `on-${field}`, name: field, enabled: true, trigger: { type: "button", field }, conditions: [], actions: [{ type: "set", field: "title", value: "Pressed" }] }));
  await as(owner, { action: "database.settings", pageId: c.plan, settings: { automations } });
};
// A schedule the owner reads by properties of theirs.
const schedule = (viewId: string) => async (c: Content) => ({ pageId: c.plan, version: await version(c.plan), viewId, ...(await at(c.first)) });

export const rows: Area = {
  "row.create": [
    { as: EDITORS, body: (c) => ({ pageId: c.db, cells: { title: "New", state: "Open" } }) },
    { name: "from a template", as: EDITORS, before: (c) => saveTemplate(c.db, c.row), body: async (c) => ({ pageId: c.db, templateId: await templateOf(c.db), cells: { title: "New" } }) },
    { name: "a value only owners set", as: OWNER, body: (c) => ({ pageId: c.plan, cells: { title: "New", amount: 5 } }) },
  ],
  "row.update": [
    ...both({}, async (c, rowId) => ({ pageId: c.plan, rowId, version: await rowVersion(rowId), cells: { title: "Changed" } })),
    { name: "a value only owners set", as: OWNER, body: async (c) => ({ pageId: c.plan, rowId: c.first, version: await rowVersion(c.first), cells: { amount: 5 } }) },
    { name: "a relation to a record of the owner's own", as: OWNER, body: async (c) => ({ pageId: c.plan, rowId: c.first, version: await rowVersion(c.first), cells: { after: [c.locked] } }), refusal: { status: 400, why: "a record that is not there for the person is no valid value" } },
  ],
  "row.button": [
    ...both({}, (c, rowId) => ({ pageId: c.plan, rowId, fieldId: "press" }), withButtons),
    { name: "a button only owners press", as: OWNER, before: withButtons, body: (c) => ({ pageId: c.plan, rowId: c.first, fieldId: "ownersPress" }) },
  ],
  "row.delete": both({}, async (c, rowId) => ({ pageId: c.plan, rowId, version: await rowVersion(rowId) })),
  "row.appearance": both({}, async (c, rowId) => ({ pageId: c.plan, rowId, version: await rowVersion(rowId), icon: "📌" })),
  "row.access": [
    { as: OWNER, body: (c) => ({ pageId: c.plan, rowId: c.first, access: "readonly", grants: [] }) },
    {
      name: "by who made the record",
      as: EDITORS,
      before: async (c, me) => await as(owner, { action: "row.access", pageId: c.plan, rowId: c.first, access: "inherit", grants: [] }).then(async () => {
        const { run } = await import("../../lib/db");
        await run("UPDATE rows SET created_by=? WHERE id=?", me.id, c.first);
      }),
      body: (c) => ({ pageId: c.plan, rowId: c.first, access: "private", grants: [] }),
    },
    { name: "a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.plan, rowId: c.locked, access: "inherit", grants: [] }) },
  ],
  "row.move": [
    ...both({}, async (c, rowId) => ({ pageId: c.plan, viewId: "table", version: await version(c.plan), ...(await at(rowId)), targetId: c.second, placement: "after" })),
    { name: "to another group", as: EDITORS, body: async (c) => ({ pageId: c.plan, viewId: "board", version: await version(c.plan), ...(await at(c.first)), placement: "end", group: { from: groupKey("Open"), to: groupKey("Done") } }) },
    {
      name: "to another group of a property only owners read",
      as: OWNER,
      body: async (c) => ({ pageId: c.plan, viewId: "ownersBoard", version: await version(c.plan), ...(await at(c.first)), placement: "end", group: { from: groupKey(`${SECRET} early`), to: groupKey(`${SECRET} early`) } }),
    },
  ],
  "row.schedule": [
    ...both({}, async (c, rowId) => ({ pageId: c.plan, version: await version(c.plan), viewId: "line", ...(await at(rowId)), change: { operation: "move", days: 1 } })),
    { name: "by a day only owners read", as: OWNER, body: async (c) => ({ ...(await schedule("ownersLine")(c)), change: { operation: "set", start: "2027-05-17", end: "2027-05-17" } }) },
  ],
  "row.recurrence": both({}, async (c, rowId) => ({ pageId: c.plan, rowId, version: await rowVersion(rowId), recurrence: { freq: "weekly", interval: 1 } })),
  "row.detachOccurrence": [
    ...both(
      {},
      async (c, rowId) => ({ pageId: c.plan, rowId, version: await rowVersion(rowId), date: rowId === c.first ? "2027-04-08" : "2027-04-15", startField: "start" }),
      async (c, rowId) => await as(owner, { action: "row.recurrence", pageId: c.plan, rowId, version: await rowVersion(rowId), recurrence: { freq: "weekly", interval: 1 } }),
    ),
  ],
  "row.repeat": both({}, async (c, rowId) => ({ pageId: c.plan, rowId, version: await rowVersion(rowId), repeat: { field: "start", freq: "weekly" } })),
  "row.document.sync": both({}, async (c, rowId) => ({ pageId: c.plan, rowId, generation: await generation(c.plan, rowId), update })),
  "row.document.rescue": both({}, (c, rowId) => ({ pageId: c.plan, rowId, update })),
  "row.snapshot": both({}, (c, rowId) => ({ pageId: c.plan, rowId })),
  "row.snapshot.restore": both(
    {},
    async (c, rowId) => ({ pageId: c.plan, rowId, snapshotId: await snapshotOf(rowId) }),
    async (c, rowId) => await as(owner, { action: "row.snapshot", pageId: c.plan, rowId }),
  ),
  "row.template.save": both({}, (c, rowId) => ({ pageId: c.plan, rowId, name: "Template" })),
  "row.template.apply": both(
    {},
    async (c, rowId) => ({ pageId: c.plan, rowId, templateId: await templateOf(c.plan), mode: "empty" }),
    (c) => saveTemplate(c.plan, c.second),
  ),
  "row.template.default": { as: EDITORS, before: (c) => saveTemplate(c.db, c.row), body: async (c) => ({ pageId: c.db, templateId: await templateOf(c.db), enabled: true }) },
  "row.template.delete": { as: EDITORS, before: (c) => saveTemplate(c.db, c.row), body: async (c) => ({ pageId: c.db, templateId: await templateOf(c.db) }) },
  "row.trash.restore": both({}, (c, rowId) => ({ trashId: rowId }), (c, rowId) => remove(c.plan, rowId)),
  "undo.batch": [
    ...both({}, async (c, rowId) => ({ steps: [{ action: "row.update", pageId: c.plan, rowId, version: await rowVersion(rowId), cells: { state: "Done" } }] })),
    ...both({ name: "out of the trash" }, (c, rowId) => ({ steps: [{ action: "row.trash.restore", trashId: rowId }] }), (c, rowId) => remove(c.plan, rowId)),
    { name: "a value only owners set", as: OWNER, body: async (c) => ({ steps: [{ action: "row.update", pageId: c.plan, rowId: c.first, version: await rowVersion(c.first), cells: { amount: 5 } }] }) },
  ],
  "row.trash.purge": both({}, (c, rowId) => ({ trashId: rowId }), (c, rowId) => remove(c.plan, rowId)),
  "rows.bulk": [
    ...both({}, async (c, rowId) => ({ pageId: c.plan, operation: "update", rows: [{ id: rowId, version: await rowVersion(rowId) }], cells: { state: "Done" } })),
    ...both({ name: "duplicate" }, async (c, rowId) => ({ pageId: c.plan, operation: "duplicate", rows: [{ id: rowId, version: await rowVersion(rowId) }] })),
    ...both({ name: "delete" }, async (c, rowId) => ({ pageId: c.plan, operation: "delete", rows: [{ id: rowId, version: await rowVersion(rowId) }] })),
    { name: "a value only owners set", as: OWNER, body: async (c) => ({ pageId: c.plan, operation: "update", rows: [{ id: c.first, version: await rowVersion(c.first) }], cells: { amount: 5 } }) },
  ],
  "rows.import": [
    { as: EDITORS, body: (c) => ({ pageId: c.db, rows: [{ title: "Imported" }] }) },
    { name: "a value only owners set", as: OWNER, body: (c) => ({ pageId: c.plan, rows: [{ title: "Imported", amount: 5 }] }) },
  ],
  "rows.import.match": [
    { as: EDITORS, body: (c) => ({ pageId: c.db, fieldId: "title", keys: ["Shown record"] }) },
    { name: "by a property only owners read", as: OWNER, body: (c) => ({ pageId: c.plan, fieldId: "amount", keys: ["4711"] }), refusal: { status: 400, why: "a property that is not there for the person" } },
  ],
  "rows.import.relations": [
    { as: EDITORS, body: (c) => ({ pageId: c.plan, fieldId: "after", propertyId: "title", values: ["Shown first"] }) },
    { name: "by a property only owners read", as: OWNER, body: (c) => ({ pageId: c.plan, fieldId: "after", propertyId: "remark", values: ["x"] }), refusal: { status: 400, why: "a property that is not there for the person" } },
  ],
  "rows.linkCheck": {
    as: EDITORS,
    body: (c) => ({ pageId: c.plan, fieldId: "link", rows: [{ id: c.first, value: "https://example.test/", address: "https://example.test/new" }] }),
  },
  "rows.transfer": [
    { name: "copy", as: EDITORS, body: (c) => ({ pageId: c.db, rowIds: [c.row], targetPageId: c.plan, mode: "copy", addMissing: false }) },
    { name: "move", as: EDITORS, body: (c) => ({ pageId: c.db, rowIds: [c.row2], targetPageId: c.plan, mode: "move", addMissing: false }) },
    { name: "a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.plan, rowIds: [c.locked], targetPageId: c.db, mode: "copy", addMissing: false }) },
  ],
  "timeline.cascade": { as: EDITORS, body: async (c) => ({ pageId: c.plan, version: await version(c.plan), viewId: "line" }) },
  "timeline.link": [
    { as: EDITORS, body: async (c) => ({ pageId: c.plan, version: await version(c.plan), viewId: "line", from: c.first, to: c.second }) },
    { name: "a record of the owner's own", as: OWNER, body: async (c) => ({ pageId: c.plan, version: await version(c.plan), viewId: "line", from: c.first, to: c.locked }) },
    { name: "by a relation only owners read", as: OWNER, body: async (c) => ({ pageId: c.plan, version: await version(c.plan), viewId: "ownersLine", from: c.first, to: c.second }) },
  ],
  "timeline.unlink": [
    {
      as: EDITORS,
      before: async (c) => await as(owner, { action: "timeline.link", pageId: c.plan, version: await version(c.plan), viewId: "line", from: c.first, to: c.second }),
      body: async (c) => ({ pageId: c.plan, version: await version(c.plan), viewId: "line", from: c.first, to: c.second }),
    },
    { name: "a relation only owners read", as: OWNER, body: async (c) => ({ pageId: c.plan, version: await version(c.plan), viewId: "ownersLine", from: c.first, to: c.second }) },
  ],
  "timeline.restore": [
    ...both({}, async (c, rowId) => ({ pageId: c.plan, viewId: "line", rows: [{ ...(await at(rowId)), start: "2027-04-02", end: "2027-04-03" }] })),
    { name: "a day only owners read", as: OWNER, body: async (c) => ({ pageId: c.plan, viewId: "ownersLine", rows: [{ ...(await at(c.first)), start: "2027-05-17", end: null }] }) },
  ],
};
