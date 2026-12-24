// The relation picker with its filter (#1694), drawn in a document: the bar
// shows only where there is something to filter by, conditions reach the
// server, linked records it hides stay in the value, and Escape and the focus
// stay in the picker's innermost layer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { Field, FilterGroup } from "../modules/shared/types";

const window = new Window({ url: "http://localhost/" });
for (const name of ["document", "HTMLElement", "HTMLInputElement", "HTMLSelectElement", "HTMLOptGroupElement", "Element", "Node", "Event", "KeyboardEvent", "MouseEvent", "MutationObserver", "localStorage"])
  Object.defineProperty(globalThis, name, { value: (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true });
Object.assign(globalThis, {
  window,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: (f: FrameRequestCallback) => setTimeout(() => f(0), 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
});
// Node has a navigator, but none that is online.
Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
// Style sheets the components import, and Next's error boundary (its
// catchError comes with Next's own build): nothing of them is drawn here.
registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : url.endsWith(".css") ? "" : null;
    return source === null ? next(url, context) : { format: "module", shortCircuit: true, source };
  },
});
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CellInput } = await import("../modules/databases/ui/cell-input");
const { InlineCellEditor } = await import("../modules/databases/ui/inline-cell-editor");
const { RelationFilterBar } = await import("../modules/databases/ui/relation-filter-bar");
const { RelationDefaultFilter } = await import("../modules/databases/ui/relation-default-filter");

const asked: FilterGroup[] = [];
let answer: () => Response = () => Response.json({ ids: [] });
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  asked.push((JSON.parse(String(init?.body)) as { filter: FilterGroup }).filter);
  return answer();
}) as typeof fetch;

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "state", name: "State", type: "select", options: ["Active", "Old"] },
];
const rows = ["Acme", "Contoso", "Northwind"].map((title) => ({ id: title, cells: { title } }));
const wait = (ms: number) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function picker(options: { filter?: boolean; value?: string[]; initial?: FilterGroup; disabled?: boolean } = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const saved: unknown[] = [];
  let closed = 0;
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(InlineCellEditor, {
        onClose: () => void closed++,
        children: createElement(CellInput, {
          field: { id: "customer", name: "Customer", type: "relation", relationPage: "p" },
          value: options.value ?? [],
          members: [],
          related: { p: rows } as never,
          relationCreate: { database: "Customers", create: async () => true },
          relationFilter: options.filter === false ? undefined : { pageId: "p", fields, Bar: RelationFilterBar, initial: options.initial },
          disabled: options.disabled,
          onChange: (v: unknown) => void saved.push(v),
        }),
      }),
    ),
  );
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
    key: (el: Element, key: string) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))),
    done: () => act(async () => (root.unmount(), host.remove())),
  };
}

test("no filter where the picker is given none", async () => {
  const p = await picker({ filter: false });
  assert.equal(p.$(".relation-filter"), null);
  assert.deepEqual(p.labels(), ["Acme", "Contoso", "Northwind"]);
  await p.done();
});

test("a condition limits the list once it has a value; what is linked stays", async () => {
  asked.length = 0;
  answer = () => Response.json({ ids: ["Acme"] });
  const p = await picker({ value: ["Northwind"] });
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
  assert.match(p.$("small").textContent!, /^1 \S+ · 1 /);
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

test("a filter the server refuses hides nothing and says so", async () => {
  answer = () => Response.json({ error: "Eigenschaft nicht gefunden." }, { status: 400 });
  const p = await picker();
  await p.click(".personal-filter-add");
  await p.choose(document.querySelectorAll<HTMLSelectElement>(".relation-filter-panel select")[2], "Old");
  await wait(300);
  assert.equal(p.labels().length, 3);
  assert.ok(p.$('.relation-filter [role="alert"]'));
  answer = () => Response.json({ ids: ["Contoso"] });
  await p.click('.relation-filter [role="alert"] button');
  await wait(300);
  assert.equal(p.$('.relation-filter [role="alert"]'), null);
  assert.deepEqual(p.labels(), ["Contoso"]);
  await p.done();
});

// #1709: the conditions of the property's settings.
const active: FilterGroup = { kind: "group", join: "and", rules: [{ kind: "condition", field: "state", op: "eq", value: "Active" }] };
test("the picker opens with the property's filter; changing it lasts until it closes", async () => {
  asked.length = 0;
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const fetched = globalThis.fetch;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => (await held, fetched(...args))) as typeof fetch;
  answer = () => Response.json({ ids: ["Acme"] });
  const p = await picker({ value: ["Northwind"], initial: active });
  try {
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
  } finally {
    globalThis.fetch = fetched;
  }
  assert.deepEqual(asked, [active]);
  assert.deepEqual(p.labels(), ["Acme", "Northwind"]);
  // Removed: every record again.
  await p.click(".personal-filter-remove");
  assert.deepEqual(p.labels(), ["Acme", "Contoso", "Northwind"]);
  assert.equal(p.$(".toolbar-chip"), null);
  await p.done();
  // Opened again it is back.
  const again = await picker({ initial: active });
  assert.ok(again.$(".toolbar-chip"));
  await wait(50);
  assert.deepEqual(again.labels(), ["Acme"]);
  await again.done();
});

test("a picker nobody may change is not filtered", async () => {
  asked.length = 0;
  const p = await picker({ initial: active, disabled: true, value: ["Contoso"] });
  await wait(50);
  assert.deepEqual([asked.length, p.labels().length], [0, 3]);
  await p.done();
});

test("the relation's settings show the same bar", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let field = { id: "customer", name: "Customer", type: "relation", relationPage: "p", pickerFilter: active } as Field;
  const render = (offered: Field[]) =>
    root.render(createElement(RelationDefaultFilter, { field, fields: offered, members: [], onChange: (pickerFilter) => ((field = { ...field, pickerFilter }), render(offered)) }));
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
  await act(async () => (root.unmount(), host.remove()));
});
