// The link check's probe (#1176, modules/platform/safe-fetch.ts probeUrl)
// against a local server: status and redirects without reading a body, one
// deadline across hops, and the address checks of every hop.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tcpAddress } from "./helpers/tcp-address";
// Refused addresses are recorded as security events: in a data folder of this run.
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-probe-"));
const { probeUrl } = await import("../modules/platform/safe-fetch");
// Opened beforehand: the first event opened the database inside a probe, and on
// a slow machine that took the whole deadline.
await (await import("../modules/platform/db-driver")).startOpening();

const routes = new Map<string, (res: ServerResponse) => void>(Object.entries({
  "/ok": (res) => res.end("hello"),
  "/missing": (res) => {
    res.statusCode = 404;
    res.end();
  },
  "/relative": (res) => {
    res.writeHead(301, { location: "/absolute" });
    res.end();
  },
  "/absolute": (res) => {
    res.writeHead(302, { location: `${base}/ok` });
    res.end();
  },
  "/gone-after": (res) => {
    res.writeHead(301, { location: "/missing" });
    res.end();
  },
  "/loop": (res) => {
    res.writeHead(302, { location: "/loop" });
    res.end();
  },
  "/slow-hop": (res) => {
    setTimeout(() => {
      res.writeHead(302, { location: "/slow-hop" });
      res.end();
    }, 120);
  },
  "/forever": (res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    const tick = setInterval(() => res.write("x".repeat(1024)), 5);
    res.on("close", () => clearInterval(tick));
  },
  "/private": (res) => {
    res.writeHead(302, { location: "http://10.0.0.1/" });
    res.end();
  },
  "/no-location": (res) => {
    res.statusCode = 302;
    res.end();
  },
  "/bad-location": (res) => {
    res.writeHead(302, { location: "http://[::1" });
    res.end();
  },
  "/to-ftp": (res) => {
    res.writeHead(302, { location: "ftp://example.org/x" });
    res.end();
  },
}));
const server = createServer((req, res) => {
  const route = routes.get(req.url || "");
  if (route) route(res);
  else {
    res.statusCode = 500;
    res.end();
  }
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${tcpAddress(server.address()).port}`;
after(() => server.close());
const local = { allowPrivate: true };

test("200 and 404 come back as they are, without following anything", async () => {
  assert.deepEqual(await probeUrl(`${base}/ok`, local), { status: 200, finalUrl: `${base}/ok`, redirects: 0 });
  assert.deepEqual(await probeUrl(`${base}/missing`, local), { status: 404, finalUrl: `${base}/missing`, redirects: 0 });
});

test("a relative and an absolute redirect are followed to the end", async () => {
  assert.deepEqual(await probeUrl(`${base}/relative`, local), { status: 200, finalUrl: `${base}/ok`, redirects: 2 });
  assert.deepEqual(await probeUrl(`${base}/gone-after`, local), { status: 404, finalUrl: `${base}/missing`, redirects: 1 });
});

test("a redirect loop ends as too_many_redirects", async () => {
  const probe = await probeUrl(`${base}/loop`, { ...local, hops: 3 });
  assert.equal(probe.failure, "too_many_redirects");
  assert.equal(probe.redirects, 3);
});

test("one deadline covers every hop", async () => {
  const started = Date.now();
  // Each hop takes 120 ms, under the 300 ms deadline on its own.
  const probe = await probeUrl(`${base}/slow-hop`, { ...local, deadline: 300, hops: 10 });
  assert.equal(probe.failure, "timeout");
  assert.ok(Date.now() - started < 1000, "the deadline is not per hop");
});

test("the body is not read: a server streaming forever still gets an answer", async () => {
  const probe = await probeUrl(`${base}/forever`, { ...local, deadline: 2000 });
  assert.deepEqual(probe, { status: 200, finalUrl: `${base}/forever`, redirects: 0 });
});

test("a terminal 3xx without a Location and a malformed Location", async () => {
  assert.deepEqual(await probeUrl(`${base}/no-location`, local), { status: 302, finalUrl: `${base}/no-location`, redirects: 0 });
  const bad = await probeUrl(`${base}/bad-location`, local);
  assert.equal(bad.failure, "invalid");
  assert.equal((await probeUrl(`${base}/to-ftp`, local)).failure, "invalid");
});

test("internal addresses are refused: literal, behind a redirect and by DNS name", async () => {
  // Without allowPrivate the local server itself is refused.
  assert.equal((await probeUrl(`${base}/ok`)).failure, "blocked");
  assert.equal((await probeUrl("http://[::1]/")).failure, "blocked");
  // A DNS name that resolves to a private address.
  const port = tcpAddress(server.address()).port;
  assert.equal((await probeUrl(`http://localhost:${port}/ok`)).failure, "blocked");
  // A public start (here: the test server counts as public) redirecting to a private address.
  const onlyTenIsPrivate = (address: string) => address.startsWith("10.");
  const probe = await probeUrl(`${base}/private`, { blocked: onlyTenIsPrivate });
  assert.equal(probe.failure, "blocked");
  assert.equal(probe.finalUrl, "http://10.0.0.1/");
  assert.equal(probe.redirects, 1);
});

test("credentials, other protocols and malformed addresses are refused", async () => {
  assert.equal((await probeUrl(`http://user:pw@127.0.0.1/ok`, local)).failure, "invalid");
  assert.equal((await probeUrl("ftp://example.org/", local)).failure, "invalid");
  assert.equal((await probeUrl("javascript:alert(1)", local)).failure, "invalid");
  assert.equal((await probeUrl("not a url", local)).failure, "invalid");
});
