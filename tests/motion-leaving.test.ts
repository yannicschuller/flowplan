// useLeaving (modules/ui/ui/motion.tsx) in a small DOM: items that leave stay
// for the fade, several of them in a row, and then all of them go.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window();
// Motion is allowed: happy-dom's matchMedia has no reduced-motion preference (read
// through window.matchMedia; the global alias is for code that calls it directly).
const browser = {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  matchMedia: win.matchMedia.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) Object.assign(globalThis, { [key]: value });
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { useLeaving } = await import("../modules/ui/ui/motion");

function List({ items }: { items: string[] }) {
  const entries = useLeaving(items, (s) => s, 200);
  return React.createElement(
    "ul",
    null,
    entries.map(({ item, leaving }) => React.createElement("li", { key: item, "data-leaving": leaving ? "1" : "0" }, item)),
  );
}
const shown = () => [...document.querySelectorAll("li")].map((li) => (li.getAttribute("data-leaving") === "1" ? `${li.textContent}*` : li.textContent));

test("items removed shortly after one another all fade out, in their old places", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (items: string[]) => act(() => root.render(React.createElement(List, { items })));
  render(["a", "b", "c"]);
  render(["b", "c"]); // a leaves
  assert.deepEqual(shown(), ["a*", "b", "c"]);
  act(() => t.mock.timers.tick(50));
  render(["c"]); // b leaves while a is still fading
  assert.deepEqual(shown(), ["a*", "b*", "c"], "both keep their place");
  act(() => t.mock.timers.tick(150));
  assert.deepEqual(shown().filter((item) => item.endsWith("*")), ["b*"]);
  act(() => t.mock.timers.tick(50));
  assert.deepEqual(shown(), ["c"], "no ghost stays behind");
  // An item that comes back is shown as present at once.
  render(["b", "c"]);
  render(["c"]);
  render(["b", "c"]);
  assert.deepEqual(shown(), ["b", "c"]);
  act(() => t.mock.timers.tick(200));
  assert.deepEqual(shown(), ["b", "c"]);
  act(() => root.unmount());
});
