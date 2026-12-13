// "Gehe zu" in the timeline (#934, modules/databases/ui/timeline-frame.tsx): a
// timeline without valid date fields shows no scrolling grid, only its
// header, its settings and the visible range. Going to a day inside the
// window (today, say) set an anchor that only the grid's scroll position
// applied, so the shown range stayed put; only days before the window's
// start moved it (they grow the window).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
const browser = {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { useTimelineFrame, GoToDate } = await import("../modules/databases/ui/timeline-frame");
const { keyDay } = await import("../modules/database-model/timeline-scale");

const t = (_de: string, en: string) => en;
const TODAY = keyDay("2026-12-05")!;

function Harness({ grid }: { grid: boolean }) {
  const frame = useTimelineFrame({ scale: "day", data: null, today: TODAY });
  return React.createElement(
    "div",
    null,
    React.createElement(GoToDate, { frame, t }),
    React.createElement("button", { onClick: frame.showToday }, "Today"),
    React.createElement("button", { onClick: () => frame.step(1) }, "Forward"),
    grid ? React.createElement("div", { ref: frame.scrollRef }, React.createElement("div")) : null,
  );
}
async function mount(grid: boolean) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(Harness, { grid })));
  const input = host.querySelector("input")!;
  const enter = async (value: string) => {
    const set = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const click = async (name: string) =>
    act(async () => {
      [...host.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
    });
  return { input, enter, click, unmount: () => act(async () => root.unmount()) };
}

for (const grid of [false, true]) {
  test(`Go to reaches any day, today included (${grid ? "with" : "without"} the grid, #934)`, async () => {
    const view = await mount(grid);
    // Opens on today's period.
    assert.equal(view.input.value, "2026-12-05");
    await view.enter("2026-09-29");
    assert.equal(view.input.value, "2026-09-29");
    // Today lies inside the window now: before #934 nothing moved.
    await view.enter("2026-12-05");
    assert.equal(view.input.value, "2026-12-05");
    await view.enter("2026-11-20");
    assert.equal(view.input.value, "2026-11-20");
    await view.enter("2027-03-01");
    assert.equal(view.input.value, "2027-03-01");
    await view.enter("2026-12-05");
    assert.equal(view.input.value, "2026-12-05");
    // "Heute" puts today at 15 % of the lanes, i.e. a day before it here.
    await view.enter("2026-10-01");
    await view.click("Today");
    assert.equal(view.input.value, "2026-12-04");
    await view.unmount();
  });
}

test("‹ and › move the shown days without the grid too (#934)", async () => {
  const view = await mount(false);
  await view.enter("2026-12-05");
  // 80 % of the lanes (800 px at 120 px a day): 5 days on.
  await view.click("Forward");
  assert.equal(view.input.value, "2026-12-10");
  await view.unmount();
});
