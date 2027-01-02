// The tap beside a mentioned person's card only closes the card
// (components/layer-host.ts, useCardPress): it turned the flashcard over and
// moved the presentation on, too. There is no Escape on a phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { act, mount, pass, until, win } from "./helpers/react-page";
import type { FocusBackend } from "../components/study/focus-core";

const { createElement: h } = await import("react");
const { LinkPreview } = await import("../components/link-preview");
const { Presentation } = await import("../components/presentation");
const { FocusSession } = await import("../components/study/focus-core");

Object.assign(globalThis, { innerWidth: 1024, innerHeight: 768 });
const members = [{ id: "u1", name: "Anna", email: "anna@example.org" }];
const mention = '<p>Frag <span data-mention="u1" class="mention">@Anna</span> dazu.</p>';
const card = () => document.querySelector(".link-preview");
async function tap(el: Element, pointerType = "touch") {
  for (const type of ["pointerdown", "pointerup", "click"]) {
    const event = new win.PointerEvent(type, { pointerId: 1, pointerType, isPrimary: true, bubbles: true, cancelable: true, clientX: 500, clientY: 300 });
    await act(async () => void el.dispatchEvent(event as unknown as Event));
  }
  await pass();
}

test("a presentation stays on its slide", async (t) => {
  const { draw, end } = mount();
  t.after(end);
  await draw(h("div", null, h(LinkPreview, { members }), h(Presentation, { html: `<h1>A</h1>${mention}<h1>B</h1>`, title: "T", onClose: () => {} })));
  await pass();
  const counter = () => document.querySelector(".presentation-counter")!.textContent;
  const body = document.querySelector(".presentation-body")!;
  await tap(body.querySelector("[data-mention]")!);
  await until(() => assert.match(card()?.textContent ?? "", /anna@example\.org/));
  await tap(body);
  assert.ok(!card());
  assert.equal(counter(), "Folie 1 von 2");
  // The next one moves on.
  await tap(body);
  assert.equal(counter(), "Folie 2 von 2");
});

test("a flashcard is not turned over", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  const now = Date.now();
  const deck = {
    configured: true, blocked: null, pageId: "p", title: "S", userId: "u", zone: "UTC", dayStart: 4, day: "2026-10-15", dayEnd: now + 86_400_000, now,
    params: { retention: 0.9, maxInterval: 36500, learningSteps: [1, 10], relearningSteps: [10], fuzz: false },
    limits: { new: 20, review: 200 }, done: { new: 0, review: 0, all: 0 }, prefs: {}, deckDefaults: {}, counts: { new: 1, learning: 0, review: 0 }, nextDue: null, total: 1, states: { new: 1, learning: 0, review: 0 },
    cards: [{ rowId: "r1", sub: "", kind: "basic", memory: null, front: { html: mention }, back: { text: "Antwort" } }],
  };
  const backend = { load: async () => deck, rate: async () => ({ deck: null }), undo: async () => ({ deck: null, card: null }) } as unknown as FocusBackend;
  await draw(h("div", null, h(LinkPreview, { members }), h(FocusSession, { pageId: "p", title: "S", onClose: () => {}, backend })));
  await pass();
  const front = host.querySelector(".study-front")!;
  await tap(front.querySelector("[data-mention]")!);
  await until(() => assert.match(card()?.textContent ?? "", /anna@example\.org/));
  await tap(front);
  assert.ok(!card());
  assert.ok(!host.querySelector(".study-card.revealed"));
  await tap(front);
  assert.ok(host.querySelector(".study-card.revealed"));
});

// The next slide takes the mention from under the mouse: no mouseout closes
// its card, and every click went to a card that stayed.
test("a card whose mention is gone closes, and the mouse goes on", async (t) => {
  const { draw, end } = mount();
  t.after(end);
  await draw(h("div", null, h(LinkPreview, { members }), h(Presentation, { html: `<h1>A</h1>${mention}<h1>B</h1><h1>C</h1><h1>D</h1>`, title: "T", onClose: () => {} })));
  await pass();
  const counter = () => document.querySelector(".presentation-counter")!.textContent;
  const body = document.querySelector(".presentation-body")!;
  const over = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
  const key = async (key: string) => {
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    await pass();
  };
  const hover = async () => {
    await over(body.querySelector("[data-mention]")!);
    await until(() => assert.ok(card()));
    await key("ArrowRight");
    assert.equal(counter(), "Folie 2 von 4");
  };
  await hover();
  await tap(body, "mouse");
  assert.ok(!card());
  await tap(body, "mouse");
  assert.equal(counter(), "Folie 3 von 4");
  await key("Home");
  await hover();
  await over(body);
  assert.ok(!card());
  await tap(body, "mouse");
  assert.equal(counter(), "Folie 3 von 4");
});

// Hovered, a card lets presses through to what lies under it. Under a finger
// that chose an answer nobody saw (tests/browser/person-card.spec.ts taps it).
test("a tap on the card is none on the answer under it", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /@media \(hover: none\), \(any-pointer: coarse\) \{\s*:is\(\.study-focus, \.presentation\) \.link-preview \{\s*pointer-events: auto;/);
});
