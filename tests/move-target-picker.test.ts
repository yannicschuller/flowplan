// The destination picker of "Verschieben" (#929, modules/documents/ui/move-target-picker.tsx)
// in a small DOM: "Zuletzt benutzt" above the tree, typing filters with the
// path and marks, the keys move and choose, Escape empties the search first.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
// A German page: the texts below are the German ones, not the default language.
win.document.documentElement.lang = "de";
const browser = {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  localStorage: win.localStorage,
};
for (const [name, value] of Object.entries({ ...browser, IS_REACT_ACT_ENVIRONMENT: true })) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, enumerable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { MoveTargetPicker, searchHoldsEscape } = await import("../modules/documents/ui/move-target-picker");
const { moveTargets, recentKey } = await import("../modules/database-model/move-targets");

const options = moveTargets({
  spaces: [
    { id: "s1", name: "Team" },
    { id: "s2", name: "Projekte" },
  ],
  pages: [
    { id: "p1", title: "Handbuch", space_id: "s1", parent_id: null, kind: "document", position: 0, deleted_at: null },
    { id: "p2", title: "Über uns", space_id: "s1", parent_id: "p1", kind: "document", position: 1, deleted_at: null },
    { id: "p3", title: "<img src=x>", space_id: "s2", parent_id: null, kind: "document", position: 2, deleted_at: null },
    { id: "db", title: "Kunden", space_id: "s2", parent_id: null, kind: "database", position: 3, deleted_at: null },
  ],
  untitled: "Ohne Titel",
});

function setup(value = "space:s1") {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const changes: string[] = [],
    confirmed: string[] = [];
  const render = (v: string) =>
    act(() =>
      root.render(
        React.createElement(MoveTargetPicker, {
          options,
          value: v,
          workspaceId: "w1",
          onChange: (x: string) => changes.push(x),
          onConfirm: (x: string) => confirmed.push(x),
        }),
      ),
    );
  render(value);
  const input = host.querySelector("input");
  assert.ok(input);
  const type = (text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  const key = (k: string) => {
    const event = new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    act(() => {
      input.dispatchEvent(event);
    });
    return event;
  };
  const shown = () => [...host.querySelectorAll('[role="option"]')].map((o) => (o.querySelector(".move-target-label")?.textContent || "").trim());
  const done = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { host, input, type, key, shown, changes, confirmed, render, done };
}

test("the empty search: recently used above the whole tree, the current place selected", () => {
  localStorage.setItem(recentKey("w1"), JSON.stringify(["page:p2", "page:gone", "space:s2"]));
  const { host, input, shown, done } = setup();
  assert.equal(input.getAttribute("role"), "combobox");
  assert.equal(input.getAttribute("aria-expanded"), "true");
  const list = host.querySelector('[role="listbox"]')!;
  assert.equal(input.getAttribute("aria-controls"), list.id);
  assert.match(host.textContent || "", /Zuletzt benutzt/);
  // Two remembered destinations still there, then the tree.
  assert.deepEqual(shown().slice(0, 2), ["Über uns", "Projekte · Oberste Ebene"]);
  assert.equal(shown().length, 2 + options.length);
  const selected = [...host.querySelectorAll('[aria-selected="true"]')].map((o) => o.getAttribute("data-section"));
  assert.deepEqual(selected, ["tree"]);
  done();
  localStorage.removeItem(recentKey("w1"));
});

test("typing: a flat list with paths and marks as text, Enter chooses, Escape empties", () => {
  const { host, input, type, key, shown, changes, confirmed, done } = setup();
  assert.doesNotMatch(host.textContent || "", /Zuletzt benutzt/, "nothing remembered, no heading");
  type("uber");
  assert.deepEqual(shown(), ["Über uns"]);
  assert.equal(host.querySelector(".move-target-path")?.textContent, "Team / Handbuch");
  assert.equal(host.querySelector("mark")?.textContent, "Über");
  // The best match is highlighted for the screen reader too.
  const active = host.querySelector(".move-target-option.active")!;
  assert.equal(input.getAttribute("aria-activedescendant"), active.id);
  key("Enter");
  assert.deepEqual(changes, ["page:p2"]);
  assert.deepEqual(confirmed, ["page:p2"]);
  // Markup in a title stays text.
  type("img");
  assert.equal(host.querySelector("img"), null);
  assert.deepEqual(shown(), ["<img src=x>"]);
  // The arrows move through the results.
  type("team");
  assert.deepEqual(shown(), ["Team · Oberste Ebene", "Handbuch", "Über uns"]);
  key("ArrowDown");
  key("ArrowDown");
  key("ArrowDown"); // stays on the last
  assert.equal(host.querySelector(".move-target-option.active .move-target-label")?.textContent, "Über uns");
  key("ArrowUp");
  key("Enter");
  assert.deepEqual(changes.at(-1), "page:p1");
  type("nichts da");
  assert.match(host.textContent || "", /Nichts gefunden/);
  // Escape with text: the dialog stays (searchHoldsEscape), the search empties.
  key("Escape");
  assert.equal(input.value, "");
  assert.equal(shown().length, options.length);
  done();
});

test("Escape keeps the dialog open only while the search has text", () => {
  const { input, type, done } = setup();
  const escape = () => {
    const event = new window.KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    Object.defineProperty(event, "target", { value: input });
    searchHoldsEscape(event);
    return event.defaultPrevented;
  };
  assert.equal(escape(), false);
  type("hand");
  assert.equal(escape(), true);
  done();
});

test("a click chooses without confirming; the focus stays in the search", () => {
  const { host, changes, confirmed, done } = setup();
  const option = [...host.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("Kunden"))!;
  const down = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true });
  act(() => {
    option.dispatchEvent(down);
    option.click();
  });
  assert.equal(down.defaultPrevented, true);
  assert.deepEqual(changes, ["page:db"]);
  assert.deepEqual(confirmed, []);
  done();
});
