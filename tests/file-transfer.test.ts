// Moving a file between spaces while the connection comes and goes
// (modules/files/file-transfer.ts): one copy, and the truth about what arrived.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileTransfer, OriginalLeft } from "../modules/files/file-transfer";

const lost = () => new TypeError("Failed to fetch");
const signal = new AbortController().signal;
// A server that knows files by the id they were sent under, as
// modules/offline/client-ids.ts claimFileId.
function place(options: { reads?: (Error | null)[]; sends?: ("lost" | "answer lost" | null)[]; trash?: (Error | null)[] } = {}) {
  const there = new Set<string>();
  const log: string[] = [];
  const run = fileTransfer({
    read: async () => {
      log.push("read");
      const error = options.reads?.shift();
      if (error) throw error;
      return "content";
    },
    send: async (_content, id) => {
      const problem = options.sends?.shift();
      log.push("send");
      if (problem !== "lost") there.add(id);
      if (problem) throw new Error("No connection.");
    },
    after: [
      async () => {
        log.push("trash");
        const error = options.trash?.shift();
        if (error) throw error;
      },
      async () => { log.push("purge"); },
    ],
    wait: async () => {},
  });
  return { run: () => run(signal, () => {}), there, log };
}

test("a copy whose answer was lost is not made a second time", async () => {
  const moved = place({ sends: ["answer lost", "lost", null] });
  await assert.rejects(moved.run(), (e) => !(e instanceof OriginalLeft));
  assert.equal(moved.there.size, 1);
  await assert.rejects(moved.run());
  await moved.run();
  assert.equal(moved.there.size, 1);
  assert.deepEqual(moved.log.slice(-2), ["trash", "purge"]);
});

test("a short loss while reading or removing the original passes by itself", async () => {
  const moved = place({ reads: [lost(), lost()], trash: [lost(), null] });
  await moved.run();
  assert.deepEqual(moved.log, ["read", "read", "read", "send", "trash", "trash", "purge"]);
});

test("arrived, but the original was left: told apart, and only the rest is repeated", async () => {
  const moved = place({ trash: Array.from({ length: 5 }, lost) });
  await assert.rejects(moved.run(), (e) => e instanceof OriginalLeft && e.cause instanceof TypeError);
  moved.log.length = 0;
  await moved.run();
  assert.deepEqual(moved.log, ["trash", "purge"]);
  // A refusal is not repeated.
  const refused = place({ trash: [new Error("Seite ist schreibgeschützt")] });
  await assert.rejects(refused.run(), (e) => e instanceof OriginalLeft && e.message === "Seite ist schreibgeschützt");
  assert.deepEqual(refused.log, ["read", "send", "trash"]);
});
