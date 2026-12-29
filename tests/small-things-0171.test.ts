// Small things of 0.17.1 on the server: where a page may go as page.move
// says it, the view a person had open last, connected apps in the settings
// at every level, and linked records named in notifications only to those
// who may read them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-small-0171-"));
const { all, id, one, run } = await import("../lib/db");
const { createPage, createWorkspace } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { bootstrap, command, database, pageData } = await import("../lib/api");
const { allowedTargets, moveTargets } = await import("../lib/move-targets");
const { firstView } = await import("../components/last-view");
const { recordTitle } = await import("../lib/record-title");
const { processPageReminders } = await import("../lib/page-reminders");
const { SETTINGS_SECTIONS, settingsWithConnectedApps } = await import("../lib/settings-sections");
const { sectionVisible, hiddenEntries } = await import("../lib/settings-level");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const owner = await person("Olga"),
  ben = await person("Ben");
const wid = await createWorkspace(owner.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? AND visibility='team'", wid))!.id;
async function space(name: string, visibility: string, by: string) {
  const sid = id();
  await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id) VALUES(?,?,?,?,?,?)", sid, wid, name, "", visibility, by);
  return sid;
}
const mine = await space("Ben privat", "private", ben.id),
  hers = await space("Olga privat", "private", owner.id);

test("page.movePlaces offers exactly what page.move takes", async () => {
  const page = await createPage(wid, team, owner.id, "Zieht um", "document");
  const below = await createPage(wid, team, owner.id, "Darunter", "document");
  await run("UPDATE pages SET parent_id=? WHERE id=?", page, below);
  const free = await createPage(wid, team, owner.id, "Frei", "document"),
    locked = await createPage(wid, team, owner.id, "Schreibgeschützt", "document"),
    own = await createPage(wid, mine, ben.id, "In meinem", "document"),
    secret = await createPage(wid, hers, owner.id, "In ihrem", "document");
  await run("UPDATE pages SET locked=1 WHERE id=?", locked);
  const places = (await command(ben, { action: "page.movePlaces", pageId: page })) as { spaces: string[]; refused: string[] };
  assert.ok(!JSON.stringify(places).includes(hers) && !JSON.stringify(places).includes(secret), "nothing about what Ben cannot read");
  assert.ok(places.refused.includes(locked));
  const takes = async (body: Record<string, unknown>) => {
    const before = (await one<Page>("SELECT * FROM pages WHERE id=?", page))!;
    try {
      await command(ben, { action: "page.move", pageId: page, ...body });
    } catch {
      return false;
    }
    await run("UPDATE pages SET space_id=?,parent_id=? WHERE id=?", before.space_id, before.parent_id, page);
    await run("UPDATE pages SET space_id=? WHERE id=?", before.space_id, below);
    return true;
  };
  for (const pid of [free, locked, own])
    assert.equal(await takes({ parentId: pid, spaceId: (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!.space_id }), !places.refused.includes(pid), pid);
  for (const sid of [team, mine]) assert.equal(await takes({ parentId: null, spaceId: sid }), places.spaces.includes(sid), sid);

  const boot = await bootstrap(ben, wid);
  const options = allowedTargets(moveTargets({ spaces: boot.spaces as never, pages: boot.pages as never, exclude: new Set([page, below]), untitled: "Ohne Titel" }), places);
  assert.ok(options.some((o) => o.value === `page:${free}`) && !options.some((o) => o.value === `page:${locked}`));
});

test("a private space of someone else keeps its pages: no place outside is offered", async () => {
  const page = await createPage(wid, hers, owner.id, "Bleibt", "document");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','editor','page',?)", page, ben.id, wid);
  const places = (await command(ben, { action: "page.movePlaces", pageId: page })) as { spaces: string[]; refused: string[] };
  assert.ok(!places.spaces.includes(team));
  await assert.rejects(async () => await command(ben, { action: "page.move", pageId: page, parentId: null, spaceId: team }));
});

test("a refused destination stays, greyed out, only above an allowed one", () => {
  const at = (value: string, level: number) => ({ value, label: value, path: [], level, kind: "page" as const });
  const list = [at("space:a", 0), at("page:1", 1), at("page:2", 2), at("page:3", 1), at("space:b", 0), at("page:4", 1)];
  assert.deepEqual(
    allowedTargets(list, { spaces: [], refused: ["1", "3", "4"] }).map((o) => [o.value, !!o.disabled]),
    [["space:a", true], ["page:1", true], ["page:2", false]],
  );
  assert.equal(allowedTargets(list, null).length, list.length);
});

test("the view open last is kept per person; a deleted one falls back", async () => {
  const db = await createPage(wid, team, owner.id, "Projekte", "database");
  const d = await database(db);
  const views = [d.views[0], { ...d.views[0], id: "board", name: "Board", type: "board" as const }];
  await command(owner, { action: "database.update", pageId: db, version: d.version, fields: d.fields, views });
  const last = async (who: typeof owner) => ((await pageData(who, db)) as { lastView?: string | null }).lastView ?? null;
  assert.equal(await last(ben), null);
  await command(ben, { action: "database.lastView", pageId: db, viewId: "board" });
  assert.equal(await last(ben), "board");
  assert.equal(await last(owner), null);
  await assert.rejects(async () => await command(ben, { action: "database.lastView", pageId: db, viewId: "nope" }));
  assert.equal(firstView(views, "board").id, "board");
  assert.equal(firstView(views, "gone").id, views[0].id);
  assert.equal(firstView([views[0], { ...views[1], default: true }], "gone").id, "board");
});

test("connected apps make the section visible at every level", async () => {
  const section = (list: typeof SETTINGS_SECTIONS) => list.find((s) => s.area === "settings" && s.id === "api")!;
  assert.equal(sectionVisible(section(SETTINGS_SECTIONS), "normal"), false);
  const withApps = section(settingsWithConnectedApps(SETTINGS_SECTIONS));
  assert.equal(sectionVisible(withApps, "beginner"), true);
  assert.equal(hiddenEntries(withApps, "beginner"), withApps.entries!.length - 1, "tokens stay for experts");
  const shown = async () => (await bootstrap(ben, wid)).connectedApps;
  assert.equal(await shown(), undefined);
  const token = id(),
    client = id();
  await run("INSERT INTO api_tokens(id,user_id,name,scope,token_hash,prefix,created_at,expires_at) VALUES(?,?,'ChatGPT','read',?,'',?,?)", token, ben.id, token, Date.now(), Date.now() + 60_000);
  assert.equal(await shown(), undefined, "a personal token is no connected app");
  await run("INSERT INTO oauth_connections(token_id,client_id,host,resource,generation,rotated_at) VALUES(?,?,?,'',1,?)", token, client, "chatgpt.com", Date.now());
  assert.equal(await shown(), true);
  assert.equal((await bootstrap(owner, wid)).connectedApps, undefined);
  await run("UPDATE api_tokens SET expires_at=? WHERE id=?", Date.now() - 1, token);
  assert.equal(await shown(), undefined);
});

test("a record named after a linked one: its title only to those who may read it", async () => {
  const open = await createPage(wid, team, owner.id, "Kunden", "database"),
    closed = await createPage(wid, hers, owner.id, "Geheime Kunden", "database"),
    db = await createPage(wid, team, owner.id, "Aufträge", "database");
  const add = async (pageId: string, title: string) => ((await command(owner, { action: "row.create", pageId, cells: { title } })) as { id: string }).id;
  const known = await add(open, "Bäckerei Sommer"),
    secret = await add(closed, "GEHEIM GmbH"),
    unnamed = await add(open, "");
  const d = await database(db);
  const save = async (relationPage: string) => {
    const now = await database(db);
    await command(owner, { action: "database.update", pageId: db, version: now.version, fields: [{ id: "title", name: "Kunde", type: "relation", relationPage }], views: d.views });
    return (await database(db)).fields;
  };
  const toOpen = await save(open);
  assert.equal(await recordTitle(toOpen, { title: [known] }, "de", { reader: ben }), "Bäckerei Sommer");
  assert.equal(await recordTitle(toOpen, { title: [known, unnamed] }, "de", { reader: ben }), "Bäckerei Sommer, Ohne Titel");
  assert.equal(await recordTitle(toOpen, { title: [known] }, "de"), "", "without a reader no title");
  await run("UPDATE rows SET access='private' WHERE id=?", known);
  assert.equal(await recordTitle(toOpen, { title: [known] }, "de", { reader: ben }), "Nicht verfügbar");
  assert.equal(await recordTitle(toOpen, { title: [known] }, "de", { reader: owner, channel: true }), "Nicht verfügbar");
  await run("UPDATE rows SET access='inherit' WHERE id=?", known);

  // The same record reminds both; only Olga reads the linked database.
  const toClosed = await save(closed);
  assert.equal(await recordTitle(toClosed, { title: [secret] }, "en", { reader: ben }), "Not available");
  const row = ((await command(owner, { action: "row.create", pageId: db, cells: { title: [secret] } })) as { id: string }).id;
  for (const who of [ben, owner]) await command(who, { action: "pageReminder.set", pageId: db, rowId: row, at: Date.now() + 60_000 });
  await processPageReminders(Date.now() + 200_000);
  const texts = new Map((await all<{ user_id: string; body: string }>("SELECT user_id,body FROM notifications WHERE row_id=?", row)).map((n) => [n.user_id, n.body]));
  assert.match(texts.get(owner.id)!, /GEHEIM GmbH/);
  assert.match(texts.get(ben.id)!, /Nicht verfügbar/);
  assert.ok(!texts.get(ben.id)!.includes("GEHEIM"));
});

test("records moved or copied into a number property keep texts that are no number", async () => {
  const make = async (type: "text" | "number") => {
    const pageId = await createPage(wid, team, owner.id, `Menge ${type}`, "database");
    await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Name", type: "text" }, { id: "x", name: "Menge", type }]), pageId);
    return pageId;
  };
  const source = await make("text"),
    target = await make("number");
  const rowIds: string[] = [];
  for (const x of ["viel", "12,5", "", " ", "wenig"]) rowIds.push(((await command(owner, { action: "row.create", pageId: source, cells: { title: `„${x}“`, x } })) as { id: string }).id);
  const send = async (ids: string[]) => (await command(owner, { action: "rows.transfer", pageId: source, rowIds: ids, targetPageId: target, mode: "copy" })) as { ids: string[]; unread: number; kept: number };
  const copied = await send(rowIds);
  assert.deepEqual([copied.kept, copied.unread, (await send([rowIds[1]])).kept], [2, 0, 0]);
  const text = async (id: string) => (await one<{ content: string }>("SELECT content FROM rows WHERE id=?", id))!.content;
  assert.equal(await text(copied.ids[0]), "<p><strong>Menge:</strong> viel</p>");
  assert.equal(await text(copied.ids[1]), "");

  // A move keeps the text there is, and the one before as a version.
  const { replaceRowDocument } = await import("../lib/row-documents");
  await replaceRowDocument(rowIds[4], "<p>Notiz</p>", owner.id);
  const move = { action: "rows.transfer", pageId: source, targetPageId: target, mode: "move" };
  await command(owner, { ...move, rowIds: [rowIds[4]] });
  assert.equal(await text(rowIds[4]), "<p>Notiz</p><p><strong>Menge:</strong> wenig</p>");
  assert.equal((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rowIds[4]))!.html, await text(rowIds[4]));
  assert.deepEqual((await all<{ html: string }>("SELECT html FROM row_snapshots WHERE row_id=?", rowIds[4])).map((s) => s.html), ["<p>Notiz</p>"]);

  // Values of a property not everyone may read never reach the text.
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Name", type: "text" }, { id: "x", name: "Menge", type: "number", access: { read: "owners" } }]), target);
  const hidden = await send([rowIds[0]]);
  assert.deepEqual([hidden.kept, hidden.unread, (await text(hidden.ids[0])).includes("viel")], [0, 1, false]);

  // Several choices moved into a single one: the others stay readable.
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Name", type: "text" }, { id: "x", name: "Art", type: "multiselect", options: ["a", "b", "<c>"] }]), source);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Name", type: "text" }, { id: "x", name: "Art", type: "select", options: ["a"] }]), target);
  const several = ((await command(owner, { action: "row.create", pageId: source, cells: { title: "Mehrere", x: ["a", "b", "<c>"] } })) as { id: string }).id;
  assert.equal(await text((await send([several])).ids[0]), "<p><strong>Art:</strong> b, &lt;c&gt;</p>");
  const { leftOverMessage } = await import("../lib/transfer-left-over");
  const de = (text: string) => text;
  assert.match(leftOverMessage({ kept: 1 }, de), /^1 Wert passt .* im Text des Eintrags\.$/);
  assert.match(leftOverMessage({ kept: 2, unread: 1 }, de), /^2 Werte passen .* 1 Wert einer eingeschränkten/);
  assert.equal(leftOverMessage({}, de), "");
});

test("an almost level stroke sticks a strip of tape, a tap does not", async () => {
  const { MIN_TAPE, STRIP_SIDE, cleanTapes, tapeBox } = await import("../lib/notebook-organize-model");
  const size = { width: 600, height: 800 };
  assert.equal(tapeBox({ x: 100, y: 100, w: 3, h: 2 }, size), null);
  assert.equal(tapeBox({ x: 100, y: 100, w: 12, h: 0 }, size), null);
  assert.deepEqual(tapeBox({ x: 100, y: 100, w: 200, h: 0 }, size), { x: 100, y: 100 - STRIP_SIDE / 2, w: 200, h: STRIP_SIDE });
  assert.deepEqual(tapeBox({ x: 100, y: 100, w: 2, h: 200 }, size), { x: 101 - STRIP_SIDE / 2, y: 100, w: STRIP_SIDE, h: 200 });
  // On the sheet at its edges, and as drawn from the smallest side on.
  assert.equal(tapeBox({ x: 0, y: 0, w: 200, h: 1 }, size)!.y, 0);
  assert.equal(tapeBox({ x: 0, y: 800, w: 200, h: 0 }, size)!.y, 800 - STRIP_SIDE);
  assert.deepEqual(tapeBox({ x: 5, y: 5, w: 30, h: MIN_TAPE }, size), { x: 5, y: 5, w: 30, h: MIN_TAPE });
  assert.equal(cleanTapes([{ id: "a", ...tapeBox({ x: 100, y: 100, w: 200, h: 0 }, size)! }]).length, 1);
});

test("the workflow check names missing and wrong settings instead of the schema's English", async () => {
  const { checkGraph, issueMessage, emptyGraph } = await import("../lib/workflows/graph");
  const said = (type: string, config: Record<string, unknown>, locale: "de" | "en" = "de") => {
    const graph = { ...emptyGraph(), nodes: [{ id: "n_a", type, typeVersion: 1, label: "A", note: "", position: { x: 0, y: 0 }, disabled: false, config }] };
    const issue = checkGraph(graph as never).find((i) => i.code === "invalid_config" || i.code === "no_database")!;
    return issueMessage(issue, locale);
  };
  const filter = { kind: "group", join: "and", rules: [] };
  assert.equal(said("action.record.find", { filter }), "Wähle eine Datenbank.");
  assert.equal(said("action.record.find", {}), "Es fehlt noch: „Datenbank“, „Bedingungen“.");
  assert.equal(said("action.record.find", {}, "en"), "Still missing: “Database”, “Conditions”.");
  const database = id();
  assert.equal(said("action.record.find", { database, filter, limit: 1000 }, "en"), "These settings are not valid: “At most”.");
  assert.equal(said("action.record.find", { filter, limit: 1000 }, "en"), "Still missing: “Database”. These settings are not valid: “At most”.");
  for (const type of ["action.record.find", "action.record.create", "logic.switch"]) {
    const text = said(type, { sort: {}, cases: [{}], database: "" });
    assert.doesNotMatch(text, /Invalid input|undefined/, type);
  }
  // A check stored before 0.17.1 has no names yet.
  assert.equal(issueMessage({ level: "error", code: "invalid_config", params: { detail: "x: y" } }, "en"), "These settings are not valid: x: y.");
});

test("what a theme leaves of the workspace's typefaces", async () => {
  const { BUILTIN_THEMES, keptFonts, withWorkspaceFonts } = await import("../lib/ui-theme");
  const base = BUILTIN_THEMES.find((e) => e.theme)!.theme!;
  const theme = (fonts?: Record<string, string>) => ({ ...base, tokens: { ...base.tokens, fonts } }) as typeof base;
  const look = { fonts: { ui: "inter", display: "inter" } };
  assert.equal(keptFonts(withWorkspaceFonts(theme({ ui: "workspace", display: "workspace", mono: "workspace" }), look), look), "all");
  assert.equal(keptFonts(withWorkspaceFonts(theme({ ui: "workspace", display: "system" }), look), look), "some");
  assert.equal(keptFonts(theme({ ui: "system", display: "system" }), look), "none");
  // Nothing chosen on either side: nothing is replaced.
  assert.equal(keptFonts(theme(), null), "all");
  // Only what both leave at Flowplan's own is no "some".
  assert.equal(keptFonts(theme({ ui: "system" }), { accent: "#0e7490" }), "none");
});
