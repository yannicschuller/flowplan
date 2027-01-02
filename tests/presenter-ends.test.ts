// "Back" on the first slide and "Next" on the last one, in the presenter's
// windows and the slide decks: switched off, the button lost the focus, and
// the next Space or Enter went to the window, which turned the slide.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass } from "./helpers/react-page";
import type { Slide } from "../components/office/slides/model";

const { createElement: h } = await import("react");
type Said = { type: string; index?: number; ask?: string };
let hear: (message: object) => Promise<void>;
let said: Said[] = [];
// What the window says to the presentation, and what that answers.
Object.assign(globalThis, {
  BroadcastChannel: class {
    onmessage?: (event: { data: object }) => void;
    constructor() {
      hear = (data) => act(async () => this.onmessage?.({ data }));
    }
    postMessage(message: Said) {
      said.push(message);
    }
    close() {}
  },
});
const { PresenterView } = await import("../components/presenter-view");
const { default: Present } = await import("../components/office/slides/present");
const { default: SlidesPresenter } = await import("../components/office/slides/presenter");

const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent)!.trim() === name)!;
// A key as the browser gives it: a button that is switched off has lost the
// focus, one that has it is pressed unless the key was taken.
async function press(key: string) {
  const at = document.activeElement as HTMLElement;
  const target = at.matches(":disabled") ? document.body : at;
  await act(async () => void (target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })) && target.closest("button")?.click()));
  await pass();
}
const slide = (id: string): Slide => ({ id, layout: "l", notes: "", els: [] });

test("the presenter view stays on the first and the last slide", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  await draw(h(PresenterView, { deckId: "d" }));
  await hear({ type: "deck", deck: { title: "T", slides: ["A", "B", "C"].map((text) => ({ html: `<h1>${text}</h1>`, notes: "" })) }, index: 1, startedAt: Date.now() });
  const counter = () => host.querySelector(".presenter-counter")!.textContent;
  button("Zurück").focus();
  for (let i = 0; i < 3; i++) await press(" ");
  assert.equal(counter(), "Folie 1 von 3");
  assert.ok(document.activeElement === button("Zurück"));
  assert.equal(button("Zurück").getAttribute("aria-disabled"), "true");
  button("Weiter").focus();
  for (let i = 0; i < 4; i++) await press(" ");
  assert.equal(counter(), "Folie 3 von 3");
  assert.equal(button("Weiter").getAttribute("aria-disabled"), "true");
  assert.ok(!button("Weiter").matches(":disabled"));
});

test("the slides of a deck stay on the first one", async (t) => {
  const { draw, end } = mount();
  t.after(end);
  const size = { w: 1000, h: 1000 };
  let closed = 0;
  await draw(h(Present, { deck: { ...size, title: "", slides: [slide("a"), slide("b")], layouts: [] }, start: "b", frame: { deck: size, pt: 2, mode: "view" }, fonts: [], presenter: null, second: true, onClose: () => void closed++ }));
  const count = () => document.querySelector(".os-present-bar > span")!.textContent;
  assert.equal(count(), "2 / 2");
  button("Vorige Folie").focus();
  for (const key of ["Enter", " ", "Enter"]) await press(key);
  assert.equal(count(), "1 / 2");
  assert.ok(document.activeElement === button("Vorige Folie"));
  assert.equal(button("Vorige Folie").getAttribute("aria-disabled"), "true");
  assert.equal(closed, 0);
});

test("the presenter's window of a deck does not ask to go on from there", async (t) => {
  const { draw, end } = mount();
  t.after(end);
  await draw(h(SlidesPresenter, { id: "d" }));
  const show = (at: number, ended = false) =>
    hear({ type: "show", shown: { deck: { w: 1000, h: 1000 }, pt: 2, at, count: 2, now: { slide: slide("a"), number: at + 1 }, next: null, ended, full: true, startedAt: Date.now(), pictures: {} } });
  const asked = () => said.filter((m) => m.type === "ask").map((m) => m.ask);
  said = [];
  await show(1);
  button("Zurück").focus();
  await press("Enter");
  await show(0);
  await press("Enter");
  assert.ok(!asked().includes("next"), String(asked()));
  assert.equal(button("Zurück").getAttribute("aria-disabled"), "true");
  // After the last slide "next" would end the presentation.
  said = [];
  button("Weiter").focus();
  await show(1, true);
  for (const key of ["Enter", " "]) await press(key);
  assert.deepEqual(asked(), []);
  assert.ok(document.activeElement === button("Weiter"));
  assert.ok(!button("Weiter").matches(":disabled"));
});
