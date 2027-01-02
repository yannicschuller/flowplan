// Uploads in parts (#862, lib/chunked-upload.ts and
// lib/chunked-upload-client.ts): limits at the start, part bounds, repeated
// and out-of-order parts, resume, completion with the wrong size, sweeping,
// ownership – on disk and in the bucket's staging (cluster mode) – and the
// browser's side (retries, resume, cancel) against the same functions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startFakeS3 } from "./helpers/fake-s3";

const dir = mkdtempSync(join(tmpdir(), "flowplan-chunked-upload-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const s3 = await startFakeS3();
process.env.S3_ENDPOINT = s3.endpoint;
process.env.S3_BUCKET = "bucket";
process.env.S3_ACCESS_KEY_ID = "key";
process.env.S3_SECRET_ACCESS_KEY = "secret";

const chunked = await import("../lib/chunked-upload");
const { cancelUpload, putPart, startUpload, takeUpload, uploadStatus, sweepChunkedUploads, openUploads, partBytes, MIN_PART_BYTES, DEFAULT_PART_BYTES, KEEP_MS } = chunked;
const { uploadInParts, partsOfForm } = await import("../lib/chunked-upload-client");
const { adoptImportUpload, importUploadPath } = await import("../lib/importers/upload");
const { HttpError } = await import("../lib/auth");

const MB = 1024 * 1024;
const limits = (maxBytes = 100 * MB) => ({ maxBytes, tooLarge: () => new HttpError(413, "zu groß"), maxOpenBytes: 2 * maxBytes });
const stream = (data: Buffer, piece = 100_000) => {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= data.length) return controller.close();
      controller.enqueue(new Uint8Array(data.subarray(at, at + piece)));
      at += piece;
    },
  });
};
const status = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return error instanceof HttpError ? error.status : -1;
  }
  return 200;
};
const start = (user: string, size: number, more: Partial<Parameters<typeof startUpload>[1]> = {}) =>
  startUpload(user, { purpose: "upload", name: "film.mp4", size, type: "video/mp4", fields: { pageId: randomUUID() }, partSize: MIN_PART_BYTES, ...more }, limits());

for (const mode of ["disk", "bucket"] as const) {
  const cluster = (on: boolean) => (on ? (process.env.FLOWPLAN_CLUSTER = "1") : delete process.env.FLOWPLAN_CLUSTER);

  test(`${mode}: parts in order put the file together; repeated parts and resume`, async () => {
    cluster(mode === "bucket");
    try {
      const user = randomUUID();
      const data = randomBytes(2 * MB + 12345);
      const started = await start(user, data.length);
      assert.equal(started.partSize, MB);
      assert.equal(started.received, 0);
      // Out of order, misaligned, wrong length, no length: refused.
      assert.equal(await status(putPart(user, started.id, MB, MB, stream(data.subarray(MB, 2 * MB)))), 409);
      assert.equal(await status(putPart(user, started.id, 10, MB, stream(data.subarray(10, MB + 10)))), 409);
      assert.equal(await status(putPart(user, started.id, 0, MB + 1, stream(data.subarray(0, MB + 1)))), 413);
      assert.equal(await status(putPart(user, started.id, 0, MB - 1, stream(data.subarray(0, MB - 1)))), 400);
      assert.equal(await status(putPart(user, started.id, 0, null, stream(data.subarray(0, MB)))), 411);
      // A body longer than its stated length.
      assert.equal(await status(putPart(user, started.id, 0, MB, stream(data.subarray(0, MB + 10)))), 413);
      // A body cut short: nothing counts.
      assert.equal(await status(putPart(user, started.id, 0, MB, stream(data.subarray(0, MB / 2)))), 400);
      assert.equal((await uploadStatus(user, started.id)).received, 0);

      assert.deepEqual(await putPart(user, started.id, 0, MB, stream(data.subarray(0, MB))), { received: MB, size: data.length });
      // The same part again (its answer was lost): fine, same state.
      assert.deepEqual(await putPart(user, started.id, 0, MB, stream(data.subarray(0, MB))), { received: MB, size: data.length });
      await putPart(user, started.id, MB, MB, stream(data.subarray(MB, 2 * MB)));
      // Resume: the status says where to go on.
      assert.deepEqual(await uploadStatus(user, started.id), { id: started.id, name: "film.mp4", size: data.length, received: 2 * MB, partSize: MB, purpose: "upload" });
      // Not complete yet.
      assert.equal(await status(takeUpload(user, started.id, data.length)), 409);
      // Beyond the declared size: refused.
      assert.equal(await status(putPart(user, started.id, 2 * MB, 12346, stream(randomBytes(12346)))), 413);
      await putPart(user, started.id, 2 * MB, 12345, stream(data.subarray(2 * MB)));
      // Nothing after the last part.
      assert.equal(await status(putPart(user, started.id, 3 * MB, 1, stream(Buffer.from("x")))), 409);
      // The wrong size at the end.
      assert.equal(await status(takeUpload(user, started.id, data.length + 1)), 400);
      const taken = await takeUpload(user, started.id, data.length);
      assert.ok(readFileSync(taken.file.path).equals(data));
      assert.ok(taken.file.head.equals(data.subarray(0, 64 * 1024)));
      assert.equal(taken.meta.fields.pageId.length, 36);
      await taken.discard();
      assert.equal(existsSync(taken.file.path), false);
      assert.equal(await status(uploadStatus(user, started.id)), 404);
    } finally {
      cluster(false);
    }
  });

  test(`${mode}: a repeated earlier part drops what came after it`, async () => {
    cluster(mode === "bucket");
    try {
      const user = randomUUID();
      const data = randomBytes(3 * MB);
      const other = randomBytes(MB);
      const { id } = await start(user, data.length);
      await putPart(user, id, 0, MB, stream(other));
      await putPart(user, id, MB, MB, stream(data.subarray(MB, 2 * MB)));
      // The first part again, now with the right content.
      assert.deepEqual(await putPart(user, id, 0, MB, stream(data.subarray(0, MB))), { received: MB, size: data.length });
      await putPart(user, id, MB, MB, stream(data.subarray(MB, 2 * MB)));
      await putPart(user, id, 2 * MB, MB, stream(data.subarray(2 * MB)));
      const taken = await takeUpload(user, id, data.length);
      assert.ok(readFileSync(taken.file.path).equals(data));
      await taken.discard();
    } finally {
      cluster(false);
    }
  });

  test(`${mode}: only the person who started an upload reaches it`, async () => {
    cluster(mode === "bucket");
    try {
      const owner = randomUUID(),
        other = randomUUID();
      const { id } = await start(owner, 2 * MB);
      assert.equal(await status(uploadStatus(other, id)), 404);
      assert.equal(await status(putPart(other, id, 0, MB, stream(randomBytes(MB)))), 404);
      assert.equal(await status(takeUpload(other, id, 2 * MB)), 404);
      await cancelUpload(other, id);
      assert.equal((await uploadStatus(owner, id)).received, 0);
      // Not an id at all.
      assert.equal(await status(uploadStatus(owner, "../../etc")), 404);
      await cancelUpload(owner, id);
      assert.equal(await status(uploadStatus(owner, id)), 404);
    } finally {
      cluster(false);
    }
  });
}

test("the start checks size, fields, the number of open uploads and their bytes", async () => {
  const user = randomUUID();
  assert.equal(await status(startUpload(user, { purpose: "upload", name: "a", size: 0, type: "", fields: {} }, limits())), 400);
  assert.equal(await status(startUpload(user, { purpose: "upload", name: "a", size: 101 * MB, type: "", fields: {} }, limits())), 413);
  assert.equal(await status(startUpload(user, { purpose: "nope" as "upload", name: "a", size: 5, type: "", fields: {} }, limits())), 400);
  assert.equal(await status(startUpload(user, { purpose: "upload", name: "a", size: 5, type: "", fields: { "../x": "1" } }, limits())), 400);
  // Part sizes stay between 1 MB and 50 MB.
  assert.equal(partBytes(), DEFAULT_PART_BYTES);
  assert.equal(partBytes(10), MIN_PART_BYTES);
  assert.equal(partBytes(500 * MB), DEFAULT_PART_BYTES);
  // Together no more than maxOpenBytes.
  await startUpload(user, { purpose: "upload", name: "a", size: 90 * MB, type: "", fields: {} }, limits());
  await startUpload(user, { purpose: "upload", name: "b", size: 90 * MB, type: "", fields: {} }, limits());
  assert.equal(await status(startUpload(user, { purpose: "upload", name: "c", size: 30 * MB, type: "", fields: {} }, limits())), 413);
  await startUpload(user, { purpose: "import", name: "c", size: 10 * MB, type: "", fields: {} }, limits());
  // A fourth: refused; another person is not affected.
  assert.equal(await status(startUpload(user, { purpose: "upload", name: "d", size: MB, type: "", fields: {} }, limits())), 429);
  assert.equal((await openUploads(user)).length, 3);
  await startUpload(randomUUID(), { purpose: "upload", name: "d", size: MB, type: "", fields: {} }, limits());
});

test("an archive on its way to be restored leaves room for the person's other uploads", async () => {
  const user = randomUUID();
  const restore = { purpose: "import" as const, name: "backup.zip", size: 1500 * MB, type: "", fields: { target: "archive" } };
  await startUpload(user, restore, limits(2048 * MB));
  await startUpload(user, { purpose: "upload", name: "a", size: 90 * MB, type: "", fields: {} }, limits());
  assert.equal(await status(startUpload(user, { ...restore, size: 2000 * MB }, { ...limits(2048 * MB), maxOpenBytes: 3000 * MB })), 413);
  // Named so, a file to store still counts with the others.
  assert.equal(await status(startUpload(user, { purpose: "upload", name: "b", size: 120 * MB, type: "", fields: { target: "archive" } }, { ...limits(), maxBytes: 200 * MB })), 413);
});

// Parallel starts of one person take turns (a lock per person): they cannot
// all pass the count of open uploads and their bytes.
for (const mode of ["disk", "bucket"] as const)
  test(`${mode}: parallel starts of one person accept at most MAX_OPEN_UPLOADS`, async () => {
    if (mode === "bucket") process.env.FLOWPLAN_CLUSTER = "1";
    try {
      const user = randomUUID();
      const input = { purpose: "upload" as const, name: "a.bin", size: 2 * MB, type: "", fields: {}, partSize: 2 * MB };
      const small = { maxBytes: 2 * MB, tooLarge: () => new HttpError(413, "zu groß"), maxOpenBytes: 100 * MB };
      const results = await Promise.all(Array.from({ length: 10 }, () => status(startUpload(user, input, small))));
      assert.equal(results.filter((s) => s === 200).length, chunked.MAX_OPEN_UPLOADS);
      assert.ok(results.every((s) => s === 200 || s === 429));
      assert.equal((await openUploads(user)).length, chunked.MAX_OPEN_UPLOADS);
      // The bytes together: two of the largest file, not ten.
      const other = randomUUID();
      const bytes = await Promise.all(Array.from({ length: 10 }, () => status(startUpload(other, input, { ...small, maxOpenBytes: 4 * MB }))));
      assert.equal(bytes.filter((s) => s === 200).length, 2);
      assert.equal(bytes.filter((s) => s === 413).length, 8);
      for (const person of [user, other]) for (const u of await openUploads(person)) await cancelUpload(person, u.id);
      // One after another, as before: three, then refused.
      const one = [];
      for (let i = 0; i < 4; i++) one.push(await status(startUpload(user, input, small)));
      assert.deepEqual(one, [200, 200, 200, 429]);
    } finally {
      delete process.env.FLOWPLAN_CLUSTER;
    }
  });

test("the start asks for room with the bytes of the person's unfinished uploads to store", async () => {
  const user = randomUUID();
  const seen: number[] = [];
  const room = async (open: number) => {
    seen.push(open);
    if (open + 10 * MB > 15 * MB) throw new HttpError(413, "Dein Speicher ist voll.");
  };
  // As the route: only a file for the person's storage asks.
  const at = (purpose: "upload" | "import") =>
    startUpload(user, { purpose, name: "a", size: 10 * MB, type: "", fields: {} }, { ...limits(), ...(purpose === "upload" ? { room } : {}) });
  await at("import");
  // The unfinished import is not counted; the unfinished upload is.
  await at("upload");
  assert.equal(await status(at("upload")), 413);
  assert.deepEqual(seen, [0, 10 * MB]);
  assert.equal((await openUploads(user)).length, 2);
});

test("uploads that got nothing for half an hour make room for a new one, those on their way do not", async () => {
  const user = randomUUID();
  for (let i = 0; i < 3; i++) await start(user, 5 * MB);
  assert.equal(await status(start(user, MB)), 429);
  const [first, second, third] = await openUploads(user);
  const later = Date.now() + chunked.IDLE_MS + 60_000;
  const again = () => startUpload(user, { purpose: "upload", name: "b", size: MB, type: "", fields: {}, partSize: MB }, limits(), later);
  // One of them gets a part just now.
  const touched = resolve(dir, "tmp", "uploads", readdirSync(resolve(dir, "tmp", "uploads")).find((name) => name.endsWith(first.id))!, "meta.json");
  utimesSync(touched, later / 1000, later / 1000);
  await again();
  const left = (await openUploads(user, later)).map((u) => u.id);
  assert.ok(left.includes(first.id));
  assert.ok(!left.includes(second.id) && !left.includes(third.id));
  assert.equal(left.length, 2);
});

test("unfinished uploads are swept after six hours", async () => {
  const user = randomUUID();
  const { id } = await start(user, 2 * MB);
  const root = resolve(dir, "tmp", "uploads");
  const folder = readdirSync(root).find((name) => name.endsWith(id))!;
  const old = new Date(Date.now() - KEEP_MS - 60_000);
  for (const name of ["meta.json", ""]) utimesSync(resolve(root, folder, name), old, old);
  await sweepChunkedUploads();
  assert.equal(existsSync(resolve(root, folder)), false);
  assert.equal(await status(uploadStatus(user, id)), 404);
});

test("an assembled import file becomes an import upload (moved, not copied)", async () => {
  const user = randomUUID();
  const data = randomBytes(MB + 7);
  const { id } = await startUpload(user, { purpose: "import", name: "vault.zip", size: data.length, type: "application/zip", fields: {}, partSize: MB }, limits());
  await putPart(user, id, 0, MB, stream(data.subarray(0, MB)));
  await putPart(user, id, MB, 7, stream(data.subarray(MB)));
  const taken = await takeUpload(user, id, data.length);
  const kept = await adoptImportUpload(user, taken.file.path);
  await taken.discard();
  assert.equal(kept.size, data.length);
  assert.ok(readFileSync(importUploadPath(user, kept.id)).equals(data));
  assert.equal(existsSync(taken.file.path), false);
});

// The browser's side against the same functions: a fetch() that routes to them.
function server(user: string, options: { failPut?: (offset: number, attempt: number) => "drop" | "error" | null; failComplete?: (attempt: number) => "drop" | "error" | "busy" | number | null } = {}) {
  let completions = 0;
  // As the route: a completion is answered again under the upload's id.
  const completed = new Map<string, unknown>();
  const attempts = new Map<number, number>();
  const calls: string[] = [];
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, "http://local");
    const method = init.method || "GET";
    calls.push(`${method} ${url.pathname}${url.search}`);
    if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
    try {
      const [, , , id, action] = url.pathname.split("/");
      if (method === "POST" && !id) {
        const body = JSON.parse(String(init.body));
        return json(await startUpload(user, body, limits()));
      }
      if (method === "PUT") {
        const offset = Number(url.searchParams.get("offset"));
        const blob = init.body as Blob;
        const attempt = (attempts.get(offset) ?? 0) + 1;
        attempts.set(offset, attempt);
        const fail = options.failPut?.(offset, attempt);
        const bytes = Buffer.from(await blob.arrayBuffer());
        if (fail === "error") throw new TypeError("Failed to fetch");
        // Arrived, but the answer was lost.
        const answer = await putPart(user, id, offset, bytes.length, stream(bytes));
        if (fail === "drop") throw new TypeError("Failed to fetch");
        return json(answer);
      }
      if (method === "GET") return json(await uploadStatus(user, id));
      if (method === "DELETE") return json(await cancelUpload(user, id));
      if (method === "POST" && action === "complete") {
        const fail = options.failComplete?.(++completions);
        if (fail === "error") throw new TypeError("Failed to fetch");
        if (fail === "busy") return json({ error: "Diese Anfrage wird noch bearbeitet.", code: "idempotency_in_progress" }, 409);
        if (!completed.has(id)) {
          const taken = await takeUpload(user, id, JSON.parse(String(init.body)).size);
          const content = readFileSync(taken.file.path);
          await taken.discard();
          if (typeof fail === "number") return json({ error: "kaputt" }, fail);
          completed.set(id, { ok: true, file: completed.size + 1, size: content.length, sha: content.toString("base64").slice(0, 40) });
        }
        if (fail === "drop") throw new TypeError("Failed to fetch");
        return json(completed.get(id));
      }
      return json({ error: "Nicht gefunden." }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      throw error;
    }
  }) as typeof globalThis.fetch;
  return { fetch, calls, completed };
}
const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), key: (i: number) => [...map.keys()][i] ?? null, get length() { return map.size; }, map };
};
(globalThis as unknown as { __flowplanChunkedUpload?: unknown }).__flowplanChunkedUpload = { partSize: MB };

test("the browser sends the parts in order with progress and completes", async () => {
  const user = randomUUID();
  const data = randomBytes(2 * MB + 99);
  const { fetch, calls } = server(user);
  const seen: number[] = [];
  const storage = memory();
  const response = await uploadInParts(new File([data], "film.mp4", { type: "video/mp4" }), {
    purpose: "upload",
    fields: { pageId: randomUUID() },
    headers: { "Idempotency-Key": "k1" },
    onProgress: ({ loaded, total }) => (assert.equal(total, data.length), seen.push(loaded)),
    fetch,
    storage,
    wait: async () => {},
  });
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as { size: number }).size, data.length);
  assert.deepEqual(seen, [0, MB, 2 * MB, data.length]);
  assert.deepEqual(calls.map((c) => c.replace(/[0-9a-f-]{36}/, "ID")), ["POST /api/uploads", "PUT /api/uploads/ID?offset=0", `PUT /api/uploads/ID?offset=${MB}`, `PUT /api/uploads/ID?offset=${2 * MB}`, "POST /api/uploads/ID/complete"]);
  // Nothing kept on the device afterwards.
  assert.equal(storage.map.size, 0);
});

test("a failed part is sent again from where the server is; a lost answer is not sent twice", async () => {
  const user = randomUUID();
  const data = randomBytes(3 * MB);
  const waits: number[] = [];
  const { fetch, calls } = server(user, { failPut: (offset, attempt) => (offset === MB && attempt === 1 ? "error" : offset === 2 * MB && attempt === 1 ? "drop" : null) });
  const response = await uploadInParts(new File([data], "a.bin"), { purpose: "upload", fields: {}, fetch, storage: null, wait: async (ms) => void waits.push(ms) });
  assert.equal(response.status, 200);
  assert.deepEqual(waits, [1000, 1000]);
  const puts = calls.filter((c) => c.startsWith("PUT")).map((c) => c.replace(/.*offset=/, ""));
  // The dropped answer's part had arrived: the status says so, it is not sent again.
  assert.deepEqual(puts, ["0", String(MB), String(MB), String(2 * MB)]);
});

test("a part counts while it goes out, and sent again the share does not go back", async () => {
  const user = randomUUID();
  const data = randomBytes(2 * MB + 10);
  const { fetch } = server(user);
  // The browser's request (lib/progress-fetch.ts): half of the part, then all
  // of it; the second part breaks off once.
  let broken = 0;
  class Part {
    status = 0;
    statusText = "";
    responseText = "";
    url = "";
    upload: { onprogress?: (e: { loaded: number; total: number; lengthComputable: boolean }) => void } = {};
    onload?: () => void;
    onerror?: () => void;
    open(_method: string, url: string) {
      this.url = url;
    }
    setRequestHeader() {}
    abort() {}
    async send(body: Blob) {
      this.upload.onprogress?.({ loaded: body.size / 2, total: body.size, lengthComputable: true });
      if (this.url.endsWith(`offset=${MB}`) && !broken++) return this.onerror?.();
      this.upload.onprogress?.({ loaded: body.size, total: body.size, lengthComputable: true });
      const response = await fetch(this.url, { method: "PUT", body });
      Object.assign(this, { status: response.status, responseText: await response.text() });
      this.onload?.();
    }
  }
  const seen: number[] = [];
  const statuses: number[] = [];
  const response = await uploadInParts(new File([data], "film.mp4"), {
    purpose: "upload",
    fields: {},
    fetch,
    Request: Part as unknown as typeof XMLHttpRequest,
    storage: null,
    wait: async () => {},
    onProgress: ({ loaded }) => seen.push(loaded),
    onStatus: (status) => statuses.push(status),
  });
  assert.equal(((await response.json()) as { size: number }).size, data.length);
  assert.equal(broken, 2);
  // All of it only with the server's answer.
  assert.deepEqual(seen, [0, MB / 2, MB, 1.5 * MB, 2 * MB, 2 * MB + 5, data.length - 1, data.length]);
  // Start, three parts, the question after the lost one, the end.
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200]);
});

test("after a reload the same file continues its upload; refusals are answers; cancel drops it", async () => {
  const user = randomUUID();
  const data = randomBytes(3 * MB);
  const file = new File([data], "gross.zip", { lastModified: 1 });
  const storage = memory();
  // The first try loses the connection for good at the third part.
  const first = server(user, { failPut: (offset) => (offset === 2 * MB ? "error" : null) });
  await assert.rejects(uploadInParts(file, { purpose: "import", fields: { workspaceId: "w" }, fetch: first.fetch, storage, wait: async () => {} }), TypeError);
  assert.equal(storage.map.size, 1);
  // Chosen again: only the missing part goes.
  const second = server(user);
  const response = await uploadInParts(file, { purpose: "import", fields: { workspaceId: "w" }, fetch: second.fetch, storage, wait: async () => {} });
  assert.equal(response.status, 200);
  assert.deepEqual(second.calls.filter((c) => c.startsWith("PUT")).map((c) => c.replace(/.*offset=/, "")), [String(2 * MB)]);

  // Too large at the start: the refusal is the answer, nothing is sent.
  const refused = server(user);
  const big = await uploadInParts(new File([randomBytes(10)], "x"), { purpose: "upload", fields: {}, fetch: (async (input: string, init?: RequestInit) => (String(input) === "/api/uploads" ? new Response(JSON.stringify({ error: "Die Datei ist zu groß" }), { status: 413 }) : refused.fetch(input, init))) as typeof fetch, storage: null });
  assert.equal(big.status, 413);

  // Cancelled while sending: the server drops the upload.
  const controller = new AbortController();
  const third = server(randomUUID(), { failPut: (offset) => (offset === MB ? (controller.abort(), null) : null) });
  await assert.rejects(uploadInParts(new File([data], "b"), { purpose: "upload", fields: {}, fetch: third.fetch, storage: null, signal: controller.signal, wait: async () => {} }));
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(third.calls.some((c) => c.startsWith("DELETE")));
});

test("uploads given up for a lost connection make room for the next file", async () => {
  const user = randomUUID();
  const storage = memory();
  const send = (name: string, fetch: typeof globalThis.fetch) => uploadInParts(new File([randomBytes(MB + 1)], name), { purpose: "upload", fields: {}, fetch, storage, wait: async () => {} });
  const lost = server(user, { failPut: () => "error" });
  for (const name of ["a", "b", "c"]) await assert.rejects(send(name, lost.fetch), TypeError);
  assert.equal((await openUploads(user)).length, 3);
  const online = server(user);
  assert.equal((await send("d", online.fetch)).status, 200);
  assert.equal(online.calls.filter((c) => c.startsWith("DELETE")).length, 3);
  assert.equal((await openUploads(user)).length, 0);
  assert.equal(storage.map.size, 0);
  // Three really on their way: the fourth is refused, they go on.
  const answers: (() => void)[] = [];
  const slow = server(user);
  const held = (async (input: string, init?: RequestInit) => {
    if (init?.method === "PUT") await new Promise<void>((done) => answers.push(done));
    return await slow.fetch(input, init);
  }) as typeof globalThis.fetch;
  const three = ["e", "f", "g"].map((name) => send(name, held));
  while (answers.length < 3) await new Promise((done) => setTimeout(done, 5));
  assert.equal((await send("h", online.fetch)).status, 429);
  const going = setInterval(() => answers.splice(0).forEach((done) => done()), 5);
  assert.deepEqual((await Promise.all(three)).map((r) => r.status), [200, 200, 200]);
  clearInterval(going);
});

test("cancelled during the pause before a part goes out again: over at once", { timeout: 30_000 }, async (t) => {
  // No pause ends by itself.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const lost = server(randomUUID(), { failPut: () => (setImmediate(() => controller.abort()), "error") });
  await assert.rejects(uploadInParts(new File([randomBytes(MB)], "b"), { purpose: "upload", fields: {}, fetch: lost.fetch, storage: null, signal: controller.signal }));
  assert.equal(lost.calls.filter((c) => c.startsWith("PUT")).length, 1);
});

test("a completion that loses its connection is sent again and makes one file", async () => {
  const user = randomUUID();
  const data = randomBytes(2 * MB);
  const file = new File([data], "film.mp4", { lastModified: 2 });
  const waits: number[] = [];
  const wait = async (ms: number) => void waits.push(ms);
  // Never arrived, then still at work, then the answer lost.
  const lossy = server(user, { failComplete: (n) => (["error", "busy", "drop"] as const)[n - 1] ?? null });
  const storage = memory();
  const response = await uploadInParts(file, { purpose: "upload", fields: {}, fetch: lossy.fetch, storage, wait });
  assert.equal(((await response.json()) as { file: number }).file, 1);
  assert.equal(lossy.completed.size, 1);
  assert.deepEqual(waits, [1000, 2000, 2000]);
  assert.equal(storage.map.size, 0);

  // Away for longer: an error, but the same file chosen again is there at
  // once – nothing is sent twice.
  let online = false;
  const away = server(user, { failComplete: () => (online ? null : "drop") });
  await assert.rejects(uploadInParts(file, { purpose: "upload", fields: {}, fetch: away.fetch, storage, wait }), TypeError);
  assert.equal(storage.map.size, 1);
  online = true;
  away.calls.length = 0;
  const later = await uploadInParts(file, { purpose: "upload", fields: {}, fetch: away.fetch, storage, wait });
  assert.equal(((await later.json()) as { file: number }).file, 1);
  assert.equal(away.completed.size, 1);
  assert.equal(storage.map.size, 0);
  assert.deepEqual(away.calls.map((c) => c.replace(/[0-9a-f-]{36}/, "ID")), ["GET /api/uploads/ID", "POST /api/uploads/ID/complete"]);

  // Failed on the server: that error, not the "no longer there" after it.
  const broken = server(user, { failComplete: (n) => (n === 1 ? 500 : null) });
  assert.equal((await uploadInParts(file, { purpose: "upload", fields: {}, fetch: broken.fetch, storage: null, wait })).status, 500);
});

test("a form's fields name the target, its file goes in parts", () => {
  const form = new FormData();
  form.set("pageId", "p");
  form.set("purpose", "cover");
  form.set("file", new File(["x"], "a.png"));
  const { file, fields } = partsOfForm(form);
  assert.equal(file?.name, "a.png");
  assert.deepEqual(fields, { pageId: "p", purpose: "cover" });
});

test.after(async () => {
  await s3.close?.();
});
