// The mail relay (modules/mail/mail-relay.ts, docs/specs/mail.md "Relay"): an HTTP
// server with the relay's upgrade handler, Node's own WebSocket client and a
// local TCP echo server standing in for a mail server (reached through the
// test-only options – loopback and another port are refused otherwise). No
// network: DNS answers come from a stand-in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-relay-"));
process.env.APP_URL = "http://flowplan.example.test";
const ORIGIN = "http://flowplan.example.test";
const { run, id } = await import("../modules/platform/db");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const relay = await import("../modules/mail/mail-relay");
const { installMailRelay, isMailRelayRequest } = await import("../modules/mail/mail-relay-install");

async function person(name: string, extra: { demo?: boolean } = {}) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,demo_until) VALUES(?,?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`, extra.demo ? Date.now() + 3600_000 : null);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return { id: uid, cookie: `flowplan_session=${token}`, token };
}

// The mail server: echoes, and says hello first like IMAP does. The relay
// stops counting a connection in the same step as it drops the TCP side, so
// the echo server's last socket closing means the relay holds none.
let echoSockets = 0;
const echoDrained: (() => void)[] = [];
const echo = createTcpServer((socket) => {
  echoSockets++;
  socket.on("close", () => {
    echoSockets--;
    if (echoSockets === 0) for (const resolve of echoDrained.splice(0)) resolve();
  });
  socket.write("* OK hello\r\n");
  socket.on("data", (d) => socket.write(d));
  socket.on("error", () => {});
});
const relayIdle = () => (echoSockets === 0 ? Promise.resolve() : new Promise<void>((resolve) => echoDrained.push(resolve)));
await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
const listening = z.object({ port: z.number() });
const portOf = (server: { address(): AddressInfo | string | null }) => listening.parse(server.address()).port;
const echoPort = portOf(echo);

// The app: plain upgrade handling, as instrumentation.ts installs it.
const app: Server = createServer((_req, res) => res.end("app"));
app.on("upgrade", (_req, socket) => socket.destroy());
installMailRelay(Object.getPrototypeOf(app).constructor);
await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
const url = `ws://127.0.0.1:${portOf(app)}/api/mail/relay`;
after(() => {
  app.close();
  echo.close();
  app.closeAllConnections();
});

relay.setMailRelayTestOptions({ allowLoopback: true, ports: [echoPort], lookup: async (host) => (host === "mail.example.test" ? ["127.0.0.1"] : host === "inside.example.test" ? ["10.0.0.7"] : host === "meta.example.test" ? ["169.254.169.254"] : Promise.reject(new Error("ENOTFOUND"))) });

// The relay sends text frames (its JSON answers) and binary frames (the mail server's bytes).
const textFrame = z.string();

type Opened = { ws: WebSocket; messages: (string | Uint8Array)[]; closed: Promise<{ code: number }>; next: () => Promise<string | Uint8Array> };
function open(cookie: string | null, origin: string | null = ORIGIN): Promise<Opened | { status: "error" }> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const ws: unknown = Reflect.construct(WebSocket, [url, { headers }]);
  assert.ok(ws instanceof WebSocket);
  ws.binaryType = "arraybuffer";
  const messages: (string | Uint8Array)[] = [];
  const waiting: ((m: string | Uint8Array) => void)[] = [];
  ws.onmessage = (e) => {
    const m = e.data instanceof ArrayBuffer ? new Uint8Array(e.data) : textFrame.parse(e.data);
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
const text = (m: string | Uint8Array) => (m instanceof Uint8Array ? Buffer.from(m).toString() : m);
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
    const frame = await o.next();
    assert.ok(frame instanceof Uint8Array);
    const part = Buffer.from(frame);
    got.push(part);
    size += part.length;
  }
  assert.ok(Buffer.concat(got).equals(big));
  assert.equal(relay.mailRelayStats().open, 1);
  o.ws.close(1000);
  await o.closed;
  await relayIdle();
  assert.equal(relay.mailRelayStats().open, 0);
});

test("the mail server closing closes the WebSocket", async () => {
  const closing = createTcpServer((s) => s.end("* BYE\r\n"));
  await new Promise<void>((r) => closing.listen(0, "127.0.0.1", r));
  const port = portOf(closing);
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
  await refusal(JSON.stringify({ host: "mail.example.test", port: "993" }), "bad_request");
  await refusal(JSON.stringify({ host: 42, port: 993 }), "host_invalid");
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
  await relayIdle();
  await saveInstanceSettings({ mailRelayConnections: 4, mailRelayDailyMb: 1 });
  relay.resetMailRelayState();
  const e = await connected(ben.cookie);
  assert.deepEqual(JSON.parse(text(await e.next())), { ok: true });
  assert.equal(text(await e.next()), "* OK hello\r\n");
  e.ws.send(randomBytes(700_000));
  let last: string | Uint8Array;
  do last = await e.next();
  while (last instanceof Uint8Array);
  assert.equal(JSON.parse(last).error, "limit_bytes");
  assert.equal((await e.closed).code, 4429);
  // Used up for today: refused at once.
  const f = await connected(ben.cookie);
  assert.equal(JSON.parse(text(await f.next())).error, "limit_bytes");
  await saveInstanceSettings({ mailRelayDailyMb: 2048 });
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
  const before = process.env.NODE_ENV;
  Reflect.set(process.env, "NODE_ENV", "production");
  try {
    assert.throws(() => relay.setMailRelayTestOptions({ allowLoopback: true }), /not available in production/);
  } finally {
    Reflect.set(process.env, "NODE_ENV", before);
  }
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
