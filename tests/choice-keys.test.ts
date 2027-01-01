// The arrow keys of groups of radio and tab buttons (components/choice-keys.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { KeyboardEvent } from "react";
import { Window } from "happy-dom";
import { choiceKeys, focusKeys, gridKeys, tabStop } from "../components/choice-keys";

const win = new Window();
Object.assign(globalThis, { getComputedStyle: win.getComputedStyle.bind(win) });

function row(html: string) {
  win.document.body.innerHTML = `<div id="row">${html}</div>`;
  const element = win.document.getElementById("row") as unknown as HTMLElement;
  const clicked: string[] = [];
  element.addEventListener("click", (event) => clicked.push((event.target as HTMLElement).id));
  const press = (handler: (event: KeyboardEvent<HTMLElement>) => void, key: string) => {
    const event = { key, currentTarget: element, defaultPrevented: false, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    handler(event as unknown as KeyboardEvent<HTMLElement>);
    return { taken: event.prevented && event.stopped, at: win.document.activeElement?.id };
  };
  const focus = (id: string) => (win.document.getElementById(id) as unknown as HTMLElement).focus();
  return { press, focus, clicked };
}
const radios = `<button id="a" role="radio" aria-checked="true"></button><button id="b" role="radio" disabled></button><button id="c" role="radio" aria-checked="false"></button>`;

test("arrows, Home and End move past what is off, choose, and stay in the row", () => {
  const { press, focus, clicked } = row(radios);
  focus("a");
  assert.deepEqual(press(choiceKeys, "ArrowRight"), { taken: true, at: "c" });
  assert.deepEqual(clicked, ["c"]);
  assert.deepEqual(press(choiceKeys, "ArrowDown"), { taken: true, at: "a" });
  assert.deepEqual(clicked, ["c"], "the chosen one is not pressed again, which could clear it");
  assert.deepEqual(press(choiceKeys, "End"), { taken: true, at: "c" });
  assert.deepEqual(press(choiceKeys, "x"), { taken: false, at: "c" });
});

test("focusKeys only moves the focus", () => {
  const { press, focus, clicked } = row(radios);
  focus("a");
  assert.equal(press(focusKeys, "ArrowRight").at, "c");
  assert.deepEqual(clicked, []);
});

test("native radios of one group move without being chosen, where choosing saves", () => {
  const { press, focus, clicked } = row(`<input type="radio" name="g" id="a" checked><input type="radio" name="g" id="b">`);
  focus("a");
  assert.deepEqual(press(focusKeys, "ArrowDown"), { taken: true, at: "b" });
  assert.deepEqual(clicked, []);
});

test("a grid of buttons: Right and End move, nothing is chosen", () => {
  const { press, focus, clicked } = row(`<button id="a"></button><button id="b"></button><button id="c"></button>`);
  focus("a");
  assert.equal(press(gridKeys, "ArrowRight").at, "b");
  assert.equal(press(gridKeys, "End").at, "c");
  assert.deepEqual(clicked, []);
});

test("the chosen option is the Tab stop, the first while none is chosen", () => {
  assert.deepEqual([0, 1, 2].map((i) => tabStop(i, 1)), [-1, 0, -1]);
  assert.deepEqual([0, 1, 2].map((i) => tabStop(i, -1)), [0, -1, -1]);
});

test("options of a group inside the row are left to that group", () => {
  const { press, focus } = row(`<button id="a" role="radio"></button><div role="radiogroup"><button id="x" role="radio"></button></div><button id="c" role="radio"></button>`);
  focus("a");
  assert.equal(press(focusKeys, "ArrowRight").at, "c");
  focus("x");
  assert.deepEqual(press(focusKeys, "ArrowRight"), { taken: false, at: "x" });
});
