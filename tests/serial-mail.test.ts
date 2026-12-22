// Templates, placeholders and serial mail (#1441, docs/specs/mail.md
// "Serial mail"): placeholders filled from a record with fallbacks, the
// mail one recipient gets (signature, unsubscribe line and link), the
// checks before a run, the List-Unsubscribe header, templates in the vault
// – and behind /api/mail/serial and /api/mail/unsubscribe
// (modules/mail/serial-mail.ts): the view's recipients (unsubscribed, without an
// address and duplicates skipped, only readable properties), at most 200
// per run, edit rights, the instance switch, what was sent per record for
// its timeline, and the unsubscribe link ticking the record's checkbox.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import type { JsonValue } from "../modules/shared/json-value";
import type { Field, View } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-serial-mail-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");
const placeholders = await import("../modules/mail/mail-app/placeholders");
const serial = await import("../modules/mail/mail-app/serial");
const { normalizeContents } = await import("../modules/mail/mail-app/accounts");
const { buildMessage } = await import("../modules/mail/mime");
const handler = await import("../app/api/mail/serial/handler");
const unsubscribeHandler = await import("../app/api/mail/unsubscribe/handler");
const { serialMailHistory } = await import("../modules/mail/serial-mail");

const CTX = { locale: "de-DE", people: { u1: "Ana Admin" }, yes: "ja", no: "nein" };
const FIELDS = [
  { id: "title", name: "Name", type: "text" },
  { id: "first", name: "Vorname", type: "text" },
  { id: "company", name: "Firma", type: "text" },
  { id: "tags", name: "Tags", type: "multiselect" },
  { id: "since", name: "Kunde seit", type: "date" },
  { id: "vip", name: "VIP", type: "checkbox" },
  { id: "owner", name: "Betreuung", type: "person" },
];

test("placeholders: values by property name, case and accents aside; fallbacks; unknown names stay", () => {
  const values = placeholders.recordValues(FIELDS, { first: "Lena", company: "", tags: ["A", "B"], since: "2025-03-01", vip: true, owner: "u1" }, CTX);
  const filled = placeholders.fillPlaceholders("Hallo {vorname}, {Firma|liebe Firma}! {TAGS} · {VIP} · {Betreuung} · {Kunde  seit} · {Telefon}", values);
  assert.equal(filled.text, "Hallo Lena, liebe Firma! A, B · ja · Ana Admin · 1. März 2025 · {Telefon}");
  assert.deepEqual(filled.unknown, ["Telefon"]);
  assert.deepEqual(filled.empty, []);
  // Empty without a fallback: reported; no record known: the fallbacks.
  assert.deepEqual(placeholders.fillPlaceholders("{Firma}", values).empty, ["Firma"]);
  assert.equal(placeholders.fillPlaceholders("Hi {First name|there} {Company}", null).text, "Hi there ");
  assert.deepEqual(placeholders.placeholdersIn("{A} {a|x} {B}"), ["A", "B"]);
  // Rich text comes out plain; no braces inside a placeholder.
  assert.equal(placeholders.placeholderValue({ id: "t", name: "T", type: "text" }, "**fett** und _schräg_", CTX), "fett und schräg");
  assert.equal(placeholders.fillPlaceholders("{ {Vorname} }", values).text, "{ Lena }");
});

test("serial mail: the mail of one recipient with signature and the unsubscribe line; checks before a run", () => {
  const template = { subject: "News für {Firma|dich}\n", text: "Hallo {Vorname|zusammen},\n\nneu ist …\n", footer: "Keine Mails mehr? Abmelden:", signature: "Ana" };
  const mail = serial.serialMail(template, FIELDS, { rowId: "r", title: "Lena", address: "lena@example.org", cells: { first: "Lena", company: "Acme" } }, CTX, "https://x.test/unsubscribe?token=abc");
  assert.equal(mail.subject, "News für Acme");
  assert.equal(mail.text, "Hallo Lena,\n\nneu ist …\n\n-- \nAna\n\nKeine Mails mehr? Abmelden:\nhttps://x.test/unsubscribe?token=abc\n");
  assert.deepEqual(serial.serialProblems(template, FIELDS, 3), []);
  assert.deepEqual(serial.serialProblems({ ...template, footer: "  " }, FIELDS, 3), ["no-footer"]);
  assert.deepEqual(serial.serialProblems(template, FIELDS, 201), ["too-many"]);
  assert.deepEqual(serial.serialProblems({ ...template, text: "{Telefon}" }, FIELDS, 1), ["unknown-placeholders"]);
  assert.deepEqual(serial.serialProblems({ ...template, subject: "" }, FIELDS, 0), ["no-recipients", "no-subject"]);
  assert.equal(serial.clampPause(0), serial.PAUSE_MIN);
  assert.equal(serial.clampPause(99999), serial.PAUSE_MAX);
  assert.equal(serial.clampPause(Number.NaN), serial.PAUSE_DEFAULT);
});

test("templates: a snippet with a subject is kept as a template in the vault", () => {
  const contents = normalizeContents({ v: 1, snippets: [{ id: "a1", name: "news", text: "Hallo {Vorname}", subject: "News\nfür {Firma}" }, { id: "b2", name: "gruss", text: "Viele Grüße" }] });
  assert.deepEqual(contents.snippets, [
    { id: "a1", name: "news", text: "Hallo {Vorname}", subject: "News für {Firma}" },
    { id: "b2", name: "gruss", text: "Viele Grüße" },
  ]);
});

test("List-Unsubscribe with one-click unsubscribing, only for https", () => {
  const raw = (url: string) => new TextDecoder().decode(buildMessage({ from: { address: "a@x.test" }, to: [{ address: "b@y.test" }], subject: "S", text: "T", listUnsubscribe: url }).raw);
  const message = raw("https://flowplan.example.test/api/mail/unsubscribe?token=abc");
  assert.match(message, /\r\nList-Unsubscribe:\s+<https:\/\/flowplan\.example\.test\/api\/mail\/unsubscribe\?token=abc>\r\n/);
  assert.match(message, /\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n/);
  assert.doesNotMatch(raw("http://x.test/u"), /List-Unsubscribe/);
});

// ---- The server ----

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return { id: uid, cookie: `flowplan_session=${token}`, identity: (await identityFromToken(token))! };
}
type Person = Awaited<ReturnType<typeof person>>;
const call = async (method: "GET" | "POST", who: Person | null, body?: JsonValue, query = "") => {
  const headers = new Headers({ "content-type": "application/json", origin: ORIGIN });
  if (who) headers.set("cookie", who.cookie);
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const req = new Request(`${ORIGIN}/api/mail/serial${query}`, init);
  const res = await handler[method](req);
  return { status: res.status, body: z.json().parse(await res.json()) };
};
// The answers of /api/mail/serial, as far as these tests read them.
const listAnswer = z.object({
  fields: z.array(z.object({ id: z.string() })),
  emailField: z.string(),
  unsubscribeField: z.string().nullable(),
  people: z.record(z.string(), z.string()),
  recipients: z.array(z.object({ rowId: z.string(), title: z.string(), address: z.string(), cells: z.record(z.string(), z.json()) })),
  skipped: z.object({ unsubscribed: z.number(), noAddress: z.number(), duplicate: z.number() }),
  max: z.number(),
});
const startAnswer = z.object({ unsubscribeField: z.string(), sends: z.array(z.object({ rowId: z.string(), sendId: z.string(), unsubscribeUrl: z.string(), oneClickUrl: z.string() })) });
const historyAnswer = z.object({ sends: z.array(z.looseObject({ id: z.string(), runId: z.string(), sentAt: z.number() })) });
const unsubscribeCall = async (token: string, oneClick = false) => {
  const req = oneClick
    ? new Request(`${ORIGIN}/api/mail/unsubscribe?token=${token}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" })
    : new Request(`${ORIGIN}/api/mail/unsubscribe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
  const res = await unsubscribeHandler.POST(req);
  return { status: res.status, body: z.json().parse(await res.json()) };
};

const ana = await person("Ana"),
  ben = await person("Ben"),
  cleo = await person("Cleo");
const wid = await createWorkspace(ana.id, "CRM");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(ana.identity, wid)).spaces[0].id;
const pid = createdResult(await command(ana.identity, { action: "page.create", workspaceId: wid, spaceId: space, title: "Kontakte", kind: "database" })).id;
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "first", name: "Vorname", type: "text" },
  { id: "mail", name: "E-Mail", type: "email" },
  { id: "owner", name: "Betreuung", type: "person" },
  { id: "firm", name: "Firma", type: "relation", relationPage: pid },
  { id: "kind", name: "Art", type: "select", options: ["Kunde", "Lead"] },
];
const views: View[] = [
  { id: "all", name: "Alle", type: "table", filters: [], sorts: [] },
  { id: "customers", name: "Kunden", type: "table", filters: [{ field: "kind", op: "eq", value: "Kunde" }], sorts: [] },
];
await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pid);
const rows: Record<string, string> = {};
for (const [i, [name, mail, kind]] of [
  ["Lena Lang", "Lena@Example.org", "Kunde"],
  ["Max Muster", "max@example.org", "Kunde"],
  ["Ohne Adresse", "", "Kunde"],
  ["Lena doppelt", "lena@example.org", "Kunde"],
  ["Lea Lead", "lea@example.org", "Lead"],
].entries()) {
  const rid = id();
  rows[name] = rid;
  await run("INSERT INTO rows(id,page_id,cells,position,created_by) VALUES(?,?,?,?,?)", rid, pid, JSON.stringify({ title: name, first: name.split(" ")[0], mail, kind, owner: ana.id }), i, ana.id);
}
const pick = { pageId: pid, viewId: "customers" };

test("serial mail is refused while the mail client or serial mail is off, and to readers", async () => {
  assert.equal((await call("POST", ana, { action: "list", ...pick })).status, 404);
  await saveInstanceSettings({ mailClient: true, mailClientSerial: false });
  const off = await call("POST", ana, { action: "list", ...pick });
  assert.equal(off.status, 403);
  await saveInstanceSettings({ mailClientSerial: true });
  assert.equal((await call("POST", ben, { action: "list", ...pick })).status, 403);
  assert.equal((await call("POST", cleo, { action: "list", ...pick })).status, 403);
  assert.equal((await call("POST", null, { action: "list", ...pick })).status, 401);
});

test("the view's recipients: its filter, one per address, no address and duplicates skipped, readable properties only", async () => {
  const list = listAnswer.parse((await call("POST", ana, { action: "list", ...pick })).body);
  assert.deepEqual(
    list.recipients.map((r) => [r.title, r.address]),
    [
      ["Lena Lang", "lena@example.org"],
      ["Max Muster", "max@example.org"],
    ],
  );
  assert.deepEqual(list.skipped, { unsubscribed: 0, noAddress: 1, duplicate: 1 });
  assert.equal(list.emailField, "mail");
  assert.equal(list.unsubscribeField, null);
  assert.equal(list.max, 200);
  // Relations are not read by placeholders; people come with their names.
  assert.deepEqual(list.fields.map((f) => f.id), ["title", "first", "mail", "owner", "kind"]);
  assert.equal(list.people[ana.id], "Ana");
  assert.equal(list.recipients[0].cells.first, "Lena");
});

test("a run: unsubscribe links, a new checkbox property, sent mails on the record, one-click and page unsubscribe", async () => {
  const list = listAnswer.parse((await call("POST", ana, { action: "list", ...pick })).body);
  const rowIds = list.recipients.map((r) => r.rowId);
  // Only records of the list.
  assert.equal((await call("POST", ana, { action: "start", ...pick, rowIds: [...rowIds, rows["Lea Lead"]] })).status, 409);
  const started = await call("POST", ana, { action: "start", ...pick, rowIds });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const startedRun = startAnswer.parse(started.body);
  const field = startedRun.unsubscribeField;
  const db = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pid);
  const storedFields: Field[] = JSON.parse(db!.fields);
  assert.deepEqual(
    storedFields.filter((f) => f.id === field).map((f) => [f.name, f.type]),
    [["配信停止", "checkbox"]],
  );
  const [lena, max] = startedRun.sends;
  assert.match(lena.unsubscribeUrl, /^https:\/\/flowplan\.example\.test\/unsubscribe\?token=[\w-]{32}$/);
  assert.match(lena.oneClickUrl, /^https:\/\/flowplan\.example\.test\/api\/mail\/unsubscribe\?token=[\w-]{32}$/);
  // (In the language of the request: English without one.)
  // Only the tokens' hashes are stored.
  const token = new URL(lena.unsubscribeUrl).searchParams.get("token")!;
  assert.equal(await one("SELECT 1 FROM serial_mail_sends WHERE token_hash=?", token), undefined);

  // Sent: subject and time on the record (the timeline reads it), once, by the sender only.
  assert.equal((await call("POST", ben, { action: "sent", sendId: lena.sendId, subject: "x" })).status, 404);
  assert.equal((await call("POST", ana, { action: "sent", sendId: lena.sendId, subject: "News für Lena\r\n" })).status, 200);
  assert.equal((await call("POST", ana, { action: "sent", sendId: lena.sendId, subject: "again" })).status, 404);
  const history = await call("GET", ben, undefined, `?page=${pid}&row=${lena.rowId}`);
  assert.equal(history.status, 200);
  const { sends } = historyAnswer.parse(history.body);
  assert.equal(sends.length, 1);
  assert.deepEqual({ ...sends[0], sentAt: 0, id: "", runId: "" }, { id: "", runId: "", sentAt: 0, subject: "News für Lena", address: "lena@example.org", sentBy: { id: ana.id, name: "Ana" }, unsubscribedAt: null });
  // Not sent yet: not on the timeline; a stranger reads nothing.
  assert.deepEqual(await serialMailHistory(ana.identity, pid, max.rowId), []);
  assert.equal((await call("GET", cleo, undefined, `?page=${pid}&row=${lena.rowId}`)).status, 403);

  // The page's button (JSON) and the one-click POST of a mail program.
  assert.deepEqual((await unsubscribeCall(token)).body, { done: true, already: false });
  assert.deepEqual((await unsubscribeCall(token)).body, { done: true, already: true });
  const maxToken = new URL(max.oneClickUrl).searchParams.get("token")!;
  assert.deepEqual((await unsubscribeCall(maxToken, true)).body, { done: true, already: false });
  assert.equal((await unsubscribeCall("nope-nope-nope-nope-nope")).status, 404);
  for (const rid of [lena.rowId, max.rowId]) {
    const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
    assert.equal(cells[field], true);
  }
  assert.ok((await serialMailHistory(ana.identity, pid, lena.rowId))[0].unsubscribedAt);

  // The next run skips them.
  const again = listAnswer.parse((await call("POST", ana, { action: "list", ...pick })).body);
  assert.deepEqual(again.recipients, []);
  // Also the other record with the same address.
  assert.deepEqual(again.skipped, { unsubscribed: 3, noAddress: 1, duplicate: 0 });
  assert.equal(again.unsubscribeField, field);
});

test("at most 200 recipients per run", async () => {
  const many = [...Array(201)].map(() => id());
  assert.equal((await call("POST", ana, { action: "start", ...pick, rowIds: many })).status, 400);
});

test("serial_mail_sends.user_id is in USER_REFERENCES", () => {
  assert.equal(USER_REFERENCES["serial_mail_sends.user_id"], "move");
});
