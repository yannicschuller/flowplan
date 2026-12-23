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
  const shared = globalThis as unknown as Record<"flowplanCallExtras" | "flowplanCallTicks" | "flowplanCallRingHooks", Map<string, unknown>>;
  await import("../modules/api/server-core");
  const { loadExtras } = await import("../modules/calls/extras");
  // Loaded when first needed.
  await Promise.all([loadExtras(), import("../modules/calls/media")]);
  const lists = () => ({ extras: [...shared.flowplanCallExtras.keys()].sort(), ticks: [...shared.flowplanCallTicks.keys()].sort(), rings: [...shared.flowplanCallRingHooks.keys()].sort() });
  const before = lists();
  assert.deepEqual(before, { extras: ["guests", "rooms", "shares"], ticks: ["media", "recording", "rooms"], rings: ["chat", "history"] });
  const guests = shared.flowplanCallExtras.get("guests");
  // The second copy, as the other bundle has it.
  for (const file of ["scheduling/guest-call", "displays/call-rooms", "displays/share", "calls/recording", "calls/media", "calls/history", "chat-calls"]) await import(`../lib/${file}.ts?copy=2`);
  assert.notEqual(shared.flowplanCallExtras.get("guests"), guests, "it is a copy of its own");
  assert.deepEqual(lists(), before);
});
