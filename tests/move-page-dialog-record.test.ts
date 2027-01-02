// "Seite verschieben" into a record (#231, #929) in a small DOM: the
// database found by the search, Enter, then the record chosen – the move
// carries the record. Opened for a page the workspace's list does not have
// yet (made elsewhere a moment ago), the destinations wait for it; once it
// is there, its data coming in again keeps the chosen destination (putting
// the page's old place back made "Verschieben" move it where it already
// was – tests/browser/record-sub-pages.spec.ts on CI).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement,
  HTMLOptGroupElement: win.HTMLOptGroupElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  DOMRect: win.DOMRect,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (f: FrameRequestCallback) => setTimeout(() => f(0), 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  localStorage: win.localStorage,
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { MovePageDialog } = await import("../components/move-page-dialog");

const page = (id: string, title: string, extra: Record<string, unknown> = {}) =>
  ({ id, title, space_id: "s1", parent_id: null, parent_row_id: null, kind: "document", position: 0, deleted_at: null, ...extra }) as never;

const TEXT = { fields: [{ id: "title", name: "Name", type: "text" }], rows: [{ id: "r1", cells: { title: "U3a Schnittstelle" } }, { id: "r2", cells: { title: "Andere Anforderung" } }] };
function setup({ fields, ...stored }: { fields: unknown[]; rows: unknown[]; related?: unknown; relatedSchemas?: unknown } = TEXT, names = ["Andere Anforderung", "U3a Schnittstelle"]) {
  globalThis.fetch = (async (url: string) => {
    assert.equal(url, "/api/pages/db");
    return new Response(
      JSON.stringify({
        ...stored,
        database: { fields },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
  const moves: unknown[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const spaces = [{ id: "s1", name: "Team", parent_id: null, deleted_at: null }] as never[];
  const others = [page("db", "Anforderungen", { kind: "database", position: 1 }), page("sub", "Gesprächsnotizen", { parent_id: "db", parent_row_id: "r1" })];
  // `loose`: the page as the workspace's list has it (undefined: not yet).
  const render = (loose: unknown) =>
    act(async () =>
      root.render(
        React.createElement(MovePageDialog, {
          open: true,
          onClose: () => {},
          page: loose as never,
          workspaces: [{ id: "w1", name: "W", role: "owner" }],
          currentWorkspace: "w1",
          current: { spaces, pages: loose ? [...others, loose as never] : others },
          members: [{ id: "u1", name: "Mara Brandt" }],
          onMove: async (m) => {
            moves.push(m);
            return true;
          },
        }),
      ),
    );
  const search = () => document.body.querySelector('input[role="combobox"]') as unknown as HTMLInputElement;
  const moveButton = () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Verschieben") as unknown as HTMLButtonElement;
  const chooseRecord = async () => {
    const input = search();
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, "Anforderungen");
      input.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
    });
    await act(async () => {
      input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }) as unknown as Event);
    });
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    const select = [...document.body.querySelectorAll("select")].at(-1) as unknown as HTMLSelectElement;
    assert.deepEqual([...select.options].map((o) => o.text), ["Keiner – direkt in der Datenbank", ...names]);
    // As Playwright's selectOption does.
    await act(async () => {
      select.value = "r1";
      select.dispatchEvent(new win.Event("input", { bubbles: true }) as unknown as Event);
      select.dispatchEvent(new win.Event("change", { bubbles: true }) as unknown as Event);
    });
  };
  const done = () => act(async () => root.unmount());
  return { render, search, moveButton, chooseRecord, moves, done };
}

test("Enter on a database, then a record: the move goes below the record, also when the page's data comes in again", async () => {
  const { render, moveButton, chooseRecord, moves, done } = setup();
  await render(page("loose", "Flussdiagramme"));
  await chooseRecord();
  // The page's data again (the list refreshed, the title changed elsewhere).
  await render(page("loose", "Flussdiagramme (neu)"));
  await act(async () => moveButton().click());
  assert.deepEqual(moves, [{ spaceId: "s1", parentId: "db", parentRowId: "r1", workspaceId: "w1" }]);
  await done();
});

test("opened before the workspace's list has the page: the destinations wait for it", async () => {
  const { render, search, moveButton, chooseRecord, moves, done } = setup();
  await render(undefined);
  assert.equal(search().disabled, true, "nothing to choose that the page's place would replace");
  assert.equal(moveButton().disabled, true);
  // The page arrives: now the destination can be chosen, and stays chosen.
  await render(page("loose", "Flussdiagramme"));
  assert.equal(search().disabled, false);
  await chooseRecord();
  await render(page("loose", "Flussdiagramme"));
  await act(async () => moveButton().click());
  assert.deepEqual(moves, [{ spaceId: "s1", parentId: "db", parentRowId: "r1", workspaceId: "w1" }]);
  await done();
});

test("once the page is known, the dialog starts at its place, its record included", async () => {
  const { render, search, done } = setup();
  await render(undefined);
  assert.equal(search().disabled, true);
  await render(page("loose", "Flussdiagramme", { parent_id: "db", parent_row_id: "r2" }));
  await act(async () => new Promise((r) => setTimeout(r, 20)));
  const select = [...document.body.querySelectorAll("select")].at(-1) as unknown as HTMLSelectElement;
  assert.equal(select.value, "r2", "the page's own record to start with");
  await done();
});

test("records titled by a person are offered by name (#2081)", async () => {
  const id = "u1";
  const { render, moveButton, chooseRecord, moves, done } = setup({ fields: [{ id: "title", name: "Wer", type: "person" }], rows: [{ id: "r1", cells: { title: id } }, { id: "r2", cells: { title: "gone" } }] }, ["Ohne Titel", "Mara Brandt"]);
  await render(page("loose", "Flussdiagramme"));
  await chooseRecord();
  await act(async () => moveButton().click());
  assert.equal((moves[0] as { parentRowId: string }).parentRowId, "r1");
  await done();
});

test("records titled by a linked record are offered by its name (#2081)", async () => {
  const fields = [{ id: "title", name: "Firma", type: "relation", relationPage: "firms" }];
  const linked = { related: { firms: [{ id: "f1", cells: { title: "Acme" } }] }, relatedSchemas: { firms: [{ id: "title", name: "Name", type: "text" }] } };
  const { render, chooseRecord, done } = setup({ fields, rows: [{ id: "r1", cells: { title: ["f1"] } }], ...linked }, ["Acme"]);
  await render(page("loose", "Flussdiagramme"));
  await chooseRecord();
  await done();
});
