// A connection that drops while the page's own code loads (lib/page-code.ts):
// the page stays and gets its code, instead of the error page for good.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PAGE_CODE_OFFLINE_MS, pageCode } from "../lib/page-code";

const world = (onlineAt: number) => {
  let now = 1_000;
  const start = now;
  return { online: () => now - start >= onlineAt, wait: async (ms: number) => void (now += ms), now: () => now, passed: () => now - start };
};
const failing = (until: () => boolean) => {
  let calls = 0;
  return { calls: () => calls, load: async () => (calls++, until() ? "code" : Promise.reject(new Error("Failed to load chunk"))) };
};

test("offline for a moment: waits for the connection, then loads", async () => {
  const w = world(3_000);
  const f = failing(w.online);
  assert.equal(await pageCode(f.load, w), "code");
  assert.equal(f.calls(), 2, "no attempts without a connection");
});

test("the first attempt after coming back may still fail", async () => {
  const w = world(1_000);
  let left = 2;
  assert.equal(await pageCode(failing(() => w.online() && left-- <= 0).load, w), "code");
});

test("offline for longer, or gone from the server: the error page", async () => {
  const away = world(Infinity);
  await assert.rejects(pageCode(failing(() => false).load, away), /chunk/);
  assert.ok(away.passed() >= PAGE_CODE_OFFLINE_MS && away.passed() < PAGE_CODE_OFFLINE_MS + 1_000);
  const gone = world(0);
  const f = failing(() => false);
  await assert.rejects(pageCode(f.load, gone), /chunk/);
  assert.equal(f.calls(), 4);
  assert.ok(gone.passed() < 5_000, "an older build is found out soon");
});

test("on the server it is just the import", async () => {
  const f = failing(() => false);
  await assert.rejects(pageCode(f.load, null), /chunk/);
  assert.equal(f.calls(), 1);
});
