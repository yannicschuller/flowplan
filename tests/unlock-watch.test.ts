// An open tab of a protected page (#950) or a PIN journal switches to the
// lock screen without a reload (modules/documents/ui/unlock-watch.ts): when the
// unlock's `until` passes (what was typed goes out a few seconds before),
// when a request about the page answers 423 or its live channel is closed
// by the lock, and when another tab presses "Sperren" (BroadcastChannel,
// else a storage event).
import { after, test, mock } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.example.test/" });
const browser = { window: win, document: win.document, CustomEvent: win.CustomEvent, localStorage: win.localStorage };
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
const { LOCKED_EVENT, UNLOCK_CHANNEL, announceLock, noteLocked, shieldWatch } = await import("../modules/page-locks/unlock-signal");
const { FLUSH_LEAD_MS, RECHECK_MS, matchesLock, watchUnlock } = await import("../modules/documents/ui/unlock-watch");

const PAGE = "11111111-1111-4111-8111-111111111111",
  ROOT = "22222222-2222-4222-8222-222222222222",
  SPACE = "33333333-3333-4333-8333-333333333333",
  JOURNAL = "44444444-4444-4444-8444-444444444444",
  OTHER = "55555555-5555-4555-8555-555555555555";
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
};
function counting() {
  const calls = { flush: 0, check: 0 };
  return {
    calls,
    flush: async () => {
      calls.flush++;
    },
    check: async () => {
      calls.check++;
    },
  };
}

test("shieldWatch: what to watch for an open page", () => {
  const page = { id: PAGE };
  assert.equal(shieldWatch(null), null);
  assert.equal(shieldWatch({ page }), null, "an ordinary page");
  assert.equal(shieldWatch({ page, locked: { journalId: "" }, protection: { spaceId: SPACE, rootId: ROOT, until: 5 } }), null, "already the lock screen");
  assert.deepEqual(JSON.parse(shieldWatch({ page, protection: { spaceId: SPACE, rootId: ROOT, until: 9000 } })!), {
    keys: [`protected:${SPACE}`],
    ids: [PAGE, ROOT],
    until: 9000,
  });
  // A journal inside a protected page: both locks, the earlier end.
  assert.deepEqual(
    JSON.parse(shieldWatch({ page, protection: { spaceId: SPACE, rootId: PAGE, until: 9000 }, journalUnlock: { journalId: JOURNAL, until: 4000 } })!),
    { keys: [`protected:${SPACE}`, `journal:${JOURNAL}`], ids: [PAGE, JOURNAL], until: 4000 },
  );
  assert.deepEqual(JSON.parse(shieldWatch({ page, protection: { spaceId: SPACE, rootId: ROOT, until: null } })!).until, null);
  // The same answer gives the same string: the watch is kept.
  assert.equal(shieldWatch({ page, journalUnlock: { journalId: JOURNAL, until: 1 } }), shieldWatch({ page, journalUnlock: { journalId: JOURNAL, until: 1 } }));
});

test("matchesLock: one space, every space, a journal", () => {
  const keys = [`protected:${SPACE}`, `journal:${JOURNAL}`];
  assert.ok(matchesLock(keys, `protected:${SPACE}`));
  assert.ok(matchesLock(keys, "protected:*"));
  assert.ok(matchesLock(keys, `journal:${JOURNAL}`));
  assert.ok(!matchesLock(keys, `protected:${OTHER}`));
  assert.ok(!matchesLock([`journal:${JOURNAL}`], "protected:*"));
  assert.ok(!matchesLock(keys, undefined));
});

test("the unlock running out: flush a few seconds before, then check until the page changes", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  try {
    const c = counting();
    const stop = watchUnlock({ keys: [`protected:${SPACE}`], ids: [PAGE, ROOT], until: Date.now() + 60_000, flush: c.flush, check: c.check });
    mock.timers.tick(60_000 - FLUSH_LEAD_MS - 1);
    await settle();
    assert.deepEqual(c.calls, { flush: 0, check: 0 });
    mock.timers.tick(1);
    await settle();
    assert.deepEqual(c.calls, { flush: 1, check: 0 }, "what was typed goes out first");
    mock.timers.tick(FLUSH_LEAD_MS + 250);
    await settle();
    assert.equal(c.calls.check, 1, "then the page is loaded again");
    // The device's clock may run ahead: checked again until the data changes.
    mock.timers.tick(RECHECK_MS);
    await settle();
    assert.equal(c.calls.check, 2);
    stop();
    mock.timers.tick(RECHECK_MS * 5);
    await settle();
    assert.equal(c.calls.check, 2, "stopped with the new page data");
    // Already past (a tab woken up): checked at once, no flush.
    const late = counting();
    const stopLate = watchUnlock({ keys: [`journal:${JOURNAL}`], ids: [PAGE], until: Date.now() - 1000, flush: late.flush, check: late.check });
    mock.timers.tick(250);
    await settle();
    assert.deepEqual(late.calls, { flush: 0, check: 1 });
    stopLate();
  } finally {
    mock.timers.reset();
  }
});

test("a 423 about the page, or its live channel closed by the lock, checks at once", async () => {
  const c = counting();
  const stop = watchUnlock({ keys: [`protected:${SPACE}`], ids: [PAGE, ROOT], until: null, flush: c.flush, check: c.check });
  // A save of the document (the body names the page).
  noteLocked("/api/command", { action: "document.sync", pageId: PAGE });
  await settle();
  assert.equal(c.calls.check, 1);
  // A record of it (the address names the page), the live channel.
  noteLocked(`/api/pages/${PAGE}/rows/${OTHER}`);
  await settle();
  noteLocked(`/api/documents/live?page=${ROOT}`, { pageId: ROOT });
  await settle();
  assert.equal(c.calls.check, 3);
  // About another page: nothing.
  noteLocked(`/api/pages/${OTHER}`, { pageId: OTHER });
  await settle();
  assert.equal(c.calls.check, 3);
  stop();
  noteLocked("/api/command", { pageId: PAGE });
  await settle();
  assert.equal(c.calls.check, 3, "stopped");
  assert.equal(LOCKED_EVENT, "flowplan:locked");
});

test("checks never overlap: a signal meanwhile asks once more afterwards", async () => {
  let release = () => {};
  let calls = 0;
  const stop = watchUnlock({
    keys: [`journal:${JOURNAL}`],
    ids: [PAGE],
    until: null,
    flush: async () => {},
    check: () => {
      calls++;
      return new Promise<void>((done) => (release = done));
    },
  });
  for (let i = 0; i < 4; i++) noteLocked(`/api/pages/${PAGE}`);
  await settle();
  assert.equal(calls, 1);
  release();
  await settle();
  assert.equal(calls, 2);
  release();
  await settle();
  assert.equal(calls, 2);
  stop();
});

test("Sperren in another tab: BroadcastChannel, else a storage event", async () => {
  const c = counting();
  const stop = watchUnlock({ keys: [`protected:${SPACE}`, `journal:${JOURNAL}`], ids: [PAGE], until: null, flush: c.flush, check: c.check });
  // Another tab (another channel object of the same name).
  announceLock(`protected:${OTHER}`);
  await settle();
  assert.equal(c.calls.check, 0, "another space");
  announceLock(`protected:${SPACE}`);
  await settle();
  assert.equal(c.calls.check, 1);
  announceLock("protected:*");
  await settle();
  assert.equal(c.calls.check, 2);
  announceLock(`journal:${JOURNAL}`);
  await settle();
  assert.equal(c.calls.check, 3);
  // A browser without BroadcastChannel writes the signal to localStorage;
  // the other tabs see a storage event.
  const event = new win.StorageEvent("storage", { key: UNLOCK_CHANNEL, newValue: JSON.stringify({ lock: `journal:${JOURNAL}`, at: 1 }) });
  win.dispatchEvent(event);
  await settle();
  assert.equal(c.calls.check, 4);
  win.dispatchEvent(new win.StorageEvent("storage", { key: "other", newValue: "x" }));
  await settle();
  assert.equal(c.calls.check, 4);
  stop();
  announceLock(`protected:${SPACE}`);
  await settle();
  assert.equal(c.calls.check, 4, "stopped");
});

test("without BroadcastChannel the signal goes through localStorage", () => {
  const key = `journal:${JOURNAL}`;
  win.localStorage.removeItem(UNLOCK_CHANNEL);
  runInNewContext(`(${announceLock.toString()})(key)`, { window: win, localStorage: win.localStorage, UNLOCK_CHANNEL, key });
  assert.equal(JSON.parse(win.localStorage.getItem(UNLOCK_CHANNEL)!).lock, `journal:${JOURNAL}`);
});

test("shown again after the unlock ran out: checked at once", async () => {
  const c = counting();
  const stop = watchUnlock({ keys: [`journal:${JOURNAL}`], ids: [PAGE], until: Date.now() + 3_600_000, flush: c.flush, check: c.check });
  win.dispatchEvent(new win.Event("focus"));
  await settle();
  assert.equal(c.calls.check, 0, "still unlocked");
  stop();
  const past = counting();
  const stopPast = watchUnlock({ keys: [`journal:${JOURNAL}`], ids: [PAGE], until: Date.now() - 1, flush: past.flush, check: past.check });
  win.document.dispatchEvent(new win.Event("visibilitychange"));
  await settle();
  assert.ok(past.calls.check >= 1);
  stopPast();
});

test("wired up: requests, the live channel, Sperren, the open page", () => {
  const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  // Every 423 of an API request (modules/ui/ui/ui.tsx readAnswer).
  assert.match(source("modules/ui/ui/ui.tsx"), /if \(r\.status === 423\) noteLocked\(url, body\)/);
  // The document's live channel closed by the lock (modules/page-locks/unlock-streams.ts).
  assert.match(source("modules/screens/ui/editor.tsx"), /message\.type === "revoked"[\s\S]{0,600}noteLocked\(source\.url, \{ pageId \}\)/);
  // "Sperren" tells the other tabs.
  assert.match(source("modules/app-shell/ui/workspace-app.tsx"), /announceLock\(`protected:\$\{spaceId\}`\)/);
  assert.match(source("modules/journal/ui/journal-view.tsx"), /announceLock\(`journal:\$\{pageId\}`\)/);
  // The main frame and the split pane watch their page.
  assert.match(source("modules/app-shell/ui/workspace-app.tsx"), /useUnlockWatch\(data,/);
  assert.match(source("modules/app-shell/ui/split-pane.tsx"), /useUnlockWatch\(data, reload\)/);
});

test.after(async () => {
  await win.happyDOM.close();
});
