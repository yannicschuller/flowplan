import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { ComponentProps, ReactNode } from "react";
import type { Page, Space } from "../modules/shared/types";

const calls: { url: string; body: string; key: string | null }[] = [];
const replies: (() => Promise<BrowserResponse>)[] = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = new URL(request.url);
      if (url.pathname === "/api/image-library/status") return win.Response.json({ enabled: false });
      calls.push({ url: url.pathname, body: await request.text(), key: request.headers.get("Idempotency-Key") });
      const reply = replies.shift();
      assert.ok(reply, url.pathname);
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win), CSS: win.CSS,
  localStorage: win.localStorage, sessionStorage: win.sessionStorage, DOMParser: win.DOMParser,
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLSelectElement: win.HTMLSelectElement,
  Element: win.Element, Node: win.Node, ShadowRoot: win.ShadowRoot, NodeFilter: win.NodeFilter,
  Blob: win.Blob, File: win.File, FormData: win.FormData,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, DOMRect: win.DOMRect,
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
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Editor } = await import("@tiptap/core");
const { documentExtensions } = await import("../modules/document-model/document-schema");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { MarkdownSourceView } = await import("../modules/documents/ui/markdown-source");
const { default: SpaceProtection } = await import("../modules/documents/ui/space-protection");
const { default: LibraryView } = await import("../modules/documents/ui/library-view");
const { MovePageDialog } = await import("../modules/documents/ui/move-page-dialog");
const { CoverPicker } = await import("../modules/documents/ui/cover-picker");
const { CitationDialog } = await import("../modules/documents/ui/citation-dialog");
const { UnlinkedMentions } = await import("../modules/documents/ui/unlinked-mentions");
const { PageGraph } = await import("../modules/documents/ui/page-graph");
const { default: ContentManager } = await import("../modules/documents/ui/content-manager");
const { default: PageBlockView } = await import("../modules/documents/ui/page-blocks-view");
const { default: PageEmbedView } = await import("../modules/documents/ui/page-embed-view");
const { default: QueryBlockView } = await import("../modules/documents/ui/query-block-view");
const { PageAliases, openPageAliases } = await import("../modules/documents/ui/page-aliases");
const { PageReview, openPageReview } = await import("../modules/documents/ui/page-review");
const { CoverLibrary } = await import("../modules/documents/ui/cover-library");
const { TagSuggest, TagSuggestController } = await import("../modules/documents/ui/tag-mention-suggest");
const { Extension } = await import("@tiptap/core");
const { PagePropertyBar } = await import("../modules/documents/ui/page-properties");
styles.deregister();

const space: Space = { id: "space", name: "Shelf", workspace_id: "work", icon: "", visibility: "team", owner_id: "member" };
const page: Page = {
  id: "book", title: "Book", space_id: space.id, workspace_id: space.workspace_id, parent_id: null, icon: "", cover: "", kind: "document",
  position: 0, deleted_at: null, created_by: "member", updated_at: "2026-01-01", locked: 0, public_token: null, full_width: 0, font: "",
};
function mount(t: TestContext) {
  calls.length = replies.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const render = (children: ReactNode, accountId = "member") => act(async () => {
    root.render(h(QueryBoundary, { accountId, children }));
  });
  const errors: string[] = [];
  const closed: string[] = [];
  const props = {
    pageId: page.id, editable: true, workspaceId: "work", open: true,
    onError(message: string) { errors.push(message); },
    onClose() { closed.push("closed"); },
  };
  return { render, errors, closed, props };
}
function button(label: string) {
  const item = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label);
  assert.ok(item, label);
  return item;
}
const click = (label: string) => act(async () => button(label).click());
const edit = (input: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  const prototype = input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const enter = (input: HTMLElement, isComposing: boolean) => act(async () => {
  const event = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true });
  Object.defineProperty(event, "isComposing", { value: isComposing });
  input.dispatchEvent(event);
});
const refused = async () => win.Response.json({ error: "Access refused." }, { status: 403 });
const markdown = async () => win.Response.json({ markdown: "Original", blocks: [], lossy: [] });

test("Markdown preserves the draft through IME, clipboard failure and an API refusal", async (t) => {
  const { render, errors, props, closed } = mount(t);
  const editor = new Editor({ extensions: documentExtensions, content: "<p>Original</p>" });
  t.after(() => editor.destroy());
  replies.push(markdown, refused);
  await render(h(MarkdownSourceView, { ...props, editor }));
  const input = document.querySelector("textarea");
  assert.ok(input);
  await edit(input, "private draft");
  await enter(input, true);
  assert.equal(calls.length, 1);
  await click("Copy");
  assert.deepEqual(errors, ["Copying did not work – the text is selected, copy it yourself."]);
  await enter(input, false);
  assert.equal(errors.at(-1), "Access refused.");
  assert.equal(input.value, "private draft");
  assert.equal(input.readOnly, false);
  assert.equal(closed.length, 0);
});

test("a pending Markdown check cannot apply or close after switching pages", async (t) => {
  const { render, props, closed } = mount(t);
  const editor = new Editor({ extensions: documentExtensions, content: "<p>Original</p>" });
  t.after(() => editor.destroy());
  const slow = Promise.withResolvers<BrowserResponse>();
  replies.push(markdown, () => slow.promise, markdown, async () => win.Response.json({ html: "<p>obsolete</p>" }));
  await render(h(MarkdownSourceView, { ...props, editor }));
  const input = document.querySelector("textarea");
  assert.ok(input);
  await edit(input, "draft");
  await click("Apply");
  await render(h(MarkdownSourceView, { ...props, editor, pageId: "other" }));
  await act(async () => slow.resolve(win.Response.json({ missing: [] })));
  assert.equal(calls.length, 3);
  assert.equal(editor.getText(), "Original");
  assert.equal(closed.length, 0);
});

test("discarding while the Markdown check is pending never applies the draft", async (t) => {
  const { render, props, closed } = mount(t);
  const editor = new Editor({ extensions: documentExtensions, content: "<p>Original</p>" });
  t.after(() => editor.destroy());
  const slow = Promise.withResolvers<BrowserResponse>();
  replies.push(markdown, () => slow.promise, async () => win.Response.json({ html: "<p>discarded draft</p>" }));
  await render(h(MarkdownSourceView, { ...props, editor }));
  const input = document.querySelector("textarea");
  assert.ok(input);
  await edit(input, "discarded draft");
  await click("Apply");
  await render(null);
  await act(async () => slow.resolve(win.Response.json({ missing: [] })));
  await act(async () => win.happyDOM.waitUntilComplete());
  assert.equal(calls.length, 2);
  assert.equal(editor.getText(), "Original");
  assert.equal(closed.length, 0);
});

test("password refusal hides echoed input and switching spaces clears both fields", async (t) => {
  const { render, props, errors } = mount(t);
  const load = async () => win.Response.json({ manage: true, set: false });
  replies.push(load, async () => win.Response.json({ error: "invalid private-pass" }, { status: 400 }), load);
  await render(h(SpaceProtection, { spaceId: "first", onError: props.onError }));
  const inputs = document.querySelectorAll("input");
  assert.equal(inputs.length, 2);
  for (const field of inputs) await edit(field, "private-pass");
  await enter(inputs[1], true);
  assert.equal(calls.length, 1);
  await enter(inputs[1], false);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /private-pass/);
  assert.equal(inputs[0].value, "private-pass");
  await render(h(SpaceProtection, { spaceId: "second", onError: props.onError }));
  assert.deepEqual([...document.querySelectorAll("input")].map((field) => field.value), ["", ""]);
});

test("library rename keeps the draft after refusal and ignores IME Enter", async (t) => {
  const { render } = mount(t);
  const titles: string[] = [];
  replies.push(async () => win.Response.json({ html: "" }));
  await render(h(LibraryView, {
    space, pages: [page], bookId: page.id, workspaceId: "work", visits: [], clock: null, canEdit: true,
    onCreate: async () => null, onRename: async (_id, title) => { titles.push(title); return titles.length === 1 ? null : true; },
  }));
  await click("Rename Book");
  const input = document.querySelector<HTMLInputElement>(".library-title-input");
  assert.ok(input);
  await edit(input, "New title");
  await enter(input, true);
  assert.equal(titles.length, 0);
  await enter(input, false);
  assert.ok(input.isConnected);
  assert.equal(input.value, "New title");
  await act(async () => input.focus());
  await enter(input, false);
  assert.deepEqual(titles, ["New title", "New title"]);
  assert.equal(input.isConnected, false);
});

test("a refused cross-space check stops the move and permits a retry", async (t) => {
  const { render, props, closed } = mount(t);
  const moved: string[] = [];
  replies.push(refused, async () => win.Response.json({ foreign: [] }));
  await render(h(MovePageDialog, {
    ...props, page, currentWorkspace: "work", workspaces: [],
    current: { pages: [page], spaces: [space, { ...space, id: "second", name: "Destination" }] },
    onMove: async ({ spaceId }) => { moved.push(spaceId); return true; },
  }));
  const target = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent.includes("Destination"));
  assert.ok(target);
  await act(async () => target.click());
  await click("Move");
  assert.equal(moved.length, 0);
  assert.equal(button("Move").disabled, false);
  await click("Move");
  assert.deepEqual(moved, ["second"]);
  assert.equal(closed.length, 1);
});

test("an old record's cover upload cannot change the selected record", async (t) => {
  const { render, props } = mount(t);
  const slow = Promise.withResolvers<BrowserResponse>();
  replies.push(() => slow.promise);
  const picker = (rowId: string) => h(CoverPicker, { page, rowId, images: [], onSave: async () => true, onClose: props.onClose });
  await render(picker("one"));
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  assert.ok(input);
  Object.defineProperty(input, "files", { value: [new File(["image"], "one.gif", { type: "image/gif" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.equal(calls[0].url, "/api/upload");
  assert.ok(calls[0].key);
  assert.match(calls[0].body, /one.gif/);
  assert.match(calls[0].body, /book/);
  await render(picker("two"));
  await act(async () => slow.resolve(win.Response.json({ id: "first", url: "/api/files/first", name: "one.gif" })));
  assert.doesNotMatch(document.body.textContent, /one.gif/);
  assert.equal(button("Save").disabled, false);
});

test("DOI resolution ignores IME and late results from a closed dialog", async (t) => {
  const { render, props, closed } = mount(t);
  const slow = Promise.withResolvers<BrowserResponse>();
  replies.push(async () => win.Response.json({ items: [] }), () => slow.promise);
  const inserted: string[] = [];
  const dialog = (open: boolean) => h(CitationDialog, { ...props, open, onInsert: (item) => inserted.push(item.id) });
  await render(dialog(true));
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search sources or DOI"]');
  assert.ok(input);
  await edit(input, "10.1000/xyz123");
  await enter(input, true);
  assert.equal(calls.length, 1);
  await enter(input, false);
  assert.equal(calls.length, 2);
  await render(dialog(false));
  await act(async () => slow.resolve(win.Response.json({ item: { id: "old" } })));
  assert.equal(inserted.length, 0);
  assert.equal(closed.length, 0);
});

test("a late mention list cannot replace the current page's links", async (t) => {
  const { render, props } = mount(t);
  const slow = Promise.withResolvers<BrowserResponse>();
  const list = (title: string) => win.Response.json({ mentions: [{ id: title, title, snippet: title }] });
  replies.push(() => slow.promise, async () => list("new"));
  const view = (pageId: string) => h(UnlinkedMentions, { ...props, pageId, onOpen() {}, onLinked() {} });
  await render(view("first"));
  await render(view("second"));
  await act(async () => slow.resolve(list("old")));
  const toggle = document.querySelector<HTMLButtonElement>(".unlinked-toggle");
  assert.ok(toggle);
  await act(async () => toggle.click());
  assert.match(document.body.textContent, /new/);
  assert.doesNotMatch(document.body.textContent, /old/);
});

test("a graph request that finishes after a workspace change cannot report an old refusal", async (t) => {
  const { render, props, errors } = mount(t);
  const slow = Promise.withResolvers<BrowserResponse>();
  replies.push(() => slow.promise, async () => win.Response.json({ nodes: [], edges: [] }));
  const graph = (workspaceId: string) => h(PageGraph, { workspaceId, onError: props.onError, onOpen() {} });
  await render(graph("first"));
  await render(graph("second"));
  await act(async () => slow.resolve(await refused()));
  assert.equal(calls.length, 2);
  assert.deepEqual(errors, []);
});

test("content manager keeps the current workspace's response when an older one arrives last", async (t) => {
  const { render, props } = mount(t);
  const slow = Promise.withResolvers<BrowserResponse>();
  replies.push(() => slow.promise, async () => win.Response.json({ items: [], total: 0, next: null }));
  const view = (workspaceId: string) => h(ContentManager, { ...props, workspaceId, members: [], spaces: [], act: async () => null, onOpen() {} });
  await render(view("first"));
  await render(view("second"));
  await act(async () => slow.resolve(await refused()));
  assert.equal(calls.length, 2);
  assert.doesNotMatch(document.body.textContent, /Access refused/);
  assert.ok(document.querySelector(".content-manager-empty"));
});

test("clearing the source of an embed cancels the old source's error", async (t) => {
  const { render } = mount(t);
  const slow = Promise.withResolvers<BrowserResponse>();
  replies.push(() => slow.promise);
  const view = (source: string) => h(PageEmbedView, { hostId: "host", source, blockId: "", heading: "", editable: false, renderDocument: () => null });
  await render(view(crypto.randomUUID()));
  assert.equal(calls.length, 1);
  await render(view(""));
  await act(async () => slow.resolve(await refused()));
  assert.doesNotMatch(document.body.textContent, /Access refused/);
});

for (const kind of ["sub-pages", "query"]) {
  test(kind + " responses are ignored during the next page's debounce", async (t) => {
    const { render } = mount(t);
    const slow = Promise.withResolvers<BrowserResponse>();
    const started = Promise.withResolvers<void>();
    replies.push(() => {
      started.resolve();
      return slow.promise;
    });
    const view = (pageId: string) => kind === "query"
      ? h(QueryBlockView, { pageId, config: "", editable: false })
      : h(PageBlockView, { pageId, kind: "sub-pages", config: "", editable: false });
    await render(view("first"));
    await act(async () => started.promise);
    assert.equal(calls.length, 1);
    await render(view("other"));
    await act(async () => slow.resolve(await refused()));
    assert.doesNotMatch(document.body.textContent, /Access refused/);
  });
}

test("alias entry keeps IME text and a refused draft, then saves on retry", async (t) => {
  const { render } = mount(t);
  const saved: string[] = [];
  await render(h(PageAliases, { page, editable: true, act: async (body) => {
    saved.push(JSON.stringify(body.aliases));
    return saved.length === 1 ? null : true;
  } }));
  await act(async () => { openPageAliases(page.id); });
  const input = document.querySelector<HTMLInputElement>(".page-aliases-form input");
  assert.ok(input);
  await edit(input, "編集中");
  await enter(input, true);
  assert.equal(input.value, "編集中");
  await click("Save");
  assert.equal(input.value, "編集中");
  await click("Save");
  assert.deepEqual(saved, ['["編集中"]', '["編集中"]']);
  assert.equal(input.isConnected, false);
});

type ReviewCommand = Parameters<ComponentProps<typeof PageReview>["act"]>[0];

test("removing a review finishes on the original page without closing the next dialog", async (t) => {
  const { render } = mount(t);
  const slow = Promise.withResolvers<boolean>();
  const actions: ReviewCommand[] = [];
  const view = (id: string) => h(PageReview, {
    page: { ...page, id, owner_id: "owner", review_at: "2030-01-02", review_every_days: 30 }, members: [], editable: true,
    act: async (body) => { actions.push(body); return slow.promise; },
  });
  await render(view("first"));
  await act(async () => { openPageReview("first"); });
  await click("Remove");
  await render(view("second"));
  await act(async () => { openPageReview("second"); });
  await act(async () => slow.resolve(true));
  assert.deepEqual(actions, [
    { action: "page.owner", pageId: "first", ownerId: null },
    { action: "page.review", pageId: "first", reviewAt: null, everyDays: null },
  ]);
  assert.ok(document.querySelector(".page-review-form"));
});

test("closing a pending save still writes the selected owner and schedule", async (t) => {
  const { render } = mount(t);
  const slow = Promise.withResolvers<boolean>();
  const actions: ReviewCommand[] = [];
  await render(h(PageReview, {
    page: { ...page, review_at: "2030-02-03" }, members: [{ id: "owner", name: "Kim" }], editable: true,
    act: async (body) => { actions.push(body); return slow.promise; },
  }));
  await act(async () => { openPageReview(page.id); });
  const owner = document.querySelector<HTMLSelectElement>(".page-review-form select");
  const every = document.querySelector<HTMLInputElement>(".page-review-every");
  assert.ok(owner && every);
  await act(async () => {
    owner.value = "owner";
    owner.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await edit(every, "45");
  await click("Save");
  await click("Cancel");
  assert.equal(document.querySelector(".page-review-form"), null);
  await act(async () => slow.resolve(true));
  assert.deepEqual(actions, [
    { action: "page.owner", pageId: page.id, ownerId: "owner" },
    { action: "page.review", pageId: page.id, reviewAt: "2030-02-03", everyDays: 45 },
  ]);
});

test("a refused owner change keeps the dialog open and a successful retry closes it", async (t) => {
  const { render } = mount(t);
  const actions: ReviewCommand[] = [];
  await render(h(PageReview, {
    page: { ...page, owner_id: "owner" }, members: [], editable: true,
    act: async (body) => { actions.push(body); return actions.length === 1 ? null : true; },
  }));
  await act(async () => { openPageReview(page.id); });
  await click("Remove");
  const clearOwner = { action: "page.owner", pageId: page.id, ownerId: null };
  assert.deepEqual(actions, [clearOwner]);
  await click("Remove");
  assert.deepEqual(actions, [clearOwner, clearOwner, { action: "page.review", pageId: page.id, reviewAt: null, everyDays: null }]);
  assert.equal(document.querySelector(".page-review-form"), null);
});

test("saving an unchanged owner retries only the refused review", async (t) => {
  const { render } = mount(t);
  const actions: ReviewCommand[] = [];
  await render(h(PageReview, {
    page: { ...page, owner_id: "owner", review_at: "2030-02-03" }, members: [], editable: true,
    act: async (body) => { actions.push(body); return actions.length > 1; },
  }));
  await act(async () => { openPageReview(page.id); });
  await click("Save");
  const review = { action: "page.review", pageId: page.id, reviewAt: "2030-02-03", everyDays: null };
  assert.deepEqual(actions, [review]);
  await click("Save");
  assert.deepEqual(actions, [review, review]);
  assert.equal(document.querySelector(".page-review-form"), null);
});

test("a pending owner change cannot submit a review under a different account", async (t) => {
  const { render } = mount(t);
  const slow = Promise.withResolvers<boolean>();
  const actions: ReviewCommand[] = [];
  const view = h(PageReview, {
    page: { ...page, owner_id: "owner" }, members: [], editable: true,
    act: async (body) => { actions.push(body); return slow.promise; },
  });
  await render(view);
  await act(async () => { openPageReview(page.id); });
  await click("Remove");
  await render(view, "other");
  await act(async () => slow.resolve(true));
  assert.deepEqual(actions, [{ action: "page.owner", pageId: page.id, ownerId: null }]);
});

test("a random library import keeps the record identity and balances busy callbacks", async (t) => {
  const { render, props, errors } = mount(t);
  const busy: boolean[] = [];
  replies.push(async () => win.Response.json({ photos: [], more: false }), async () => win.Response.json({ photo: { id: 42 } }), refused);
  await render(h(CoverLibrary, {
    ...props, rowId: "row", title: "Title", onBusy: (value) => busy.push(value), onPick: () => assert.fail("refused"),
  }));
  await click("Random");
  assert.deepEqual(JSON.parse(calls[2].body), { pageId: page.id, rowId: "row", photoId: 42 });
  assert.equal(errors.at(-1), "Access refused.");
  assert.deepEqual(busy, [true, false]);
});

test("a new tag does not replace a newer trigger at the same position", async (t) => {
  const { render } = mount(t);
  const slow = Promise.withResolvers<{ id: string; name: string }>();
  const controller = new TagSuggestController();
  const trigger = { from: 1, to: 4, query: "ab" };
  controller.set(trigger);
  const inserted: string[] = [];
  controller.insert = (tag) => { inserted.push(tag.id); return true; };
  const suggest = { controller, trigger, extension: Extension.create({ name: "test" }) };
  await render(h(TagSuggest, { suggest, tags: [], createTags: true, create: () => slow.promise }));
  assert.ok(controller.list);
  await act(async () => controller.list?.pick());
  controller.set({ ...trigger, query: "cd" });
  await act(async () => slow.resolve({ id: "created", name: "ab" }));
  assert.deepEqual(inserted, []);
});

test("an opaque rejection does not disclose the thrown message or clear the Markdown draft", async (t) => {
  const { render, props, errors } = mount(t);
  const editor = new Editor({ extensions: documentExtensions, content: "<p>Original</p>" });
  t.after(() => editor.destroy());
  replies.push(markdown, async () => { throw new Error("private server internals"); });
  await render(h(MarkdownSourceView, { ...props, editor }));
  const input = document.querySelector("textarea");
  assert.ok(input);
  await edit(input, "draft");
  await click("Apply");
  assert.equal(errors.length, 1);
  assert.ok(errors[0]);
  assert.doesNotMatch(errors[0], /private server internals/);
  assert.equal(input.value, "draft");
});

test("collapse preferences survive refusal for this account only", async (t) => {
  const { render } = mount(t);
  replies.push(refused);
  const view = h(PagePropertyBar, {
    page, members: [], editable: false, act: async () => true, collapsedChoice: false,
    taxonomy: { tags: [{ id: "tag", name: "Tag", color: "blue", position: 0 }], links: {}, properties: [], manage: false, createTags: false },
    meta: { tags: ["tag"], values: {}, info: { createdAt: null, updatedAt: null, createdBy: null, updatedBy: null } },
  });
  await render(view);
  const collapse = document.querySelector<HTMLButtonElement>('.page-properties [aria-expanded="true"]');
  assert.ok(collapse);
  await act(async () => collapse.click());
  assert.ok(document.querySelector(".page-properties.collapsed"));
  await render(view, "second");
  assert.ok(document.querySelector('.page-properties [aria-expanded="true"]'));
  await render(view);
  assert.ok(document.querySelector(".page-properties.collapsed"));
});

test("a delayed clipboard cut only deletes the unchanged original selection", async () => {
  const source = readFileSync(new URL("../modules/documents/ui/document-block-controls.tsx", import.meta.url), "utf8");
  const start = source.indexOf("function toClipboard(");
  const end = source.indexOf("// Tab /", start);
  assert.ok(start > 0 && end > start);
  const cut = stripTypeScriptTypes(source.slice(start, end));
  for (const change of ["selection", "document", "none"]) {
    const selected = { current: [1] };
    const editor = { isEditable: true, state: { doc: {} } };
    const slow = Promise.withResolvers<void>();
    const deleted: number[] = [];
    const messages: string[] = [];
    runInNewContext(cut + "\ntoClipboard(true)", {
      selected, editor, Blob, ClipboardItem: class {}, navigator: { clipboard: { write: () => slow.promise } },
      document: { addEventListener() {}, removeEventListener() {}, execCommand() {} },
      clipboardData: () => ({ text: "first", html: "<p>first</p>" }),
      pickingRef: { current: false }, selectingRef: { current: false },
      t: (_de: string, en: string) => en, showToast: (message: { text: string }) => messages.push(message.text),
      remember() {}, setTick() {}, setError: assert.fail, perform: () => deleted.push(...selected.current),
    });
    if (change === "selection") selected.current = [2];
    if (change === "document") editor.state.doc = {};
    slow.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(deleted, change === "none" ? [1] : []);
    assert.deepEqual(messages, change === "none" ? ["1 block cut"] : ["Copied"]);
  }
});

test("a reopened review saves after the previous owner and date even across unmount", async (t) => {
  const { render } = mount(t);
  const owner = Promise.withResolvers<boolean>();
  const writes: unknown[] = [];
  const view = (id: string, date: string) => h(PageReview, {
    page: { ...page, id, review_at: date }, members: [{ id: "kim", name: "Kim" }], editable: true,
    act: async (body) => {
      writes.push(body.action === "page.owner" ? body.ownerId : body.reviewAt);
      return body.action === "page.owner" ? owner.promise : true;
    },
  });
  await render(view(page.id, "2030-01-01"));
  await act(async () => { openPageReview(page.id); });
  const select = document.querySelector<HTMLSelectElement>(".page-review-form select");
  assert.ok(select);
  await act(async () => {
    select.value = "kim";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Save");
  await click("Cancel");
  await render(view("other", "2030-01-03"));
  await act(async () => { openPageReview("other"); });
  await click("Save");
  await render(view(page.id, "2030-01-02"));
  await act(async () => { openPageReview(page.id); });
  await click("Save");
  await act(async () => owner.resolve(true));
  assert.deepEqual(writes, ["kim", "2030-01-03", "2030-01-01", "2030-01-02"]);
  assert.equal(document.querySelector(".page-review-form"), null);
});

test("a failed owner write releases the next queued review and allows another save", async (t) => {
  const { render } = mount(t);
  const owner = Promise.withResolvers<boolean>();
  const writes: ReviewCommand[] = [];
  await render(h(PageReview, {
    page: { ...page, owner_id: "kim", review_at: "2030-01-01" }, members: [], editable: true,
    act: async (body) => { writes.push(body); return writes.length === 1 ? owner.promise : true; },
  }));
  await act(async () => { openPageReview(page.id); });
  await click("Remove");
  await click("Cancel");
  await act(async () => { openPageReview(page.id); });
  await click("Save");
  assert.equal(writes.length, 1);
  await act(async () => owner.reject(new Error("refused")));
  assert.equal(document.querySelector(".page-review-form"), null);
  await act(async () => { openPageReview(page.id); });
  await click("Save");
  assert.deepEqual(writes.map((body) => body.action), ["page.owner", "page.review", "page.review"]);
});
