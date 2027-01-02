// While a mail goes out (components/mail/background.ts, sending.tsx): the
// browser asks before the page closes, the sign-in stays open, and "Wird
// gesendet …" stands until the mail is through or did not go out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { UndoSendQueue } = await import("../lib/mail-app/send-queue");
const { installMailBackground, setDevicePrefs } = await import("../components/mail/background");
const { SendingRows } = await import("../components/mail/sending");
const { currentToast, showToast } = await import("../components/toast");
type Runtime = Parameters<typeof installMailBackground>[0];
type Job = Parameters<Runtime["send"]>[0];

const mail = (subject: string) => ({ accountId: "a", message: { subject }, draft: null, answered: null }) as unknown as Job;
const MB = 1 << 20;
let held: PromiseWithResolvers<void>;
let locked = 0;
const queue = new UndoSendQueue<Job>(async (job, progress) => {
  held = Promise.withResolvers<void>();
  if (job.message.subject === "groß") progress(3 * MB, 12 * MB);
  await held.promise;
});
// What watches the accounts beside it finds nothing to do here.
const runtime = { boot: {}, userId: "ich", sendQueue: queue, unlocked: true, held: false, lock: () => locked++, getSnapshot: () => ({ phase: "unlocked", accounts: [], settings: {}, organise: {}, shares: {} }), subscribe: () => () => {}, arrivals: new Set(), sentListeners: new Set() } as unknown as Runtime;
const leaves = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return !event.defaultPrevented;
};
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

test("the browser asks while a mail waits or is on its way, and what is said stands until it is through", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1e12 });
  setDevicePrefs({ autoLockMinutes: 1 } as Parameters<typeof setDevicePrefs>[0]);
  installMailBackground(runtime);
  assert.equal(leaves(), true);
  queue.enqueue(mail("klein"), 60_000);
  assert.equal(currentToast(), null);
  assert.equal(leaves(), false, "waiting: it goes out now");
  assert.deepEqual([queue.pending().length, queue.running().length], [0, 1]);
  assert.equal(leaves(), false, "on its way");
  assert.equal(currentToast()?.text, "Wird gesendet …");
  // Nobody touches anything for five minutes: still open until it is out.
  t.mock.timers.tick(5 * 60_000);
  assert.equal(locked, 0);
  held.resolve();
  await settle();
  assert.equal(currentToast(), null);
  assert.equal(leaves(), true);
  t.mock.timers.tick(5 * 60_000);
  assert.ok(locked > 0);
});

test("what was said about the mail stays when it is through", async () => {
  queue.enqueue(mail("klein"), 0);
  showToast({ text: "Gesendet." });
  held.resolve();
  await settle();
  assert.equal(currentToast()?.text, "Gesendet.");
});

test("a large mail shows how much of it has gone up, a small one nothing", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(h(SendingRows, { queue })));
  await act(async () => void queue.enqueue(mail("klein"), 0));
  assert.equal(host.textContent, "");
  await act(async () => held.resolve());
  await act(async () => void queue.enqueue(mail("groß"), 0));
  assert.match(host.textContent!, /groß.*3\sMB von 12\sMB/);
  assert.equal(host.querySelector("[role=progressbar]")!.getAttribute("aria-valuenow"), "25");
  await act(async () => held.resolve());
  assert.equal(host.textContent, "");
  await act(async () => root.unmount());
});
