import assert from "node:assert/strict";
import { connect } from "node:tls";
import test from "node:test";
import { FakeMailServer } from "./helpers/fake-mail-server";
import { hasOpenssl } from "./helpers/mail-net";

// The browser may be connecting at the very moment a mail spec ends: a
// connection still in its handshake must not keep close() waiting forever.
test("the fake mail server closes while connections are being made", { skip: !hasOpenssl, timeout: 30_000 }, async () => {
  for (let round = 0; round < 5; round++) {
    const fake = await FakeMailServer.start({ host: "close.flowplan.test", user: "anna@close.flowplan.test", password: "geheim" });
    const clients = Array.from({ length: 8 }, () => {
      const client = connect({ host: "127.0.0.1", port: fake.imapPort, servername: "close.flowplan.test", ca: fake.caPem });
      client.on("error", () => {});
      return client;
    });
    await new Promise((resolve) => clients[0].once("connect", resolve));
    let timer: NodeJS.Timeout | undefined;
    const closed = await Promise.race([
      fake.close().then(() => true),
      new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), 4000))),
    ]);
    clearTimeout(timer);
    for (const client of clients) client.destroy();
    assert.ok(closed, `round ${round}: close() still waits`);
  }
});
