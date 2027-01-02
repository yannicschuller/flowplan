// MCP: record links that survive a read → write round trip (#919), database
// views (set_view, #921), spaces (create_space, update_space, #922;
// duplicate_space, #1304) and
// sections and revisions of a record's document (update_record, #925) –
// through the MCP handler, with the rights of the interface.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-structure-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command, database } = await import("../lib/api");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { handleMcpMessage, mcpToolNames } = await import("../lib/mcp");
const { exportMarkdown } = await import("../lib/markdown-export");
import type { Field, Identity, View } from "../lib/types";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity, scope: "read" | "write") {
  const { token } = (await command(user, { action: "token.create", name: `MCP ${scope}`, scope })) as { token: string };
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
let seq = 0;
async function call(user: Identity, name: string, args: Record<string, unknown>) {
  const answer = (await handleMcpMessage(user, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } })) as unknown as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { error: !!answer.result.isError, text: answer.result.content[0].text, parts: answer.result.content.map((c) => c.text) };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const ok = async (user: Identity, name: string, args: Record<string, unknown>): Promise<Json> => {
  const answer = await call(user, name, args);
  assert.equal(answer.error, false, answer.text);
  return JSON.parse(answer.text.replace(/^\[Flowplan content[^\n]*\n<<<\S+\n/, "").replace(/\n\S+>>>$/, ""));
};
const refused = async (user: Identity, name: string, args: Record<string, unknown>, pattern?: RegExp) => {
  const answer = await call(user, name, args);
  assert.equal(answer.error, true, `${name} should be refused: ${answer.text}`);
  if (pattern) assert.match(answer.text, pattern);
  return answer.text;
};
const views = async (db: string) => (await database(db)).views as View[];
const fields = async (db: string) => (await database(db)).fields as Field[];

const ana = await person("Ana"),
  ben = await person("Ben"),
  cleo = await person("Cleo"),
  gus = await person("Gus");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "editor");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const teamSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const benWrite = await tokenFor(ben, "write"),
  benRead = await tokenFor(ben, "read"),
  cleoWrite = await tokenFor(cleo, "write"),
  gusWrite = await tokenFor(gus, "write"),
  anaWrite = await tokenFor(ana, "write");
const vault = id();
await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id,encrypted) VALUES(?,?,?,?,?,?,1)", vault, wid, "Tresor", "", "private", ana.id);

test("the new tools are for write tokens; set_view is destructive, update_record too", async () => {
  for (const name of ["set_view", "create_space", "update_space", "duplicate_space"]) {
    assert.ok(mcpToolNames(benWrite).includes(name), name);
    assert.equal(mcpToolNames(benRead).includes(name), false, name);
  }
  const listed = (
    (await handleMcpMessage(benWrite, { jsonrpc: "2.0", id: ++seq, method: "tools/list" })) as unknown as {
      result: { tools: { name: string; inputSchema: { properties: Record<string, { enum?: string[] }> }; annotations: { destructiveHint: boolean; readOnlyHint: boolean } }[] };
    }
  ).result.tools;
  const tool = (name: string) => listed.find((t) => t.name === name)!;
  assert.equal(tool("set_view").annotations.destructiveHint, true);
  assert.equal(tool("update_record").annotations.destructiveHint, true);
  assert.equal(tool("create_space").annotations.destructiveHint, false);
  assert.equal(tool("update_space").annotations.readOnlyHint, false);
  assert.deepEqual(tool("set_view").inputSchema.properties.type.enum, ["table", "board", "calendar", "gallery", "list", "timeline", "form", "chart", "feed", "checklist"]);
  assert.ok(tool("update_record").inputSchema.properties.section);
  assert.ok(tool("update_record").inputSchema.properties.revision);
});

test("#919: record links keep their record through read_page and update_page", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Dienste", "database");
  const { id: record } = (await command(ana, { action: "row.create", pageId: db, cells: { title: "AdGuard Home" } })) as { id: string };
  const markdown = `- [AdGuard Home](</#page=${db}&row=${record}>)\n- [Ganz](</#page=${db}&row=${record}&full=1>)\n- [Datenbank](</#page=${db}>)`;
  const created = await ok(benWrite, "create_page", { workspaceId: wid, spaceId: teamSpace, title: "Links", markdown });
  const read = await call(benWrite, "read_page", { pageId: created.id });
  assert.equal(read.error, false, read.text);
  assert.ok(read.parts[0].includes(`#page=${db}&row=${record})`) || read.parts[0].includes(`#page=${db}&row=${record}>)`), read.parts[0]);
  assert.ok(read.parts[0].includes(`&row=${record}&full=1`), read.parts[0]);
  // The text as read, written back: the links still name the record.
  const text = read.parts[0].replace(/^\[Flowplan content[^\n]*\n<<<\S+\n/, "").replace(/\n\S+>>>$/, "");
  await ok(benWrite, "update_page", { pageId: created.id, markdown: text });
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", created.id))!.html;
  assert.ok(html.includes(`page=${db}&amp;row=${record}`) || html.includes(`page=${db}&row=${record}`), html);
  const again = await call(benWrite, "read_page", { pageId: created.id });
  assert.ok(again.parts[0].includes(`&row=${record}`), again.parts[0]);
  // The plain Markdown download, too.
  const { bytes } = await exportMarkdown(ben, { pageId: created.id, format: "markdown", includeSubpages: false });
  assert.ok(bytes.toString("utf8").includes(`#page=${db}&row=${record}`));
});

test("#921: set_view creates a board grouped by a select property and a calendar on a date property", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Aufgaben", "database");
  const props = await fields(db);
  const select = props.find((f) => f.type === "select")!;
  const date = props.find((f) => f.type === "date")!;
  const board = await ok(benWrite, "set_view", { databaseId: db, name: "Nach Status", type: "board", groupBy: select.name, position: 1 });
  assert.equal(board.view.type, "board");
  assert.equal(board.view.groupBy, select.name);
  assert.equal((await views(db))[0].id, board.view.id);
  assert.equal((await views(db))[0].groupBy, select.id);
  const cal = await ok(benWrite, "set_view", {
    databaseId: db,
    name: "Woche",
    type: "calendar",
    dateProperty: date.name,
    settings: { calendar: { mode: "week", weekStart: "monday" } },
    default: true,
  });
  const storedCal = (await views(db)).find((v) => v.id === cal.view.id)!;
  assert.equal(storedCal.dateField, date.id);
  assert.equal(storedCal.calendar?.mode, "week");
  // The week overview and week numbers (#1900, #1904); another mode ends the overview.
  const layout = async (calendar: Record<string, unknown>) => {
    await ok(benWrite, "set_view", { databaseId: db, view: storedCal.id, settings: { calendar } });
    return (await views(db)).find((v) => v.id === storedCal.id)!.calendar;
  };
  assert.deepEqual(await layout({ mode: "week", overview: true, weekNumbers: true }), { ...storedCal.calendar, overview: true, weekNumbers: true });
  assert.deepEqual(await layout({ mode: "week" }), { ...storedCal.calendar, weekNumbers: true });
  // "Farbe nach" (#2093): by name, only a select property, "" ends it.
  assert.equal((await layout({ colorField: select.name }))!.colorField, select.id);
  assert.ok((await layout({ colorField: date.name }).catch((e: Error) => e)) instanceof Error);
  assert.equal((await layout({ colorField: "" }))!.colorField, undefined);
  assert.equal(storedCal.default, true);
  // Filters, a filter group, sorts and the visible properties.
  const changed = await ok(benWrite, "set_view", {
    databaseId: db,
    view: "Nach Status",
    filters: [{ property: date.name, op: "in_relative", value: "this_week" }, { property: select.name, op: "any_of", values: [select.options![0]] }],
    sorts: [{ property: date.name, direction: "desc" }],
    properties: [props[0].name, date.name],
    settings: { hideEmptyGroups: true },
  });
  const storedBoard = (await views(db)).find((v) => v.id === board.view.id)!;
  assert.equal(storedBoard.filters.length, 2);
  assert.equal(storedBoard.filters[0].field, date.id);
  assert.equal(storedBoard.filters[0].timeZone, "UTC");
  assert.deepEqual(storedBoard.sorts, [{ field: date.id, direction: "desc" }]);
  assert.deepEqual(changed.view.properties, [props[0].name, date.name]);
  assert.ok(storedBoard.hiddenFields!.includes(select.id));
  assert.equal(storedBoard.groupSettings?.hideEmpty, true);
  // A moving date (#1863) keeps its token, in UTC unless a zone is given.
  const moving = await ok(benWrite, "set_view", { databaseId: db, view: board.view.id, filters: [{ property: date.name, op: "before", value: "@today" }] });
  assert.deepEqual(moving.view.filters, [{ property: date.name, op: "before", value: "@today", timeZone: "UTC" }]);
  await assert.rejects(ok(benWrite, "set_view", { databaseId: db, view: board.view.id, filters: [{ property: date.name, op: "eq", value: "@someday" }] }));
  // A section of the options (#2144) by its name, stored by its id.
  const open = await ok(benWrite, "update_property", { databaseId: db, property: select.name, optionSections: [{ name: "Offenes", options: [select.options![0]] }] });
  const sectionId = (open as unknown as { property: Field }).property.optionSections![0].id;
  const bySection = await ok(benWrite, "set_view", { databaseId: db, view: board.view.id, filters: [{ property: select.name, op: "any_of", values: ["@section:offenes"] }] });
  assert.deepEqual(bySection.view.filters, [{ property: select.name, op: "any_of", values: [`@section:${sectionId}`] }]);
  await refused(benWrite, "set_view", { databaseId: db, view: board.view.id, filters: [{ property: select.name, op: "eq", value: "@section:Nie" }] }, /Offenes/);
  const grouped = await ok(benWrite, "set_view", {
    databaseId: db,
    view: board.view.id,
    filterGroup: { join: "or", rules: [{ property: select.name, op: "eq", value: select.options![0] }, { join: "and", rules: [{ property: date.name, op: "empty" }] }] },
  });
  assert.equal(grouped.view.filterGroup.join, "or");
  assert.equal((await views(db)).find((v) => v.id === board.view.id)!.filters.length, 0);
  // read_page and query_database list the views with their settings.
  const read = await call(benWrite, "read_page", { pageId: db });
  const facts = JSON.parse(read.parts[1]) as { views: { id: string; type: string; groupBy?: string; dateProperty?: string }[] };
  assert.equal(facts.views.find((v) => v.id === board.view.id)!.groupBy, select.name);
  assert.equal(facts.views.find((v) => v.id === cal.view.id)!.dateProperty, date.name);
  const queried = await ok(benWrite, "query_database", { databaseId: db });
  assert.equal(queried.views.find((v: { id: string }) => v.id === cal.view.id).type, "calendar");
  // Delete: the records stay; the last view cannot go.
  const deleted = await ok(benWrite, "set_view", { databaseId: db, view: "woche", delete: true });
  assert.equal(deleted.deleted.name, "Woche");
  assert.equal((await views(db)).some((v) => v.id === cal.view.id), false);
  for (const v of (await views(db)).slice(1)) await ok(benWrite, "set_view", { databaseId: db, view: v.id, delete: true });
  await refused(benWrite, "set_view", { databaseId: db, view: board.view.id, delete: true }, /letzte Ansicht|last view/);
});

test("#921: set_view explains what is wrong", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Fehler", "database");
  const props = await fields(db);
  const select = props.find((f) => f.type === "select")!;
  await refused(benWrite, "set_view", { databaseId: db, type: "kanban" }, /type/);
  await refused(benWrite, "set_view", { databaseId: db, groupBy: "Ort" }, new RegExp(`(Vorhanden|Its properties): .*${select.name}`));
  await refused(benWrite, "set_view", { databaseId: db, filters: [{ property: select.name, op: "gt", value: "1" }] }, /(Möglich|Possible): .*any_of/);
  await refused(benWrite, "set_view", { databaseId: db, dateProperty: select.name }, /(Datumseigenschaft|date property)/);
  await refused(benWrite, "set_view", { databaseId: db, type: "board", settings: { calendar: { mode: "week" } } }, /calendar/);
  await refused(benWrite, "set_view", { databaseId: db, view: "Gibt es nicht", name: "x" }, /(Vorhanden|Its views)/);
  // A calendar needs a date property.
  const plain = await ok(benWrite, "create_page", { workspaceId: wid, spaceId: teamSpace, title: "Ohne Datum", kind: "database", properties: [{ name: "Ort", type: "text" }] });
  await refused(benWrite, "set_view", { databaseId: plain.id, type: "calendar" }, /(Datumseigenschaft|date property)/);
});

test("#1050: set_view makes a checklist of a task database, grouped by a select, with small properties", async () => {
  const shop = await ok(benWrite, "create_page", {
    workspaceId: wid,
    spaceId: teamSpace,
    title: "Einkauf",
    kind: "database",
    properties: [
      { name: "Erledigt", type: "checkbox" },
      { name: "Gang", type: "select", options: ["Obst", "Milch"] },
      { name: "Menge", type: "text" },
      { name: "Tags", type: "multiselect", options: ["a"] },
    ],
  });
  const list = await ok(benWrite, "set_view", { databaseId: shop.id, name: "Liste", type: "checklist", groupBy: "Gang", settings: { checklist: { meta: ["Menge"], completed: "end" } } });
  assert.equal(list.view.type, "checklist");
  assert.deepEqual(list.view.settings.checklist, { meta: ["Menge"], completed: "end" });
  const props = await fields(shop.id);
  const stored = (await views(shop.id)).find((v) => v.id === list.view.id)!;
  assert.equal(stored.groupBy, props.find((f) => f.name === "Gang")!.id);
  assert.deepEqual(stored.checklist?.meta, [props.find((f) => f.name === "Menge")!.id]);
  // Only a select groups it; only task databases get one.
  await refused(benWrite, "set_view", { databaseId: shop.id, view: "Liste", groupBy: "Tags" }, /(Auswahl-Eigenschaft|select property)/);
  await refused(benWrite, "set_view", { databaseId: shop.id, type: "board", settings: { checklist: { completed: "end" } } }, /checklist/);
  const notes = await ok(benWrite, "create_page", { workspaceId: wid, spaceId: teamSpace, title: "Notizen", kind: "database", properties: [{ name: "Ort", type: "text" }] });
  await refused(benWrite, "set_view", { databaseId: notes.id, type: "checklist" }, /(Erledigt-Eigenschaft|done property)/);
});

test("#921: rights – viewers, read tokens, locked and encrypted databases; hidden properties stay hidden", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Geschützt", "database");
  const before = JSON.stringify(await views(db));
  await refused(cleoWrite, "set_view", { databaseId: db, name: "X" });
  await refused(benRead, "set_view", { databaseId: db, name: "X" }, /only read/);
  await run("UPDATE pages SET locked=1 WHERE id=?", db);
  await refused(benWrite, "set_view", { databaseId: db, name: "X" }, /read-only|schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", db);
  assert.equal(JSON.stringify(await views(db)), before);
  const sealed = await createPage(wid, vault, ana.id, "Geheim");
  await refused(anaWrite, "set_view", { databaseId: sealed, name: "X" }, /verschlüsselt|encrypted|Keine Datenbank|not a database/i);
  // A property only owners read: Ana's condition on it stays, Ben neither
  // sees it nor can filter on it.
  const stored = await database(db);
  const secret: Field = { id: "salary", name: "Gehalt", type: "number", access: { read: "owners", write: "owners" } };
  const first = stored.views[0];
  await run(
    "UPDATE databases SET fields=?,views=?,version=version+1 WHERE page_id=?",
    JSON.stringify([...stored.fields, secret]),
    JSON.stringify([{ ...first, filters: [{ field: "salary", op: "gt", value: "1000000000000" }] }, ...stored.views.slice(1)]),
    db,
  );
  const listed = await ok(benWrite, "query_database", { databaseId: db });
  const shown = listed.views.find((v: { id: string }) => v.id === first.id);
  assert.equal(shown.hiddenConditions, 1);
  assert.equal(JSON.stringify(shown).includes("1000000000000"), false);
  await refused(benWrite, "set_view", { databaseId: db, view: first.id, filters: [{ property: "Gehalt", op: "gt", value: "5" }] }, /Gehalt/);
  const status = (await fields(db)).find((f) => f.type === "select")!;
  await ok(benWrite, "set_view", { databaseId: db, view: first.id, filters: [{ property: status.name, op: "eq", value: status.options![0] }] });
  const after = (await views(db)).find((v) => v.id === first.id)!;
  assert.deepEqual(after.filters.map((f) => f.field).sort(), [status.id, "salary"].sort());
  // Ana sees and changes it.
  const ana_ = await ok(anaWrite, "query_database", { databaseId: db });
  assert.ok(ana_.views.find((v: { id: string }) => v.id === first.id).filters.some((f: { property: string }) => f.property === "Gehalt"));
});

test("#922: create_space and update_space with the rights of the space dialogs", async () => {
  const created = await ok(benWrite, "create_space", { workspaceId: wid, name: "Wiki", icon: "📚", library: true });
  const row = (await one<{ name: string; icon: string; library: number; visibility: string; owner_id: string }>("SELECT * FROM spaces WHERE id=?", created.spaceId))!;
  assert.equal(row.name, "Wiki");
  assert.equal(row.icon, "📚");
  assert.equal(row.library, 1);
  assert.equal(row.visibility, "team");
  assert.equal(row.owner_id, ben.id);
  assert.equal(created.library, true);
  // Pages go in at once.
  await ok(benWrite, "create_page", { workspaceId: wid, spaceId: created.spaceId, title: "Start" });
  // A private sub-space.
  const sub = await ok(benWrite, "create_space", { workspaceId: wid, name: "Archiv", parentId: created.spaceId, private: true });
  assert.equal(sub.parentId, created.spaceId);
  assert.equal(sub.private, true);
  // Changed by its manager: name, icon, library; who sees it stays.
  const changed = await ok(benWrite, "update_space", { spaceId: sub.spaceId, name: "Altes Archiv", icon: "🗄️", library: true });
  assert.equal(changed.name, "Altes Archiv");
  assert.equal(changed.private, true);
  assert.equal(changed.library, true);
  await ok(benWrite, "update_space", { spaceId: created.spaceId, library: false });
  assert.equal((await one<{ library: number }>("SELECT library FROM spaces WHERE id=?", created.spaceId))!.library, 0);
  // Refused: viewers, guests, read tokens; other people's spaces; encrypted ones.
  await refused(cleoWrite, "create_space", { workspaceId: wid, name: "X" });
  await refused(gusWrite, "create_space", { workspaceId: wid, name: "X" }, /Gäste|Guests/);
  await refused(benRead, "create_space", { workspaceId: wid, name: "X" }, /only read/);
  await refused(cleoWrite, "update_space", { spaceId: created.spaceId, name: "X" });
  await refused(benWrite, "update_space", { spaceId: teamSpace, name: "X" }, /(verwalten|manage)/);
  await refused(anaWrite, "update_space", { spaceId: vault, name: "X" }, /verschlüsselt|encrypted/i);
  await refused(anaWrite, "create_space", { workspaceId: wid, name: "X", parentId: vault }, /verschlüsselt|encrypted/i);
  await refused(benWrite, "update_space", { spaceId: created.spaceId }, /(Nichts zu ändern|Nothing to change)/);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM spaces WHERE name='X'"))!.n), 0);
});

test("#1304: duplicate_space copies a template space with its pages and sub-spaces, with the rights of the space settings", async () => {
  const { all } = await import("../lib/db");
  const template = await ok(benWrite, "create_space", { workspaceId: wid, name: "Kundenvorlage", icon: "📁" });
  const intro = await ok(benWrite, "create_page", { workspaceId: wid, spaceId: template.spaceId, title: "Willkommen", markdown: "Hallo **Kunde**" });
  await ok(benWrite, "create_page", { workspaceId: wid, spaceId: template.spaceId, parentId: intro.id, title: "Ablauf" });
  const sub = await ok(benWrite, "create_space", { workspaceId: wid, name: "Projekte", parentId: template.spaceId });
  await ok(benWrite, "create_page", { workspaceId: wid, spaceId: sub.spaceId, title: "Projektplan", kind: "database" });
  const subSub = await ok(benWrite, "create_space", { workspaceId: wid, name: "Archiv", parentId: sub.spaceId });
  await ok(benWrite, "create_page", { workspaceId: wid, spaceId: subSub.spaceId, title: "Alt" });
  // A sub-space Ben cannot see stays out of his copy.
  await ok(anaWrite, "create_space", { workspaceId: wid, name: "Nur Ana", parentId: template.spaceId, private: true });

  const copy = await ok(benWrite, "duplicate_space", { spaceId: template.spaceId });
  assert.notEqual(copy.spaceId, template.spaceId);
  assert.match(copy.name, /^Kundenvorlage \((Kopie|copy)\)$/);
  assert.equal(copy.icon, "📁");
  assert.equal(copy.private, true, "private at first, as in the dialog");
  assert.equal(copy.parentId, null);
  assert.equal(copy.pages, 4);
  assert.equal(copy.subSpaces, 2);
  const pagesOf = async (spaceId: string) => (await all<{ id: string; title: string; parent_id: string | null }>("SELECT id,title,parent_id FROM pages WHERE space_id=? AND deleted_at IS NULL ORDER BY title", spaceId));
  const top = await pagesOf(copy.spaceId);
  assert.deepEqual(top.map((p) => p.title), ["Ablauf", "Willkommen"]);
  assert.equal(top.find((p) => p.title === "Ablauf")!.parent_id, top.find((p) => p.title === "Willkommen")!.id);
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", top.find((p) => p.title === "Willkommen")!.id))!.html, /Hallo <strong>Kunde<\/strong>/);
  const subs = await all<{ id: string; name: string }>("SELECT id,name FROM spaces WHERE parent_id=? AND deleted_at IS NULL", copy.spaceId);
  assert.deepEqual(subs.map((s) => s.name), ["Projekte"]);
  assert.deepEqual((await pagesOf(subs[0].id)).map((p) => p.title), ["Projektplan"]);
  const subSubs = await all<{ id: string; name: string }>("SELECT id,name FROM spaces WHERE parent_id=?", subs[0].id);
  assert.deepEqual(subSubs.map((s) => s.name), ["Archiv"]);
  assert.deepEqual((await pagesOf(subSubs[0].id)).map((p) => p.title), ["Alt"]);
  // The original is unchanged.
  assert.deepEqual((await pagesOf(template.spaceId)).map((p) => p.title), ["Ablauf", "Willkommen"]);

  // A name of its own, for the team.
  const named = await ok(benWrite, "duplicate_space", { spaceId: template.spaceId, name: "Kunde Meier", private: false });
  assert.equal(named.name, "Kunde Meier");
  assert.equal(named.private, false);
  // A sub-space on its own: the copy goes into the same parent, with what is below it.
  const subCopy = await ok(benWrite, "duplicate_space", { spaceId: sub.spaceId, name: "Projekte 2" });
  assert.equal(subCopy.parentId, template.spaceId);
  assert.equal(subCopy.pages, 2);
  assert.equal(subCopy.subSpaces, 1);

  // Refused: viewers, read tokens, spaces one does not manage or see, encrypted ones.
  const count = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM spaces WHERE workspace_id=?", wid))!.n);
  const before = await count();
  await refused(cleoWrite, "duplicate_space", { spaceId: template.spaceId });
  await refused(benRead, "duplicate_space", { spaceId: template.spaceId }, /only read/);
  await refused(benWrite, "duplicate_space", { spaceId: teamSpace }, /(verwalten|manage)/);
  const anaPrivate = await ok(anaWrite, "create_space", { workspaceId: wid, name: "Anas Notizen", private: true });
  await refused(benWrite, "duplicate_space", { spaceId: anaPrivate.spaceId }, /nicht gefunden|not found/);
  await refused(anaWrite, "duplicate_space", { spaceId: vault }, /verschlüsselt|encrypted/i);
  assert.equal(await count(), before + 1);
});

test("#925: update_record replaces one section of the record's document and refuses stale changes", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Notizen", "database");
  const { id: record } = (await command(ana, { action: "row.create", pageId: db, cells: { title: "Eintrag" } })) as { id: string };
  await ok(benWrite, "update_record", { databaseId: db, recordId: record, document: "# Ziele\n\nAlt\n\n# Notizen\n\nErste\n\n# Notizen\n\nZweite" });
  const read = await ok(benWrite, "get_record", { databaseId: db, recordId: record });
  assert.deepEqual(read.headings.map((h: { text: string }) => h.text), ["Ziele", "Notizen", "Notizen"]);
  assert.equal(typeof read.documentRevision, "string");
  const written = await ok(benWrite, "update_record", { databaseId: db, recordId: record, document: "Neu", section: "Ziele", revision: read.documentRevision });
  assert.notEqual(written.documentRevision, read.documentRevision);
  let html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", record))!.html;
  assert.ok(html.includes("Neu") && !html.includes("Alt") && html.includes("Erste"), html);
  // Stale: the revision read before the change.
  await refused(benWrite, "update_record", { databaseId: db, recordId: record, document: "Doch", section: "Ziele", revision: read.documentRevision }, /(veraltete Revision|outdated revision)/);
  // Two headings with the same text need occurrence.
  await refused(benWrite, "update_record", { databaseId: db, recordId: record, document: "x", section: "Notizen" }, /occurrence/);
  await ok(benWrite, "update_record", { databaseId: db, recordId: record, document: "Ersetzt", section: "Notizen", occurrence: 2, revision: written.documentRevision });
  html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", record))!.html;
  assert.ok(html.includes("Erste") && html.includes("Ersetzt") && !html.includes("Zweite"), html);
  await refused(benWrite, "update_record", { databaseId: db, recordId: record, document: "x", section: "Fehlt" }, /Ziele/);
  await refused(benWrite, "update_record", { databaseId: db, recordId: record, document: "x", section: "Ziele", documentMode: "append" }, /section/);
  await refused(benWrite, "update_record", { databaseId: db, recordId: record, properties: {}, revision: "x" }, /document/);
  // A record that was never opened has a revision too, and it holds.
  const { id: fresh } = (await command(ana, { action: "row.create", pageId: db, cells: { title: "Frisch" } })) as { id: string };
  const freshRead = await ok(benWrite, "get_record", { databaseId: db, recordId: fresh });
  await ok(benWrite, "update_record", { databaseId: db, recordId: fresh, document: "# A\n\nB", revision: freshRead.documentRevision });
  // Rights: viewers, read tokens, locked databases.
  const now = await ok(benWrite, "get_record", { databaseId: db, recordId: record });
  await refused(cleoWrite, "update_record", { databaseId: db, recordId: record, document: "x", section: "Ziele" });
  await refused(benRead, "update_record", { databaseId: db, recordId: record, document: "x", section: "Ziele" }, /only read/);
  await run("UPDATE pages SET locked=1 WHERE id=?", db);
  await refused(benWrite, "update_record", { databaseId: db, recordId: record, document: "x", section: "Ziele", revision: now.documentRevision }, /read-only|schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", db);
  assert.equal((await ok(benWrite, "get_record", { databaseId: db, recordId: record })).documentRevision, now.documentRevision);
});

test("#1105: set_view takes a select sort's order (options or name) and shows it", async () => {
  const db = await createPage(wid, teamSpace, ana.id, "Sortiert", "database");
  const props = await fields(db);
  const select = props.find((f) => f.type === "select")!;
  const date = props.find((f) => f.type === "date")!;
  const byName = await ok(benWrite, "set_view", {
    databaseId: db,
    name: "Alphabetisch",
    type: "table",
    sorts: [{ property: select.name, direction: "asc", by: "name" }, { property: date.name, direction: "desc", by: "name" }],
  });
  const stored = (await views(db)).find((v) => v.id === byName.view.id)!;
  // `by` only for selects and multi-selects.
  assert.deepEqual(stored.sorts, [{ field: select.id, direction: "asc", by: "name" }, { field: date.id, direction: "desc" }]);
  assert.deepEqual(byName.view.sorts, [{ property: select.name, direction: "asc", by: "name" }, { property: date.name, direction: "desc" }]);
  // Without `by`: the options' order (stored as no `by`, shown as "options").
  const byOptions = await ok(benWrite, "set_view", { databaseId: db, view: byName.view.id, sorts: [{ property: select.name, direction: "desc" }] });
  assert.deepEqual((await views(db)).find((v) => v.id === byName.view.id)!.sorts, [{ field: select.id, direction: "desc" }]);
  assert.deepEqual(byOptions.view.sorts, [{ property: select.name, direction: "desc", by: "options" }]);
  await refused(benWrite, "set_view", { databaseId: db, view: byName.view.id, sorts: [{ property: select.name, direction: "asc", by: "random" }] });
});

test("set_view: a description, and single columns that wrap (#2136)", async () => {
  const databaseId = await createPage(wid, teamSpace, ana.id, "Umbruch", "database");
  const [title, second] = await fields(databaseId);
  const first = (await views(databaseId)).find((v) => v.type === "table")!;
  const answer = await ok(benWrite, "set_view", { databaseId, view: first.id, description: "For the team", settings: { wrapColumns: [{ property: second.name, wrap: true }, { property: title.id, wrap: false }] } });
  const shown = answer.views.find((v: Json) => v.id === first.id);
  assert.equal(shown.description, "For the team");
  assert.deepEqual(shown.settings.wrapColumns, [{ property: second.name, wrap: true }, { property: title.name, wrap: false }]);
  await ok(benWrite, "set_view", { databaseId, view: first.id, description: "", settings: { wrapColumns: null } });
  const now = (await views(databaseId)).find((v) => v.id === first.id)!;
  assert.deepEqual([now.description, now.wrapFields], [undefined, undefined]);
});
