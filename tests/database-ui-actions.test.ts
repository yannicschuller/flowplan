import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { ReactNode } from "react";
import type { Field, Row } from "../modules/shared/types";
import { recordLayoutSchema } from "../modules/shared/record-layout-schema";
import { registerDocumentFlush } from "../modules/document-model/document-flush";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, navigator: win.navigator, location: win.location, localStorage: win.localStorage,
  HTMLElement: win.HTMLElement, HTMLButtonElement: win.HTMLButtonElement, HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Node: win.Node, NodeFilter: win.NodeFilter, Element: win.Element, ShadowRoot: win.ShadowRoot,
  Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent, CSS: win.CSS,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true, fetch: async () => assert.fail("Unexpected request"),
};
for (const [key, value] of Object.entries(browser)) {
  const old = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (old) Object.defineProperty(globalThis, key, old);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
// Style sheets (e.g. the date picker's, through calendar-grid) load as empty modules.
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { ApiError, setErrorToaster } = await import("../modules/ui/ui/ui");
const { RowAccess } = await import("../modules/databases/ui/row-access");
const { RecordLayoutEditor } = await import("../modules/databases/ui/record-layout-editor");
const { PhoneDatePanel } = await import("../modules/databases/ui/database-phone-date");
const { DatabaseSprints } = await import("../modules/databases/ui/database-sprints");
const { PageToRecord } = await import("../modules/databases/ui/page-to-record");
const { NextTicketNumber } = await import("../modules/databases/ui/ticket-numbers");
const { default: ImportMapping } = await import("../modules/databases/ui/import-mapping");

const { OptionInput } = await import("../modules/databases/ui/option-picker");
const { LinkInput } = await import("../modules/databases/ui/link-cell");
const { useFeedFolds } = await import("../modules/databases/ui/feed-folds");
const { RecordPropertiesFold } = await import("../modules/databases/ui/record-properties-fold");
const { TransferDialog } = await import("../modules/databases/ui/record-transfer");
const { default: RowDocument } = await import("../modules/databases/ui/row-document");

const { RecordPropertyList } = await import("../modules/databases/ui/record-property-order");
const { RecordSubPages } = await import("../modules/databases/ui/record-sub-pages");
const { RecordToPage } = await import("../modules/databases/ui/record-to-page");
const { databaseError, validationError } = await import("../modules/databases/ui/database-action");
styles.deregister();

const row: Row = { id: "r", page_id: "db", version: 3, cells: {}, position: 0, created_at: "", updated_at: "", created_by: "", updated_by: "" };
const title: Field = { id: "name", name: "Title", type: "text" };
function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const errors: string[] = [];
  t.after(setErrorToaster((error) => errors.push(JSON.stringify(error))));
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const render = (children: ReactNode) => act(async () => root.render(children));
  return { render, errors, onError: (message: string) => errors.push(message) };
}
function button(selector: string) {
  const node = document.querySelector(selector);
  assert.ok(node instanceof HTMLButtonElement, selector);
  return node;
}
function submit() {
  const form = document.querySelector("form");
  assert.ok(form);
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

test("permission saves unlock on rejection, keep the grant and never announce failed changes as saved", async (t) => {
  const { render, errors } = mount(t);
  const requests: object[] = [];
  await render(h(RowAccess, {
    row: { ...row, access: "private", grants: [{ user_id: "guest", role: "viewer", group_id: "" }] },
    members: [], groups: [], act: async (body) => {
      requests.push(body);
      if (requests.length === 1) throw new Error("private-record-value");
      return true;
    },
  }));
  const save = button(".row-access .primary");
  await act(async () => { save.click(); save.click(); });
  assert.equal(requests.length, 1);
  assert.equal(save.disabled, false);
  assert.equal(document.querySelector(".row-access [role=status]"), null);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join(""), /private-record-value/);
  await act(async () => save.click());
  assert.deepEqual(requests[1], { action: "row.access", rowId: "r", access: "private", grants: [{ userId: "guest", role: "viewer" }] });
  assert.ok(document.querySelector(".row-access [role=status]"));
  await act(async () => button(".row-access-grant .text-button").click());
  assert.equal(document.querySelector(".row-access [role=status]"), null);
});

test("layout refusal returns to the saved checkbox and permits a retry with existing order", async (t) => {
  const { render, errors } = mount(t);
  const layout = recordLayoutSchema.parse({ order: ["other"] });
  let calls = 0;
  await render(h(RecordLayoutEditor, { fields: [title], layout, save: async (next) => {
    assert.deepEqual(next.order, layout.order);
    if (++calls === 1) throw new ApiError("Remove the active sort first.", 409);
    return true;
  } }));
  const input = document.querySelector(".record-layout input");
  assert.ok(input instanceof HTMLInputElement);
  await act(async () => input.click());
  assert.equal(input.disabled, false);
  assert.equal(input.checked, false);
  assert.match(errors.join(""), /Remove the active sort first/);
  await act(async () => input.click());
  assert.equal(input.checked, true);
  assert.equal(calls, 2);
});

test("a late date refusal leaves a newer date selected, and a rejected change can be retried", async (t) => {
  const { render } = mount(t);
  const first = Promise.withResolvers<boolean>();
  let calls = 0;
  await render(h(PhoneDatePanel, { name: "Day", value: "", allowTime: false, onDone: () => {}, onChange: async () => {
    calls++;
    if (calls === 1) return first.promise;
    if (calls === 3) throw null;
    return true;
  } }));
  const today = button('[data-choice="today"]');
  const tomorrow = button('[data-choice="tomorrow"]');
  await act(async () => { today.click(); today.click(); });
  assert.equal(calls, 1);
  await act(async () => tomorrow.click());
  await act(async () => first.resolve(false));
  assert.equal(tomorrow.getAttribute("aria-pressed"), "true");
  await act(async () => today.click());
  assert.equal(tomorrow.getAttribute("aria-pressed"), "true");
  await act(async () => today.click());
  assert.equal(today.getAttribute("aria-pressed"), "true");
});

test("a database editor cannot drag a viewer-only record into a sprint", async (t) => {
  const { render } = mount(t);
  await render(h(DatabaseSprints, {
    pageId: "db", database: { page_id: "db", fields: [title, { id: "s", name: "Sprint", type: "sprint" }], views: [], version: 1 },
    rows: [{ ...row, role: "viewer" }, { ...row, id: "writable", role: "editor" }],
    members: [], editable: true, act: async () => assert.fail("Unexpected move"), onOpen: () => {},
  }));
  assert.equal(document.querySelectorAll(".sprint-row-handle").length, 1);
  assert.equal(document.querySelectorAll(".sprint-row-title").length, 2);
});

test("page moves ignore an obsolete plan and submit once while documents flush", async (t) => {
  const { render, onError, errors } = mount(t);
  const old = Promise.withResolvers<Response>();
  const gate = Promise.withResolvers<void>();
  t.after(registerDocumentFlush("current", () => gate.promise));
  const commands: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/pages/old/to-record") return old.promise;
    if (url === "/api/pages/current/to-record") return Response.json({ databases: [{ id: "db", title: "Allowed" }] });
    commands.push(String(init.body));
    return Response.json({ id: "db", rowId: "r" });
  });
  const show = (pageId: string) => render(h(PageToRecord, { pageId, onClose: () => assert.fail("Stale close"), onMoved: () => {}, onError }));
  await show("old");
  await show("current");
  await act(async () => old.resolve(Response.json({ databases: [{ id: "obsolete", title: "Private" }] })));
  await act(async () => { submit(); submit(); });
  assert.deepEqual(commands, []);
  await act(async () => gate.resolve());
  assert.equal(commands.length, 1);
  assert.match(commands[0], /"databaseId":"db"/);
  assert.deepEqual(errors, []);
});

test("automatic import failure offers the mapping again and ignores duplicate submits", async (t) => {
  const { render, onError, errors } = mount(t);
  let calls = 0;
  let closed = 0;
  const gate = Promise.withResolvers<void>();
  await render(h(ImportMapping, {
    pageId: "db", data: { columns: ["Title"], rows: [{ Title: "sample" }] }, fields: [title], canCreate: false,
    onError, onClose: () => closed++, onImport: async () => {
      if (++calls === 1) throw new ApiError("Change the mapping.", 400);
      await gate.promise;
    },
  }));
  assert.match(errors.join(""), /Change the mapping/);
  await act(async () => { submit(); submit(); });
  assert.equal(calls, 2);
  await act(async () => gate.resolve());
  assert.equal(closed, 1);
});

test("ticket number lookup reports an actionable refusal and drops the old page number", async (t) => {
  const { render, onError, errors } = mount(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => ++calls === 1 ? Response.json({ next: 42, highest: 40 }) : Response.json({ error: "Editors only." }, { status: 403 }));
  await render(h(NextTicketNumber, { pageId: "old", onError }));
  assert.ok(document.querySelector(".ticket-next"));
  await render(h(NextTicketNumber, { pageId: "new", onError }));
  assert.equal(document.querySelector(".ticket-next"), null);
  assert.match(errors.join(""), /Editors only/);
});

test("a refused earlier chip removal cannot restore chips removed by a later save", async (t) => {
  const { render } = mount(t);
  const first = Promise.withResolvers<boolean>();
  let calls = 0;
  await render(h(OptionInput, {
    field: { ...title, type: "multiselect", options: ["a", "b"] }, value: ["a", "b"],
    onChange: async () => ++calls === 1 ? first.promise : true,
  }));
  await act(async () => button(".page-tag-remove").click());
  await act(async () => button(".page-tag-remove").click());
  await act(async () => first.resolve(false));
  assert.equal(document.querySelectorAll(".page-tag-remove").length, 0);
});

test("link saves run synchronously on Enter, keep the rejected draft and allow Escape", async (t) => {
  const { render, errors } = mount(t);
  const calls: string[] = [];
  await render(h(LinkInput, {
    type: "url", name: "URL", value: "https://example.org", editing: true,
    onChange: async (value) => { calls.push(String(value)); throw new Error("private-url"); },
  }));
  const input = document.querySelector("input");
  assert.ok(input instanceof HTMLInputElement);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "https://example.com");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.deepEqual(calls, ["https://example.com"]);
  });
  const retry = document.querySelector("input");
  assert.ok(retry instanceof HTMLInputElement);
  assert.equal(retry.value, "https://example.com");
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join(""), /private-url/);
  await act(async () => retry.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  assert.equal(calls.length, 1);
  assert.ok(document.querySelector(".link-cell-edit"));
});

function Feed({ view }: { view: string }) {
  const [folds, change] = useFeedFolds("db", view, undefined);
  return h("button", { "aria-pressed": folds.all, onClick: () => change({ all: !folds.all, rows: [] }) });
}

test("a failed feed preference stays local to its view and a later save still runs", async (t) => {
  const { render, errors } = mount(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) throw new Error("private-row");
    return Response.json({});
  });
  await render(h(Feed, { view: "a" }));
  await act(async () => button("button").click());
  assert.equal(button("button").getAttribute("aria-pressed"), "true");
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join(""), /private-row/);
  await render(h(Feed, { view: "b" }));
  assert.equal(button("button").getAttribute("aria-pressed"), "false");
  await act(async () => button("button").click());
  assert.equal(calls, 2);
});

test("rapid property folds persist in order even if the first request fails", async (t) => {
  const { render, errors } = mount(t);
  const gate = Promise.withResolvers<Response>();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => ++calls === 1 ? gate.promise : Response.json({}));
  await render(h(RecordPropertiesFold, {
    databaseId: "db", rowId: "r", count: 1, device: "desktop", summary: [], children: "field",
  }));
  await act(async () => button(".record-properties-toggle").click());
  await act(async () => button(".record-properties-summary").click());
  assert.equal(calls, 1);
  await act(async () => gate.reject(null));
  assert.equal(calls, 2);
  assert.equal(errors.length, 1);
  assert.equal(button(".record-properties-toggle").getAttribute("aria-expanded"), "true");
});

test("transfer errors stay distinct from an empty list and never reveal a prior target", async (t) => {
  const { render } = mount(t);
  const old = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (url: string) => url.endsWith("old") ? old.promise : Response.json({ error: "Reload permissions." }, { status: 409 }));
  const show = (pageId: string) => render(h(TransferDialog, {
    pageId, rowIds: ["r"], initialMode: "move", canMove: false, act: async () => assert.fail("Unexpected transfer"), onDone: () => {}, onClose: () => {},
  }));
  await show("old");
  await show("new");
  await act(async () => old.resolve(Response.json([{ id: "old", title: "Private", icon: "" }])));
  assert.match(document.body.textContent, /Reload permissions/);
  assert.doesNotMatch(document.body.textContent, /Private/);
  assert.equal(button(".transfer-dialog .primary").disabled, true);
});

function transferDialog(t: TestContext, initialMode: "copy" | "move") {
  const { render } = mount(t);
  const gate = Promise.withResolvers<{ count: number; created: string[] }>();
  const modes: string[] = [];
  const completed: string[] = [];
  t.mock.method(globalThis, "fetch", async () => Response.json([{ id: "target", title: "Target", icon: "" }]));
  const show = (canMove: boolean, pageId = "db", rowId = "r") => render(h(TransferDialog, {
    pageId, rowIds: [rowId], initialMode, canMove,
    act: async ({ mode }) => { modes.push(String(mode)); return gate.promise; },
    onDone: (_message, id) => completed.push(id), onClose: () => {},
  }));
  const finish = () => act(async () => gate.resolve({ count: 1, created: [] }));
  return { show, finish, modes, completed, render };
}

test("changing move permission during a copy keeps one request and one completion", async (t) => {
  const { show, finish, modes, completed } = transferDialog(t, "copy");
  await show(true);
  await act(async () => submit());
  await show(false);
  const disabled = button(".transfer-dialog .primary").disabled;
  await act(async () => submit());
  await finish();
  assert.deepEqual(modes, ["copy"]);
  assert.deepEqual(completed, ["target"]);
  assert.equal(disabled, true);
});

test("losing move permission leaves a usable copy action", async (t) => {
  const { show, finish, modes, completed } = transferDialog(t, "move");
  await show(true);
  await show(false);
  assert.equal(document.querySelector('[name="transfer-mode"]'), null);
  assert.equal(button(".transfer-dialog .primary").disabled, false);
  await act(async () => submit());
  await show(true);
  await finish();
  assert.deepEqual(modes, ["copy"]);
  assert.deepEqual(completed, ["target"]);
});

test("changing the page or rows or closing the dialog ignores a late transfer", async (t) => {
  const { show, finish, modes, completed, render } = transferDialog(t, "copy");
  await show(true);
  await act(async () => submit());
  await show(true, "other");
  await act(async () => submit());
  await show(true, "other", "another");
  await act(async () => submit());
  await render(null);
  await finish();
  assert.deepEqual(modes, ["copy", "copy", "copy"]);
  assert.deepEqual(completed, []);
});

test("a lost record stops reconnect requests and ignores an earlier offline failure", async (t) => {
  const { render, onError, errors } = mount(t);
  const first = Promise.withResolvers<Response>();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => ++calls === 1 ? first.promise : Response.json({ error: "gone" }, { status: 403 }));
  await render(h(RowDocument, { pageId: "db", rowId: "r", place: { id: "db", space_id: "space", workspace_id: "ws" }, userId: "member", pages: [], members: [], editable: false, onError, onChanged: async () => true }));
  await act(async () => window.dispatchEvent(new Event("online")));
  await act(async () => first.reject(null));
  await act(async () => window.dispatchEvent(new Event("online")));
  assert.equal(calls, 2);
  assert.deepEqual(errors, []);
  assert.ok(document.querySelector(".row-document-offline"));
});

test("only actionable refusals reach the database UI", () => {
  for (const error of [null, undefined, { message: "private-value" }, "private-value", new Error("private-value"), new ApiError("private-value", 500), new ApiError("https://private-value/", 409)]) {
    const text = databaseError(error);
    assert.ok(text.length > 0);
    assert.doesNotMatch(text, /private-value/);
  }
  assert.match(databaseError(new ApiError("Remove the active sort first.", 409)), /Remove the active sort/);
  assert.doesNotMatch(validationError(new Error("token=private-value")), /private-value/);
});

test("cancelling a large import closes once without reopening or submitting again", async (t) => {
  const { render, onError, errors } = mount(t);
  let calls = 0;
  let closed = 0;
  await render(h(ImportMapping, {
    pageId: "db", data: { columns: ["Title"], rows: Array.from({ length: 5001 }, () => ({ Title: "item" })) },
    fields: [title], canCreate: false, onError, onClose: () => closed++,
    onImport: (_data, _progress, signal) => new Promise<void>((_resolve, reject) => {
      calls++;
      signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")), { once: true });
    }),
  }));
  await act(async () => button(".import-progress .button").click());
  assert.equal(calls, 1);
  assert.equal(closed, 1);
  assert.deepEqual(errors, []);
  assert.equal(document.querySelector(".import-mapping"), null);
});

test("record conversion does not send a command after the source changes during flush", async (t) => {
  const { render, onError, errors } = mount(t);
  const gate = Promise.withResolvers<void>();
  t.after(registerDocumentFlush("db", () => gate.promise, "old"));
  const target = { title: "Home", spaceId: "space", parentId: null };
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    return Response.json({ target, targets: [target], properties: [] });
  });
  const show = (rowId: string) => render(h(RecordToPage, { pageId: "db", rowId, onError, onClose: () => {}, onMoved: () => assert.fail("Stale move") }));
  await show("old");
  await act(async () => submit());
  await show("new");
  await act(async () => gate.resolve());
  assert.deepEqual(requests, ["/api/pages/db/rows/old/to-page", "/api/pages/db/rows/new/to-page"]);
  assert.deepEqual(errors, []);
  assert.equal(button(".page-to-record .primary").disabled, false);
});

test("property order clears a refused move announcement and retries the queue", async (t) => {
  const { render, errors } = mount(t);
  const fields = [{ ...title, id: "a" }, { ...title, id: "b" }];
  let saves = 0;
  await render(h(RecordPropertyList, {
    databaseId: "db", fields, allFields: [title, ...fields], order: undefined, arrange: true, render: (f) => f.id,
    save: async () => {
      if (++saves === 1) throw new Error("private-order");
      return null;
    },
  }));
  const move = () => act(async () => {
    button('[data-property="a"] button').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
  });
  await move();
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join(""), /private-order/);
  assert.equal(document.querySelector('[role="status"]')?.textContent, "");
  await move();
  assert.equal(saves, 2);
  assert.equal(document.querySelector('[role="status"]')?.textContent, "");
});

test("adding a subpage twice sends one request and never navigates away from a newer record", async (t) => {
  const { render, onError } = mount(t);
  const gate = Promise.withResolvers<{ id: string }>();
  let calls = 0;
  const hash = location.hash;
  const show = (rowId: string, editable: boolean) => render(h(RecordSubPages, {
    database: {
      id: "db", workspace_id: "ws", space_id: "space", parent_id: null, title: "", icon: "", cover: "",
      kind: "database", position: 0, deleted_at: null, created_by: "", updated_at: "", locked: 0, public_token: null, full_width: 0, font: "",
    },
    rowId, pages: [], editable, onError, mutate: async () => { calls++; return gate.promise; },
  }));
  await show("first", true);
  const add = button(".record-subpages button");
  await act(async () => { add.click(); add.click(); });
  await show("second", false);
  await act(async () => gate.resolve({ id: "child" }));
  assert.equal(calls, 1);
  assert.equal(location.hash, hash);
  assert.equal(document.querySelector(".record-subpages button"), null);
});

test("saving a snapshot once still refreshes its parent if the record becomes inaccessible", async (t) => {
  const { render, onError, errors } = mount(t);
  const first = Promise.withResolvers<Response>();
  let reads = 0;
  let writes = 0;
  let changes = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "/api/command") {
      writes++;
      return Response.json({});
    }
    return ++reads === 1 ? first.promise : Response.json({ error: "No access" }, { status: 403 });
  });
  await render(h(RowDocument, {
    pageId: "db", rowId: "other", place: { id: "db", space_id: "space", workspace_id: "ws" }, userId: "member", pages: [], members: [], editable: true, onError,
    onChanged: async () => { changes++; throw new Error("private-refresh"); },
  }));
  await act(async () => button(".row-document-heading .icon-button").click());
  const save = button(".button.primary");
  await act(async () => { save.click(); save.click(); });
  await act(async () => first.reject(new Error("stale")));
  assert.equal(writes, 1);
  assert.equal(changes, 1);
  assert.ok(document.querySelector(".row-document-offline"));
  assert.equal(button(".row-document-heading .icon-button").disabled, true);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join(""), /private-refresh|stale/);
});

test("a page move hides unexpected transport details and allows one manual retry", async (t) => {
  const { render, errors, onError } = mount(t);
  let calls = 0;
  const moved: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.endsWith("/to-record")) return Response.json({ databases: [{ id: "db", title: "Allowed" }] });
    if (++calls === 1) throw new Error("private-data");
    return Response.json({ id: "db", rowId: "r" });
  });
  await render(h(PageToRecord, { pageId: "move", onClose: () => {}, onMoved: (_id, id) => moved.push(id), onError }));
  await act(async () => submit());
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join(""), /private-data/);
  await act(async () => { submit(); submit(); });
  assert.equal(calls, 2);
  assert.deepEqual(moved, ["r"]);
});
