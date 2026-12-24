// The upload page of a link to collect files (#1661) in the browser: a file
// in parts with its progress, tried again when the line drops, given up and
// cancelled so its place is free again (modules/collect/collect-queue.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { collectApi, CollectError, sendFile, type SendPart } from "../modules/collect/collect-queue";

const file = new File(["0123456789"], "a.txt", { type: "text/plain" });
function setup(answers: (method: string, path: string) => Response | Error = () => Response.json({ id: "f1", partSize: 4, name: "a.txt", size: 10 })) {
  const calls: string[] = [];
  const api = collectApi("t", {
    visit: () => "v.s",
    fetch: (async (url: string, init: RequestInit) => {
      init.signal?.throwIfAborted();
      const path = String(url).replace("/api/collect/t/", "");
      calls.push(`${init.method} ${path} ${(init.headers as Record<string, string>)["x-collect-visit"]}`);
      const answer = answers(init.method!, path);
      if (answer instanceof Error) throw answer;
      return answer;
    }) as typeof fetch,
  });
  return { api, calls };
}
const parts = (fail: (n: number) => Error | null = () => null) => {
  const sent: string[] = [];
  let n = 0;
  const part: SendPart = async (url, _headers, blob, progress) => {
    const error = fail(++n);
    if (error) throw error;
    progress(blob.size);
    sent.push(`${new URL(url, "http://x").searchParams.get("offset")}:${await blob.text()}`);
  };
  return { part, sent };
};
const run = (api: ReturnType<typeof setup>["api"], part: SendPart, signal = new AbortController().signal) => {
  const seen: number[] = [];
  return { seen, done: sendFile(api, file, { signal, part, progress: (b) => seen.push(b), wait: async () => {} }) };
};

test("in parts, in order, with progress", async () => {
  const { api, calls } = setup();
  const { part, sent } = parts();
  const { seen, done } = run(api, part);
  assert.equal((await done).name, "a.txt");
  assert.deepEqual(sent, ["0:0123", "4:4567", "8:89"]);
  assert.deepEqual(seen, [4, 8, 10, 10]);
  assert.deepEqual(calls, ["POST files v.s", "POST files/f1 v.s"]);
});

test("a dropped line: the same part again, given up after five tries, the place given back", async () => {
  const { api } = setup();
  const once = parts((n) => (n === 2 ? new CollectError(0, "") : null));
  await run(api, once.part).done;
  assert.deepEqual(once.sent, ["0:0123", "4:4567", "8:89"]);
  const { api: down, calls } = setup();
  let tries = 0;
  await assert.rejects(run(down, async () => {
    tries++;
    throw new CollectError(0, "");
  }).done, { status: 0 });
  assert.equal(tries, 5);
  assert.equal(calls.at(-1), "DELETE files/f1 v.s");
});

test("a refusal is not tried again and keeps its sentence; without a line nothing is said", async () => {
  const refused = setup((method, path) => (path === "files/f1" && method === "POST" ? Response.json({ error: "Nein." }, { status: 415 }) : Response.json({ id: "f1", partSize: 100 })));
  await assert.rejects(run(refused.api, parts().part).done, { status: 415, message: "Nein." });
  assert.equal(refused.calls.filter((c) => c.startsWith("POST files/f1")).length, 1);
  const offline = setup(() => new TypeError("fetch failed"));
  await assert.rejects(run(offline.api, parts().part).done, { status: 0, message: "" });
});

test("cancelled: the rest is not sent", async () => {
  const { api, calls } = setup();
  const stop = new AbortController();
  const part: SendPart = async (_url, _headers, _blob, _progress, signal) => {
    stop.abort();
    signal.throwIfAborted();
  };
  await assert.rejects(run(api, part, stop.signal).done, { name: "AbortError" });
  assert.deepEqual(calls, ["POST files v.s", "DELETE files/f1 v.s"]);
});
