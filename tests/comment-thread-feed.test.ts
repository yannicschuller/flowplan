// How the text comments' lists stay current (modules/comments/ui/thread-feed.ts),
// which the panel below the document and the comments panel on the right
// share, and what counts as a click outside an open comment card
// (modules/comments/ui/comment-parts.ts outsideCard), which the margin card and
// the popover share.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

// The browser as watchThreads sees it: the window's events, whether the tab
// is hidden and whether it is online.
const browser = new Window({ url: "https://flowplan.test/" });
const detached = browser.document.implementation.createHTMLDocument();
const original = Object.getOwnPropertyDescriptors(globalThis);
function showTab(tab: typeof browser.document) {
  const globals = { window: browser, document: tab, navigator: browser.navigator, CustomEvent: browser.CustomEvent };
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { configurable: true, value });
}
showTab(browser.document);
after(async () => {
  for (const key of ["window", "document", "navigator", "CustomEvent"] as const) {
    if (original[key]) Object.defineProperty(globalThis, key, original[key]);
    else Reflect.deleteProperty(globalThis, key);
  }
  await browser.happyDOM.close();
});

const { threadsUrl, watchThreads } = await import("../modules/comments/ui/thread-feed");
const { outsideCard } = await import("../modules/comments/ui/comment-parts");
const { setLiveState, THREADS_EVENT, threadsKey } = await import("../modules/editor-kit/live-state");

const signal = (pageId: string, rowId?: string) =>
  window.dispatchEvent(new CustomEvent(THREADS_EVENT, { detail: threadsKey(pageId, rowId) }));

test("the threads URL names the record and the thread only when given", () => {
  assert.equal(threadsUrl("p1"), "/api/threads?page=p1");
  assert.equal(threadsUrl("p1", "r1", "t1"), "/api/threads?page=p1&row=r1&thread=t1");
  assert.equal(threadsUrl("p1", undefined, "t1"), "/api/threads?page=p1&thread=t1");
  assert.equal(threadsUrl("p1", "r1", null), "/api/threads?page=p1&row=r1");
});

test("threads load every 5 s, at once on their own signal, and not after stop", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const calls: boolean[] = [];
  const stop = watchThreads("p1", "r1", (signalled) => calls.push(signalled));
  t.mock.timers.tick(5000);
  assert.deepEqual(calls, [false]);
  signal("p1", "r1");
  assert.deepEqual(calls, [false, true]);
  signal("p1");
  signal("p2", "r1");
  assert.deepEqual(calls, [false, true], "another page's or the page's own threads: not this list");
  stop();
  t.mock.timers.tick(10_000);
  signal("p1", "r1");
  assert.deepEqual(calls, [false, true]);
});

test("no regular check offline or in a hidden tab", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const calls: boolean[] = [];
  const stop = watchThreads("p1", undefined, (signalled) => calls.push(signalled));
  try {
    Object.defineProperty(browser.navigator, "onLine", { configurable: true, value: false });
    assert.equal(navigator.onLine, false);
    t.mock.timers.tick(5000);
    Reflect.deleteProperty(browser.navigator, "onLine");
    showTab(detached);
    assert.equal(navigator.onLine, true);
    assert.equal(document.hidden, true);
    t.mock.timers.tick(5000);
    assert.deepEqual(calls, []);
  } finally {
    Reflect.deleteProperty(browser.navigator, "onLine");
    showTab(browser.document);
  }
  t.mock.timers.tick(5000);
  assert.deepEqual(calls, [false]);
  stop();
});

test("with the live channel open, the regular check runs once a minute", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  setLiveState("p3::gen", true);
  try {
    const calls: boolean[] = [];
    const stop = watchThreads("p3", undefined, (signalled) => calls.push(signalled));
    t.mock.timers.tick(55_000);
    assert.deepEqual(calls, []);
    t.mock.timers.tick(5000);
    assert.deepEqual(calls, [false]);
    stop();
  } finally {
    setLiveState("p3::gen", false);
  }
});

test("a click outside a comment card: not on its highlight, its dialogs, lists and menus, or the comment panel", () => {
  document.body.innerHTML = `
    <section id="card"><button id="inside">Reply</button></section>
    <span data-comment-thread="t1"><b id="mark">passage</b></span>
    <div role="menu"><button id="menu">Bold</button></div>
    <div role="listbox"><span id="option">Anna</span></div>
    <div class="modal"><button id="modal">😀</button></div>
    <div class="inline-comment-panel"><button id="panel">New</button></div>
    <p id="text">Some other text</p>`;
  const at = (id: string) => {
    const element = document.getElementById(id);
    assert.ok(element, id);
    return element;
  };
  const card = at("card");
  for (const id of ["inside", "mark", "menu", "option", "modal", "panel"]) assert.equal(outsideCard(card, at(id)), false, id);
  assert.equal(outsideCard(card, at("text")), true);
});
