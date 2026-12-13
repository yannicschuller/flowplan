import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { Row, View } from "../modules/shared/types";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, CSS: win.CSS, HTMLElement: win.HTMLElement, Element: win.Element,
  MutationObserver: win.MutationObserver, Node: win.Node, NodeFilter: win.NodeFilter, ResizeObserver: win.ResizeObserver,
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

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: DatabaseTimeline } = await import("../modules/databases/ui/database-timeline");
const { todayKey, dayKey, dateDay } = await import("../modules/database-model/database-timeline");
type Props = React.ComponentProps<typeof DatabaseTimeline>;

function timeline(t: TestContext, onView: Props["onView"], onSchedule: Props["onSchedule"]) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const row: Row = {
    id: "r", page_id: "p", version: 3, position: 0, created_at: "", updated_at: "", created_by: "", updated_by: "",
    cells: { title: "Plan", start: todayKey() },
  };
  const view: View = { id: "v", name: "Timeline", type: "timeline", filters: [], sorts: [] };
  return (version: number, patch: Partial<View> = {}, successors: Row["cells"][] = []) => act(async () => {
    root.render(h(DatabaseTimeline, {
      pageId: "p", rows: [row, ...successors.map((cells, i) => ({ ...row, id: "s" + i, cells }))],
      view: { ...view, ...patch }, version, editable: true, viewEditable: true,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "start", name: "Start", type: "date" },
        { id: "end", name: "End", type: "date" },
        { id: "links", name: "Links", type: "relation", relationPage: "p" },
      ],
      onOpen: () => assert.fail("unexpected open"), onView, onSchedule,
    }));
  });
}

function element<T extends HTMLElement>(selector: string) {
  const node = document.querySelector<T>(selector);
  assert.ok(node, selector);
  return node;
}

async function chooseEnd() {
  await act(async () => element<HTMLButtonElement>(".timeline-entry-label .icon-button").click());
  await act(async () => {
    const select = element<HTMLSelectElement>(".timeline-end-setup select");
    select.value = "end";
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
}

function submit() {
  const event = new window.Event("submit", { bubbles: true, cancelable: true });
  element("form").dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
}

for (const outcome of ["rejected", "refused", "saved"]) {
  test(`timeline end date ${outcome} uses the correct schema version on submit`, async (t) => {
    const versions: number[] = [];
    const patches: Partial<View>[] = [];
    const show = timeline(t, async (patch) => {
      patches.push(patch);
      if (outcome === "rejected") throw new Error("view failed");
      return outcome === "saved" ? { ok: true } : null;
    }, async (input) => { versions.push(Number(input.version)); });
    await show(7);
    await chooseEnd();
    assert.deepEqual(patches, [{ dateField: "start", endDateField: "end" }]);
    if (outcome === "rejected") assert.equal(element('[role="alert"]').textContent, "view failed");
    await show(8, outcome === "saved" ? patches[0] : {});
    await act(async () => submit());
    assert.deepEqual(versions, [outcome === "saved" ? 8 : 7]);
  });
}

test("a failed settings save rolls back the preview and a retry clears the error", async (t) => {
  const save = Promise.withResolvers<void>();
  const changes: (boolean | undefined)[] = [];
  const show = timeline(t, async (patch) => {
    changes.push(patch.timeline?.showWeekends);
    if (changes.length === 1) await save.promise;
    return { ok: true };
  }, async () => assert.fail("unexpected schedule"));
  await show(7);
  await act(async () => element<HTMLButtonElement>('[aria-controls="v-timeline-settings"]').click());
  const weekends = element<HTMLInputElement>('.timeline-settings input[type="checkbox"]');
  const initial = weekends.checked;
  await act(async () => weekends.click());
  assert.equal(weekends.checked, !initial);
  assert.equal(weekends.disabled, true);
  await act(async () => save.reject(new Error("view failed")));
  assert.equal(weekends.checked, initial);
  assert.equal(weekends.disabled, false);
  assert.equal(element('[role="alert"]').textContent, "view failed");
  await act(async () => weekends.click());
  assert.deepEqual(changes, [!initial, !initial]);
  assert.ok(!document.querySelector('[role="alert"]'));
});

test("duplicate submits wait for the pending save and a failed draft can be retried", async (t) => {
  const save = Promise.withResolvers<void>();
  const changes: Parameters<Props["onSchedule"]>[0][] = [];
  const show = timeline(t, async () => assert.fail("unexpected view change"), async (input) => {
    changes.push(input);
    if (changes.length === 1) await save.promise;
  });
  await show(7);
  await act(async () => element<HTMLButtonElement>(".timeline-entry-label .icon-button").click());
  await act(async () => {
    submit();
    submit();
    assert.equal(changes.length, 1);
  });
  await act(async () => save.reject(new Error("schedule failed")));
  assert.equal(element('form [role="alert"]').textContent, "schedule failed");
  await act(async () => submit());
  assert.equal(changes.length, 2);
  assert.deepEqual(changes[1], changes[0]);
  assert.ok(!document.querySelector("form"));
});

test("drag preview rolls back the whole move if a successor exceeds the last supported date", async (t) => {
  const show = timeline(t, async () => assert.fail("unexpected view change"), async () => assert.fail("unexpected save"));
  const today = todayKey();
  await show(7, {
    timeline: {
      scale: "month", showWeekends: true, dependencyField: "links", shiftMode: "keep", dayWidth: 20,
      range: { from: today, to: dayKey(dateDay(today)! + 7) },
    },
  }, [{ title: "Later", start: "9999-12-30", links: ["r"] }]);
  const bar = element<HTMLButtonElement>(".timeline-range-body");
  const label = bar.getAttribute("aria-label");
  const pointer = (type: string, clientX: number) => act(async () => {
    bar.dispatchEvent(new window.PointerEvent(type, { pointerId: 1, pointerType: "mouse", bubbles: true, clientX }));
  });
  await pointer("pointerdown", 100);
  await pointer("pointermove", 120);
  assert.notEqual(bar.getAttribute("aria-label"), label);
  await pointer("pointermove", 140);
  assert.equal(bar.getAttribute("aria-label"), label);
  await pointer("pointercancel", 140);
});

test("keyboard moves prevent the default immediately and report a rejection without a message", async (t) => {
  const save = Promise.withResolvers<void>();
  const moves: Parameters<Props["onSchedule"]>[0][] = [];
  const show = timeline(t, async () => assert.fail("unexpected view change"), (input) => {
    moves.push(input);
    return save.promise;
  });
  await show(7);
  const bar = element<HTMLButtonElement>(".timeline-range-body");
  await act(async () => {
    const event = new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "ArrowRight", altKey: true });
    bar.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(moves.map((input) => input.change), [{ operation: "move", days: 1 }]);
  });
  assert.equal(bar.getAttribute("aria-disabled"), "true");
  await act(async () => save.reject());
  assert.ok(element('[role="alert"]').textContent);
  assert.equal(bar.getAttribute("aria-disabled"), "false");
});
