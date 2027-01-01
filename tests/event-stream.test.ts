// The live channels' answer (lib/event-stream.ts), written to a connection
// the way Next.js does it: a browser that left before the stream started, a
// device that no longer reads, and one that reads slowly but does.
import { after, test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-event-stream-"));
const { eventStream, MAX_WAITING, MOST_WAITING, UNREAD_MS } = await import("../lib/event-stream");
type EventStream = import("../lib/event-stream").EventStream;
const next = createRequire(import.meta.url);
const { pipeToNodeResponse } = next("next/dist/server/pipe-readable") as { pipeToNodeResponse: (body: ReadableStream, res: object) => Promise<void> };
const { signalFromNodeResponse } = next("next/dist/server/web/spec-extension/adapters/next-request") as { signalFromNodeResponse: (res: object) => AbortSignal };

// A stream and what became of it.
function watched() {
  const seen = { opened: 0, closed: 0, left: 0, stream: null as EventStream | null };
  const answer = (req: Request) =>
    eventStream(
      req,
      (stream) => {
        seen.opened++;
        seen.stream = stream;
        stream.send(`data: {"type":"ready"}\n\n`);
        return () => void seen.closed++;
      },
      { headers: { "Referrer-Policy": "no-referrer" }, left: () => void seen.left++ },
    );
  return { seen, answer };
}
const until = async (what: () => boolean, message: string) => {
  for (let i = 0; i < 400; i++) {
    if (what()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(message);
};
// Also those of a test that failed half-way: an open one keeps the process.
const servers: Server[] = [];
after(() => servers.forEach((server) => (server.closeAllConnections(), server.close())));
async function serve(answer: (req: Request) => Response, checked: () => Promise<void> = async () => {}) {
  const piped: Promise<unknown>[] = [];
  const answers: ServerResponse[] = [];
  const server = createServer((_, res) => {
    answers.push(res);
    const signal = signalFromNodeResponse(res);
    void checked().then(() => {
      const response = answer(new Request("http://localhost/live", { signal }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      piped.push(pipeToNodeResponse(response.body!, res).catch((e) => e));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const open = () => {
    const req = request({ port, host: "127.0.0.1", agent: false });
    const response = new Promise<IncomingMessage>((r, failed) => req.on("response", r).on("error", failed));
    response.catch(() => {});
    req.end();
    return { req, response };
  };
  return { open, piped, answers, close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))) };
}

test("events arrive as they are sent; the browser closing ends it once", async () => {
  const { seen, answer } = watched();
  const server = await serve(answer);
  const { req, response } = server.open();
  const res = await response;
  assert.equal(res.headers["content-type"], "text/event-stream; charset=utf-8");
  assert.equal(res.headers["referrer-policy"], "no-referrer");
  let text = "";
  res.setEncoding("utf8").on("data", (d) => (text += d)).on("error", () => {});
  await until(() => text.includes("ready"), "the first event");
  seen.stream!.send(`data: {"type":"späť"}\n\n`);
  await until(() => text.includes("späť"), "the second event");
  assert.deepEqual([seen.closed, seen.left], [0, 0]);
  req.destroy();
  await until(() => seen.closed === 1 && seen.left === 1, "ended with the connection");
  assert.throws(() => seen.stream!.send("data: x\n\n"), "nobody is told any more");
  seen.stream!.stop();
  assert.deepEqual([seen.opened, seen.closed, seen.left], [1, 1, 1]);
  await server.close();
});

test("a browser that left while its rights were checked opens nothing", async () => {
  const { seen, answer } = watched();
  let checking = () => {},
    done = () => {};
  const started = new Promise<void>((r) => (checking = r));
  const server = await serve(answer, async () => {
    checking();
    await new Promise<void>((r) => (done = r));
  });
  const { req } = server.open();
  await started;
  req.destroy();
  await new Promise((r) => setTimeout(r, 50));
  done();
  await until(() => seen.left === 1, "its departure is known");
  assert.deepEqual([seen.opened, seen.closed], [0, 0]);
  await server.close();
});

test("the server ending it closes the answer and is no departure", async () => {
  const { seen, answer } = watched();
  const server = await serve(answer);
  const res = await server.open().response;
  const ended = new Promise((r) => res.on("end", r));
  res.resume();
  await until(() => !!seen.stream, "opened");
  seen.stream!.stop();
  await ended;
  assert.deepEqual([seen.closed, seen.left], [1, 0]);
  await server.close();
});

test("ended while it is being opened: what was registered is undone", async () => {
  let closed = 0;
  const response = eventStream(new Request("http://localhost/"), ({ send, stop }) => {
    send("data: gone\n\n");
    stop();
    return () => void closed++;
  });
  assert.equal(await response.text(), "data: gone\n\n");
  assert.equal(closed, 1);
  assert.throws(() => eventStream(new Request("http://localhost/"), () => { throw new Error("refused"); }), /refused/);
});

test("a device that no longer reads is cut, its queue dropped – and hears of it when it is back", async (t) => {
  const { seen, answer } = watched();
  const server = await serve(answer);
  const { response } = server.open();
  const res = await response;
  // The connection stays, nobody reads.
  res.pause();
  const chunk = `data: ${"x".repeat(200_000)}\n\n`;
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let sent = 0;
  const send = async () => {
    seen.stream!.send(chunk);
    sent += chunk.length;
    await new Promise((r) => setImmediate(r));
  };
  // What the connection itself takes (its buffers, as large as the machine
  // makes them), then what waits here: more than MAX_WAITING, less than
  // MOST_WAITING.
  for (let full = 0; full < 20; ) {
    if (server.answers[0].writableNeedDrain) full++;
    else full = 0;
    if (full) await new Promise((r) => setTimeout(r, 5));
    else await send();
  }
  for (let i = 0; i < 30; i++) await send();
  assert.equal(seen.closed, 0, "not for a moment's silence");
  mock.timers.tick(UNREAD_MS + 1);
  seen.stream!.send(": ping\n\n");
  assert.equal(seen.closed, 1, "cut after a long one");
  assert.throws(() => seen.stream!.send(": ping\n\n"));
  // Back: the connection ends, so the browser opens a new one.
  let got = 0;
  const ended = new Promise<void>((r) => res.on("close", r));
  res.on("error", () => {});
  res.on("data", (d: Buffer) => (got += d.length));
  res.resume();
  await ended;
  assert.ok(got < sent - MAX_WAITING, "what waited is gone");
  assert.deepEqual(await Promise.all(server.piped), [undefined], "no error in the server's log");
  await server.close();
});

test("one large event, and a slow but steady reader, are no reason", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { seen, answer } = watched();
  const reader = answer(new Request("http://localhost/")).body!.getReader();
  const large = `data: ${"x".repeat(3 * MAX_WAITING)}\n\n`;
  await reader.read();
  // Quiet for long, then several large ones at once (a big paste, the
  // catch-up of a long document).
  mock.timers.tick(10 * UNREAD_MS);
  seen.stream!.send(": ping\n\n");
  for (let i = 0; i < 3; i++) seen.stream!.send(large);
  assert.equal(seen.closed, 0);
  // Always more than the limit waiting, one event read now and then.
  for (let i = 0; i < 20; i++) {
    await reader.read();
    mock.timers.tick(UNREAD_MS - 1000);
    seen.stream!.send(large);
  }
  assert.equal(seen.closed, 0);
  mock.timers.tick(UNREAD_MS + 1);
  seen.stream!.send(": ping\n\n");
  assert.equal(seen.closed, 1, "it stopped reading");
});

test("read for ever more slowly than events come: what waits has an end", async () => {
  const { seen, answer } = watched();
  const reader = answer(new Request("http://localhost/")).body!.getReader();
  const event = `data: ${"x".repeat(100_000)}\n\n`;
  await reader.read();
  // One event of its own may be larger than all that may wait.
  seen.stream!.send(`data: ${"x".repeat(MOST_WAITING)}\n\n`);
  assert.equal(seen.closed, 0);
  await reader.read();
  // Three come while one is read.
  let sent = 0;
  while (!seen.closed && sent < 3 * MOST_WAITING) {
    for (let i = 0; i < 3 && !seen.closed; i++) {
      seen.stream!.send(event);
      sent += event.length;
    }
    if (!seen.closed) await reader.read();
  }
  assert.equal(seen.closed, 1);
  assert.ok(sent > MOST_WAITING && sent < 2 * MOST_WAITING, `cut after ${sent} bytes`);
  await assert.rejects(reader.read(), { name: "AbortError" });
});

test("every live channel is opened with it", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
  const own = files("app/api").filter((f) => /["']Content-Type["']:\s*["'`]text\/event-stream/i.test(readFileSync(f, "utf8")));
  assert.deepEqual(own, []);
});
