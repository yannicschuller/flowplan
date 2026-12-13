// Workshop facilitation on whiteboards (modules/whiteboards/whiteboard-facilitation.ts):
// private mode keeps others' content off every path until it is revealed,
// planning poker hides cards until the reveal, "Alle zu mir holen" reaches
// everyone else once.
import { after, test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-facilitation-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap, pageData, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { searchWorkspace } = await import("../modules/search/search-index");
const { whiteboardSnapshotItems } = await import("../modules/whiteboards/whiteboard");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readExportZip } = await import("./helpers/read-export-zip");
const { facilitate, facilitationState } = await import("../modules/whiteboards/whiteboard-facilitation");
const { watchBoard } = await import("../modules/whiteboards/whiteboard-presence");
const { installPrivateRouting, newClientId, privateUpdate, setPrivateRouting, sharedUpdate } = await import("../modules/whiteboards/whiteboard-private-mode");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const mara = await user("Mara"),
  ben = await user("Ben"),
  vera = await user("Vera"),
  wid = await createWorkspace(mara.id, "Workshop"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const fails = async <Result>(fn: () => Promise<Result>, status: number) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));
const create = async (title: string, kind = "whiteboard") =>
  createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title, kind })).id;

const sessionResult = z.object({ id: z.string() });
const privateResult = z.object({ clients: z.array(z.number()), state: z.string(), revealed: z.boolean() });
async function boardData(who: Identity, pageId: string) {
  const { whiteboard } = await pageData(who, pageId);
  assert.ok(whiteboard);
  return whiteboard;
}

// A browser: its document, the shared sync and its private sync.
async function browser(pageId: string, who: Identity) {
  const data = await boardData(who, pageId);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
  const items = doc.getMap<Y.Map<unknown>>("items");
  installPrivateRouting(doc, items);
  let vector: Uint8Array | null = Y.encodeStateVector(doc);
  let client = 0,
    session = "";
  const acked = new Map<number, number>();
  return {
    doc,
    items,
    add(props: { type: string; x: number; y: number; w: number; h: number; z: number; text?: string; pageId?: string; rowId?: string }) {
      const key = crypto.randomUUID();
      const map = new Y.Map<unknown>();
      for (const [k, v] of Object.entries(props)) map.set(k, v);
      items.set(key, map);
      return key;
    },
    async sync() {
      const update = sharedUpdate(doc, vector);
      vector = Y.encodeStateVector(doc);
      const result = await command(who, { action: "whiteboard.sync", pageId, generation: data.generation, update: b64(update) });
      Y.applyUpdate(doc, Buffer.from(z.object({ state: z.string() }).parse(result).state, "base64"), "remote");
      return result;
    },
    joinPrivate(sid: string) {
      session = sid;
      client = newClientId(doc);
      setPrivateRouting(doc, { client });
      return client;
    },
    async privateSync() {
      const update = privateUpdate(doc, [client], acked);
      acked.set(client, Y.getState(doc.store, client));
      return await facilitate(who, pageId, { action: "private.sync", session, client, update: b64(update) });
    },
    leavePrivate() {
      setPrivateRouting(doc, { client: null });
    },
  };
}
const SECRET = "Kündigungswelle im Vertrieb";
const raw = JSON.stringify;

test("private mode: others' private notes reach no other person by any path until revealed", async () => {
  const board = await create("Retro");
  const a = await browser(board, mara),
    b = await browser(board, ben);
  const frame = a.add({ type: "frame", x: 0, y: 0, w: 800, h: 600, z: -1, text: "Ideen" });
  a.add({ type: "sticky", x: 900, y: 0, w: 100, h: 100, z: 1, text: "Agenda" });
  await a.sync();
  await b.sync();

  // Viewers cannot start it; editors can, once.
  await fails(async () => await facilitate(vera, board, { action: "private.start" }), 403);
  await fails(async () => await facilitate(ben, board, { action: "private.start", frame: "keiner" }), 400);
  const { id: session } = sessionResult.parse(await facilitate(mara, board, { action: "private.start", frame }));
  await fails(async () => await facilitate(ben, board, { action: "private.start" }), 409);
  assert.equal((await facilitationState(ben, board)).private?.frame, frame);

  // Ben brainstorms in the frame.
  b.joinPrivate(session);
  const idea = b.add({ type: "sticky", x: 100, y: 100, w: 100, h: 100, z: 2, text: SECRET });
  b.items.get(idea)!.set("text", `${SECRET}!`);
  await b.sync();
  const answer = privateResult.parse(await b.privateSync());
  assert.equal(answer.revealed, false);
  assert.ok(answer.state, "his own private notes come back for his other tabs");
  // A client that sends everything with the normal sync: stripped.
  await command(ben, {
    action: "whiteboard.sync",
    pageId: board,
    generation: (await boardData(ben, board)).generation,
    update: b64(Y.encodeStateAsUpdate(b.doc)),
  });

  // Mara: a count, nothing else.
  const seen = await facilitationState(mara, board);
  assert.equal(seen.private?.others, 1);
  assert.equal(seen.private?.mine, 0);
  assert.doesNotMatch(raw(seen), /Kündigung/);
  assert.equal((await facilitationState(ben, board)).private?.mine, 1);
  await a.sync();
  assert.equal(a.items.has(idea), false);
  assert.doesNotMatch(raw(a.doc.getMap("items").toJSON()), /Kündigung/);
  assert.doesNotMatch(Buffer.from(Y.encodeStateAsUpdate(a.doc)).toString("latin1"), /Kündigung/);
  // Page API, search, snapshot items, Markdown/SVG export, stored board and history.
  assert.doesNotMatch(raw(await pageData(mara, board)), /Kündigung/);
  assert.ok(!(await searchWorkspace(mara, wid, "Kündigungswelle")).some((r) => r.id === board));
  assert.doesNotMatch(raw(await whiteboardSnapshotItems((await one<never>("SELECT * FROM pages WHERE id=?", board))!)), /Kündigung/);
  const files = await readExportZip((await exportMarkdown(mara, { pageId: board, format: "zip", includeSubpages: true })).bytes);
  for (const [name, bytes] of files) assert.doesNotMatch(bytes.toString("utf8"), /Kündigung/, name);
  for (const table of ["whiteboards", "documents", "snapshots"])
    for (const row of await all(`SELECT * FROM ${table} WHERE page_id=?`, board))
      for (const value of Object.values(row)) assert.doesNotMatch(Buffer.from(value instanceof Uint8Array ? value : String(value ?? "")).toString("latin1"), /Kündigung/, table);

  // Nobody else may write or read under Ben's private writer.
  await fails(async () => await facilitate(mara, board, { action: "private.sync", session, client: answer.clients[0] }), 409);
  const foreign = new Y.Doc();
  foreign.clientID = answer.clients[0];
  foreign.getMap("items").set("x", new Y.Map());
  const maraClient = newClientId(a.doc);
  await fails(async () => await facilitate(mara, board, { action: "private.sync", session, client: maraClient, update: b64(Y.encodeStateAsUpdate(foreign)) }), 403);
  // A shared change built on Ben's private note is refused, not stored.
  const piggy = new Y.Doc();
  Y.applyUpdate(piggy, Y.encodeStateAsUpdate(b.doc));
  const before = Y.encodeStateVector(piggy);
  piggy.getMap<Y.Map<unknown>>("items").get(idea)!.set("text", "Huckepack");
  const { generation } = await boardData(ben, board);
  await fails(
    async () =>
      await command(ben, {
        action: "whiteboard.sync",
        pageId: board,
        generation,
        update: b64(Y.encodeStateAsUpdate(piggy, before)),
      }),
    409,
  );

  // Reveal: everybody gets it, the search too; a viewer cannot reveal.
  await fails(async () => await facilitate(vera, board, { action: "private.reveal", session }), 403);
  assert.deepEqual(await facilitate(mara, board, { action: "private.reveal", session }), { count: 1 });
  await a.sync();
  assert.equal(a.items.get(idea)?.get("text"), `${SECRET}!`);
  assert.ok((await searchWorkspace(mara, wid, "Kündigungswelle")).some((r) => r.id === board));
  const after = await facilitationState(mara, board);
  assert.equal(after.private, null);
  assert.equal(after.revealed?.count, 1);
  // A tab that was offline sends its last private change late: it lands on the board.
  b.items.get(idea)!.set("fill", "#ffc9c9");
  await b.privateSync();
  b.leavePrivate();
  await a.sync();
  assert.equal(a.items.get(idea)?.get("fill"), "#ffc9c9");
  // A new writer cannot join a finished session.
  await fails(async () => await facilitate(ben, board, { action: "private.sync", session, client: newClientId(b.doc) }), 409);
});

test("private mode: reloads get their own notes back, the facilitator leaving changes nothing", async () => {
  const board = await create("Brainstorming");
  const { id: session } = sessionResult.parse(await facilitate(ben, board, { action: "private.start" }));
  const first = await browser(board, mara);
  first.joinPrivate(session);
  const note = first.add({ type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text: "Meins" });
  await first.privateSync();
  // Mara reloads: a new tab with a new writer gets her notes back.
  const second = await browser(board, mara);
  assert.equal(second.items.has(note), false);
  second.joinPrivate(session);
  const back = privateResult.parse(await second.privateSync());
  assert.equal(back.clients.length, 2);
  Y.applyUpdate(second.doc, Buffer.from(back.state, "base64"));
  assert.equal(second.items.get(note)?.get("text"), "Meins");
  // Ben, who started it and left, still only sees the count.
  assert.equal((await facilitationState(ben, board)).private?.others, 1);
  assert.equal((await facilitationState(vera, board)).private?.others, 1);
  await facilitate(ben, board, { action: "private.reveal", session });
  assert.equal((await whiteboardSnapshotItems((await one<never>("SELECT * FROM pages WHERE id=?", board))!)).find((i) => i.id === note)?.text, "Meins");
});

test("planning poker: cards stay hidden until the reveal, the result goes onto the record", async () => {
  const board = await create("Sprint");
  const db = await create("Backlog", "database");
  const current = await database(db);
  await command(mara, {
    action: "database.update",
    pageId: db,
    version: current.version,
    views: current.views,
    fields: [...current.fields, { id: "pts", name: "Story Points", type: "number" }, { id: "size", name: "Größe", type: "select", options: ["S", "M", "L"] }],
  });
  const row = createdResult(await command(mara, { action: "row.create", pageId: db, cells: {} }));
  const a = await browser(board, mara);
  const sticky = a.add({ type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text: "Login" });
  const card = a.add({ type: "card", x: 200, y: 0, w: 200, h: 100, z: 2, pageId: db, rowId: row.id });
  const ineligibleItemId = a.add({ type: "shape", x: 400, y: 0, w: 100, h: 100, z: 3 });
  await a.sync();

  await fails(async () => await facilitate(mara, board, { action: "estimate.start", items: [ineligibleItemId], deck: { kind: "fibonacci", values: ["1", "2"] } }), 400);
  await fails(async () => await facilitate(mara, board, { action: "estimate.start", items: [sticky], deck: { kind: "custom", values: ["1"] } }), 400);
  const started = z.object({ items: z.array(z.string()), round: z.string() }).parse(await facilitate(mara, board, { action: "estimate.start", items: [ineligibleItemId, sticky, card], deck: { kind: "fibonacci", values: ["1", "2", "3", "5", "8", "13", "21", "?", "☕"] } }));
  assert.deepEqual(started.items, [sticky, card]);
  const round = started.round;
  await fails(async () => await facilitate(vera, board, { action: "estimate.vote", round, value: "3" }), 403);
  await fails(async () => await facilitate(ben, board, { action: "estimate.vote", round, value: "4" }), 400);
  await facilitate(mara, board, { action: "estimate.vote", round, value: "5" });
  await facilitate(ben, board, { action: "estimate.vote", round, value: "8" });
  await facilitate(ben, board, { action: "estimate.vote", round, value: "13" });
  // Before the reveal: who voted, the own card – nobody else's.
  const forBen = (await facilitationState(ben, board)).estimation!;
  assert.equal(forBen.mine, "13");
  assert.deepEqual(forBen.votes.map((v) => v.name).sort(), ["Ben", "Mara"]);
  assert.ok(forBen.votes.every((v) => !("value" in v)));
  assert.equal(forBen.stats, null);
  const forVera = (await facilitationState(vera, board)).estimation!;
  assert.equal(forVera.mine, null);
  assert.doesNotMatch(raw(forVera.votes), /value|"5"|"13"/);
  await fails(async () => await facilitate(ben, board, { action: "estimate.reveal", round: crypto.randomUUID() }), 409);
  await facilitate(ben, board, { action: "estimate.reveal", round });
  const open = (await facilitationState(vera, board)).estimation!;
  assert.deepEqual(open.votes.map((v) => v.value).sort(), ["13", "5"]);
  assert.equal(open.stats?.average, 9);
  assert.equal(open.stats?.consensus, false);
  await fails(async () => await facilitate(mara, board, { action: "estimate.vote", round, value: "3" }), 409);
  await facilitate(mara, board, { action: "estimate.result", item: sticky, value: "8" });
  // Next item: a new round without votes.
  await facilitate(mara, board, { action: "estimate.next", round });
  const next = (await facilitationState(mara, board)).estimation!;
  assert.equal(next.index, 1);
  assert.equal(next.votes.length, 0);
  assert.equal(next.results[sticky], "8");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM whiteboard_estimate_votes WHERE page_id=?", board))?.n, 0);
  // Into the record: a number property; a value missing from a select is refused; viewers cannot.
  const record = { pageId: db, rowId: row.id, fieldId: "pts" };
  await fails(async () => await facilitate(vera, board, { action: "estimate.result", item: card, value: "5", record }), 403);
  await fails(async () => await facilitate(mara, board, { action: "estimate.result", item: card, value: "5", record: { ...record, fieldId: "size" } }), 400);
  await fails(async () => await facilitate(mara, board, { action: "estimate.result", item: card, value: "?", record }), 400);
  await fails(async () => await facilitate(mara, board, { action: "estimate.result", item: card, value: "5", record: { ...record, rowId: crypto.randomUUID() } }), 400);
  await facilitate(mara, board, { action: "estimate.result", item: card, value: "5", record });
  assert.equal(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", row.id))!.cells).pts, 5);
  // Again, then done.
  await facilitate(ben, board, { action: "estimate.revote", round: next.round });
  assert.notEqual((await facilitationState(ben, board)).estimation!.round, next.round);
  await facilitate(ben, board, { action: "estimate.end" });
  assert.equal((await facilitationState(ben, board)).estimation, null);
});

test("Alle zu mir holen: everyone else gets one jump, late joiners see it a minute, nothing else", async () => {
  const board = await create("Workshop");
  const got = new Map<string, string[]>();
  const listen = (who: Identity) => watchBoard(board, who.id, (event) => got.set(who.id, [...(got.get(who.id) || []), event]));
  const stops = [listen(mara), listen(ben)];
  await fails(async () => await facilitate(vera, board, { action: "gather", view: { x: 0, y: 0, w: 800, h: 600 } }), 403);
  await fails(async () => await facilitate(mara, board, { action: "gather", view: { x: 0, y: 0, w: 0, h: 600 } }), 400);
  await fails(async () => await facilitate(mara, board, { action: "gather", view: { x: Infinity, y: 0, w: 10, h: 10 } }), 400);
  const gather = z.object({ id: z.string(), name: z.string() }).parse(await facilitate(mara, board, { action: "gather", view: { x: 100, y: 50, w: 1200, h: 800 } }));
  const events = (who: Identity) => (got.get(who.id) || []).map((e) => JSON.parse(e.replace(/^data: /, ""))).filter((e) => e.type === "gather");
  assert.deepEqual(events(ben).map((e) => [e.id, e.name, e.view.w]), [[gather.id, "Mara", 1200]]);
  assert.equal(events(mara).length, 0, "not to the one who gathers");
  assert.equal((await facilitationState(vera, board)).gather?.id, gather.id);
  stops.forEach((stop) => stop());
});

// Overlaps on PostgreSQL (READ COMMITTED): a third transaction holds a row
// lock, the two writers start one after the other and wait behind it, then
// it commits – the writers run in that order. SQLite has one writer.
const { transaction } = await import("../modules/platform/db");
const { onPostgres } = await import("./helpers/backend");
const pgOnly = !onPostgres && "PostgreSQL only: SQLite has one writer at a time";
// The lock observer has a connection of its own: the blocker and the writers
// may hold every connection of the pool.
let observer: import("pg").Client | undefined;
async function observe() {
  if (!observer) {
    const { default: pg } = await import("pg");
    observer = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
    await observer.connect();
  }
  return observer;
}
after(async () => await observer?.end());
// Backends waiting, directly or through others, for the blocker's locks.
async function waitingBehind(blocker: number) {
  const { rows } = await (
    await observe()
  ).query<{ pid: number; by: number[] }>("SELECT pid, pg_blocking_pids(pid) AS by FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0");
  const behind = new Set([blocker]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of rows) {
      if (!behind.has(row.pid) && row.by.some((pid) => behind.has(pid))) {
        behind.add(row.pid);
        grew = true;
      }
    }
  }
  return behind.size - 1;
}
async function untilWaiting(blocker: number, n: number) {
  const deadline = Date.now() + 5000;
  const ready = await new Promise<boolean>((resolve, reject) => {
    function check() {
      if (Date.now() >= deadline) return resolve(false);
      waitingBehind(blocker).then((count) => {
        if (count >= n) resolve(true);
        else setTimeout(check, 10);
      }, reject);
    }
    check();
  });
  if (!ready) assert.fail(`${n} transactions should wait behind the blocker within 5 s`);
}
type BeforeCommit = () => ReturnType<typeof run>;
// Holds `lockSql` in a transaction until released; `beforeCommit` runs in it
// just before it commits.
async function blocker(lockSql: string, ...params: string[]) {
  let release!: (beforeCommit?: BeforeCommit) => void;
  const gate = new Promise<BeforeCommit | undefined>((resolve) => (release = resolve));
  let pid!: (value: number) => void;
  const started = new Promise<number>((resolve) => (pid = resolve));
  const done = transaction(async () => {
    await one(lockSql, ...params);
    pid((await one<{ pid: number }>("SELECT pg_backend_pid() AS pid"))!.pid);
    await (await gate)?.();
  });
  return { pid: await started, release: async (beforeCommit?: BeforeCommit) => (release(beforeCommit), await done) };
}
// Starts each writer once the ones before wait behind the blocker, then
// releases it – also when a writer never waits, so nothing hangs.
async function overlap<Result>(lock: Awaited<ReturnType<typeof blocker>>, writers: (() => Promise<Result>)[], beforeCommit?: BeforeCommit) {
  const running: Promise<Result>[] = [];
  const settled: Promise<PromiseSettledResult<Result>[]>[] = [];
  try {
    for (const writer of writers) {
      const write = writer();
      // Handled at once: a writer may fail while the blocker commits.
      settled.push(Promise.allSettled([write]));
      running.push(write);
      await untilWaiting(lock.pid, running.length);
    }
  } finally {
    await lock.release(beforeCommit);
    await Promise.all(settled);
  }
  return await Promise.all(running);
}
const boardRow = async (pageId: string) => (await one<never>("SELECT * FROM pages WHERE id=?", pageId))!;

test("a reveal and a normal save at the same time: both changes stay on the board", { skip: pgOnly }, async () => {
  const board = await create("Gleichzeitig aufdecken");
  const { id: session } = sessionResult.parse(await facilitate(ben, board, { action: "private.start" }));
  const tab = await browser(board, mara);
  tab.joinPrivate(session);
  const secret = tab.add({ type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text: "Privat" });
  await tab.privateSync();
  const open = await browser(board, ben);
  const visible = open.add({ type: "sticky", x: 200, y: 0, w: 100, h: 100, z: 2, text: "Öffentlich" });
  const lock = await blocker("SELECT page_id FROM whiteboards WHERE page_id=? FOR UPDATE", board);
  await overlap(lock, [() => open.sync(), () => facilitate(ben, board, { action: "private.reveal", session })]);
  const texts = new Map((await whiteboardSnapshotItems(await boardRow(board))).map((item) => [item.id, item.text]));
  assert.equal(texts.get(visible), "Öffentlich", "the normal save");
  assert.equal(texts.get(secret), "Privat", "the revealed note");
});

test("two tabs of one person sync private notes at the same time: both notes are kept", { skip: pgOnly }, async () => {
  const board = await create("Zwei Tabs");
  const { id: session } = sessionResult.parse(await facilitate(ben, board, { action: "private.start" }));
  const first = await browser(board, mara),
    second = await browser(board, mara);
  first.joinPrivate(session);
  second.joinPrivate(session);
  await first.privateSync();
  await second.privateSync();
  const one1 = first.add({ type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text: "Tab eins" });
  const two = second.add({ type: "sticky", x: 200, y: 0, w: 100, h: 100, z: 2, text: "Tab zwei" });
  const lock = await blocker("SELECT session_id FROM whiteboard_private_parts WHERE session_id=? AND user_id=? FOR UPDATE", session, mara.id);
  await overlap(lock, [() => first.privateSync(), () => second.privateSync()]);
  await facilitate(ben, board, { action: "private.reveal", session });
  const texts = new Map((await whiteboardSnapshotItems(await boardRow(board))).map((item) => [item.id, item.text]));
  assert.equal(texts.get(one1), "Tab eins");
  assert.equal(texts.get(two), "Tab zwei");
});

test("an account merge moves the private part while a sync waits for it: the sync is refused, not acknowledged", { skip: pgOnly }, async () => {
  const board = await create("Zusammenführen");
  const { id: session } = sessionResult.parse(await facilitate(ben, board, { action: "private.start" }));
  const tab = await browser(board, mara);
  tab.joinPrivate(session);
  tab.add({ type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text: "Schon da" });
  await tab.privateSync();
  tab.add({ type: "sticky", x: 200, y: 0, w: 100, h: 100, z: 2, text: "Beim Zusammenführen" });
  // The merge (modules/auth/account-merge.ts) moves the part to the kept account.
  const lock = await blocker("SELECT session_id FROM whiteboard_private_parts WHERE session_id=? AND user_id=? FOR UPDATE", session, mara.id);
  await assert.rejects(
    overlap(lock, [() => tab.privateSync()], () => run("UPDATE whiteboard_private_parts SET user_id=? WHERE session_id=? AND user_id=?", vera.id, session, mara.id)),
    (e: { status?: number }) => e.status === 409,
  );
});

test("a private sync while the reveal runs: the note reaches the board", { skip: pgOnly }, async () => {
  const board = await create("Aufdecken beim Tippen");
  const { id: session } = sessionResult.parse(await facilitate(ben, board, { action: "private.start" }));
  const tab = await browser(board, mara);
  tab.joinPrivate(session);
  await tab.privateSync();
  const late = tab.add({ type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text: "Kurz vorher" });
  const lock = await blocker("SELECT session_id FROM whiteboard_private_parts WHERE session_id=? AND user_id=? FOR UPDATE", session, mara.id);
  await overlap(lock, [() => tab.privateSync(), () => facilitate(ben, board, { action: "private.reveal", session })]);
  const texts = new Map((await whiteboardSnapshotItems(await boardRow(board))).map((item) => [item.id, item.text]));
  assert.equal(texts.get(late), "Kurz vorher");
});
