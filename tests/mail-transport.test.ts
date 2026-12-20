// The mail client's relay transport (modules/mail/transport.ts) with a fake
// WebSocket: the handshake frame, refusals, bytes both ways, closing, and
// host/port checks before anything is sent; the line reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { memoryPipe, normalizeHost, openRelay, RelayError, StreamReader, type ByteStream, type WebSocketConstructor } from "../modules/mail/transport";

type Listener = (event: { data?: unknown }) => void;

class FakeSocket {
  static last: FakeSocket;
  binaryType = "blob";
  readyState = 0;
  bufferedAmount = 0;
  sent: (string | Uint8Array)[] = [];
  listeners = new Map<string, Listener[]>();
  constructor(readonly url: string) {
    FakeSocket.last = this;
    queueMicrotask(() => {
      this.readyState = 1;
      this.emit("open", {});
    });
  }
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  emit(type: string, event: { data?: unknown }) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  send(data: string | Uint8Array) {
    this.sent.push(data);
    if (!(data instanceof Uint8Array)) queueMicrotask(() => this.emit("message", { data: this.answer }));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit("close", {});
  }
  answer = '{"ok":true}';
}

const Ctor: WebSocketConstructor = FakeSocket;

test("handshake, then bytes both ways, then close", async () => {
  const stream = await openRelay("wss://flowplan.test/api/mail/relay", "IMAP.Example.org", 993, Ctor);
  const socket = FakeSocket.last;
  assert.equal(socket.binaryType, "arraybuffer");
  assert.deepEqual(JSON.parse(z.string().parse(socket.sent[0])), { host: "imap.example.org", port: 993 });
  await stream.write(new Uint8Array([1, 2, 3]));
  assert.deepEqual(socket.sent[1], new Uint8Array([1, 2, 3]));
  socket.emit("message", { data: new Uint8Array([4, 5]).buffer });
  assert.deepEqual(await stream.read(), new Uint8Array([4, 5]));
  socket.close();
  assert.equal(await stream.read(), null);
  await assert.rejects(stream.write(new Uint8Array([1])), RelayError);
});

test("the relay's refusal comes back as a RelayError with its code", async () => {
  const Refusing: WebSocketConstructor = class extends FakeSocket {
    answer = '{"error":"blocked_host","message":"Private addresses are not allowed"}';
  };
  await assert.rejects(openRelay("wss://x.test/r", "mail.example.org", 587, Refusing), (e: Error) => e instanceof RelayError && e.code === "blocked_host" && /Private/.test(e.message));
});

test("a text frame after the handshake ends the stream with an error", async () => {
  const stream = await openRelay("wss://x.test/r", "mail.example.org", 465, Ctor);
  FakeSocket.last.emit("message", { data: "oops" });
  await assert.rejects(stream.read(), /Unexpected text/);
});

type AnyPortRelay = { open(url: string, host: string, port: number, WebSocketCtor?: WebSocketConstructor): Promise<ByteStream> };
const anyPortRelay: AnyPortRelay = { open: openRelay };

test("hosts and ports are checked before connecting", async () => {
  await assert.rejects(openRelay("wss://x.test/r", "10.0.0.1", 993, Ctor), (e: Error) => e instanceof RelayError && e.code === "invalid_host");
  await assert.rejects(openRelay("wss://x.test/r", "localhost", 993, Ctor), /Not a host name/);
  await assert.rejects(anyPortRelay.open("wss://x.test/r", "mail.example.org", 25, Ctor), (e: Error) => e instanceof RelayError && e.code === "invalid_port");
  assert.equal(normalizeHost("Mail.Example.ORG."), "mail.example.org");
  assert.equal(normalizeHost("user@mail.example.org"), null);
  assert.equal(normalizeHost("mail.example.org:993"), null);
  assert.equal(normalizeHost("[::1]"), null);
});

test("the reader splits lines and fixed lengths across chunk borders", async () => {
  const [a, b] = memoryPipe();
  const reader = new StreamReader(b);
  const writing = (async () => {
    for (const part of ["A1 O", "K\r", "\nxy", "zLINE2\n", "tail"]) await a.write(new TextEncoder().encode(part));
    a.close();
  })();
  assert.equal(await reader.readLine(), "A1 OK");
  assert.deepEqual(await reader.readBytes(3), new TextEncoder().encode("xyz"));
  assert.equal(await reader.readLine(), "LINE2");
  await assert.rejects(reader.readLine(), /middle of a line/);
  await writing;
});
