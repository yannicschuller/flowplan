// Databases themselves: properties, views, forms, dashboards, sprints, time
// and tickets. Editors set them up; what a person folds or filters for
// themselves only needs the database to be open to them.
import type { Area, Case } from "./matrix";
import { EDITORS, MEMBERS } from "./matrix";
import { as, owner, version, viewer, workspace, type Content } from "./world";
const { id, one, run } = await import("../../lib/db");
const { database } = await import("../../lib/api");

const OWNER = ["owner"] as const;
// The guest is a member, but opens only the one page shared with them.
const READERS = MEMBERS.filter((w) => w !== "guest");
const plugin = { pluginId: "7d9f4f0e-3c1b-4a55-9a53-0d6f3ad1c001", blockType: "tasks", label: "Tasks", bindings: "", data: "null" };

// Sprints and links of the prepared database.
const sprints = async (c: Content) => {
  await as(owner, { action: "sprint.setup", pageId: c.plan });
};
const sprintOf = async (c: Content) => (await database(c.plan)).settings?.sprints?.[0]?.id;
const share = async (c: Content, rowId = c.first) => {
  await as(owner, { action: "record.share.create", pageId: c.plan, rowId, name: "Link", role: "viewer" });
};
const shareOf = async (rowId: string) => (await one<{ token: string }>("SELECT token FROM record_shares WHERE row_id=? AND kind='link'", rowId))?.token ?? id();
const publish = async (c: Content) => {
  await as(owner, { action: "record.publish", pageId: c.plan, rowId: c.first, enabled: true });
};
const record = (c: Content) => ({ pageId: c.plan, rowId: c.first });
const entryOf = async (rowId: string) => (await one<{ id: string }>("SELECT id FROM time_entries WHERE row_id=?", rowId))?.id ?? id();
const timer = (c: Content) => ({ ...record(c), fieldId: "hours" });
const oneEditor = (body: Case["body"], before?: Case["before"]): Case => ({ as: EDITORS, body, before });

export const databases: Area = {
  "database.update": [
    oneEditor(async (c) => ({ pageId: c.db, version: await version(c.db), fields: (await database(c.db)).fields, views: (await database(c.db)).views })),
    {
      name: "who reads a property",
      as: OWNER,
      body: async (c) => {
        const { fields, views } = await database(c.plan);
        return { pageId: c.plan, version: await version(c.plan), views, fields: fields.map((f) => (f.id === "points" ? { ...f, access: { read: "owners", write: "owners" } } : f)) };
      },
    },
    {
      name: "a relation to another database",
      as: EDITORS,
      body: async (c) => {
        const { fields, views } = await database(c.db);
        return { pageId: c.db, version: await version(c.db), views, fields: [...fields, { id: "rel", name: "Plan", type: "relation", relationPage: c.plan }] };
      },
    },
  ],
  "database.settings": [
    oneEditor((c) => ({ pageId: c.db, settings: { done: { field: "state", values: ["Done"] } } })),
    { name: "by a property only owners read", as: OWNER, body: (c) => ({ pageId: c.plan, settings: { due: { field: "day" } } }), refusal: { status: 400, why: "a property that is not there for the person" } },
  ],
  "database.recordLayout": oneEditor((c) => ({ pageId: c.db, layout: { hidden: ["note"] } })),
  "database.collapseRecordProperties": { as: READERS, body: (c) => ({ pageId: c.db, device: "desktop", collapsed: true }) },
  "database.collapseRelated": { as: READERS, body: (c) => ({ pageId: c.db, collapsed: false }) },
  "database.feedFolds": { as: READERS, body: (c) => ({ pageId: c.db, viewId: "table", folds: { all: false, rows: [c.row] } }), noMixed: "the ids of folded records are kept as sent, for the person alone, and never looked up" },
  "database.lastView": { as: READERS, body: async (c) => ({ pageId: c.db, viewId: (await database(c.db)).views[0].id }) },
  "database.flowlet": oneEditor(
    (c) => ({ pageId: c.db, viewId: "flow", data: '{"x":1}' }),
    async (c) => await as(owner, { action: "database.update", pageId: c.db, version: await version(c.db), fields: (await database(c.db)).fields, views: [...(await database(c.db)).views, { id: "flow", name: "Flow", type: "flowlet", filters: [], sorts: [], flowlet: plugin }] }),
  ),
  "view.personalFilters": {
    as: READERS,
    body: async (c) => ({ pageId: c.db, viewId: (await database(c.db)).views[0].id, filters: { kind: "group", join: "and", rules: [{ kind: "condition", field: "state", op: "eq", value: "Open" }] } }),
  },
  "dashboard.save": [
    oneEditor((c) => ({ pageId: c.dash, tiles: [] })),
    { ...oneEditor((c) => ({ pageId: c.dash, tiles: [{ id: "m", type: "number", source: c.db, aggregate: "count" }] })), noMixed: "a tile may name a database the person does not open; it stays empty for them (lib/dashboard.ts)" },
  ],
  "dashboard.flowlet": oneEditor(
    (c) => ({ pageId: c.dash, tileId: "f", data: '{"x":1}' }),
    async (c) => await as(owner, { action: "dashboard.save", pageId: c.dash, tiles: [{ id: "f", type: "flowlet", size: "medium", title: "", ...plugin }] }),
  ),
  // The properties of pages belong to the workspace (or a space).
  "property.save": [
    { as: OWNER, body: () => ({ workspaceId: workspace, name: "Priority", type: "text" }) },
    { name: "of a space", as: OWNER, body: (c) => ({ workspaceId: workspace, spaceId: c.space, name: "Priority", type: "text" }) },
    { name: "a relation to a database", as: OWNER, body: (c) => ({ workspaceId: workspace, name: "Plan", type: "relation", relationPage: c.plan }) },
  ],
  // What a page's relation offers (#1972): the records the person reads.
  "property.target": { as: READERS, body: (c) => ({ workspaceId: workspace, databaseId: c.db }) },
  "property.delete": { as: OWNER, before: () => property(), body: async () => ({ workspaceId: workspace, propertyId: await propertyId() }) },
  "property.reorder": { as: OWNER, before: () => property(), body: async () => ({ workspaceId: workspace, order: [await propertyId()] }) },
  "property.scope": { as: OWNER, before: () => property(), body: async (c) => ({ workspaceId: workspace, propertyId: await propertyId(), spaceId: c.space }) },
  "table.toDatabase": [
    oneEditor((c) => ({ pageId: c.doc, rows: [[{ text: "Name" }], [{ text: "One" }]] })),
    { name: "in a record", ...oneEditor((c) => ({ pageId: c.db, rowId: c.row, rows: [[{ text: "Name" }], [{ text: "One" }]] })) },
    { name: "in a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.plan, rowId: c.locked, rows: [[{ text: "Name" }], [{ text: "One" }]] }) },
  ],

  "form.update": oneEditor((c) => ({ pageId: c.db, enabled: true })),
  "form.submit": oneEditor((c) => ({ pageId: c.db, cells: { title: "Answer" } }), async (c) => await as(owner, { action: "form.update", pageId: c.db, enabled: true })),
  "survey.save": oneEditor(async (c) => ({
    pageId: c.db,
    version: await version(c.db),
    survey: { enabled: true, items: [{ id: "q1", kind: "question", type: "short", field: "note" }] },
    questions: { q1: { title: "Note" } },
    form: {},
  })),

  // Sharing a record: whoever may edit it. A private one stays private.
  "record.shares": [oneEditor(record), { name: "a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.plan, rowId: c.locked }) }],
  "record.share.create": oneEditor((c) => ({ ...record(c), name: "Link", role: "viewer" })),
  "record.share.revoke": oneEditor(async (c) => ({ ...record(c), token: await shareOf(c.first) }), (c) => share(c)),
  "record.share.protect": oneEditor(async (c) => ({ ...record(c), token: await shareOf(c.first), expiresAt: Date.now() + 86_400_000 }), (c) => share(c)),
  "record.share.fields": [oneEditor((c) => ({ ...record(c), fields: ["state"] })), { name: "a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.plan, rowId: c.locked, fields: [] }) }],
  "record.publish": oneEditor((c) => ({ ...record(c), enabled: true })),
  "record.publication.protect": oneEditor((c) => ({ ...record(c), expiresAt: Date.now() + 86_400_000 }), publish),
  "record.toPage": [
    oneEditor((c) => ({ pageId: c.db, rowId: c.row, spaceId: c.space, keepProperties: false })),
    { name: "a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.plan, rowId: c.locked, spaceId: c.space, keepProperties: true }) },
  ],

  "sprint.setup": oneEditor((c) => ({ pageId: c.plan })),
  "sprint.create": oneEditor((c) => ({ pageId: c.plan }), sprints),
  "sprint.update": oneEditor(async (c) => ({ pageId: c.plan, sprintId: await sprintOf(c), name: "Sprint", start: "2027-04-01", end: "2027-04-14", goal: "" }), sprints),
  "sprint.start": oneEditor(async (c) => ({ pageId: c.plan, sprintId: await sprintOf(c) }), sprints),
  "sprint.complete": oneEditor(async (c) => ({ pageId: c.plan, sprintId: await sprintOf(c), moveTo: "backlog" }), sprints),
  "sprint.delete": oneEditor(async (c) => ({ pageId: c.plan, sprintId: await sprintOf(c) }), sprints),
  "sprint.points": [
    oneEditor((c) => ({ pageId: c.plan, pointsField: "points" })),
    { name: "a property only owners read", as: OWNER, body: (c) => ({ pageId: c.plan, pointsField: "amount" }), refusal: { status: 400, why: "a property that is not there for the person" } },
  ],

  "time.start": [oneEditor(timer), { name: "a record of the owner's own", as: OWNER, body: (c) => ({ ...timer(c), rowId: c.locked }) }],
  "time.stop": oneEditor(timer, async (c, me) => await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start) VALUES(?,?,?,'hours',?,?)", id(), c.plan, c.first, me.id, Date.now())),
  "time.add": [
    oneEditor((c) => ({ ...timer(c), minutes: 30, date: "2027-04-01" })),
    { name: "for somebody else", as: OWNER, body: (c) => ({ ...timer(c), minutes: 30, date: "2027-04-01", userId: viewer.id }), noHidden: "nobody else has a role in a private space, so there is nobody to add time for" },
  ],
  "time.delete": [
    { name: "of one's own", as: EDITORS, before: async (c, me) => await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,\"end\") VALUES(?,?,?,'hours',?,1,60001)", id(), c.plan, c.first, me.id), body: async (c) => ({ pageId: c.plan, entryId: await entryOf(c.first) }) },
    { name: "of somebody else", as: OWNER, before: async (c) => await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,\"end\") VALUES(?,?,?,'hours',?,1,60001)", id(), c.plan, c.first, owner.id), body: async (c) => ({ pageId: c.plan, entryId: await entryOf(c.first) }) },
  ],
  "time.undoStart": oneEditor(async (c) => ({ pageId: c.plan, entryId: await entryOf(c.first) }), async (c, me) => await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start) VALUES(?,?,?,'hours',?,?)", id(), c.plan, c.first, me.id, Date.now())),

  "ticket.numbers": [
    oneEditor((c) => ({ pageId: c.plan, fieldId: "points" })),
    { name: "a property only owners read", as: OWNER, body: (c) => ({ pageId: c.plan, fieldId: "amount" }), refusal: { status: 400, why: "a property that is not there for the person" } },
  ],
  "ticket.next": oneEditor((c) => ({ pageId: c.plan, next: 100 })),
  "ticket.reply": [c1("first"), { ...c1("locked"), name: "a record of the owner's own", as: OWNER }],
};
function c1(key: "first" | "locked"): Case {
  return oneEditor((c) => ({ pageId: c.plan, rowId: c[key], body: "Thanks" }), async (c) => await run("INSERT INTO tickets(token,row_id,page_id,email,locale,created_at) VALUES(?,?,?,NULL,'en',1)", id(), c[key], c.plan));
}
async function property() {
  await as(owner, { action: "property.save", workspaceId: workspace, name: "Priority", type: "text" });
}
async function propertyId() {
  return (await one<{ id: string }>("SELECT id FROM page_property_defs WHERE workspace_id=?", workspace))!.id;
}
