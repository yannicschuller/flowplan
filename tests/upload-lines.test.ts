// Single uploads without a place of their own (lib/upload-lines.ts): a line
// only when it takes a moment, its share, and a cancel that ends the request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadLines } from "../lib/upload-lines";
import { isCancelled, UploadCancelled, type Watch } from "../lib/progress-fetch";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
// An upload that goes on until it is told to end, or cancelled.
function upload() {
  let watch!: Watch, finish!: (value: string) => void;
  const work = (given: Watch) =>
    new Promise<string>((done, fail) => {
      watch = given;
      finish = done;
      given.signal.addEventListener("abort", () => fail(new UploadCancelled()));
    });
  return { work, watch: () => watch, finish: (value: string) => finish(value) };
}

test("a quick upload shows no line, a slow one its share", async () => {
  const store = uploadLines(20);
  const quick = upload();
  const first = store.run("a.png", 10, quick.work);
  quick.finish("a");
  assert.equal(await first, "a");
  await pause(40);
  assert.deepEqual(store.get(), []);

  const slow = upload();
  const second = store.run("b.pdf", 200, slow.work);
  // What came before the line is in it from the start.
  slow.watch().onProgress({ loaded: 50, total: 200 });
  await pause(40);
  assert.deepEqual(store.get().map(({ name, loaded, total }) => ({ name, loaded, total })), [{ name: "b.pdf", loaded: 50, total: 200 }]);
  let told = 0;
  const off = store.subscribe(() => told++);
  slow.watch().onProgress({ loaded: 50.5, total: 200 });
  assert.equal(told, 0, "only whole percents");
  slow.watch().onProgress({ loaded: 100, total: 200 });
  assert.equal(told, 1);
  assert.equal(store.get()[0].loaded, 100);
  off();
  slow.finish("b");
  assert.equal(await second, "b");
  assert.deepEqual(store.get(), []);
});

test("cancel ends that upload only; a place that closes ends all of its own", async () => {
  const store = uploadLines(0);
  const jobs = [upload(), upload(), upload()];
  const runs = jobs.map((job, i) => store.run(`${i}.bin`, 10, job.work).catch((error) => error));
  await pause(10);
  assert.equal(store.get().length, 3);
  store.get()[1].cancel();
  assert.ok(isCancelled(await runs[1]));
  assert.deepEqual(store.get().map((line) => line.name), ["0.bin", "2.bin"]);
  assert.deepEqual(jobs.map((job) => job.watch().signal.aborted), [false, true, false]);
  store.cancelAll();
  assert.ok(isCancelled(await runs[0]) && isCancelled(await runs[2]));
  assert.deepEqual(store.get(), []);
});

test("a failed upload takes its line away and tells its caller", async () => {
  const store = uploadLines(0);
  await assert.rejects(
    store.run("c.bin", 10, async () => {
      await pause(10);
      throw new Error("too large");
    }),
    /too large/,
  );
  assert.deepEqual(store.get(), []);
});
