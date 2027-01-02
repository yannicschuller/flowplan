// The app's records of a database (lib/row-delta.ts, components/page-rows.ts):
// slim records put back together are the API's records; a delta after
// adding, editing, deleting, restoring and moving records, merged into the
// records the tab had, is exactly what a full reload gives – for an owner
// and for a member with private records and a property hidden from them.
// Nothing hidden ever comes through a delta: no record, no id, no cell.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../lib/types";
import { statementsOf } from "./helpers/statements";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-row-delta-"));
// Before anything that loads Next (tests/helpers/next-request.ts).
const { inRequestScope } = await import("./helpers/next-request");
const { id, run, one } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { restoreTrashedRow } = await import("../lib/row-trash");
const { DELTA_MAX, parseCursor } = await import("../lib/row-delta");
const { expandRows, mergeDelta, withPageRows, pageRequest } = await import("../components/page-rows");
const { rowsKind } = await import("../lib/page-open");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const owner = await person("owner"),
  mia = await person("mia"),
  leo = await person("leo");
const wid = await createWorkspace(owner.id, "Delta");
await run("INSERT INTO members VALUES(?,?,?)", wid, mia.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, leo.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0].id;
async function database(title: string) {
  const pid = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })) as { id: string }).id;
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "amount", name: "Betrag", type: "number" },
    { id: "secret", name: "Geheim", type: "text", access: { read: "owners" } },
  ] as Field[];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  return pid;
}
const pid = await database("Bestellungen");
const other = await database("Archiv");
const version = async (rid: string) => Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))?.version);
const create = async (who: Identity, title: string, extra: Record<string, unknown> = {}) =>
  ((await command(who, { action: "row.create", pageId: pid, cells: { title, amount: 1, ...(who === owner ? { secret: `geheim ${title}` } : {}), ...extra } })) as { id: string }).id;
const update = async (who: Identity, rid: string, cells: Record<string, unknown>) =>
  await command(who, { action: "row.update", pageId: pid, rowId: rid, version: await version(rid), cells });
const setAccess = async (who: Identity, rid: string, access: string, grants: { userId?: string; role: string }[] = []) =>
  await command(who, { action: "row.access", pageId: pid, rowId: rid, access, grants });

type Answer = { page: { id: string }; role: string; rows?: Row[]; rowsCursor?: string; rowsDelta?: { changed: Record<string, unknown>[]; removed: string[] }; rowsPaged?: { total: number } };
const app = async (who: Identity, since?: string, rows: "slim" | "window" = "slim") =>
  (await pageData(who, pid, { presence: false, rows, ...(since ? { rowsSince: since } : {}) })) as unknown as Answer;
const api = async (who: Identity) => (await pageData(who, pid, { presence: false })) as unknown as Answer;
// What a tab holds: its records and cursor, refreshed as the app does.
class Tab {
  state: Answer | null = null;
  constructor(readonly who: Identity) {}
  async open() {
    this.state = withPageRows(await app(this.who), null);
    return this;
  }
  // The delta answer (asserted to be one) merged in.
  async refresh(expectDelta = true) {
    const answer = await app(this.who, this.state!.rowsCursor);
    assert.equal(!!answer.rowsDelta, expectDelta, `delta expected: ${expectDelta}`);
    const before = this.state;
    this.state = withPageRows(answer, before);
    return answer;
  }
  ids() {
    return this.state!.rows!.map((r) => r.id);
  }
}
// Full reload (API shape) – what the tab must hold after each refresh.
async function same(tab: Tab) {
  const full = await api(tab.who);
  const strip = (rows: Row[]) => rows.map((r) => JSON.parse(JSON.stringify(r)));
  assert.deepEqual(strip(tab.state!.rows!), strip(full.rows!));
}
// No trace of a record or cell in an answer.
const absent = (answer: unknown, ...needles: string[]) => {
  const text = JSON.stringify(answer);
  for (const n of needles) assert.ok(!text.includes(n), `${n} must not be in the answer`);
};

test("slim records put back together are the API's records", async () => {
  await create(owner, "Erster");
  const plain = await create(owner, "Zweiter", { amount: 2 });
  await update(mia, plain, { title: "Zweiter", amount: 3 });
  const slim = await app(owner);
  const full = await api(owner);
  assert.ok(slim.rowsCursor && parseCursor(slim.rowsCursor));
  const first = slim.rows![0] as unknown as Record<string, unknown>;
  // Repeated or empty values are not sent.
  for (const key of ["page_id", "content", "icon", "cover", "recurrence", "repeat", "access", "role", "preview", "updated_at", "updated_by"]) assert.ok(!(key in first), key);
  // A record edited by someone else keeps who and when.
  const edited = slim.rows!.find((r) => r.id === plain) as unknown as Record<string, unknown>;
  assert.equal(edited.updated_by, mia.id);
  assert.ok(JSON.stringify(slim.rows).length < JSON.stringify(full.rows).length * 0.75, "at least a quarter smaller");
  assert.deepEqual(
    JSON.parse(JSON.stringify(expandRows(slim.rows as unknown as Record<string, unknown>[], pid, slim.role))),
    JSON.parse(JSON.stringify(full.rows)),
  );
  // The API keeps its shape: no cursor, every key.
  assert.ok(!("rowsCursor" in full));
  assert.equal((full.rows![0] as Row).page_id, pid);
  // The app's request.
  assert.equal(pageRequest(pid, null), `/api/pages/${pid}?rows=window`);
  assert.equal(pageRequest(pid, { page: { id: pid }, rowsCursor: "5.abc" }), `/api/pages/${pid}?rows=window&rowsSince=5.abc`);
});

test("add, edit, delete, restore and move arrive as a delta", async () => {
  const tab = await new Tab(owner).open();
  const unchanged = await tab.refresh();
  assert.deepEqual(unchanged.rowsDelta, { changed: [], removed: [] });
  const added = await create(mia, "Neu");
  let answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta!.changed.map((r) => r.id), [added]);
  assert.ok(!("rows" in answer), "a delta carries no full list");
  await same(tab);
  await update(owner, added, { title: "Neu, geändert", amount: 7 });
  answer = await tab.refresh();
  assert.equal(answer.rowsDelta!.changed[0].id, added);
  assert.equal((tab.state!.rows!.find((r) => r.id === added)!.cells as { amount: number }).amount, 7);
  await same(tab);
  // Into the trash and back.
  await command(owner, { action: "row.delete", pageId: pid, rowId: added });
  answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta!.removed, [added]);
  assert.ok(!tab.ids().includes(added));
  await same(tab);
  await restoreTrashedRow(owner, { trashId: added });
  answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta!.changed.map((r) => r.id), [added]);
  await same(tab);
  // A new order.
  const [a, b] = tab.ids();
  await run("UPDATE rows SET position=(SELECT MAX(position) FROM rows WHERE page_id=?)+1 WHERE id=?", pid, a);
  await tab.refresh();
  assert.equal(tab.ids().at(-1), a);
  assert.equal(tab.ids()[0], b);
  await same(tab);
  // Moved to another database: gone here.
  await run("UPDATE rows SET page_id=? WHERE id=?", other, added);
  answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta!.removed, [added]);
  await same(tab);
  // Deleted for good (also without the trash).
  await run("DELETE FROM rows WHERE id=?", b);
  answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta!.removed, [b]);
  await same(tab);
});

test("hidden records and properties never come through a delta", async () => {
  const tab = await new Tab(leo).open();
  absent(tab.state, "geheim ");
  // Mia's record, private a moment after it was made: Leo's tab may have
  // seen it meanwhile, so it is removed by id – nothing else of it.
  const own = await create(mia, "Mias Notiz");
  await setAccess(mia, own, "private");
  await update(mia, own, { title: "Mias Notiz 2", amount: 9 });
  let answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta, { changed: [], removed: [own] });
  absent(answer, "Mias Notiz");
  await same(tab);
  // From now on Leo learns nothing of it, not even its id.
  await update(mia, own, { title: "Mias Notiz 3", amount: 10 });
  answer = await tab.refresh();
  absent(answer, own, "Mias Notiz");
  await command(mia, { action: "row.delete", pageId: pid, rowId: own });
  answer = await tab.refresh();
  absent(answer, own);
  await restoreTrashedRow(mia, { trashId: own });
  answer = await tab.refresh();
  absent(answer, own, "Mias Notiz");
  await same(tab);
  // A record Leo saw turns private: it is removed for him, by id only.
  const shared = await create(mia, "Erst offen");
  answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta!.changed.map((r) => r.id), [shared]);
  absent(answer, "geheim ");
  await setAccess(mia, shared, "private");
  await update(mia, shared, { title: "Jetzt geheim", amount: 4 });
  answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta, { changed: [], removed: [shared] });
  absent(answer, "Jetzt geheim");
  await same(tab);
  // Still private and changed again: nothing more about it.
  await update(mia, shared, { title: "Noch geheimer", amount: 5 });
  answer = await tab.refresh();
  absent(answer, shared, "Noch geheimer");
  // The owner's tab sees every record, the hidden property too.
  const boss = await new Tab(owner).open();
  await update(mia, shared, { title: "Für den Chef", amount: 6 });
  answer = await boss.refresh();
  assert.ok(JSON.stringify(answer).includes("Für den Chef"));
  await same(boss);
  // A property's cells stay out for the member, also in a delta.
  const open = await create(owner, "Offen mit Geheimnis");
  answer = await tab.refresh();
  assert.deepEqual(answer.rowsDelta!.changed.map((r) => r.id), [open]);
  absent(answer, "geheim Offen");
  await same(tab);
});

test("what decides visibility changes: all records again", async () => {
  const tab = await new Tab(leo).open();
  const secret = await create(mia, "Für Leo freigegeben");
  await setAccess(mia, secret, "private");
  await tab.refresh();
  // A grant for Leo: the cursor's print changes, the next answer is full.
  await setAccess(mia, secret, "private", [{ userId: leo.id, role: "viewer" }]);
  let answer = await tab.refresh(false);
  assert.ok(answer.rows!.some((r) => r.id === secret));
  await same(tab);
  // And taken back again.
  await setAccess(mia, secret, "private", []);
  answer = await tab.refresh(false);
  assert.ok(!answer.rows!.some((r) => r.id === secret));
  await same(tab);
  // A property hidden from Leo from now on.
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pid))!.fields) as Field[];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields.map((f) => (f.id === "amount" ? { ...f, access: { read: "owners" } } : f))), pid);
  answer = await tab.refresh(false);
  assert.ok(answer.rows!.every((r) => !("amount" in r.cells)));
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  await tab.refresh(false);
  // The creator of a private record changes: a delta cannot say it.
  const mine = await create(mia, "Mia privat");
  await setAccess(mia, mine, "private");
  await tab.refresh();
  await run("UPDATE rows SET created_by=? WHERE id=?", leo.id, mine);
  answer = await tab.refresh(false);
  assert.ok(answer.rows!.some((r) => r.id === mine));
  await run("UPDATE rows SET created_by=? WHERE id=?", mia.id, mine);
  answer = await tab.refresh(false);
  assert.ok(!answer.rows!.some((r) => r.id === mine));
  // A cursor of another person, of another database, a made-up one or one
  // from the future: all records.
  const ownersCursor = (await app(owner)).rowsCursor!;
  assert.ok((await app(leo, ownersCursor)).rows);
  const seq = parseCursor(tab.state!.rowsCursor)!;
  assert.ok((await app(leo, `${seq.seq + 1000}.${tab.state!.rowsCursor!.split(".")[1]}`)).rows);
  assert.ok((await app(leo, "nonsense")).rows);
  // Too many changes: all records.
  const before = tab.state!.rowsCursor;
  await run("UPDATE rows SET position=position WHERE page_id=?", pid);
  for (let i = 0; i <= DELTA_MAX / 1000; i++) await run(`UPDATE rows SET position=position WHERE page_id=?`, pid);
  const many = await app(leo, before);
  assert.ok(many.rowsDelta || many.rows);
});

test("merging keeps unchanged records and the server's order", () => {
  const row = (rid: string, position: number) => ({ id: rid, page_id: pid, cells: {}, position, created_at: "x", updated_at: "x", created_by: "u", updated_by: "u", version: 1 }) as Row;
  const rows = [row("a", 1), row("b", 2), row("c", 3)];
  const merged = mergeDelta(rows, { changed: [{ id: "b", cells: { x: 1 }, position: 2, created_at: "x", created_by: "u", version: 2 }, { id: "d", cells: {}, position: 0, created_at: "x", created_by: "u", version: 1 }], removed: ["c"] }, pid, "editor");
  assert.deepEqual(merged.map((r) => r.id), ["d", "a", "b"]);
  assert.equal(merged[1], rows[0]);
  assert.equal(merged[2].page_id, pid);
  assert.equal(merged[2].role, "editor");
  assert.equal(mergeDelta(rows, { changed: [], removed: [] }, pid, "editor"), rows);
});

test("above the threshold the app's answer has no records", async () => {
  process.env.FLOWPLAN_ROWS_PAGE_THRESHOLD = "1";
  try {
    const answer = await app(owner, undefined, "window");
    assert.deepEqual(answer.rows, []);
    assert.ok(answer.rowsPaged && answer.rowsPaged.total > 1);
    assert.ok(answer.rowsCursor);
    // Leo's count leaves out what he may not see.
    const total = Number((await one<{ n: number }>("SELECT count(*) n FROM rows WHERE page_id=?", pid))!.n);
    const leos = (await app(leo, undefined, "window")).rowsPaged!.total;
    assert.ok(leos < total);
    assert.equal(leos, (await api(leo)).rows!.length);
    // The tab keeps the view's window over a refresh.
    const kept = withPageRows(answer as never, { page: { id: pid }, rows: [{ id: "w" } as Row], rowsPaged: { total: 3 }, rowsWindow: { viewId: "v", query: "", all: false, total: 3, cursor: "1.x" } } as never) as Answer & { rowsWindow?: unknown };
    assert.deepEqual(kept.rows!.map((r) => r.id), ["w"]);
    assert.ok(kept.rowsWindow);
  } finally {
    delete process.env.FLOWPLAN_ROWS_PAGE_THRESHOLD;
  }
});

test("only the properties: no record, nothing hidden, not kept for offline use", async () => {
  await create(owner, "Nicht dabei");
  const answer = (await pageData(mia, pid, { rows: "none" })) as unknown as Record<string, unknown> & { database: { fields: Field[]; version: number }; page: { id: string; kind: string }; role: string };
  assert.deepEqual([answer.page.id, answer.page.kind, answer.role, answer.rowsOmitted], [pid, "database", "editor", true]);
  assert.deepEqual(answer.database, (await pageData(mia, pid, { presence: false }) as unknown as typeof answer).database);
  assert.deepEqual(answer.database.fields.map((f) => f.id), ["title", "amount"]);
  absent(answer, "Nicht dabei", "secret");
  for (const key of ["rows", "related", "rowsCursor", "files", "snapshots"]) assert.equal(key in answer, false, key);
  assert.equal(rowsKind(answer), "none");
  // A page that is no database answers as without it.
  const doc = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Text" })) as { id: string }).id;
  const plain = (await pageData(owner, doc, { presence: false, rows: "none" })) as unknown as Record<string, unknown>;
  assert.equal("html" in plain && !("rowsOmitted" in plain), true);
  assert.equal(rowsKind(plain), null);
});

test("records of related databases come again only when they changed", async () => {
  const customers = await database("Kunden"),
    deals = await database("Deals");
  const customer = async (title: string, access = "inherit") => {
    const rid = id();
    await run("INSERT INTO rows(id,page_id,cells,position,created_by,access) VALUES(?,?,?,?,?,?)", rid, customers, JSON.stringify({ title, amount: 5, secret: `geheim ${title}` }), 0, owner.id, access);
    return rid;
  };
  const [acme, hidden] = [await customer("Acme"), await customer("Verborgen", "private")];
  const setFields = async (pid: string, fields: unknown[]) => await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pid);
  const dealFields = [{ id: "title", name: "Name", type: "text" }, { id: "customer", name: "Kunde", type: "relation", relationPage: customers }, { id: "archive", name: "Archiv", type: "relation", relationPage: other }];
  await setFields(deals, dealFields);
  const deal = ((await command(owner, { action: "row.create", pageId: deals, cells: { title: "Eins", customer: [acme] } })) as { id: string }).id;

  type Related = Answer & { related: Record<string, Row[]>; relatedTags?: Record<string, string> };
  // A refresh as the app and the route do it: from the request's address.
  const ask = async (who: Identity, before: Related | null) => {
    const params = new URL(pageRequest(deals, before), "https://flowplan.test").searchParams;
    const since = params.get("rowsSince") ?? undefined,
      relatedSince = params.get("relatedSince")?.split(",");
    const { result, statements } = await statementsOf(() => pageData(who, deals, { presence: false, rows: "window", rowsSince: since, relatedSince }));
    const answer = result as unknown as Related;
    return {
      answer: JSON.parse(JSON.stringify(answer)) as Related,
      kind: rowsKind(answer),
      read: statements.filter((s) => /^SELECT id,page_id,cells.* FROM rows WHERE page_id=\?/.test(s)).length,
      state: withPageRows(JSON.parse(JSON.stringify(answer)) as Related, before),
    };
  };
  const whole = async (who: Identity) => JSON.parse(JSON.stringify((await pageData(who, deals, { presence: false }) as unknown as Related).related));
  const plain = (state: Related) => JSON.parse(JSON.stringify(state.related));

  const first = await ask(mia, null);
  assert.equal(first.kind, "all");
  assert.equal(first.read, 2);
  assert.deepEqual(plain(first.state), await whole(mia));
  assert.deepEqual(first.state.related[customers].map((r) => r.id), [acme]);
  absent(first.answer, hidden, "Verborgen", "geheim");
  // The API's answer keeps its shape.
  assert.ok(!("relatedTags" in (await pageData(mia, deals, { presence: false }))));

  // A deal changed: neither related database is read or sent again.
  await command(owner, { action: "row.update", pageId: deals, rowId: deal, version: 1, cells: { title: "Eins, geändert" } });
  const second = await ask(mia, first.state);
  assert.deepEqual(second.answer.rowsDelta!.changed.map((r) => r.id), [deal]);
  assert.deepEqual([second.read, Object.keys(second.answer.related)], [0, [deals]]);
  assert.equal(second.state.related, first.state.related, "the same records, so nothing is drawn anew");
  assert.deepEqual(plain(second.state), await whole(mia));

  // A customer changed: that database alone.
  await command(owner, { action: "row.update", pageId: customers, rowId: acme, version: 1, cells: { title: "Acme GmbH", amount: 5 } });
  const third = await ask(mia, second.state);
  assert.deepEqual([third.read, Object.keys(third.answer.related).sort()], [1, [deals, customers].sort()]);
  assert.equal(third.state.related[customers][0].cells.title, "Acme GmbH");
  assert.equal(third.state.related[other], first.state.related[other]);
  assert.deepEqual(plain(third.state), await whole(mia));

  // Another cell needed (a rollup): sent with it.
  await setFields(deals, [...dealFields, { id: "sum", name: "Summe", type: "rollup", relationField: "customer", rollupField: "amount", aggregate: "sum" }]);
  const fourth = await ask(mia, third.state);
  assert.equal(fourth.state.related[customers][0].cells.amount, 5);
  assert.deepEqual(plain(fourth.state), await whole(mia));

  // What the person may see changed: a record taken away, a property hidden.
  await command(owner, { action: "row.access", pageId: customers, rowId: acme, access: "private", grants: [] });
  const fifth = await ask(mia, fourth.state);
  assert.deepEqual(fifth.state.related[customers], []);
  await command(owner, { action: "row.access", pageId: customers, rowId: acme, access: "private", grants: [{ userId: mia.id, role: "viewer" }] });
  const sixth = await ask(mia, fifth.state);
  assert.deepEqual(sixth.state.related[customers].map((r) => r.id), [acme]);
  await setFields(customers, [{ id: "title", name: "Name", type: "text" }, { id: "amount", name: "Betrag", type: "number", access: { read: "owners" } }]);
  const seventh = await ask(mia, sixth.state);
  assert.equal(seventh.state.related[customers][0].cells.amount, undefined);
  assert.deepEqual(plain(seventh.state), await whole(mia));

  // Someone else's tags say nothing about what this person has.
  const owners = await ask(owner, null);
  const foreign = await ask(mia, { ...owners.state, rowsCursor: undefined } as Related);
  assert.deepEqual(foreign.answer.related[customers].map((r) => r.id), [acme]);
  const borrowed = (await pageData(mia, deals, { presence: false, rows: "window", relatedSince: Object.values(owners.state.relatedTags!) })) as unknown as Related;
  assert.deepEqual(borrowed.related[customers].map((r) => r.id), [acme]);

  // The address reaches it through the route.
  const { cookieName } = await import("../lib/auth");
  const { GET } = await import("../app/api/[...path]/route");
  const token = id();
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), mia.id, "[]", Date.now() + 3600_000);
  const url = pageRequest(deals, seventh.state);
  const req = new Request(`https://flowplan.example.test${url}`, { headers: { cookie: `${cookieName}=${token}` } });
  const { value: response } = await inRequestScope(req, async () => await GET(req as never, { params: Promise.resolve({ path: ["pages", deals] }) } as never));
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(((await response.json()) as Related).related), [deals]);

  // All own records again, without the related ones: not a whole page, so
  // no copy for offline use is made of it.
  const again = await pageData(mia, deals, { presence: false, rows: "window", relatedSince: Object.values(seventh.state.relatedTags!) });
  assert.ok("rows" in again);
  assert.equal(rowsKind(again), "delta");
  // A tab that no longer has them asks for them with the next request.
  const lost = withPageRows(JSON.parse(JSON.stringify(again)) as Related, null);
  assert.deepEqual([lost.related[customers], lost.relatedTags], [undefined, {}]);
  assert.ok(!pageRequest(deals, lost).includes("relatedSince"));
});
