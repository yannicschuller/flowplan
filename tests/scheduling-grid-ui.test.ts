// The scheduling grid as rendered (modules/scheduling/ui/scheduling-grid.tsx,
// happy-dom, the server answered through its fetch interceptor): rows with what they say to a
// screen reader, the frame red with the names where it overlaps, the arrow
// keys moving it and Shift changing the length, "Next free time" taking the
// first suggestion, and the frame following the start given from outside.
// A fixed day, never today's.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { registerHooks } from "node:module";

// Style sheets the component imports load as nothing.
registerHooks({
  load(url, context, next) {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    return next(url, context);
  },
});

const zone = "Europe/Berlin";
const day = "2030-03-12";
// Berlin is UTC+1 in March before the change.
const at = (hhmm: string) => Date.parse(`${day}T${hhmm}:00+01:00`);
const asked: string[] = [];
// The server's answers, through happy-dom's fetch interceptor.
const win = new Window({
  url: "https://flowplan.test/",
  settings: {
    fetch: {
      interceptor: {
        beforeAsyncRequest: async ({ request }) => {
          asked.push(request.url);
          const u = new URL(request.url);
          const people = [
            { id: "me", name: "Mara", shared: true, busy: [] },
            { id: "ben", name: "Ben", shared: true, busy: [[at("10:00"), at("11:00")], [at("12:30"), at("13:30")]] },
            { id: "cleo", name: "Cleo", shared: false, busy: [] },
          ];
          const slots = u.searchParams.get("duration") ? [at("13:30")] : [];
          return win.Response.json({ people, slots });
        },
      },
    },
  },
});
// The fork's default language is Japanese: this test reads the German texts.
win.document.documentElement.lang = "de";
const browser = {
  window: win,
  document: win.document,
  location: win.location,
  fetch: win.fetch.bind(win),
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  ResizeObserver: win.ResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { SchedulingGrid } = await import("../modules/scheduling/ui/scheduling-grid");

let current = { start: `${day}T10:30`, duration: 30 };
const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
// The dialog's side: it keeps the start and length the grid reports and
// renders the grid again with them.
function show() {
  root.render(
    React.createElement(SchedulingGrid, {
      workspaceId: "w",
      people: ["me", "ben", "cleo"],
      names: (id: string) => id,
      start: current.start,
      duration: current.duration,
      zone,
      onChange: (start: string, duration: number) => {
        current = { start, duration };
        show();
      },
    }),
  );
}
await act(async () => show());
await act(async () => await new Promise((r) => setTimeout(r, 20)));
const frame = () => {
  const slider = host.querySelector('[role="slider"]');
  assert.ok(slider, "the meeting's frame");
  return slider;
};
const status = () => host.querySelector(".sg-status")!.textContent;
const key = async (k: string, shiftKey = false) =>
  await act(async () => {
    frame().dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true }));
  });

test("rows: busy times per person, opted out as no information, All together", () => {
  assert.ok(asked[0].includes("/api/scheduling/freebusy?") && asked[0].includes(`from=${Date.parse(`${day}T00:00:00+01:00`)}`), "the day's times");
  const labels = [...host.querySelectorAll('[role="gridcell"]')].map((c) => c.getAttribute("aria-label"));
  assert.deepEqual(labels, ["Alle: belegt 10:00–11:00, 12:30–13:30", "Mara: frei", "Ben: belegt 10:00–11:00, 12:30–13:30", "Cleo: keine Angabe"]);
  assert.equal(host.querySelectorAll(".sg-row.hidden-times").length, 1);
});

test("an overlap turns the frame red and names who is busy; the keys move it", async () => {
  assert.match(frame().className, /clash/);
  assert.equal(status(), "Überschneidung mit: Ben");
  await key("ArrowRight");
  await key("ArrowRight");
  assert.equal(current.start, `${day}T11:00`);
  assert.doesNotMatch(frame().className, /clash/);
  assert.equal(status(), "Alle mit Angaben sind frei.");
  await key("ArrowRight", true);
  assert.deepEqual(current, { start: `${day}T11:00`, duration: 45 });
  await key("ArrowLeft", true);
  assert.equal(frame().getAttribute("aria-valuetext"), "11:00–11:30");
});

test("next free time takes the first suggestion after the meeting", async (t) => {
  const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Nächste freie Zeit"))!;
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await act(async () => {
    await t.waitFor(() => assert.equal(current.start, `${day}T13:30`), { interval: 5, timeout: 2000 });
  });
  assert.equal(asked.length, 2, "the day once, then the search");
  const q = new URL(asked.at(-1)!, "https://flowplan.test").searchParams;
  assert.equal(q.get("duration"), "30");
  assert.equal(Number(q.get("from")), at("11:00") + 60_000);
  assert.equal(current.start, `${day}T13:30`);
});

test("a start given from outside moves the frame", async () => {
  current = { start: `${day}T12:45`, duration: 30 };
  await act(async () => show());
  assert.equal(frame().getAttribute("aria-valuetext"), "12:45–13:15, belegt: Ben");
  assert.match(frame().className, /clash/);
  // Another day: its busy times are asked for.
  current = { start: "2030-03-13T09:00", duration: 30 };
  await act(async () => show());
  assert.match(asked.at(-1)!, new RegExp(`from=${Date.parse("2030-03-13T00:00:00+01:00")}`));
  await act(async () => root.unmount());
});
