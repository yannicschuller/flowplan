// The shared number field (components/number-field.tsx) and the day to leave
// out of a series (components/skip-occurrence.tsx) in a small DOM, typed key
// by key. In the app: tests/browser/study.spec.ts, rooms.spec.ts and
// calendar-touch.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, { window: win, EventTarget: win.EventTarget, document: win.document, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, Element: win.Element, Node: win.Node, Event: win.Event, KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent, MouseEvent: win.MouseEvent });
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { NumberInput } = await import("../components/number-field");
const { SkipOccurrence } = await import("../components/skip-occurrence");

const write = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
const input = (text: string) =>
  act(async () => {
    write.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const field = () => document.querySelector("input")!;
const key = (name: string) => act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
const leave = () => act(async () => field().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));

// A field whose owner keeps the value, as every caller does.
async function show(props: Record<string, unknown>, start: number | null) {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const taken: (number | null)[] = [];
  let set!: (value: number | null) => void;
  const Owner = () => {
    const [value, setValue] = React.useState(start);
    set = setValue;
    return React.createElement(NumberInput, { ...props, value, onValue: (n: number | null) => (taken.push(n), setValue(n)) } as React.ComponentProps<typeof NumberInput>);
  };
  await act(async () => root.render(React.createElement(Owner)));
  return { taken, elsewhere: (value: number | null) => act(async () => set(value)), close: () => act(async () => root.unmount()) };
}

test("45 can be typed with a minimum of 5; the value counts on leaving the field", async () => {
  const { taken, close } = await show({ min: 5, max: 1440 }, 30);
  for (const text of ["4", "45"]) {
    await input(text);
    assert.equal(field().value, text);
  }
  assert.deepEqual(taken, []);
  await leave();
  assert.deepEqual(taken, [45]);
  // Below the minimum: corrected once left, not while typing.
  await input("4");
  assert.equal(field().value, "4");
  await key("Enter");
  assert.equal(field().value, "5");
  await leave();
  assert.deepEqual(taken, [45, 5]);
  await close();
});

test("an emptied field stays empty and takes its old value, or none, once left", async () => {
  const kept = await show({ min: 1 }, 30);
  await input("");
  assert.equal(field().value, "");
  await leave();
  assert.equal(field().value, "30");
  assert.deepEqual(kept.taken, []);
  await kept.close();
  const none = await show({ min: 1, empty: true }, 30);
  await input("");
  await leave();
  assert.equal(field().value, "");
  assert.deepEqual(none.taken, [null]);
  await none.close();
});

test("a value changed elsewhere shows, but not into somebody's typing", async () => {
  const { taken, elsewhere, close } = await show({ min: 5 }, 30);
  await elsewhere(40);
  assert.equal(field().value, "40");
  await input("4");
  await elsewhere(50);
  assert.equal(field().value, "4");
  await input("");
  await leave();
  assert.equal(field().value, "50");
  assert.deepEqual(taken, []);
  await close();
});

test("a value that is no number shows an empty field", async () => {
  const { taken, close } = await show({ min: 1 }, Number.NaN);
  assert.equal(field().value, "");
  await input("3");
  await leave();
  assert.deepEqual(taken, [3]);
  await close();
});

test("a panel that closes under the field keeps what was typed", async () => {
  const { taken, close } = await show({ min: 5 }, 30);
  await input("45");
  await close();
  assert.deepEqual(taken, [45]);
});

test("a draft gets every number that fits at once, the text stays as typed", async () => {
  const { taken, close } = await show({ min: 400, max: 2000, live: true }, 600);
  for (const text of ["7", "70", "700"]) await input(text);
  assert.equal(field().value, "700");
  assert.deepEqual(taken, [700]);
  await input("7000");
  assert.equal(field().value, "7000");
  await leave();
  assert.equal(field().value, "2000");
  assert.deepEqual(taken, [700, 2000]);
  await close();
});

test("the day to leave out: a typed date counts when it is done, a picked one at once", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const skipped: string[] = [];
  await act(async () => root.render(React.createElement(SkipOccurrence, { label: "Termin auslassen am", start: "2026-01-05", onSkip: (day: string) => void skipped.push(day) })));
  // A date field reports the year 2 after the first digit of 2027.
  await key("2");
  for (const day of ["0002-05-12", "0020-05-12", "0202-05-12", "2027-05-12"]) await input(day);
  assert.deepEqual(skipped, []);
  await key("Enter");
  assert.deepEqual(skipped, ["2027-05-12"]);
  assert.equal(field().value, "");
  // Left in the middle of the year: not taken.
  await key("2");
  await input("0002-05-12");
  await leave();
  assert.deepEqual(skipped, ["2027-05-12"]);
  await act(async () => void field().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
  await input("2027-06-02");
  assert.deepEqual(skipped, ["2027-05-12", "2027-06-02"]);
  await act(async () => root.unmount());
});
