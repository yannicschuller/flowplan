import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { ReactNode } from "react";
import type { Workspace } from "../modules/shared/types";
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

// Style sheets (e.g. the date picker's, through calendar-grid) load as empty modules.
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { ApiError } = await import("../modules/ui/ui/ui");
const { notificationDefaults } = await import("../modules/platform/notification-kinds");
const { NotificationSettings } = await import("../modules/notifications/ui/notification-settings");
const { WeeklyDigestSettings } = await import("../modules/notifications/ui/weekly-digest-settings");
const { default: Reminder } = await import("../modules/notifications/ui/page-reminder");
styles.deregister();

function mount(context: TestContext) {
  const container = win.document.createElement("div");
  win.document.body.append(container);
  const host = document.body.lastElementChild;
  assert.ok(host);
  const root = createRoot(host);
  context.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  return (children: ReactNode) => act(async () => root.render(h(LocaleProvider, { locale: "en", children })));
}

function button(selector: string) {
  const element = document.querySelector(selector);
  assert.ok(element instanceof HTMLButtonElement, selector);
  return element;
}

test("reset waits for the switch, reports a private failure safely and remains retryable", async (context) => {
  const render = mount(context);
  const first = Promise.withResolvers<void>();
  const order: string[] = [];
  const view = () => h(NotificationSettings, {
    prefs: { ...notificationDefaults, share: { ...notificationDefaults.share, push: !notificationDefaults.share.push } },
    onChange: async () => { order.push("switch"); await first.promise; },
    onReset: async () => { order.push("reset"); throw new Error("private"); },
  });
  await render(view());
  await act(async () => button("#kind-mention [role=switch]").click());
  await render(view());
  const reset = Array.from(document.querySelectorAll("button")).find((item) => item.textContent.includes("Reset to defaults"));
  assert.ok(reset);
  await act(async () => reset.click());
  assert.deepEqual(order, ["switch"]);
  await act(async () => first.resolve());
  assert.deepEqual(order, ["switch", "reset"]);
  assert.ok(document.querySelector(".save-state.error")?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  assert.match(document.body.textContent, /Reset to defaults/);
});

test("digest serializes clicks across refreshes and keeps public refusals", async (context) => {
  const render = mount(context);
  const first = Promise.withResolvers<void>();
  const sent: boolean[] = [];
  const view = () => h(WeeklyDigestSettings, {
    prefs: { enabled: false, aiSummary: false, timeZone: "UTC" }, ai: null, mail: true,
    save: async (body) => {
      sent.push(Boolean(body.enabled));
      if (sent.length === 1) return first.promise;
      throw new ApiError("Public refusal", 400);
    },
  });
  await render(view());
  await act(async () => button("[role=switch]").click());
  await render(view());
  await act(async () => button("[role=switch]").click());
  assert.deepEqual(sent, [true]);
  await act(async () => first.reject(null));
  assert.deepEqual(sent, [true, false]);
  assert.match(document.body.textContent, /Public refusal/);
});

test("an old reminder save cannot close a replacement draft", async (context) => {
  const render = mount(context);
  const pending = Promise.withResolvers<BrowserResponse>();
  const list = async () => win.Response.json({ reminders: [] });
  replies.push(list, () => pending.promise, list);
  let closed = false;
  const view = (pageId: string) => h(Reminder, {
    target: { pageId, rowId: null, title: pageId, note: pageId },
    onClose: () => { closed = true; },
  });
  await render(view("first"));
  await act(async () => button(".modal-actions .primary").click());
  assert.equal(button(".modal-actions .primary").disabled, true);
  await render(view("second"));
  replies.push(list);
  await act(async () => pending.resolve(win.Response.json({})));
  assert.equal(closed, false);
  assert.equal(document.querySelector<HTMLInputElement>("input[type=text]")?.value, "second");
  assert.ok(calls.includes("pageReminder.set"));
});

test("a queued threshold cannot hide a rejected channel change", async (context) => {
  const render = mount(context);
  const first = Promise.withResolvers<void>();
  const order: string[] = [];
  await render(h(NotificationSettings, {
    prefs: notificationDefaults, admin: true,
    onChange: async () => { order.push("switch"); await first.promise; },
    onThreshold: async (value) => { order.push(value); },
  }));
  await act(async () => button("#kind-mention [role=switch]").click());
  const radio = document.querySelector<HTMLInputElement>("#kind-incident label:last-child input");
  assert.ok(radio);
  await act(async () => radio.click());
  assert.deepEqual(order, ["switch"]);
  await act(async () => first.reject(new Error("private")));
  assert.deepEqual(order, ["switch", "critical"]);
  assert.ok(document.querySelector(".save-state.error")?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
});

test("reminder list, deletion and save failures preserve the draft and hide private details", async (context) => {
  const render = mount(context);
  const refuse = async () => win.Response.json({ error: "Public refusal" }, { status: 400 });
  const fail = async () => { throw new Error("private"); };
  replies.push(fail);
  const view = (pageId: string) => h(Reminder, {
    target: { pageId, rowId: null, title: pageId, note: "draft" },
    onClose: () => assert.fail("unexpected close"),
  });
  await render(view("failed"));
  assert.ok(document.querySelector("[role=alert]")?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  replies.push(async () => win.Response.json({ reminders: [{ id: "r", at: "2030-01-01T09:00:00Z", note: "existing" }] }), refuse, fail);
  await render(view("loaded"));
  await act(async () => button("li .icon-button").click());
  assert.match(document.body.textContent, /Public refusal/);
  assert.match(document.body.textContent, /existing/);
  await act(async () => button(".modal-actions .primary").click());
  assert.ok(document.querySelector("[role=alert]")?.textContent);
  assert.doesNotMatch(document.body.textContent, /private/);
  assert.equal(button(".modal-actions .primary").disabled, false);
  assert.equal(document.querySelector<HTMLInputElement>("input[type=text]")?.value, "draft");
});

test("acknowledged switches and thresholds survive stale props until refresh, then follow external changes", async (context) => {
  const render = mount(context);
  let refuse = false;
  const save = async () => { if (refuse) throw new ApiError("Public refusal", 400); };
  const view = (push: boolean, threshold: "critical" | "all") => h(NotificationSettings, {
    prefs: { ...notificationDefaults, mention: { ...notificationDefaults.mention, push } },
    admin: true, threshold, onChange: save, onThreshold: save,
  });
  const push = () => button("#kind-mention label:nth-of-type(2) [role=switch]");
  const critical = () => {
    const radio = document.querySelector<HTMLInputElement>("#kind-incident label:last-child input");
    assert.ok(radio);
    return radio;
  };
  await render(view(true, "all"));
  await act(async () => push().click());
  await act(async () => critical().click());
  await render(view(true, "all"));
  assert.deepEqual([push().getAttribute("aria-checked"), critical().checked], ["false", true]);
  assert.ok(document.querySelector(".save-state.saved"));
  refuse = true;
  await act(async () => push().click());
  const all = document.querySelector<HTMLInputElement>("#kind-incident label:first-child input");
  assert.ok(all);
  await act(async () => all.click());
  assert.match(document.body.textContent, /Public refusal/);
  assert.deepEqual([push().getAttribute("aria-checked"), critical().checked], ["false", true]);
  await render(view(false, "critical"));
  await render(view(true, "all"));
  assert.deepEqual([push().getAttribute("aria-checked"), critical().checked], ["true", false]);
});

test("the first fresh bootstrap wins when another device reverses saved notifications before refresh", async (context) => {
  const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
  const { UserSettingsProvider } = await import("../modules/settings/ui/user-context");
  const { default: NotificationsSection } = await import("../modules/settings/ui/user/notifications");
  const render = mount(context);
  const workspace: Workspace = { id: "garden", role: "editor", name: "Garden", icon: "" };
  const errors: string[] = [];
  const writes: object[] = [];
  let refreshes = 0;
  const refresh = async () => {
    if (++refreshes === 1) throw new Error("private refresh error");
  };
  const view = (notificationPrefs: typeof notificationDefaults) => h(QueryBoundary, {
    children: h(UserSettingsProvider, {
      boot: {
        user: { id: "ada", name: "Ada", email: "ada@example.test", disabled: 0, created_at: "2026-01-01", groups: [], isAdmin: true },
        workspace, workspaces: [workspace], spaces: [], pages: [], favorites: [], members: [], notifications: [],
        notificationPrefs, incidentThreshold: "all",
      },
      mutate: async (body, options?: { refresh?: boolean }) => {
        writes.push(body);
        if (options?.refresh !== false) await refresh();
      },
      onRefresh: refresh, onWorkspaceExit: () => {}, onError: (message) => errors.push(message),
      theme: "system", setTheme: () => {}, describePlace: () => ({ title: "" }), children: h(NotificationsSection),
    }),
  });
  const push = () => button("#kind-mention label:nth-of-type(2) [role=switch]");
  await render(view(notificationDefaults));
  const radio = document.querySelector<HTMLInputElement>("#kind-incident label:last-child input");
  assert.ok(radio);
  await act(async () => push().click());
  assert.equal(push().getAttribute("aria-checked"), "false");
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /private/);
  await act(async () => radio.click());
  await render(view(notificationDefaults));
  assert.deepEqual([push().getAttribute("aria-checked"), radio.checked], ["false", true]);
  await render(view(structuredClone(notificationDefaults)));
  assert.deepEqual([push().getAttribute("aria-checked"), radio.checked], ["true", false]);
  assert.equal(refreshes, 2);
  assert.deepEqual(writes, [
    { action: "notification.prefs", kind: "mention", push: false },
    { action: "notification.prefs", kind: "incident", threshold: "critical" },
  ]);
});

test("a refresh during reset retires that reset and keeps a later queued edit until its own snapshot", async (context) => {
  const render = mount(context);
  const pending = Promise.withResolvers<void>();
  const order: string[] = [];
  const initial = { ...notificationDefaults, mention: { ...notificationDefaults.mention, push: false } };
  const view = (prefs: typeof notificationDefaults) => h(NotificationSettings, {
    prefs,
    refresh: {
      snapshot: prefs,
      reload: async () => {
        order.push("refresh");
        if (order.length === 2) await pending.promise;
      },
    },
    onReset: async () => { order.push("reset"); },
    onChange: async (kind, change) => {
      order.push(kind);
      assert.deepEqual(change, { email: false });
    },
  });
  const push = () => button("#kind-mention label:nth-of-type(2) [role=switch]");
  const email = () => button("#kind-mention label:nth-of-type(3) [role=switch]");
  await render(view(initial));
  const reset = Array.from(document.querySelectorAll("button")).find((item) => item.textContent.includes("Reset to defaults"));
  assert.ok(reset);
  await act(async () => reset.click());
  await act(async () => email().click());
  const refreshed = structuredClone(initial);
  await render(view(refreshed));
  assert.deepEqual(order, ["reset", "refresh"]);
  assert.equal(email().getAttribute("aria-checked"), "false");
  await act(async () => pending.resolve());
  assert.deepEqual(order, ["reset", "refresh", "mention", "refresh"]);
  await render(view(refreshed));
  assert.deepEqual([push().getAttribute("aria-checked"), email().getAttribute("aria-checked")], ["false", "false"]);
  await render(view(structuredClone(refreshed)));
  assert.equal(email().getAttribute("aria-checked"), "true");
});
