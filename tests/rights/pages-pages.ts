// Pages themselves: creating, moving, copying, their text and versions.
import "./pages-content";
import { EDITORS, MEMBERS, type Area, type Case } from "./matrix";
import { as, owner, workspace, type Content } from "./world";
const { one, id, run } = await import("../../lib/db");
const { database } = await import("../../lib/api");
const { htmlState } = await import("../../lib/document-server");

const skipped = { is: (a: any) => a.count === 0, why: "Pages the person may not change are left out and counted (#275, #806)." };
const base = async (page: string) => (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", page))!.generation;
const update = (text: string) => Buffer.from(htmlState(`<p>${text}</p>`)).toString("base64");
// The guest reads this page and nothing else: no writing.
const refusedToGuest = (body: Case["body"]): Case => ({ name: "the page shared with the guest", as: EDITORS, body });
const statusFields = { statusField: "state", doneValue: "Done", openValue: "Open" };

// The records made of the task list, with what puts the list back.
async function converted(c: Content) {
  return await as<{ rowIds: string[]; restore: unknown[] }>(owner, {
    action: "page.tasksToDatabase", pageId: c.pTasks, databaseId: c.db, ...statusFields, document: "link",
  });
}
let undo: { rowIds: string[]; restore: unknown[] };

export const pageCases: Area = {
  "page.create": [
    { as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, title: "New", kind: "document" }) },
    { name: "below a page", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, parentId: c.doc, title: "New", kind: "document" }) },
    { name: "below a record", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, parentId: c.db, parentRowId: c.row, title: "New", kind: "document" }) },
    { name: "from a template", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, title: "New", kind: "document", templateId: c.pTemplate }) },
    { name: "with a tag", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, title: "New", kind: "document", tags: [c.pTag] }) },
  ],
  "page.import": { as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, title: "Brought in", content: "# Heading\n\nText", format: "markdown" }) },
  "page.fromShare": [
    { as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, title: "Sent", text: "Text", url: "" }) },
    { name: "as a record", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space, databaseId: c.db, as: "record", title: "Sent", text: "Text", url: "" }) },
  ],
  "page.update": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, patch: { title: "Renamed" } }) },
    { name: "a picture of the page as cover", as: EDITORS, body: (c) => ({ pageId: c.pText, patch: { cover: `/api/files/${c.pImage}` } }) },
    refusedToGuest((c) => ({ pageId: c.shared, patch: { title: "Renamed" } })),
  ],
  "page.duplicate": [
    { as: EDITORS, body: (c) => ({ pageId: c.pText }) },
    refusedToGuest((c) => ({ pageId: c.shared })),
  ],
  "page.move": [
    { as: EDITORS, body: (c) => ({ pageId: c.child, targetId: c.shared, placement: "inside" }) },
    { name: "to a space", as: EDITORS, body: (c) => ({ pageId: c.child, spaceId: c.space, parentId: null }) },
    { name: "below a record", as: EDITORS, body: (c) => ({ pageId: c.child, targetId: c.db, parentRowId: c.row, placement: "inside" }) },
  ],
  "page.moveCheck": { as: EDITORS, body: (c) => ({ pageId: c.child, targetId: c.shared, placement: "inside" }) },
  "page.movePlaces": { as: EDITORS, body: (c) => ({ pageId: c.child }) },
  "page.delete": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc }) },
    refusedToGuest((c) => ({ pageId: c.shared })),
  ],
  "page.trashCheck": [
    { as: EDITORS, body: (c) => ({ pageIds: [c.doc] }) },
    refusedToGuest((c) => ({ pageIds: [c.shared] })),
  ],
  "page.restore": { as: EDITORS, body: (c) => ({ pageId: c.pTrashed }) },
  "page.purge": { as: EDITORS, body: (c) => ({ pageId: c.pTrashed }) },
  "page.archive": { as: EDITORS, body: (c) => ({ pageId: c.doc }) },
  "page.unarchive": { as: EDITORS, body: (c) => ({ pageId: c.pArchived }) },
  "page.owner": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, ownerId: owner.id }) },
    { name: "nobody", as: EDITORS, body: (c) => ({ pageId: c.doc, ownerId: null }) },
  ],
  "page.review": { as: EDITORS, body: (c) => ({ pageId: c.doc, reviewAt: "2027-03-01", everyDays: 30 }) },
  "page.aliases": { as: EDITORS, body: (c) => ({ pageId: c.doc, aliases: ["Another name"] }) },
  "page.properties": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, addTags: [c.pTag] }) },
    refusedToGuest((c) => ({ pageId: c.shared, addTags: ["Shown tag"] })),
    {
      name: "a linked record",
      as: EDITORS,
      before: (c) => as(owner, { action: "property.save", workspaceId: workspace, name: "Plan", type: "relation", relationPage: c.db }),
      body: (c) => ({ pageId: c.doc, values: { Plan: [c.row] } }),
      refusal: { status: 400, why: "a record that is not there for the person" },
    },
  ],
  "pages.tag": { as: EDITORS, body: (c) => ({ workspaceId: workspace, pageIds: [c.doc, c.pText], addTags: [c.pTag] }) },
  "page.follow": [
    { as: ["owner", "editor", "viewer"], body: (c) => ({ pageId: c.doc, follow: true }) },
    { name: "the page shared with the guest", as: MEMBERS, body: (c) => ({ pageId: c.shared, follow: true }) },
  ],
  "page.collapseProperties": [
    { as: ["owner", "editor", "viewer"], body: (c) => ({ pageId: c.doc, collapsed: true }) },
    { name: "the page shared with the guest", as: MEMBERS, body: (c) => ({ pageId: c.shared, collapsed: true }) },
  ],
  "page.toRecord": { as: EDITORS, body: (c) => ({ pageId: c.pText, databaseId: c.db }) },
  "pages.bulk": [
    ...(["delete", "duplicate", "move"] as const).map((operation): Case => ({
      name: operation, as: EDITORS,
      body: (c) => ({ workspaceId: workspace, operation, pageIds: [c.pText, c.child], ...(operation === "move" ? { spaceId: c.space, targetId: c.shared, placement: "inside" } : {}) }),
    })),
    ...(["lock", "archive"] as const).map((operation): Case => ({
      name: operation, as: EDITORS, nothing: skipped, body: (c) => ({ workspaceId: workspace, operation, pageIds: [c.pText, c.board] }),
    })),
    { name: "unlock", as: EDITORS, nothing: skipped, before: async (c) => await run("UPDATE pages SET locked=1 WHERE id=?", c.doc), body: (c) => ({ workspaceId: workspace, operation: "unlock", pageIds: [c.doc] }) },
    { name: "unarchive", as: EDITORS, nothing: skipped, body: (c) => ({ workspaceId: workspace, operation: "unarchive", pageIds: [c.pArchived] }) },
    { name: "owner", as: EDITORS, nothing: skipped, body: (c) => ({ workspaceId: workspace, operation: "owner", ownerId: null, pageIds: [c.doc] }) },
    { name: "review", as: EDITORS, nothing: skipped, body: (c) => ({ workspaceId: workspace, operation: "review", reviewAt: "2027-03-01", pageIds: [c.doc] }) },
    ...(["favorite", "unfavorite"] as const).map((operation): Case => ({
      name: `${operation}, the page shared with the guest`, as: MEMBERS, nothing: skipped, body: (c) => ({ workspaceId: workspace, operation, pageIds: [c.shared] }),
    })),
  ],
  "pages.toRecordsPlan": {
    as: EDITORS, nothing: { is: (a) => !a.pages?.length, why: "Pages the person may not change are named by their id only, as refused." },
    body: (c) => ({ workspaceId: workspace, pageIds: [c.pText], databaseId: c.db }),
  },
  "pages.toRecords": {
    as: EDITORS,
    body: (c) => ({ workspaceId: workspace, pageIds: [c.pText], databaseId: c.db }),
  },
  "page.tasksToDatabase": { as: EDITORS, body: (c) => ({ pageId: c.pTasks, databaseId: c.db, ...statusFields, document: "remove" }) },
  "page.tasksToDatabase.undo": {
    as: EDITORS, before: async (c) => { undo = await converted(c); },
    body: (c) => ({ pageId: c.pTasks, databaseId: c.db, rowIds: undo.rowIds, restore: undo.restore }),
  },

  // ---- Text and versions ----
  "page.snapshot": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc }) },
    refusedToGuest((c) => ({ pageId: c.shared })),
  ],
  "snapshot.restore": { as: EDITORS, body: (c) => ({ pageId: c.pText, snapshotId: c.pTextSnapshot }) },
  "snapshot.restoreBlock": { as: EDITORS, body: (c) => ({ pageId: c.pText, snapshotId: c.pTextSnapshot, text: `${c.word} second` }) },
  "document.sync": [
    { as: EDITORS, body: async (c) => ({ pageId: c.doc, generation: await base(c.doc), update: update("More") }) },
    refusedToGuest(async (c) => ({ pageId: c.shared, generation: await base(c.shared), update: update("More") })),
  ],
  "document.rescue": { as: EDITORS, body: (c) => ({ pageId: c.doc, update: update("More") }) },
  "document.markdown": [
    { as: ["owner", "editor", "viewer"], body: (c) => ({ pageId: c.pText, html: "<p>Text</p>" }) },
    { name: "the page shared with the guest", as: MEMBERS, body: (c) => ({ pageId: c.shared, html: "<p>Text</p>" }) },
  ],
  "document.markdown.apply": [
    { as: EDITORS, body: (c) => ({ pageId: c.pText, markdown: "New text" }) },
    refusedToGuest((c) => ({ pageId: c.shared, markdown: "New text" })),
  ],
  "block.ids": [
    { name: "a block that has a link", as: ["owner", "editor", "viewer"], body: (c) => ({ pageId: c.pText, index: 0, text: `${c.word} words of a text` }) },
    { name: "a block's first link", as: EDITORS, body: (c) => ({ pageId: c.pText, index: 1, text: `${c.word} second` }) },
    { name: "the page shared with the guest", as: MEMBERS, body: (c) => ({ pageId: c.shared, index: 0, text: `${c.word} words for the guest` }) },
  ],
  "synced.create": [
    { as: EDITORS, body: (c) => ({ pageId: c.doc, html: "<p>Shared text</p>" }) },
    refusedToGuest((c) => ({ pageId: c.shared, html: "<p>Shared text</p>" })),
  ],
  "linked.command": [
    { name: "a record", as: EDITORS, body: async (c) => ({ ...(await linked(c)), mutation: { action: "row.update", rowId: c.row, version: 1, cells: { note: "New" } } }) },
    { name: "the views", as: EDITORS, body: async (c) => ({ ...(await linked(c)), mutation: { action: "database.update", version: 1, ...(await structure(c)) } }) },
    { name: "a comment on a record", as: ["owner", "editor", "viewer"], body: async (c) => ({ ...(await linked(c)), mutation: { action: "comment.create", rowId: c.row, body: "Seen" } }) },
  ],
};
const linked = async (c: Content) => ({
  pageId: c.pHost, blockId: await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", c.pHost).then((d) => /data-linked-database="([^"]+)"/.exec(d!.html)![1]),
  generation: await base(c.pHost), sourceVersion: (await database(c.db)).version,
});
const structure = async (c: Content) => { const d = await database(c.db); return { fields: d.fields, views: d.views }; };
