import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { Editor, TiptapEditorHTMLElement } from "@tiptap/core";
import { commentDraftKey, readCommentDrafts, saveCommentDrafts } from "../modules/comments/comment-drafts";
import { THREADS_EVENT, threadsKey } from "../modules/editor-kit/live-state";
import { registerDocumentFlush } from "../modules/document-model/document-flush";
import { setCommentMarginLocal } from "../modules/comments/comment-margin-pref-client";
import { pageLocationHash } from "../modules/ui/page-location";

const pending: { url: URL; text: () => Promise<string>; respond: (body: ReturnType<typeof thread>[] | { ok: true } | { error: string }) => void }[] = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    beforeAsyncRequest: ({ request, window }) => new Promise<BrowserResponse>((resolve) => {
      pending.push({
        url: new URL(request.url),
        text: () => request.text(),
        respond: (body) => resolve(window.Response.json(body, { status: "error" in body ? 400 : 200 })),
      });
    }),
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, CSS: win.CSS, localStorage: win.localStorage, document: win.document, location: win.location, sessionStorage: win.sessionStorage,
  fetch: win.fetch.bind(win), Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement,
  CustomEvent: win.CustomEvent, DOMParser: win.DOMParser, MutationObserver: win.MutationObserver,
  ResizeObserver: win.ResizeObserver, getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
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
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { InlineComments } = await import("../modules/comments/ui/inline-comments");
await import("../modules/comments/ui/inline-comment-thread");
hooks.deregister();

const pageId = crypto.randomUUID(), userId = crypto.randomUUID();
const first = crypto.randomUUID(), second = crypto.randomUUID();
const key = commentDraftKey(userId, pageId);
function thread(id: string, quote: string) {
  return { id, anchor: { quote }, messages: [], resolved: 0, complete: true, messageCount: 0 };
}
function request(route = "/api/threads") {
  const entry = pending.shift();
  assert.ok(entry, "Expected a request to " + route);
  assert.equal(entry.url.pathname, route);
  return entry;
}
function link(threadId?: string) {
  win.history.replaceState(null, "", pageLocationHash({ pageId, threadId }));
  win.dispatchEvent(new win.Event("hashchange"));
}
function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    const editor = host.querySelector<TiptapEditorHTMLElement>(".ProseMirror")?.editor;
    const destroyed = editor && !editor.isDestroyed
      ? new Promise<void>((resolve) => editor.once("destroy", () => resolve()))
      : undefined;
    await act(async () => root.unmount());
    await destroyed;
    host.remove();
    for (const entry of pending.splice(0)) entry.respond([]);
    sessionStorage.clear();
  });
  const render = (rowId?: string, editor: Editor | null = null) => act(async () => {
    root.render(h(InlineComments, { pageId, rowId, userId, editor, generation: "g", onMove() {} }));
  });
  const composer = () => {
    const field = host.querySelector<TiptapEditorHTMLElement>(".ProseMirror");
    assert.ok(field?.editor, host.textContent);
    return field;
  };
  return { render, host, composer };
}
const signal = () => act(async () => {
  window.dispatchEvent(new CustomEvent(THREADS_EVENT, { detail: threadsKey(pageId) }));
});

test("a live update supersedes a slow response and changing records isolates pending requests and drafts", async (t) => {
  const { render, host } = mount(t);
  const row = crypto.randomUUID();
  const rowKey = commentDraftKey(userId, pageId, row);
  saveCommentDrafts(key, "page draft", {});
  saveCommentDrafts(rowKey, "record draft", {});
  link();
  await render();
  const old = request();
  await act(async () => host.querySelector("button")!.click());
  await signal();
  await act(async () => request().respond([thread(first, "current")]));
  await act(async () => old.respond([thread(second, "stale")]));
  assert.match(host.textContent, /current/);
  assert.doesNotMatch(host.textContent, /stale/);
  await signal();
  const beforeSwitch = request();
  await render(row);
  const current = request();
  assert.equal(current.url.searchParams.get("row"), row);
  await act(async () => current.respond([]));
  await act(async () => beforeSwitch.respond([thread(first, "wrong page")]));
  await act(async () => host.querySelector("button")!.click());
  assert.ok(host.querySelector(".inline-comment-panel"));
  assert.equal(readCommentDrafts(rowKey).body, "record draft");
  assert.equal(readCommentDrafts(key).body, "page draft");
  assert.doesNotMatch(host.textContent, /wrong page/);
  await signal();
  assert.equal(pending.length, 0);
});

test("a live refresh keeps reply focus and a late send refreshes the newly linked thread", async (t) => {
  const { render, host, composer } = mount(t);
  saveCommentDrafts(key, "unsent", {
    [first]: { id: crypto.randomUUID(), body: "first reply" },
    [second]: { id: crypto.randomUUID(), body: "other reply" },
  });
  link(first);
  await render();
  const initial = request();
  const linked = request();
  assert.equal(linked.url.searchParams.get("thread"), first);
  await act(async () => initial.respond([]));
  await act(async () => linked.respond([thread(first, "one")]));
  const field = composer();
  assert.equal(field.textContent, "first reply");
  await act(async () => {
    field.focus();
    field.editor!.commands.setContent("<p>revised</p>");
  });
  assert.equal(readCommentDrafts(key).replies[first].body, "revised");
  await signal();
  await act(async () => request().respond([thread(first, "updated")]));
  assert.ok(document.activeElement === field && composer() === field);
  await act(async () => host.querySelector("form")!.requestSubmit());
  const send = request("/api/command");
  await act(async () => link(second));
  const switched = request();
  assert.equal(switched.url.searchParams.get("thread"), second);
  await act(async () => switched.respond([thread(second, "two")]));
  await act(async () => send.respond({ ok: true }));
  const refresh = request();
  assert.equal(refresh.url.searchParams.get("thread"), second);
  await act(async () => refresh.respond([thread(second, "two")]));
  const saved = readCommentDrafts(key);
  assert.equal(saved.replies[first], undefined);
  assert.equal(saved.replies[second].body, "other reply");
  assert.equal(saved.body, "unsent");
  assert.equal(composer().textContent, "other reply");
});

async function submitNewComment(t: TestContext) {
  const { Editor } = await import("@tiptap/core");
  const { default: StarterKit } = await import("@tiptap/starter-kit");
  const { default: Collaboration } = await import("@tiptap/extension-collaboration");
  const { Doc } = await import("yjs");
  const { COMMENT_CREATE_EVENT, inlineCommentExtension } = await import("../modules/comments/inline-comment-plugin");
  const { render, host, composer } = mount(t);
  const doc = new Doc();
  const element = document.body.appendChild(document.createElement("div"));
  const editor = new Editor({
    element,
    extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ document: doc }), inlineCommentExtension("g")],
  });
  const flush = Promise.withResolvers<void>();
  const unregister = registerDocumentFlush(pageId, () => flush.promise);
  setCommentMarginLocal(false);
  t.after(() => {
    unregister();
    setCommentMarginLocal(true);
    editor.destroy();
    element.remove();
    doc.destroy();
  });
  editor.commands.setContent("<p>Selected words</p>");
  editor.commands.setTextSelection({ from: 1, to: 9 });
  link();
  await render(undefined, editor);
  await act(async () => request().respond([]));
  await act(async () => {
    editor.view.dom.dispatchEvent(new CustomEvent(COMMENT_CREATE_EVENT));
  });
  const field = composer();
  await act(async () => { field.editor!.commands.setContent("<p>submitted</p>"); });
  await act(async () => host.querySelector("form")!.requestSubmit());
  assert.equal(pending.length, 0);
  const selectOtherPassage = () => act(async () => {
    editor.commands.setTextSelection({ from: 10, to: 15 });
    editor.view.dom.dispatchEvent(new CustomEvent(COMMENT_CREATE_EVENT));
  });
  return { host, composer, flush, selectOtherPassage };
}

test("sending a new comment leaves changes made during the document flush as a separate draft", async (t) => {
  const { host, composer, flush } = await submitNewComment(t);
  await act(async () => { composer().editor!.commands.setContent("<p>late edit</p>"); });
  await act(async () => flush.resolve());
  const send = request("/api/command");
  const submitted = JSON.parse(await send.text());
  assert.equal(submitted.body, "submitted");
  await act(async () => send.respond({ ok: true }));
  await act(async () => request().respond([]));
  assert.equal(readCommentDrafts(key).body, "late edit");
  assert.equal(composer().textContent, "late edit");
  await act(async () => host.querySelector("form")!.requestSubmit());
  const retry = request("/api/command");
  const next = JSON.parse(await retry.text());
  assert.notEqual(next.threadId, submitted.threadId);
  assert.notEqual(next.messageId, submitted.messageId);
  assert.equal(next.body, "late edit");
  await act(async () => retry.respond({ ok: true }));
  await act(async () => request().respond([]));
  assert.equal(readCommentDrafts(key).body, "");
  const linked = request();
  assert.equal(linked.url.searchParams.get("thread"), next.threadId);
  await act(async () => linked.respond([thread(next.threadId, "Selected")]));
  assert.equal(pending.length, 0);
});

test("starting another comment during flush clears the sent text but keeps the new passage", async (t) => {
  const { host, composer, flush, selectOtherPassage } = await submitNewComment(t);
  await selectOtherPassage();
  await act(async () => flush.resolve());
  const send = request("/api/command");
  assert.equal(JSON.parse(await send.text()).anchor.quote, "Selected");
  assert.equal(readCommentDrafts(key).body, "submitted");
  await act(async () => send.respond({ ok: true }));
  await act(async () => request().respond([]));
  assert.equal(host.querySelector("blockquote")?.textContent, "words");
  assert.equal(composer().textContent, "");
  assert.equal(sessionStorage.getItem(key), null);
});

for (const { change, html, body } of [
  { change: "new typing", html: "<p>new comment</p>", body: "new comment" },
  { change: "formatting only", html: "<p><strong>submitted</strong></p>", body: "submitted" },
]) {
  test(`starting another comment during send keeps edits to the new draft (${change})`, async (t) => {
    const { host, composer, flush, selectOtherPassage } = await submitNewComment(t);
    await act(async () => flush.resolve());
    const send = request("/api/command");
    await selectOtherPassage();
    await act(async () => { composer().editor!.commands.setContent(html); });
    const edited = readCommentDrafts(key);
    assert.equal(edited.body, body);
    assert.notDeepEqual(edited.content, JSON.parse(await send.text()).content);
    await act(async () => send.respond({ ok: true }));
    await act(async () => request().respond([]));
    assert.equal(host.querySelector("blockquote")?.textContent, "words");
    assert.equal(composer().editor!.getHTML(), html);
    const saved = readCommentDrafts(key);
    assert.equal(saved.body, body);
    assert.deepEqual(saved.content, edited.content);
  });
}

test("a failed send keeps the unsent draft after switching passages", async (t) => {
  const { host, composer, flush, selectOtherPassage } = await submitNewComment(t);
  await act(async () => flush.resolve());
  const send = request("/api/command");
  await selectOtherPassage();
  await act(async () => send.respond({ error: "Send failed" }));
  await act(async () => request().respond([]));
  assert.equal(host.querySelector("blockquote")?.textContent, "words");
  assert.equal(composer().textContent, "submitted");
  assert.equal(readCommentDrafts(key).body, "submitted");
});
