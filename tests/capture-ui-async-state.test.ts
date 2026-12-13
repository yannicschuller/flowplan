import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { ReactNode } from "react";
import type { Bootstrap, Page } from "../modules/shared/types";

const browser = new Window({ url: "https://capture.test/" });
browser.document.documentElement.lang = "en";
Object.assign(browser, { confirm: () => false });
const requests: string[] = [];
const bodies: string[] = [];
const replies: (() => Promise<Response>)[] = [];
const globals = {
  window: browser, document: browser.document, navigator: browser.navigator, location: browser.location,
  localStorage: browser.localStorage, Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
  HTMLSelectElement: browser.HTMLSelectElement, HTMLOptGroupElement: browser.HTMLOptGroupElement,
  HTMLInputElement: browser.HTMLInputElement, HTMLButtonElement: browser.HTMLButtonElement, HTMLTextAreaElement: browser.HTMLTextAreaElement,
  Event: browser.Event, KeyboardEvent: browser.KeyboardEvent, CustomEvent: browser.CustomEvent, MutationObserver: browser.MutationObserver,
  NodeFilter: browser.NodeFilter, ShadowRoot: browser.ShadowRoot, FocusEvent: browser.FocusEvent,
  getComputedStyle: browser.getComputedStyle.bind(browser), requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), IS_REACT_ACT_ENVIRONMENT: true,
  fetch: async (url: string, init?: RequestInit) => {
    requests.push(url);
    if (init?.body) bodies.push(String(init.body));
    assert.ok(!init?.signal?.aborted);
    const reply = replies.shift();
    assert.ok(reply, requests.join(", "));
    return reply();
  },
};
for (const [name, value] of Object.entries(globals)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => browser.happyDOM.close());

const { act, createElement, Fragment } = await import("react");
const { createRoot } = await import("react-dom/client");
const { appCache } = await import("../modules/shared/swr-cache");
const { ConfirmHost } = await import("../modules/ui/ui/confirm-dialog");
const { StartCapture } = await import("../modules/capture/ui/start-capture");
const { QuickCapture } = await import("../modules/capture/ui/quick-capture");
const { InboundMailSettings } = await import("../modules/capture/ui/inbound-mail-settings");
const { ShareTarget } = await import("../modules/capture/ui/share-target");
const { CaptureDefaultSetting } = await import("../modules/capture/ui/capture-target");
const { undoFor } = await import("../modules/app-shell/undo");
const { default: InboxSort } = await import("../modules/capture/ui/inbox-sort");

function mount(context: TestContext) {
  requests.length = replies.length = bodies.length = 0;
  localStorage.clear();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  context.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return (children: ReactNode) => act(async () => root.render(children));
}

function reply<T>(value: T, status = 200) {
  replies.push(async () => Response.json(value, { status }));
}

function button(text: string, selector = "button") {
  const el = Array.from(document.querySelectorAll<HTMLButtonElement>(selector)).find((b) => b.textContent.trim() === text || b.getAttribute("aria-label") === text);
  assert.ok(el, text + " in " + document.body.textContent.slice(0, 250));
  return el;
}

function enter(selector: string, value: string) {
  const el = document.querySelector(selector);
  assert.ok(el instanceof HTMLInputElement);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  assert.ok(setter);
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function select(selector: string, value: string) {
  const el = document.querySelector(selector);
  assert.ok(el instanceof HTMLSelectElement);
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function submit() {
  const form = document.querySelector("form");
  assert.ok(form);
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

const targets = (id: string) => ({ databases: [{ id, title: id, icon: "", space: "Team" }], default: id });

test("quick capture never uses the last offline target after a writable list is empty", async (context) => {
  const render = mount(context);
  localStorage.setItem("flowplan-capture:a", "revoked");
  reply({ databases: [], default: null });
  let saves = 0;
  await render(createElement(QuickCapture, {
    workspaceId: "a", screen: true, onError: () => assert.fail("unexpected error"), onClose: () => assert.fail("unexpected close"), onSaved: () => { saves++; },
    mutate: async () => { saves++; return {}; },
  }));
  await act(async () => enter("input", "draft"));
  await act(async () => submit());
  assert.equal(saves, 0);
  assert.equal(button("Capture").disabled, true);
  assert.match(document.body.textContent, /no database/i);
});

test("quick capture submits once, keeps a refused draft and uses the current workspace on retry", async (context) => {
  const render = mount(context);
  const saved: string[] = [];
  const errors: Error[] = [];
  const write = Promise.withResolvers<{ offline: boolean }>();
  const form = (workspaceId: string) => createElement(QuickCapture, {
    workspaceId, screen: true, onClose: () => assert.fail("unexpected close"), onSaved: () => assert.fail("unexpected save"),
    onError: (error) => { assert.ok(error instanceof Error); errors.push(error); },
    mutate: async (command) => { saved.push(String(command.pageId)); return write.promise; },
  });
  reply(targets("first"));
  await render(form("a"));
  await act(async () => enter("input", "draft"));
  await act(async () => { submit(); submit(); });
  await act(async () => write.reject(new Error("denied")));
  assert.deepEqual(saved, ["first"]);
  assert.equal(errors.length, 1);
  assert.equal(document.querySelector("input")?.value, "draft");
  reply(targets("second"));
  await render(form("b"));
  await act(async () => enter("input", "new draft"));
  await act(async () => submit());
  assert.deepEqual(saved, ["first", "second"]);
});

for (const exit of ["Cancel", "Escape", "To the app"]) {
  test(`quick capture keeps the draft when ${exit} is used during a refused save`, async (context) => {
    const render = mount(context);
    const write = Promise.withResolvers<object>();
    const errors: string[] = [];
    let closed = false;
    reply(targets("first"));
    await render(createElement(QuickCapture, {
      workspaceId: "a", screen: exit === "To the app", mutate: () => write.promise,
      onClose: () => { closed = true; }, onSaved: () => assert.fail("unexpected save"),
      onError: (error) => errors.push(error.message),
    }));
    await act(async () => enter("input", "draft"));
    await act(async () => submit());
    const dismiss = () => {
      if (exit === "Escape") document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else button(exit).click();
    };
    await act(async () => dismiss());
    if (closed) await render(null);
    await act(async () => write.reject(new Error("denied")));
    assert.deepEqual(errors, ["denied"]);
    assert.equal(closed, false);
    assert.equal(document.querySelector("input")?.value, "draft");
    assert.equal(button("Capture").disabled, false);
    await act(async () => dismiss());
    assert.equal(closed, true);
  });
}

test("a late capture rejection reaches the parent once without exposing the old workspace", async (context) => {
  const render = mount(context);
  const write = Promise.withResolvers<object>();
  const errors: string[] = [];
  const form = (workspaceId: string) => createElement(QuickCapture, {
    workspaceId, screen: true, mutate: () => write.promise, onError: (error) => errors.push(error.message),
    onClose: () => assert.fail("unexpected close"), onSaved: () => assert.fail("unexpected save"),
  });
  reply(targets("first"));
  await render(form("a"));
  await act(async () => enter("input", "private draft"));
  await act(async () => submit());
  reply(targets("second"));
  await render(form("b"));
  await act(async () => enter("input", "new draft"));
  await act(async () => write.reject(new Error("private draft denied in first")));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /saving failed/i);
  assert.doesNotMatch(errors[0], /private|first/);
  assert.equal(document.querySelector("input")?.value, "new draft");
});

for (const outcome of ["success", "rejection", "account change"]) {
  test(`unmounted capture handles late ${outcome} without affecting a reopened dialog`, async (context) => {
    const render = mount(context);
    appCache().scope("one");
    context.after(() => appCache().scope(null));
    const write = Promise.withResolvers<object>();
    const errors: string[] = [];
    let saves = 0;
    const form = createElement(QuickCapture, {
      workspaceId: "a", mutate: () => write.promise, onError: (error) => errors.push(error.message),
      onClose: () => assert.fail("unexpected close"), onSaved: () => { saves++; },
    });
    reply(targets("first"));
    await render(form);
    await act(async () => enter("input", "private draft"));
    await act(async () => submit());
    await render(null);
    if (outcome === "account change") appCache().scope("two");
    reply(targets("second"));
    await render(form);
    await act(async () => enter("input", "new draft"));
    await act(async () => {
      if (outcome === "success") write.resolve({});
      else write.reject(new Error("private draft denied"));
    });
    assert.equal(saves, 0);
    assert.equal(errors.length, outcome === "rejection" ? 1 : 0);
    assert.doesNotMatch(errors.join(""), /private/);
    assert.equal(document.querySelector("input")?.value, "new draft");
    assert.equal(localStorage.getItem("flowplan-capture:a"), null);
  });
}

function captureBootstrap(id: string): Bootstrap {
  const workspace: Bootstrap["workspace"] = { id: "a", name: "Team", icon: "", role: "owner" };
  return {
    user: { id, name: id, email: id + "@test.invalid", disabled: 0, created_at: "", isAdmin: false, groups: [] },
    workspace, workspaces: [workspace], pages: [], spaces: [], favorites: [], members: [], notifications: [],
  };
}

for (const exit of ["Cancel", "Escape", "To the app"]) {
  test(`pending capture requires confirmation before leaving via ${exit}`, async (context) => {
    const render = mount(context);
    const write = Promise.withResolvers<Response>();
    let closes = 0;
    const close = () => { closes++; };
    const start = exit === "To the app";
    const form = start
      ? createElement(StartCapture, { initial: captureBootstrap("one"), onApp: close })
      : createElement(QuickCapture, {
          workspaceId: "a", onClose: close, mutate: () => fetch("/api/command"),
          onError: () => assert.fail("unexpected error"), onSaved: () => assert.fail("unexpected save"),
        });
    reply(targets("first"));
    await render(createElement(Fragment, null, form, createElement(ConfirmHost)));
    await act(async () => enter("input", "private draft"));
    replies.push(() => write.promise);
    const escape = () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); };
    const dismiss = () => exit === "Escape" ? escape() : button(exit).click();
    await act(async () => { submit(); dismiss(); });
    const warning = document.querySelector('[role="alertdialog"] .confirm-dialog-text')?.textContent ?? "";
    assert.equal(warning, "Closing does not cancel the save. Close anyway?");
    assert.doesNotMatch(warning, /Discard|Unsaved/i);
    assert.doesNotMatch(warning, /private draft/);
    await act(async () => start ? button("Back").click() : escape());
    assert.equal(closes, 0);
    assert.equal(document.querySelector("input")?.value, "private draft");
    assert.equal(button("Saving …").disabled, true);
    await act(async () => { submit(); dismiss(); });
    assert.equal(closes, 0);
    await act(async () => button("Close", '[role="alertdialog"] button').click());
    assert.equal(closes, 1);
    assert.equal(requests.filter((url) => url === "/api/command").length, 1);
    await render(null);
    await act(async () => write.resolve(Response.json({})));
    assert.equal(localStorage.getItem("flowplan-capture:a"), null);
  });
}

for (const outcome of ["failure", "retry", "success", "account change", "reopen"]) {
  test(`pending capture ignores late confirmation after ${outcome}`, async (context) => {
    const render = mount(context);
    appCache().scope("one");
    context.after(() => appCache().scope(null));
    const write = Promise.withResolvers<object>();
    const retry = Promise.withResolvers<object>();
    const errors: string[] = [];
    let saves = 0;
    let writes = 0;
    let closes = 0;
    const form = createElement(QuickCapture, {
      workspaceId: "a", mutate: () => ++writes === 1 ? write.promise : retry.promise,
      onClose: () => { closes++; }, onSaved: () => { saves++; }, onError: (error) => errors.push(error.message),
    });
    const host = createElement(ConfirmHost);
    reply(targets("first"));
    await render(createElement(Fragment, null, host, form));
    await act(async () => enter("input", "draft"));
    await act(async () => submit());
    await act(async () => button("Cancel").click());
    assert.ok(document.querySelector('[role="alertdialog"]'));
    if (outcome === "failure" || outcome === "retry") {
      await act(async () => write.reject(new Error("denied")));
      assert.deepEqual(errors, ["denied"]);
      if (outcome === "retry") await act(async () => submit());
    } else if (outcome === "success") {
      await act(async () => write.resolve({}));
      assert.equal(saves, 1);
    } else if (outcome === "account change") {
      appCache().scope("two");
    } else {
      await render(createElement(Fragment, null, host, null));
      reply(targets("second"));
      await render(createElement(Fragment, null, host, form));
      await act(async () => enter("input", "new draft"));
    }
    await act(async () => button("Close", '[role="alertdialog"] button').click());
    assert.equal(closes, 0);
    assert.equal(document.querySelector("input")?.value, outcome === "reopen" ? "new draft" : "draft");
    await act(async () => { write.resolve({}); retry.resolve({}); });
    assert.equal(saves, outcome === "success" || outcome === "retry" ? 1 : 0);
  });
}

test("the capture start screen keeps a refused draft and isolates accounts sharing a workspace", async (context) => {
  const render = mount(context);
  const screen = (id: string) => createElement(StartCapture, {
    initial: captureBootstrap(id),
    onApp: () => assert.fail("unexpected exit"),
  });
  reply(targets("first"));
  await render(screen("one"));
  await act(async () => enter("input", "private draft"));
  reply({ error: "denied" }, 403);
  await act(async () => submit());
  assert.equal(document.querySelectorAll('[role="alert"]').length, 1);
  assert.equal(document.querySelector("input")?.value, "private draft");
  const retry = Promise.withResolvers<Response>();
  replies.push(() => retry.promise);
  await act(async () => submit());
  reply(targets("second"));
  await render(screen("two"));
  await act(async () => retry.resolve(Response.json({ error: "private rejection" }, { status: 403 })));
  assert.equal(document.querySelector("input")?.value, "");
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.equal(document.querySelector("select")?.value, "second");
});

test("offline quick capture still queues the last target for this workspace", async (context) => {
  const render = mount(context);
  localStorage.setItem("flowplan-capture:a", "offline-db");
  replies.push(async () => { throw new TypeError("offline"); });
  const saved: string[] = [];
  await render(createElement(QuickCapture, {
    workspaceId: "a", screen: true, online: false, onError: () => assert.fail("unexpected error"), onClose: () => assert.fail("unexpected close"),
    mutate: async () => ({ offline: true }),
    onSaved: (id, _row, offline) => { assert.equal(offline, true); saved.push(id); },
  }));
  await act(async () => enter("input", "draft"));
  await act(async () => submit());
  assert.deepEqual(saved, ["offline-db"]);
});

test("a late default save cannot restore the previous workspace's targets", async (context) => {
  const render = mount(context);
  reply(targets("first"));
  await render(createElement(CaptureDefaultSetting, { workspaceId: "a" }));
  const write = Promise.withResolvers<Response>();
  replies.push(() => write.promise);
  await act(async () => select("select", ""));
  reply(targets("second"));
  await render(createElement(CaptureDefaultSetting, { workspaceId: "b" }));
  await act(async () => write.resolve(Response.json({ ok: true })));
  assert.equal(document.querySelector("select")?.value, "second");
  assert.doesNotMatch(document.body.textContent, /first|Saved/);
});

const page: Page = {
  id: "target", title: "Notes", kind: "document", workspace_id: "a", space_id: "team", parent_id: null, deleted_at: null,
  icon: "", cover: "", font: "", position: 0, created_by: "me", updated_at: "", locked: 0, public_token: null, full_width: 0,
};
const address = { id: "mail", label: "mail", target: { title: "Notes", kind: "document" }, senders: [], webhookUrl: "private-url" };
const mail = (workspaceId: string, errors: string[]) => createElement(InboundMailSettings, {
  workspaceId, pages: [page], onError: (error) => errors.push(error),
});

test("an inbound address from a late workspace response is never displayed", async (context) => {
  const render = mount(context);
  const old = Promise.withResolvers<Response>();
  const errors: string[] = [];
  replies.push(() => old.promise);
  await render(mail("a", errors));
  reply({ addresses: [] });
  await render(mail("b", errors));
  await act(async () => old.resolve(Response.json({ addresses: [address] })));
  assert.doesNotMatch(document.body.textContent, /private-url/);
  assert.deepEqual(errors, []);
});

test("inbound mail reports clipboard refusal without disclosing the address", async (context) => {
  const render = mount(context);
  const errors: string[] = [];
  context.mock.method(navigator.clipboard, "writeText", async () => { throw new Error("private-url"); });
  reply({ addresses: [address] });
  await render(mail("a", errors));
  await act(async () => button("Copy address").click());
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join(""), /private-url/);
});

test("inbound create keeps rejected edits and retries only the list after a committed write", async (context) => {
  const render = mount(context);
  const errors: string[] = [];
  reply({ addresses: [] });
  await render(mail("a", errors));
  await act(async () => button("Create address").click());
  await act(async () => {
    select("select", page.id);
    enter("#inbound-senders", "example.org");
    enter("#inbound-secret", "draft-secret");
  });
  reply({ error: "denied" }, 403);
  await act(async () => submit());
  assert.equal(document.querySelector<HTMLInputElement>("#inbound-secret")?.value, "draft-secret");
  reply({ id: "mail" });
  reply({ error: "unavailable" }, 503);
  await act(async () => submit());
  assert.equal(errors.length, 2);
  assert.equal(document.querySelectorAll("#inbound-secret").length, 0);
  reply({ addresses: [address] });
  await act(async () => button("Try again").click());
  assert.match(document.body.textContent, /private-url/);
  assert.equal(requests.filter((url) => url === "/api/command").length, 2);
});

const boot = (id: string) => ({
  workspace: { id, name: id }, spaces: [{ id: id + "-space", name: id + " team" }],
  workspaces: ["a", "b"].map((key) => ({ id: key, name: key, role: "editor" })),
});

async function openShare(context: TestContext) {
  const render = mount(context);
  reply(boot("a"));
  const initial = async () => Response.json(requests.at(-1)?.startsWith("/api/bootstrap") ? boot("a") : targets("first"));
  replies.push(initial, initial);
  await render(createElement(ShareTarget, { title: "", text: "", url: "https://example.org" }));
  replies.length = 0;
}

test("share cannot submit a record using the old workspace while the next one loads", async (context) => {
  await openShare(context);
  await act(async () => button("As a record").click());
  const next = Promise.withResolvers<Response>();
  const load = async () => requests.at(-1)?.startsWith("/api/bootstrap") ? next.promise : Response.json(targets("second"));
  replies.push(load, load);
  await act(async () => select("select", "b"));
  assert.equal(button("Save as record").disabled, true);
  await act(async () => submit());
  assert.ok(!requests.includes("/api/command"));
  await act(async () => next.resolve(Response.json(boot("b"))));
  assert.equal(button("Save as record").disabled, false);
  assert.equal(document.querySelectorAll("select")[1]?.value, "second");
});

test("share keeps the edited title when a clip arrives late", async (context) => {
  await openShare(context);
  const clip = Promise.withResolvers<Response>();
  replies.push(() => clip.promise);
  await act(async () => document.querySelector<HTMLInputElement>('[type="checkbox"]')?.click());
  await act(async () => enter("input", "my title"));
  await act(async () => clip.resolve(Response.json({ title: "article", html: "body", words: 1 })));
  assert.equal(document.querySelector("input")?.value, "my title");
});

test("inbox shortcuts cannot skip a second item while a delete is pending", async (context) => {
  const render = mount(context);
  reply({ inbox: { workspaceId: "a" }, rules: [], destinations: [], total: 2, items: ["first", "second"].map((rowId) => ({ rowId, title: rowId, files: [] })) });
  await render(createElement(InboxSort, { pageId: "inbox", onClose: () => assert.fail("unexpected close"), onChanged: async () => undefined }));
  const write = Promise.withResolvers<Response>();
  replies.push(() => write.promise);
  await act(async () => button("Delete").click());
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
  assert.match(document.body.textContent, /first/);
  assert.doesNotMatch(document.body.textContent, /second/);
  await act(async () => write.resolve(Response.json({ error: "denied" }, { status: 403 })));
  assert.equal(button("Delete").disabled, false);
  assert.match(document.body.textContent, /first/);
});

test("a skipped suggestion stays with its row and undo returns the moved row to the inbox", async (context) => {
  const render = mount(context);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "flowplanHostSlots");
  Object.defineProperty(globalThis, "flowplanHostSlots", { configurable: true, value: { slots: { undoFor } } });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, "flowplanHostSlots", previous);
    else Reflect.deleteProperty(globalThis, "flowplanHostSlots");
  });
  const queue = {
    inbox: { workspaceId: "a" }, rules: [], total: 2, ai: true, titleText: true,
    destinations: [{ value: "page:db", label: "Notes", path: [], kind: "database" }],
    items: ["first", "second"].map((rowId) => ({ rowId, title: rowId, version: 1, files: [] })),
  };
  const first = Promise.withResolvers<Response>();
  reply(queue);
  replies.push(() => first.promise);
  let refreshes = 0;
  await render(createElement(InboxSort, { pageId: "inbox", onClose: () => assert.fail("unexpected close"), onChanged: async () => { refreshes++; } }));
  reply({ suggestion: { target: "page:db", title: "new second", content: "" } });
  await act(async () => button("Skip").click());
  await act(async () => first.resolve(Response.json({ suggestion: { target: "page:db", title: "new first", content: "" } })));
  assert.match(document.body.textContent, /new second/);
  assert.doesNotMatch(document.body.textContent, /new first/);
  await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click());
  await act(async () => button("Skip").click());
  await act(async () => button("Review skipped").click());
  assert.equal(document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked, false);
  assert.match(document.body.textContent, /new first/);
  assert.equal(requests.filter((url) => url === "/api/ai/inbox/suggest").length, 2);
  reply({ kind: "database", pageId: "db", rowId: "first", inboxId: "inbox" });
  await act(async () => button("Sort in").click());
  assert.match(document.body.textContent, /new second/);
  assert.doesNotMatch(bodies[2], /"title"/);
  reply({ ok: true });
  reply(queue);
  await act(async () => button("Undo").click());
  assert.match(bodies[3], /"action":"rows.transfer"/);
  assert.match(bodies[3], /"targetPageId":"inbox"/);
  assert.match(bodies[3], /"rowIds":\["first"\]/);
  assert.equal(refreshes, 2);
  assert.match(document.body.textContent, /new first/);
});

test("a rejected rules save keeps the edited order until a successful retry", async (context) => {
  const render = mount(context);
  const queue = {
    inbox: { workspaceId: "a" }, total: 0, items: [],
    destinations: [{ value: "page:db", label: "Notes", path: [], kind: "database" }],
    rules: ["one", "two"].map((id) => ({ id, contains: id, field: "any", target: "page:db" })),
  };
  reply(queue);
  await render(createElement(InboxSort, { pageId: "inbox", onClose: () => assert.fail("unexpected close"), onChanged: async () => undefined }));
  await act(async () => button("Rules").click());
  await act(async () => button("Move down").click());
  await act(async () => enter('input[type="text"]', "edited"));
  const write = Promise.withResolvers<Response>();
  replies.push(() => write.promise);
  const save = button("Save rules");
  await act(async () => { save.click(); save.click(); });
  assert.equal(bodies.length, 1);
  assert.equal(button("Move down").disabled, true);
  await act(async () => write.resolve(Response.json({ error: "denied" }, { status: 403 })));
  assert.deepEqual(Array.from(document.querySelectorAll<HTMLInputElement>('input[type="text"]'), (el) => el.value), ["edited", "one"]);
  reply({ ok: true });
  reply(queue);
  await act(async () => button("Save rules").click());
  assert.match(bodies[1], /"id":"two".*"contains":"edited".*"id":"one"/);
  assert.equal(requests.at(-1), "/api/capture/sort?page=inbox");
});

test("a bookmark chosen before the targets load wins over a late default", async (context) => {
  const render = mount(context);
  const pending = Promise.withResolvers<Response>();
  reply(boot("a"));
  replies.push(() => pending.promise);
  await render(createElement(ShareTarget, { title: "article", text: "", url: "https://example.org" }));
  await act(async () => button("As a bookmark").click());
  await act(async () => pending.resolve(Response.json(targets("first"))));
  assert.equal(button("As a bookmark").getAttribute("aria-checked"), "true");
  assert.equal(button("As a record").getAttribute("aria-checked"), "false");
  assert.equal(button("Save as bookmark").disabled, false);
});

test("a viewer cannot submit a page and can choose the one writable workspace", async (context) => {
  const render = mount(context);
  const initial = boot("a");
  initial.workspaces[0].role = "viewer";
  reply(initial);
  reply({ databases: [], default: null });
  await render(createElement(ShareTarget, { title: "draft", text: "notes", url: "" }));
  assert.equal(button("Save as page").disabled, true);
  await act(async () => submit());
  assert.ok(!requests.includes("/api/command"));
  reply(boot("b"));
  reply({ databases: [], default: null });
  await act(async () => select("select", "b"));
  assert.equal(button("Save as page").disabled, false);
  assert.equal(document.querySelector("input")?.value, "draft");
});
