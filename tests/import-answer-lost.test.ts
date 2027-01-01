// An import whose answer got lost (#2081): sent again by itself, or by the
// person in the same tab, it is one import for the server (sendOnce,
// postOnce in lib/upload-retry.ts with the keys of lib/idempotency.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { importInBatches } from "../lib/import-batches";
import { IDEMPOTENCY_HEADER, idempotencyKeyOf } from "../lib/idempotency-key";
import { RETRIES, postOnce, sendOnce } from "../lib/upload-retry";

const lost = () => new TypeError("Failed to fetch");
const wait = async () => {};
type Batch = { rows: Record<string, unknown>[] };

// A server that applies each key once; `problems` per request: the request
// never arrives, its answer is lost, or a gateway answers in between.
function server(problems: ("request" | "answer" | "gateway" | null)[] = []) {
  const stored = new Map<string, { imported: number }>();
  const rows: unknown[] = [];
  return {
    rows,
    problems,
    receive: async (body: Batch) => {
      const problem = problems.shift();
      if (problem === "request") throw lost();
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
const importInto = (to: ReturnType<typeof server>, scope: string, signal?: AbortSignal, pause: (ms: number) => Promise<void> = wait) =>
  importInBatches({ records, rows: 2, signal, send: (batch) => sendOnce(scope, { action: "rows.import", ...batch }, to.receive, { signal, wait: pause }) });

test("a batch whose answer got lost is sent again and added once", async () => {
  const to = server([null, "answer", "gateway", null, "request", null]);
  const outcome = await importInto(to, "a");
  assert.equal(outcome.imported, 5);
  assert.equal(outcome.failed, undefined);
  assert.deepEqual(to.rows, records);
});

test("the same import started again after its answer stayed away is no second one; a later one is", async () => {
  const to = server(Array.from({ length: RETRIES + 1 }, () => "answer" as const));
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
