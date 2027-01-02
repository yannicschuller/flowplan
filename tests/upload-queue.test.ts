// Files of a chat message or a comment on their way up (lib/upload-queue.ts):
// one after the other, each with its share, a cancel that ends the request
// and leaves nothing behind, a refused one that stays with its reason and
// holds up nobody.
import { test } from "node:test";
import assert from "node:assert/strict";
import { underWay, uploadQueue, type QueuedUpload } from "../lib/upload-queue";
import { isCancelled, UploadCancelled, wholePercents, type Watch } from "../lib/progress-fetch";

const file = (name: string, size = 100) => new File([new Uint8Array(size)], name);
const turn = () => new Promise((done) => setTimeout(done, 1));

function setup() {
  const sent: { name: string; watch: Watch; answer: (id: string) => void; fail: (error: unknown) => void }[] = [];
  const stored: string[] = [];
  let items: QueuedUpload[] = [];
  let draws = 0;
  const queue = uploadQueue<string>({
    send: (f, watch) =>
      new Promise<string>((answer, fail) => {
        watch.signal.addEventListener("abort", () => fail(new UploadCancelled()), { once: true });
        sent.push({ name: f.name, watch, answer, fail });
      }),
    onStored: (id) => stored.push(id),
    onChange: (now) => ((items = now), draws++),
    explain: (error) => ({ text: (error as Error).message, again: (error as { again?: boolean }).again !== false }),
  });
  return { queue, sent, stored, items: () => items, draws: () => draws };
}

test("one after the other, with their shares; stored ones leave the list", async () => {
  const { queue, sent, stored, items } = setup();
  queue.add([file("a.mp4"), file("b.pdf")]);
  assert.deepEqual(items().map((i) => [i.name, i.state]), [["a.mp4", "uploading"], ["b.pdf", "waiting"]]);
  assert.equal(sent.length, 1);
  sent[0].watch.onProgress({ loaded: 50, total: 200 });
  assert.deepEqual([items()[0].loaded, items()[0].size], [50, 200]);
  sent[0].answer("1");
  await turn();
  assert.deepEqual(items().map((i) => [i.name, i.state]), [["b.pdf", "uploading"]]);
  sent[1].answer("2");
  await turn();
  assert.deepEqual(stored, ["1", "2"]);
  assert.deepEqual(items(), []);
});

test("a refused file stays with its reason, the others go on; sent again it arrives", async () => {
  const { queue, sent, stored, items } = setup();
  queue.add([file("gross.mov"), file("b.pdf")]);
  sent[0].fail(Object.assign(new Error("Die Datei ist größer als 20 MB."), { again: false }));
  await turn();
  assert.deepEqual(items().map((i) => [i.name, i.state, i.error, i.again]), [["gross.mov", "failed", "Die Datei ist größer als 20 MB.", false], ["b.pdf", "uploading", undefined, undefined]]);
  sent[1].fail(new Error("Keine Verbindung."));
  await turn();
  // Nobody waits for failed ones.
  assert.equal(underWay(items()), false);
  queue.again(items()[1].key);
  assert.deepEqual([items()[1].state, items()[1].error], ["uploading", undefined]);
  sent[2].answer("2");
  await turn();
  assert.deepEqual(stored, ["2"]);
  assert.deepEqual(items().map((i) => i.name), ["gross.mov"]);
  // Taken off the list.
  queue.cancel(items()[0].key);
  assert.deepEqual(items(), []);
  assert.equal(sent.length, 3);
});

test("cancel ends the request, the next one goes on, nothing is attached", async () => {
  const { queue, sent, stored, items } = setup();
  queue.add([file("a"), file("b"), file("c")]);
  const [a, b] = items();
  queue.cancel(b.key);
  queue.cancel(a.key);
  assert.equal(sent[0].watch.signal.aborted, true);
  await turn();
  assert.deepEqual(sent.map((s) => s.name), ["a", "c"]);
  // The answer came just before the cancel: not attached either.
  sent[1].answer("3");
  queue.cancel(items()[0].key);
  await turn();
  assert.deepEqual([stored, items()], [[], []]);
  // Still takes files afterwards.
  queue.add([file("d")]);
  sent[2].answer("4");
  await turn();
  assert.deepEqual(stored, ["4"]);
  // The composer is gone: everything under way ends.
  queue.add([file("e"), file("f")]);
  queue.cancelAll();
  await turn();
  assert.equal(sent.length, 4);
  assert.equal(sent[3].watch.signal.aborted, true);
  assert.deepEqual(items(), []);
});

test("one whose caller waits answers it and never stays in the list", async () => {
  const { queue, sent, stored, items } = setup();
  const clip = queue.one(file("clip.webm"));
  assert.equal(items()[0].state, "uploading");
  sent[0].answer("1");
  assert.equal(await clip, "1");
  const refused = queue.one(file("clip.webm"));
  sent[1].fail(new Error("voll"));
  await assert.rejects(refused, /voll/);
  assert.deepEqual([items(), stored], [[], []]);
  // Cancelled under way, and while it waited behind another one.
  const first = queue.one(file("a")),
    second = queue.one(file("b"));
  first.catch(() => {});
  second.catch(() => {});
  queue.cancel(items()[1].key);
  await assert.rejects(second, isCancelled);
  queue.cancel(items()[0].key);
  await assert.rejects(first, isCancelled);
  await turn();
  assert.equal(sent.length, 3);
});

test("progress is drawn once per percent", async () => {
  const { queue, sent, draws } = setup();
  queue.add([file("a", 100_000)]);
  const before = draws();
  for (let loaded = 0; loaded <= 100_000; loaded += 10) sent[0].watch.onProgress({ loaded, total: 100_000 });
  assert.equal(draws() - before, 101);
  const seen: number[] = [];
  const report = wholePercents(({ loaded }) => seen.push(loaded));
  // The size is not known yet.
  for (const loaded of [1, 2, 3]) report({ loaded, total: 0 });
  assert.deepEqual(seen, [1]);
});
