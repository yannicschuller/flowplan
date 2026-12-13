import assert from "node:assert/strict";
import { test } from "node:test";
import { tcpAddress } from "./helpers/tcp-address";

test("a TCP address keeps its identity and accepts port zero", () => {
  const address = { address: "127.0.0.1", family: "IPv4", port: 0 };
  assert.strictEqual(tcpAddress(address), address);
  assert.equal(address.port, 0);
});

test("an unbound server or a pipe has no TCP address", () => {
  assert.throws(() => tcpAddress(null), /Expected a listening TCP server/);
  assert.throws(() => tcpAddress("test.sock"), /Expected a listening TCP server/);
});
