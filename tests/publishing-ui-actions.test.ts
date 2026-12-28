import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { ReactNode } from "react";

const requests: { url: string; body: string; signal: { aborted: boolean } }[] = [];
const replies: (() => Promise<BrowserResponse>)[] = [];
const unexpected: string[] = [];
const win = new Window({
  url: "https://flowplan.test/share/private-token",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const url = new URL(request.url);
      if (url.pathname === "/api/public-sharing") return window.Response.json({ allowed: true });
      const body = await request.text();
      if (body.startsWith('{"action":"presence",')) return window.Response.json({ peers: [] });
      requests.push({ url: url.pathname, body, signal: request.signal });
      if (url.pathname === "/api/share/private-token/ink") return opaque();
      const next = replies.shift();
      if (!next) unexpected.push(url.pathname);
      assert.ok(next);
      return next();
    },
  } } },
});
win.document.documentElement.lang = "en";
const clipboard = await win.navigator.permissions.query({ name: "clipboard-write" });
clipboard.state = "denied";
const browser = {
  window: win, document: win.document, history: win.history, fetch: win.fetch.bind(win),
  location: win.location, navigator: win.navigator, localStorage: win.localStorage, sessionStorage: win.sessionStorage, FormData: win.FormData,
  DOMParser: win.DOMParser, File: win.File, Blob: win.Blob, HTMLDivElement: win.HTMLDivElement,
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLSelectElement: win.HTMLSelectElement, CSS: win.CSS,
  Element: win.Element, Node: win.Node, ShadowRoot: win.ShadowRoot, NodeFilter: win.NodeFilter,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, DOMRect: win.DOMRect,
  Event: win.Event, CustomEvent: win.CustomEvent, FocusEvent: win.FocusEvent, KeyboardEvent: win.KeyboardEvent,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
after(() => win.happyDOM.close());
for (const [key, value] of Object.entries(browser)) {
  const old = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (old) Object.defineProperty(globalThis, key, old);
    else Reflect.deleteProperty(globalThis, key);
  });
}
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { ApiError } = await import("../modules/ui/ui/ui");
const { PublicationCopy } = await import("../modules/publishing/ui/publication-copy");
const { SharePasswordForm } = await import("../modules/publishing/ui/share-password-form");
const { ShareLinks } = await import("../modules/publishing/ui/share-links");
const { PasswordEditor } = await import("../modules/publishing/ui/link-protection");
const { PublicCalendarGrid } = await import("../modules/publishing/ui/public-calendar-grid");
const { SharedInteractions } = await import("../modules/publishing/ui/shared-interactions");
const { useSharedLive } = await import("../modules/publishing/ui/shared-live");
const { PublicationDomain } = await import("../modules/publishing/ui/publication-domain");
const { RecordShareDialog } = await import("../modules/publishing/ui/record-share-dialog");
const { SharedCanvas } = await import("../modules/publishing/ui/shared-canvas");
const { ShareDialog } = await import("../modules/publishing/ui/share-dialog");
const { DomainWizard } = await import("../modules/publishing/ui/domain-wizard");
const { default: SharedEditor } = await import("../modules/publishing/ui/shared-editor");
const { PublicViewMemory, PublicBackLink } = await import("../modules/publishing/ui/public-view-memory");
const { RETURN_KEY } = await import("../modules/publishing/public-nav");
styles.deregister();

function mount(t: TestContext) {
  requests.length = replies.length = unexpected.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    await nextTask();
    host.remove();
    assert.deepEqual(unexpected, []);
    assert.equal(replies.length, 0);
  });
  return (children: ReactNode) => act(async () => {
    root.render(h(QueryBoundary, { accountId: "member", children }));
  });
}
const nextTask = () => act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
function button(label: string) {
  const item = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label);
  assert.ok(item, label);
  return item;
}
const click = (label: string) => act(async () => button(label).click());
function field(selector: string) {
  const element = document.querySelector(selector);
  assert.ok(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement, selector);
  return element;
}
const edit = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  const prototype = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = (form = document.querySelector("form"), twice = false) => act(async () => {
  assert.ok(form);
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  if (twice) form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
});
const alertText = () => document.querySelector('[role="alert"]')?.textContent;
const refused = async () => win.Response.json({ error: "Access refused." }, { status: 403 });
const token = "private-token";
const opaque = async () => { throw new TypeError("https://flowplan.test/share/private-token"); };

test("unlock hides transport details, keeps the password and shows the server refusal on retry", async (t) => {
  const render = mount(t);
  replies.push(opaque, refused, async () => win.Response.json({ error: token }, { status: 403 }));
  await render(h(SharePasswordForm, { token }));
  const password = field('input[name="password"]');
  await edit(password, "protected");
  await submit(document.querySelector("form"), true);
  assert.equal(requests.length, 1);
  assert.equal(alertText(), "That did not work.");
  assert.equal(password.value, "protected");
  await submit();
  assert.equal(alertText(), "Access refused.");
  await submit();
  assert.equal(alertText(), "That did not work.");
  assert.equal(requests.filter((entry) => entry.url === location.pathname).length, 0);
});

test("protection saves once, retains new typing and leaves refused drafts editable", async (t) => {
  const render = mount(t);
  const saved = Promise.withResolvers<boolean>();
  let attempts = 0;
  await render(h(PasswordEditor, { label: "Share", password: false, onSave: async () => {
    if (++attempts === 1) return saved.promise;
    throw new ApiError("Password too short.", 400);
  } }));
  const input = field("input");
  await edit(input, "original");
  await act(async () => { button("Set").click(); button("Set").click(); });
  assert.equal(attempts, 1);
  await edit(input, "revised");
  await act(async () => saved.resolve(true));
  assert.equal(input.value, "revised");
  await click("Set");
  assert.equal(alertText(), "Password too short.");
  assert.equal(input.value, "revised");
  assert.equal(button("Set").disabled, false);
});

test("failed link creation is retryable and clipboard denial reveals the manual copy field", async (t) => {
  const render = mount(t);
  let attempts = 0;
  await render(h(ShareLinks, {
    pageId: "page", links: [{ token, name: "Guest", role: "viewer", password: false, expires_at: null }],
    act: async () => {
      if (++attempts === 1) throw new ApiError("Creation refused.", 409);
      return true;
    },
  }));
  await click("Copy link Guest");
  assert.ok(field('input[readonly]').value.endsWith(token));
  await click("New link");
  const name = field('[aria-label="Link name"]');
  await edit(name, "Feedback");
  await submit(document.querySelector("form"), true);
  assert.equal(attempts, 1);
  assert.equal(alertText(), "Creation refused.");
  assert.equal(name.value, "Feedback");
  await submit();
  assert.equal(attempts, 2);
  assert.equal(document.querySelector("form"), null);
});

const bootstrap = (id: string) => win.Response.json({
  workspace: { id },
  workspaces: ["a", "b", "c"].map((value) => ({ id: value, role: "editor", name: value })),
  spaces: [{ id: id + "-private", name: "Destination " + id, visibility: "private" }],
});
const selectWorkspace = (id: string) => act(async () => {
  const picker = document.querySelector("select");
  assert.ok(picker);
  picker.value = id;
  picker.dispatchEvent(new Event("change", { bubbles: true }));
});

test("copy retries bootstrap failures, ignores stale workspaces and never submits to the previous destination", async (t) => {
  const render = mount(t);
  const stale = Promise.withResolvers<BrowserResponse>();
  const target = Promise.withResolvers<BrowserResponse>();
  replies.push(opaque, async () => bootstrap("a"), () => stale.promise, () => target.promise, refused);
  await render(h(PublicationCopy, { token, autoOpen: true }));
  assert.match(alertText() ?? "", /Workspaces could not be loaded/);
  await click("Try again");
  await selectWorkspace("b");
  await submit();
  assert.equal(requests.length, 3);
  await selectWorkspace("c");
  assert.equal(requests[2].signal?.aborted, true);
  await act(async () => target.resolve(bootstrap("c")));
  await act(async () => stale.resolve(bootstrap("b")));
  await submit(document.querySelector("form"), true);
  assert.equal(requests.length, 5);
  assert.deepEqual(JSON.parse(requests[4].body), { action: "publication.copy", token, workspaceId: "c", spaceId: "c-private" });
  assert.equal(alertText(), "Access refused.");
  assert.equal(button("Create copy").disabled, false);
});

test("signed-out and read-only visitors cannot create a workspace copy", async (t) => {
  const render = mount(t);
  replies.push(async () => new win.Response(null, { status: 401 }), async () => win.Response.json({
    workspace: { id: "read" }, workspaces: [{ id: "read", role: "viewer" }], spaces: [{ id: "space" }],
  }));
  await render(h(PublicationCopy, { token, autoOpen: true }));
  assert.ok(document.querySelector('a[href^="/api/auth/login"]'));
  await render(h(PublicationCopy, { token: "another", autoOpen: true }));
  assert.equal(button("Create copy").disabled, true);
  await submit();
  assert.equal(requests.length, 2);
});

test("domain actions preserve the theme draft, report clipboard failure and allow verification retry", async (t) => {
  const render = mount(t);
  const errors: string[] = [];
  const domain = { host: "example.org", verified: false, record: { type: "TXT", name: "proof", value: token } };
  const response = async () => win.Response.json({ enabled: true, theme: { footer: "saved" }, domain });
  replies.push(response, refused, response);
  await render(h(PublicationDomain, { pageId: "page", editable: true, password: false, onError: (message) => errors.push(message) }));
  await nextTask();
  await click("Copy value");
  assert.deepEqual(errors, ["Copying did not work – the text is selected, copy it yourself."]);
  const footer = field('input[maxlength="300"]');
  await edit(footer, "unsaved");
  await click("Check now");
  assert.equal(errors.at(-1), "Access refused.");
  await click("Check now");
  assert.equal(footer.value, "unsaved");
});

test("record responses from a previous row cannot reveal its link or unlock a private row", async (t) => {
  const render = mount(t);
  const old = Promise.withResolvers<object>();
  const errors: string[] = [];
  const record = { fields: [], links: [], private: true, publication: null, chosen: false, subPages: 0 };
  const props = {
    pageId: "page", title: "Record", open: true, onClose: () => assert.fail(),
    onError: (message: string) => errors.push(message),
    mutate: async (input: { rowId?: string }) => input.rowId === "old" ? old.promise : record,
  };
  await render(h(RecordShareDialog, { ...props, rowId: "old" }));
  await render(h(RecordShareDialog, { ...props, rowId: "new" }));
  await nextTask();
  await act(async () => old.resolve({ ...record, private: false, publication: { token } }));
  await nextTask();
  assert.ok(document.querySelector(".sh-record-private"));
  assert.equal(document.querySelector(".sh-url"), null);
  assert.equal(document.querySelector(".sh-publish button")?.hasAttribute("disabled"), true);
  assert.deepEqual(errors, []);
});

test("calendar movement refuses read-only drops and keeps the selected day for retry after a refusal", async (t) => {
  const render = mount(t);
  const start = "2026-01-01";
  const props = {
    days: [start, "2026-01-02"], labels: ["Thu", "Fri"], month: "2026-01", weekends: true,
    entries: [{ rowId: "row", title: "Visit", href: "#visit", start, end: start, occurrence: false }],
    token, pageId: "page", startField: "date",
  };
  await render(h(PublicCalendarGrid, { ...props, editable: false }));
  const drop = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(drop, "dataTransfer", { value: { getData: () => "row" } });
  await act(async () => { document.querySelectorAll(".public-calendar-day")[1].dispatchEvent(drop); });
  assert.equal(requests.length, 0);
  replies.push(async () => win.Response.json({ version: "v", cells: { date: start + "T13:30" } }), refused);
  await render(h(PublicCalendarGrid, { ...props, editable: true }));
  await click("Move Visit");
  const date = field('input[type="date"]');
  await edit(date, "2026-01-02");
  await submit(document.querySelector("form"), true);
  assert.deepEqual(JSON.parse(requests[1].body).cells, { date: "2026-01-02T13:30" });
  assert.equal(alertText(), "Access refused.");
  assert.equal(date.value, "2026-01-02");
  const pending = Promise.withResolvers<BrowserResponse>();
  replies.push(() => pending.promise);
  await submit();
  await click("Cancel");
  await act(async () => pending.resolve(win.Response.json({ version: "v", cells: { date: start } })));
  assert.equal(requests.length, 3);
  assert.equal(requests[2].signal.aborted, true);
  assert.equal(document.querySelector(".public-calendar-dialog"), null);
  assert.equal(requests.filter((entry) => entry.url === location.pathname).length, 0);
});

test("canvas load drops obsolete failures and reports only the current refusal", async (t) => {
  const render = mount(t);
  const old = Promise.withResolvers<BrowserResponse>();
  replies.push(() => old.promise, refused);
  const props = { token, kind: "whiteboard" as const, title: "Board", pages: [], children: "Preview" };
  await render(h(SharedCanvas, { ...props, pageId: "old" }));
  await click("Edit whiteboard");
  await render(h(SharedCanvas, { ...props, pageId: "new" }));
  await click("Edit whiteboard");
  await act(async () => old.reject(null));
  assert.equal(alertText(), "Access refused.");
  assert.equal(button("Edit whiteboard").disabled, false);
});


const initial = {
  role: "editor" as const, pageId: "page", title: "Guest", locked: false, html: "", comments: [],
  version: "version", canEditContent: false, cells: {}, fields: [],
};

test("guest comments survive failed posts and a newer draft survives a successful post", async (t) => {
  const render = mount(t);
  const delayed = Promise.withResolvers<BrowserResponse>();
  replies.push(opaque, refused, () => delayed.promise);
  await render(h(SharedInteractions, { draftScope: "guest", token, initial }));
  const name = field('[aria-label="Your name"]');
  const body = field("textarea");
  await edit(name, "Visitor");
  await edit(body, "First");
  await submit(document.querySelector("form"), true);
  assert.equal(requests.length, 1);
  assert.equal(alertText(), "That did not work.");
  await submit();
  assert.equal(alertText(), "Access refused.");
  assert.equal(body.value, "First");
  await submit();
  await edit(body, "Second");
  await act(async () => delayed.resolve(win.Response.json(initial)));
  assert.equal(body.value, "Second");
  assert.equal(document.querySelector('[role="status"]')?.textContent, "Comment published");
});

test("guest title saves keep unsent text mounted when history cannot be saved", async (t) => {
  const render = mount(t);
  replies.push(async () => win.Response.json(initial), refused, async () => win.Response.json({ ...initial, title: "Changed" }));
  await render(h(SharedInteractions, { draftScope: "guest", token, initial }));
  await click("Edit title");
  const title = field('[aria-label="Page title"]');
  await edit(title, "Changed");
  await click("Save changes");
  assert.equal(alertText(), "Access refused.");
  assert.equal(title.value, "Changed");
  await edit(field("textarea"), "Draft comment");
  history.replaceState({ get lastPage() { throw new Error("unavailable"); } }, "");
  try {
    await click("Save changes");
    assert.equal(requests.filter((entry) => entry.url === location.pathname).length, 0);
    assert.equal(field("textarea").value, "Draft comment");
    assert.equal(document.querySelector('[role="status"]')?.textContent, "Changes saved");
  } finally {
    history.replaceState(null, "");
  }
});

const projection = (version: string) => win.Response.json({ pgen: "generation", version, update: "AAA=" });
function liveEditor(t: TestContext) {
  const render = mount(t);
  const versions: string[] = [];
  let live: ReturnType<typeof useSharedLive>;
  function Probe({ pageId }: { pageId: string }) {
    live = useSharedLive({ token, pageId, active: true, onVersion: (v) => versions.push(v) });
    return null;
  }
  return {
    render: (pageId: string) => render(h(Probe, { pageId })),
    current: () => live,
    versions,
  };
}

test("failed live writes retry the unsaved Yjs update once and concurrent flushes share the request", async (t) => {
  const editor = liveEditor(t);
  const delayed = Promise.withResolvers<BrowserResponse>();
  replies.push(async () => projection("v1"), refused, () => delayed.promise);
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  await editor.render("page");
  const doc = editor.current().doc;
  assert.ok(doc);
  await act(async () => {
    doc.getText("guest").insert(0, "Pending");
    assert.equal(await editor.current().flush(), false);
  });
  assert.equal(editor.current().error, "Access refused.");
  await act(async () => { t.mock.timers.tick(1201); });
  t.mock.timers.reset();
  assert.equal(requests.length, 2);
  assert.equal(editor.current().state, "error");
  await act(async () => {
    const saves = [editor.current().flush(), editor.current().flush()];
    delayed.resolve(projection("v2"));
    assert.deepEqual(await Promise.all(saves), [true, true]);
  });
  const update = JSON.parse(requests[1].body).update;
  assert.ok(update);
  assert.equal(JSON.parse(requests[2].body).update, update);
  assert.equal(requests.length, 3);
  assert.equal(editor.current().state, "saved");
  assert.deepEqual(editor.versions, ["v1", "v2"]);
});

test("live editing ignores responses after navigation and cannot report a reset draft as saved", async (t) => {
  const editor = liveEditor(t);
  const old = Promise.withResolvers<BrowserResponse>();
  replies.push(() => old.promise, async () => projection("current"), async () => win.Response.json({
    pgen: "replacement", version: "reset", update: "AAA=", reset: true,
  }));
  await editor.render("old");
  await editor.render("current");
  assert.equal(requests[0].signal?.aborted, true);
  await act(async () => old.resolve(projection("obsolete")));
  const doc = editor.current().doc;
  assert.ok(doc);
  await act(async () => {
    doc.getText("guest").insert(0, "Keep this");
    assert.equal(await editor.current().flush(), false);
  });
  await act(async () => {
    doc.getText("guest").insert(0, "More ");
    assert.equal(await editor.current().flush(), false);
  });
  assert.equal(requests.length, 3);
  assert.equal(editor.current().resetRequired, true);
  assert.deepEqual(editor.versions, ["current"]);
  assert.equal(editor.current().doc?.getText("guest").toString(), "More Keep this");
  assert.equal(editor.current().state, "error");
});


test("typing during a live check keeps the local document and stops polling after reset", async (t) => {
  const editor = liveEditor(t);
  const pending = Promise.withResolvers<BrowserResponse>();
  replies.push(async () => projection("old"), () => pending.promise);
  t.mock.timers.enable({ apis: ["setInterval"] });
  await editor.render("page");
  await act(async () => { t.mock.timers.tick(1201); });
  const doc = editor.current().doc;
  assert.ok(doc);
  await act(async () => {
    doc.getText("guest").insert(0, "Local");
    pending.resolve(win.Response.json({ pgen: "new", version: "new", update: "AAA=", reset: true }));
    assert.equal(await editor.current().flush(), false);
  });
  await act(async () => { t.mock.timers.tick(2402); });
  t.mock.timers.reset();
  assert.equal(requests.length, 2);
  assert.equal(editor.current().resetRequired, true);
  assert.equal(editor.current().doc?.getText("guest").toString(), "Local");
  assert.deepEqual(editor.versions, ["old"]);
});

test("page publishing keeps access controls and serializes publication changes after refusal", async (t) => {
  const render = mount(t);
  const errors: string[] = [];
  let attempts = 0;
  const props = {
    open: true, role: "editor" as const, workspaceId: "work", members: [], spaceMembers: null,
    page: {
      id: "page", title: "Book", workspace_id: "work", space_id: "space", parent_id: null, icon: "", cover: "",
      kind: "document" as const, position: 0, deleted_at: null, created_by: "member", updated_at: "2026-01-01",
      locked: 0, public_token: null, full_width: 0, font: "",
    },
    me: { id: "member", name: "Member", email: "member@example.org" },
    onError: (message: string) => errors.push(message),
    onChanged: () => assert.fail(), onClose: () => assert.fail(),
    act: async () => {
      attempts++;
      throw new ApiError("Publishing refused.", 403);
    },
  };
  replies.push(async () => win.Response.json({ manage: false, people: [], pending: [] }), async () => win.Response.json({ enabled: false }));
  await render(h(ShareDialog, { ...props, editable: false }));
  const toggle = document.querySelector(".sh-publish button");
  assert.ok(toggle instanceof HTMLButtonElement);
  assert.equal(toggle.disabled, true);
  await render(h(ShareDialog, { ...props, editable: true }));
  await act(async () => { toggle.click(); toggle.click(); });
  assert.equal(attempts, 1);
  assert.deepEqual(errors, ["Publishing refused."]);
  assert.equal(toggle.disabled, false);
  assert.equal(toggle.getAttribute("aria-checked"), "false");
});

test("the custom domain wizard keeps the host on an opaque rejection and shows a retry refusal", async (t) => {
  const render = mount(t);
  replies.push(opaque, refused);
  await render(h(DomainWizard, {
    pageId: "page", title: "Book", pages: 1, initial: { enabled: true, domain: null },
    onChange: () => assert.fail(), onClose: () => assert.fail(),
  }));
  const host = field('input[placeholder="docs.example.org"]');
  await edit(host, "docs.example.org");
  await click("Just add it");
  assert.equal(host.value, "docs.example.org");
  assert.match(document.body.textContent ?? "", /That did not work/);
  await click("Just add it");
  assert.match(document.body.textContent ?? "", /Access refused/);
});

test("drawing and upload failures show safe feedback without exposing a private address", async (t) => {
  const render = mount(t);
  await render(h(SharedEditor, {
    html: '<div data-ink-block="a18f4743-a664-4350-81b6-1ccbb80012e8"></div>',
    presence: { pageId: "page", token, clientId: "guest" }, disabled: false, onChange: () => {},
    upload: async () => { throw new Error("https://flowplan.test/share/private-token"); },
  }));
  await nextTask();
  assert.equal(document.querySelector(".ink-block-static")?.textContent, "That did not work.");
  const input = win.document.querySelector('input[type="file"]');
  assert.ok(input instanceof win.HTMLInputElement);
  input.files.push(new win.File(["data"], "file.txt", { type: "text/plain" }));
  await act(async () => { input.dispatchEvent(new win.Event("change", { bubbles: true })); });
  assert.equal(requests.filter((r) => !r.signal.aborted).length, 1);
  assert.equal(alertText(), "That did not work.");
});


test("a corrupt public view position does not prevent the next record visit from saving its position", async (t) => {
  const render = mount(t);
  const storageKey = "view-position";
  sessionStorage.setItem(RETURN_KEY, storageKey);
  sessionStorage.setItem(storageKey, "{");
  await render(h("div", {},
    h(PublicViewMemory, { storageKey }),
    h(PublicBackLink, { storageKey, href: "?row=next", children: "Record" }),
  ));
  assert.equal(sessionStorage.getItem(RETURN_KEY), null);
  const link = document.querySelector(".public-back");
  assert.ok(link);
  const event = new Event("click", { bubbles: true, cancelable: true });
  event.preventDefault();
  await act(async () => { link.dispatchEvent(event); });
  assert.equal(sessionStorage.getItem(RETURN_KEY), storageKey);
  assert.deepEqual(JSON.parse(sessionStorage.getItem(storageKey) ?? "null"), { y: 0, x: [] });
});

test("refreshed guest permissions and record identity gate access to the editor", async (t) => {
  const render = mount(t);
  replies.push(async () => win.Response.json({ ...initial, rowId: "other" }), async () => win.Response.json({ ...initial, role: "viewer" }));
  await render(h(SharedInteractions, { draftScope: "guest", token, initial }));
  await click("Edit title");
  assert.equal(alertText(), "That did not work.");
  assert.equal(document.querySelector(".shared-edit-form"), null);
  await click("Edit title");
  assert.equal(document.querySelector(".shared-edit-form"), null);
  assert.equal(document.querySelector(".shared-interactions button"), null);
});


test("a projection reset pauses title saves until the guest explicitly loads fresh metadata", async (t) => {
  const render = mount(t);
  const content = { ...initial, canEditContent: true };
  replies.push(async () => win.Response.json(content), async () => projection("old"),
    async () => win.Response.json({ pgen: "new", version: "new", update: "AAA=", reset: true }));
  t.mock.timers.enable({ apis: ["setInterval"] });
  await render(h(SharedInteractions, { draftScope: "guest", token, initial: content }));
  await click("Edit content");
  const title = field('[aria-label="Page title"]');
  await edit(title, "Unsaved");
  await act(async () => { t.mock.timers.tick(1201); });
  assert.equal(button("Save changes").disabled, true);
  assert.equal(title.value, "Unsaved");
  replies.push(refused, async () => win.Response.json({ ...content, title: "Latest" }),
    async () => win.Response.json({ pgen: "new", version: "new", update: "AAA=" }));
  await click("Discard drafts and load latest");
  assert.equal(alertText(), "Access refused.");
  assert.equal(title.value, "Unsaved");
  await click("Discard drafts and load latest");
  assert.equal(field('[aria-label="Page title"]').value, "Latest");
  assert.equal(button("Save changes").disabled, false);
  assert.deepEqual(JSON.parse(requests.at(-1)!.body), { action: "live", pageId: "page" });
});
