// The relation picker with its filter (#1694), drawn in a document: the bar
// shows only where there is something to filter by, conditions reach the
// server, linked records it hides stay in the value, and Escape and the focus
// stay in the picker's innermost layer.
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import type { ComponentProps, ReactNode } from "react";
import { z } from "zod";
import { filterGroupSchema } from "../modules/database-model/database-filters";
import type { Field, FilterGroup, Row } from "../modules/shared/types";

const asked: FilterGroup[] = [];
type Answer = { status?: number; body: z.core.util.JSONType };
let answer: () => Answer | Promise<Answer> = () => ({ body: { ids: [] } });
const win = new Window({
  url: "http://localhost/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      asked.push(z.object({ filter: filterGroupSchema }).parse(JSON.parse(await request.text())).filter);
      const { status, body } = await answer();
      return new win.Response(JSON.stringify(body), { status: status ?? 200, headers: { "content-type": "application/json" } });
    },
  } } },
});
win.document.documentElement.lang = "de";
const browser = {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage, navigator: win.navigator, fetch: win.fetch.bind(win),
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
after(() => win.happyDOM.close());
// Style sheets the components import: nothing of them is drawn here.
registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", shortCircuit: true, source: "" } : next(url, context)) });

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CellInput } = await import("../modules/databases/ui/cell-input");
const { InlineCellEditor } = await import("../modules/databases/ui/inline-cell-editor");
const { RelationFilterBar } = await import("../modules/databases/ui/relation-filter-bar");
const { RelationDefaultFilter } = await import("../modules/databases/ui/relation-default-filter");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "state", name: "State", type: "select", options: ["Active", "Old"] },
];
const rows = ["Acme", "Contoso", "Northwind"].map((title): Row => ({ id: title, page_id: "p", cells: { title }, position: 0, created_at: "", updated_at: "", created_by: "", updated_by: "", version: 1 }));
const wait = (ms: number) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
// The app's texts in German, whatever the default language is.
const german = (children: ReactNode) => {
  const localized = { locale: "de", children } satisfies ComponentProps<typeof LocaleProvider>;
  return createElement(LocaleProvider, localized);
};
function mount(t: TestContext) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  // Also after a failure: a picker left behind would answer the next test.
  const done = () =>
    act(async () => {
      root.unmount();
      host.remove();
    });
  t.after(done);
  return { host, root, done };
}
async function picker(t: TestContext, options: { filter?: boolean; value?: string[]; initial?: FilterGroup; disabled?: boolean } = {}) {
  const { host, root, done } = mount(t);
  const saved: Row["cells"][string][] = [];
  let closed = 0;
  const cell = createElement(CellInput, {
    field: { id: "customer", name: "Customer", type: "relation", relationPage: "p" },
    value: options.value ?? [],
    members: [],
    related: { p: rows },
    relationCreate: { database: "Customers", create: async () => true },
    relationFilter: options.filter === false ? undefined : { pageId: "p", fields, Bar: RelationFilterBar, initial: options.initial },
    disabled: options.disabled,
    onChange: (value) => {
      saved.push(value);
    },
  });
  const editor = { onClose: () => closed++, children: cell } satisfies ComponentProps<typeof InlineCellEditor>;
  await act(async () => root.render(german(createElement(InlineCellEditor, editor))));
  const $ = <T extends HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
  const choose = (el: HTMLSelectElement, value: string) =>
    act(async () => {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  return {
    $,
    choose,
    saved,
    closed: () => closed,
    labels: () => [...host.querySelectorAll(".relation-options label")].map((l) => l.textContent),
    click: (selector: string) => act(async () => $(selector).click()),
    type: (text: string) =>
      act(async () => {
        const input = $<HTMLInputElement>('input[type="search"]');
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, text);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    key: (el: Element, key: string) =>
      act(async () => {
        el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      }),
    done,
  };
}

test("no filter where the picker is given none", async (t) => {
  const p = await picker(t, { filter: false });
  assert.equal(p.$(".relation-filter"), null);
  assert.deepEqual(p.labels(), ["Acme", "Contoso", "Northwind"]);
  await p.done();
});

test("a condition limits the list once it has a value; what is linked stays", async (t) => {
  asked.length = 0;
  answer = () => ({ body: { ids: ["Acme"] } });
  const p = await picker(t, { value: ["Northwind"] });
  assert.equal(document.activeElement, p.$('input[type="search"]'));
  await p.click(".personal-filter-add");
  // The first property after the title, its control focused.
  const [property, , value] = [...document.querySelectorAll<HTMLSelectElement>(".relation-filter-panel select")];
  assert.equal(property.value, "state");
  assert.equal(document.activeElement, property);
  await wait(300);
  assert.equal(asked.length, 0);
  assert.equal(p.labels().length, 3);

  await p.choose(value, "Active");
  await wait(300);
  assert.deepEqual(asked, [{ kind: "group", join: "and", rules: [{ kind: "condition", field: "state", op: "eq", value: "Active" }] }]);
  assert.deepEqual(p.labels(), ["Acme", "Northwind"]);
  assert.equal(p.$("small").textContent, "1 ausgewählt · 1 Treffer");
  assert.equal(p.$('.relation-options [role="group"] label').textContent, "Northwind");

  // Hidden by the filter, but there: no second one is offered.
  await p.type("contoso");
  assert.match(p.$(".relation-options").textContent!, /Contoso/);
  assert.deepEqual(p.labels(), []);
  assert.equal(p.$(".relation-create"), null);
  await p.type("Contoso GmbH");
  assert.ok(p.$(".relation-create"));
  await p.type("");

  // Ticking a match keeps the hidden link.
  await p.click(".relation-options input");
  assert.deepEqual(p.saved, [["Northwind", "Acme"]]);

  // Escape: first the controls, back to their chip, then the cell.
  await p.key(value, "Escape");
  assert.equal(p.$(".relation-filter-panel"), null);
  assert.equal(document.activeElement, p.$(".toolbar-chip"));
  assert.equal(p.closed(), 0);

  // Clear filter: all records again, the focus stays in the picker.
  await p.click(".relation-filter-chips > button:last-child");
  assert.equal(p.labels().length, 3);
  assert.equal(p.$(".toolbar-chip"), null);
  assert.equal(document.activeElement, p.$(".personal-filter-add"));
  await wait(150);
  assert.equal(p.closed(), 0);
  await p.key(p.$('input[type="search"]'), "Escape");
  assert.equal(p.closed(), 1);
  await p.done();
});

test("a filter the server refuses hides nothing and says so", async (t) => {
  answer = () => ({ status: 400, body: { error: "Eigenschaft nicht gefunden." } });
  const p = await picker(t);
  await p.click(".personal-filter-add");
  await p.choose(document.querySelectorAll<HTMLSelectElement>(".relation-filter-panel select")[2], "Old");
  await wait(300);
  assert.equal(p.labels().length, 3);
  assert.match(p.$('.relation-filter [role="alert"]').textContent!, /Eigenschaft nicht gefunden\./);
  answer = () => ({ body: { ids: ["Contoso"] } });
  await p.click('.relation-filter [role="alert"] button');
  await wait(300);
  assert.equal(p.$('.relation-filter [role="alert"]'), null);
  assert.deepEqual(p.labels(), ["Contoso"]);
  await p.done();
});

// #1709: the conditions of the property's settings.
const active: FilterGroup = { kind: "group", join: "and", rules: [{ kind: "condition", field: "state", op: "eq", value: "Active" }] };
test("the picker opens with the property's filter; changing it lasts until it closes", async (t) => {
  asked.length = 0;
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  answer = async () => {
    await held;
    return { body: { ids: ["Acme"] } };
  };
  const p = await picker(t, { value: ["Northwind"], initial: active });
  assert.match(p.$(".toolbar-chip").textContent!, /Active/);
  // Until the server has answered: no list that shrinks under the pointer,
  // and Enter creates nothing.
  assert.deepEqual(p.labels(), []);
  assert.equal(p.$(".relation-options .muted"), null);
  await p.type("Con");
  await p.key(p.$('input[type="search"]'), "Enter");
  assert.deepEqual(p.saved, []);
  await p.type("");
  release();
  await wait(50);
  assert.deepEqual(asked, [active]);
  assert.deepEqual(p.labels(), ["Acme", "Northwind"]);
  // Removed: every record again.
  await p.click(".personal-filter-remove");
  assert.deepEqual(p.labels(), ["Acme", "Contoso", "Northwind"]);
  assert.equal(p.$(".toolbar-chip"), null);
  await p.done();
  // Opened again it is back.
  const again = await picker(t, { initial: active });
  assert.ok(again.$(".toolbar-chip"));
  await wait(50);
  assert.deepEqual(again.labels(), ["Acme"]);
  await again.done();
});

test("a picker nobody may change is not filtered", async (t) => {
  asked.length = 0;
  const p = await picker(t, { initial: active, disabled: true, value: ["Contoso"] });
  await wait(50);
  assert.deepEqual([asked.length, p.labels().length], [0, 3]);
  await p.done();
});

test("the relation's settings show the same bar", async (t) => {
  const { host, root } = mount(t);
  let field: Field = { id: "customer", name: "Customer", type: "relation", relationPage: "p", pickerFilter: { kind: "group", join: "and", rules: [{ kind: "condition", field: "state", op: "eq", value: "Active" }] } };
  const render = (offered: Field[]) => {
    const onChange: ComponentProps<typeof RelationDefaultFilter>["onChange"] = (pickerFilter) => {
      field = { ...field, pickerFilter };
      render(offered);
    };
    root.render(german(createElement(RelationDefaultFilter, { field, fields: offered, members: [], onChange })));
  };
  const draw = (offered: Field[]) => act(async () => render(offered));
  await draw(fields);
  assert.match(host.querySelector(".relation-default-filter .toolbar-chip")!.textContent!, /Active/);
  await act(async () => host.querySelector<HTMLElement>(".relation-filter-chips > .personal-filter-add")!.click());
  // Also a condition without its value yet stays while it is edited.
  assert.equal(host.querySelectorAll(".toolbar-chip").length, 2);
  await act(async () => host.querySelector<HTMLElement>(".personal-filter-remove")!.click());
  assert.equal(field.pickerFilter!.rules.length, 1);
  // A linked database with nothing to filter by: no setting.
  await draw([fields[0]]);
  assert.equal(host.querySelector(".relation-default-filter"), null);
});
