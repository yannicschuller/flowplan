// Audit (Nov 2026), second round: further ways that read the records or
// pages below a PIN-locked journal without the PIN – dashboard numbers,
// sprint charts, block extensions, linked databases, backlinks, link icons,
// ticket numbers, time reports, synced blocks, contacts (vCard, CardDAV),
// whiteboards, document authors, publishing with sub-pages, calendar and
// issue sync, webhooks and the text of notifications. Without the PIN none
// of them gives anything away; after journal.unlock they work again.
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-pin-readers-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.invalid";
// Only so a 127.0.0.1 dummy webhook target is accepted; nothing listens there.
process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE = "true";
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { computeMetric, metricSources } = await import("../modules/databases/dashboard-metric");
const { sprintCharts } = await import("../modules/databases/sprints");
const { queryPluginDatabase } = await import("../modules/marketplace/plugins");
const { databasePermission } = await import("../modules/document-model/plugin-protocol");
const { linkedDatabaseData } = await import("../modules/databases/linked-databases");
const { recordBacklinks } = await import("../modules/databases/relation-backlinks");
const { linkTargets } = await import("../modules/document-model/link-targets");
const { readablePrefixes, resolveTicket } = await import("../modules/database-model/ticket-refs");
const { timeReportData } = await import("../modules/timetracking/time-reports");
const { timeReport } = await import("../modules/timetracking/time-tracking");
const { listSyncedBlocks } = await import("../modules/documents/synced-blocks");
const { exportVCards, importVCards } = await import("../modules/contacts/contacts-io");
const { createCardDavAccess, createCardDavProfileLink } = await import("../modules/contacts/carddav");
const { documentAuthors } = await import("../modules/document-model/document-authors");
const { syncWhiteboard, whiteboardData } = await import("../modules/whiteboards/whiteboard");
const { facilitationState } = await import("../modules/whiteboards/whiteboard-facilitation");
const { saveCalendarMapping, syncCalendarMapping } = await import("../modules/calendar/calendar-sync");
const { syncIssues } = await import("../modules/issues/issue-sync");
const { createWebhook } = await import("../modules/notifications/webhooks");
const { notificationFeed } = await import("../modules/notifications/notification-feed");
const { queueNotificationDigests } = await import("../modules/notifications/mail");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  member = await account("Max");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const act = async <Input extends { action: string }>(input: Input, as = owner) => await api.command(as, input);
const status = async <T>(fn: () => T) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? "Missing rejection status";
  }
};
const create = async (input: { title: string; parentId?: string; kind?: string; databaseKind?: string }, as = owner) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, ...input }, as)).id;
const team = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;

// A parent page with the journal below it; below the journal a database,
// a document, a whiteboard, a contacts database and a synced block.
const parent = await create({ title: "Eltern" });
const journal = await create({ title: "Tagebuch", kind: "journal", parentId: parent });
const db = await create({ title: "Geheime DB", kind: "database", parentId: journal, databaseKind: "empty" });
const open = await create({ title: "Offene DB", kind: "database", databaseKind: "empty" });
let d = await api.database(db);
const title = d.fields[0].id;
await act({
  action: "database.update",
  pageId: db,
  version: d.version,
  views: d.views,
  fields: [
    ...d.fields,
    { id: "points", name: "Punkte", type: "number" },
    { id: "key", name: "Schlüssel", type: "id", prefix: "SEC" },
    { id: "rel", name: "Bezug", type: "relation", relationPage: open },
  ],
});
d = await api.database(db);
const openTitle = (await api.database(open)).fields[0].id;
const target = createdResult(await act({ action: "row.create", pageId: open, cells: { [openTitle]: "Offenes Ziel" } })).id;
const rid = createdResult(await act({ action: "row.create", pageId: db, cells: { [title]: "SECRET-ROW-TITLE", points: 42, rel: [target] } })).id;
await run("UPDATE rows SET number=1 WHERE id=?", rid);
const doc = await create({ title: "Notiz", parentId: journal });
await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState("<p>SECRET-DOC</p>"), "<p>SECRET-DOC</p>", doc);
const board = await create({ title: "Tafel", kind: "whiteboard", parentId: journal });
const boardPage = await one<Page>("SELECT * FROM pages WHERE id=?", board);
assert.ok(boardPage);
const contacts = await create({ title: "Kontakte", kind: "database", databaseKind: "contacts", parentId: journal });
const contactTitle = (await api.database(contacts)).fields[0].id;
await act({ action: "row.create", pageId: contacts, cells: { [contactTitle]: "SECRET-CONTACT" } });
const synced = await create({ title: "Synchron", parentId: journal });
await run("UPDATE pages SET synced=1 WHERE id=?", synced);
await run("UPDATE documents SET html=? WHERE page_id=?", "<p>SECRET-SYNCED</p>", synced);
// Outside the journal: the member's own document with a linked view of the
// locked database, a block extension allowed to read it, time on a record.
const host = await create({ title: "Mit Einbettung" }, member);
const block = id();
const linkedHtml = `<div data-linked-database="${block}" data-linked-source="${db}" data-linked-views="${JSON.stringify(d.views).replace(/"/g, "&quot;")}" data-linked-version="1"></div>`;
await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(linkedHtml), linkedHtml, host);
const plugin = id();
await run(
  "INSERT INTO plugins(id,workspace_id,url,origin,manifest,permissions,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
  plugin,
  wid,
  "https://plugins.example.org/p.json",
  "https://plugins.example.org",
  JSON.stringify({ name: "P", entry: "https://plugins.example.org/" }),
  JSON.stringify([databasePermission(db)]),
  owner.id,
  Date.now(),
  Date.now(),
);
await run(`INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,"end",note) VALUES(?,?,?,?,?,?,?,?)`, id(), db, rid, "spent", owner.id, Date.now() - 60_000, Date.now() - 30_000, "");
// The member's calendar connection, and one mapping of the owner's issue sync.
const connection = id();
await run("INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,created_at) VALUES(?,?,?,?,?,?)", connection, member.id, "google", "max@example.test", "x", Date.now());
const mapping = id();
await run(
  "INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,created_at) VALUES(?,?,?,?,?,?,?)",
  mapping,
  connection,
  member.id,
  db,
  d.views[0].id,
  "primary",
  Date.now(),
);
const issues = id();
await run(
  "INSERT INTO issue_connections(id,workspace_id,provider,token,hook_token,hook_secret,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
  issues,
  wid,
  "github",
  "x",
  id(),
  "x",
  owner.id,
  Date.now(),
);
await run("INSERT INTO issue_sync_maps(page_id,connection_id,repo,config,created_at) VALUES(?,?,?,?,?)", db, issues, "acme/app", "{}", Date.now());
// A reminder about the record for the member, as the reminder job writes it.
await run(
  "INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,created_at) VALUES(?,?,?,?,?,'mention',?)",
  id(),
  member.id,
  "Erinnerung: „SECRET-ROW-TITLE“ – Wann: 10.11.2026",
  db,
  rid,
  "2026-01-01 00:00:00",
);

await act({ action: "journal.lock", pageId: journal, pin: "471108" });
await act({ action: "journal.relock", pageId: journal });
const hook = await createWebhook(owner, { workspaceId: wid, url: "http://127.0.0.1:9/hook", events: ["row.created", "row.updated"] });

const leaks = async () => {
  const has = <T>(value: T) => JSON.stringify(value ?? null).includes("SECRET");
  return {
    metric: (await status(async () => await computeMetric(member, { source: db, view: "", aggregate: "sum", field: "points" }))) === 200,
    sources: (await metricSources(member, wid)).some((s) => s.id === db),
    sprint: (await status(async () => await sprintCharts(member, db, "none"))) !== 423,
    plugin: (await status(async () => await queryPluginDatabase(member, { pluginId: plugin, pageId: host, databaseId: db }))) === 200,
    linked: (await status(async () => await linkedDatabaseData(member, host, block))) === 200,
    linkedHost: (await status(async () => await linkedDatabaseData(member, doc, id()))) !== 423,
    backlinks: has(await recordBacklinks(member, open, target)),
    icons: !!(await linkTargets(member, [`${db}:${rid}`]))[`${db}:${rid}`],
    prefixes: (await readablePrefixes(member, wid)).some((p) => p.prefix === "SEC"),
    ticket: has(await resolveTicket(member, wid, "SEC-1")),
    timeReport: (await status(async () => await timeReport(member, db))) === 200,
    timeEntries: has(await timeReportData(member, { workspace: wid })),
    synced: has(await listSyncedBlocks(member, wid)),
    vcard: (await status(async () => await exportVCards(member, contacts))) === 200,
    carddav: (await status(async () => await createCardDavAccess(member, contacts))) === 200,
    profile: (await status(async () => await createCardDavProfileLink(member, contacts))) === 200,
    vcardImport: (await status(async () => await importVCards(member, contacts, "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Import Probe\r\nEND:VCARD\r\n"))) === 200,
    authors: (await status(async () => await documentAuthors(member, doc))) === 200,
    board: (await status(async () => await syncWhiteboard(member, { pageId: board, generation: (await whiteboardData(boardPage)).generation }))) === 200,
    facilitation: (await status(async () => await facilitationState(member, board))) === 200,
    inbox: has((await api.bootstrap(member, wid)).notifications),
    feed: has(await notificationFeed(member, null)),
  };
};

test("without the PIN nothing below the journal comes through these ways", async () => {
  assert.deepEqual(await leaks(), {
    metric: false,
    sources: false,
    sprint: false,
    plugin: false,
    linked: false,
    linkedHost: false,
    backlinks: false,
    icons: false,
    prefixes: false,
    ticket: false,
    timeReport: false,
    timeEntries: false,
    synced: false,
    vcard: false,
    carddav: false,
    profile: false,
    vcardImport: false,
    authors: false,
    board: false,
    facilitation: false,
    inbox: false,
    feed: false,
  });
  // The inbox says why instead.
  assert.ok((await api.bootstrap(member, wid)).notifications.some((n) => n.body === "Dieses Journal ist gesperrt."));
  // Publishing the parent with its sub-pages leaves a journal with a PIN
  // out, with all its days (modules/publishing/publication.ts).
  assert.equal(await status(async () => await act({ action: "page.publish", pageId: parent, enabled: true, includeChildren: true }, member)), 200);
  assert.deepEqual((await all<{ page_id: string }>("SELECT page_id FROM publication_pages WHERE root_id=?", parent)).map((p) => p.page_id), [parent]);
  await act({ action: "page.publish", pageId: parent, enabled: false }, member);
  // Calendar and issue sync stay closed, setting them up as well.
  assert.equal(await status(async () => await saveCalendarMapping(member, { connectionId: connection, pageId: db, viewId: d.views[0].id, calendarId: "other" })), 423);
  assert.equal(await status(() => syncCalendarMapping(mapping)), 423);
  const sync = await syncIssues(db);
  assert.equal(sync.ok, false);
  assert.equal("error" in sync && sync.error, "Dieses Journal ist gesperrt.");
  // The e-mail digest names no record either.
  assert.equal(await queueNotificationDigests(Date.now()), 1);
  const mail = await all<{ text: string; html: string; subject: string }>("SELECT subject,text,html FROM mail_queue");
  assert.ok(mail.length && !mail.some((m) => (m.subject + m.text + m.html).includes("SECRET")));
  // A change by someone who entered the PIN goes to no webhook of the owner who has not.
  await act({ action: "journal.unlock", pageId: journal, pin: "471108" }, member);
  await act({ action: "row.create", pageId: db, cells: { [title]: "SECRET-NEW" } }, member);
  await act({ action: "journal.relock", pageId: journal }, member);
  assert.deepEqual(await all("SELECT 1 FROM webhook_deliveries WHERE webhook_id=?", hook.id), []);
});

test("after journal.unlock the same ways work again", async () => {
  await act({ action: "journal.unlock", pageId: journal, pin: "471108" }, member);
  const after = await leaks();
  // Sprint charts: no such sprint (404), but no longer the lock.
  assert.deepEqual(after, {
    metric: true,
    sources: true,
    sprint: true,
    plugin: true,
    linked: true,
    linkedHost: true,
    backlinks: true,
    icons: true,
    prefixes: true,
    ticket: true,
    timeReport: true,
    timeEntries: true,
    synced: true,
    vcard: true,
    carddav: true,
    profile: true,
    vcardImport: true,
    authors: true,
    board: true,
    facilitation: true,
    inbox: true,
    feed: true,
  });
  assert.equal(await status(async () => await act({ action: "page.publish", pageId: parent, enabled: true, includeChildren: true }, member)), 200);
});
