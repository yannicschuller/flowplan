// The preview of the numbers an import takes over (components/ticket-numbers.tsx,
// useTicketPreview): always of the column chosen now, also when two columns
// begin with the same values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win, EventTarget: win.EventTarget, document: win.document, location: win.location, localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true,
});
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useTicketPreview } = await import("../components/ticket-numbers");

test("a column that begins like the one before gets its own preview, the same one is asked for once", async () => {
  let asked = 0;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    asked++;
    const { numbers } = JSON.parse(String(init.body)) as { numbers: string[] };
    const taken = numbers.filter(Boolean).length;
    return Response.json({ next: 1, highest: 0, preview: { taken, invalid: numbers.length - taken, duplicates: 0, highest: 0, prefix: null } });
  }) as typeof fetch;
  let taken: number | undefined;
  const View = ({ numbers }: { numbers: string[] }) => {
    const answer = useTicketPreview("page", { numbers });
    taken = answer && answer !== "error" ? answer.preview!.taken : undefined;
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const show = async (numbers: string[]) => {
    await act(async () => root.render(createElement(View, { numbers })));
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  };
  // Both empty in their first 60 rows.
  const empty = Array<string>(60).fill("");
  await show([...empty, "PRJ-1", "PRJ-2"]);
  assert.equal(taken, 2);
  await show([...empty, "PRJ-1", ""]);
  assert.equal(taken, 1);
  await show([...empty, "PRJ-1", ""]);
  assert.equal(asked, 2);
  await act(async () => root.unmount());
});
