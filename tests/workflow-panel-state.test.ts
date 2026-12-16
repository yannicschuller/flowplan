import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { Workspace } from "../modules/workflows/ui/model";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage,
  HTMLElement: win.HTMLElement, HTMLButtonElement: win.HTMLButtonElement, HTMLInputElement: win.HTMLInputElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Element: win.Element, Node: win.Node, NodeFilter: win.NodeFilter, ShadowRoot: win.ShadowRoot,
  Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent, MouseEvent: win.MouseEvent,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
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
const { defaultScheduler, notifyManager } = await import("@tanstack/react-query");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { ActivateDialog, ConnectDialog, PauseDialog, TestDialog } = await import("../modules/workflows/ui/dialogs");
const { ConfigForm, useResources } = await import("../modules/workflows/ui/config-form");
const { emptyGraph, workflowNodeSchema } = await import("../modules/workflows/graph");
const ws: Workspace = { pages: [], members: [], spaces: [], fields: new Map(), workspaceId: "space" };
const noop = () => {};

function panel(t: TestContext) {
  notifyManager.setScheduler(queueMicrotask);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    notifyManager.setScheduler(defaultScheduler);
  });
  return (children: React.ReactElement, accountId = "member") => act(async () => root.render(h(QueryBoundary, { accountId, children })));
}
const primary = () => document.querySelector<HTMLButtonElement>(".modal-actions .primary")!;
const select = (index: number) => document.querySelectorAll("select")[index];
const choose = (index: number, value: string) => act(async () => {
  select(index).value = value;
  select(index).dispatchEvent(new window.Event("change", { bubbles: true }));
});
const edit = (value: string, input = document.querySelector("input")!) => act(async () => {
  Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
});

test("activation retries after a failed flush and ignores a check from a closed dialog", async (t) => {
  const render = panel(t);
  const graph = emptyGraph();
  const late = Promise.withResolvers<Response>();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => ++calls === 2 ? late.promise : Response.json({ issues: [] }));
  let retry = noop;
  let saves = 0;
  const show = (open: boolean, draft = graph) => render(h(ActivateDialog, {
    open, pageId: "a", ws, graph: draft, me: { id: "me", name: "Editor" }, runner: null,
    flush: async () => { if (++saves === 1) throw new Error("offline"); },
    onError: (_error, again) => { assert.ok(again); retry = again; },
    onClose: noop, onDone: noop, onPick: noop,
  }));
  await show(true);
  assert.equal(calls, 0);
  assert.equal(primary().disabled, true);
  await act(async () => retry());
  assert.equal(primary().disabled, false);
  await edit("release");
  await show(true, { ...graph });
  assert.equal(calls, 1);
  assert.equal(document.querySelector("input")?.value, "release");
  await show(true, emptyGraph("Asia/Tokyo"));
  assert.equal(primary().disabled, true);
  await show(false);
  await show(true);
  assert.equal(document.querySelector("input")?.value, "");
  await act(async () => late.resolve(Response.json({ issues: [{ level: "error", message: "late" }] })));
  assert.equal(primary().disabled, false);
  assert.equal(calls, 3);
  await edit("keep this note");
  await show(true, emptyGraph("Asia/Tokyo"));
  assert.equal(document.querySelector("input")?.value, "keep this note");
  assert.equal(calls, 4);
});

test("pause clears cancellation on reopen and ignores the previous page's count", async (t) => {
  const render = panel(t);
  const late = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (url: string) => url.includes("/old/") ? late.promise : Response.json({ runs: [{ id: "one" }] }));
  const show = (pageId: string, open: boolean) => render(h(PauseDialog, { pageId, open, onClose: noop, onDone: noop, onError: noop }));
  await show("old", true);
  await show("new", true);
  await act(async () => document.querySelector("input")!.click());
  assert.equal(document.querySelector("input")?.checked, true);
  await act(async () => late.resolve(Response.json({ runs: [] })));
  assert.equal(document.querySelector("input")?.checked, true);
  await show("new", false);
  await show("new", true);
  assert.equal(document.querySelector("input")?.checked, false);
});

test("connection choices survive unrelated changes and reset on node changes and remote connections", async (t) => {
  const render = panel(t);
  const nodes = ["n_first1", "n_other2", "n_final3"].map((id) => workflowNodeSchema.parse({ id, type: "logic.if", label: id }));
  const graph = { ...emptyGraph(), nodes };
  const show = (nodeId: string | null, draft = graph) => render(h(ConnectDialog, { nodeId, graph: draft, onClose: noop, onConnect: noop, onRemove: noop }));
  await show("n_first1");
  await choose(0, "false");
  await choose(1, "n_final3");
  await show("n_first1", { ...graph });
  assert.equal(select(0).value, "false");
  assert.equal(primary().disabled, false);
  await show("n_first1", { ...graph, edges: [{ id: "e_first1", from: { node: "n_first1", port: "false" }, to: { node: "n_final3", port: "in" } }] });
  assert.equal(primary().disabled, true);
  await show("n_other2");
  assert.equal(select(0).value, "true");
  await choose(1, "n_final3");
  await show(null);
  await show("n_other2");
  assert.equal(select(1).value, "");
});

test("test runs clear record targets on source, trigger and open changes while retaining the custom draft", async (t) => {
  const render = panel(t);
  const nodes = ["n_first1", "n_other2"].map((id) => workflowNodeSchema.parse({ id, type: "trigger.record.created", label: id, config: { database: "db" } }));
  const graph = { ...emptyGraph(), nodes };
  const databases = new Map([["db", { fields: [], templates: [], rows: [{ id: "row", title: "One" }], views: [] }]]);
  const show = (open: boolean) => render(h(TestDialog, { open, graph, ws, pageId: "page", databases, mode: "dry", flush: async () => {}, onClose: noop, onError: noop, onStarted: noop }));
  await show(true);
  await choose(1, "record");
  await choose(2, "row");
  assert.equal(primary().disabled, false);
  await choose(0, "n_other2");
  assert.equal(primary().disabled, true);
  assert.equal(select(2).value, "");
  await choose(2, "row");
  await show(false);
  await show(true);
  assert.equal(select(2).value, "");
  await choose(2, "row");
  await choose(1, "custom");
  await act(async () => {
    const input = document.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(input, "{");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () => primary().click());
  assert.match(document.body.textContent, /Not valid JSON/);
  await choose(1, "record");
  assert.doesNotMatch(document.body.textContent, /Not valid JSON/);
  assert.equal(select(2).value, "");
  await choose(1, "custom");
  assert.equal(document.querySelector("textarea")?.value, "{");
});

test("resource reload supersedes the first read and clears data when the page disappears", async (t) => {
  const render = panel(t);
  const late = Promise.withResolvers<Response>();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => ++calls === 1 ? late.promise : Response.json({ addresses: [{ label: "new" }] }));
  function Picker({ pageId }: { pageId?: string }) {
    const { res, reload } = useResources(pageId);
    return h("button", { onClick: reload }, res?.addresses[0]?.label);
  }
  await render(h(Picker, { pageId: "p" }));
  await act(async () => document.querySelector("button")!.click());
  assert.equal(document.body.textContent, "new");
  await act(async () => late.resolve(Response.json({ addresses: [{ label: "old" }] })));
  assert.equal(document.body.textContent, "new");
  await render(h(Picker, {}));
  assert.equal(document.body.textContent, "");
});

test("webhook details stay with the current node and disappear when editing is disabled", async (t) => {
  const render = panel(t);
  const late = Promise.withResolvers<Response>();
  let calls = 0;
  const rotated = Promise.withResolvers<Response>();
  const staleRead = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    calls++;
    if (calls === 1) return late.promise;
    if (JSON.parse(String(init.body)).rotate) return rotated.promise;
    if (calls === 5) return staleRead.promise;
    return Response.json({ hook: { url: "current", secret: "visible" } });
  });
  const show = (id: string, disabled: boolean) => {
    const node = workflowNodeSchema.parse({ id, type: "trigger.webhook", label: id });
    const picker = { graph: { ...emptyGraph(), nodes: [node] }, nodeId: id, ws, values: new Map() };
    return render(h(ConfigForm, { ctx: { pageId: "page", node, ws, disabled, databases: new Map(), picker, triggerDatabase: null }, onChange: noop }));
  };
  await show("n_first1", false);
  await show("n_other2", false);
  await act(async () => late.resolve(Response.json({ hook: { url: "previous", secret: "hidden" } })));
  assert.equal(document.querySelector("code")?.textContent, "current");
  await show("n_other2", true);
  assert.equal(document.querySelector("code"), null);
  await show("n_other2", false);
  assert.equal(calls, 3);
  const rotate = Array.from(document.querySelectorAll("button")).find((button) => button.textContent.includes("New address"));
  assert.ok(rotate);
  await act(async () => rotate.click());
  assert.equal(document.querySelector("code"), null);
  await show("n_other2", true);
  await show("n_other2", false);
  await act(async () => rotated.resolve(Response.json({ hook: { url: "renewed", secret: "updated" } })));
  await act(async () => staleRead.resolve(Response.json({ hook: { url: "obsolete", secret: "refused" } })));
  assert.equal(document.querySelector("code")?.textContent, "renewed");
  assert.equal(calls, 5);
});

function credentialPanel(t: TestContext) {
  const render = panel(t);
  const changes: string[] = [];
  const show = (method: string, { credential = "c1", disabled = false, pageId = "page", workspace = ws, accountId = "member" } = {}) => {
    const id = "n_first1";
    const node = workflowNodeSchema.parse({ id, type: "http.request", label: id, config: { url: "https://example.test", method, credential } });
    const picker = { graph: { ...emptyGraph(), nodes: [node] }, nodeId: id, ws: workspace, values: new Map() };
    return render(h(ConfigForm, { ctx: { pageId, node, ws: workspace, disabled, databases: new Map(), picker, triggerDatabase: null }, onChange: (config) => changes.push(String(config.method)) }), accountId);
  };
  const open = async () => {
    const change = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Change");
    assert.ok(change);
    await act(async () => change.click());
  };
  const fields = () => document.querySelectorAll<HTMLInputElement>('[role="dialog"] input');
  return { show, changes, open, fields };
}

const credentialList = () => Response.json({ credentials: [{ id: "c1", name: "First", host: "example.test", kind: "bearer" }] });

test("credential drafts survive a replacement and temporary read-only mode, but stay in their workspace and page", async (t) => {
  const { show, open, fields, changes } = credentialPanel(t);
  const writes: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url !== "/api/command") return credentialList();
    writes.push(JSON.parse(String(init.body)));
    return Response.json({ id: "c1" });
  });
  await show("GET");
  await open();
  await edit("Draft", fields()[0]);
  await edit("fake-token", fields()[2]);
  await show("GET", { credential: "c2" });
  assert.equal(fields()[0]?.value, "Draft");
  assert.equal(fields()[2]?.value, "fake-token");
  await show("GET", { credential: "c2", disabled: true });
  assert.equal(fields().length, 0);
  assert.equal(primary(), null);
  await show("GET", { credential: "c2" });
  assert.equal(fields()[0]?.value, "Draft");
  assert.equal(fields()[2]?.value, "fake-token");
  await act(async () => primary().click());
  assert.deepEqual(writes, [{ action: "workflow.credential.set", pageId: "page", id: "c1", name: "Draft", kind: "bearer", host: "example.test", secret: { token: "fake-token" } }]);
  assert.deepEqual(changes, []);
  await show("GET");
  await open();
  await edit("fake-token", fields()[2]);
  await show("GET", { pageId: "other" });
  assert.equal(fields().length, 0);
  await open();
  assert.equal(fields()[2]?.value, "");
  await show("GET", { pageId: "other", workspace: { ...ws, workspaceId: "elsewhere" } });
  assert.equal(fields().length, 0);
});

test("a pending credential failure while read-only preserves the draft for retry", async (t) => {
  const { show, open, fields, changes } = credentialPanel(t);
  const pending = Promise.withResolvers<Response>();
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url !== "/api/command") return credentialList();
    return ++writes === 1 ? pending.promise : Response.json({ id: "c1" });
  });
  await show("GET");
  await open();
  await edit("Draft", fields()[0]);
  await edit("fake-token", fields()[2]);
  await act(async () => primary().click());
  await show("GET", { disabled: true });
  await act(async () => pending.reject(new Error("offline")));
  await show("POST");
  assert.equal(fields()[0]?.value, "Draft");
  assert.equal(fields()[2]?.value, "fake-token");
  assert.match(document.body.textContent, /offline/);
  await act(async () => primary().click());
  assert.deepEqual(changes, ["POST"]);
  assert.equal(writes, 2);
});

test("saving a credential keeps remote edits and never overwrites a replacement selection", async (t) => {
  const { show, changes, open, fields } = credentialPanel(t);
  const saved = Promise.withResolvers<Response>();
  const replaced = Promise.withResolvers<Response>();
  let writes = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "/api/command") return ++writes === 1 ? saved.promise : replaced.promise;
    return credentialList();
  });
  const submit = async () => {
    await open();
    await act(async () => primary().click());
  };
  await show("GET");
  await submit();
  await show("POST");
  await act(async () => saved.resolve(Response.json({ id: "c1" })));
  assert.deepEqual(changes, ["POST"]);
  await submit();
  await show("GET", { credential: "c2" });
  assert.equal(fields()[0]?.value, "First");
  assert.equal(primary().disabled, true);
  await show("GET");
  await act(async () => replaced.resolve(Response.json({ id: "c1" })));
  assert.deepEqual(changes, ["POST"]);
  assert.equal(writes, 2);
});

test("credential saves cannot change a read-only node or carry a draft into another account", async (t) => {
  const { show, open, fields, changes } = credentialPanel(t);
  const saved = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (url: string) => url === "/api/command" ? saved.promise : credentialList());
  await show("GET");
  await open();
  await edit("fake-token", fields()[2]);
  await act(async () => primary().click());
  await show("GET", { disabled: true });
  await act(async () => saved.resolve(Response.json({ id: "c1" })));
  await show("GET");
  assert.deepEqual(changes, []);
  assert.equal(fields().length, 0);
  await open();
  await edit("fake-token", fields()[2]);
  await show("GET", { accountId: "another" });
  assert.equal(fields().length, 0);
  await open();
  assert.equal(fields()[2]?.value, "");
});
