// A large PDF shows its first page before all of it is there
// (lib/pdf-pieces.ts, lib/file-pieces.ts): pdf.js gets the places it asks for
// from the server's own answers (lib/file-response.ts), several in a request.
// Small files and servers without ranges: the whole file, as ever. A place
// that cannot be had is said and can be asked for again; another version of
// the file never mixes with the one that is open.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import { largePdf } from "./helpers/large-pdf";
import { samplePdf } from "./helpers/pdf";

const dir = mkdtempSync(join(tmpdir(), "flowplan-pdf-pieces-"));
process.env.FLOWPLAN_DATA_DIR = dir;
mkdirSync(join(dir, "uploads"), { recursive: true });
const win = new Window({ url: "https://flowplan.test/" });
Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });
Object.assign(globalThis, { window: win, document: win.document, location: win.location, localStorage: win.localStorage, Element: win.Element, MutationObserver: win.MutationObserver });
// @ts-expect-error the worker's file has no types
const { WorkerMessageHandler } = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
const ports: MessagePort[] = [];
class ChannelWorker {
  private channel = new MessageChannel();
  constructor() {
    ports.push(this.channel.port1);
    WorkerMessageHandler.initializeFromPort(this.channel.port2);
  }
  postMessage = (data: unknown, transfer: Transferable[] = []) => this.channel.port1.postMessage(data, transfer);
  addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions) {
    this.channel.port1.addEventListener(type, listener, options);
    this.channel.port1.start();
  }
  terminate() {}
}
Object.assign(globalThis, { Worker: ChannelWorker });
const { fileResponse } = await import("../lib/file-response");
const { severalRanges, readParts, CONTENT_HEADER } = await import("../lib/file-pieces");
const { PIECES_FROM, PIECE_TIMES } = await import("../lib/pdf-pieces");
Object.assign(PIECE_TIMES, { waits: [20, 60] });
const pdf = await import("../components/pdf-document");
const { onFileContent } = await import("../components/file-content");
test.after(() => ports.forEach((port) => port.close()));
// A document closed before it is open (its parts do not come): pdf.js' worker
// then rejects a promise nobody holds. In a browser that stays in the worker.
const heard = process.listeners("unhandledRejection");
process.removeAllListeners("unhandledRejection");
process.on("unhandledRejection", (error, promise) => {
  if ((error as Error)?.message !== "Worker was terminated") for (const listener of heard) listener(error, promise);
});

// The server with one file; `answer` may stand in its way.
type Asked = { url: string; range: string | null; signal: AbortSignal | null };
let serial = 0;
function serve(data: Buffer, answer?: (asked: Asked, real: () => Promise<Response>) => Promise<Response> | Response) {
  const id = `40000000-0000-4000-8000-${String(++serial).padStart(12, "0")}`;
  const file = { id, name: "Handbuch.pdf", mime: "application/pdf", content_key: id };
  writeFileSync(join(dir, "uploads", id), data);
  const asked: Asked[] = [];
  const fetched = async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    const one = { url, range: headers.get("range"), signal: init.signal ?? null };
    asked.push(one);
    const real = () => fileResponse(new Request(`https://flowplan.test${url}`, { headers }), file);
    return answer ? answer(one, real) : real();
  };
  return {
    // As if the request had named no range.
    plain: (url: string) => fileResponse(new Request(`https://flowplan.test${url}`), file),
    src: `/api/files/${id}`,
    asked,
    fetched,
    use: () => void (globalThis.fetch = fetched as typeof fetch),
    replace(next: Buffer) {
      file.content_key = `41000000-0000-4000-8000-${String(++serial).padStart(12, "0")}`;
      writeFileSync(join(dir, "uploads", file.content_key), next);
    },
    rename: (name: string) => void (file.name = name),
  };
}
const open = async (src: string, t: TestContext) => {
  const held = pdf.borrowPdf(src);
  t.after(held.release);
  return held.doc;
};
// What a page needs to be drawn; its picture's first bytes.
const draw = async (doc: Awaited<ReturnType<typeof open>>, number: number) =>
  pdf.withParts(
    doc,
    doc.getPage(number).then((page) => page.getOperatorList()),
  );
const bytesOf = (range: string | null) =>
  (range ?? "")
    .replace("bytes=", "")
    .split(",")
    .reduce((sum, part) => sum + Number(part.split("-")[1]) - Number(part.split("-")[0]) + 1, 0);
const PAGE = 300_000;
const large = largePdf(40, PAGE);

test("the server gives several places of a file in one answer, and only of the content asked for", async () => {
  const { src, fetched, rename, replace } = serve(large);
  const whole = await fetched(src);
  const content = whole.headers.get(CONTENT_HEADER)!;
  assert.match(content, /^[\w-]{22}$/);
  await whole.body!.cancel();
  const two = await fetched(`${src}?content=${content}`, { headers: { Range: "bytes=10-19, 500000-699999,11999990-99999999" } });
  assert.equal(two.status, 206);
  assert.match(two.headers.get("content-type")!, /^multipart\/byteranges; boundary=/);
  const body = new Uint8Array(await two.arrayBuffer());
  assert.equal(body.length, Number(two.headers.get("content-length")));
  const parts = readParts(body);
  assert.deepEqual(
    parts.map(({ start, end, size }) => [start, end, size]),
    [
      [10, 19, large.length],
      [500_000, 699_999, large.length],
      [11_999_990, large.length - 1, large.length],
    ],
  );
  for (const { start, end, bytes } of parts) assert.equal(Buffer.compare(Buffer.from(bytes), large.subarray(start, end + 1)), 0);
  // One place: as before.
  const one = await fetched(src, { headers: { Range: "bytes=5-9" } });
  assert.equal(one.headers.get("content-range"), `bytes 5-9/${large.length}`);
  assert.equal(Buffer.from(await one.arrayBuffer()).toString("latin1"), large.subarray(5, 10).toString("latin1"));

  // Another name is the same content, another version is not.
  rename("Neu.pdf");
  const renamed = await fetched(`${src}?content=${content}`, { headers: { Range: "bytes=0-9" } });
  assert.equal(renamed.status, 206);
  assert.notEqual(renamed.headers.get("etag"), one.headers.get("etag"));
  await renamed.body!.cancel();
  replace(largePdf(40, PAGE, "b"));
  const other = await fetched(`${src}?content=${content}`, { headers: { Range: "bytes=0-9" } });
  assert.equal(other.status, 412);
  assert.notEqual(other.headers.get(CONTENT_HEADER), content);
  assert.equal(await other.text(), "");

  // Not several places: refused as ever.
  for (const range of ["bytes=5-9,7-12", "bytes=20-29,0-9", "bytes=0-1,-5", `bytes=${Array.from({ length: 65 }, (_, i) => `${i * 10}-${i * 10 + 1}`)}`]) assert.equal((await fetched(src, { headers: { Range: range } })).status, 416, range);
  assert.equal(severalRanges("bytes=0-1,90-95", 50), null);
});

test("a large file opens with what its first page needs, a page further on with what that needs", async (t) => {
  const server = serve(large);
  server.use();
  const doc = await open(server.src, t);
  assert.equal(doc.numPages, 40);
  await draw(doc, 1);
  assert.equal(server.asked[0].range, null);
  const needed = server.asked.slice(1).reduce((sum, { range }) => sum + bytesOf(range), 256 * 1024);
  assert.ok(needed < large.length / 8, `${needed} bytes of ${large.length}`);
  assert.ok(server.asked.length < 12, `${server.asked.length} requests`);
  assert.ok(server.asked.slice(1).every(({ url }) => /\?content=[\w-]{22}$/.test(url)));
  // The forty pages are named in forty places: not forty requests.
  assert.ok(server.asked.some(({ range }) => (range ?? "").split(",").length > 20));
  // The size shown is the file's.
  assert.equal(await pdf.pdfBytes(doc), large.length);

  const before = server.asked.length;
  await draw(doc, 20);
  const later = server.asked.slice(before);
  assert.ok(later.length && later.length < 4);
  assert.ok(later.reduce((sum, { range }) => sum + bytesOf(range), 0) < 2 * PAGE);
  // All of it, for who needs that: the file's own bytes, each place at its own.
  assert.equal(Buffer.compare(Buffer.from(await pdf.pdfData(doc)), large), 0);
});

test("the rest comes meanwhile for who reads on, and stops with them", async (t) => {
  const server = serve(largePdf(60, PAGE, "rest"));
  server.use();
  const doc = await open(server.src, t);
  const stop = pdf.restMeanwhile(doc);
  while (server.asked.length < 8) await new Promise((done) => setTimeout(done, 10));
  stop();
  await new Promise((done) => setTimeout(done, 150));
  const asked = server.asked.length;
  await new Promise((done) => setTimeout(done, 150));
  assert.equal(server.asked.length, asked);
  // Where the connection is to be spared, and where the offline copy takes the
  // whole file: nothing but what is looked at.
  Object.defineProperty(win.navigator, "connection", { value: { saveData: true }, configurable: true });
  t.after(() => Object.defineProperty(win.navigator, "connection", { value: undefined, configurable: true }));
  pdf.restMeanwhile(doc)();
  assert.equal(server.asked.length, asked);
});

test("a small file is one request, and a large one without ranges too", async (t) => {
  const small = serve(largePdf(4, 300_000, "small"));
  small.use();
  assert.ok(1_200_000 < PIECES_FROM);
  const first = await open(small.src, t);
  await draw(first, 4);
  assert.deepEqual(
    small.asked.map(({ range }) => range),
    [null],
  );
  for (const [name, change] of Object.entries({
    "no ranges": (headers: Headers) => headers.delete("accept-ranges"),
    compressed: (headers: Headers) => headers.set("content-encoding", "gzip"),
    "no size": (headers: Headers) => headers.delete("content-length"),
    "a server that names no content": (headers: Headers) => headers.delete(CONTENT_HEADER),
  })) {
    const server = serve(large, async (_, real) => {
      const response = await real();
      const headers = new Headers(response.headers);
      change(headers);
      return new Response(response.body, { status: response.status, headers });
    });
    server.use();
    const doc = await open(server.src, t);
    await draw(doc, 33);
    assert.equal(server.asked.length, 1, name);
    assert.equal(pdf.hasParts(doc), false);
  }
});

test("a proxy that lets no range through, or not several: the file opens all the same", async (t) => {
  // Every answer is the whole file: one is read, for all places.
  let whole = 0;
  const server = serve(large, async ({ url, range }, real) => {
    if (!range) return real();
    whole++;
    return server.plain(url);
  });
  server.use();
  const doc = await open(server.src, t);
  await draw(doc, 1);
  await draw(doc, 30);
  assert.ok(whole <= 4, `${whole} whole answers`);

  // One place at a time only.
  const single = serve(large, ({ range }, real) => (range?.includes(",") ? new Response(null, { status: 416 }) : real()));
  single.use();
  const other = await open(single.src, t);
  await draw(other, 12);
  assert.equal(single.asked.filter(({ range }) => range?.includes(",")).length, 1);
});

test("a dropped connection is said, and what is missing comes once asked for again", async (t) => {
  let down = false;
  const server = serve(largePdf(40, PAGE, "down"), (_, real) => {
    if (down) throw new TypeError("Failed to fetch");
    return real();
  });
  server.use();
  const doc = await open(server.src, t);
  await draw(doc, 1);
  down = true;
  const before = server.asked.length;
  await assert.rejects(draw(doc, 20), /failed/);
  assert.ok(server.asked.length - before >= 3, "tried more than once");
  // The pages that are there still are.
  const waiting = pdf.partsAgain(doc);
  down = false;
  assert.equal(pdf.retryParts(doc), true);
  await waiting;
  await draw(doc, 20);
  assert.equal(Buffer.compare(Buffer.from(await pdf.pdfData(doc)), largePdf(40, PAGE, "down")), 0);

  // While it opens: an error, as for a file read whole, and the next opening
  // starts anew.
  down = false;
  const second = serve(largePdf(40, PAGE, "start"), ({ range }, real) => {
    if (range && down) throw new TypeError("Failed to fetch");
    return real();
  });
  second.use();
  down = true;
  await assert.rejects(open(second.src, t));
  down = false;
  assert.equal((await open(second.src, t)).numPages, 40);

  // No answer at all: not waited for without end.
  let silent = false;
  const still = serve(largePdf(40, PAGE, "still"), (_, real) => (silent ? new Promise(() => {}) : real()));
  still.use();
  const waits = await open(still.src, t);
  silent = true;
  PIECE_TIMES.stalled = 50;
  await assert.rejects(draw(waits, 20), /failed/);
  PIECE_TIMES.stalled = 30_000;

  // Signed out meanwhile: said at once.
  let out = false;
  const third = serve(largePdf(40, PAGE, "out"), ({ range }, real) => (out && range ? Response.json({ error: "Bitte anmelden." }, { status: 401 }) : real()));
  third.use();
  const open3 = await open(third.src, t);
  out = true;
  const tries = third.asked.length;
  await assert.rejects(draw(open3, 20), /failed/);
  assert.equal(third.asked.length, tries + 1);
});

test("a file replaced while it is open is never mixed with the new one", async (t) => {
  const next = largePdf(40, PAGE, "next");
  assert.equal(next.length, large.length, "as large as the one before: only the content tells");
  const server = serve(large);
  server.use();
  const doc = await open(server.src, t);
  await draw(doc, 1);
  const told: string[] = [];
  t.after(onFileContent((id) => told.push(id)));
  server.replace(next);
  await assert.rejects(draw(doc, 20), /changed/);
  // The views read it again: the new one, whole and right.
  assert.deepEqual(told, [server.src.split("/").pop()]);
  assert.equal(pdf.retryParts(doc), false);
  const again = await open(server.src, t);
  assert.notEqual(again, doc);
  await draw(again, 20);
  assert.equal(Buffer.compare(Buffer.from(await pdf.pdfData(again)), next), 0);

  // Replaced between the first answer and the rest: the new one opens.
  let replaced = false;
  const quick = serve(large, async ({ range }, real) => {
    if (range && !replaced) {
      replaced = true;
      quick.replace(next);
    }
    return real();
  });
  quick.use();
  const opened = await open(quick.src, t);
  assert.equal(Buffer.compare(Buffer.from(await pdf.pdfData(opened)), next), 0);
});

test("a closed document ends what it still asked for", async (t) => {
  let hold = false;
  const server = serve(largePdf(40, PAGE, "closed"), ({ signal }, real) => (hold ? new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason))) : real()));
  server.use();
  const held = pdf.borrowPdf(server.src);
  const doc = await held.doc;
  hold = true;
  const before = server.asked.length;
  void draw(doc, 20).catch(() => {});
  while (server.asked.length === before) await new Promise((done) => setTimeout(done, 5));
  const last = server.asked.at(-1)!;
  assert.equal(last.signal!.aborted, false);
  await doc.loadingTask.destroy();
  assert.equal(last.signal!.aborted, true);
  const asked = server.asked.length;
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(server.asked.length, asked, "nothing is tried again");
  held.release();
});
