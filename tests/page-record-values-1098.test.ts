// Moving a page into a database keeps its property values (#1098): page
// properties and the list "In Seite umwandeln" left are matched to the
// database's properties by name (or by the property they came from),
// converted where the types fit, and what does not fit stays as a list
// "Weitere Eigenschaften" at the top of the record's text. Record → page →
// back into the same database restores the values exactly.
import { field } from "../modules/databases/database-schema";
import { parsedJson } from "../modules/shared/json-value";
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

const dir = mkdtempSync(join(tmpdir(), "flowplan-1098-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.FLOWPLAN_OCR = "0";
const { id, one, run } = await import("../modules/platform/db");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const V = await import("../modules/databases/page-record-values");
const { htmlState } = await import("../modules/document-model/document-server");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await person("Anna Berg"),
  ben = await person("Ben Kurz");
const wid = await createWorkspace(anna.id, "Values");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends object>(user: Identity, b: Input) => z.record(z.string(), parsedJson.optional()).parse(await command(user, { workspaceId: wid, ...b }));
const database = async (title: string, fields: Field[]) => {
  const db = String((await act(anna, { action: "page.create", spaceId: sid, title, kind: "database", databaseKind: "empty" })).id);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  return db;
};
const fieldsOf = async (db: string) => z.array(field).parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields));
const row = async (rid: string) => (await one<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE id=?", rid))!;
const cellsOf = async (rid: string) => z.record(z.string(), parsedJson).parse(JSON.parse((await row(rid)).cells));
const docOf = async (rid: string) => (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))!.html;
const ctx = (over: Partial<import("../modules/databases/page-record-values").ValueContext> = {}): import("../modules/databases/page-record-values").ValueContext => ({
  members: [
    { id: "u1", name: "Anna Berg" },
    { id: "u2", name: "Ben Kurz" },
  ],
  canAddOptions: true,
  rows: (_db, ids) => new Set(ids.filter((i) => i !== GONE)),
  files: new Set(["0f0f0f0f-0000-4000-8000-000000000001"]),
  ...over,
});
const [DB2, DB3, R1, GONE] = [id(), id(), id(), id()];
const text = (name: string, value: string): import("../modules/databases/page-record-values").PageValue => ({ name, text: value, from: "list" });

test("conversions: numbers, dates, yes/no and the types that fit", async () => {
  assert.equal(V.numberFrom("1.234,5"), 1234.5);
  assert.equal(V.numberFrom("1,234.5"), 1234.5);
  assert.equal(V.numberFrom("12,5"), 12.5);
  assert.equal(V.numberFrom("-3"), -3);
  assert.equal(V.numberFrom("zwölf"), null);
  assert.equal(V.dateFrom("2026-03-01 14:30"), "2026-03-01T14:30");
  assert.equal(V.dateFrom("1.3.2026"), "2026-03-01");
  assert.equal(V.dateFrom("next week"), null);
  assert.equal(V.booleanFrom("Ja"), true);
  assert.equal(V.booleanFrom("No"), false);
  assert.equal(V.booleanFrom("maybe"), null);

  const fields: Field[] = [
    { id: "t", name: "Name", type: "text" },
    { id: "n", name: "Amount", type: "number" },
    { id: "d", name: "Due", type: "date", noTime: true },
    { id: "s", name: "Status", type: "select", options: ["Open", "Done"] },
    { id: "m", name: "Labels", type: "multiselect", options: ["A", "B, C"] },
    { id: "c", name: "Paid", type: "checkbox" },
    { id: "p", name: "Owner", type: "person" },
    { id: "pp", name: "Team", type: "person", multiPerson: true },
    { id: "u", name: "Site", type: "url" },
    { id: "e", name: "Mail", type: "email" },
    { id: "ph", name: "Phone", type: "phone" },
    { id: "r", name: "Customer", type: "relation", relationPage: DB2 },
    { id: "f", name: "Files", type: "files" },
    { id: "x", name: "Note", type: "text" },
  ];
  const f = (key: string) => fields.find((x) => x.id === key)!;
  const conv = (key: string, source: import("../modules/databases/page-record-values").PageValue, c = ctx()) => V.convertPageValue(f(key), fields, source, c);
  assert.deepEqual(await conv("n", text("Amount", "1.234,5")), { value: 1234.5 });
  assert.equal(await conv("n", text("Amount", "a lot")), null);
  assert.deepEqual(await conv("d", text("Due", "2026-03-01 14:30")), { value: "2026-03-01" });
  assert.deepEqual(await conv("s", text("Status", "done")), { value: "Done" });
  assert.deepEqual(await conv("s", text("Status", "Waiting")), { value: "Waiting", options: ["Waiting"] });
  assert.equal(await conv("s", text("Status", "Waiting"), ctx({ canAddOptions: false })), null);
  assert.deepEqual(await conv("m", text("Labels", "a, B, C, New")), { value: ["A", "B, C", "New"], options: ["New"] });
  assert.deepEqual(await conv("c", text("Paid", "Ja")), { value: true });
  assert.deepEqual(await conv("p", text("Owner", "anna berg")), { value: "u1" });
  assert.equal(await conv("p", text("Owner", "Anna Berg, Ben Kurz")), null);
  assert.deepEqual(await conv("pp", text("Team", "Anna Berg, Ben Kurz")), { value: ["u1", "u2"] });
  assert.equal(await conv("p", text("Owner", "Nobody")), null);
  assert.deepEqual(await conv("u", text("Site", "https://example.org/x")), { value: "https://example.org/x" });
  assert.equal(await conv("u", text("Site", "not a link")), null);
  assert.deepEqual(await conv("e", text("Mail", "a@example.org")), { value: "a@example.org" });
  assert.equal(await conv("e", text("Mail", "nope")), null);
  assert.deepEqual(await conv("ph", text("Phone", "+49 30 123")), { value: "+49 30 123" });
  // Relations: records of the database the property points to.
  assert.deepEqual(await conv("r", { ...text("Customer", "ACME"), links: [`/#page=${DB2}&row=${R1}`] }), { value: [R1] });
  assert.equal(await conv("r", { ...text("Customer", "ACME"), links: [`/#page=${DB3}&row=${R1}`] }), null);
  assert.equal(await conv("r", { ...text("Customer", "ACME"), links: [`/#page=${DB2}&row=${GONE}`] }), null);
  // Files: the page's own (they go along) and links.
  assert.deepEqual(await conv("f", { ...text("Files", "a.png"), links: ["/api/files/0f0f0f0f-0000-4000-8000-000000000001"] }), {
    value: ["/api/files/0f0f0f0f-0000-4000-8000-000000000001"],
  });
  assert.equal(await conv("f", { ...text("Files", "b.png"), links: ["/api/files/0f0f0f0f-0000-4000-8000-000000000002"] }), null);
  // A page property's plain text is escaped for formatted text properties.
  assert.deepEqual(await conv("x", { name: "Note", text: "a*b", from: "property", type: "text", value: "a*b" }), { value: "a\\*b" });
  // A record's text value as it was.
  assert.deepEqual(await conv("x", { name: "Note", text: "a*b", from: "list", type: "text", value: "a*b" }), { value: "a*b" });
  assert.deepEqual(await conv("x", { name: "Note", text: "a*b", from: "property", type: "url", value: "a*b" }), { value: "a\\*b" });
});

test("matching: by name without case, by the original property first, only properties one may change", async () => {
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "a", name: "Status", type: "select", options: ["Open"] },
    { id: "b", name: "Budget", type: "number" },
    { id: "c", name: "Secret", type: "text" },
    { id: "f", name: "Sum", type: "formula" },
  ];
  const sources: import("../modules/databases/page-record-values").PageValue[] = [
    { name: "  status ", text: "Open", from: "property", type: "select", value: "Open" },
    // Renamed since: found by its id in the database it came from.
    { name: "Money", text: "12", from: "list", fieldId: "b", database: "db", type: "number", value: 12 },
    { name: "Secret", text: "psst", from: "list" },
    { name: "Sum", text: "3", from: "list" },
    { name: "Elsewhere", text: "x", from: "list" },
    { name: "Name", text: "Other title", from: "list" },
  ];
  const m = await V.matchPageValues("db", fields, new Set(["title", "a", "b", "f"]), sources, ctx());
  assert.deepEqual(m.cells, { a: "Open", b: 12 });
  assert.deepEqual(
    m.matched.map((x) => [x.name, x.field]),
    [
      ["  status ", "Status"],
      ["Money", "Budget"],
    ],
  );
  // Not writable (c), computed (f), unknown and the title: kept as text.
  assert.deepEqual(m.unmatched.map((u) => u.name), ["Secret", "Sum", "Elsewhere", "Name"]);
});

test("the carried list: only a leading list of bold names", () => {
  type J = Parameters<typeof V.carriedList>[0];
  const item = (name: string, rest: J[]): J => ({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: `${name}:`, marks: [{ type: "bold" }] }, ...rest] }] });
  const doc: J = {
    type: "doc",
    content: [
      {
        type: "bulletList",
        content: [item("Status", [{ type: "text", text: " Open" }]), item("Customer", [{ type: "text", text: " ACME", marks: [{ type: "link", attrs: { href: "/#page=d&row=r" } }] }])],
      },
      { type: "paragraph", content: [{ type: "text", text: "Body" }] },
    ],
  };
  assert.deepEqual(V.carriedList(doc), [
    { name: "Status", text: "Open", links: [] },
    { name: "Customer", text: "ACME", links: ["/#page=d&row=r"] },
  ]);
  assert.equal(V.carriedList({ type: "doc", content: [{ type: "paragraph" }, doc.content![0]] }), null);
  assert.equal(V.carriedList({ type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "plain" }] }] }] }] }), null);
  // Remembered values only where the text is unchanged.
  const values = V.listValues([{ name: "Status", text: "Open", links: [] }, { name: "Budget", text: "13", links: [] }], {
    database: "db",
    fields: [
      { id: "s", name: "Status", type: "select", text: "Open", value: "Open" },
      { id: "b", name: "Budget", type: "number", text: "12", value: 12 },
    ],
  });
  assert.deepEqual(values[0], { name: "Status", text: "Open", from: "list", links: [], item: 0, fieldId: "s", database: "db", relationPage: undefined, type: "select", value: "Open" });
  assert.equal(values[1].value, undefined);
  assert.equal(values[1].fieldId, "b");
});

test("round trip: record → page → back into the same database restores the values exactly", async () => {
  const customers = await database("Customers", [{ id: "title", name: "Name", type: "text" }]);
  const acme = String((await act(anna, { action: "row.create", pageId: customers, cells: { title: "ACME" } })).id);
  const orders = await database("Orders", [
    { id: "title", name: "Order", type: "text" },
    { id: "note", name: "Note", type: "text" },
    { id: "amount", name: "Amount", type: "number" },
    { id: "due", name: "Due", type: "date" },
    { id: "status", name: "Status", type: "select", options: ["Open", "Shipped"] },
    { id: "labels", name: "Labels", type: "multiselect", options: ["Rush", "Gift, wrapped"] },
    { id: "paid", name: "Paid", type: "checkbox" },
    { id: "owner", name: "Owner", type: "person" },
    { id: "site", name: "Site", type: "url" },
    { id: "mail", name: "Mail", type: "email" },
    { id: "phone", name: "Phone", type: "phone" },
    { id: "customer", name: "Customer", type: "relation", relationPage: customers },
    { id: "steps", name: "Steps", type: "checklist" },
  ]);
  const values = {
    title: "Order 17",
    note: "Ring **twice**",
    amount: 1234.5,
    due: "2026-03-01T14:30:00",
    status: "Shipped",
    labels: ["Rush", "Gift, wrapped"],
    paid: true,
    owner: ben.id,
    site: "https://example.org/o/17",
    mail: "buyer@example.org",
    phone: "+49 30 1234",
    customer: [acme],
    steps: [
      { id: "s1", text: "Pack", done: true },
      { id: "s2", text: "Send", done: false },
    ],
  };
  const rid = String((await act(anna, { action: "row.create", pageId: orders, cells: values })).id);
  const notes = "<p>Delivery notes</p>";
  await run(
    "INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?) ON CONFLICT(row_id) DO UPDATE SET state=excluded.state,html=excluded.html",
    rid,
    htmlState(notes),
    notes,
    id(),
  );
  await run("UPDATE rows SET content=? WHERE id=?", notes, rid);
  const before = await cellsOf(rid);
  const content = await docOf(rid);
  const page = String((await act(anna, { action: "record.toPage", pageId: orders, rowId: rid, spaceId: sid, parentId: null, keepProperties: true })).id);
  const pageHtml = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page))!.html;
  assert.match(pageHtml, /<strong>Status:<\/strong> Shipped/);

  // The preview names every value as coming along.
  const plan = z.looseObject({ properties: z.looseObject({ matched: z.array(z.looseObject({ name: z.string() })), unmatched: z.array(z.looseObject({ name: z.string() })) }) }).parse(await act(anna, { action: "pages.toRecordsPlan", pageIds: [page], databaseId: orders }));
  assert.deepEqual(plan.properties.unmatched, []);
  assert.equal(plan.properties.matched.length, 12);

  const moved = await act(anna, { action: "page.toRecord", pageId: page, databaseId: orders });
  const back = String(moved.rowId);
  const after = await cellsOf(back);
  for (const key of Object.keys(values)) assert.deepEqual(after[key], before[key], key);
  // The list is gone again: the text is the record's text.
  assert.equal(await docOf(back), content);
});

test("a page with properties: what fits comes along, the rest stays as „Weitere Eigenschaften“; several pages at once", async () => {
  const db = await database("Tasks", [
    { id: "title", name: "Name", type: "text" },
    { id: "prio", name: "Priority", type: "select", options: ["High"] },
    { id: "est", name: "Estimate", type: "number" },
    { id: "done", name: "Done", type: "checkbox" },
    { id: "who", name: "Owner", type: "person" },
    { id: "lock", name: "Approved", type: "checkbox", access: { write: "owners" } },
    { id: "tags", name: "Topics", type: "multiselect", tagOptions: true, options: [] },
  ]);
  const prop = async (name: string, type: string, options?: string[]) =>
    String((await act(anna, { action: "property.save", name, type, ...(!!options && { options }) })).id);
  const prio = await prop("priority", "select", ["High", "Low"]),
    est = await prop("Estimate", "text"),
    done = await prop("Done", "checkbox"),
    who = await prop("Owner", "person"),
    approved = await prop("Approved", "checkbox"),
    color = await prop("Colour", "text");
  const page = async (title: string, values: Record<string, JsonValue>) => {
    const pid = String((await act(anna, { action: "page.create", spaceId: sid, title, kind: "document" })).id);
    await act(anna, { action: "page.properties", pageId: pid, values });
    return pid;
  };
  const a = await page("Write report", { [prio]: "Low", [est]: "2,5", [done]: true, [who]: anna.id, [approved]: true, [color]: "blue" });
  const b = await page("Plan trip", { [prio]: "High", [est]: "soon" });

  // Ben edits but may not write "Approved" (owners only).
  const plan = z.looseObject({ properties: z.looseObject({ matched: z.array(z.looseObject({ name: z.string(), field: z.string() })), unmatched: z.array(z.looseObject({ name: z.string() })) }) }).parse(await act(ben, { action: "pages.toRecordsPlan", pageIds: [a, b], databaseId: db }));
  assert.deepEqual(plan.properties.matched.map((m) => m.name).sort(), ["Done", "Estimate", "Owner", "priority"]);
  assert.deepEqual(plan.properties.unmatched.map((u) => u.name).sort(), ["Approved", "Colour"]);

  const moved = z.looseObject({ records: z.array(z.looseObject({ pageId: z.string(), rowId: z.string() })) }).parse(await act(ben, { action: "pages.toRecords", pageIds: [a, b], databaseId: db }));
  const [ra, rb] = [a, b].map((p) => moved.records.find((r) => r.pageId === p)!.rowId);
  const cells = await cellsOf(ra);
  assert.equal(cells.prio, "Low");
  assert.equal(cells.est, 2.5);
  assert.equal(cells.done, true);
  assert.equal(cells.who, anna.id);
  assert.notEqual(cells.lock, true);
  // "Low" was added as an option; Ben edits the database.
  assert.deepEqual((await fieldsOf(db)).find((f) => f.id === "prio")!.options, ["High", "Low"]);
  const html = await docOf(ra);
  assert.match(html, /Weitere Eigenschaften|Other properties/);
  assert.match(html, /<strong>Approved:<\/strong>/);
  assert.match(html, /<strong>Colour:<\/strong> blue/);
  // The second page: "soon" is no number, so it stays as text.
  assert.equal((await cellsOf(rb)).prio, "High");
  assert.equal((await cellsOf(rb)).est, undefined);
  assert.match(await docOf(rb), /<strong>Estimate:<\/strong> soon/);
});

test("a list someone wrote stays text; nothing to move adds nothing", async () => {
  const db = await database("Notes", [
    { id: "title", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "text" },
  ]);
  const pid = String((await act(anna, { action: "page.create", spaceId: sid, title: "Mine", kind: "document" })).id);
  const html = "<ul><li><p><strong>Status:</strong> written by hand</p></li></ul><p>Text</p>";
  await run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", html, pid);
  const rid = String((await act(anna, { action: "page.toRecord", pageId: pid, databaseId: db })).rowId);
  assert.equal((await cellsOf(rid)).status, undefined);
  assert.match(await docOf(rid), /written by hand/);
  assert.doesNotMatch(await docOf(rid), /Weitere Eigenschaften|Other properties/);
});

test("an edited item brings its text into the property it came from, also when renamed", async () => {
  const db = await database("Invoices", [
    { id: "title", name: "Name", type: "text" },
    { id: "amount", name: "Amount", type: "number" },
    { id: "state", name: "State", type: "select", options: ["Open", "Paid"] },
  ]);
  const rid = String((await act(anna, { action: "row.create", pageId: db, cells: { title: "INV-1", amount: 10, state: "Open" } })).id);
  const page = String((await act(anna, { action: "record.toPage", pageId: db, rowId: rid, spaceId: sid, parentId: null, keepProperties: true })).id);
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page))!.html.replace("</strong> 10", "</strong> 99");
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), page);
  const fields = await fieldsOf(db);
  fields[1].name = "Total";
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  const back = String((await act(anna, { action: "page.toRecord", pageId: page, databaseId: db })).rowId);
  const cells = await cellsOf(back);
  assert.equal(cells.amount, 99);
  assert.equal(cells.state, "Open");
  assert.doesNotMatch(await docOf(back), /Weitere Eigenschaften|Other properties/);
});

test("file pages and pages that stay pages: the record gets what fits", async () => {
  const F = await import("../modules/databases/file-pages");
  const db = await database("Archive", [
    { id: "title", name: "Name", type: "text" },
    { id: "files", name: "Files", type: "files" },
    { id: "kind", name: "Kind", type: "text" },
  ]);
  const kind = String((await act(anna, { action: "property.save", name: "Kind", type: "text" })).id);
  const extra = String((await act(anna, { action: "property.save", name: "Source", type: "text" })).id);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const place = await F.filePagePlace(anna, { spaceId: sid });
  const file = (await F.createFilePage(anna, place, { id: id(), name: "Scan.png", mime: "image/png", content: png })).pageId;
  await act(anna, { action: "page.properties", pageId: file, values: { [kind]: "Receipt", [extra]: "Scanner" } });
  const fileRow = String((await act(anna, { action: "page.toRecord", pageId: file, databaseId: db })).rowId);
  assert.equal((await cellsOf(fileRow)).kind, "Receipt");
  assert.match(await docOf(fileRow), /<strong>Source:<\/strong> Scanner/);

  const board = String((await act(anna, { action: "page.create", spaceId: sid, title: "Board", kind: "whiteboard" })).id);
  await act(anna, { action: "page.properties", pageId: board, values: { [kind]: "Plan", [extra]: "Workshop" } });
  const boardRow = String((await act(anna, { action: "page.toRecord", pageId: board, databaseId: db })).rowId);
  assert.equal((await cellsOf(boardRow)).kind, "Plan");
  // It stays a page with its own properties.
  assert.ok(await one("SELECT 1 FROM page_property_values WHERE page_id=? AND property_id=?", board, extra));
});
