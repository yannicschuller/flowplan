// New synced, query and linked database blocks over MCP (#920, phase 2,
// modules/mcp/mcp-blocks.ts, modules/document-model/query-block-directive.ts): created from
// directives with the writer's rights, read back by read_page in the form
// they were written, and written back unchanged they stay as stored.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-blocks-create-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, all, id } = await import("../modules/platform/db");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command, bootstrap, database } = await import("../modules/api/api");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { createCollection } = await import("../modules/search/collections");
const { queryDirectiveConfig, queryDirectiveAttributes } = await import("../modules/document-model/query-block-directive");
const { normalizeQueryConfig } = await import("../modules/document-model/query-block");
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { mcpError, mcpResult, toolResult, type McpArguments } from "./helpers/mcp-response";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity, scope = "write") {
  const { token } = z.looseObject({ token: z.string() }).parse(await command(user, { action: "token.create", name: "MCP", scope }));
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
let seq = 0;
async function call(user: Identity, name: string, args: McpArguments) {
  const callId = ++seq;
  const answer = await handleMcpMessage(user, { jsonrpc: "2.0", id: callId, method: "tools/call", params: { name, arguments: args } });
  if (answer && "error" in answer) return { error: true, text: mcpError(answer, callId).message, parts: [] };
  const result = mcpResult(answer, callId, toolResult);
  return { error: !!result.isError, text: result.content[0].text, parts: result.content.map((c) => c.text) };
}
const ok = async (user: Identity, name: string, args: McpArguments) => {
  const answer = await call(user, name, args);
  assert.equal(answer.error, false, answer.text);
  return JSON.parse(answer.text);
};
const refusedWith = async (user: Identity, pageId: string, markdown: string, pattern: RegExp) => {
  const answer = await call(user, "update_page", { pageId, markdown });
  assert.equal(answer.error, true, markdown);
  assert.match(answer.text, pattern, markdown);
};
async function read(user: Identity, pageId: string) {
  const answer = await call(user, "read_page", { pageId });
  assert.equal(answer.error, false, answer.text);
  return /<<<FLOWPLAN-CONTENT-\w+\n([\s\S]*)\nFLOWPLAN-CONTENT-\w+>>>/.exec(answer.parts[0])![1];
}
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const syncedCount = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE synced=1"))!.n);
// read → write → read: the same Markdown and the same stored text.
async function roundTrip(user: Identity, pageId: string) {
  const markdown = await read(user, pageId);
  const before = await html(pageId);
  await ok(user, "update_page", { pageId, markdown: markdown.replace(/^# [^\n]*\n\n/, "") });
  assert.equal(await read(user, pageId), markdown);
  assert.equal(await html(pageId), before);
  return markdown;
}

const ana = await person("Ana"),
  ben = await person("Ben"),
  gus = await person("Gus"),
  vera = await person("Vera"),
  olga = await person("Olga");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
await createWorkspace(olga.id, "Anderswo");
const team = (await bootstrap(ana, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(input: Input, as = ana) => createdResult(await command(as, input));
const secretSpace = (await act({ action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const page = async (title: string, spaceId = team, kind = "document") => (await act({ action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
// A page shared with the guest Gus to edit (guests see only what is shared with them).
const guestPage = async (title: string) => {
  const pageId = await page(title);
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", pageId, gus.id, "editor");
  return pageId;
};
const anaMcp = await tokenFor(ana),
  benMcp = await tokenFor(ben),
  gusMcp = await tokenFor(gus),
  veraMcp = await tokenFor(vera),
  benReadOnly = await tokenFor(ben, "read");

const handbook = await page("Handbuch");
const salaries = await page("Gehälter", secretSpace);
const tasksDb = await page("Aufgaben", team, "database");
const secretDb = await page("Budget", secretSpace, "database");
// A synced block in the private space, made by Ana in the editor.
const secretSynced = (await act({ action: "synced.create", pageId: salaries, html: "<p>Vertraulich</p>" })).id;

test("a new synced block from :::synced, a reference by id, and the round trip", async () => {
  const before = await syncedCount();
  const { id: doc } = await ok(benMcp, "create_page", {
    workspaceId: wid,
    spaceId: team,
    title: "Wiki",
    markdown: `Oben\n\n:::synced\nGemeinsamer **Text** mit :badge[Gilt]{color=green}\n\n- Punkt\n:::\n\nUnten`,
  });
  assert.equal(await syncedCount(), before + 1);
  const stored = await html(doc);
  const sid = /data-synced-block="([0-9a-f-]{36})"/.exec(stored)![1];
  const made = await one<{ synced: number; parent_id: string; workspace_id: string }>("SELECT synced,parent_id,workspace_id FROM pages WHERE id=?", sid);
  // Made like the editor's: a synced page below the page that shows it.
  assert.equal(made?.synced, 1);
  assert.equal(made?.parent_id, doc);
  const content = await html(sid);
  assert.match(content, /<strong>Text<\/strong>/);
  assert.match(content, /data-status-badge="green"/);
  assert.match(content, /<li>/);
  // Read as a reference; written back unchanged it stays the same block.
  const markdown = await roundTrip(benMcp, doc);
  assert.match(markdown, new RegExp(`Oben\\n\\n::synced\\{id=${sid}\\}\\n\\nUnten`));
  assert.equal(await syncedCount(), before + 1);
  // The same block on another page, by its id.
  const other = await page("Anderswo");
  await ok(benMcp, "update_page", { pageId: other, markdown: `Auch hier:\n\n::synced{id=${sid}}` });
  assert.match(await html(other), new RegExp(`data-synced-block="${sid}"`));
  await roundTrip(benMcp, other);
  // Its content is a page: read and changed like one.
  assert.match(await read(benMcp, sid), /Gemeinsamer \*\*Text\*\*/);
  // Two new ones with the same content stay two.
  await ok(benMcp, "update_page", { pageId: other, markdown: ":::synced\nGleich\n:::\n\n:::synced\nGleich\n:::" });
  assert.equal(await syncedCount(), before + 3);
});

test("synced blocks: refusals", async () => {
  const doc = await page("Ziel");
  const before = await syncedCount();
  // A source the writer cannot read (private space), also for a guest.
  await refusedWith(benMcp, doc, `::synced{id=${secretSynced}}`, /synchronisierten Block gibt es nicht oder du kannst ihn nicht lesen/);
  await refusedWith(gusMcp, await guestPage("Gast"), `::synced{id=${secretSynced}}`, /synchronisierten Block gibt es nicht oder du kannst ihn nicht lesen/);
  // A page that is no synced block, an id that is none, no id at all.
  await refusedWith(benMcp, doc, `::synced{id=${handbook}}`, /kein synchronisierter Block/);
  await refusedWith(benMcp, doc, "::synced{id=nope}", /Unbekannter synchronisierter Block/);
  await refusedWith(benMcp, doc, "::synced", /braucht id=/);
  // No new synced block inside a new one, none empty.
  await refusedWith(benMcp, doc, "::::synced\nA\n\n:::synced\nB\n:::\n::::", /keinen weiteren neuen/);
  await refusedWith(benMcp, doc, ":::synced\n:::", /braucht Inhalt/);
  // A target the writer may not change: a viewer, a read-only token.
  await refusedWith(veraMcp, doc, ":::synced\nNeu\n:::", /./);
  await refusedWith(benReadOnly, doc, ":::synced\nNeu\n:::", /./);
  // Ana may show her own block where Ben can see the page.
  await ok(anaMcp, "update_page", { pageId: doc, markdown: `::synced{id=${secretSynced}}` });
  assert.equal(await syncedCount(), before);
  // Ben cannot read it, but writing the text back unchanged keeps it.
  const markdown = await read(benMcp, doc);
  assert.match(markdown, new RegExp(`::synced\\{id=${secretSynced}\\}`));
  await ok(benMcp, "update_page", { pageId: doc, markdown: markdown.replace(/^# [^\n]*\n\n/, "") + "\nMehr" });
  assert.match(await html(doc), new RegExp(`data-synced-block="${secretSynced}"`));
});

test("query blocks: written with their definition, read back the same", async () => {
  const shared = (await createCollection(ana, { workspaceId: wid, name: "Wiki", query: "type:document", shared: true })).id;
  const items = `::query[Offene Angebote]{mode=items query="type:record #angebot" display=table columns="updated,prop:Status" sort=title dir=asc group=tag limit=25}`;
  const tasks = `::query[Meine Woche]{mode=tasks group=page status=done due=range from=2026-12-01 to=2026-12-31 scope=space space=${team} priority=high}`;
  const collection = `::query{mode=items collection=${shared}}`;
  const { id: doc } = await ok(benMcp, "create_page", { workspaceId: wid, spaceId: team, title: "Abfragen", markdown: [items, tasks, collection, "::query"].join("\n\n") });
  const configs = [...(await html(doc)).matchAll(/data-query-block(?:="([^"]*)")?/g)].map((m) => (m[1] ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  assert.equal(configs.length, 4);
  const first = JSON.parse(configs[0]);
  assert.equal(first.mode, "items");
  assert.equal(first.title, "Offene Angebote");
  assert.equal(first.query, "type:record #angebot");
  assert.equal(first.display, "table");
  assert.deepEqual(first.columns, ["updated", "prop:Status"]);
  assert.equal(first.limit, 25);
  const second = JSON.parse(configs[1]);
  assert.deepEqual(second.tasks, { ...second.tasks, status: "done", due: "range", from: "2026-12-01", to: "2026-12-31", assignee: "me", scope: "space", scopeId: team, priority: "high" });
  assert.equal(JSON.parse(configs[2]).collection, shared);
  // A bare ::query is a block not set up yet.
  assert.equal(configs[3], "");
  const markdown = await roundTrip(benMcp, doc);
  for (const line of [items, tasks, collection]) assert.ok(markdown.includes(line), markdown);
  assert.match(markdown, /\n::query\n/);
  // The same configuration as the editor stores it (the same normalizer).
  for (const config of configs.slice(0, 3)) assert.deepEqual(JSON.parse(config), normalizeQueryConfig(config));
  // A block another person set up, with a collection Ben cannot see:
  // written back unchanged it stays.
  const own = (await createCollection(ana, { workspaceId: wid, name: "Privat", query: "Gehalt" })).id;
  await ok(anaMcp, "update_page", { pageId: doc, mode: "append", markdown: `::query{mode=items collection=${own}}` });
  await roundTrip(benMcp, doc);
  await refusedWith(benMcp, await page("Leer"), `::query{mode=items collection=${own}}`, /Sammlung gibt es nicht/);
});

test("query blocks: invalid definitions and rights are refused with clear errors", async () => {
  const doc = await page("Fehler");
  const cases: [string, RegExp][] = [
    ["::query{mode=items display=grid}", /Ungültiger Wert „grid“ für display in ::query \(erlaubt: list, table, cards\)/],
    ["::query{mode=list}", /für mode .*erlaubt: items, tasks/],
    ["::query{mode=items colour=red}", /Unbekanntes Attribut „colour“/],
    ["::query{mode=items status=open}", /status= gibt es in ::query nur mit mode=tasks/],
    ["::query{mode=tasks query=x}", /query= gibt es in ::query nur mit mode=items/],
    ['::query{mode=items query="(offen"}', /Abfrage in ::query ist fehlerhaft: eine Klammer wird nicht geschlossen/],
    ["::query{mode=items limit=7}", /für limit .*erlaubt: 10, 25, 50/],
    ["::query{mode=items columns=type,owner}", /„owner“ für columns/],
    ["::query{mode=tasks sort=prop:Status}", /für sort/],
    ["::query{mode=tasks due=week from=2026-01-01}", /from= gibt es in ::query nur mit due=range/],
    ["::query{mode=tasks assignee=jemand}", /für assignee/],
    [`::query{mode=tasks scope=space page=${handbook}}`, /page= passt nicht zu scope=space/],
    [`::query{mode=items query=a collection=${handbook}}`, /query= oder collection=, nicht beides/],
  ];
  for (const [markdown, pattern] of cases) await refusedWith(benMcp, doc, markdown, pattern);
  // What the writer may not see: a page or space, a person elsewhere.
  await refusedWith(benMcp, doc, `::query{mode=tasks scope=page page=${salaries}}`, /nicht lesen/);
  await refusedWith(benMcp, doc, `::query{mode=tasks scope=space space=${secretSpace}}`, /Bereich gibt es nicht/);
  await refusedWith(benMcp, doc, `::query{mode=tasks assignee=${olga.id}}`, /Person gibt es in diesem Arbeitsbereich nicht/);
  // A guest asks only for their own tasks.
  const forGuest = await guestPage("Gastabfrage");
  await refusedWith(gusMcp, forGuest, `::query{mode=tasks assignee=${ben.id}}`, /Als Gast/);
  await ok(gusMcp, "update_page", { pageId: forGuest, markdown: "::query{mode=tasks assignee=me}" });
  // Someone who may not change the page, or a read-only token.
  await refusedWith(veraMcp, doc, "::query{mode=items}", /./);
  await refusedWith(benReadOnly, doc, "::query{mode=items}", /./);
  assert.equal((await html(doc)).includes("data-query-block"), false);
  // Allowed: a person of the workspace, a readable page.
  await ok(benMcp, "update_page", { pageId: doc, markdown: `::query{mode=tasks assignee=${ana.id} scope=page page=${handbook}}` });
  assert.match(await html(doc), /data-query-block/);
});

test("the query directive maps both ways without the database", () => {
  const written = queryDirectiveConfig("Liste", { mode: "items", query: "#a", sort: "prop:Preis", group: "prop:Ort", columns: "none" });
  assert.ok("config" in written);
  const back = queryDirectiveAttributes(z.looseObject({ config: z.string() }).parse(written).config);
  assert.deepEqual(back, { label: "Liste", attrs: { mode: "items", query: "#a", columns: "none", sort: "prop:Preis", group: "prop:Ort" } });
  // The other mode's settings a block keeps from the editor do not show.
  const stored = JSON.stringify({ ...normalizeQueryConfig({ mode: "tasks" }), query: "alt", tasks: { ...normalizeQueryConfig({}).tasks, due: "week", from: "2026-01-01" } });
  assert.deepEqual(queryDirectiveAttributes(stored).attrs, { mode: "tasks", due: "week" });
  assert.deepEqual(queryDirectiveConfig("", {}), { config: "" });
});

test("linked databases: a new one from a source and view, kept by its id", async () => {
  const [view] = (await database(tasksDb)).views;
  const { id: doc } = await ok(benMcp, "create_page", {
    workspaceId: wid,
    spaceId: team,
    title: "Übersicht",
    markdown: `::database{source=${tasksDb}}\n\n::database[Egal]{source=${tasksDb} view=${view.id} compact=true width=full}`,
  });
  const stored = await html(doc);
  const blocks = [...stored.matchAll(/<div[^>]*data-linked-database="([0-9a-f-]{36})"[^>]*>/g)];
  assert.equal(blocks.length, 2);
  assert.notEqual(blocks[0][1], blocks[1][1]);
  assert.match(blocks[0][0], new RegExp(`data-linked-source="${tasksDb}"`));
  assert.match(blocks[1][0], /data-linked-compact="true"/);
  assert.match(blocks[1][0], /data-linked-width="full"/);
  // A copy of the view with an id of its own, as the editor's picker makes it.
  const views = JSON.parse(/data-linked-views="([^"]*)"/.exec(blocks[0][0])![1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
  assert.equal(views.length, 1);
  assert.equal(views[0].type, view.type);
  assert.notEqual(views[0].id, view.id);
  const markdown = await roundTrip(benMcp, doc);
  assert.ok(markdown.includes(`::database[Aufgaben]{id=${blocks[0][1]} source=${tasksDb}}`), markdown);
  assert.ok(markdown.includes(`::database[Aufgaben]{id=${blocks[1][1]} source=${tasksDb} compact=true width=full}`), markdown);
  // The block's options change in place, the block stays.
  await ok(benMcp, "update_page", { pageId: doc, markdown: markdown.replace(/^# [^\n]*\n\n/, "").replace(" compact=true width=full", "") });
  const changed = await html(doc);
  assert.equal(changed.includes("data-linked-compact"), false);
  assert.ok(changed.includes(`data-linked-database="${blocks[1][1]}"`));
  // Each block once; an id the text does not hold is no block.
  await refusedWith(benMcp, doc, `::database{id=${blocks[0][1]}}\n\n::database{id=${blocks[0][1]}}`, /mehrmals/);
  await refusedWith(benMcp, doc, `::database{id=${id()}}`, /gibt es in diesem Text nicht/);
  await refusedWith(benMcp, doc, `::database{id=${blocks[0][1]} source=${secretDb}}`, /Quelle einer bestehenden/);
});

test("linked databases: refusals", async () => {
  const doc = await page("Einbettung");
  await refusedWith(benMcp, doc, `::database{source=${secretDb}}`, /Datenbank gibt es nicht oder du kannst sie nicht lesen/);
  await refusedWith(gusMcp, await guestPage("Gasteinbettung"), `::database{source=${tasksDb}}`, /Datenbank gibt es nicht oder du kannst sie nicht lesen/);
  await refusedWith(benMcp, doc, `::database{source=${handbook}}`, /keine Datenbank/);
  await refusedWith(benMcp, doc, `::database{source=${tasksDb} view=${id()}}`, /keine Ansicht/);
  await refusedWith(benMcp, doc, "::database", /braucht source=/);
  await refusedWith(benMcp, doc, `::database{source=${tasksDb} size=big}`, /Unbekanntes Attribut „size“/);
  await refusedWith(benMcp, doc, `::database{source=${tasksDb} compact=yes}`, /für compact/);
  // Olga's database lies in another workspace.
  const olgaWs = (await all<{ workspace_id: string }>("SELECT workspace_id FROM members WHERE user_id=?", olga.id))[0].workspace_id;
  const olgaSpace = (await bootstrap(olga, olgaWs)).spaces[0].id;
  const olgaDb = createdResult(await command(olga, { action: "page.create", workspaceId: olgaWs, spaceId: olgaSpace, title: "Fremd", kind: "database" }));
  await refusedWith(benMcp, doc, `::database{source=${olgaDb.id}}`, /nicht lesen/);
  // A target the writer may not change.
  await refusedWith(veraMcp, doc, `::database{source=${tasksDb}}`, /./);
  await refusedWith(benReadOnly, doc, `::database{source=${tasksDb}}`, /./);
  assert.equal((await html(doc)).includes("data-linked-database"), false);
  // Ana may embed her budget.
  await ok(anaMcp, "update_page", { pageId: doc, markdown: `::database{source=${secretDb}}` });
  assert.match(await html(doc), new RegExp(`data-linked-source="${secretDb}"`));
});
