import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { ReactNode } from "react";
const calls: string[] = [];
const replies: Array<() => Promise<BrowserResponse>> = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = new URL(request.url);
      calls.push(request.method === "POST" ? JSON.parse(await request.text()).action ?? url.pathname : url.pathname + url.search);
      const reply = replies.shift();
      assert.ok(reply, calls.join(", "));
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  navigator: win.navigator, window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter, HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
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
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { Toaster } = await import("../modules/ui/ui/toast");
const { WebhookSettings } = await import("../modules/notifications/ui/webhook-settings");
const { MessengerSettings } = await import("../modules/notifications/ui/messenger-settings");
const { default: PushSettings } = await import("../modules/notifications/ui/push-settings");
const { default: PushTest } = await import("../modules/notifications/ui/push-test");
const { Inbox } = await import("../modules/notifications/ui/inbox");
const { NotificationSoundSettings } = await import("../modules/notifications/ui/notification-sound-settings");
const { useNotificationSoundAlerts } = await import("../modules/notifications/ui/use-notification-sound-alerts");
const { setNotificationSoundLocal, notificationSound, unlockAudio } = await import("../modules/notifications/notification-sound-client");

function mount(context: TestContext) {
  calls.length = replies.length = 0;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  context.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return (children: ReactNode) => act(async () => root.render(h(LocaleProvider, { locale: "en", children })));
}

function button(text: string) {
  const item = Array.from(document.querySelectorAll("button")).find((b) => b.textContent.trim() === text || b.getAttribute("aria-label") === text);
  assert.ok(item, text + " in " + document.body.textContent.slice(0, 250));
  return item;
}

// A command of the inbox head's ⋯ menu (Mark all as read …): open the menu, then take the item.
async function openHeadMenu() {
  if (document.querySelector('[role="menuitem"]')) return;
  const trigger = button("More actions");
  await act(async () => { trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
}
const headItem = (text: string) => {
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((el) => el.textContent.trim() === text);
  assert.ok(item, text + " in " + document.body.textContent.slice(0, 250));
  return item;
};
async function markAll() {
  await openHeadMenu();
  await act(async () => headItem("Mark all as read").click());
}

function reply<T>(data: T, status = 200) {
  replies.push(async () => new win.Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } }));
}

function patch<T extends object, V>(context: TestContext, target: T, key: string, value: V) {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, value });
  context.after(() => {
    if (original) Object.defineProperty(target, key, original);
    else Reflect.deleteProperty(target, key);
  });
}

const hook = {
  id: "a", format: "json", url: "https://example.invalid/receiver", events: ["row.created"], templates: {},
  config: { language: "en", timeZone: "UTC", digestTime: "08:00" }, credentials: {}, repliesUrl: "https://example.invalid/reply",
};
const webhooks = (workspaceId: string, view: string | null, onError: (message: string) => void = () => assert.fail("unexpected error")) =>
  h(WebhookSettings, { workspaceId, view, pages: [], onError });

test("webhook load failure stops loading and can be retried without showing response details", async (context) => {
  const render = mount(context);
  const errors: string[] = [];
  reply({ error: "private" }, 503);
  await render(h(WebhookSettings, { workspaceId: "a", view: null, pages: [], onError: (message) => errors.push(message) }));
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join("") + document.body.textContent, /private|Loading/);
  reply({ webhooks: [hook] });
  await act(async () => button("Try again").click());
  assert.match(document.body.textContent, /receiver/);
});

test("webhook test submits once, masks delivery details and preserves the status on refresh", async (context) => {
  const render = mount(context);
  reply({ webhooks: [hook] });
  await render(webhooks("one", null));
  reply({ ok: false, error: "private", status: 502 });
  reply({ webhooks: [{ ...hook, last: { status: 502, error: "private" } }] });
  const send = button("Send test message");
  await act(async () => { send.click(); send.click(); });
  assert.equal(calls.filter((url) => url === "/api/webhooks/test").length, 1);
  assert.doesNotMatch(document.body.textContent, /private/);
  assert.match(document.body.textContent, /502/);
});

test("webhook copy refusal is visible, safe and retryable from the user gesture", async (context) => {
  const render = mount(context);
  let copies = 0;
  patch(context, navigator, "clipboard", { async writeText() { if (++copies === 1) throw new Error("private"); } });
  reply({ webhooks: [hook] });
  await render(h("div", null, webhooks("one", hook.id), h(Toaster)));
  await act(async () => { button("Copy address").click(); assert.equal(copies, 1); });
  assert.match(document.querySelector(".toast-message")?.textContent ?? "", /^Copying did not work/);
  assert.doesNotMatch(document.body.textContent, /private/);
  await act(async () => button("Copy address").click());
  assert.equal(copies, 2);
  assert.ok(button("Copied"));
});

for (const view of [hook.id, "b", "new"]) {
  test(`reopening a saved webhook loads its latest address when the update finishes in editor ${view}`, async (context) => {
    const render = mount(context);
    const other = { ...hook, id: "b", url: "https://example.invalid/other" };
    const saved = { ...hook, url: "https://example.invalid/updated" };
    reply({ webhooks: [hook, other] });
    await render(webhooks("one", hook.id));
    const save = Promise.withResolvers<BrowserResponse>();
    const refresh = Promise.withResolvers<BrowserResponse>();
    replies.push(() => save.promise, () => refresh.promise);
    const address = () => document.querySelector<HTMLInputElement>("#webhook-url");
    const field = address();
    assert.ok(field);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, saved.url);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Save changes").click());
    assert.equal(calls.at(-1), "/api/webhooks/update");
    await render(webhooks("one", null));
    await render(webhooks("one", view));
    const draft = address();
    assert.ok(draft);
    assert.ok(draft.closest("form")?.hasAttribute("inert"));
    const hash = location.hash;
    await act(async () => save.resolve(win.Response.json({ ok: true })));
    assert.equal(location.hash, hash);
    if (view !== hook.id) {
      assert.ok(address() === draft, "keep the other editor mounted");
      await render(webhooks("one", null));
      await render(webhooks("one", hook.id));
    }
    const staleAddress = address()?.value;
    await act(async () => refresh.resolve(win.Response.json({ webhooks: [saved, other] })));
    assert.equal(address()?.value, saved.url);
    assert.equal(staleAddress, undefined, "do not allow saving stale data while the refresh is pending");
    assert.equal(button("Save changes").disabled, false);
  });
}

async function pendingWebhookCreation() {
  const save = Promise.withResolvers<BrowserResponse>();
  replies.push(() => save.promise);
  const form = document.querySelector("form");
  assert.ok(form);
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  assert.equal(calls.at(-1), "/api/webhooks");
  return () => act(async () => save.resolve(win.Response.json({ id: "created", secret: "late-secret" })));
}

for (const view of [null, hook.id, "new"]) {
  test(`late webhook creation keeps the secret after navigating to ${view ? "editor " + view : "the list"}`, async (context) => {
    const render = mount(context);
    reply({ webhooks: [hook] });
    await render(webhooks("one", "new"));
    const finish = await pendingWebhookCreation();
    await render(webhooks("one", null));
    if (view) await render(webhooks("one", view));
    const form = document.querySelector("form");
    const hash = location.hash;
    reply({ webhooks: [hook, { ...hook, id: "created" }] });
    await finish();
    assert.equal(location.hash, hash);
    if (view) {
      assert.ok(form);
      assert.ok(document.querySelector("form") === form, "the other draft stays mounted");
      assert.doesNotMatch(document.body.textContent, /late-secret/);
      await render(webhooks("one", null));
    }
    assert.equal(document.querySelector(".integration-secret code")?.textContent, "late-secret");
    await render(webhooks("one", hook.id));
    await render(webhooks("one", null));
    assert.doesNotMatch(document.body.textContent, /late-secret/);
  });
}

test("saving a second webhook before returning to the list preserves both one-time secrets", async (context) => {
  const render = mount(context);
  reply({ webhooks: [] });
  await render(webhooks("one", "new"));
  const finish = await pendingWebhookCreation();
  await render(webhooks("one", null));
  await render(webhooks("one", "new"));
  reply({ webhooks: [{ ...hook, id: "created" }] });
  await finish();
  const form = document.querySelector("form");
  assert.ok(form);
  reply({ id: "second", secret: "second-secret" });
  reply({ webhooks: [{ ...hook, id: "created" }, { ...hook, id: "second" }] });
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await render(webhooks("one", null));
  assert.deepEqual(Array.from(document.querySelectorAll(".integration-secret code"), (code) => code.textContent), ["late-secret", "second-secret"]);
});

test("a denied webhook refresh discards a late secret even after retry", async (context) => {
  const render = mount(context);
  const errors: string[] = [];
  const error = (message: string) => { errors.push(message); };
  reply({ webhooks: [hook] });
  await render(webhooks("one", "new", error));
  const finish = await pendingWebhookCreation();
  await render(webhooks("one", null, error));
  reply({ error: "private" }, 403);
  await finish();
  assert.equal(errors.length, 1);
  assert.doesNotMatch(document.body.textContent, /late-secret|private|receiver/);
  reply({ webhooks: [hook] });
  await act(async () => button("Try again").click());
  assert.doesNotMatch(document.body.textContent, /late-secret/);
});

test("a webhook create response arriving after access denial cannot restore a secret", async (context) => {
  const render = mount(context);
  const errors: string[] = [];
  const error = (message: string) => { errors.push(message); };
  reply({ webhooks: [hook] });
  await render(webhooks("one", null, error));
  const refresh = Promise.withResolvers<BrowserResponse>();
  reply({ ok: true, status: 200 });
  replies.push(() => refresh.promise);
  await act(async () => button("Send test message").click());
  await render(webhooks("one", "new", error));
  const finish = await pendingWebhookCreation();
  await render(webhooks("one", null, error));
  await act(async () => refresh.resolve(win.Response.json({ error: "private" }, { status: 403 })));
  assert.equal(errors.length, 1);
  reply({ webhooks: [hook] });
  await act(async () => button("Try again").click());
  await finish();
  assert.doesNotMatch(document.body.textContent, /late-secret|private/);
  assert.equal(calls.length, 5);
});

test("leaving a webhook editor invalidates pending saves and never reveals its secret in another workspace", async (context) => {
  const render = mount(context);
  reply({ webhooks: [] });
  await render(webhooks("one", "new"));
  const save = Promise.withResolvers<BrowserResponse>();
  replies.push(() => save.promise);
  const form = document.querySelector("form");
  assert.ok(form);
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  reply({ webhooks: [] });
  await render(webhooks("two", null));
  const hash = location.hash;
  await act(async () => save.resolve(win.Response.json({ secret: "private" })));
  assert.equal(location.hash, hash);
  assert.equal(calls.length, 3);
  assert.doesNotMatch(document.body.textContent, /private/);
});

test("push tests reject duplicate clicks, hide server details and retry", async (context) => {
  const render = mount(context);
  await render(h(PushTest, {}));
  reply({ error: "private" }, 503);
  const send = button("Send test notification");
  await act(async () => { send.click(); send.click(); });
  assert.deepEqual(calls, ["test"]);
  assert.ok(document.querySelector('[role="alert"]')?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  reply({ targets: [] });
  await act(async () => send.click());
  assert.match(document.body.textContent, /No devices/);
});

test("desktop push check failure allows retry before choosing a toggle direction", async (context) => {
  const render = mount(context);
  let attempts = 0;
  patch(context, window, "FlowplanDesktop", { notifications: {
    async enabled() { if (++attempts === 1) throw new Error("private"); return true; },
    async setEnabled() { throw new Error("private"); },
  } });
  await render(h(PushSettings, { group: true }));
  assert.ok(document.querySelector('[role="alert"]')?.textContent);
  assert.doesNotMatch(document.body.textContent, /private|does not show/);
  await act(async () => button("Try again").click());
  await act(async () => button("Turn off notifications").click());
  assert.ok(document.querySelector('[role="alert"]')?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  assert.equal(button("Turn off notifications").disabled, false);
});

test("push permission starts on click and cannot subscribe a later session", async (context) => {
  const render = mount(context);
  const permission = Promise.withResolvers<string>();
  let asks = 0;
  const notifications = { requestPermission() { asks++; return permission.promise; } };
  patch(context, window, "isSecureContext", true);
  patch(context, window, "PushManager", {});
  patch(context, window, "Notification", notifications);
  patch(context, globalThis, "Notification", notifications);
  patch(context, navigator, "serviceWorker", { async register() {}, ready: Promise.resolve({ pushManager: {
    async getSubscription() { return { toJSON: () => ({}) }; },
  } }) });
  reply({ publicKey: "AQID", subscribed: false });
  await render(h(PushSettings, { group: true }));
  assert.equal(asks, 0);
  await act(async () => { button("Enable push").click(); assert.equal(asks, 1); });
  await render(null);
  reply({});
  await act(async () => permission.resolve("granted"));
  assert.deepEqual(calls, ["/api/push"]);
});

test("a rejected sound change cannot overwrite another session or expose an exception", async (context) => {
  const render = mount(context);
  setNotificationSoundLocal("off");
  const save = Promise.withResolvers<void>();
  await render(h(NotificationSoundSettings, { save: () => save.promise }));
  const radios = document.querySelectorAll<HTMLInputElement>('input[type="radio"]');
  assert.ok(radios[1] instanceof HTMLInputElement);
  await act(async () => radios[1].click());
  assert.notEqual(notificationSound(), "off");
  await render(null);
  setNotificationSoundLocal("bell");
  await act(async () => save.reject(new Error("private")));
  assert.equal(notificationSound(), "bell");
});

test("failed inbox commands keep older rows unread and let the reader retry once", async (context) => {
  const render = mount(context);
  const item = { id: "one", body: "newest", created_at: "2026-01-02T01:00:00Z", read_at: null, thread_id: null, page_id: null, row_id: null };
  let attempts = 0;
  await render(h(Inbox, {
    notifications: [item], more: true, unread: 2, clock: Date.parse(item.created_at), locale: "en", workspaces: [], members: [],
    act: async () => ++attempts > 1 ? {} : null, onOpen: () => assert.fail(), onWorkspace: () => assert.fail(),
  }));
  reply({ notifications: [{ ...item, id: "two", body: "older", created_at: "2026-01-01T01:00:00Z" }], more: false });
  await act(async () => button("Load older").click());
  await markAll();
  assert.equal(document.querySelectorAll('[aria-label="Mark as read"]').length, 2);
  const remove = button("Remove notification: older");
  await act(async () => { remove.click(); remove.click(); });
  assert.equal(attempts, 2);
  assert.doesNotMatch(document.body.textContent, /older/);
});

const overview = {
  services: ["telegram", "gotify"], bot: { username: "test" }, admin: true, preview: false, ops: false, allowedHosts: [],
  targets: [{ id: "target", service: "telegram", mode: "own", detail: "chat", hasSecret: true, secretHint: "", enabled: true,
    disabledReason: null, lastError: null, lastOkAt: null, blocked: false }],
} satisfies import("../modules/notifications/messenger-services").MessengerOverview;

test("messenger operations errors stay visible without leaking private details", async (context) => {
  const render = mount(context);
  await render(h(MessengerSettings, { overview, onChange: () => assert.fail() }));
  reply({ error: "private" }, 503);
  await act(async () => button("Operations alerts").click());
  assert.ok(document.querySelector('[role="alert"]')?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  assert.equal(button("Operations alerts").disabled, false);
});

test("messenger connection keeps a failed draft, submits once and drops callbacks on unmount", async (context) => {
  const render = mount(context);
  let changes = 0;
  await render(h(MessengerSettings, { overview, onChange: () => { changes++; } }));
  await act(async () => button("Gotify").click());
  const form = document.querySelector("form");
  const field = document.querySelector('input[type="password"]');
  assert.ok(form && field instanceof HTMLInputElement);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "private");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
  reply({ error: "private" }, 400);
  await act(async () => { submit(); submit(); });
  assert.deepEqual(calls, ["connect"]);
  assert.equal(field.value, "private");
  assert.ok(document.querySelector('[role="alert"]')?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  const save = Promise.withResolvers<BrowserResponse>();
  replies.push(() => save.promise);
  await act(async () => submit());
  await render(null);
  await act(async () => save.resolve(win.Response.json(overview)));
  assert.equal(changes, 0);
});

test("sound history belongs to the active user even if the previous feed arrives late", async (context) => {
  const render = mount(context);
  patch(context, globalThis, "localStorage", win.localStorage);
  patch(context, window, "AudioContext", class { state = "running"; });
  setNotificationSoundLocal("soft");
  unlockAudio();
  const check = { current: () => {} };
  function Alerts({ id }: { id: string }) {
    useNotificationSoundAlerts(id, [{ id, read_at: null }], true, check);
    return null;
  }
  await render(h(Alerts, { id: "one" }));
  const feed = Promise.withResolvers<BrowserResponse>();
  replies.push(() => feed.promise);
  await act(async () => { check.current(); });
  await render(h(Alerts, { id: "two" }));
  const now = new Date().toISOString();
  await act(async () => feed.resolve(win.Response.json({ now, notifications: [{ id: "private", created_at: now, read_at: null }] })));
  assert.deepEqual(calls, ["/api/notifications"]);
  assert.equal(localStorage.getItem("flowplan:notifications-heard:two"), '["two"]');
});

test("a cancelled Telegram link cannot publish its delayed poll and polls never overlap", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const render = mount(context);
  let changes = 0;
  await render(h(MessengerSettings, { overview: { ...overview, targets: [] }, onChange: () => { changes++; } }));
  await act(async () => button("Telegram").click());
  reply({ url: "https://example.invalid", username: "bot", code: "private", expires: Date.now() + 15000 });
  await act(async () => button("Create a connection link").click());
  const poll = Promise.withResolvers<BrowserResponse>();
  replies.push(() => poll.promise);
  await act(async () => context.mock.timers.tick(6000));
  await act(async () => button("Cancel").click());
  await act(async () => poll.resolve(win.Response.json({ ...overview, targets: [{ service: "telegram", mode: "bot" }] })));
  assert.equal(changes, 0);
  assert.deepEqual(calls, ["link", "/api/messengers"]);
});

test("a failed webhook save leaves the draft available for one retry", async (context) => {
  const render = mount(context);
  reply({ webhooks: [hook] });
  await render(webhooks("one", hook.id));
  const form = document.querySelector("form");
  assert.ok(form);
  const submit = () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
  reply({ error: "private" }, 503);
  await act(async () => { submit(); submit(); });
  assert.equal(calls.filter((url) => url === "/api/webhooks/update").length, 1);
  assert.ok(document.querySelector('[role="alert"]')?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  assert.equal(document.querySelector<HTMLInputElement>("#webhook-url")?.value, hook.url);
  assert.equal(button("Save changes").disabled, false);
});

test("sound failures revert the local choice and show a safe save status", async (context) => {
  const render = mount(context);
  setNotificationSoundLocal("off");
  await render(h(NotificationSoundSettings, { save: async () => { throw new Error("private"); } }));
  await act(async () => button("Sound when ticking off tasks").click());
  assert.ok(document.querySelector(".save-state.error")?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
});

test("Telegram success releases the connection form and allows later settings changes", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const render = mount(context);
  const changes: boolean[] = [];
  await render(h(MessengerSettings, { overview: { ...overview, targets: [] }, onChange: (next) => { changes.push(next.preview); } }));
  await act(async () => button("Telegram").click());
  reply({ url: "https://example.invalid", username: "bot", code: "private", expires: Date.now() + 15000 });
  await act(async () => button("Create a connection link").click());
  const connected = { ...overview, targets: overview.targets.map((target) => ({ ...target, mode: "bot" as const })) };
  reply(connected);
  await act(async () => context.mock.timers.tick(3000));
  await render(h(MessengerSettings, { overview: connected, onChange: (next) => { changes.push(next.preview); } }));
  assert.equal(button("Include the text").disabled, false);
  reply({ ...connected, preview: true });
  await act(async () => button("Include the text").click());
  assert.deepEqual(changes, [false, true]);
});

test("blocked messenger targets cannot be enabled or tested and unknown error codes are private", async (context) => {
  const render = mount(context);
  const target = overview.targets[0];
  await render(h(MessengerSettings, {
    overview: { ...overview, admin: false, targets: [{ ...target, enabled: false, blocked: true }] },
    onChange: () => assert.fail(),
  }));
  assert.equal(button("Send test message").disabled, true);
  assert.doesNotMatch(document.body.textContent, /Operations alerts|Switch on again/);
  await render(h(MessengerSettings, {
    overview: { ...overview, targets: [{ ...target, lastError: "auth:private" }] }, onChange: () => assert.fail(),
  }));
  assert.doesNotMatch(document.body.textContent, /private/);
  assert.deepEqual(calls, []);
});

test("a webhook delivery and a draft update cannot overtake each other", async (context) => {
  const render = mount(context);
  reply({ webhooks: [hook] });
  await render(webhooks("one", hook.id));
  const form = document.querySelector("form");
  assert.ok(form);
  const delivery = Promise.withResolvers<BrowserResponse>();
  replies.push(() => delivery.promise);
  await act(async () => {
    button("Send test message").click();
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  assert.deepEqual(calls, ["/api/webhooks?workspace=one", "/api/webhooks/test"]);
  reply({ webhooks: [hook] });
  await act(async () => delivery.resolve(win.Response.json({ ok: true, status: 200 })));
  assert.equal(button("Save changes").disabled, false);
});

test("webhook creation preserves the one-time secret through a failed refresh and clears it on the next editor", async (context) => {
  const render = mount(context);
  const errors: string[] = [];
  const error = (message: string) => { errors.push(message); };
  reply({ webhooks: [] });
  await render(webhooks("one", "new", error));
  const form = document.querySelector("form");
  assert.ok(form);
  reply({ secret: "one-time-secret" });
  reply({ error: "private" }, 503);
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await render(webhooks("one", null, error));
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors.join("") + document.body.textContent, /private/);
  assert.match(document.body.textContent, /one-time-secret/);
  reply({ webhooks: [hook] });
  await act(async () => button("Try again").click());
  assert.match(document.body.textContent, /one-time-secret/);
  await render(webhooks("one", hook.id, error));
  await render(webhooks("one", null, error));
  assert.doesNotMatch(document.body.textContent, /one-time-secret/);
});

test("revoking a service closes its open messenger draft and restores the other controls", async (context) => {
  const render = mount(context);
  const onChange = () => assert.fail();
  await render(h(MessengerSettings, { overview, onChange }));
  await act(async () => button("Gotify").click());
  assert.ok(document.querySelector("form"));
  await render(h(MessengerSettings, { overview: { ...overview, services: ["telegram"] }, onChange }));
  assert.equal(document.querySelector("form") === null, true);
  assert.equal(button("Operations alerts").disabled, false);
  await render(h(MessengerSettings, { overview, onChange }));
  assert.equal(document.querySelector("form") === null, true);
  assert.deepEqual(calls, []);
});

test("a webhook refresh refused by the owner check clears addresses and credentials", async (context) => {
  const render = mount(context);
  const errors: string[] = [];
  reply({ webhooks: [hook] });
  await render(webhooks("one", hook.id, (message) => { errors.push(message); }));
  reply({ ok: true, status: 200 });
  reply({ error: "private" }, 403);
  await act(async () => button("Send test message").click());
  assert.equal(errors.length, 1);
  assert.doesNotMatch(document.body.textContent + errors.join(""), /private|receiver|example.invalid/);
  assert.equal(document.querySelector("form") === null, true);
  reply({ webhooks: [hook] });
  await act(async () => button("Try again").click());
  assert.ok(document.querySelector("form"));
});

test("leaving a webhook during deletion refreshes its workspace without redirecting", async (context) => {
  const render = mount(context);
  patch(context, window, "confirm", () => true);
  reply({ webhooks: [hook] });
  await render(webhooks("one", hook.id));
  const deletion = Promise.withResolvers<BrowserResponse>();
  replies.push(() => deletion.promise);
  const del = button("Delete webhook …");
  await act(async () => { del.click(); del.click(); });
  assert.deepEqual(calls, ["/api/webhooks?workspace=one", "webhook.delete"]);
  await render(webhooks("one", null));
  const hash = location.hash;
  reply({ webhooks: [] });
  await act(async () => deletion.resolve(win.Response.json({ ok: true })));
  assert.equal(location.hash, hash);
  assert.doesNotMatch(document.body.textContent, /receiver/);
  assert.match(document.body.textContent, /No webhooks yet/);
});

test("denying push permission never subscribes and one later click can retry", async (context) => {
  const render = mount(context);
  let asks = 0;
  const notifications = { async requestPermission() { return ++asks === 1 ? "denied" : "granted"; } };
  patch(context, window, "isSecureContext", true);
  patch(context, window, "PushManager", {});
  patch(context, window, "Notification", notifications);
  patch(context, globalThis, "Notification", notifications);
  patch(context, navigator, "serviceWorker", { async register() {}, ready: Promise.resolve({ pushManager: {
    async getSubscription() { return { toJSON: () => ({}) }; },
  } }) });
  reply({ publicKey: "AQID", subscribed: false });
  await render(h(PushSettings, { group: true }));
  const enable = button("Enable push");
  await act(async () => { enable.click(); enable.click(); });
  assert.equal(asks, 1);
  assert.deepEqual(calls, ["/api/push"]);
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /not allowed/);
  reply({});
  await act(async () => enable.click());
  assert.deepEqual(calls, ["/api/push", "subscribe"]);
  assert.equal(button("Disable push").disabled, false);
});

test("mark all waits for the older inbox page before changing read state", async (context) => {
  const render = mount(context);
  const item = { id: "one", body: "newest", created_at: "2026-01-02T01:00:00Z", read_at: null, thread_id: null, page_id: null, row_id: null };
  let writes = 0;
  await render(h(Inbox, {
    notifications: [item], more: true, unread: 2, clock: Date.parse(item.created_at), locale: "en", workspaces: [], members: [],
    act: async () => { writes++; return {}; }, onOpen: () => assert.fail(), onWorkspace: () => assert.fail(),
  }));
  const page = Promise.withResolvers<BrowserResponse>();
  replies.push(() => page.promise);
  await act(async () => button("Load older").click());
  await openHeadMenu();
  assert.equal(headItem("Mark all as read").getAttribute("aria-disabled"), "true");
  await act(async () => headItem("Mark all as read").click());
  assert.equal(writes, 0);
  await act(async () => page.resolve(win.Response.json({
    notifications: [{ ...item, id: "two", body: "older", created_at: "2026-01-01T01:00:00Z" }], more: false,
  })));
  await markAll();
  assert.equal(writes, 1);
  assert.equal(document.querySelectorAll('[aria-label="Mark as read"]').length, 1);
});
