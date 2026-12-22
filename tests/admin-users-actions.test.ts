import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { AdminProps } from "../modules/settings/ui/admin-context";

const users = ["Ada", "Bea"].map((name) => ({ id: name, name, email: name + "@example.test", created_at: "2026-01-01 10:00:00" }));
const reads: string[] = [];
const activity = Promise.withResolvers<() => boolean>();
const release = Promise.withResolvers<void>();
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const route = new URL(request.url).pathname;
      reads.push(route);
      if (route === "/api/admin/activity") {
        activity.resolve(() => request.signal.aborted);
        await release.promise;
        return window.Response.json({ users: [], now: Date.now() });
      }
      assert.equal(route, "/api/admin");
      return window.Response.json({
        users, sessions: 0, workspaces: [], localLogin: true, localAccounts: { Ada: { verified: true, passkeys: 0, admin: false } },
        settings: { settingsLevelDefault: "normal", updateNotesDefault: "all" },
        unconfirmed: { available: true, ids: ["Bea"], markable: ["Bea"], marks: {} },
      });
    },
  } } },
});
const browser = {
  window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { defaultScheduler, notifyManager } = await import("@tanstack/react-query");
const { clearAppCache } = await import("../modules/shared/swr-cache");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { AdminProvider } = await import("../modules/settings/ui/admin-context");
const { ApiError } = await import("../modules/ui/ui/ui");
const { default: UsersSection } = await import("../modules/settings/ui/admin/users");

async function mount(t: TestContext, command: AdminProps["mutate"]) {
  reads.length = 0;
  const errors: string[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  notifyManager.setScheduler(queueMicrotask);
  t.after(async () => {
    await act(async () => root.unmount());
    notifyManager.setScheduler(defaultScheduler);
    host.remove();
  });
  const admin = h(AdminProvider, {
    userId: crypto.randomUUID(),
    mutate: async (body) => body.action === "admin.directoryGroups" ? { names: [], groups: [], existing: [] } : command(body),
    onError: (message) => errors.push(message),
    children: h(UsersSection),
  });
  await act(async () => root.render(h(QueryBoundary, { accountId: "admin", children: h(LocaleProvider, { locale: "en", children: admin }) })));
  assert.deepEqual(reads, ["/api/admin"]);
  return errors;
}

function button(text: string) {
  const item = Array.from(document.querySelectorAll("button")).find((el) => el.textContent.trim() === text);
  assert.ok(item, text);
  return item;
}

function click(selector: string) {
  const item = document.querySelector<HTMLElement>(selector);
  assert.ok(item, selector);
  return act(async () => item.click());
}

test("a partial bulk failure reloads once, explains the refusal once and retries only unfinished users", async (t) => {
  const ids: string[] = [];
  const errors = await mount(t, async (body) => {
    assert.equal(body.action, "admin.revoke");
    ids.push(String(body.userId));
    if (ids.length === 2) throw new ApiError("Cannot revoke this account.", 409, false, { token: "private" });
    return { ok: true };
  });
  await click('[aria-label="Select all shown"]');
  await act(async () => button("End sessions").click());
  assert.deepEqual(errors, ["Cannot revoke this account."]);
  assert.deepEqual(ids, ["Ada", "Bea"]);
  assert.equal(reads.length, 2);
  await act(async () => button("End sessions").click());
  assert.deepEqual(ids, ["Ada", "Bea", "Bea"]);
  assert.equal(reads.length, 3);
  assert.equal(document.querySelector(".admin-bulk"), null);
});

test("marking requires a current preview and keeps permission failures inline until retry", async (t) => {
  const actions: string[] = [];
  const errors = await mount(t, async (body) => {
    actions.push(String(body.action));
    if (actions.length === 1) throw new ApiError("Only administrators may mark accounts.", 403);
    if (actions.length === 2) return { count: 1, skipped: 0, shared: 0, due: Date.now() };
    throw Object.assign(new Error("private account URL"), { status: 400 });
  });
  await click('[aria-label="Select Bea"]');
  await act(async () => button("Mark for deletion …").click());
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Only administrators/);
  assert.equal(button("Mark for deletion").disabled, true);
  await act(async () => button("Try again").click());
  assert.equal(button("Mark for deletion").disabled, false);
  await act(async () => button("Mark for deletion").click());
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That did not work. Try again.");
  assert.deepEqual(actions, ["admin.unconfirmedPlan", "admin.unconfirmedPlan", "admin.unconfirmedMark"]);
  assert.deepEqual(errors, []);
  assert.equal(reads.length, 1);
});

test("swapping merge direction ignores old refusals and retries only the current preview", async (t) => {
  const old = Promise.withResolvers<never>();
  const sources: string[] = [];
  const errors = await mount(t, async (body) => {
    assert.equal(body.action, "admin.mergePlan");
    sources.push(String(body.sourceId));
    if (sources.length === 1) return old.promise;
    if (sources.length === 2) throw new ApiError("Choose a different account.", 400);
    return { summary: {}, notes: [] };
  });
  await click(".user-row");
  await act(async () => button("Merge …").click());
  await click(".merge-candidate");
  await click('[aria-label="Swap direction"]');
  assert.equal(button("Merge permanently").disabled, true);
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Choose a different account/);
  await act(async () => button("Try again").click());
  await act(async () => old.reject(new ApiError("Outdated response.", 409)));
  assert.equal(button("Merge permanently").disabled, false);
  assert.equal(document.querySelector('[role="alert"]'), null);
  assert.deepEqual(sources, ["Ada", "Bea", "Bea"]);
  assert.deepEqual(errors, []);
  assert.equal(reads.length, 1);
});

test("duplicate sign-out clicks send one request and never report success for a rejected command", async (t) => {
  const first = Promise.withResolvers<never>();
  let attempts = 0;
  const errors = await mount(t, async (body) => {
    assert.deepEqual(body, { action: "admin.revoke", userId: "Ada" });
    if (++attempts === 1) return first.promise;
    return { ok: true };
  });
  await click(".user-row");
  await act(async () => {
    button("Sign out").click();
    button("Sign out").click();
  });
  assert.equal(attempts, 1);
  await act(async () => first.reject(new ApiError("private service address", 503)));
  assert.deepEqual(errors, ["Something went wrong on the server. Try again."]);
  assert.equal(document.querySelector(".admin-user-note"), null);
  assert.equal(reads.length, 1);
  await act(async () => button("Sign out").click());
  assert.equal(attempts, 2);
  assert.equal(reads.length, 2);
  assert.equal(document.querySelector(".admin-user-note")?.textContent, "All sessions ended.");
});

test("creation keeps the form retryable without exposing thrown values or account links", async (t) => {
  let attempts = 0;
  const errors = await mount(t, async (body) => {
    assert.equal(body.action, "admin.createAccount");
    if (++attempts === 1) throw null;
    if (attempts === 2) throw new ApiError("Link https://private.test/reset/code", 400);
    if (attempts === 3) throw new ApiError("Duplicate account.", 409, false, { url: "https://private.test" });
    return { email: "new@example.test", mailed: true };
  });
  await click('[aria-label="Create account"]');
  const form = document.querySelector(".ws-sheet form");
  assert.ok(form);
  const submit = () => act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await submit();
  assert.equal(form.querySelector('[role="alert"]')?.textContent, "That did not work. Try again.");
  await submit();
  assert.equal(form.querySelector('[role="alert"]')?.textContent, "That did not work. Try again.");
  await submit();
  assert.equal(form.querySelector('[role="alert"]')?.textContent, "Duplicate account.");
  assert.doesNotMatch(document.body.textContent ?? "", /private\.test/);
  await submit();
  assert.match(document.querySelector(".ws-note")?.textContent ?? "", /Account created/);
  assert.deepEqual(errors, []);
  assert.equal(reads.length, 2);
});

test("a late account link after sign-out is discarded without another admin request", async (t) => {
  const created = Promise.withResolvers<{ email: string; url: string; mailed: boolean }>();
  const errors = await mount(t, async () => created.promise);
  await click('[aria-label="Create account"]');
  await act(async () => {
    document.querySelector(".ws-sheet form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await act(async () => clearAppCache());
  await act(async () => created.resolve({ email: "new@example.test", url: "https://private.test", mailed: false }));
  assert.equal(document.querySelector("#create-account-link"), null);
  assert.deepEqual(errors, []);
  assert.equal(reads.length, 1);
});

test("leaving the section cancels a pending activity refresh", { timeout: 10000 }, async (t) => {
  const errors = await mount(t, async () => assert.fail("Unexpected action"));
  const aborted = await activity.promise;
  assert.equal(aborted(), false);
  t.after(async () => {
    release.resolve();
    assert.equal(aborted(), true);
    assert.deepEqual(errors, []);
  });
});
