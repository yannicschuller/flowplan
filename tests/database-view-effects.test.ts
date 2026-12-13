import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { DatabaseData } from "../modules/database-model/database-data";
import type { Page } from "../modules/shared/types";
import { pageLocationHash } from "../modules/ui/page-location";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, CSS: win.CSS,
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, Element: win.Element,
  Node: win.Node, MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
  localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  matchMedia: win.matchMedia.bind(win), getComputedStyle: win.getComputedStyle.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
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
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
await import("../modules/app-shell/ui/host-registration");
const { default: DatabaseView } = await import("../modules/screens/ui/database-view");
const { setErrorToaster } = await import("../modules/ui/ui/ui");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
hooks.deregister();

const page: Page = {
  id: crypto.randomUUID(), workspace_id: "workspace", space_id: "space", parent_id: null, kind: "database",
  title: "Tasks", icon: "", cover: "", position: 0, deleted_at: null, created_by: "user", updated_at: "",
  locked: 0, public_token: null, full_width: 0, font: "",
};
const data: DatabaseData = {
  database: {
    page_id: page.id, version: 1, fields: [{ id: "title", name: "Title", type: "text" }],
    views: [{ id: "table", type: "table", name: "Tasks", filters: [], sorts: [] }],
  },
  rows: [], related: {}, rowTemplates: [], form: null, comments: [],
};

function mount(t: TestContext, database = data.database, rows = data.rows, editable = database.views[0].type === "board") {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    win.history.replaceState(null, "", "/");
  });
  const errors: string[] = [];
  const requests: PromiseWithResolvers<void>[] = [];
  const saves: PromiseWithResolvers<boolean>[] = [];
  const render = (searchRequest = 0) => act(async () => {
    const view = h(DatabaseView, {
      data: { ...data, database, rows }, page, members: [], pages: [page], userId: "user", editable,
      compact: true, routeNavigation: true, searchRequest,
      onRefresh() {
        const request = Promise.withResolvers<void>();
        requests.push(request);
        return request.promise;
      },
      onError(message) { errors.push(message); },
      mutate() {
        const save = Promise.withResolvers<boolean>();
        saves.push(save);
        return save.promise;
      },
    });
    root.render(h(StrictMode, null, h(QueryBoundary, { children: view })));
  });
  const navigate = (rowId?: string, full = false) => act(async () => {
    win.history.replaceState(null, "", pageLocationHash({ pageId: page.id, rowId, full }));
    win.dispatchEvent(new win.Event("hashchange"));
  });
  return { host, errors, requests, render, navigate, saves };
}

test("a failed refresh is not proof a record is gone, and reopening retries it", async (t) => {
  const { errors, requests, render, navigate } = mount(t);
  const rowId = crypto.randomUUID();
  await render();
  await navigate(rowId);
  await render();
  assert.equal(requests.length, 1);
  await act(async () => requests[0].reject(new Error("Refresh failed")));
  assert.deepEqual(errors, ["Refresh failed"]);
  await navigate();
  await navigate(rowId);
  assert.equal(requests.length, 2);
  await act(async () => requests[1].resolve());
  assert.deepEqual(errors, ["Refresh failed", "This record is no longer available."]);
});

test("a late refresh cannot report a missing record after navigating away", async (t) => {
  const { errors, requests, render, navigate } = mount(t);
  await render();
  await navigate(crypto.randomUUID());
  await navigate(crypto.randomUUID());
  await act(async () => requests[0].reject(new Error("Previous record")));
  assert.deepEqual(errors, []);
  await navigate();
  await act(async () => requests[1].resolve());
  assert.deepEqual(errors, []);
});

for (const outcome of ["success", "failure"]) {
  test(`switching records isolates a late title upload (${outcome}) and reports it once`, async (t) => {
    const rows = [0, 1].map((position) => ({
      id: crypto.randomUUID(), page_id: page.id, cells: { title: [] }, position, version: 1,
      created_at: "2026-01-01", updated_at: "2026-01-01", created_by: "user", updated_by: "user",
    }));
    const { host, render, navigate, saves } = mount(t, {
      ...data.database, fields: [{ id: "title", name: "Title", type: "files" }],
    }, rows, true);
    const notices: string[] = [];
    t.after(setErrorToaster(({ title }) => notices.push(title)));
    const upload = Promise.withResolvers<Response>();
    const send = t.mock.fn(() => upload.promise);
    t.mock.method(globalThis, "fetch", (url: string) =>
      url === "/api/upload" ? send() : Promise.resolve(Response.json({}, { status: 404 })));
    await render();
    await navigate(rows[0].id, true);
    const picker = () => host.querySelector<HTMLInputElement>('.row-title-editor input[type="file"]');
    const first = picker();
    assert.ok(first);
    Object.defineProperty(first, "files", { value: [new File([], "a.pdf")] });
    await act(async () => { first.dispatchEvent(new window.Event("change", { bubbles: true })); });
    assert.equal(send.mock.callCount(), 1);
    await navigate(rows[1].id, true);
    const second = picker();
    assert.ok(second);
    await act(async () => upload.resolve(outcome === "success"
      ? Response.json({ url: "https://example.org/a.pdf" })
      : Response.json({ error: "Upload failed." }, { status: 400 })));
    assert.equal(saves.length, 0);
    assert.ok(second !== first);
    assert.deepEqual(notices, [outcome === "success" ? "Could not be saved." : "Upload failed."]);
  });
}

test("compact search stays folded across renders and refocuses on the next request", async (t) => {
  const { host, render } = mount(t);
  const search = () => host.querySelector<HTMLInputElement>(".database-compact-search input");
  await render(1);
  const first = search();
  assert.ok(first && first === document.activeElement);
  await act(async () => first.blur());
  await render(1);
  assert.equal(search(), null);
  await render(2);
  assert.ok(search() === document.activeElement);
});

test("board groups validate duplicates, retain failed drafts and leave a newer draft open", async (t) => {
  const { host, render, saves, errors } = mount(t, {
    ...data.database,
    fields: [...data.database.fields, { id: "status", name: "Status", type: "select", options: ["Ready"] }],
    views: [{ ...data.database.views[0], type: "board", groupBy: "status" }],
  });
  await render();
  const open = () => act(async () => host.querySelector<HTMLButtonElement>("button.board-add-group")!.click());
  const input = () => host.querySelector<HTMLInputElement>("form.board-add-group input")!;
  const edit = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const submit = () => act(async () => input().form!.requestSubmit());
  await open();
  await edit("  READY ");
  await submit();
  assert.equal(saves.length, 0);
  assert.equal(host.querySelector("form.board-add-group [role=alert]")?.textContent, "This group already exists.");
  await edit("Pending");
  await submit();
  await act(async () => saves[0].reject(new Error("Save refused")));
  assert.deepEqual(errors, ["Save refused"]);
  assert.equal(input().value, "Pending");
  await submit();
  await act(async () => host.querySelector<HTMLButtonElement>("form.board-add-group button[type=button]")!.click());
  await open();
  await edit("Review");
  await act(async () => saves[1].resolve(true));
  assert.equal(input().value, "Review");
});
