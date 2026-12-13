// Save and continue later (modules/forms/ui/form-draft.tsx, useFormDraft): a
// stored draft that could not be read must not be replaced, so the form
// then offers no draft button at all.
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/forms/tok" });
const browser = { window: win, document: win.document, HTMLElement: win.HTMLElement, Node: win.Node };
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
const { useFormDraft } = await import("../modules/forms/ui/form-draft");

type Seen = ReturnType<typeof useFormDraft>;
type ProbeState = { seen: Seen | null };
async function load(t: TestContext, answer: () => Promise<Response>) {
  const logged: unknown[] = [];
  const request = t.mock.method(globalThis, "fetch", () => answer());
  const errors = t.mock.method(console, "error", (...args: unknown[]) => {
    logged.push(args);
    return undefined;
  });
  const probe: ProbeState = { seen: null };
  function Probe() {
    probe.seen = useFormDraft("tok", true);
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(Probe)));
    await act(async () => {});
  } finally {
    request.mock.restore();
    errors.mock.restore();
  }
  await act(async () => root.unmount());
  return { seen: probe.seen, logged };
}

test("a stored draft is shown with the draft button", async (t) => {
  const { seen } = await load(t, async () => Response.json({ draft: { cells: { a: "x" }, page: 1 } }));
  assert.equal(seen?.loaded, true);
  assert.deepEqual(seen?.draft, { cells: { a: "x" }, page: 1 });
  assert.ok(seen?.controls, "the person can save a draft");
});

test("a draft that could not be read leaves the form without a draft button, and the failure is logged", async (t) => {
  for (const answer of [async () => new Response("{}", { status: 500 }), async () => Promise.reject(new TypeError("offline"))]) {
    const { seen, logged } = await load(t, answer);
    assert.equal(seen?.loaded, true, "the form still opens");
    assert.equal(seen?.draft, null);
    assert.equal(seen?.controls, undefined, "no save that would replace the unread draft");
    assert.equal(logged.length, 1);
  }
});

test("a form without drafts (anonymous, preview) offers none and asks nothing", async (t) => {
  let asked = 0;
  const request = t.mock.method(globalThis, "fetch", async () => (asked++, Response.json({ draft: null })));
  const probe: ProbeState = { seen: null };
  function Probe() {
    probe.seen = useFormDraft("tok", false);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(React.createElement(Probe)));
  } finally {
    request.mock.restore();
  }
  await act(async () => root.unmount());
  const result = probe.seen;
  assert.equal(asked, 0);
  assert.equal(result?.loaded, true);
  assert.equal(result?.controls, undefined);
});
