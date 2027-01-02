// A file the browser reads itself (lib/download-bytes.ts): the same bytes as
// arrayBuffer(), and how much of them has arrived where the size is known.
import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadBytes } from "../lib/download-bytes";

const file = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const answer = (headers: Record<string, string>, step = 100) =>
  new Response(
    new ReadableStream({
      start(stream) {
        for (let at = 0; at < file.length; at += step) stream.enqueue(file.slice(at, at + step));
        stream.close();
      },
    }),
    { headers },
  );
async function read(headers: Record<string, string>, step?: number) {
  const shares: number[] = [];
  const bytes = new Uint8Array(await downloadBytes(answer(headers, step), ({ loaded, total }) => shares.push(Math.round((loaded / total) * 100))));
  return { bytes, shares };
}

test("the share moves with the bytes, once per percent", async () => {
  const { bytes, shares } = await read({ "content-length": "1000" });
  assert.deepEqual(bytes, file);
  assert.deepEqual(shares, [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  assert.equal((await read({ "content-length": "1000" }, 1)).shares.length, 101);
});

test("no share without a size, or one that is not the file's", async () => {
  assert.deepEqual(await read({}), { bytes: file, shares: [] });
  assert.deepEqual(await read({ "content-length": "400", "content-encoding": "gzip" }), { bytes: file, shares: [] });
});

test("more or less than announced: all the bytes all the same", async () => {
  const more = await read({ "content-length": "400" });
  assert.deepEqual(more.bytes, file);
  assert.ok(more.shares.every((share) => share <= 100));
  const less = await read({ "content-length": "1500" });
  assert.deepEqual(less.bytes, file);
});

test("a download that breaks off or is stopped rejects", async () => {
  const broken = new Response(
    new ReadableStream({
      start(stream) {
        stream.enqueue(file.slice(0, 100));
        stream.error(new TypeError("network error"));
      },
    }),
    { headers: { "content-length": "1000" } },
  );
  await assert.rejects(downloadBytes(broken, () => {}), TypeError);
});
