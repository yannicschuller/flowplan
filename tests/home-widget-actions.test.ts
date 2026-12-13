import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { HomeEnv } from "../modules/home/ui/widgets";
import { defaultLayout, makeWidget } from "../modules/shared/home-layout-schema";

const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
after(() => hooks.deregister());
const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const requests: { url: string; body?: BodyInit | null; signal?: AbortSignal | null; reply: (response: Response) => void }[] = [];
const browser = {
  window: win, document: win.document, localStorage: win.localStorage, HTMLTextAreaElement: win.HTMLTextAreaElement, location: win.location, HTMLElement: win.HTMLElement,
  Node: win.Node, Event: win.Event, Element: win.Element, IS_REACT_ACT_ENVIRONMENT: true,
  fetch(url: string, init?: RequestInit) {
    return new Promise<Response>((reply) => requests.push({ url, body: init?.body, signal: init?.signal, reply }));
  },
};
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: DashboardView } = await import("../modules/home/ui/dashboard-view");
const { default: HomeScreen } = await import("../modules/home/ui/home");
const { HomeEnvContext, WidgetBody } = await import("../modules/home/ui/widgets");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");

const boot: HomeEnv["boot"] = {
  workspace: { id: "w", name: "Test", icon: "", role: "owner" },
  user: { id: "u", name: "Test", email: "", groups: [], disabled: 0, created_at: "", isAdmin: false },
  members: [], workspaces: [], spaces: [], pages: [], favorites: [],
  notifications: [{ id: "n", page_id: null, row_id: null, thread_id: null, body: "News", read_at: null, created_at: "2026-01-01" }],
};

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    requests.length = 0;
  });
  return { host, root };
}

test("a late failure from an old dashboard source leaves the replacement loading", async (t) => {
  const { host, root } = mount(t);
  const show = (source: string) => act(async () => {
    const children = h(DashboardView, {
      pageId: "page", userId: "user", pages: [], members: [], editable: false,
      onRefresh: async () => undefined, onError: assert.fail,
      dashboard: {
        tiles: [{ id: "tile", type: "view", source, size: "medium", interactive: false, title: "", view: "" }],
        data: { tile: { available: true } },
      },
    });
    root.render(h(LocaleProvider, { locale: "en", children }));
  });
  await show("first");
  await show("second");
  assert.deepEqual(requests.map((r) => r.url), ["/api/pages/first", "/api/pages/second"]);
  await act(async () => requests[0].reply(Response.json({ error: "gone" }, { status: 404 })));
  assert.match(host.textContent, /Opening view/);
  assert.equal(requests[0].signal?.aborted, true);
  await act(async () => requests[1].reply(Response.json({ error: "gone" }, { status: 404 })));
  assert.match(host.textContent, /Not available/);
});

test("opening an unread notification navigates and reports a rejected mark-read command", async (t) => {
  const { host, root } = mount(t);
  const errors: Error[] = [];
  const screens: string[] = [];
  const failure = new Error("offline");
  const env: HomeEnv = {
    boot,
    pages: [], data: {}, today: "2026-01-01", locale: "en", clock: null, canCreate: false, editing: false,
    openPage: assert.fail, addPage: assert.fail, openCapture: assert.fail, notify: assert.fail,
    reload: assert.fail, saveNote: assert.fail, saveConfig: assert.fail, action: async () => assert.fail(),
    go: (screen) => screens.push(screen),
    mutate: async () => { throw failure; },
    notifyError: (error) => { assert.ok(error instanceof Error); errors.push(error); },
  };
  await act(async () => root.render(h(HomeEnvContext.Provider, { value: env }, h(WidgetBody, { widget: makeWidget("inbox", "inbox") }))));
  const entry = host.querySelector<HTMLButtonElement>("li button");
  assert.ok(entry);
  await act(async () => entry.click());
  assert.deepEqual(screens, ["inbox"]);
  assert.deepEqual(errors, [failure]);
});

test("dashboard reorder rolls back and reports a safe message for non-Error failures", async (t) => {
  const { host, root } = mount(t);
  const errors: string[] = [];
  const children = h(DashboardView, {
    pageId: "page", userId: "user", pages: [], members: [], editable: true,
    onRefresh: async () => { throw { token: "private" }; },
    onError: (message) => errors.push(message),
    dashboard: {
      tiles: ["a", "b"].map((id) => ({ id, type: "text", size: "medium", title: id, text: "" } as const)),
      data: {},
    },
  });
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children })));
  const edit = host.querySelector("button");
  assert.ok(edit);
  await act(async () => edit.click());
  const [first, second] = host.querySelectorAll("section");
  const drag = new Event("dragstart", { bubbles: true });
  Object.assign(drag, { dataTransfer: new win.DataTransfer() });
  await act(async () => { first.dispatchEvent(drag); });
  await act(async () => { second.dispatchEvent(new Event("drop", { bubbles: true })); });
  assert.equal(requests[0]?.url, "/api/command");
  await act(async () => requests[0].reply(Response.json({})));
  assert.equal(host.querySelector("section")?.getAttribute("aria-label"), "a");
  assert.equal(errors.length, 1);
  assert.ok(errors[0] && !errors[0].includes("private"));
});

test("a pending note belongs to its original workspace even when the next layout reuses its id", async (t) => {
  const { host, root } = mount(t);
  const updates: string[] = [];
  const show = (id: string) => act(async () => {
    const layout = { ...defaultLayout(), widgets: [makeWidget("notes", "same", { text: id })] };
    const children = h(HomeScreen, {
      boot: { ...boot, workspace: { ...boot.workspace, id }, home: {
        layout, fallback: layout, source: "workspace", fallbackSource: "builtin", teamDefault: false, updatedAt: null,
      } },
      clock: 1, pages: [], canCreate: false, customize: 0, go: assert.fail, addPage: assert.fail, openPage: assert.fail,
      openCapture: assert.fail, notify: assert.fail, notifyError: () => assert.fail(), mutate: async () => assert.fail(),
      onHome: () => updates.push(id),
    });
    root.render(h(LocaleProvider, { locale: "en", children }));
  });
  await show("first");
  const note = host.querySelector("textarea");
  assert.ok(note);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(note, "unfinished");
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(note.value, "unfinished");
  await show("second");
  assert.equal(host.querySelector("textarea")?.value, "second");
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(String(requests[0].body)), { action: "home.note", widgetId: "same", workspaceId: "first", text: "unfinished" });
  assert.deepEqual(updates, []);
  await act(async () => requests[0].reply(Response.json({})));
});

function rejectedAction(data: HomeEnv["data"]) {
  const errors: Error[] = [];
  const failure = new Error("offline");
  const env: HomeEnv = {
    boot, pages: [], clock: 1, today: "2026-01-01", locale: "en", canCreate: false, editing: false,
    data,
    openPage: assert.fail, addPage: assert.fail, openCapture: assert.fail, notify: assert.fail,
    reload: assert.fail, saveNote: assert.fail, saveConfig: assert.fail, go: assert.fail, mutate: async () => assert.fail(),
    action: async () => { throw failure; },
    notifyError: (error) => { assert.ok(error instanceof Error); errors.push(error); },
  };
  return { env, errors, failure };
}

test("a rejected journal action keeps the draft and re-enables writing", async (t) => {
  const { host, root } = mount(t);
  const { env, errors, failure } = rejectedAction({ journal: { id: "journal", kind: "journal", ok: true, data: {
      journal: { id: "page", name: "Journal", excerpt: "", today: "/#page=page", written: false, streak: 0, canWrite: true },
    } } });
  await act(async () => root.render(h(HomeEnvContext.Provider, { value: env }, h(WidgetBody, { widget: makeWidget("journal", "journal") }))));
  const note = host.querySelector("textarea");
  const form = host.querySelector("form");
  assert.ok(note && form);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(note, "keep me");
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  assert.deepEqual(errors, [failure]);
  assert.equal(note.value, "keep me");
  assert.equal(note.disabled, false);
});

test("a rejected focus start allows another attempt", async (t) => {
  const { host, root } = mount(t);
  const { env, errors, failure } = rejectedAction({
    focus: { id: "focus", kind: "focus", ok: true, data: {
      phase: "idle", focusEndsAt: null, breakEndsAt: null, timer: null, today: 0, week: 0,
    } },
  });
  await act(async () => root.render(h(HomeEnvContext.Provider, { value: env }, h(WidgetBody, { widget: makeWidget("focus", "focus") }))));
  const start = host.querySelector("button");
  assert.ok(start);
  await act(async () => start.click());
  assert.deepEqual(errors, [failure]);
  assert.equal(start.disabled, false);
});

test("a rejected task completion restores the unchecked row", async (t) => {
  const { host, root } = mount(t);
  const { env, errors, failure } = rejectedAction({
    tasks: { id: "tasks", kind: "tasks", ok: true, data: {
      items: [{ pageId: "p", rowId: "r", source: "row", due: null, text: "Task", page: "Page", canEdit: true }],
    } },
  });
  await act(async () => root.render(h(HomeEnvContext.Provider, { value: env }, h(WidgetBody, { widget: makeWidget("tasks", "tasks", { source: "view" }) }))));
  const box = host.querySelector("input");
  assert.ok(box);
  await act(async () => box.click());
  assert.deepEqual(errors, [failure]);
  assert.equal(box.checked, false);
  assert.equal(box.disabled, false);
});

test("a rejected habit edit restores the server value", async (t) => {
  const { host, root } = mount(t);
  const { env, errors, failure } = rejectedAction({
    habits: { id: "habits", kind: "habits", ok: true, data: {
      habits: { id: "p", name: "Habits", canWrite: true, items: [{ fieldId: "field", name: "Walk", done: false }] },
    } },
  });
  await act(async () => root.render(h(HomeEnvContext.Provider, { value: env }, h(WidgetBody, { widget: makeWidget("habits", "habits") }))));
  const box = host.querySelector("input");
  assert.ok(box);
  await act(async () => box.click());
  assert.deepEqual(errors, [failure]);
  assert.equal(box.checked, false);
});

test("home loads immediately, cancels a replaced batch and ignores the late response", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, root } = mount(t);
  const show = async (id: string) => {
    const layout = { ...defaultLayout(), widgets: [makeWidget("journal", "same"), makeWidget("instance", "admin")] };
    const children = h(HomeScreen, {
      boot: { ...boot, workspace: { ...boot.workspace, id }, home: {
        layout, fallback: layout, source: "workspace", fallbackSource: "builtin", teamDefault: false, updatedAt: null,
      } },
      clock: 1, pages: [], canCreate: false, customize: 0, go: assert.fail, addPage: assert.fail, openPage: assert.fail,
      openCapture: assert.fail, notify: assert.fail, notifyError: () => assert.fail(), mutate: async () => assert.fail(),
      onHome: () => assert.fail(),
    });
    await act(async () => root.render(h(LocaleProvider, { locale: "en", children })));
    await act(async () => { t.mock.timers.tick(0); });
  };
  await show("first");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/home/data");
  assert.doesNotMatch(String(requests[0].body), /instance/);
  await show("second");
  assert.equal(requests[0].signal?.aborted, true);
  assert.equal(requests.length, 2);
  const response = (name: string) => Response.json({ widgets: [{
    id: "same", kind: "journal", ok: true, data: { journal: { name, locked: true, id: "page", url: "/#page=page", excerpt: "" } },
  }] });
  await act(async () => requests[1].reply(response("current journal")));
  await act(async () => requests[0].reply(response("old journal")));
  assert.match(host.textContent, /current journal/);
  assert.doesNotMatch(host.textContent, /old journal/);
});

test("note edits restart the delay and pagehide flushes only once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, root } = mount(t);
  const { env } = rejectedAction({});
  const saved: string[] = [];
  env.saveNote = (id, text) => saved.push(id + "=" + text);
  await act(async () => root.render(h(HomeEnvContext.Provider, { value: env }, h(WidgetBody, { widget: makeWidget("notes", "note") }))));
  const note = host.querySelector("textarea");
  assert.ok(note);
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(note, text);
    note.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await type("a");
  await act(async () => { t.mock.timers.tick(699); });
  await type("ab");
  await act(async () => { t.mock.timers.tick(699); });
  assert.deepEqual(saved, []);
  await act(async () => { t.mock.timers.tick(1); });
  assert.deepEqual(saved, ["note=ab"]);
  await type("");
  await act(async () => { window.dispatchEvent(new Event("pagehide")); });
  await act(async () => { t.mock.timers.tick(700); });
  assert.deepEqual(saved, ["note=ab", "note="]);
});
