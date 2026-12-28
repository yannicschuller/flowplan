// Links to pages and records inside a card over the text (#1876,
// lib/open-place.ts): a vocabulary's explanation, a contact.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { OPEN_PLACE_EVENT, openFromCard, type OpenRequest } from "../lib/open-place";

const PLACE = "page=00000000-0000-4000-8000-00000000000a";
const HASH = `#${PLACE}`;
let asked: OpenRequest[] = [];
let tabs = true;
const g = globalThis as unknown as { window: EventTarget; location: { hash: string } };
g.window = new EventTarget();
g.window.addEventListener(OPEN_PLACE_EVENT, (event) => {
  asked.push((event as CustomEvent<OpenRequest>).detail);
  if (tabs) event.preventDefault();
});
Object.defineProperty(globalThis, "location", { value: { hash: "" }, configurable: true });
beforeEach(() => {
  asked = [];
  tabs = true;
  g.location.hash = "";
});
const click = (more: Record<string, unknown> = {}) => ({ metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, button: 0, ...more });
const term = (side: boolean) => ({ closest: (selector: string) => (side && selector === ".split-pane" ? {} : null) }) as unknown as Element;

test("a plain click opens the place here, with history", () => {
  assert.equal(openFromCard(click(), HASH, term(false)), true);
  assert.equal(g.location.hash, HASH);
  assert.deepEqual(asked, []);
});

test("in the right frame: in that frame, else in the main view", () => {
  const origin = term(true);
  assert.equal(openFromCard(click(), HASH, origin), true);
  assert.equal(g.location.hash, "");
  assert.deepEqual(asked, [{ place: PLACE, mode: "here", origin }]);
  tabs = false;
  assert.equal(openFromCard(click(), HASH, origin), true);
  assert.equal(g.location.hash, HASH);
});

test("modifiers and the middle button as elsewhere", () => {
  for (const [more, mode] of [
    [{ ctrlKey: true }, "tab"],
    [{ metaKey: true }, "tab"],
    [{ button: 1 }, "tab"],
    [{ metaKey: true, shiftKey: true }, "side"],
    [{ button: 1, shiftKey: true }, "side"],
  ] as const) {
    asked = [];
    assert.equal(openFromCard(click(more), HASH, term(false)), true);
    assert.equal(asked[0].mode, mode);
  }
  // Without tabs of the app, and for Shift or Alt alone: the browser's.
  tabs = false;
  assert.equal(openFromCard(click({ ctrlKey: true }), HASH, null), false);
  asked = [];
  assert.equal(openFromCard(click({ shiftKey: true }), HASH, null), false);
  assert.equal(openFromCard(click({ altKey: true }), HASH, null), false);
  assert.deepEqual(asked, []);
  assert.equal(g.location.hash, "");
});
