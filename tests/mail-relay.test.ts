// The mail relay (lib/mail-relay.ts, docs/specs/mail.md "Relay"): an HTTP
// server with the relay's upgrade handler, Node's own WebSocket client and a
// local TCP echo server standing in for a mail server (reached through the
// test-only options – loopback and another port are refused otherwise). No
// network: DNS answers come from a stand-in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect, createServer as createTcpServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-relay-"));
process.env.APP_URL = "http://flowplan.example.test";
const ORIGIN = "http://flowplan.example.test";
const { run, id } = await import("../lib/db");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const relay = await import("../lib/mail-relay");
const { installMailRelay, isMailRelayRequest } = await import("../lib/mail-relay-install");

async function person(name: string, extra: { demo?: boolean } = {}) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,demo_until) VALUES(?,?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`, extra.demo ? Date.now() + 3600_000 : null);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return { id: uid, cookie: `flowplan_session=${token}`, token };
}

// The mail server: echoes, and says hello first like IMAP does.
const echo = createTcpServer((socket) => {
  socket.write("* OK hello\r\n");
  socket.on("data", (d) => socket.write(d));
  socket.on("error", () => {});
});
await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
const echoPort = (echo.address() as AddressInfo).port;

// The app: plain upgrade handling, as instrumentation.ts installs it.
const app: Server = createServer((_req, res) => res.end("app"));
app.on("upgrade", (_req, socket) => socket.destroy());
const served: Socket[] = [];
app.on("connection", (socket) => served.push(socket));
installMailRelay(Object.getPrototypeOf(app).constructor);
await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
const url = `ws://127.0.0.1:${(app.address() as AddressInfo).port}/api/mail/relay`;
after(() => {
  app.close();
  echo.close();
  app.closeAllConnections();
});

relay.setMailRelayTestOptions({ allowLoopback: true, ports: [echoPort], lookup: async (host) => (host === "mail.example.test" ? ["127.0.0.1"] : host === "inside.example.test" ? ["10.0.0.7"] : host === "meta.example.test" ? ["169.254.169.254"] : Promise.reject(new Error("ENOTFOUND"))) });

type Opened = { ws: WebSocket; messages: (string | Uint8Array)[]; closed: Promise<{ code: number }>; next: () => Promise<string | Uint8Array> };
function open(cookie: string | null, origin: string | null = ORIGIN): Promise<Opened | { status: "error" }> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const ws = new WebSocket(url, { headers } as never);
  ws.binaryType = "arraybuffer";
  const messages: (string | Uint8Array)[] = [];
  const waiting: ((m: string | Uint8Array) => void)[] = [];
  ws.onmessage = (e) => {
    const m = typeof e.data === "string" ? e.data : new Uint8Array(e.data as ArrayBuffer);
    const w = waiting.shift();
    if (w) w(m);
    else messages.push(m);
  };
  const closed = new Promise<{ code: number }>((r) => ws.addEventListener("close", (e) => r({ code: e.code })));
  const next = () => new Promise<string | Uint8Array>((r) => (messages.length ? r(messages.shift()!) : waiting.push(r)));
  return new Promise((resolve) => {
    ws.onopen = () => resolve({ ws, messages, closed, next });
    ws.onerror = () => resolve({ status: "error" });
  });
}
const text = (m: string | Uint8Array) => (typeof m === "string" ? m : Buffer.from(m).toString());
async function connected(cookie: string, host = "mail.example.test", port: number = echoPort) {
  const o = await open(cookie);
  assert.ok("ws" in o, "opened");
  o.ws.send(JSON.stringify({ host, port }));
  return o;
}

const anna = await person("Anna");

test("off by default: the relay refuses the upgrade", async () => {
  assert.equal(isMailRelayRequest("/api/mail/relay"), true);
  assert.equal(isMailRelayRequest("/api/mail/relayx"), false);
  assert.deepEqual(await open(anna.cookie), { status: "error" });
  await saveInstanceSettings({ mailClient: true });
});

test("no session, another origin, a demo account: refused before the upgrade", async () => {
  assert.deepEqual(await open(null), { status: "error" });
  assert.deepEqual(await open(anna.cookie, "https://evil.example"), { status: "error" });
  assert.deepEqual(await open(anna.cookie, null), { status: "error" });
  const demo = await person("Demo", { demo: true });
  assert.deepEqual(await open(demo.cookie), { status: "error" });
});

test("relays bytes both ways after ok, and closing one side closes both", async () => {
  const o = await connected(anna.cookie);
  assert.deepEqual(JSON.parse(text(await o.next())), { ok: true });
  assert.equal(text(await o.next()), "* OK hello\r\n");
  o.ws.send(new TextEncoder().encode("a1 NOOP\r\n"));
  assert.equal(text(await o.next()), "a1 NOOP\r\n");
  // A larger message, fragmented by TCP on the way back.
  const big = randomBytes(300_000);
  o.ws.send(big);
  const got: Buffer[] = [];
  let size = 0;
  while (size < big.length) {
    const part = Buffer.from((await o.next()) as Uint8Array);
    got.push(part);
    size += part.length;
  }
  assert.ok(Buffer.concat(got).equals(big));
  assert.equal(relay.mailRelayStats().open, 1);
  o.ws.close(1000);
  await o.closed;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(relay.mailRelayStats().open, 0);
});

test("the mail server closing closes the WebSocket", async () => {
  const closing = createTcpServer((s) => s.end("* BYE\r\n"));
  await new Promise<void>((r) => closing.listen(0, "127.0.0.1", r));
  const port = (closing.address() as AddressInfo).port;
  relay.setMailRelayTestOptions({ allowLoopback: true, ports: [echoPort, port], lookup: async () => ["127.0.0.1"] });
  const o = await connected(anna.cookie, "mail.example.test", port);
  assert.deepEqual(JSON.parse(text(await o.next())), { ok: true });
  assert.equal((await o.closed).code, 1000);
  closing.close();
});

test("refusals: port, host, internal addresses, DNS, lists, text after ok", async () => {
  relay.setMailRelayTestOptions({ allowLoopback: true, ports: [echoPort], lookup: async (host) => (host === "mail.example.test" ? ["127.0.0.1"] : host === "inside.example.test" ? ["10.0.0.7"] : host === "meta.example.test" ? ["169.254.169.254"] : Promise.reject(new Error("ENOTFOUND"))) });
  const refusal = async (first: string, code: string) => {
    const o = await open(anna.cookie);
    assert.ok("ws" in o);
    o.ws.send(first);
    assert.equal(JSON.parse(text(await o.next())).error, code, first);
    await o.closed;
  };
  await refusal("not json", "bad_request");
  await refusal(JSON.stringify(["x"]), "bad_request");
  await refusal(JSON.stringify({ host: "mail.example.test" }), "bad_request");
  await refusal(JSON.stringify({ host: "mail.example.test", port: 25 }), "port_not_allowed");
  await refusal(JSON.stringify({ host: "mail.example.test", port: 143 }), "port_not_allowed");
  await refusal(JSON.stringify({ host: "localhost", port: 993 }), "host_invalid");
  await refusal(JSON.stringify({ host: "a b", port: 993 }), "host_invalid");
  await refusal(JSON.stringify({ host: "inside.example.test", port: 993 }), "address_blocked");
  await refusal(JSON.stringify({ host: "meta.example.test", port: 993 }), "address_blocked");
  await refusal(JSON.stringify({ host: "169.254.169.254", port: 993 }), "address_blocked");
  await refusal(JSON.stringify({ host: "::ffff:127.0.0.2", port: 993 }), "address_blocked");
  await refusal(JSON.stringify({ host: "nowhere.example.test", port: 993 }), "dns_failed");
  await saveInstanceSettings({ mailRelayDenyHosts: ["example.test"] });
  await refusal(JSON.stringify({ host: "mail.example.test", port: echoPort }), "host_denied");
  await saveInstanceSettings({ mailRelayDenyHosts: [], mailRelayAllowHosts: ["gmail.com"] });
  await refusal(JSON.stringify({ host: "mail.example.test", port: echoPort }), "host_denied");
  await saveInstanceSettings({ mailRelayAllowHosts: [] });
  // A text message after ok is a protocol error.
  const o = await connected(anna.cookie);
  assert.deepEqual(JSON.parse(text(await o.next())), { ok: true });
  o.ws.send("hello");
  assert.equal((await o.closed).code, 1003);
});

test("limits: connections at once and bytes a day", async () => {
  await saveInstanceSettings({ mailRelayConnections: 2 });
  const ben = await person("Ben");
  const a = await connected(ben.cookie);
  const b = await connected(ben.cookie);
  assert.deepEqual(JSON.parse(text(await a.next())), { ok: true });
  assert.deepEqual(JSON.parse(text(await b.next())), { ok: true });
  const c = await connected(ben.cookie);
  assert.equal(JSON.parse(text(await c.next())).error, "limit_connections");
  assert.equal((await c.closed).code, 4429);
  // Another person has their own.
  const d = await connected(anna.cookie);
  assert.deepEqual(JSON.parse(text(await d.next())), { ok: true });
  for (const o of [a, b, d]) o.ws.close();
  await Promise.all([a.closed, b.closed, d.closed]);
  await new Promise((r) => setTimeout(r, 50));
  await saveInstanceSettings({ mailRelayConnections: 4, mailRelayDailyMb: 1 });
  relay.resetMailRelayState();
  const e = await connected(ben.cookie);
  assert.deepEqual(JSON.parse(text(await e.next())), { ok: true });
  assert.equal(text(await e.next()), "* OK hello\r\n");
  e.ws.send(randomBytes(700_000));
  let last: string | Uint8Array;
  do last = await e.next();
  while (typeof last !== "string");
  assert.equal(JSON.parse(last).error, "limit_bytes");
  assert.equal((await e.closed).code, 4429);
  // Used up for today: refused at once.
  const f = await connected(ben.cookie);
  assert.equal(JSON.parse(text(await f.next())).error, "limit_bytes");
  await saveInstanceSettings({ mailRelayDailyMb: 2048 });
});

// A client that writes its own frames: a browser never sends these.
const frameOf = (first: number, payload = Buffer.alloc(0)) => Buffer.concat([Buffer.from([first, 0x80 | payload.length, 0, 0, 0, 0]), payload]);
async function rawClient(cookie: string) {
  const { port } = app.address() as AddressInfo;
  const socket = connect(port, "127.0.0.1");
  socket.on("error", () => {});
  const headers = ["GET /api/mail/relay HTTP/1.1", "Host: flowplan.example.test", `Origin: ${ORIGIN}`, `Cookie: ${cookie}`, "Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`];
  socket.write(`${headers.join("\r\n")}\r\n\r\n`);
  const answer = await new Promise<string>((r) => socket.once("data", (d) => r(d.toString())));
  assert.match(answer, /^HTTP\/1\.1 101 /);
  const server = served.find((s) => s.remotePort === socket.localPort)!;
  return { socket, server, closed: new Promise<void>((r) => socket.once("close", () => r())) };
}

test("a first message in endless empty pieces, or one that is too long, is refused", async () => {
  for (const sent of [
    Buffer.concat([frameOf(0x01), ...Array.from({ length: 2000 }, () => frameOf(0x00))]),
    // Only the header of a frame of 2000 bytes: refused before they arrive.
    Buffer.from([0x81, 0xfe, 0x07, 0xd0, 0, 0, 0, 0]),
  ]) {
    const { socket, closed } = await rawClient(anna.cookie);
    const got: Buffer[] = [];
    socket.on("data", (d: Buffer) => got.push(d));
    const start = performance.now();
    socket.write(sent);
    await closed;
    assert.ok(performance.now() - start < relay.RELAY_TIMEOUTS.hello - 2000, "at once, not when the time for the first message is over");
    assert.match(Buffer.concat(got).toString("latin1"), /"error":"bad_request"/);
  }
});

test("pings: answered, but not collected for a client that does not read", async () => {
  const { socket, server } = await rawClient(anna.cookie);
  socket.pause();
  const ping = frameOf(0x89, Buffer.alloc(125, 1));
  const block = Buffer.concat(Array.from({ length: 1000 }, () => ping));
  const blocks = 160;
  for (let i = 0; i < blocks; i++) socket.write(block);
  // Until the server takes no more (or, before the fix, has taken it all).
  let most = 0;
  for (let before = -1; before !== server.bytesRead; ) {
    before = server.bytesRead;
    await new Promise((r) => setTimeout(r, 200));
    most = Math.max(most, server.writableLength);
  }
  assert.ok(most < 1024 * 1024, `${most} bytes of answers wait in the server`);
  // Once it reads, it gets every answer, and the relay goes on.
  let bytes = 0;
  let last: Uint8Array = Buffer.alloc(0);
  const answered = new Promise<void>((resolve) =>
    socket.on("data", (d: Buffer) => {
      bytes += d.length;
      last = Buffer.concat([last, d]).subarray(-300);
      if (Buffer.from(last).includes("bad_request")) resolve();
    }),
  );
  socket.write(frameOf(0x81, Buffer.from("not json")));
  socket.resume();
  await answered;
  assert.ok(bytes > blocks * 1000 * 127, "every ping was answered");
  socket.destroy();
});

test("switched off again: refused", async () => {
  await saveInstanceSettings({ mailClient: false });
  assert.deepEqual(await open(anna.cookie), { status: "error" });
});

test("frames: encoding, masking, limits", () => {
  const reader = new relay.FrameReader(10);
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = (op: number, data: Buffer, fin = true) => {
    const p = Buffer.from(data.map((b, i) => b ^ mask[i & 3]));
    return Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | data.length]), mask, p]);
  };
  const frame = masked(2, Buffer.from("abc"));
  reader.push(frame.subarray(0, 3));
  assert.equal(reader.next(), null);
  reader.push(frame.subarray(3));
  assert.deepEqual(reader.next(), { fin: true, opcode: 2, payload: Buffer.from("abc") });
  assert.throws(() => {
    const r = new relay.FrameReader(10);
    r.push(masked(2, Buffer.alloc(11)));
    r.next();
  }, (e) => e === 1009);
  assert.throws(() => {
    const r = new relay.FrameReader();
    r.push(Buffer.from([0x82, 0x03, 0x61, 0x62, 0x63]));
    r.next();
  }, (e) => e === 1002, "unmasked");
  const [h1] = relay.encodeFrame(2, Buffer.alloc(125));
  const [h2] = relay.encodeFrame(2, Buffer.alloc(126));
  const [h3] = relay.encodeFrame(2, Buffer.alloc(70_000));
  assert.deepEqual([h1.length, h2.length, h3.length], [2, 4, 10]);
  // The test options do not exist in production.
  const env = process.env as Record<string, string | undefined>;
  const before = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    assert.throws(() => relay.setMailRelayTestOptions({ allowLoopback: true }), /not available in production/);
  } finally {
    env.NODE_ENV = before;
  }
});

test("frames in tiny pieces: read the same, without keeping the memory of every read", async () => {
  const data = randomBytes(5000);
  const mask = Buffer.from([9, 8, 7, 6]);
  const header = Buffer.from([0x82, 0xfe, data.length >> 8, data.length & 255]);
  const frame = Buffer.concat([header, mask, Buffer.from(data.map((b, i) => b ^ mask[i & 3]))]);
  const stream = Buffer.concat([frame, frameOf(0x89, Buffer.from("hi")), frame, frame]);
  for (const size of [1, 3, 13, 4096, 7000, stream.length]) {
    const reader = new relay.FrameReader();
    const got: string[] = [];
    for (let i = 0; i < stream.length; i += size) {
      const chunk = Buffer.from(stream.subarray(i, i + size));
      const copy = Buffer.from(chunk);
      reader.push(chunk);
      for (let f = reader.next(); f; f = reader.next()) got.push(`${f.opcode} ${f.payload.toString("hex")}`);
      assert.deepEqual(chunk, copy, "a chunk is never written to");
    }
    const big = `2 ${data.toString("hex")}`;
    assert.deepEqual(got, [big, `9 ${Buffer.from("hi").toString("hex")}`, big, big], `pieces of ${size}`);
  }
  // 400 reads of 64 KiB that brought one byte each: the memory of hardly any
  // is still reachable. Not by process.memoryUsage(): V8 frees such memory on
  // a thread of its own, after the collection, and counts it until then.
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  const reader = new relay.FrameReader();
  const reads: WeakRef<ArrayBuffer>[] = [];
  reader.push(Buffer.from([0x82, 0xfe, 0xff, 0xff]));
  for (let i = 0; i < 400; i++) {
    const read = new ArrayBuffer(65536);
    reads.push(new WeakRef(read));
    reader.push(Buffer.from(read, 0, 1));
    assert.equal(reader.next(), null);
  }
  // A WeakRef keeps its target until the task that made it is over.
  await new Promise((done) => setImmediate(done));
  gc();
  const held = reads.filter((read) => read.deref()).length;
  assert.ok(held < 5, `the memory of ${held} of 400 reads is held`);
  assert.equal(reader.next(), null);
});

test("the browser specs' fake mail hosts: only with the e2e build and its runtime opt-in, only *.test names and mail ports", () => {
  const config = JSON.stringify({ "mail.flowplan.test": { "993": 40993, "465": 40465, "25": 40025, "587": 80 }, "imap.gmail.com": { "993": 40993 }, "x.test": "nope" });
  // A normal build (the constant false): never, whatever the environment says.
  assert.equal(relay.e2eMailRoutes({ FLOWPLAN_E2E_DEMO: "1", FLOWPLAN_E2E_MAIL_RELAY: config }), null);
  assert.equal(relay.e2eMailRoutes({ FLOWPLAN_E2E_DEMO: "1", FLOWPLAN_E2E_MAIL_RELAY: config }, false), null);
  // The e2e build without the runtime opt-in of the specs' servers.
  assert.equal(relay.e2eMailRoutes({ FLOWPLAN_E2E_MAIL_RELAY: config }, true), null);
  assert.deepEqual(relay.e2eMailRoutes({ FLOWPLAN_E2E_DEMO: "1", FLOWPLAN_E2E_MAIL_RELAY: config }, true), { "mail.flowplan.test": { "993": 40993, "465": 40465 } });
  assert.equal(relay.e2eMailRoutes({ FLOWPLAN_E2E_DEMO: "1", FLOWPLAN_E2E_MAIL_RELAY: JSON.stringify({ "imap.gmail.com": { "993": 40993 } }) }, true), null, "only made-up .test names");
  assert.equal(relay.e2eMailRoutes({ FLOWPLAN_E2E_DEMO: "1", FLOWPLAN_E2E_MAIL_RELAY: "{" }, true), null);
});
