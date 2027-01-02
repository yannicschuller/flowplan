// What a display shows (#1474, docs/specs/displays.md §5 and §6): render
// models of documents, dashboards, database views and whiteboards, read
// with the rights of the person who assigned them and never more.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Field, Identity, View } from "../lib/types";
import type { Block, DisplayItemType, RenderContext, RenderedContent, Tile } from "../lib/displays/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-display-render-"));
const { id, run, one, transaction, nowText } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { htmlState, htmlJson, jsonHtml } = await import("../lib/document-server");
const { documentSchema } = await import("../lib/document-schema");
const { uploadPath } = await import("../lib/storage");
const { sharpModule } = await import("../lib/sharp-module");
const { checkContent, renderContent, renderMedia, mediaHosts, documentBlocks, Reader } = await import("../lib/displays/render");
const { readMediaId, mediaId } = await import("../lib/displays/render/media-id");
const { rasterSvg } = await import("../lib/displays/render/svg");
const { forgetMedia } = await import("../lib/displays/render/picture");
const { announcements, board: renderBoard, calendar, chart, openDatabase, recordName } = await import("../lib/displays/render/records");
const sharp = (await sharpModule())!;

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@test.invalid`);
  return { id: uid, name, email: `${uid}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const anna = await user("Anna Berg"),
  ben = await user("Ben Kurz"),
  zoe = await user("Zoe Fremd");
const wid = await createWorkspace(anna.id, "Displays"),
  team = (await bootstrap(anna, wid)).spaces.find((s: { visibility: string }) => s.visibility === "team")!.id as string;
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const act = async (body: Record<string, unknown>, who = anna): Promise<any> => await command(who, body);
const page = async (kind: string, title: string, more: Record<string, unknown> = {}, who = anna) =>
  (await act({ action: "page.create", workspaceId: wid, spaceId: team, kind, title, ...more }, who)).id as string;
async function write(pageId: string, html: string) {
  await run("INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", pageId, html);
}
const annasOwn = id();
await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id) VALUES(?,?,?,?,?,?)", annasOwn, wid, "Anna's", "🔒", "private", anna.id);

// Wednesday, 14:00 in Berlin.
const NOW = Date.parse("2026-12-23T13:00:00Z");
const ctx: RenderContext = { sharer: anna, workspaceId: wid, lang: "en", zone: "Europe/Berlin", hour12: false, now: NOW };
const show = async (type: DisplayItemType, config: unknown, more: Partial<RenderContext> = {}) => await renderContent(type, config, { ...ctx, ...more });
const shown = async <T extends DisplayItemType>(type: T, config: unknown, more: Partial<RenderContext> = {}) => {
  const result = await show(type, config, more);
  assert.equal(result.type, type);
  return result as Extract<RenderedContent, { type: T }>;
};
const status = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
    return 200;
  } catch (error) {
    return (error as { status?: number }).status ?? String(error);
  }
};
const check = (type: DisplayItemType, config: unknown, who = anna) => status(() => checkContent(type, config, { ...ctx, sharer: who }));
const spansText = (spans: { text: string }[]) => spans.map((s) => s.text).join("");
async function picture(pageId: string, color = "#336699", size = { width: 1200, height: 800 }) {
  const fid = id();
  const bytes = await sharp({ create: { ...size, channels: 3, background: color } }).png().toBuffer();
  const path = uploadPath(fid);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, bytes);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, "photo.png", "image/png", bytes.length, anna.id);
  return fid;
}
const mediaOf = (url: string) => /^\/api\/display\/media\/([A-Za-z0-9_-]+)$/.exec(url)![1];

// ---- Databases ----

const deals = await page("database", "Deals");
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "stage", name: "Stage", type: "select", options: ["Open", "Won", "Done"], optionColors: { Open: "blue", Won: "purple", Done: "green" } },
  { id: "due", name: "Due", type: "date" },
  { id: "who", name: "Owner", type: "person" },
  { id: "value", name: "Value", type: "number", format: "eur", decimals: 0 },
  { id: "note", name: "Internal note", type: "text" },
  { id: "salary", name: "Salary", type: "number", access: { read: "owners" } } as Field,
  { id: "paid", name: "Paid", type: "checkbox" },
];
const views: View[] = [
  { id: "board", name: "Pipeline", type: "board", groupBy: "stage", filters: [], sorts: [{ field: "value", direction: "desc" }], hiddenFields: ["note"] },
  { id: "open", name: "Open deals", type: "table", filters: [{ field: "stage", op: "eq", value: "Open" }], sorts: [{ field: "title", direction: "asc" }], hiddenFields: ["note"] },
  { id: "cal", name: "Dates", type: "calendar", dateField: "due", filters: [], sorts: [] },
  { id: "form", name: "Form", type: "form", filters: [], sorts: [] },
  { id: "news", name: "News", type: "list", filters: [], sorts: [], hiddenFields: ["note"] },
];
await act({ action: "database.update", pageId: deals, version: (await database(deals)).version, fields, views });
const rowIds: Record<string, string> = {};
for (const [title, cells] of Object.entries<Record<string, unknown>>({
  ACME: { stage: "Open", due: "2026-12-22", who: ben.id, value: 12400, note: "secret note", salary: 99, paid: true },
  Beta: { stage: "Open", due: "2026-12-24T09:00:00+01:00", value: 5000 },
  Gamma: { stage: "Done", due: "2026-12-01", value: 700 },
  Hidden: { stage: "Open", due: "2026-12-23", value: 1000000 },
}))
  rowIds[title] = (await act({ action: "row.create", pageId: deals, cells: { title, ...cells } })).id;
await act({ action: "row.access", pageId: deals, rowId: rowIds.Hidden, access: "private", grants: [] });

test("a board: the view's groups, sorting and hidden properties, finished texts", async () => {
  const { body, title } = await shown("board", { pageId: deals, viewId: "board" });
  assert.equal(title, "Deals");
  const [open, won, done] = body.columns;
  assert.deepEqual([open.name, open.color, open.count], ["Open", "blue", 2]);
  assert.deepEqual([won.name, won.count, won.cards], ["Won", 0, []]);
  assert.deepEqual(open.cards.map((c) => c.title), ["ACME", "Beta"], "sorted by value, without the private record");
  const acme = open.cards[0];
  assert.deepEqual(
    { due: acme.due, overdue: acme.overdue, people: acme.people },
    { due: "2026-12-22", overdue: true, people: ["Ben Kurz"] },
  );
  assert.deepEqual(acme.fields, [
    { name: "Value", text: "€12,400" },
    { name: "Paid", text: "✓" },
  ]);
  assert.equal(done.cards[0].overdue, undefined, "done is never overdue");
  assert.equal(open.cards[1].overdue, undefined);
  assert.doesNotMatch(JSON.stringify(body), /secret note|Internal|1000000|Hidden/);
  assert.doesNotMatch(JSON.stringify(body), new RegExp(Object.values(rowIds).join("|")), "no ids of records");
});
test("the rights are the assigning person's: a property hidden from them stays out", async () => {
  const mine = JSON.stringify((await shown("board", { pageId: deals, viewId: "board" }, { sharer: ben })).body);
  assert.doesNotMatch(mine, /Salary/);
  assert.match(mine, /ACME/);
});
test("a board shows at most 30 cards per column but counts all", async () => {
  const many = await page("database", "Many");
  await act({ action: "database.update", pageId: many, version: (await database(many)).version, fields: fields.slice(0, 2), views: [{ ...views[0], hiddenFields: [], sorts: [] }] });
  for (let i = 0; i < 40; i++) await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", id(), many, JSON.stringify({ title: `T${i}`, stage: "Won" }), i, anna.id, anna.id);
  const { body } = await shown("board", { pageId: many, viewId: "board" });
  const won = body.columns.find((c) => c.name === "Won")!;
  assert.deepEqual([won.count, won.cards.length], [40, 30]);
});

test("a calendar: today and the next days, all-day and timed, repeats only within them", async () => {
  const cal = await page("database", "Events");
  const f: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "from", name: "From", type: "date" },
    { id: "to", name: "To", type: "date" },
    { id: "kind", name: "Kind", type: "select", options: ["Trip"], optionColors: { Trip: "orange" } },
    { id: "place", name: "Place", type: "text" },
  ];
  const view: View = { id: "v", name: "All", type: "calendar", dateField: "from", endDateField: "to", filters: [], sorts: [], eventText: { location: "place" } as never };
  await act({ action: "database.update", pageId: cal, version: (await database(cal)).version, fields: f, views: [view] });
  const add = async (cells: Record<string, unknown>) => (await act({ action: "row.create", pageId: cal, cells })).id as string;
  await add({ title: "Trip", from: "2026-12-21", to: "2026-12-24", kind: "Trip", place: "Hamburg" });
  await add({ title: "Late", from: "2026-12-23T22:30:00Z", to: "2026-12-23T23:00:00Z" });
  await add({ title: "Past", from: "2026-12-20" });
  await add({ title: "Far", from: "2027-01-20" });
  const daily = await add({ title: "Daily", from: "2026-01-05T08:00:00Z", to: "2026-01-05T08:15:00Z" });
  await run("UPDATE rows SET recurrence=? WHERE id=?", JSON.stringify({ freq: "daily", interval: 1 }), daily);
  const { body } = await shown("calendar", { pageId: cal, viewId: "v" });
  assert.deepEqual([body.from, body.days], ["2026-12-23", 7]);
  const trip = body.events.find((e) => e.title === "Trip")!;
  assert.deepEqual({ ...trip, id: "" }, { id: "", day: "2026-12-21", endDay: "2026-12-24", start: null, end: null, title: "Trip", color: "orange", location: "Hamburg" });
  const late = body.events.find((e) => e.title === "Late")!;
  assert.deepEqual([late.day, late.endDay, late.start], ["2026-12-23", "2026-12-23", Date.parse("2026-12-23T22:30:00Z")], "until midnight in Berlin");
  assert.equal(late.color, null);
  const repeats = body.events.filter((e) => e.title === "Daily");
  assert.deepEqual(repeats.map((e) => e.day), ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29"]);
  assert.equal(repeats[0].start, Date.parse("2026-12-23T08:00:00Z"));
  assert.equal(new Set(repeats.map((e) => e.id)).size, 7);
  assert.ok(!body.events.some((e) => e.title === "Past" || e.title === "Far"));
});

test("announcements: newest first, text from the record's page or a property, first picture, author", async () => {
  const news = await page("database", "News");
  const f: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "day", name: "Published", type: "date" },
    { id: "text", name: "Text", type: "text" },
    { id: "live", name: "Live", type: "checkbox" },
  ];
  await act({ action: "database.update", pageId: news, version: (await database(news)).version, fields: f, views: [{ id: "v", name: "All", type: "list", filters: [{ field: "live", op: "checked", value: "" }], sorts: [{ field: "title", direction: "asc" }] }] });
  const add = async (cells: Record<string, unknown>) => (await act({ action: "row.create", pageId: news, cells: { live: true, ...cells } })).id as string;
  await add({ title: "Old", day: "2026-11-01", text: "**Short** text" });
  const fresh = await add({ title: "Party", day: "2026-12-22" });
  await add({ title: "Draft", day: "2026-12-23", live: false });
  const fid = await picture(news);
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?) ON CONFLICT(row_id) DO UPDATE SET html=excluded.html", fresh, htmlState(""), `<p>On Friday.</p><p><img src="/api/files/${fid}" alt="Tree"></p>`, "g");
  const { body } = await shown("announcements", { pageId: news, viewId: "v" });
  assert.deepEqual(body.items.map((i) => [i.title, i.author, i.at]), [
    ["Party", "Anna Berg", Date.parse("2026-12-21T23:00:00Z")],
    ["Old", "Anna Berg", Date.parse("2026-10-31T23:00:00Z")],
  ]);
  assert.deepEqual(body.items[0].blocks, [{ type: "paragraph", spans: [{ text: "On Friday." }] }]);
  assert.match(body.items[0].imageUrl!, /^\/api\/display\/media\//);
  assert.deepEqual(body.items[1].blocks, [{ type: "paragraph", spans: [{ text: "Short text" }] }]);
  assert.equal(body.items[1].imageUrl, undefined);
  const media = await renderMedia(mediaOf(body.items[0].imageUrl!), 480, (host) => host === news, ctx);
  assert.equal((await sharp(media!.bytes).metadata()).width, 480);
});

// ---- Dashboards ----

const dash = await page("dashboard", "Sales");
const tile = (more: Record<string, unknown>) => ({ size: "medium", title: "", source: deals, view: "", ...more });
await act({
  action: "dashboard.save",
  pageId: dash,
  tiles: [
    tile({ id: "sum", type: "number", view: "open", aggregate: "sum", field: "value", target: 20000 }),
    tile({ id: "count", type: "number", size: "small", title: "All" }),
    tile({ id: "bars", type: "chart", kind: "donut", xField: "stage", aggregate: "count", yField: "" }),
    tile({ id: "months", type: "chart", kind: "bar", xField: "due", aggregate: "sum", yField: "value" }),
    tile({ id: "table", type: "view", view: "open", size: "full" }),
    tile({ id: "board", type: "view", view: "board" }),
    tile({ id: "cal", type: "view", view: "cal" }),
    { id: "text", type: "text", size: "large", title: "Info", text: "# Hello\n\nA **bold** word\n\n- one\n- two" },
    { id: "tasks", type: "tasks", size: "small", title: "My things" },
    { id: "recent", type: "recent", size: "small", title: "Recent" },
  ],
});
test("a dashboard: finished numbers, chart points, tables; personal tiles are unavailable", async () => {
  const { body } = await shown("dashboard", { pageId: dash });
  const tiles = Object.fromEntries(body.tiles.map((t) => [t.id, t])) as Record<string, Tile>;
  assert.deepEqual(tiles.sum, { id: "sum", size: "medium", title: "Deals", type: "number", text: "€17,400", value: 17400, target: 20000, progress: 0.87, caption: "Open deals" });
  assert.deepEqual(tiles.count, { id: "count", size: "small", title: "All", type: "number", text: "3", value: 3, caption: "Deals" });
  assert.deepEqual((tiles.bars as Extract<Tile, { type: "chart" }>).points, [
    { label: "Done", value: 1, text: "1", color: "green" },
    { label: "Open", value: 2, text: "2", color: "blue" },
  ]);
  const months = tiles.months as Extract<Tile, { type: "chart" }>;
  assert.equal(months.unit, "€");
  assert.deepEqual(months.points, [{ label: "Dec 2026", value: 18100, text: "€18,100", color: null }]);
  const table = tiles.table as Extract<Tile, { type: "table" }>;
  assert.deepEqual(table.columns.map((c) => [c.name, c.align]), [["Name", "start"], ["Stage", "start"], ["Due", "start"], ["Owner", "start"], ["Value", "end"], ["Paid", "start"]]);
  assert.deepEqual(table.rows[0].cells, [{ text: "ACME" }, { text: "Open", color: "blue" }, { text: "22 Dec 2026" }, { text: "Ben Kurz" }, { text: "€12,400" }, { text: "✓", done: true }]);
  assert.equal(table.rows[1].cells[2].text, "24 Dec 2026, 09:00");
  assert.equal(table.more, 0);
  assert.equal(tiles.board.type, "board");
  assert.equal(tiles.cal.type, "calendar");
  assert.deepEqual((tiles.text as Extract<Tile, { type: "text" }>).blocks, [
    { type: "heading", level: 1, spans: [{ text: "Hello" }] },
    { type: "paragraph", spans: [{ text: "A " }, { text: "bold", bold: true }, { text: " word" }] },
    { type: "list", ordered: false, items: [{ spans: [{ text: "one" }], depth: 0 }, { spans: [{ text: "two" }], depth: 0 }] },
  ]);
  for (const name of ["tasks", "recent"]) assert.deepEqual(tiles[name], { id: name, size: "small", title: "", type: "unavailable" });
});
test("texts follow the display's language, zone and clock", async () => {
  const { body } = await shown("dashboard", { pageId: dash }, { lang: "de", zone: "America/New_York", hour12: true });
  const tiles = Object.fromEntries(body.tiles.map((t) => [t.id, t])) as Record<string, any>;
  assert.equal(tiles.sum.text.replace(/\s/g, " "), "17.400 €");
  assert.equal(tiles.table.rows[1].cells[2].text, "24. Dez. 2026, 3:00 AM");
  assert.equal(tiles.months.points[0].label, "Dez. 2026");
});
test("a dashboard with only personal tiles cannot be assigned", async () => {
  const own = await page("dashboard", "Mine");
  await act({ action: "dashboard.save", pageId: own, tiles: [{ id: "tasks", type: "tasks", size: "small", title: "" }] });
  assert.equal(await check("dashboard", { pageId: own }), 409);
  assert.equal(await check("dashboard", { pageId: dash }), 200);
});
test("a tile from a private space stays empty on a dashboard of a team space", async () => {
  const secret = await page("database", "Salaries", { spaceId: annasOwn });
  const other = await page("dashboard", "Mixed");
  await act({ action: "dashboard.save", pageId: other, tiles: [tile({ id: "a", type: "number", source: secret }), tile({ id: "b", type: "number" })] });
  const { body } = await shown("dashboard", { pageId: other });
  assert.deepEqual(body.tiles.map((t) => t.type), ["unavailable", "number"]);
});
test("a chart has at most 40 points, the rest summed up as Other", async () => {
  const big = await page("database", "Big");
  await act({ action: "database.update", pageId: big, version: (await database(big)).version, fields: [fields[0], { id: "city", name: "City", type: "text" }], views: [{ id: "v", name: "All", type: "table", filters: [], sorts: [] }] });
  let position = 0;
  for (let i = 0; i < 60; i++) for (let k = 0; k <= i % 3; k++) await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", id(), big, JSON.stringify({ title: "x", city: `City ${i}` }), position++, anna.id, anna.id);
  const reader = new Reader(ctx, big);
  const source = await openDatabase(reader, (await reader.page(big))!, "v");
  const data = (await chart(source!, { kind: "bar", xField: "city" }))!;
  assert.equal(data.points.length, 40);
  assert.equal(data.points.at(-1)!.label, "Other");
  assert.equal(data.points.reduce((sum, p) => sum + p.value, 0), position, "nothing is lost");
});

test("records linked to one titled by a person: a board's column and a chart's points have the name (#2081)", async () => {
  const define = (pageId: string, fields: unknown[], views: unknown[] = []) => run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pageId);
  const team = await page("database", "Team"),
    jobs = await page("database", "Jobs");
  await define(team, [{ id: "title", name: "Who", type: "person" }]);
  await define(jobs, [{ id: "title", name: "Name", type: "text" }, { id: "with", name: "With", type: "relation", relationPage: team }], [{ id: "board", name: "Board", type: "board", groupBy: "with", filters: [], sorts: [] }]);
  const people = [await user("Zoe Lang"), await user("Ben Ito"), await user("Mia Roth")];
  for (const [i, person] of people.entries()) {
    await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", wid, person.id);
    const one = (await act({ action: "row.create", pageId: team, cells: { title: person.id } })).id;
    await act({ action: "row.create", pageId: jobs, cells: { title: `Job ${i}`, with: [one] } });
  }
  const reader = new Reader(ctx),
    source = (await reader.source(jobs))!;
  const board = (await renderBoard((await openDatabase(reader, source, "board"))!))!;
  assert.deepEqual(board.columns.map((c) => c.name).sort(), ["Ben Ito", "Mia Roth", "Zoe Lang"]);
  const body = (await chart((await openDatabase(reader, source))!, { kind: "bar", xField: "with", order: "label_asc" }))!;
  assert.deepEqual(body.points.map((p) => p.label), ["Ben Ito", "Mia Roth", "Zoe Lang"]);
});

test("records titled by a linked record: its name on a board, in a calendar, a notice and a text, unless it is private (#2081)", async () => {
  const define = (pageId: string, fields: unknown[], views: unknown[] = []) => run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pageId);
  const clients = await page("database", "Clients"),
    visits = await page("database", "Visits");
  await define(clients, [{ id: "title", name: "Name", type: "text" }]);
  const view = { filters: [], sorts: [] };
  await define(
    visits,
    [{ id: "title", name: "Client", type: "relation", relationPage: clients }, fields[1], fields[2]],
    [{ id: "board", name: "Board", type: "board", groupBy: "stage", ...view }, { id: "cal", name: "Dates", type: "calendar", dateField: "due", ...view }, { id: "news", name: "News", type: "list", ...view }],
  );
  const rows: string[] = [];
  for (const title of ["Nordwind", "Secret client"]) {
    const client = (await act({ action: "row.create", pageId: clients, cells: { title } })).id;
    if (rows.length) await act({ action: "row.access", pageId: clients, rowId: client, access: "private", grants: [] });
    rows.push((await act({ action: "row.create", pageId: visits, cells: { title: [client], stage: "Open", due: "2026-12-24" } })).id);
  }
  const reader = new Reader(ctx),
    source = (await reader.source(visits))!;
  const open = async (view: string) => (await openDatabase(reader, source, view))!;
  const names = ["Nordwind", "Not available"];
  assert.deepEqual((await renderBoard(await open("board")))!.columns[0].cards.map((c) => c.title).sort(), names);
  assert.deepEqual((await calendar(await open("cal")))!.events.map((e) => e.title), names);
  assert.deepEqual((await announcements(await open("news"))).items.map((i) => i.title).sort(), names);
  assert.deepEqual([await recordName(reader, source, rows[0]), await recordName(reader, source, rows[1])], names);
});

// ---- Documents ----

test("a table of contents covers spoilers and leaves suggestions out, whatever the text holds", async () => {
  const doc = await page("document", "Contents");
  await write(doc, `<div data-toc-block=""></div><h1>Winner: <span data-spoiler="">Ben <strong>Kurz</strong></span> &lt;script&gt;</h1><h2>Rest <span data-suggestion="insert">draft</span>day</h2><p>Text</p>`);
  const { blocks } = (await shown("page", { pageId: doc })).body;
  assert.doesNotMatch(JSON.stringify(blocks), /Ben|Kurz|draft/);
  const list = blocks.find((b) => b.type === "list");
  if (list) assert.deepEqual((list as Extract<Block, { type: "list" }>).items.map((i) => spansText(i.spans)), ["Winner: ••• <script>", "Rest day"]);
  else assert.fail("no table of contents");
});
test("every node type of the document schema has a form or a name", async () => {
  const host = await page("document", "Everything");
  const linked = await page("document", "Handbook"),
    secret = await page("document", "Takeover", { spaceId: annasOwn });
  const embedded = await page("document", "Rules");
  await write(embedded, "<h2>Rules</h2><p>Be kind.</p>");
  const synced = await page("document", "Synced");
  await run("UPDATE pages SET synced=1 WHERE id=?", synced);
  await write(synced, "<p>Shared text</p>");
  const whiteboard = await page("whiteboard", "Plan");
  const fid = await picture(host);
  const p = (...content: unknown[]) => ({ type: "paragraph", content });
  const t = (text: string, ...marks: unknown[]) => ({ type: "text", text, ...(marks.length ? { marks } : {}) });
  const item = (type: string, attrs: Record<string, unknown>, ...content: unknown[]) => ({ type, attrs, content });
  const content = [
    { type: "heading", attrs: { level: 1 }, content: [t("Title")] },
    { type: "heading", attrs: { level: 4 }, content: [t("Small")] },
    p(
      t("bold", { type: "bold" }), t("italic", { type: "italic" }), t("strike", { type: "strike" }), t("code", { type: "code" }),
      t("red", { type: "textColor", attrs: { color: "#e03131" } }), t("link", { type: "link", attrs: { href: "https://example.org" } }),
      t("spoiled", { type: "spoiler" }), t("added", { type: "suggestion", attrs: { id: "s", kind: "insert", author: ben.id, name: "Ben", at: 1 } }), t("kept", { type: "suggestion", attrs: { id: "s", kind: "delete", author: ben.id, name: "Ben", at: 1 } }),
      { type: "hardBreak" }, t("after"),
    ),
    p({ type: "mention", attrs: { userId: ben.id, label: "Old name" } }, t(" "), { type: "mention", attrs: { userId: zoe.id, label: "Zoe Fremd" } }),
    p({ type: "pageLink", attrs: { href: `/#page=${linked}`, title: "Old title" } }, t(" "), { type: "pageLink", attrs: { href: `/#page=${secret}`, title: "Takeover" } }, t(" "), { type: "pageLink", attrs: { href: `/#page=${deals}&row=${rowIds.ACME}`, title: "x" } }, t(" "), { type: "pageLink", attrs: { href: `/#page=${deals}&row=${rowIds.Hidden}`, title: "Hidden" } }),
    p({ type: "tagMention", attrs: { id: "", name: "news" } }, { type: "recordValue", attrs: { href: `/#page=${deals}&row=${rowIds.ACME}`, field: "title" } }, { type: "statusBadge", attrs: { text: "Live", color: "green" } }, { type: "dateChip", attrs: { date: "2026-12-24", time: "14:00", zone: "Europe/Berlin" } }, { type: "mathInline", attrs: { expression: "x^2" } }, { type: "footnote", attrs: { note: "A note" } }, { type: "citation", attrs: { key: "k", item: JSON.stringify({ id: "k", type: "book", title: "Great Book", author: [{ family: "Miller" }] }), locator: "" } }),
    { type: "bulletList", content: [item("listItem", {}, p(t("one")), { type: "orderedList", content: [item("listItem", {}, p(t("nested")))] }), item("listItem", {}, p(t("two")), { type: "codeBlock", attrs: { language: "ts" }, content: [t("let a")] }), item("listItem", {}, p(t("three")))] },
    { type: "taskList", content: [item("taskItem", { checked: true, due: "2026-12-24", assignees: JSON.stringify([{ id: ben.id, name: "B" }]) }, p(t("done"))), item("taskItem", { checked: false }, p(t("open")))] },
    { type: "blockquote", content: [p(t("quoted"))] },
    { type: "callout", attrs: { type: "warning" }, content: [p(t("careful"))] },
    { type: "callout", attrs: { type: "note", icon: "💡", color: "green" }, content: [p(t("idea"))] },
    { type: "toggle", attrs: { title: "More" }, content: [p(t("inside"))] },
    { type: "codeBlock", attrs: { language: "js" }, content: [t("a()")] },
    { type: "horizontalRule" },
    { type: "pageBreak" },
    { type: "table", content: [{ type: "tableRow", content: [item("tableHeader", { colspan: 2 }, p(t("Head")))] }, { type: "tableRow", content: [item("tableCell", { rowspan: 2 }, p(t("a"))), item("tableCell", {}, p(t("b")), p(t("c")))] }, { type: "tableRow", content: [item("tableCell", {}, p(t("d")))] }] },
    { type: "columns", content: [item("column", {}, p(t("left"))), item("column", {}, p(t("right")))] },
    { type: "tabs", content: [item("tab", { title: "First" }, p(t("tabbed")))] },
    { type: "image", attrs: { src: `/api/files/${fid}`, alt: "Photo", caption: "Caption", crop: "0,0,0.5,1" } },
    { type: "image", attrs: { src: "https://tracker.example/x.png", alt: "Remote" } },
    { type: "flowDiagram", attrs: { source: "A -> B: 10", unit: "€" } },
    { type: "drawioBlock", attrs: { xml: "<mxfile/>", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40"><rect width="80" height="40"/></svg>' } },
    { type: "drawBlock", attrs: { id: "ink-none", height: 300 } },
    { type: "whiteboardEmbed", attrs: { pageId: whiteboard } },
    { type: "mathBlock", attrs: { expression: "E = mc^2" } },
    { type: "mermaidBlock", attrs: { source: "graph TD" } },
    { type: "functionPlot", attrs: { plot: "{}" } },
    { type: "metricBlock", attrs: { metric: JSON.stringify({ source: deals, view: "open", aggregate: "count" }) } },
    { type: "queryBlock", attrs: { config: "{}" } },
    { type: "subPages", attrs: { config: "{}" } },
    { type: "recentPages", attrs: { config: "{}" } },
    { type: "libraryNav", attrs: { config: "{}" } },
    { type: "tocBlock", attrs: { config: "1" } },
    { type: "syncedBlock", attrs: { pageId: synced } },
    { type: "pageEmbed", attrs: { pageId: embedded, sectionId: "", heading: "" } },
    { type: "linkedDatabase", attrs: { id: id(), source: deals, version: 1, views: JSON.stringify([{ ...views[1], hiddenFields: ["note", "due", "who", "value", "salary", "paid"] }]) } },
    { type: "bibliography", attrs: { title: "Sources" } },
    { type: "linkCard", attrs: { url: "https://example.org", title: "Example", provider: "example.org" } },
    { type: "mailCard", attrs: { account: "a", folder: "0123456789abcdef", message: "", uid: 1, subject: "Confidential offer", from: "Boss", date: "2026-12-01T10:00:00Z", excerpt: "secret mail" } },
    { type: "media", attrs: { kind: "video", src: `/api/files/${id()}`, title: "Launch.mp4" } },
    { type: "workflowButton", attrs: { workflow: "", label: "Go" } },
    { type: "pluginBlock", attrs: { pluginId: id(), blockType: "b", label: "Poll", data: "{}" } },
    { type: "meeting", attrs: { meetingId: "m", title: "Weekly" }, content: [
      { type: "meetingSummary", content: [p(t("We decided."), { type: "meetingCite", attrs: { n: 1, sid: "s", start: 1 } })] },
      { type: "meetingAgenda", content: [p(t("Agenda"))] },
      { type: "meetingTranscript", content: [item("meetingSegment", { sid: "s", start: 0, end: 1, speaker: "Ben" }, t("word for word"))] },
    ] },
  ];
  const doc = { type: "doc", content };
  const used = new Set<string>();
  const collect = (node: any) => {
    used.add(node.type);
    node.content?.forEach(collect);
  };
  // As it comes back from the stored HTML: every node really arrives.
  collect(htmlJson(jsonHtml(doc)));
  assert.deepEqual(Object.keys(documentSchema().nodes).filter((name) => !used.has(name)), [], "a new node type needs a form on displays (lib/displays/render/documents.ts)");
  await write(host, jsonHtml(doc));

  const { body } = await shown("page", { pageId: host });
  const blocks = body.blocks;
  const text = JSON.stringify(blocks);
  const label = (needle: string) => assert.ok(blocks.some((b) => b.type === "unsupported" && b.label === needle), `${needle}: ${JSON.stringify(blocks.filter((b) => b.type === "unsupported"))}`);
  assert.deepEqual(blocks.slice(0, 2).map((b) => b.type === "heading" && b.level), [1, 3]);
  assert.deepEqual(blocks[2], { type: "paragraph", spans: [
    { text: "bold", bold: true }, { text: "italic", italic: true }, { text: "strike", strike: true }, { text: "code", code: true },
    { text: "red", color: "red" }, { text: "link•••kept\nafter" },
  ] });
  assert.equal(spansText((blocks[3] as any).spans), "@Ben Kurz @Unknown person");
  assert.equal(spansText((blocks[4] as any).spans), "Handbook Page not available ACME Page not available");
  assert.equal(spansText((blocks[5] as any).spans), "#newsNot availableLiveThu 24 Dec, 14:00x^2 (A note)(Miller)".replace("(Miller)", spansText((blocks[5] as any).spans).split("(A note)")[1]));
  assert.deepEqual(blocks.slice(6, 10), [
    { type: "list", ordered: false, items: [{ spans: [{ text: "one" }], depth: 0 }, { spans: [{ text: "nested" }], depth: 1, ordered: true }, { spans: [{ text: "two" }], depth: 0 }] },
    { type: "code", text: "let a", language: "typescript" },
    { type: "list", ordered: false, items: [{ spans: [{ text: "three" }], depth: 0 }] },
    { type: "list", ordered: false, items: [{ spans: [{ text: "done" }, { text: " · Ben Kurz · 24 Dec 2026", color: "gray" }], depth: 0, checked: true }, { spans: [{ text: "open" }], depth: 0, checked: false }] },
  ]);
  assert.deepEqual(blocks.filter((b) => b.type === "callout"), [
    { type: "callout", color: "orange", blocks: [{ type: "paragraph", spans: [{ text: "careful" }] }] },
    { type: "callout", color: "green", icon: "💡", blocks: [{ type: "paragraph", spans: [{ text: "idea" }] }] },
  ]);
  assert.deepEqual(blocks.find((b) => b.type === "table"), { type: "table", header: true, rows: [[[{ text: "Head" }], []], [[{ text: "a" }], [{ text: "b" }, { text: "\n" }, { text: "c" }]], [[], [{ text: "d" }]]] });
  const images = blocks.filter((b): b is Extract<Block, { type: "image" }> => b.type === "image");
  assert.deepEqual(images.map((b) => [b.width, b.height]).slice(0, 1), [[600, 800]], "cropped");
  assert.equal(images[0].alt, "Photo");
  assert.equal(images.length, 3, "photo, flow diagram, draw.io");
  for (const name of ["Image: Remote", "Whiteboard: Plan", "Diagram", "Function graph", "Query", "Sub-pages", "Recently changed", "Video", "Email", "Button: Go", "Extension: Poll", "Transcript"]) label(`${name} (only in Flowplan)`);
  assert.ok(blocks.some((b) => b.type === "code" && b.text === "E = mc^2" && b.language === "latex"));
  assert.match(text, /Open deals: /);
  assert.match(text, /Be kind\./);
  assert.match(text, /Shared text/);
  assert.match(text, /Great Book/);
  // Without the pictures' ids: random letters, among them "Zoe" one day.
  const words = JSON.stringify(blocks, (key, value) => (key === "imageUrl" ? undefined : value));
  assert.doesNotMatch(words, /added|spoiled|Takeover|Hidden|Zoe|Old name|Old title|secret|Confidential|word for word|tracker\.example/);
  assert.doesNotMatch(text, new RegExp([fid, host, ben.id].join("|")), "no ids of files, pages or people");
  // Every picture can be fetched, and only for this item.
  for (const image of images) {
    const media = await renderMedia(mediaOf(image.imageUrl), 960, (h) => h === host, ctx);
    assert.ok(media, image.imageUrl);
    const meta = await sharp(media.bytes).metadata();
    assert.ok(Math.abs(meta.width! / meta.height! - image.width / image.height) < 0.02);
    assert.equal(await renderMedia(mediaOf(image.imageUrl), 960, () => false, ctx), null);
  }
});
test("a document is cut at its limits and says so", async () => {
  const reader = new Reader(ctx);
  const blocks = await documentBlocks("<p>word word</p>".repeat(30), reader, { maxBlocks: 5 });
  assert.equal(blocks.length, 6);
  assert.deepEqual(blocks[5], { type: "unsupported", label: "Shortened – the rest is on the page." });
  const long = await documentBlocks(`<p>${"a".repeat(500)}</p>`, reader, { maxText: 100 });
  assert.equal((long[0] as any).spans[0].text.length, 100);
});
test("ordered lists keep their numbers: a start, after a block in between, in nested lists", async () => {
  const blocks = await documentBlocks('<ol start="3"><li><p>c</p><ul><li><p>dot</p></li></ul></li><li><p>d</p><pre><code>x</code></pre></li><li><p>e</p></li></ol><table><tr><td><ol><li><p>a</p></li><li><p>b</p></li></ol></td></tr></table>', new Reader(ctx));
  assert.deepEqual(blocks.map((b) => (b.type === "list" ? { start: b.start, items: b.items.map((i) => [spansText(i.spans), i.depth, i.ordered]) } : b.type)), [
    { start: 3, items: [["c", 0, undefined], ["dot", 1, false], ["d", 0, undefined]] },
    "code",
    { start: 5, items: [["e", 0, undefined]] },
    "table",
  ]);
  assert.equal(spansText((blocks[3] as Extract<Block, { type: "table" }>).rows[0][0]), "1. a\n2. b");
});
test("pages that embed each other end", async () => {
  const a = await page("document", "A"),
    b = await page("document", "B");
  const embed = (target: string) => jsonHtml({ type: "doc", content: [{ type: "pageEmbed", attrs: { pageId: target, sectionId: "", heading: "" } }] });
  await write(a, embed(b));
  await write(b, embed(a));
  assert.deepEqual((await shown("page", { pageId: a })).body.blocks, [{ type: "unsupported", label: "Embedded page (only in Flowplan)" }]);
});

// ---- Whiteboards and pictures ----

async function whiteboard(title: string, items: Record<string, unknown>[]) {
  const pageId = await page("whiteboard", title);
  const doc = new Y.Doc();
  const map = doc.getMap("items");
  for (const item of items) map.set(String(item.id), new Y.Map(Object.entries(item)));
  await run("INSERT INTO whiteboards(page_id,state,generation) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state", pageId, Y.encodeStateAsUpdate(doc), "g");
  return pageId;
}
test("a whiteboard is one PNG with its texts, in the asked width", async () => {
  const pageId = await whiteboard("Plan", [
    { id: "a", type: "sticky", x: 0, y: 0, w: 200, h: 120, fill: "#fff6b6", text: "Hello **world** and some more words", z: 1 },
    { id: "b", type: "shape", shape: "rect", x: 300, y: 0, w: 200, h: 120, fill: "#ffffff", stroke: "#1f2937", text: "Box", z: 2 },
  ]);
  const { body } = await shown("picture", { pageId });
  assert.deepEqual([body.width, body.height], [580, 200]);
  const allowed = (host: string) => mediaHosts("picture", { pageId }).includes(host);
  const media = (await renderMedia(mediaOf(body.imageUrl), 1920, allowed, ctx))!;
  assert.equal(media.mime, "image/png");
  assert.match(media.etag, /^W\/".+"$/);
  const { data, info } = await sharp(media.bytes).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [1920, 662]);
  // Dark letters on the note's yellow.
  const dark = (x0: number, x1: number, y0: number, y1: number) => {
    let n = 0;
    for (let y = Math.round(y0 * 3.31); y < y1 * 3.31; y++) for (let x = Math.round(x0 * 3.31); x < x1 * 3.31; x++) if (data[(y * info.width + x) * info.channels] < 90) n++;
    return n;
  };
  assert.ok(dark(50, 230, 50, 150) > 500, "the note's text is drawn");
  assert.ok(dark(360, 520, 70, 130) > 100, "the shape's text is drawn");
  const empty = await shown("picture", { pageId: await whiteboard("Empty", []) });
  assert.deepEqual([empty.body.width, empty.body.height], [1600, 900]);
});
test("a crafted picture takes no time", () => {
  const started = performance.now();
  for (const value of [`url(${" ".repeat(60_000)}`, "url(".repeat(16_000), " url(".repeat(150_000)])
    assert.doesNotMatch(rasterSvg(`<svg viewBox="0 0 10 10"><rect class="${value}" width="1" height="1"/></svg>`, 10, 10)!, /url\(/);
  assert.equal(rasterSvg("<svg ".repeat(150_000), 10, 10), null);
  assert.match(rasterSvg('<svg viewBox="0 0 10 10"><rect fill="url(#a)" stroke="url(https://x.example/a)"/></svg>', 10, 10)!, /fill="url\(#a\)" stroke="none"/);
  assert.ok(performance.now() - started < 2000);
});
test("SVG pictures never load anything and keep no script", () => {
  const svg = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" onload="x()"><style>@import url(https://evil.example/a.css); .a{fill:url(https://evil.example/b)}</style><script>alert(1)</script><image href="https://evil.example/c.png"/><image xlink:href="file:///etc/passwd"/><use href="other.svg#a"/><rect fill="url(#ok)" stroke="url('https://evil.example/d')"/><text>&x; 😀 ok</text><foreignObject x="0" y="0" width="200" height="60"><div xmlns="http://www.w3.org/1999/xhtml"><img src="https://evil.example/e.png"/>Label &amp; more</div></foreignObject></svg>`;
  const out = rasterSvg(svg, 100, 100)!;
  assert.doesNotMatch(out, /evil|passwd|script|onload|ENTITY|other\.svg|foreignObject|😀/);
  assert.match(out, /url\(#ok\)/);
  assert.match(out, /Label/);
  assert.match(out, /&amp;/);
});
test("the texts of pictures have fonts without any on the system", async () => {
  const { fontConfig } = await import("../lib/svg-fonts");
  const xml = fontConfig("/app", "/tmp/x");
  assert.match(xml, /<dir>\/app\/node_modules\/pdfjs-dist\/standard_fonts<\/dir>/);
  assert.match(xml, /<dir>\/app\/vendor\/fonts<\/dir>/);
  assert.ok(process.env.FONTCONFIG_FILE || process.env.FONTCONFIG_PATH);
});
test("picture ids are opaque, stable and cannot be made up or changed", async () => {
  const ref = { kind: "file", host: deals, source: deals, file: id(), view: "" } as const;
  const one = mediaId(ref);
  assert.equal(one, mediaId(ref));
  assert.deepEqual(readMediaId(one), ref);
  assert.ok(!Buffer.from(one, "base64url").toString("latin1").includes(ref.file));
  assert.equal(readMediaId(one.slice(0, -2) + (one.endsWith("AA") ? "BB" : "AA")), null);
  for (const bad of ["", "logo", "../../etc", ref.file, "A".repeat(5000)]) assert.equal(readMediaId(bad), null);
});
test("widths: smaller pictures are not enlarged, other widths refused", async () => {
  const host = await page("document", "Photo");
  const fid = await picture(host, "#884422", { width: 700, height: 350 });
  await write(host, `<p><img src="/api/files/${fid}"></p>`);
  const image = (await shown("page", { pageId: host })).body.blocks[0] as Extract<Block, { type: "image" }>;
  assert.deepEqual([image.width, image.height], [700, 350]);
  const at = async (w: number) => (await sharp((await renderMedia(mediaOf(image.imageUrl), w as 480, () => true, ctx))!.bytes).metadata()).width;
  assert.equal(await at(480), 480);
  assert.equal(await at(1920), 700);
  assert.equal(await renderMedia(mediaOf(image.imageUrl), 777 as never, () => true, ctx), null);
  // Lost access counts at once, also for a picture drawn before.
  assert.equal(await renderMedia(mediaOf(image.imageUrl), 480, () => true, { ...ctx, sharer: zoe }), null);
  await run("UPDATE pages SET deleted_at=? WHERE id=?", nowText(), host);
  assert.equal(await renderMedia(mediaOf(image.imageUrl), 480, () => true, ctx), null);
});

// ---- Access ----

test("a property with a read rule is on no display: not embedded, not calculated, not filtered by", async () => {
  // Ben may edit the pages, not read Salary; Anna's rights show them.
  const board = await page("dashboard", "Ben's tiles", {}, ben);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([...JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", deals))!.fields), { id: "twice", name: "Twice", type: "formula", formula: 'prop("Salary") * 2' }]), deals);
  await act({ action: "dashboard.save", pageId: board, tiles: [tile({ id: "all", type: "view", view: "open", size: "full" }), tile({ id: "sum", type: "number", aggregate: "sum", field: "salary" })] });
  const body = JSON.stringify((await shown("dashboard", { pageId: board })).body);
  assert.match(body, /ACME/);
  assert.doesNotMatch(body, /Salary|Twice|"99"|198/);
  const reader = new Reader(ctx, board);
  const database = (await reader.source(deals))!;
  const filtered = (await openDatabase(reader, database, { id: "x", name: "", type: "board", groupBy: "stage", filters: [{ field: "salary", op: "eq", value: "99" }], sorts: [] } as unknown as View))!;
  assert.doesNotMatch(JSON.stringify((await renderBoard(filtered))!.columns.flatMap((c) => c.cards)), /ACME/, "a filter tells nothing about it either");
});
test("a page below a private record, and a private space through a page shared for editing", async () => {
  const under = await page("document", "Under a private record", { parentId: deals });
  const team_ = await page("document", "Host");
  const from = async (host: string, target: string) => !!(await new Reader(ctx, host).source(target));
  assert.equal(await from(team_, under), true);
  await run("UPDATE pages SET parent_row_id=? WHERE id=?", rowIds.Hidden, under);
  assert.equal(await from(team_, under), false);
  const host = await page("document", "Anna's page", { spaceId: annasOwn });
  const child = await page("document", "Below it", { spaceId: annasOwn, parentId: host });
  const other = await page("document", "Anna's other page", { spaceId: annasOwn });
  assert.deepEqual([await from(host, child), await from(host, other), await from(team_, other)], [true, true, false]);
  await run("INSERT INTO grants(workspace_id,resource_kind,resource_id,user_id,role) VALUES(?,?,?,?,?)", wid, "page", host, ben.id, "editor");
  assert.deepEqual([await from(host, child), await from(host, other)], [true, false]);
});
test("whoever left the workspace shows nothing there, a greeting neither", async () => {
  const { renderContext } = await import("../lib/displays/context");
  const display = { workspace_id: wid, zone: "UTC", lang: "en", device_lang: "" };
  assert.ok(await renderContext(display, ben.id, NOW));
  assert.equal(await renderContext(display, zoe.id, NOW), null);
});

test("lost access, disabled people, encrypted spaces, journal PIN and protected pages", async () => {
  const doc = await page("document", "Open");
  await write(doc, "<p>Hi</p>");
  assert.deepEqual(await checkContent("page", { pageId: doc }, ctx), { title: "Open" });
  assert.equal(await check("page", { pageId: doc }, zoe), 404);
  assert.deepEqual(await show("page", { pageId: doc }, { sharer: zoe }), { type: "unavailable" });
  assert.deepEqual(await show("page", { pageId: doc }, { sharer: { ...anna, disabled: 1 } }), { type: "unavailable" });
  assert.deepEqual(await show("page", { pageId: doc }, { workspaceId: id() }), { type: "unavailable" });
  assert.equal(await check("page", { pageId: id() }), 404);
  assert.equal(await check("page", {}), 404);
  assert.equal(await check("page", { pageId: deals }), 409);
  assert.deepEqual(await show("page", { pageId: deals }), { type: "unavailable" });

  const below = await page("document", "Below", { parentId: doc });
  await run("UPDATE pages SET protected_at=? WHERE id=?", nowText(), doc);
  assert.equal(await check("page", { pageId: doc }), 409);
  assert.deepEqual(await show("page", { pageId: doc }, { sharer: { ...anna, unlockKey: "session" } }), { type: "unavailable" });
  assert.deepEqual(await show("page", { pageId: below }), { type: "unavailable" });

  const journal = await page("journal", "Diary");
  const day = await page("document", "Day", { parentId: journal });
  await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET lock_hash=excluded.lock_hash", journal, "pin-hash");
  await run("INSERT INTO journal_unlocks(page_id,user_id,until) VALUES(?,?,?)", journal, anna.id, Date.now() + 1e6);
  assert.equal(await check("page", { pageId: day }), 409, "also while the person has entered the PIN");
  assert.deepEqual(await show("page", { pageId: day }), { type: "unavailable" });

  const vault = id();
  await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id) VALUES(?,?,?,?,?,?)", vault, wid, "Vault", "🔐", "team", anna.id);
  const sealed = await page("document", "Sealed", { spaceId: vault });
  assert.equal((await show("page", { pageId: sealed })).type, "page");
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  assert.equal(await check("page", { pageId: sealed }), 409);
  assert.deepEqual(await show("page", { pageId: sealed }), { type: "unavailable" });
});
test("views: a form, a missing view or one without a date or group cannot be assigned", async () => {
  assert.deepEqual(await checkContent("board", { pageId: deals, viewId: "board" }, ctx), { title: "Deals · Pipeline" });
  assert.equal(await check("board", { pageId: deals, viewId: "gone" }), 404);
  assert.equal(await check("announcements", { pageId: deals, viewId: "form" }), 409);
  assert.equal(await check("calendar", { pageId: deals, viewId: "cal" }), 200);
  assert.deepEqual(await show("board", { pageId: deals, viewId: "gone" }), { type: "unavailable" });
  assert.equal(await check("announcements", { pageId: deals, viewId: "news" }), 200);
});
test("welcome and QR codes", async () => {
  const fid = await picture(dash);
  const config = { headline: "Welcome", guests: ["Ms. Novak, ACME", " "], text: "Coffee is **left**", imageFileId: fid };
  assert.equal(await check("welcome", config), 200);
  const { body } = await shown("welcome", config);
  assert.deepEqual({ ...body, imageUrl: "" }, { headline: "Welcome", guests: ["Ms. Novak, ACME"], text: [{ type: "paragraph", spans: [{ text: "Coffee is " }, { text: "left", bold: true }] }], imageUrl: "" });
  assert.ok(await renderMedia(mediaOf(body.imageUrl!), 960, (host) => mediaHosts("welcome", config).includes(host), ctx));
  assert.equal(await check("welcome", { ...config, headline: "" }), 409);
  assert.equal(await check("welcome", { ...config, imageFileId: id() }), 404);
  const qr = await shown("qr", { items: [{ title: "Guest Wi-Fi", text: "Network: Guest", qr: "WIFI:T:WPA;S:Guest;P:x;;" }] });
  assert.deepEqual(qr.body.items.map((i) => ({ ...i, id: "" })), [{ id: "", title: "Guest Wi-Fi", text: "Network: Guest", qr: "WIFI:T:WPA;S:Guest;P:x;;" }]);
  assert.equal(await check("qr", { items: [] }), 409);
  assert.deepEqual(await show("welcome", config, { sharer: { ...anna, disabled: 1 } }), { type: "unavailable" });
});

// ---- rev ----

test("rev: the same content gives the same rev, time alone does not change it, a change does", async () => {
  const doc = await page("document", "Rev");
  const fid = await picture(doc);
  await write(doc, `<p>One</p><p><img src="/api/files/${fid}"></p>`);
  const items: [DisplayItemType, unknown][] = [["page", { pageId: doc }], ["dashboard", { pageId: dash }], ["board", { pageId: deals, viewId: "board" }], ["calendar", { pageId: deals, viewId: "cal" }], ["announcements", { pageId: deals, viewId: "news" }]];
  const revs = async (now: number) => await Promise.all(items.map(async ([type, config]) => ((await show(type, config, { now })) as RenderedContent).rev));
  const before = await revs(NOW);
  forgetMedia();
  assert.deepEqual(await revs(NOW + 3_600_000), before);
  assert.ok(before.every((rev) => /^[0-9a-f]{16}$/.test(rev)));
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p>Two</p>", doc);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowIds.Beta))!.cells), title: "Beta 2" }), rowIds.Beta);
  const after = await revs(NOW);
  after.forEach((rev, i) => assert.notEqual(rev, before[i], items[i][0]));
});

// ---- Limits ----

test("a huge document and a large database stay quick", async (context) => {
  const reader = new Reader(ctx);
  const paragraph = `<h2>Heading</h2><p>${"Some <strong>bold</strong> words of a long text. ".repeat(8)}</p><ul><li><p>one</p></li><li><p>two</p></li></ul>`;
  const html = paragraph.repeat(6000);
  let start = performance.now();
  const blocks = await documentBlocks(html, reader);
  const documentMs = performance.now() - start;
  assert.ok(blocks.length <= 401);

  // One block larger than a display ever shows: its beginning, and a note.
  start = performance.now();
  const list = await documentBlocks(`<ul>${"<li><p>An item of a very long list</p></li>".repeat(25_000)}</ul>`, reader);
  const listMs = performance.now() - start;
  assert.deepEqual(list.map((b) => b.type), ["list", "unsupported"]);

  const large = await page("database", "Large");
  await act({ action: "database.update", pageId: large, version: (await database(large)).version, fields, views });
  const insert = "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)";
  await transaction(async () => {
    for (let i = 0; i < 20_000; i++)
      await run(insert, id(), large, JSON.stringify({ title: `Record ${i}`, stage: ["Open", "Won", "Done"][i % 3], due: `2026-${String((i % 12) + 1).padStart(2, "0")}-10`, value: i, note: "x".repeat(200) }), i, anna.id, anna.id);
  });
  const times: Record<string, number> = {};
  for (const [type, viewId] of [["board", "board"], ["calendar", "cal"], ["announcements", "news"]] as const) {
    start = performance.now();
    await shown(type, { pageId: large, viewId });
    times[type] = Math.round(performance.now() - start);
  }
  const source = await openDatabase(new Reader(ctx, large), (await reader.page(large))!, "board");
  assert.equal((await renderBoard(source!))!.columns.reduce((sum, c) => sum + c.count, 0), 20_000);
  context.diagnostic(`document of ${(html.length / 1e6).toFixed(1)} MB: ${Math.round(documentMs)} ms; a list of 25,000 items: ${Math.round(listMs)} ms; 20,000 records: ${JSON.stringify(times)} ms`);
  // Generous: a guard against reading everything, not a benchmark.
  assert.ok(documentMs < 8000, `${documentMs}`);
  assert.ok(Object.values(times).every((ms) => ms < 8000), JSON.stringify(times));
});
