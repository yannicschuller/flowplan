// The build may load a server module twice: the server's start and the API
// route each have a copy (modules/api/server-core.ts), in one process with one
// globalThis. What registers itself with the calls must then still be there
// once: a guest was shown twice from the first round of the timed jobs on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-call-registries-"));

test("a module loaded twice registers with the calls once", async () => {
  type Registry = ReadonlyMap<string, object>;
  const shared: typeof globalThis & { flowplanCallExtras?: Registry; flowplanCallTicks?: Registry; flowplanCallRingHooks?: Registry } = globalThis;
  const names = (registry: Registry | undefined) => [...registry!.keys()].sort();
  await import("../modules/api/server-core");
  const { loadExtras } = await import("../modules/calls/extras");
  // Loaded when first needed.
  await Promise.all([loadExtras(), import("../modules/calls/media")]);
  const lists = () => ({ extras: names(shared.flowplanCallExtras), ticks: names(shared.flowplanCallTicks), rings: names(shared.flowplanCallRingHooks) });
  const before = lists();
  assert.deepEqual(before, { extras: ["guests", "rooms", "shares"], ticks: ["media", "recording", "rooms"], rings: ["chat", "history"] });
  const guests = shared.flowplanCallExtras!.get("guests");
  // The second copy, as the other bundle has it.
  for (const file of ["calls/guest-extras", "displays/call-rooms", "displays/share", "calls/recording", "calls/media", "calls/history", "chat/chat-calls"]) await import(`../modules/${file}.ts?copy=2`);
  assert.notEqual(shared.flowplanCallExtras!.get("guests"), guests, "it is a copy of its own");
  assert.deepEqual(lists(), before);
});
