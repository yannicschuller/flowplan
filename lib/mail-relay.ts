// The mail relay (docs/specs/mail.md "Relay"): a WebSocket at
// /api/mail/relay that joins the browser to one mail server's port and
// passes the bytes through unchanged. The browser speaks TLS with the mail
// server itself (lib/mail/), so everything that passes here – sign-in,
// mails, credentials – is encrypted end to end between the browser and the
// mail server; this server sees only when, to which host and how many bytes.
//
// Contract (keep exactly, the browser's client depends on it):
//   1. The browser opens ws(s)://<app>/api/mail/relay with its session
//      cookie. Refused before the upgrade with a plain HTTP status: 404 while
//      the mail client is off, 403 for another Origin or an account that may
//      not use it, 401 without a session, 400 for a malformed upgrade.
//   2. Its first message is text: {"host": string, "port": 993|465|587}.
//   3. The server answers with one text message, {"ok":true} or
//      {"error":"<code>","message":"…"} (then it closes). Codes:
//      bad_request, port_not_allowed, host_invalid, host_denied,
//      address_blocked, dns_failed, connect_failed, connect_timeout,
//      limit_connections, limit_bytes.
//   4. After ok, binary messages carry the raw TCP bytes, both ways. A text
//      message from the browser then is a protocol error (close 1003). The
//      server may send one last text message {"error":"limit_bytes"} before
//      it closes (4429); other closes: 1000 (the mail server closed), 1011
//      (the connection failed), 4401 (the session ended), 4404 (the mail
//      client was switched off), 4408 (idle for 30 minutes).
//   Closing either side closes both.
//
// The server resolves the host itself, refuses internal addresses and the
// administrators' lists (lib/mail-relay-filter.ts) and connects to exactly
// the address it checked – no second lookup between the check and the
// connection. Nothing of the payload is ever logged or kept; there is no
// per-person log of hosts either, only counters without names
// (mailRelayStats).
//
// The WebSocket protocol (RFC 6455) is spoken here directly, without a
// dependency: only what the relay needs – no extensions, no subprotocols,
// frames of at most 1 MiB from the browser.
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { connect, isIP, type Socket } from "node:net";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { appUrl, sessionIdentityFromRequest } from "./auth";
import { aliasOriginAllowed } from "./branding-hosts";
import { mailClientAllowedFor, mailClientPolicy, type MailClientPolicy } from "./mail-client-config";
import { e2eBuild } from "./e2e-build";
import { isMailRelayPort, judgeHost, localName, normalHost } from "./mail-relay-filter";
import { isMailRelayRequest } from "./mail-relay-install";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const MAX_FRAME_BYTES = 1024 * 1024;
const MAX_HELLO_BYTES = 1024;
const MAX_HELLO_PIECES = 64;
export const RELAY_TIMEOUTS = { hello: 15_000, connect: 15_000, idle: 30 * 60_000, recheck: 5 * 60_000 };

export type RelayErrorCode =
  | "bad_request"
  | "port_not_allowed"
  | "host_invalid"
  | "host_denied"
  | "address_blocked"
  | "dns_failed"
  | "connect_failed"
  | "connect_timeout"
  | "limit_connections"
  | "limit_bytes";
const MESSAGES: Record<RelayErrorCode, string> = {
  bad_request: "Expected {\"host\": string, \"port\": 993|465|587} as the first message.",
  port_not_allowed: "Only the ports 993 (IMAP), 465 and 587 (SMTP) are allowed.",
  host_invalid: "This is not a valid host name.",
  host_denied: "The administrators do not allow this mail server.",
  address_blocked: "This mail server's address is inside a private or special network.",
  dns_failed: "The host name could not be resolved.",
  connect_failed: "The mail server could not be reached.",
  connect_timeout: "The mail server did not answer in time.",
  limit_connections: "Too many mail connections at once.",
  limit_bytes: "The daily mail transfer limit is used up.",
};

// ---- Test hooks (never in production) ----

type Lookup = (host: string) => Promise<string[]>;
type TestOptions = { allowLoopback?: boolean; ports?: number[]; lookup?: Lookup; timeouts?: Partial<typeof RELAY_TIMEOUTS>; ca?: string };
let testOptions: TestOptions = {};
// Lets tests reach a local echo server (loopback, another port) and answer
// DNS without the network. Refused in a production build, where nothing
// calls it anyway: it is not reachable from any setting or variable.
export function setMailRelayTestOptions(options: TestOptions) {
  if (process.env.NODE_ENV === "production") throw new Error("Mail relay test options are not available in production.");
  testOptions = { ...options };
}
const timeout = (key: keyof typeof RELAY_TIMEOUTS) => testOptions.timeouts?.[key] ?? RELAY_TIMEOUTS[key];

// The browser specs' and the pull requests' screenshot build only
// (lib/e2e-build.ts): made-up host names of local fake mail servers
// (tests/helpers/fake-mail-server.ts) go to 127.0.0.1, their ports 993, 465
// and 587 to the fakes' ports. Needs both keys of the demo sign-in: the
// build-time constant `e2eBuild` (false, and this code dead, in every other
// build – the Docker image builds with it emptied) and the runtime opt-in
// FLOWPLAN_E2E_DEMO=1 of the specs' servers; then FLOWPLAN_E2E_MAIL_RELAY =
// {"mail.flowplan.test":{"993":40993,"465":40465}, …}. Only names under
// .test, only mail ports; everything else is judged as always.
type E2eMailRoutes = Record<string, Record<string, number>>;
export function e2eMailRoutes(env: Record<string, string | undefined> = process.env, built = e2eBuild): E2eMailRoutes | null {
  if (!built || env.FLOWPLAN_E2E_DEMO !== "1" || !env.FLOWPLAN_E2E_MAIL_RELAY) return null;
  try {
    const parsed = JSON.parse(env.FLOWPLAN_E2E_MAIL_RELAY) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const routes: E2eMailRoutes = {};
    for (const [host, ports] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/.test(host) || !ports || typeof ports !== "object") continue;
      const mapped: Record<string, number> = {};
      for (const [from, to] of Object.entries(ports as Record<string, unknown>))
        if (isMailRelayPort(Number(from)) && typeof to === "number" && Number.isInteger(to) && to > 1024 && to < 65536) mapped[from] = to;
      if (Object.keys(mapped).length) routes[host] = mapped;
    }
    return Object.keys(routes).length ? routes : null;
  } catch {
    return null;
  }
}

// ---- Limits and counters (in this process) ----

const active = new Map<string, number>();
let day = "";
const usage = new Map<string, number>();
const today = () => new Date().toISOString().slice(0, 10);
function usedToday(userId: string) {
  const d = today();
  if (d !== day) {
    day = d;
    usage.clear();
  }
  return usage.get(userId) || 0;
}
function addUsage(userId: string, bytes: number) {
  const now = usedToday(userId) + bytes;
  usage.set(userId, now);
  return now;
}
// Counters without hosts or people: for the monitoring and the tests.
const stats = { opened: 0, refused: 0, bytesUp: 0, bytesDown: 0 };
export function mailRelayStats() {
  let open = 0;
  for (const n of active.values()) open += n;
  return { ...stats, open };
}
// Tests: start from zero.
export function resetMailRelayState() {
  active.clear();
  usage.clear();
  day = "";
  for (const key of Object.keys(stats) as (keyof typeof stats)[]) stats[key] = 0;
}

// ---- HTTP refusals before the upgrade ----

const REASONS: Record<number, string> = { 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 500: "Internal Server Error" };
function refuse(socket: Duplex, status: number) {
  const body = REASONS[status] || "Error";
  if (socket.writable)
    socket.end(`HTTP/1.1 ${status} ${body}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  setTimeout(() => socket.destroy(), 1000).unref();
}

export { isMailRelayRequest } from "./mail-relay-install";

function headersOf(req: IncomingMessage) {
  const h = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) h.append(name, v);
  }
  return h;
}
function originAllowed(headers: Headers) {
  const origin = headers.get("origin");
  if (!origin) return false;
  try {
    if (origin === new URL(appUrl()).origin) return true;
  } catch {}
  return aliasOriginAllowed(origin, headers.get("host"));
}

// The `upgrade` event of the HTTP server, for /api/mail/relay. Returns
// whether the request was the relay's (then the socket is taken).
export function handleMailRelayUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
  if (!isMailRelayRequest(req.url)) return false;
  socket.removeAllListeners("error");
  socket.on("error", () => socket.destroy());
  socket.pause();
  void upgrade(req, socket, head).catch(() => refuse(socket, 500));
  return true;
}

async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
  const policy = await mailClientPolicy().catch(() => null);
  if (!policy) return refuse(socket, 404);
  const key = String(req.headers["sec-websocket-key"] || "");
  if (
    req.method !== "GET" ||
    String(req.headers.upgrade || "").toLowerCase() !== "websocket" ||
    !/\bupgrade\b/i.test(String(req.headers.connection || "")) ||
    String(req.headers["sec-websocket-version"] || "") !== "13" ||
    Buffer.from(key, "base64").length !== 16
  )
    return refuse(socket, 400);
  const headers = headersOf(req);
  if (!originAllowed(headers)) return refuse(socket, 403);
  // Only the session cookie: API tokens never open a relay.
  const fakeRequest = { headers } as Request;
  const user = await sessionIdentityFromRequest(fakeRequest).catch(() => null);
  if (!user) return refuse(socket, 401);
  if (!mailClientAllowedFor(user)) return refuse(socket, 403);
  if (socket.destroyed) return;
  const accept = createHash("sha1").update(key + GUID).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  new Relay(socket, user.id, policy, async () => {
    const [still, now] = await Promise.all([sessionIdentityFromRequest(fakeRequest).catch(() => null), mailClientPolicy().catch(() => null)]);
    return !still || still.id !== user.id ? 4401 : !now ? 4404 : 0;
  }).start(head);
}

// ---- WebSocket frames ----

export function encodeFrame(opcode: number, payload: Buffer) {
  const len = payload.length;
  const header = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
  header[0] = 0x80 | opcode;
  if (len < 126) header[1] = len;
  else if (len < 65536) {
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return [header, payload] as const;
}
const NOTHING = Buffer.alloc(0);
type Frame = { fin: boolean; opcode: number; payload: Buffer };
// Reads masked client frames from a stream of chunks. What has arrived of a
// frame lies in one buffer of its own: a chunk kept as it came holds on to
// the memory of its whole read, however few bytes it brought.
export class FrameReader {
  private buffer: Buffer = NOTHING;
  private start = 0;
  private end = 0;
  // Whether `buffer` is the reader's own; a caller's chunk is only read.
  private own = false;
  constructor(public max = MAX_FRAME_BYTES) {}
  push(chunk: Buffer) {
    const held = this.end - this.start;
    if (!held) return this.hold(chunk, chunk.length, false);
    if (!this.own || this.end + chunk.length > this.buffer.length) {
      // Twice the room needed, so each byte is moved about once.
      const needed = held + chunk.length;
      const to = this.own && needed * 2 <= this.buffer.length ? this.buffer : Buffer.allocUnsafeSlow(needed * 2);
      this.buffer.copy(to, 0, this.start, this.end);
      this.hold(to, held, true);
    }
    chunk.copy(this.buffer, this.end);
    this.end += chunk.length;
  }
  private hold(buffer: Buffer, length: number, own: boolean) {
    this.buffer = buffer;
    this.start = 0;
    this.end = length;
    this.own = own;
  }
  // The next whole frame, null when more bytes are needed; throws a close
  // code (1002 protocol error, 1009 too big) for a frame the relay refuses.
  next(): Frame | null {
    const b = this.buffer.subarray(this.start, this.end);
    if (b.length < 2) return null;
    const fin = (b[0] & 0x80) !== 0;
    if (b[0] & 0x70) throw 1002;
    const opcode = b[0] & 0x0f;
    if (!(b[1] & 0x80)) throw 1002;
    let len = b[1] & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (b.length < 4) return null;
      len = b.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (b.length < 10) return null;
      const big = b.readBigUInt64BE(2);
      if (big > BigInt(this.max)) throw 1009;
      len = Number(big);
      offset = 10;
    }
    if (len > this.max) throw 1009;
    if (opcode >= 8 && (len > 125 || !fin)) throw 1002;
    const size = offset + 4 + len;
    if (b.length < size) return null;
    const mask = b.subarray(offset, offset + 4);
    const payload = Buffer.from(b.subarray(offset + 4, size));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    this.start += size;
    if (this.start === this.end) this.hold(NOTHING, 0, false);
    return { fin, opcode, payload };
  }
}

// ---- One relayed connection ----

class Relay {
  // Until it is connected, no frame is longer than the first message.
  private reader = new FrameReader(MAX_HELLO_BYTES);
  private state: "hello" | "connecting" | "open" | "closed" = "hello";
  private tcp: Socket | null = null;
  private message: { opcode: number; parts: Buffer[]; size: number } | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private idle: ReturnType<typeof setTimeout> | null = null;
  private counted = false;
  // Reading waits until the client has fetched the answers to its pings.
  private pongsWaiting = false;

  constructor(
    private readonly ws: Duplex,
    private readonly userId: string,
    private readonly policy: MailClientPolicy,
    private readonly recheck: () => Promise<number>,
  ) {}

  start(head: Buffer) {
    this.ws.on("data", (chunk: Buffer) => this.onData(chunk));
    this.ws.on("close", () => this.shutdown());
    this.ws.on("end", () => this.shutdown());
    this.ws.on("error", () => this.shutdown());
    this.ws.on("drain", () => {
      this.tcp?.resume();
      if (!this.pongsWaiting) return;
      this.pongsWaiting = false;
      if (!this.tcp?.writableNeedDrain) this.ws.resume();
    });
    this.timers.push(setTimeout(() => this.state === "hello" && this.fail("bad_request"), timeout("hello")));
    const check = setInterval(() => {
      void this.recheck().then((code) => {
        if (code && this.state !== "closed") this.close(code);
      });
    }, timeout("recheck"));
    check.unref?.();
    this.timers.push(check as unknown as ReturnType<typeof setTimeout>);
    if (head.length) this.onData(head);
    this.ws.resume();
  }

  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.close(4408), timeout("idle"));
    this.idle.unref?.();
  }

  private send(opcode: number, payload: Buffer) {
    if (!this.ws.writable) return false;
    const [header, body] = encodeFrame(opcode, payload);
    this.ws.write(header);
    return body.length ? this.ws.write(body) : true;
  }
  private sendJson(value: unknown) {
    this.send(0x1, Buffer.from(JSON.stringify(value)));
  }

  private isClosed() {
    return this.state === "closed";
  }
  private onData(chunk: Buffer) {
    if (this.state === "closed") return;
    this.reader.push(chunk);
    try {
      for (let frame = this.reader.next(); frame; frame = this.isClosed() ? null : this.reader.next()) this.onFrame(frame);
    } catch (code) {
      if (code === 1009 && this.state === "hello") return this.fail("bad_request");
      this.close(typeof code === "number" ? code : 1002);
    }
  }

  private onFrame({ fin, opcode, payload }: Frame) {
    if (opcode === 0x8) {
      // Close: answer with the same code and end.
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
      // Echoed when it is a code one may send (RFC 6455 7.4), else 1000.
      return this.close((code >= 3000 && code < 5000) || [1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011].includes(code) ? code : 1000);
    }
    if (opcode === 0x9) {
      this.send(0xa, payload);
      if (this.ws.writableNeedDrain) {
        this.pongsWaiting = true;
        this.ws.pause();
      }
      return;
    }
    if (opcode === 0xa) return;
    if (opcode !== 0x0 && opcode !== 0x1 && opcode !== 0x2) throw 1002;
    if (opcode === 0x0 && !this.message) throw 1002;
    if (opcode !== 0x0 && this.message) throw 1002;
    const type = opcode === 0x0 ? this.message!.opcode : opcode;
    if (this.state === "open") {
      if (type !== 0x2) throw 1003;
      this.message = fin ? null : { opcode: type, parts: [], size: 0 };
      return this.upstream(payload);
    }
    if (this.state !== "hello" || type !== 0x1) throw 1003;
    const message = this.message ?? { opcode: type, parts: [], size: 0 };
    message.parts.push(payload);
    message.size += payload.length;
    if (message.size > MAX_HELLO_BYTES || message.parts.length > MAX_HELLO_PIECES) return this.fail("bad_request");
    if (!fin) {
      this.message = message;
      return;
    }
    this.message = null;
    void this.hello(Buffer.concat(message.parts).toString("utf8"));
  }

  private upstream(payload: Buffer) {
    if (!this.tcp || !payload.length) return;
    this.touch();
    stats.bytesUp += payload.length;
    if (!this.count(payload.length)) return;
    if (!this.tcp.write(payload)) this.ws.pause();
  }
  // Counts bytes against the daily limit; false (and closed) once over it.
  private count(bytes: number) {
    const used = addUsage(this.userId, bytes);
    if (this.policy.dailyBytes && used > this.policy.dailyBytes) {
      this.sendJson({ error: "limit_bytes", message: MESSAGES.limit_bytes });
      this.close(4429);
      return false;
    }
    return true;
  }

  private async hello(text: string) {
    this.state = "connecting";
    let request: { host?: unknown; port?: unknown };
    try {
      request = JSON.parse(text);
    } catch {
      return this.fail("bad_request");
    }
    if (!request || typeof request !== "object" || Array.isArray(request)) return this.fail("bad_request");
    const port = request.port;
    if (typeof port !== "number" || !Number.isInteger(port)) return this.fail("bad_request");
    if (!isMailRelayPort(port) && !(testOptions.ports ?? []).includes(port)) return this.fail("port_not_allowed");
    const host = normalHost(request.host);
    if (!host || (localName(host) && !testOptions.allowLoopback)) return this.fail("host_invalid");
    const fake = e2eMailRoutes()?.[host]?.[String(port)] ?? null;
    // Limits: connections at once, bytes today.
    if ((active.get(this.userId) || 0) >= this.policy.connections) return this.fail("limit_connections");
    if (this.policy.dailyBytes && usedToday(this.userId) >= this.policy.dailyBytes) return this.fail("limit_bytes");
    active.set(this.userId, (active.get(this.userId) || 0) + 1);
    this.counted = true;
    let addresses: string[];
    try {
      addresses = fake ? ["127.0.0.1"] : isIP(host) ? [host] : await resolve(host);
    } catch {
      return this.fail("dns_failed");
    }
    if (this.state !== "connecting") return;
    const verdict = judgeHost(host, addresses, this.policy, { allowLoopback: testOptions.allowLoopback || !!fake });
    if (!verdict.ok) return this.fail(verdict.code);
    const tcp = await connectFirst(verdict.addresses, fake ?? port, timeout("connect"));
    if (this.state !== "connecting") {
      if (typeof tcp !== "string") tcp.destroy();
      return;
    }
    if (typeof tcp === "string") return this.fail(tcp);
    this.tcp = tcp;
    this.state = "open";
    this.reader.max = MAX_FRAME_BYTES;
    stats.opened++;
    tcp.setNoDelay(true);
    tcp.on("data", (chunk: Buffer) => {
      this.touch();
      stats.bytesDown += chunk.length;
      if (!this.count(chunk.length)) return;
      if (!this.send(0x2, chunk)) tcp.pause();
    });
    tcp.on("drain", () => {
      if (!this.pongsWaiting) this.ws.resume();
    });
    tcp.on("end", () => this.close(1000));
    tcp.on("close", () => this.close(1000));
    tcp.on("error", () => this.close(1011));
    this.sendJson({ ok: true });
    this.touch();
  }

  private fail(code: RelayErrorCode) {
    if (this.state === "closed") return;
    stats.refused++;
    this.sendJson({ error: code, message: MESSAGES[code] });
    this.close(code === "limit_bytes" || code === "limit_connections" ? 4429 : 1008);
  }

  private close(code: number) {
    if (this.state === "closed") return;
    this.state = "closed";
    const payload = Buffer.alloc(2);
    payload.writeUInt16BE(code, 0);
    this.send(0x8, payload);
    this.ws.end();
    setTimeout(() => this.ws.destroy(), 2000).unref();
    this.shutdown();
  }

  private shutdown() {
    if (this.state !== "closed") {
      this.state = "closed";
      this.ws.destroy();
    }
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.tcp?.destroy();
    this.tcp = null;
    if (this.counted) {
      this.counted = false;
      const n = (active.get(this.userId) || 1) - 1;
      if (n > 0) active.set(this.userId, n);
      else active.delete(this.userId);
    }
  }
}

// ---- The server's own connection (#1981, lib/mail-fetch.ts) ----

// For an account whose sign-in a person handed to the server: the same
// ports, host lists, address checks and per-person limits as the relay, and
// also connected to exactly the address that was checked. `count` takes the
// bytes that pass (false: the daily limit is used up), `release` ends it.
// `ca`: the tests' certificate authority, never set in production.
export type MailServerConnection = { socket: Socket; host: string; ca?: string; count: (bytes: number) => boolean; release: () => void };
export async function openMailServer(userId: string, policy: MailClientPolicy, rawHost: string, port: number): Promise<MailServerConnection | RelayErrorCode> {
  if (!isMailRelayPort(port)) return "port_not_allowed";
  const host = normalHost(rawHost);
  // The certificate is checked for a name, so no bare address here.
  if (!host || isIP(host) || (localName(host) && !testOptions.allowLoopback)) return "host_invalid";
  // Counted beside the browser's own, so a check never takes a connection
  // the open mail client needs.
  const key = `server:${userId}`;
  if ((active.get(key) || 0) >= policy.connections) return "limit_connections";
  if (policy.dailyBytes && usedToday(userId) >= policy.dailyBytes) return "limit_bytes";
  active.set(key, (active.get(key) || 0) + 1);
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    const n = (active.get(key) || 1) - 1;
    if (n > 0) active.set(key, n);
    else active.delete(key);
  };
  const refused = (code: RelayErrorCode) => {
    release();
    return code;
  };
  const fake = e2eMailRoutes()?.[host]?.[String(port)] ?? null;
  let addresses: string[];
  try {
    addresses = fake ? ["127.0.0.1"] : await resolve(host);
  } catch {
    return refused("dns_failed");
  }
  const verdict = judgeHost(host, addresses, policy, { allowLoopback: testOptions.allowLoopback || !!fake });
  if (!verdict.ok) return refused(verdict.code);
  const socket = await connectFirst(verdict.addresses, fake ?? testOptions.ports?.[0] ?? port, timeout("connect"));
  if (typeof socket === "string") return refused(socket);
  return {
    socket,
    host,
    ca: testOptions.ca,
    count: (bytes) => {
      const used = addUsage(userId, bytes);
      return !policy.dailyBytes || used <= policy.dailyBytes;
    },
    release: () => {
      socket.destroy();
      release();
    },
  };
}

async function resolve(host: string): Promise<string[]> {
  if (testOptions.lookup) return testOptions.lookup(host);
  const list = await lookup(host, { all: true, order: "verbatim" });
  return list.map((a) => a.address);
}

// Connects to the checked addresses in turn (IPv6 and IPv4 as DNS gave
// them) within one deadline: the first that answers wins. A string is the
// error code.
function connectFirst(addresses: string[], port: number, ms: number): Promise<Socket | "connect_failed" | "connect_timeout"> {
  const deadline = Date.now() + ms;
  return new Promise((done) => {
    let i = 0;
    const attempt = () => {
      const left = deadline - Date.now();
      if (left <= 0) return done("connect_timeout");
      if (i >= addresses.length) return done("connect_failed");
      const address = addresses[i++];
      const socket = connect({ host: address, port, family: isIP(address) });
      const timer = setTimeout(() => {
        socket.destroy();
        done("connect_timeout");
      }, left);
      socket.once("connect", () => {
        clearTimeout(timer);
        socket.removeAllListeners("error");
        done(socket);
      });
      socket.once("error", () => {
        clearTimeout(timer);
        socket.destroy();
        attempt();
      });
    };
    attempt();
  });
}
