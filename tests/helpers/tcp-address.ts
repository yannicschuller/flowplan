import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";

export function tcpAddress(address: AddressInfo | string | null): AddressInfo {
  assert.ok(address instanceof Object, "Expected a listening TCP server");
  return address;
}
