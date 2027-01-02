// An import that breaks off (#2081): what is sent again, by itself or by the
// person in the same tab, is one import for the server, and what was answered
// is not sent again (importRun, sendOnce, postOnce in lib/upload-retry.ts with
// the keys of lib/idempotency.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { importInBatches } from "../lib/import-batches";
import { chooseTarget, importIdentity, proposeMapping, type TicketImportChoice } from "../lib/import-mapping";
import { IDEMPOTENCY_HEADER, idempotencyKeyOf } from "../lib/idempotency-key";
import { deletedAmong, forgetImport, importBegun, recordsDeleted, rowsImport } from "../lib/unfinished-imports";
import { RETRIES, brokeOff, importRun, postOnce, sendOnce } from "../lib/upload-retry";
import type { Field } from "../lib/types";

const lost = () => new TypeError("Failed to fetch");
const wait = async () => {};
// What the app throws while the device is offline (components/ui.tsx).
const offline = () => Object.assign(new Error("Offline"), { name: "OfflineNotice" });
type Batch = { rows: Record<string, unknown>[] };

// A server that applies each key once; `problems` per request: the request
// never arrives, its answer is lost, or a gateway answers in between.
function server(problems: ("request" | "answer" | "gateway" | "offline" | "refused" | null)[] = []) {
  const stored = new Map<string, { imported: number }>();
  const rows: unknown[] = [];
  return {
    rows,
    problems,
    receive: async (body: Batch) => {
      const problem = problems.shift();
      if (problem === "request") throw lost();
      if (problem === "offline") throw offline();
      if (problem === "refused") throw Object.assign(new Error("Nein."), { status: 400, transient: false });
      const key = idempotencyKeyOf(body)!;
      assert.match(key, /^[\w-]{8,}$/);
      if (!stored.has(key)) {
        rows.push(...body.rows);
        stored.set(key, { imported: body.rows.length });
      }
      if (problem === "answer") throw lost();
      if (problem === "gateway") throw Object.assign(new Error("Bad gateway"), { status: 502, transient: true });
      return stored.get(key)!;
    },
  };
}
const records = Array.from({ length: 5 }, (_, i) => ({ title: `Zeile ${i + 1}` }));
async function importInto(to: ReturnType<typeof server>, scope: string, signal?: AbortSignal, pause: (ms: number) => Promise<void> = wait) {
  const run = importRun(scope);
  const outcome = await importInBatches({ records, rows: 2, signal, send: async (batch, onWait) => {
    let earlier = false;
    const answer = await run.send({ action: "rows.import", ...batch }, to.receive, { signal, wait: pause, onWait, onKnown: () => (earlier = true) });
    return { ...answer, earlier };
  } });
  run.end(!outcome.failed && !outcome.cancelled);
  return outcome;
}
const gone = (problem: "request" | "answer" | "offline") => Array.from({ length: RETRIES + 1 }, () => problem);

test("a batch whose answer got lost is sent again and added once", async () => {
  const to = server([null, "answer", "gateway", null, "request", null]);
  const outcome = await importInto(to, "a");
  assert.equal(outcome.imported, 5);
  assert.equal(outcome.failed, undefined);
  assert.deepEqual(to.rows, records);
});

test("the same import started again after its answer stayed away is no second one; a later one is", async () => {
  const to = server(gone("answer"));
  const first = await importInto(to, "b");
  assert.equal(first.imported, 0);
  assert.deepEqual(first.failed, { from: 1, to: 2, message: "Failed to fetch" });
  assert.equal(to.rows.length, 2);
  assert.equal((await importInto(to, "b")).imported, 5);
  assert.deepEqual(to.rows, records);
  // Answered: the same file once more is meant.
  await importInto(to, "b");
  assert.equal(to.rows.length, 10);
});

test("an import that breaks off after some batches goes on with the rest, and a complete one starts anew", async () => {
  for (const problem of ["request", "answer", "refused"] as const) {
    const scope = `broken ${problem}`;
    const to = server([null, null, ...(problem === "refused" ? [problem] : gone(problem))]);
    const first = await importInto(to, scope);
    assert.equal(first.imported, 4);
    assert.deepEqual(first.failed && [first.failed.from, first.failed.to], [5, 5]);
    // All of them are imported, the last one alone was missing and is new.
    const second = await importInto(to, scope);
    assert.deepEqual([second.imported, second.earlier], [5, 4]);
    assert.deepEqual(to.rows, records, problem);
    await importInto(to, scope);
    assert.equal(to.rows.length, 10);
  }
});

test("offline as a batch starts: with a way to cancel it waits, without one it fails at once", async () => {
  const to = server([null, "offline", "offline", null, null]);
  const outcome = await importInto(to, "offline", new AbortController().signal);
  assert.equal(outcome.imported, 5);
  assert.deepEqual(to.rows, records);
  const other = server([null, "offline"]);
  assert.equal((await importInto(other, "offline, no cancel")).failed?.from, 3);
  assert.equal(other.problems.length, 0);
  await importInto(other, "offline, no cancel");
  assert.deepEqual(other.rows, records);
});

test("cancelled, an import goes on with the rest as well, and does not wait for an answer that never comes", async (t) => {
  const stop = new AbortController();
  const to = server();
  const first = await importInto({ ...to, receive: async (body) => (to.rows.length ? (stop.abort(), lostAfter(to, body)) : to.receive(body)) }, "cancelled", stop.signal);
  assert.equal(first.cancelled, true);
  assert.equal(first.imported, 2);
  await importInto(to, "cancelled");
  assert.deepEqual(to.rows, records);

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const never = new AbortController();
  const run = importRun("never").send({ action: "x" }, () => new Promise<void>(() => {}), { signal: never.signal });
  never.abort();
  t.mock.timers.tick(5000);
  await assert.rejects(run, { name: "AbortError" });
});

test("cancelled while the server is still at a batch: its records are named, and its late answer is heard", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = new AbortController();
  const to = server();
  let answer = () => {};
  const slow = async (body: Batch) => {
    if (to.rows.length) await new Promise<void>((done) => (answer = done));
    return to.receive(body);
  };
  const started = importInto({ ...to, receive: slow }, "slow", stop.signal);
  while (!to.rows.length) await Promise.resolve();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  stop.abort();
  t.mock.timers.tick(5000);
  const outcome = await started;
  assert.deepEqual([outcome.cancelled, outcome.imported, outcome.open?.from, outcome.open?.to], [true, 2, 3, 4]);
  answer();
  await outcome.open!.late;
  assert.equal(to.rows.length, 4);
  t.mock.timers.reset();
  const rest = await importInto(to, "slow");
  assert.deepEqual([rest.imported, rest.earlier], [5, 4]);
  assert.deepEqual(to.rows, records);

  // While it only waits for its next try, nothing is under way.
  const other = new AbortController();
  const waiting = await importInto(server(["request"]), "not under way", other.signal, async () => other.abort());
  assert.deepEqual([waiting.cancelled, waiting.open], [true, undefined]);

  // Only the gateway gave up, or the server says itself that it is at it.
  for (const refusal of [{ status: 504, transient: true }, { status: 409, data: { code: "idempotency_in_progress" } }]) {
    const slow = new AbortController();
    const receive = async () => Promise.reject(Object.assign(new Error("No answer"), refusal));
    const busy = await importInto({ ...server(), receive }, "gave up", slow.signal, async () => slow.abort());
    assert.deepEqual([busy.cancelled, busy.open?.from, busy.open?.to], [true, 1, 2]);
  }
});
// It is in, and its answer is lost.
const lostAfter = async (to: ReturnType<typeof server>, body: Batch) => {
  await to.receive(body);
  throw lost();
};

test("nothing is forgotten when records are deleted: the person is asked how the import goes on", async () => {
  const scope = rowsImport("page-1", "file");
  const to = server([null, null, ...gone("request")]);
  assert.equal(importBegun(scope), false);
  await importInto(to, scope);
  assert.equal(importBegun(scope), true);
  // Some other records: the rest alone is still right.
  recordsDeleted({ action: "rows.bulk", operation: "delete", pageId: "page-1" });
  assert.equal(importBegun(scope), true);
  await importInto(to, scope);
  assert.deepEqual(to.rows, records);
  // Complete: not asked any more, and everything comes again.
  assert.equal(importBegun(scope), false);

  // Nothing known to be in: asked only once records were deleted there.
  const lostFirst = server(gone("answer"));
  await importInto(lostFirst, scope);
  for (const command of [{ action: "row.delete", pageId: "page-2" }, { action: "row.update", pageId: "page-1" }, { action: "rows.bulk", operation: "set", pageId: "page-1" }]) recordsDeleted(command);
  assert.equal(importBegun(scope), false);
  // One at a time as well.
  recordsDeleted({ action: "row.delete", pageId: "page-1" });
  assert.equal(importBegun(scope), true);
  // "Everything again".
  forgetImport(scope);
  lostFirst.rows.length = 0;
  await importInto(lostFirst, scope);
  assert.deepEqual(lostFirst.rows, records);
});

test("a page that is gone is made anew, also when only the answer to its import got lost", async () => {
  let made = 0;
  const send = async () => ({ id: ++made });
  const answers = [];
  for (const still of [() => true, () => true, () => false]) answers.push((await importRun("page").send({ action: "page.import" }, send, { still })).id);
  assert.deepEqual(answers, [1, 1, 2]);

  // The server repeats its answer to a key, whatever became of the page.
  const pages: { id: string; deleted_at?: string }[] = [];
  const stored = new Map<string, { id: string }>();
  let away = true;
  const create = async (body: object) => {
    const key = idempotencyKeyOf(body)!;
    if (!stored.has(key)) {
      pages.push({ id: `p${pages.length + 1}` });
      stored.set(key, { id: pages.at(-1)!.id });
    }
    if (away) throw lost();
    return stored.get(key)!;
  };
  const deleted = (page: { id: string }) => deletedAmong(pages)(page.id);
  const again = () => importRun("lost page").send({ action: "page.import" }, create, { wait, still: () => false, gone: deleted });
  await assert.rejects(again(), TypeError);
  away = false;
  // Not loaded yet is not deleted: no second one.
  assert.equal((await again()).id, "p1");
  const once = () => sendOnce("lost database", { action: "page.create" }, create, { wait, gone: deleted });
  away = true;
  await assert.rejects(once(), TypeError);
  away = false;
  pages[1].deleted_at = "2026-12-01";
  assert.equal((await once()).id, "p3");

  const keys: string[] = [];
  let answer: (() => Response) | null = null;
  const post = (async (_url: string, init: RequestInit) => {
    keys.push((init.headers as Record<string, string>)[IDEMPOTENCY_HEADER]);
    if (!answer) throw lost();
    return keys.at(-1) === keys[0] ? answer() : Response.json({ id: "p9" });
  }) as unknown as typeof fetch;
  const upload = () => postOnce("/b", "{}", { post, wait, gone: (page) => deletedAmong(pages)(page.id) });
  await assert.rejects(upload(), TypeError);
  answer = () => Response.json({ id: "p2" });
  assert.equal((await (await upload()).json()).id, "p9");
});

test("worth importing again: no answer, a failing server or a refusal for now, not a refused file", () => {
  for (const error of [lost(), offline(), { status: 500 }, { status: 502, transient: true }, { status: 401 }, { status: 429 }]) assert.equal(brokeOff(error), true);
  for (const error of [{ status: 400 }, { status: 413 }, new Error("unreadable")]) assert.equal(brokeOff(error), false);
});

test("the same content twice in one import is meant twice", async () => {
  const to = server();
  const run = importRun("twice");
  for (let i = 0; i < 2; i++) await run.send({ rows: [{ title: "a" }] }, to.receive, { wait });
  assert.equal(to.rows.length, 2);
});

test("the same file is the same import, also once its first try made the new properties", async () => {
  const title = { id: "title", name: "Name", type: "text" as const };
  const data = { columns: ["Name", "Menge", "Farbe"], rows: [{ Name: "Reis", Menge: "2", Farbe: "weiß" }] };
  const identity = (given: typeof data, fields: Parameters<typeof proposeMapping>[1], choice: unknown = null) => importIdentity(proposeMapping(given, fields, true), given, fields, choice);
  const first = await identity(data, [title]);
  const made = [title, { id: "a", name: "Menge", type: "number" as const }, { id: "b", name: "Farbe", type: "text" as const }];
  assert.equal(await identity(data, made), first);
  // Another file, a column somewhere else, another choice: another import.
  assert.notEqual(await identity({ ...data, rows: [...data.rows, ...data.rows] }, made), first);
  assert.notEqual(await identity(data, made, [{ fieldId: "a" }]), first);
  assert.notEqual(await importIdentity(chooseTarget(proposeMapping(data, made, true), 2, { kind: "skip" }), data, made, null), first);
});

test("another type for a new property, or another choice for the ticket numbers, is another import", async () => {
  const title = { id: "title", name: "Name", type: "text" as const };
  const data = { columns: ["Name", "Menge", "Nr"], rows: [{ Name: "Reis", Menge: "ca. 2", Nr: "PRJ-7" }] };
  const identity = (type: "number" | "text", ticket: TicketImportChoice, fields: Field[] = [title]) => {
    const places = chooseTarget(proposeMapping(data, fields, true), 2, { kind: "ticket" });
    return importIdentity(fields.length > 1 ? places : chooseTarget(places, 1, { kind: "new", type }), data, fields, null, ticket);
  };
  const chosen = { copyName: "Nr (alt)", prefix: "PRJ" };
  const first = await identity("number", chosen);
  assert.notEqual(await identity("text", chosen), first);
  assert.notEqual(await identity("number", { prefix: "PRJ" }), first);
  assert.notEqual(await identity("number", { copyName: "Nr (alt)" }), first);
  // The first try made the properties: the prefix is no choice any more.
  const made: Field[] = [title, { id: "a", name: "Menge", type: "number" }, { id: "b", name: "Nr", type: "id", prefix: "PRJ" }, { id: "c", name: "Nr (alt)", type: "text" }];
  assert.equal(await identity("number", { copyName: "Nr (alt)" }, made), first);
});

test("a refused batch is not sent again", async () => {
  let calls = 0;
  await assert.rejects(
    sendOnce("c", { action: "rows.import" }, async () => {
      calls++;
      throw Object.assign(new Error("Nein."), { status: 400, transient: false });
    }, { wait }),
    /Nein/,
  );
  assert.equal(calls, 1);
});

test("cancelled while a batch waits for its next try: cancelled, not failed", async () => {
  const stop = new AbortController();
  const to = server([null, "request"]);
  const outcome = await importInto(to, "d", stop.signal, async () => stop.abort());
  assert.equal(outcome.cancelled, true);
  assert.equal(outcome.failed, undefined);
  assert.equal(outcome.imported, 2);
});

test("a file for the server: the same key until it is answered, another one for another file", async () => {
  const keys: string[] = [];
  const answers: (Response | Error)[] = [];
  const post = (async (_url: string, init: RequestInit) => {
    keys.push((init.headers as Record<string, string>)[IDEMPOTENCY_HEADER]);
    const answer = answers.shift() ?? Response.json({ id: "x" });
    if (answer instanceof Error) throw answer;
    return answer;
  }) as unknown as typeof fetch;
  const form = (text: string) => {
    const body = new FormData();
    body.set("spaceId", "s");
    body.set("file", new File([text], "Liste.csv", { lastModified: 1 }));
    return body;
  };
  answers.push(lost(), new Response("", { status: 504 }));
  assert.equal((await postOnce("/a", form("1,2"), { post, wait })).ok, true);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 1);
  // Every try lost, then pressed again by the person.
  keys.length = 0;
  answers.push(...Array.from({ length: RETRIES + 1 }, lost));
  await assert.rejects(postOnce("/a", form("1,2"), { post, wait }), TypeError);
  await postOnce("/a", form("1,2"), { post, wait });
  assert.equal(keys.length, RETRIES + 2);
  assert.equal(new Set(keys).size, 1);
  await postOnce("/a", form("1,2,3"), { post, wait });
  assert.notEqual(keys.at(-1), keys[0]);
});
