import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { ReactNode } from "react";

const calls: string[] = [];
const replies: (() => Promise<BrowserResponse>)[] = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: {
    navigation: { disableChildPageNavigation: true, disableMainFrameNavigation: true, disableFallbackToSetURL: true },
    fetch: { interceptor: {
      async beforeAsyncRequest({ request }) {
        calls.push(request.url);
        const reply = replies.shift();
        assert.ok(reply, request.url);
        return reply();
      },
    } },
  },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, navigator: win.navigator, document: win.document, location: win.location, CSS: win.CSS, fetch: win.fetch.bind(win),
  localStorage: win.localStorage, sessionStorage: win.sessionStorage, DOMParser: win.DOMParser,
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLSelectElement: win.HTMLSelectElement,
  Element: win.Element, Node: win.Node, ShadowRoot: win.ShadowRoot, NodeFilter: win.NodeFilter,
  Blob: win.Blob, File: win.File, FormData: win.FormData,
  IntersectionObserver: win.IntersectionObserver, MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, DOMRect: win.DOMRect,
  Event: win.Event, CustomEvent: win.CustomEvent, FocusEvent: win.FocusEvent, KeyboardEvent: win.KeyboardEvent,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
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
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h, Activity, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CommentComposer } = await import("../modules/editor-kit/ui/comment-composer");
const { mountWorkflowButton } = await import("../modules/editor-kit/ui/workflow-button");
const { mountMetric } = await import("../modules/editor-kit/ui/metric-view");
const { mountPluginBlock } = await import("../modules/flowlets/ui/plugin-block");
const { default: ExpandViewer } = await import("../modules/editor-kit/ui/expand-viewer");
const { PublishDialog, MarketplaceReceiver, openTemplateFile } = await import("../modules/editor-kit/ui/marketplace");
const issues = await import("../modules/editor-kit/ui/issue-links-store");
const icons = await import("../modules/editor-kit/ui/page-link-icons-store");
styles.deregister();

function mountRoot(t: TestContext) {
  calls.length = replies.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await act(async () => root.unmount());
    t.mock.timers.tick(1);
    t.mock.timers.reset();
    host.remove();
  });
  return root;
}
function mount(t: TestContext) {
  const root = mountRoot(t);
  return (children: ReactNode) => act(async () => { root.render(children); });
}
function button(label: string) {
  const item = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label);
  assert.ok(item, label);
  return item;
}
const click = (label: string) => act(async () => button(label).click());
const failed = async () => { throw new Error("private draft"); };
const people = async () => win.Response.json([{ id: "ada", name: "Ada", email: "ada@example.test" }]);
const composer = { body: "", label: "Comment", pageId: "first", onChange() {} };

test("page search failure keeps people available and a dismissed search stays silent", async (t) => {
  const render = mount(t);
  const late = Promise.withResolvers<BrowserResponse>();
  replies.push(people, failed, people, () => late.promise);
  await render(h(CommentComposer, composer));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await click("Mention a person or page");
  await act(async () => t.mock.timers.tick(150));
  t.mock.timers.reset();
  assert.match(document.body.textContent, /Ada/);
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "Pages could not be loaded.");
  await click("Cancel mention");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await click("Mention a person or page");
  await act(async () => t.mock.timers.tick(150));
  t.mock.timers.reset();
  assert.equal(calls.length, 4);
  await act(async () => {
    document.querySelector("input[role=combobox]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await act(async () => late.reject(null));
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.equal(document.querySelector('[role="combobox"]'), null);
});

const refused = async () => win.Response.json({ error: "Access refused." }, { status: 403 });
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("workflow validates and focuses immediately, hides private failures and retries without losing the draft", async (t) => {
  mount(t);
  const host = document.body.appendChild(document.createElement("div"));
  replies.push(async () => win.Response.json({
    pageId: "page", title: "Run", status: "active", may: true, canEdit: false,
    inputs: [{ name: "Text", type: "text", required: true }],
  }), failed, refused, async () => win.Response.json({ ok: true }));
  const view = mountWorkflowButton(host, { workflow: "page", label: "", editable: false });
  t.after(() => { view.destroy(); host.remove(); });
  await flush();
  const run = button("Run");
  const input = host.querySelector("input");
  assert.ok(input);
  run.click();
  assert.equal(document.activeElement, input);
  input.value = "draft";
  run.click();
  assert.equal(run.disabled, true);
  await flush();
  assert.equal(host.querySelector('[role="status"]')?.textContent, "That didn't work.");
  assert.equal(input.value, "draft");
  run.click();
  await flush();
  assert.match(host.textContent, /Access refused/);
  run.click();
  await flush();
  assert.match(host.textContent, /Started/);
  assert.equal(input.value, "");
  assert.equal(run.disabled, false);
});

test("metric settings recover from invalid JSON and ignore earlier requests after reopening", async (t) => {
  mount(t);
  const host = document.createElement("div");
  const stale = Promise.withResolvers<BrowserResponse>();
  replies.push(() => stale.promise, async () => new win.Response("{"), async () => win.Response.json([{ id: "new", title: "Current database" }]));
  const view = mountMetric(host, {}, { editable: true, pageId: "page" });
  t.after(() => view.destroy());
  const gear = host.querySelector("button");
  assert.ok(gear);
  gear.click();
  gear.click();
  await flush();
  const retry = host.querySelector("button:last-child:not([title])");
  assert.ok(retry instanceof HTMLButtonElement);
  assert.equal(retry.textContent, "Retry");
  retry.click();
  await flush();
  stale.resolve(win.Response.json([{ id: "old", title: "Old database" }]));
  await flush();
  assert.match(host.textContent, /Current database/);
  assert.doesNotMatch(host.textContent, /Old database/);
  assert.equal(host.querySelectorAll("select").length, 1);
});

test("malformed plugin data cannot leave a block loading or replace a destroyed block", async (t) => {
  mount(t);
  const host = document.createElement("div");
  const options = { pluginId: "plugin", label: "Plugin", data: "", editable: false, blockType: "note", shareToken: "public" };
  const stale = Promise.withResolvers<BrowserResponse>();
  replies.push(async () => win.Response.json({}), () => stale.promise);
  const view = mountPluginBlock(host, options);
  await flush();
  assert.match(host.textContent, /not available/);
  view.destroy();
  const next = mountPluginBlock(host, options);
  next.destroy();
  host.textContent = "replacement";
  stale.resolve(win.Response.json({}));
  await flush();
  assert.equal(host.textContent, "replacement");
});

test("page icons discard app requests when switching to a public page", async (t) => {
  mount(t);
  const stale = Promise.withResolvers<BrowserResponse>();
  replies.push(() => stale.promise);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const location = { pageId: "hidden" };
  icons.setLinkTargetPages([], "app");
  assert.equal(icons.linkTargetInfo(location), undefined);
  t.mock.timers.tick(30);
  assert.equal(calls.length, 1);
  icons.setLinkTargetPages([], "share");
  icons.setLinkTargetPages([], "app");
  stale.resolve(win.Response.json({ targets: { hidden: { icon: "secret", kind: "document" } } }));
  await flush();
  assert.equal(icons.linkTargetInfo(location), undefined);
  icons.setLinkTargetPages([], "share");
  t.mock.timers.tick(100);
  assert.equal(calls.length, 1);
  t.mock.timers.reset();
});

test("diagram copy and export failures stay private and a late result cannot mark the next diagram copied", async (t) => {
  const render = mount(t);
  const permission = await win.navigator.permissions.query({ name: "clipboard-write" });
  permission.state = "denied";
  const url = "data:image/svg+xml,%3Csvg%2F%3E";
  const first = { kind: "diagram", url, source: "secret", title: "First", exportUrl: failed } as const;
  await render(h(ExpandViewer, { items: [first, { ...first, title: "Second" }], onClose() {} }));
  await click("Download SVG");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That didn't work.");
  await click("Copy source");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "Copying did not work. Please allow access to the clipboard.");
  permission.state = "granted";
  await act(async () => {
    button("Copy source").click();
    button("Next").click();
  });
  assert.equal(await win.navigator.clipboard.readText(), "secret");
  assert.ok(button("Copy source"));
  assert.equal(document.querySelector('[role="alert"]'), null);
});

const publish = {
  config: { origin: "https://market.test", version: "1" },
  source: { kind: "document", workspaceId: "work", id: "item" },
  onClose() {},
} as const;
const draft = async () => win.Response.json({ title: "Example", kind: "document", category: "other", notes: [] });
const packageBytes = async () => new win.Response("package");

test("blocked marketplace popup falls back to a file and a failed native save allows retry", async (t) => {
  const render = mount(t);
  replies.push(draft, packageBytes, packageBytes);
  t.mock.method(window, "open", () => null);
  const saved: string[] = [];
  Object.assign(window, { FlowplanApp: { saveFile() { throw new Error("private draft"); } } });
  t.after(() => { Reflect.deleteProperty(window, "FlowplanApp"); });
  await render(h(PublishDialog, publish));
  await click("Open in the marketplace");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That didn't work.");
  Object.assign(window, { FlowplanApp: { saveFile(name: string) { saved.push(name); } } });
  await click("Open in the marketplace");
  assert.match(document.body.textContent, /blocked the new window/);
  assert.equal(saved.length, 1);
});

test("manual downloads preserve the marketplace window through sign-in and stop on close", async (t) => {
  const render = mount(t);
  replies.push(draft, packageBytes, packageBytes, packageBytes);
  const popup = { postMessage: t.mock.fn() };
  t.mock.method(window, "open", () => popup);
  Object.assign(window, { FlowplanApp: { saveFile() {} } });
  t.after(() => { Reflect.deleteProperty(window, "FlowplanApp"); });
  const ready = (source: typeof popup, origin: string = publish.config.origin) => act(async () => {
    const event = new Event("message");
    Object.assign(event, { source, origin, data: { type: "flowplan-marketplace-ready" } });
    window.dispatchEvent(event);
  });
  await render(h(PublishDialog, publish));
  await click("Open in the marketplace");
  await click("Download as a file");
  await ready({ postMessage: t.mock.fn() });
  await ready(popup, "https://other.test");
  assert.equal(popup.postMessage.mock.callCount(), 0);
  await ready(popup);
  assert.equal(popup.postMessage.mock.callCount(), 1);
  await click("Download as a file");
  assert.match(document.body.textContent, /Handed over/);
  await ready(popup);
  assert.equal(popup.postMessage.mock.callCount(), 2);
  await render(null);
  await ready(popup);
  assert.equal(popup.postMessage.mock.callCount(), 2);
});

test("StrictMode attaches initial comment files once and never replays them on another page", async (t) => {
  const render = mount(t);
  const url = "/api/files/2c778ace-a355-40f4-b55b-3073a85869e9";
  replies.push(async () => win.Response.json({ url }));
  const initialFiles = [{ file: new File(["demo"], "file.txt") }];
  const files: string[] = [];
  const show = (pageId: string) => render(h(StrictMode, null, h(CommentComposer, {
    ...composer, pageId, initialFiles,
    onChange(_text: string, value: import("../modules/shared/comment-content-types").CommentNode) {
      for (const file of value.attrs?.attachments || []) files.push(file.src);
    },
  })));
  await show("first");
  await show("second");
  assert.deepEqual(files, [url]);
  assert.equal(calls.filter((call) => call.endsWith("/api/upload")).length, 1);
});

test("reconnecting comment effects before the initial upload starts keeps the drop", async (t) => {
  const root = mountRoot(t);
  const { flushSync } = await import("react-dom");
  const url = "/api/files/2c778ace-a355-40f4-b55b-3073a85869e9";
  replies.push(async () => win.Response.json({ url }));
  const initialFiles = [{ file: new File(["demo"], "file.txt") }];
  const show = (mode: "visible" | "hidden", dropped: typeof initialFiles = []) =>
    root.render(h(StrictMode, null, h(Activity, { mode, children: h(CommentComposer, { ...composer, initialFiles: dropped }) })));
  await act(async () => show("visible"));
  await act(async () => {
    flushSync(() => { show("visible", initialFiles); });
    flushSync(() => { show("hidden", initialFiles); });
    flushSync(() => { show("visible", initialFiles); });
  });
  assert.equal(calls.filter((call) => call.endsWith("/api/upload")).length, 1);
});

test("a silent marketplace saves one fallback file and closing cancels an outstanding package", async (t) => {
  const render = mount(t);
  const late = Promise.withResolvers<BrowserResponse>();
  replies.push(draft, packageBytes, () => late.promise);
  const saved: string[] = [];
  const written = Promise.withResolvers<void>();
  const previous = win.happyDOM.settings.timer.maxTimeout;
  win.happyDOM.settings.timer.maxTimeout = 1;
  Object.assign(window, { FlowplanApp: { saveFile(name: string) { saved.push(name); written.resolve(); } } });
  t.after(() => {
    win.happyDOM.settings.timer.maxTimeout = previous;
    Reflect.deleteProperty(window, "FlowplanApp");
  });
  await render(h(PublishDialog, publish));
  await click("Open in the marketplace");
  await act(async () => written.promise);
  assert.match(document.body.textContent, /didn't answer/);
  assert.equal(saved.length, 1);
  await click("Open in the marketplace");
  await render(null);
  await act(async () => late.resolve(await packageBytes()));
  await flush();
  assert.equal(saved.length, 1);
});

test("comment uploads reject malformed success, allow retry, and ignore a late response for another page", async (t) => {
  const render = mount(t);
  const url = "/api/files/2c778ace-a355-40f4-b55b-3073a85869e9";
  const late = Promise.withResolvers<BrowserResponse>();
  const files: string[] = [];
  const props = { ...composer, onChange(_text: string, value: import("../modules/shared/comment-content-types").CommentNode) {
    for (const file of value.attrs?.attachments || []) files.push(file.src);
  } };
  replies.push(async () => win.Response.json({}), refused, async () => win.Response.json({ url }), () => late.promise);
  await render(h(CommentComposer, props));
  const attach = () => act(async () => {
    const input = document.querySelector('input[type="file"]');
    assert.ok(input instanceof HTMLInputElement);
    const transfer = new win.DataTransfer();
    transfer.items.add(new win.File(["demo"], "file.txt"));
    Object.defineProperty(input, "files", { value: transfer.files, configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await attach();
  assert.match(document.body.textContent, /file could not be uploaded/);
  await attach();
  assert.match(document.body.textContent, /Access refused/);
  await attach();
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.deepEqual(files, [url]);
  await attach();
  await render(h(CommentComposer, { ...props, pageId: "second" }));
  await act(async () => late.resolve(win.Response.json({ url })));
  assert.deepEqual(files, [url]);
});

test("issue preview requests share a batch, settle on disable and ignore old replies", async (t) => {
  mount(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const url = "https://github.com/example/project/issues/42";
  const stale = Promise.withResolvers<BrowserResponse>();
  replies.push(() => stale.promise, async () => win.Response.json({ previews: { [url]: { url, error: "private" } } }));
  const disable = issues.enableIssueLinks();
  const first = issues.loadIssuePreview(url);
  const other = issues.loadIssuePreview(url);
  t.mock.timers.tick(40);
  await flush();
  assert.equal(calls.length, 1);
  disable();
  assert.deepEqual(await Promise.all([first, other]), [null, null]);
  const stop = issues.enableIssueLinks();
  const next = issues.loadIssuePreview(url);
  t.mock.timers.tick(40);
  assert.deepEqual(await next, { url, error: "private" });
  stale.resolve(win.Response.json({ previews: { [url]: { url, error: "unsupported" } } }));
  await flush();
  assert.deepEqual(issues.issuePreviewOf(url), { url, error: "private" });
  stop();
  assert.equal(issues.issuePreviewOf(url), undefined);
  t.mock.timers.reset();
});

test("marketplace import discards an obsolete preview and releases failed switches and imports for retry", async (t) => {
  const render = mount(t);
  const workspace = { id: "here", name: "Here", icon: "", role: "owner" } as const;
  const boot = {
    user: { id: "user", name: "Ada", email: "", created_at: "", disabled: 0, groups: [], isAdmin: false },
    workspace, workspaces: [workspace, { ...workspace, id: "there", name: "There" }],
    pages: [], spaces: [], members: [], notifications: [], favorites: [],
  };
  const old = Promise.withResolvers<BrowserResponse>();
  const preview = (title: string) => win.Response.json({ title, kind: "document", summary: {}, creates: { name: title }, previews: [] });
  replies.push(() => old.promise, async () => preview("Current"), refused, async () => win.Response.json({ kind: "document" }));
  const imported: string[] = [];
  await render(h(MarketplaceReceiver, {
    config: publish.config, boot, onSwitchWorkspace: failed,
    onImported: ({ kind }) => { imported.push(kind); },
    FlowletImport: () => null,
  }));
  await act(async () => openTemplateFile(new File(["one"], "one")));
  await act(async () => openTemplateFile(new File(["two"], "two")));
  await act(async () => old.resolve(preview("Obsolete")));
  assert.match(document.body.textContent, /Current/);
  assert.doesNotMatch(document.body.textContent, /Obsolete/);
  const select = document.querySelector("select");
  assert.ok(select);
  await act(async () => {
    select.value = "there";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That didn't work.");
  assert.equal(button("Take over").disabled, false);
  await click("Take over");
  assert.match(document.body.textContent, /Access refused/);
  await click("Take over");
  assert.deepEqual(imported, ["document"]);
  assert.equal(document.querySelector('[role="dialog"]'), null);
});

test("workflow settings can retry a refusal and shared buttons make no requests", async (t) => {
  mount(t);
  const host = document.createElement("div");
  const options = { workflow: "", label: "", editable: true };
  const shared = mountWorkflowButton(host, { ...options, shareToken: "public" });
  assert.equal(host.dataset.state, "hidden");
  assert.equal(calls.length, 0);
  shared.destroy();
  replies.push(refused, async () => win.Response.json({ workflows: [{ pageId: "id", title: "Manual", manual: true }] }));
  const view = mountWorkflowButton(host, options);
  t.after(() => view.destroy());
  await flush();
  assert.match(host.textContent, /Access refused/);
  const retry = host.querySelector("button");
  assert.ok(retry);
  assert.equal(retry.textContent, "Retry");
  retry.click();
  await flush();
  assert.match(host.textContent, /Manual/);
});

test("failed plugin listings retry immediately and successful lists stay cached", async (t) => {
  mount(t);
  const { pagePlugins } = await import("../modules/flowlets/ui/plugin-block");
  replies.push(failed, async () => win.Response.json({ plugins: [{ id: "example", name: "Example", version: "1.0.0", blocks: [], permissions: [], settings: {}, size: { height: 200, maxHeight: 600 } }] }));
  assert.deepEqual(await pagePlugins("page"), []);
  assert.equal((await pagePlugins("page"))[0]?.id, "example");
  assert.equal((await pagePlugins("page"))[0]?.id, "example");
  assert.equal(calls.length, 2);
});

test("Flowlet listings preserve bundle identity, grants and data sources", async (t) => {
  mount(t);
  const { pagePlugins } = await import("../modules/flowlets/ui/plugin-block");
  const plugin = {
    id: "tasks", kind: "bundle", hash: "version", name: "Tasks", version: "1.0.0",
    blocks: [{ type: "tasks", label: "Tasks", icon: "", description: "", entry: "/ext/tasks", dataSources: ["tasks"] }],
    dataSources: { tasks: { name: "Tasks", properties: { title: { name: "Title", type: "text", required: true } } } },
    consent: { requested: ["records.read"], approved: null, wider: ["records.read"], network: [] },
    permissions: [], settings: {}, size: { height: 200, maxHeight: 600 },
  };
  replies.push(async () => win.Response.json({ plugins: [plugin] }));
  assert.deepEqual(await pagePlugins("flowlet-page"), [plugin]);
});
