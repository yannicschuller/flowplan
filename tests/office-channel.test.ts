import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { isOffline, officeContent, OfficeChannel, openOffice } from "@/modules/office/office-channel";
import { publicFolderQuery } from "@/modules/folders/folder-share";

// The server's side of a room, in memory.
const FILE = crypto.randomUUID(),
  ROOM = crypto.randomUUID();
let log: { seq: number; client: string; user: string; data: string; op: string }[] = [],
  online = true,
  answer: ((action: string) => Response | undefined) | null = null,
  beacons: { url: string; body: Blob }[] = [];
const asked: string[] = [];
globalThis.fetch = async (request, init) => {
  if (!online) throw new TypeError("Failed to fetch");
  const input = String(request);
  const url = new URL(input, "http://x"),
    action = url.pathname.split("/").at(-1)!,
    query = url.searchParams;
  asked.push(input);
  const special = answer?.(action);
  if (special) return special;
  if (action === "push") {
    const op = query.get("op")!,
      known = log.find((u) => u.op === op);
    if (known) return Response.json({ seq: known.seq });
    log.push({ seq: log.length + 1, client: query.get("client")!, user: "u", op, data: Buffer.from(await new Response(init?.body).arrayBuffer()).toString("base64") });
    return Response.json({ seq: log.length });
  }
  if (action === "updates") return Response.json({ updates: log.filter((u) => u.seq > Number(query.get("after"))), lastSeq: log.length });
  if (action === "save") return Response.json({ version: 3, savedSeq: Number(query.get("seq")), kept: true });
  return Response.json({});
};
class Source {
  static readonly CLOSED = 2;
  static last: Source;
  readyState = 1;
  onmessage?: (event: { data: string }) => void;
  constructor(readonly url: string) {
    Source.last = this;
  }
  close() {
    this.readyState = 2;
  }
  say<Message>(message: Message) {
    this.onmessage!({ data: JSON.stringify(message) });
  }
}
Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Source });
const page = new EventTarget();
globalThis.addEventListener = page.addEventListener.bind(page);
globalThis.removeEventListener = page.removeEventListener.bind(page);
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { sendBeacon: (url: string, body: Blob) => beacons.push({ url, body }) } });
beforeEach(() => {
  log = [];
  online = true;
  answer = null;
  beacons = [];
  asked.length = 0;
});
const bytes = (text: string) => new TextEncoder().encode(text);
const soon = (ms = 20) => new Promise((done) => setTimeout(done, ms));
const closing = () => page.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const lastWords = async (i = 0) => {
  const { updates }: { updates: { op: string; data: string }[] } = JSON.parse(await beacons[i].body.text());
  return updates.map((u) => atob(u.data));
};

test("addresses are built without URLSearchParams.size, which older browsers do not have", async (t) => {
  const size = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size")!;
  Reflect.deleteProperty(URLSearchParams.prototype, "size");
  t.after(() => Object.defineProperty(URLSearchParams.prototype, "size", size));
  const channel = new OfficeChannel(FILE, ROOM, true);
  channel.push(bytes("one"));
  await channel.flush();
  assert.equal(new URL(asked[0], "http://x").searchParams.get("generation"), ROOM);
  assert.equal(publicFolderQuery({ sort: "size", dir: "asc", view: "list", part: 2 }), "?sort=size&part=2");
});

test("no connection has a status of its own", async () => {
  online = false;
  await assert.rejects(openOffice(FILE), isOffline);
  await assert.rejects(officeContent({ id: FILE, version: 1 }), isOffline);
});

test("what is on its way when the editor is left still arrives, and only then the window says goodbye", async () => {
  const channel = new OfficeChannel(FILE, ROOM, true);
  await channel.start();
  let mine = 0;
  channel.on("update", (update) => update.mine && mine++);
  channel.push(bytes("one"));
  channel.close();
  // The editor gives its last change while it goes.
  channel.push(bytes("two"));
  await soon(2);
  if (channel.pending) assert.equal(closing(), false, "the browser asks");
  await channel.settled();
  await soon();
  assert.deepEqual([log.map((u) => atob(u.data)), mine, channel.pending], [["one", "two"], 2, 0]);
  assert.equal(closing(), true);
  // Asked while something was still on its way, the window has also sent that.
  const goodbyes = beacons.filter((beacon) => !beacon.url.includes("&stays=1"));
  assert.equal(goodbyes.length, 1);
  assert.equal(goodbyes[0], beacons.at(-1));
  assert.match(goodbyes[0].url, new RegExp(`/leave\\?client=${channel.client}&generation=${ROOM}`));
  assert.deepEqual(await lastWords(beacons.length - 1), []);
});

test("an editor that is still making the changes to send holds the goodbye up", async () => {
  const channel = new OfficeChannel(FILE, ROOM, true);
  await channel.start();
  channel.push(bytes("seed"));
  let made = () => {};
  // Asked for while the answer to the last update comes in.
  channel.on("update", () => log.length === 1 && channel.hold(new Promise<void>((done) => (made = done)).then(() => channel.push(bytes("again")))));
  channel.close();
  let settled = false;
  channel
    .settled()
    .then(() => {
      settled = true;
    })
    .catch(console.error);
  await soon();
  assert.deepEqual([channel.pending, settled, beacons.length], [1, false, 0]);
  assert.equal(closing(), false, "the browser asks");
  made();
  await channel.settled();
  await soon();
  assert.deepEqual([log.map((u) => atob(u.data)), channel.pending, settled], [["seed", "again"], 0, true]);
  assert.equal(closing(), true);
  // Work that failed holds nothing up either.
  channel.hold(Promise.reject(new Error("no")));
  await channel.settled();
});

test("without a connection a closing window asks, and sends what fits along", async () => {
  online = false;
  const channel = new OfficeChannel(FILE, ROOM, true);
  channel.push(bytes("one"));
  channel.push(bytes("two"));
  channel.push(bytes("x".repeat(70_000)));
  channel.push(bytes("behind it"));
  channel.close();
  await soon();
  assert.equal(closing(), false);
  // Already with the question, while the page still runs.
  assert.match(beacons[0].url, /&stays=1$/);
  assert.deepEqual(await lastWords(), ["one", "two"]);
  page.dispatchEvent(new Event("pagehide"));
  // In order: nothing goes that would come before something missing.
  assert.deepEqual(await lastWords(1), ["one", "two"]);
  assert.ok(beacons[0].body.size < 64 * 1024);
  assert.equal(channel.pending, 4);
});

test("a session that is over keeps what was not sent, and says why it is over", async () => {
  const channel = new OfficeChannel(FILE, ROOM, true, 2);
  await channel.start();
  const heard: unknown[] = [];
  channel.on("gone", (why, reason) => heard.push([why, reason]));
  Source.last.say({ type: "gone", generation: null, version: 3 });
  assert.equal(heard.length, 0, "for those who only look");
  answer = (action) => (action === "push" ? Response.json({ error: "x", gone: true }, { status: 409 }) : undefined);
  channel.push(bytes("one"));
  await channel.settled();
  assert.deepEqual([heard, channel.pending], [[["gone", undefined]], 1]);
  channel.push(bytes("two"));
  assert.equal(channel.pending, 2, "typed after it was over: still to be saved as a copy");
  assert.equal(await channel.keep(new Blob(["x"])), true);

  const looking = new OfficeChannel(FILE, null, false, 2);
  await looking.start();
  looking.on("gone", (why, reason) => heard.push([why, reason]));
  assert.match(Source.last.url, /version=2/);
  Source.last.say({ type: "gone", generation: null, version: 2 });
  assert.equal(heard.length, 1, "the version that is shown");
  Source.last.say({ type: "revoked", error: "Gesperrt" });
  assert.deepEqual(heard[1], ["revoked", "Gesperrt"]);
  channel.close();
  looking.close();
});

test("a refused change after the editor was left is said once and not kept waiting", async () => {
  answer = (action) => (action === "push" ? Response.json({ error: "Voll" }, { status: 413 }) : undefined);
  const channel = new OfficeChannel(FILE, ROOM, true);
  const refused: string[] = [];
  channel.on("refused", (message) => refused.push(message));
  channel.close();
  channel.push(bytes("one"));
  await channel.settled();
  assert.equal(refused.length, 1);
});

test("a proxy's answer while the server restarts is no refusal: what waits is sent once it is back (#284)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turn = () => new Promise((done) => setImmediate(done));
  for (const [status, text] of [[404, "404 page not found\n"], [502, "<html>Bad Gateway</html>"], [403, "Forbidden"]] as const) {
    log = [];
    let turned = 0;
    answer = (action) => (action === "push" ? (turned++, new Response(text, { status })) : undefined);
    const channel = new OfficeChannel(FILE, ROOM, true);
    const refused: string[] = [];
    channel.on("refused", (message) => refused.push(message));
    channel.push(bytes("one"));
    // Also for an editor that was left meanwhile.
    channel.close();
    for (let i = 0; i < 20; i++) await turn();
    assert.deepEqual([turned > 0, channel.pending, refused], [true, 1, []], String(status));
    answer = null;
    for (let i = 0; i < 20 && channel.pending; i++) {
      t.mock.timers.tick(30_000);
      await turn();
      await turn();
    }
    assert.deepEqual([log.map((u) => atob(u.data)), channel.pending], [["one"], 0]);
  }
});
