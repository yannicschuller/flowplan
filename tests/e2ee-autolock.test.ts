// The auto-lock of encrypted spaces (modules/auth/ui/e2ee-store.ts): it waits for
// a running call and counts anew after it.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

test("a call keeps encrypted spaces open; after it the time counts anew", async () => {
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 1_800_000_000_000 });
  const events: string[] = [];
  Object.assign(globalThis, { window: { addEventListener() {}, dispatchEvent: (e: Event) => events.push(e.type) } });
  try {
    const e2ee = await import("../modules/auth/e2ee");
    const store = await import("../modules/auth/ui/e2ee-store");
    const minutes = async (n: number) => {
      for (let i = 0; i < n * 4; i++) {
        mock.timers.tick(15_000);
        await Promise.resolve();
      }
      await new Promise((done) => setImmediate(done));
    };
    const locked = () => events.includes("flowplan:e2ee-locked");
    const made = await e2ee.createIdentity("correct horse battery");
    mock.method(globalThis, "fetch", async () => Response.json({ identity: { ...made.identity, version: 1 } }));
    await store.loadIdentity("anna");
    await store.unlock("correct horse battery");
    events.length = 0;

    const [first, second] = [store.stayUnlocked(), store.stayUnlocked()];
    await minutes(40);
    assert.equal(locked(), false);
    first();
    first();
    await minutes(40);
    assert.equal(locked(), false, "another call still holds it");
    second();
    await minutes(14);
    assert.equal(locked(), false, "counted from the end of the call");
    await minutes(2);
    assert.equal(locked(), true);
  } finally {
    mock.timers.reset();
    mock.restoreAll();
  }
});
