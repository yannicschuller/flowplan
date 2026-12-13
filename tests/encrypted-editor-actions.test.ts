import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { Editor } from "@tiptap/core";
import * as crypto from "../modules/auth/e2ee";

const { identity } = await crypto.createIdentity("test", 100_000);
const key = await crypto.newSpaceKey(1);
const sealed = await crypto.sealKey(key.raw, identity.publicKey, crypto.spaceKeyContext("space", 1, "user"));
const original = { keyVersion: 1, myKeys: [{ version: 1, sealed }] };
let space = original;
const log = { snapshot: null, updates: [], pending: 0, more: false };
const requests: string[] = [];
const replies: Array<() => Promise<BrowserResponse>> = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = new URL(request.url);
      if (url.pathname === "/api/e2ee/identity") return win.Response.json({ identity });
      if (url.pathname === "/api/emergency") return win.Response.json({ enabled: false });
      if (url.pathname === "/api/e2ee/spaces/space") return win.Response.json(space);
      requests.push(request.method === "GET" ? url.pathname + url.search : await request.text());
      const reply = replies.shift();
      assert.ok(reply, request.url);
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, navigator: win.navigator, location: win.location, localStorage: win.localStorage,
  fetch: win.fetch.bind(win), Event: win.Event, CustomEvent: win.CustomEvent, HTMLElement: win.HTMLElement, Node: win.Node,
  Element: win.Element, MutationObserver: win.MutationObserver, getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: EncryptedEditor } = await import("../modules/screens/ui/encrypted-editor");
const { loadIdentity, unlock, openSpace, lock, lockSoon } = await import("../modules/auth/ui/e2ee-store");
const { aiReadOpen } = await import("../modules/editor-kit/editor-bridge");

async function mount(context: TestContext, initial = async () => win.Response.json(log)) {
  context.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  space = original;
  await loadIdentity("user");
  await unlock("test");
  assert.ok(await openSpace("space"));
  requests.length = 0;
  replies.length = 0;
  replies.push(initial);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const errors: string[] = [];
  const statuses: string[] = [];
  const failed = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const render = () => act(async () => root.render(createElement(EncryptedEditor, {
    pageId: "page", spaceId: "space", title: "private", editable: true,
    onStatus(value) {
      statuses.push(value);
      if (value === "saved" && statuses.includes("saving")) saved.resolve();
    },
    onError(value) { errors.push(value); failed.resolve(); },
  })));
  const close = () => act(async () => root.render(null));
  context.after(async () => {
    replies.push(async () => win.Response.json({ seq: 10 }));
    await act(async () => lockSoon());
    await act(async () => root.unmount());
    lock();
    host.remove();
  });
  await render();
  const node = host.querySelector<HTMLElement & { editor: Editor }>(".e2ee-editor");
  assert.ok(node);
  return {
    host, editor: node.editor, errors, statuses, failed: failed.promise, saved: saved.promise, close,
    tick: (ms: number) => act(async () => context.mock.timers.tick(ms)),
  };
}

test("a refused encrypted log never exposes the server detail and polling recovers", async (context) => {
  const page = await mount(context, async () => win.Response.json({ error: "private data" }, { status: 403 }));
  assert.equal(page.statuses.at(-1), "failed");
  assert.equal(page.errors.length, 1);
  assert.doesNotMatch(page.errors[0], /private data/);
  replies.push(async () => win.Response.json(log));
  await page.tick(20_000);
  assert.equal(page.statuses.at(-1), "saved");
  assert.equal(requests.length, 2);
  await page.close();
  assert.equal(aiReadOpen("page"), null);
  await page.tick(20_000);
  assert.equal(requests.length, 2);
});

test("closing during a read prevents a late save status and snapshot write", async (context) => {
  const answer = Promise.withResolvers<BrowserResponse>();
  const page = await mount(context, () => answer.promise);
  await page.close();
  await act(async () => { answer.resolve(win.Response.json({ ...log, pending: 200 })); });
  assert.deepEqual(page.statuses, ["loading"]);
  assert.equal(requests.length, 1);
});

test("snapshot refusal reports a private error without marking applied edits failed", { timeout: 5000 }, async (context) => {
  const answer = Promise.withResolvers<BrowserResponse>();
  const page = await mount(context, () => answer.promise);
  const compact = Promise.withResolvers<void>();
  replies.push(async () => {
    compact.resolve();
    return win.Response.json({ error: "private data" }, { status: 403 });
  });
  await act(async () => {
    answer.resolve(win.Response.json({ ...log, pending: 200 }));
    await compact.promise;
  });
  assert.equal(page.statuses.at(-1), "saved");
  assert.equal(page.errors.length, 1);
  assert.doesNotMatch(page.errors[0], /private data/);
  assert.match(requests[1], /e2ee.compact/);
});

test("locking waits for an active append and flushes the edits queued behind it", { timeout: 5000 }, async (context) => {
  const page = await mount(context);
  const sent = Promise.withResolvers<void>();
  const first = Promise.withResolvers<BrowserResponse>();
  replies.push(() => { sent.resolve(); return first.promise; }, async () => win.Response.json({ seq: 2 }));
  await act(async () => { page.editor.commands.insertContent("private first"); });
  await page.tick(250);
  await page.tick(250);
  await sent.promise;
  await act(async () => { page.editor.commands.insertContent("private second"); });
  await act(async () => {
    const locking = lockSoon();
    first.resolve(win.Response.json({ seq: 1 }));
    await locking;
  });
  assert.equal(requests.length, 3);
  assert.equal(page.statuses.at(-1), "saved");
  for (const body of requests.slice(1)) {
    assert.doesNotMatch(body, /private/);
    const command = JSON.parse(body);
    assert.equal(command.action, "e2ee.append");
    const bytes = await crypto.decryptContent(key, crypto.fromBase64(command.data), crypto.contentContext("update", "page", 1));
    assert.match(new TextDecoder().decode(bytes), /private/);
  }
});

test("a refused append stays queued and retries with encrypted content", { timeout: 5000 }, async (context) => {
  const page = await mount(context);
  replies.push(async () => win.Response.json({ error: "private data" }, { status: 403 }), async () => win.Response.json({ seq: 1 }));
  await act(async () => { page.editor.commands.insertContent("private retry"); });
  await page.tick(250);
  await page.tick(250);
  await act(async () => page.failed);
  assert.equal(page.statuses.at(-1), "failed");
  const failure = page.errors[0];
  await page.tick(1999);
  assert.equal(requests.length, 2);
  await page.tick(1);
  await page.saved;
  assert.equal(requests.length, 3);
  assert.equal(page.statuses.at(-1), "saved");
  assert.doesNotMatch(requests[2], /private/);
  assert.doesNotMatch(failure, /private/);
});

test("download rejection marks the encrypted attachment as failed", async (context) => {
  const page = await mount(context);
  replies.push(async () => win.Response.json({}, { status: 404 }));
  await act(async () => {
    page.editor.commands.insertContent([{ type: "paragraph" }, { type: "encryptedFile", attrs: { fileId: "test", name: "private" } }, { type: "paragraph" }]);
  });
  const button = page.host.querySelector("button.e2ee-file-download");
  assert.ok(button instanceof HTMLElement);
  await act(async () => { button.click(); });
  assert.ok(button.closest(".e2ee-file.failed"));
});

test("upload refusal hides raw server details and leaves the document unchanged", { timeout: 5000 }, async (context) => {
  const page = await mount(context);
  replies.push(async () => win.Response.json({ error: "private data" }, { status: 403 }));
  await act(async () => { page.editor.commands.setTextSelection(1); });
  const input = page.host.querySelector("input");
  assert.ok(input);
  const files = new win.DataTransfer();
  files.items.add(new win.File(["private bytes"], "private.txt"));
  Object.defineProperty(input, "files", { value: files.files });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await page.failed;
  });
  assert.doesNotMatch(page.errors[0], /private/);
  assert.equal(page.host.querySelector(".e2ee-file"), null);
});

test("an edit made before the log arrives stays unsaved until its append succeeds", { timeout: 5000 }, async (context) => {
  const answer = Promise.withResolvers<BrowserResponse>();
  const page = await mount(context, () => answer.promise);
  await act(async () => { page.editor.commands.insertContent("waiting"); });
  await page.tick(250);
  await page.tick(250);
  assert.equal(requests.length, 1);
  replies.push(async () => win.Response.json({ seq: 1 }));
  await act(async () => { answer.resolve(win.Response.json(log)); });
  assert.equal(page.statuses.includes("saved") && requests.length === 1, false);
  await page.saved;
  assert.equal(page.statuses.at(-1), "saved");
  assert.equal(requests.length, 2);
});

test("a key conflict retries the same update once with the new key", async (context) => {
  const page = await mount(context);
  const rotated = await crypto.newSpaceKey(2);
  const next = await crypto.sealKey(rotated.raw, identity.publicKey, crypto.spaceKeyContext("space", 2, "user"));
  replies.push(async () => {
    space = { keyVersion: 2, myKeys: [{ version: 2, sealed: next }] };
    return win.Response.json({ error: "conflict" }, { status: 409 });
  }, async () => win.Response.json({ seq: 1 }));
  await act(async () => { page.editor.commands.insertContent("private change"); });
  await act(async () => lockSoon());
  assert.equal(requests.length, 3);
  const first = JSON.parse(requests[1]);
  const retry = JSON.parse(requests[2]);
  assert.equal(first.version, 1);
  assert.equal(retry.version, 2);
  assert.equal(first.client, retry.client);
  assert.deepEqual(
    await crypto.decryptContent(key, crypto.fromBase64(first.data), crypto.contentContext("update", "page", 1)),
    await crypto.decryptContent(rotated, crypto.fromBase64(retry.data), crypto.contentContext("update", "page", 2)),
  );
  assert.deepEqual(page.errors, []);
  assert.equal(page.statuses.at(-1), "saved");
});

test("closing flushes local changes without sending stale callbacks to the next page", { timeout: 5000 }, async (context) => {
  const page = await mount(context);
  const sent = Promise.withResolvers<void>();
  replies.push(async () => {
    sent.resolve();
    return win.Response.json({ seq: 1 });
  });
  await act(async () => { page.editor.commands.insertContent("private change"); });
  const before = [...page.statuses];
  await page.close();
  await act(async () => sent.promise);
  assert.equal(requests.length, 2);
  assert.doesNotMatch(requests[1], /private change/);
  assert.deepEqual(page.statuses, before);
  assert.equal(aiReadOpen("page"), null);
});

test("an offline rejection keeps the encrypted update for the next retry", { timeout: 5000 }, async (context) => {
  const page = await mount(context);
  Object.defineProperty(win.navigator, "onLine", { configurable: true, value: false });
  try {
    replies.push(async () => { throw null; }, async () => win.Response.json({ seq: 1 }));
    await act(async () => { page.editor.commands.insertContent("offline edit"); });
    await page.tick(250);
    await page.tick(250);
    await act(async () => page.failed);
    assert.equal(page.statuses.at(-1), "saved-offline");
    assert.ok(page.errors[0]);
  } finally {
    Reflect.deleteProperty(win.navigator, "onLine");
  }
  await page.tick(2000);
  await page.saved;
  const append = JSON.parse(requests[2]);
  const bytes = await crypto.decryptContent(key, crypto.fromBase64(append.data), crypto.contentContext("update", "page", 1));
  assert.match(new TextDecoder().decode(bytes), /offline edit/);
  assert.equal(page.statuses.at(-1), "saved");
});
