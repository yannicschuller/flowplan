// "Seite verschieben" into a record (#231, #929) in a small DOM: the
// database found by the search, Enter, then the record chosen – the move
// carries the record. Opened for a page the workspace's list does not have
// yet (made elsewhere a moment ago), the destinations wait for it; once it
// is there, its data coming in again keeps the chosen destination (putting
// the page's old place back made "Verschieben" move it where it already
// was – tests/browser/record-sub-pages.spec.ts on CI).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

import type { Page, Space } from "../modules/shared/types";

const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = request.url.replace(/^https:\/\/flowplan\.test(?=\/)/, "");
      assert.equal(url, "/api/pages/db");
      return new win.Response(
        JSON.stringify({
          rows: [
            { id: "r1", cells: { title: "U3a Schnittstelle" } },
            { id: "r2", cells: { title: "Andere Anforderung" } },
          ],
          database: { fields: [{ id: "title", name: "Name", type: "text" }] },
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    },
  } } },
});
// A German page: the texts below are the German ones, not the default language.
win.document.documentElement.lang = "de";
const browser = {
  window: win,
  fetch: win.fetch.bind(win),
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
  ResizeObserver: win.ResizeObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (f: FrameRequestCallback) => setTimeout(() => f(0), 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  localStorage: win.localStorage,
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
const { MovePageDialog } = await import("../modules/documents/ui/move-page-dialog");

const page = (id: string, title: string, extra: Partial<Page> = {}): Page => ({
  id, title, workspace_id: "w1", space_id: "s1", parent_id: null, parent_row_id: null, kind: "document", position: 0,
  deleted_at: null, icon: "", cover: "", created_by: "", updated_at: "", locked: 0, public_token: null, full_width: 0, font: "", ...extra,
});

function setup() {
  const moves: unknown[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const spaces: Space[] = [{ id: "s1", name: "Team", parent_id: null, deleted_at: null, workspace_id: "w1", icon: "", visibility: "team", owner_id: "" }];
  const others = [page("db", "Anforderungen", { kind: "database", position: 1 }), page("sub", "Gesprächsnotizen", { parent_id: "db", parent_row_id: "r1" })];
  // `loose`: the page as the workspace's list has it (undefined: not yet).
  const render = (loose: Page | undefined) =>
    act(async () =>
      root.render(
        React.createElement(MovePageDialog, {
          open: true,
          onClose: () => {},
          page: loose,
          workspaces: [{ id: "w1", name: "W", role: "owner" }],
          currentWorkspace: "w1",
          current: { spaces, pages: loose ? [...others, loose] : others },
          onMove: async (m) => {
            moves.push(m);
            return true;
          },
        }),
      ),
    );
  const search = () => document.body.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  const moveButton = () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Verschieben")!;
  const chooseRecord = async () => {
    const input = search();
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, "Anforderungen");
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    const select = [...document.body.querySelectorAll("select")].at(-1)!;
    assert.deepEqual([...select.options].map((o) => o.text), ["Keiner – direkt in der Datenbank", "Andere Anforderung", "U3a Schnittstelle"]);
    // As Playwright's selectOption does.
    await act(async () => {
      select.value = "r1";
      select.dispatchEvent(new window.Event("input", { bubbles: true }));
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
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
  await act(async () => new Promise<void>((resolve, reject) => {
    setTimeout(() => {
      if (document.body.querySelector('option[value="r2"]')) resolve();
      else reject(new Error("The page’s current record was not loaded"));
    }, 20);
  }));
  const select = [...document.body.querySelectorAll("select")].at(-1)!;
  assert.equal(select.value, "r2", "the page's own record to start with");
  await done();
});
