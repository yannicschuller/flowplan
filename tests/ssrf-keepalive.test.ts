import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createServer as createHttpServer } from "node:http";
import dns from "node:dns";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tcpAddress } from "./helpers/tcp-address";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ssrf-"));
const { safeFetch, safeSend } = await import("../modules/platform/safe-fetch");

// A self-signed certificate for localhost, made for this run.
function certificate() {
  try {
    const dir = mkdtempSync(join(tmpdir(), "flowplan-ssrf-cert-"));
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")],
      { stdio: "ignore" },
    );
    return { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) };
  } catch {
    return null;
  }
}
const tls = certificate();

test("an untrusted request never reuses a connection a trusted one opened to an internal host", { skip: !tls && "openssl missing" }, async () => {
  let connections = 0;
  const server = createServer(tls!, (_req, res) => res.end("internal"));
  server.on("connection", () => connections++);
  // All local addresses: "localhost" resolves to ::1 first on some hosts (CI).
  await new Promise<void>((done) => server.listen(0, done));
  const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  try {
    const url = `https://localhost:${tcpAddress(server.address()).port}/`;
    await assert.rejects(safeFetch(url), /Interne/);
    // What is checked is the connection count, not the speed: a busy CI
    // runner once paused this local TLS exchange past the default 5 s.
    assert.equal((await safeFetch(url, { allowPrivate: true, timeout: 30_000 })).body, "internal");
    await assert.rejects(safeFetch(url), /Interne/);
    await assert.rejects(safeSend(url, "", {}), /Interne/);
    assert.equal(connections, 1);
  } finally {
    if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
    server.closeAllConnections();
    server.close();
  }
});

test("safeSend refuses internal IP addresses, which skip the lookup", async () => {
  for (const url of ["https://127.0.0.1:1/", "https://[::1]:1/", "https://[::ffff:169.254.169.254]/"])
    await assert.rejects(safeSend(url, "{}", {}), /Interne/, url);
});

const localhost = await dns.promises.lookup("localhost", { all: true });
const families = new Set(localhost.map((a) => a.family));

test("a name with an IPv6 and an IPv4 address connects when the server answers on one family only", { skip: families.size < 2 && !process.env.CI && "localhost has one address family here" }, async () => {
  // On CI a single family fails instead of skipping, so the check never goes quiet there.
  assert.equal(families.size, 2, "localhost must resolve to ::1 and 127.0.0.1");
  // "localhost" (::1 and 127.0.0.1), a server on each address alone: one comes
  // second, and every checked address goes to the connection (happy
  // eyeballs), not just the first – which would be refused.
  for (const { address } of localhost) {
    const server = createHttpServer((_req, res) => res.end(address));
    await new Promise<void>((done) => server.listen(0, address, done));
    try {
      const port = tcpAddress(server.address()).port;
      const answer = await safeSend(`http://localhost:${port}/`, "", {}, { method: "GET", allowPrivate: true, maxBytes: 100 });
      assert.equal(answer.body, address);
      // The check still covers every address: an internal one refuses the name.
      await assert.rejects(safeSend(`https://localhost:${port}/`, "", {}), /Interne/);
    } finally {
      server.close();
    }
  }
});
