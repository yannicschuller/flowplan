import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import type { ReactNode } from "react";
import { Window } from "happy-dom";

import type { AiStatus } from "../modules/shared/features";
import type { PlanState } from "../modules/ai/ui/ai-plan";

const win = new Window({ url: "https://flowplan.test/" });
const calls: { url: string; body?: BodyInit | null; signal?: AbortSignal | null }[] = [];
const replies: (() => Promise<Response>)[] = [];
async function respond(url: string, init?: RequestInit) {
  calls.push({ url, body: init?.body, signal: init?.signal });
  const next = replies.shift();
  assert.ok(next, url);
  return next();
}
win.document.documentElement.lang = "en";
for (const [key, value] of Object.entries({
  window: win, document: win.document, fetch: respond, sessionStorage: win.sessionStorage, HTMLTextAreaElement: win.HTMLTextAreaElement, location: win.location, navigator: { userAgent: win.navigator.userAgent, onLine: true },
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Element: win.Element, Node: win.Node, ShadowRoot: win.ShadowRoot, NodeFilter: win.NodeFilter,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, DOMRect: win.DOMRect,
  Event: win.Event, CustomEvent: win.CustomEvent, FocusEvent: win.FocusEvent, KeyboardEvent: win.KeyboardEvent,
  localStorage: win.localStorage, DOMParser: win.DOMParser, CSS: win.CSS,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h, Fragment, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { Toaster } = await import("../modules/ui/ui/toast");
const { AiTitleSuggest } = await import("../modules/ai/ui/ai-title-suggest");
const { AiActionsPanel } = await import("../modules/ai/ui/ai-actions");
const { AiPlanCard } = await import("../modules/ai/ui/ai-plan");
const { AiDatabaseCreator, useAiDatabaseStatus } = await import("../modules/ai/ui/ai-database");
const { AdminAi, AiUserSwitch, UserAiSettings, AiBlockToggle } = await import("../modules/ai/ui/ai-settings");
const { AiMarkdown } = await import("../modules/ai/ui/ai-markdown");
const { AskPanel } = await import("../modules/ai/ui/ai-ask");
const { AiSummaryPanel } = await import("../modules/ai/ui/ai-summary");
const { AiProvider } = await import("../modules/ui/ui/ai-context");
const { registerDocumentFlush } = await import("../modules/document-model/document-flush");
const { aiError } = await import("../modules/ai/ui/ai-error");
const { loadServerMessages } = await import("../modules/i18n/server-message");
await loadServerMessages();

const ok = { ok: true };
const ai: AiStatus = {
  enabled: true, provider: null, scope: "all", excludedPages: [], device: null, userProviders: true,
  features: { write: ok, summarize: ok, ask: ok, actions: { ok: false }, titles: ok, links: ok, database: ok, dashboards: ok, flashcards: ok, workflows: ok, assistant: ok, whiteboard: ok, handwriting: ok, images: ok, flowlets: ok },
};
const refused = async () => Response.json({ error: "Access refused." }, { status: 403 });
const text = () => document.body.textContent;
function mount(t: TestContext) {
  calls.length = replies.length = 0;
  sessionStorage.clear();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  });
  return (children: ReactNode) => act(async () => {
    root.render(h(QueryClientProvider, { client, children: h(AiProvider, { status: ai, workspaceId: "w", children: h(Fragment, null, children, h(Toaster)) }) }));
  });
}
function button(label: string) {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label);
  assert.ok(found, label + " in " + text().slice(0, 300));
  return found;
}
const click = (label: string) => act(async () => button(label).click());
function edit(selector: string, value: string) {
  const el = document.querySelector(selector);
  assert.ok(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement);
  return act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const route = { availability: "ok", primary: "server", fallback: null } as const;

test("AI failures keep actionable refusals and hide private or opaque rejections", () => {
  for (const cause of [null, undefined, { message: "private" }, "private", new Error(" "), new Error("https://private.test"), new Error("Bearer abc"), new Error("Invalid abc")]) {
    assert.equal(aiError(cause, "abc"), "That did not work.");
  }
  assert.equal(aiError(new Error("No quota left.")), "No quota left.");
});

test("title suggestions wait for document saves and retain a rejected edited title for a single retry", async (t) => {
  const render = mount(t);
  const remove = registerDocumentFlush("p", async () => { throw new Error("Save refused."); });
  t.after(remove);
  const writes: string[] = [];
  let closed = 0;
  const first = Promise.withResolvers<void>();
  await render(h(AiTitleSuggest, {
    pageId: "p", title: "Old", route,
    onApply: async (title) => {
      writes.push(title);
      if (writes.length === 1) await first.promise;
    },
    onClose: () => { closed++; },
  }));
  assert.match(text(), /Save refused/);
  assert.equal(calls.length, 0);
  remove();
  replies.push(async () => Response.json({ titles: ["First title"] }));
  await click("Try again");
  await edit("form input", "Edited title");
  await click("Apply");
  assert.equal(button("Apply").disabled, true);
  await click("Apply");
  await act(async () => first.reject(null));
  assert.match(text(), /That did not work/);
  assert.equal(document.querySelector("input")?.value, "Edited title");
  assert.equal(closed, 0);
  await click("Apply");
  assert.deepEqual(writes, ["Edited title", "Edited title"]);
  assert.equal(closed, 1);
  assert.equal(calls.length, 1);
});

test("summary stops before a stale fetch, streams the retry and reports clipboard refusal", async (t) => {
  const render = mount(t);
  const flush = Promise.withResolvers<void>();
  const remove = registerDocumentFlush("p", () => flush.promise);
  t.after(remove);
  await render(h(AiSummaryPanel, { target: { kind: "page", pageId: "p", title: "Page" }, onClose() {} }));
  await click("Stop");
  remove();
  await act(async () => flush.resolve());
  assert.equal(calls.length, 0);
  const stream = new TransformStream();
  const writer = stream.writable.getWriter();
  replies.push(async () => new Response(stream.readable));
  await click("Retry");
  await act(async () => writer.write(new TextEncoder().encode("Partial")));
  assert.match(text(), /Partial/);
  await click("Stop");
  await act(async () => {
    await writer.write(new TextEncoder().encode(" stale"));
    await writer.close();
  });
  assert.doesNotMatch(text(), /stale/);
  await click("Copy");
  assert.match(text(), /Copying did not work/);
});

test("a missing clipboard never claims a successful code copy", async (t) => {
  const render = mount(t);
  await render(h(AiMarkdown, { text: "    secret" }));
  await click("Copy code");
  assert.match(text(), /Copying did not work/);
  assert.ok(button("Copy code"));
});

test("failed plan runs and undo remain retryable and repeated shortcuts only submit once", async (t) => {
  const render = mount(t);
  let plan: PlanState = {
    phase: "preview", summary: "Plan", steps: [{ index: 1, ok: true, tool: "create_page", needs: [], view: { target: "Home" }, step: { title: "New" } }],
    chosen: [1], tokens: { input: 0, output: 0 }, read: [],
  };
  const show = () => render(h(AiPlanCard, { workspaceId: "w", plan, onChange(next) { plan = next; }, onOpen() {} }));
  const run = Promise.withResolvers<Response>();
  replies.push(() => run.promise, async () => Response.json({ results: [{ index: 1, ok: true, tool: "create_page", undo: { kind: "trash_page", pageId: "c0531152-91f8-4114-98f7-6fb222251ad8" } }] }), refused, async () => Response.json({ results: [{ index: 1, ok: true }] }));
  await show();
  await act(async () => {
    const fire = () => button("Run (1)").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    fire();
    fire();
  });
  assert.equal(calls.length, 1);
  await act(async () => run.reject(null));
  assert.equal(plan.phase, "preview");
  assert.equal(plan.error, "That did not work.");
  await show();
  await click("Run (1)");
  await show();
  await click("Undo all");
  assert.equal(plan.phase, "done");
  assert.equal(plan.error, "Access refused.");
  await show();
  await click("Undo all");
  assert.equal(plan.phase, "undone");
  assert.equal(calls.length, 4);
});

test("late action proposals cannot replace the current preview and undo cannot run twice", async (t) => {
  const render = mount(t);
  const stale = Promise.withResolvers<Response>();
  const undo = Promise.withResolvers<Response>();
  const show = (instruction: string) => render(h(AiActionsPanel, { workspaceId: "w", request: { instruction }, onClose() {} }));
  replies.push(() => stale.promise, async () => Response.json({ actions: [{ index: 2, ok: true, tool: "create_page", view: { target: "Home", title: "Current" }, action: { tool: "create_page", spaceId: "home", title: "Current", markdown: "" } }] }),
    refused, async () => Response.json({ results: [{ index: 2, ok: true, tool: "create_page", undo: { action: "page.delete", pageId: "c0531152-91f8-4114-98f7-6fb222251ad8" } }] }), () => undo.promise, async () => Response.json({}));
  await show("first");
  await show("second");
  await act(async () => stale.resolve(await refused()));
  assert.match(text(), /Current/);
  assert.doesNotMatch(text(), /Access refused/);
  await click("Run (1)");
  assert.match(text(), /Access refused/);
  await click("Run (1)");
  await click("Undo");
  await click("Undo");
  assert.equal(calls.length, 5);
  await act(async () => undo.reject(null));
  assert.match(text(), /That did not work/);
  await click("Undo");
  assert.match(text(), /Moved to the trash/);
  assert.doesNotMatch(text(), /That did not work/);
});

test("Ask retries without resending failed history and ignores an earlier conversation's suggestions", async (t) => {
  const render = mount(t);
  const suggest = Promise.withResolvers<Response>();
  const props = {
    open: true, request: null, ai, spaces: [], currentPage: { id: "p", title: "Page", editable: true },
    onClose() {}, onWidth() {}, onOpenSource() {}, width: null, pinned: false, onPinned() {},
  };
  replies.push(async () => { throw null; }, async () => new Response("First answer"), () => suggest.promise, async () => new Response("Other answer"));
  await render(h(AskPanel, { ...props, workspaceId: "one" }));
  const send = async (value: string) => {
    await edit("textarea", value);
    await act(async () => {
      document.querySelector("textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
  };
  await send("Question?");
  assert.match(text(), /That did not work/);
  await edit("textarea", "Unsent draft");
  await click("Try again");
  assert.equal(document.querySelector("textarea")?.value, "Unsent draft");
  assert.match(String(calls[1].body), /"history":\[\]/);
  await click("Copy");
  assert.match(text(), /Copying did not work/);
  await click("Suggest as changes");
  assert.doesNotMatch(sessionStorage.getItem("flowplan-ask:one") || "", /"busy":true/);
  await render(h(AskPanel, { ...props, workspaceId: "two" }));
  assert.equal(document.querySelector("textarea")?.value, "");
  await send("Second?");
  await act(async () => suggest.resolve(await refused()));
  assert.match(text(), /Other answer/);
  assert.doesNotMatch(text(), /Access refused|First answer/);
  await render(h(AskPanel, { ...props, workspaceId: "one" }));
  assert.equal(document.querySelector("textarea")?.value, "Unsent draft");
  assert.equal(button("Suggest as changes").disabled, false);
  assert.equal(calls.length, 4);
});

test("database proposal edits invalidate an in-flight response and a failed retry preserves the draft", async (t) => {
  const render = mount(t);
  const stale = Promise.withResolvers<Response>();
  const seen: string[] = [];
  replies.push(() => stale.promise, refused, async () => Response.json({ proposal: { title: "New" } }));
  await render(h(AiDatabaseCreator, {
    ai, workspaceId: "w", proposal: null, onProposal() {}, onTitle: (title) => seen.push(title), onError: (reason) => seen.push(reason),
  }));
  await edit("textarea", "Original");
  await click("Create proposal");
  await edit("textarea", "Edited");
  assert.ok(calls[0].signal?.aborted);
  await act(async () => stale.resolve(Response.json({ proposal: { title: "Stale" } })));
  await click("Create proposal");
  assert.equal(document.querySelector("textarea")?.value, "Edited");
  await click("Create proposal");
  assert.deepEqual(seen, ["Access refused.", "New"]);
});

test("a failed final database refresh is retried and polling stops after a page change", async (t) => {
  const render = mount(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let refreshes = 0;
  function Panel({ pageId }: { pageId: string }) {
    const queue = useAiDatabaseStatus(pageId, true, async () => {
      if (++refreshes === 1) throw new Error("Offline");
    });
    return h("p", {}, String(queue.status?.pending) + " " + [...queue.fresh].join());
  }
  const pending = async () => Response.json({ pending: 1, meta: {} });
  const finished = async () => Response.json({ pending: 0, meta: { r: { f: { at: 1, status: "ok" } } } });
  replies.push(pending, finished, finished, pending);
  const tick = () => act(async () => { t.mock.timers.tick(2500); });
  await render(h(Panel, { pageId: "one" }));
  await tick();
  assert.match(text(), /1/);
  await tick();
  assert.equal(refreshes, 2);
  assert.match(text(), /0 r:f/);
  await render(h(Panel, { pageId: "two" }));
  await render(null);
  await tick();
  assert.equal(calls.length, 4);
});

test("a refused AI access switch reports the reason, stays unchanged and can be retried", async (t) => {
  const render = mount(t);
  let changes = 0;
  replies.push(refused, async () => Response.json({}));
  await render(h(AiUserSwitch, { userId: "u", name: "Sam", allowed: false, onChange: () => { changes++; } }));
  await click("AI for Sam");
  assert.match(text(), /Access refused/);
  assert.equal(button("AI for Sam").getAttribute("aria-checked"), "false");
  await click("AI for Sam");
  assert.equal(changes, 1);
  assert.doesNotMatch(text(), /Access refused/);
});

const admin = (model: string, kind = "openai") => Response.json({
  settings: { enabled: true, features: {}, provider: { model, kind, baseUrl: "https://provider.test", embeddingModel: "" }, access: "everyone", guests: false, userProviders: false },
  env: {}, allowedUsers: [], key: { stored: false }, secretsKey: "file",
});

test("admin settings retry loading, redact an echoed key, and keep edits typed while saving", async (t) => {
  const render = mount(t);
  const errors: string[] = [];
  const save = Promise.withResolvers<Response>();
  replies.push(refused, async () => admin("Original"), async () => Response.json({ error: "Invalid private123" }, { status: 400 }), () => save.promise, async () => admin("Original"));
  await render(h(AdminAi, { onError: (message) => errors.push(message) }));
  await click("Try again");
  await edit('input[type="password"]', "private123");
  await click("Fetch models");
  assert.doesNotMatch(text(), /private123/);
  assert.match(text(), /Could not fetch the models/);
  await click("Save");
  await edit("#ai-admin-model", "New draft");
  await act(async () => save.resolve(Response.json({})));
  assert.deepEqual(errors, ["Access refused."]);
  assert.equal(document.querySelector<HTMLInputElement>("#ai-admin-model")?.value, "New draft");
  assert.equal(document.querySelector<HTMLInputElement>('input[type="password"]')?.value, "");
  assert.equal(calls.filter((call) => call.url === "/api/command").length, 1);
});

test("an unterminated Ollama refusal keeps the model for retry and clears progress", async (t) => {
  const render = mount(t);
  const errors: string[] = [];
  replies.push(async () => admin("Original", "ollama"), async () => new Response('{"status":"pending"}\n{"error":"Access refused."}'));
  await render(h(AdminAi, { onError: (message) => errors.push(message) }));
  await edit('[aria-label="Model name"]', "new-model");
  await act(async () => {
    document.querySelector('[aria-label="Model name"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  assert.equal(calls[1].url, "/api/ai/admin/pull");
  assert.deepEqual(errors, ["Access refused."]);
  assert.doesNotMatch(text(), /pending/);
  assert.equal(document.querySelector<HTMLInputElement>('[aria-label="Model name"]')?.value, "new-model");
  assert.equal(calls.length, 2);
});

const boot = {
  workspace: { id: "w", name: "Workspace", icon: "", role: "owner" as const },
  user: { id: "u", name: "Name", email: "", disabled: 0, created_at: "", groups: [], isAdmin: false },
  pages: [], spaces: [], workspaces: [], notifications: [], favorites: [], members: [],
};

test("title suggestions restart only for a new page, row or locale and dismiss with the latest callback", async (t) => {
  const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
  const render = mount(t);
  const closed: string[] = [];
  const show = (pageId: string, title: string, rowId?: string, locale: "en" | "de" = "en") =>
    render(h(LocaleProvider, { locale, children: h(AiTitleSuggest, {
      pageId, rowId, title, route, onApply: assert.fail, onClose: () => { closed.push(title); },
    }) }));
  const reply = async () => Response.json({ titles: ["Updated", "Alternative"] });
  replies.push(reply, reply, reply, reply, reply);
  await show("p", "Old");
  await edit("form input", "Draft");
  await show("p", "Updated");
  assert.equal(calls.length, 1);
  assert.equal(document.querySelector("input")?.value, "Draft");
  document.querySelector("input")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  assert.deepEqual(closed, []);
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  assert.deepEqual(closed, ["Updated", "Updated"]);
  await click("New suggestions");
  assert.equal(document.querySelector("input")?.value, "Alternative");
  await show("q", "Updated");
  await show("q", "Updated", "r");
  await show("q", "Updated", "r", "de");
  assert.deepEqual(calls.map(({ body }) => JSON.parse(String(body))), [
    { pageId: "p", locale: "en" },
    { pageId: "p", locale: "en" },
    { pageId: "q", locale: "en" },
    { pageId: "q", rowId: "r", locale: "en" },
    { pageId: "q", rowId: "r", locale: "de" },
  ]);
});

test("applying a title closes once when the parent adopts it immediately", async (t) => {
  const render = mount(t);
  let closed = 0;
  function Host() {
    const [title, setTitle] = useState("Old");
    return h(AiTitleSuggest, { pageId: "p", title, route, onApply: setTitle, onClose: () => { closed++; } });
  }
  replies.push(async () => Response.json({ titles: ["First title"] }));
  await render(h(Host));
  await click("Apply");
  assert.deepEqual({ closed, requests: calls.length }, { closed: 1, requests: 1 });
});

for (const own of [false, true]) {
  test(`${own ? "personal" : "admin"} provider keeps the committed model when reload fails`, async (t) => {
    const render = mount(t);
    const errors: string[] = [];
    const onError = (message: string) => errors.push(message);
    const selector = own ? "#ai-own-model" : "#ai-admin-model";
    const view = (model: string) => own ? Response.json({
      settings: { enabled: true, features: {}, provider: { model, kind: "openai", baseUrl: "https://provider.test", embeddingModel: "" }, device: "off", scope: "all" },
      status: ai, key: { stored: false }, rules: [],
      instance: { enabled: true, device: false, features: {}, provider: false, userProviders: true },
    }) : admin(model);
    replies.push(async () => view("Original"), async () => Response.json({}), async () => Response.json({ error: "Invalid private123" }, { status: 400 }));
    await render(own ? h(UserAiSettings, { boot, onError, onRefresh: async () => {} }) : h(AdminAi, { onError }));
    await edit(selector, "New");
    await edit('input[type="password"]', "private123");
    await click("Save");
    assert.deepEqual(errors, ["That did not work."]);
    assert.doesNotMatch(text(), /private123|\bSaved\b/);
    assert.equal(document.querySelector<HTMLInputElement>(selector)?.value, "New");
    assert.equal(document.querySelector<HTMLInputElement>('input[type="password"]')?.value, "");
    const reload = Promise.withResolvers<Response>();
    replies.push(async () => Response.json({}), () => reload.promise);
    await edit('input[type="password"]', "replacement");
    await click("Save");
    assert.match(String(calls[3].body), /"model":"New"/);
    await edit(selector, "Later");
    await edit('input[type="password"]', "later-key");
    await act(async () => reload.resolve(view("New")));
    assert.equal(document.querySelector<HTMLInputElement>(selector)?.value, "Later");
    assert.equal(document.querySelector<HTMLInputElement>('input[type="password"]')?.value, "later-key");
  });
}

test("a workspace refresh failure reports feedback without replaying a committed setting", async (t) => {
  const render = mount(t);
  const errors: string[] = [];
  const settings = (enabled: boolean) => Response.json({
    settings: { enabled, features: {}, provider: null, device: "off", scope: "all" }, status: ai, key: {}, rules: [],
    instance: { enabled: true, device: false, features: {}, provider: true, userProviders: false },
  });
  replies.push(async () => settings(false), async () => Response.json({}), async () => settings(true));
  await render(h(UserAiSettings, { boot, onError: (message) => errors.push(message), onRefresh: async () => { throw null; } }));
  await click("Use AI features");
  assert.deepEqual(errors, ["That did not work."]);
  assert.equal(button("Use AI features").getAttribute("aria-checked"), "true");
  assert.equal(calls.length, 3);
});

test("writer retries a failed transcript and never sends encrypted text to the server", async (t) => {
  const { Editor } = await import("@tiptap/core");
  const { documentExtensions } = await import("../modules/document-model/document-schema");
  const { AiWriter } = await import("../modules/ai/ui/ai-writer");
  const editor = new Editor({ extensions: documentExtensions, content: "<p>Original</p>" });
  const render = mount(t);
  t.after(() => editor.destroy());
  replies.push(async () => { throw null; }, async () => new Response("Summary"));
  const request = { kind: "transcript" as const, from: 1, to: 1, text: "Voice note" };
  await render(h(AiWriter, { editor, pageId: "p", request, onClose() {} }));
  assert.match(text(), /That did not work/);
  await click("Retry");
  assert.match(text(), /Summary/);
  assert.equal(calls[0].body, calls[1].body);
  await render(h(AiWriter, { key: "encrypted", editor, pageId: "locked", request: { ...request, text: "Private" }, encrypted: true, onClose() {} }));
  assert.equal(calls.length, 2);
  assert.equal(editor.getText(), "Original");
});

test("an older action request is never proposed in a different workspace", async (t) => {
  const render = mount(t);
  const props = {
    open: true, request: null, spaces: [], currentPage: null,
    ai: { ...ai, features: { ...ai.features, actions: ok } },
    onClose() {}, onWidth() {}, onOpenSource() {}, width: null, pinned: false, onPinned() {},
  };
  sessionStorage.setItem("flowplan-ask:first", JSON.stringify({ messages: [{ role: "assistant", content: "Private answer" }] }));
  replies.push(async () => Response.json({ actions: [] }));
  await render(h(AskPanel, { ...props, workspaceId: "first" }));
  const actions = document.querySelectorAll<HTMLButtonElement>(".ai-ask-log button");
  await act(async () => actions[actions.length - 1].click());
  assert.equal(calls[0].url, "/api/ai/actions/propose");
  await render(h(AskPanel, { ...props, workspaceId: "second" }));
  assert.equal(calls.length, 1);
  assert.doesNotMatch(text(), /Private answer/);
});

test("a completed access change applies only to the page where it started", async (t) => {
  const render = mount(t);
  const pending = Promise.withResolvers<Response>();
  const open = async () => Response.json({ enabled: true, canManage: true, blocked: false, inherited: null });
  replies.push(open, () => pending.promise, open, refused);
  const errors: string[] = [];
  const show = (targetId: string) => render(h(AiBlockToggle, { targetId, kind: "page", onError: (reason) => errors.push(reason) }));
  await show("one");
  await act(async () => document.querySelector("input")?.click());
  await show("two");
  await act(async () => pending.resolve(Response.json({ blocked: true })));
  assert.equal(document.querySelector("input")?.checked, false);
  await act(async () => document.querySelector("input")?.click());
  assert.equal(document.querySelector("input")?.checked, false);
  assert.deepEqual(errors, ["Access refused."]);
});
