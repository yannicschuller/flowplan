// The browser mail client's TLS (modules/mail/tls.ts, subtls) against Node's TLS
// server on localhost, with a throwaway test CA: a good certificate works,
// an untrusted CA, the wrong host and an IP address are refused, and the
// bundled Mozilla roots load and cannot be swapped outside tests; SMTP
// STARTTLS and IMAP over TLS end to end.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, TLSSocket } from "node:tls";
import { z } from "zod";
import { createServer as createNetServer, type AddressInfo, type Server as NetServer } from "node:net";
import { connectLocal, hasOpenssl, makeTestPki } from "./helpers/mail-net";
import { setTestRootsForTesting, startTlsClient } from "../modules/mail/tls";
import { SmtpClient } from "../modules/mail/smtp";
import { ImapClient } from "../modules/mail/imap";

Reflect.set(process.env, "NODE_ENV", "test");

const HOST = "mail.flowplan.test";
const pki = hasOpenssl ? makeTestPki(HOST) : null;
const servers: NetServer[] = [];
const listening = z.object({ port: z.number() });
const portOf = (server: { address(): AddressInfo | string | null }) => listening.parse(server.address()).port;
after(() => {
  for (const server of servers) server.close();
});

function echoServer(key: string, cert: string): Promise<number> {
  const server = createServer({ key, cert, minVersion: "TLSv1.3" }, (socket) => {
    socket.write("* OK hello\r\n");
    socket.on("data", (data) => socket.write(data));
    socket.on("error", () => {});
  });
  server.on("tlsClientError", () => {});
  servers.push(server);
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(portOf(server))));
}

const text = (bytes: Uint8Array | null) => new TextDecoder().decode(bytes ?? new Uint8Array());

test("a certificate from a trusted CA for the host works both ways", { skip: !pki }, async () => {
  setTestRootsForTesting(pki!.caPem);
  const port = await echoServer(pki!.key, pki!.cert);
  const tls = await startTlsClient(await connectLocal(port), HOST);
  assert.equal(text(await tls.read()), "* OK hello\r\n");
  await tls.write(new TextEncoder().encode("a NOOP\r\n"));
  assert.equal(text(await tls.read()), "a NOOP\r\n");
  assert.deepEqual(tls.peer.subjectAltNames, [HOST]);
  tls.close();
});

test("a certificate from an untrusted CA is refused", { skip: !pki }, async () => {
  setTestRootsForTesting(pki!.caPem);
  const port = await echoServer(pki!.rogueKey, pki!.rogueCert);
  await assert.rejects(startTlsClient(await connectLocal(port), HOST), /TLS failed/);
});

test("a trusted certificate for another host is refused", { skip: !pki }, async () => {
  setTestRootsForTesting(pki!.caPem);
  const port = await echoServer(pki!.otherHostKey, pki!.otherHostCert);
  await assert.rejects(startTlsClient(await connectLocal(port), HOST), /subjectAltName|not for/);
});

test("the bundled roots do not trust the test CA", { skip: !pki }, async () => {
  setTestRootsForTesting(null);
  const port = await echoServer(pki!.key, pki!.cert);
  await assert.rejects(startTlsClient(await connectLocal(port), HOST), /TLS failed/);
});

test("IP addresses and odd names are not accepted as hosts", async () => {
  const never = { read: async () => null, write: async () => {}, close() {} };
  await assert.rejects(startTlsClient(never, "127.0.0.1"), /Not a host name/);
  await assert.rejects(startTlsClient(never, "localhost"), /Not a host name/);
  await assert.rejects(startTlsClient(never, "a b.example"), /Not a host name/);
});

test("the test roots cannot be set outside a test run", () => {
  Reflect.set(process.env, "NODE_ENV", "production");
  try {
    assert.throws(() => setTestRootsForTesting("x"), /only be set in tests/);
  } finally {
    Reflect.set(process.env, "NODE_ENV", "test");
  }
});

test("the bundled Mozilla root database parses", async () => {
  const { ROOT_INDEX, ROOT_DATA_BASE64 } = await import("../modules/mail/roots.generated");
  assert.ok(ROOT_INDEX.offsets.length > 100);
  assert.equal(atob(ROOT_DATA_BASE64).length, ROOT_INDEX.offsets[ROOT_INDEX.offsets.length - 1]);
  assert.ok(Object.keys(ROOT_INDEX.subjects).some((subject) => subject.includes("ISRG Root X1")));
});

test("SMTP on port 587: STARTTLS upgrades the same connection with subtls", { skip: !pki }, async () => {
  setTestRootsForTesting(pki!.caPem);
  const seen: string[] = [];
  const server = createNetServer((socket) => {
    socket.on("error", () => {});
    socket.write("220 mail.flowplan.test ESMTP\r\n");
    let buffer = "";
    const plain = (data: Buffer) => {
      buffer += data.toString("latin1");
      while (buffer.includes("\r\n")) {
        const line = buffer.slice(0, buffer.indexOf("\r\n"));
        buffer = buffer.slice(line.length + 2);
        seen.push(`plain:${line}`);
        if (line.startsWith("EHLO")) socket.write("250-mail.flowplan.test\r\n250 STARTTLS\r\n");
        else if (line === "STARTTLS") {
          socket.off("data", plain);
          socket.write("220 2.0.0 Ready\r\n", () => {
            const secure = new TLSSocket(socket, { isServer: true, key: pki!.key, cert: pki!.cert });
            secure.on("error", () => {});
            let tlsBuffer = "";
            secure.on("data", (chunk: Buffer) => {
              tlsBuffer += chunk.toString("latin1");
              while (tlsBuffer.includes("\r\n")) {
                const command = tlsBuffer.slice(0, tlsBuffer.indexOf("\r\n"));
                tlsBuffer = tlsBuffer.slice(command.length + 2);
                seen.push(`tls:${command.split(" ").slice(0, 2).join(" ")}`);
                if (command.startsWith("EHLO")) secure.write("250-mail.flowplan.test\r\n250 AUTH PLAIN\r\n");
                else if (command.startsWith("AUTH PLAIN")) secure.write("235 2.7.0 ok\r\n");
                else if (command === "QUIT") secure.end("221 bye\r\n");
              }
            });
          });
        }
      }
    };
    socket.on("data", plain);
  });
  servers.push(server);
  const port = await new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve(portOf(server))));
  const smtp = await SmtpClient.connect(await connectLocal(port), { host: HOST, secure: false });
  assert.equal(smtp.isSecure, true);
  await smtp.login("me", "secret");
  await smtp.quit();
  assert.deepEqual(seen, ["plain:EHLO [127.0.0.1]", "plain:STARTTLS", "tls:EHLO [127.0.0.1]", "tls:AUTH PLAIN", "tls:QUIT"]);
});

test("IMAP over implicit TLS (port 993)", { skip: !pki }, async () => {
  setTestRootsForTesting(pki!.caPem);
  const server = createServer({ key: pki!.key, cert: pki!.cert }, (socket) => {
    socket.on("error", () => {});
    socket.write("* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] ready\r\n");
    socket.on("data", (data: Buffer) => {
      const [tag, command] = data.toString().trim().split(" ");
      if (command === "NOOP") socket.write(`* 3 EXISTS\r\n${tag} OK done\r\n`);
      if (command === "LOGOUT") socket.end(`* BYE\r\n${tag} OK bye\r\n`);
    });
  });
  servers.push(server);
  const port = await new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve(portOf(server))));
  const imap = await ImapClient.connect(await startTlsClient(await connectLocal(port), HOST));
  assert.ok(imap.has("AUTH=PLAIN"));
  await imap.noop();
  await imap.logout();
});
