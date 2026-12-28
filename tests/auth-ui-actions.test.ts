import assert from "node:assert/strict";
import { after, afterEach, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { ReactNode } from "react";

const calls: string[] = [];
const replies: Array<() => Promise<BrowserResponse>> = [];
const destinations: string[] = [];
const win = new Window({
  url: "https://auth.test/login",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const { pathname, origin } = new URL(request.url);
      assert.equal(origin, "https://auth.test");
      calls.push(pathname);
      const reply = replies.shift();
      assert.ok(reply, pathname);
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
win.location.assign = (url) => { destinations.push(String(url)); };
win.location.reload = () => { destinations.push("reload"); };
const clipboard = {
  writes: 0,
  async writeText() {
    this.writes++;
    if (this.writes === 1) throw new Error("private clipboard contents");
  },
};
const browser = {
  window: win, document: win.document, fetch: win.fetch.bind(win), location: win.location, history: win.history,
  localStorage: win.localStorage, sessionStorage: win.sessionStorage, FormData: win.FormData,
  navigator: { userAgent: win.navigator.userAgent, onLine: true, clipboard },
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, NodeFilter: win.NodeFilter,
  HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement, HTMLFormElement: win.HTMLFormElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, ShadowRoot: win.ShadowRoot,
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
afterEach(() => {
  calls.length = replies.length = destinations.length = clipboard.writes = 0;
  win.sessionStorage.clear();
  win.localStorage.clear();
  win.history.replaceState(null, "", "/login");
});

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { authAction, authMessage, AuthNotice } = await import("../modules/auth/ui/auth-action");
const { accountMessage } = await import("../modules/auth/ui/account-message");
const { ApiError } = await import("../modules/ui/ui/ui");
const { Toaster } = await import("../modules/ui/ui/toast");
const { default: Login } = await import("../modules/auth/ui/login");
const { default: LinkAccount } = await import("../modules/auth/ui/link-account");
const { default: AccountLink } = await import("../modules/auth/ui/account-link");
const { DemoStart } = await import("../modules/auth/ui/demo-start");
const { SetupRestore } = await import("../modules/auth/ui/setup-restore");
const { PasskeysRow, ProfileNameRow } = await import("../modules/auth/ui/account-security");
const { SignInMethods } = await import("../modules/auth/ui/sign-in-methods");
const { SsoMappings } = await import("../modules/auth/ui/sso-mappings");
const { IntegrationSettings } = await import("../modules/auth/ui/integration-settings");
const { TwoFactorSettings, TwoFactorRequired } = await import("../modules/auth/ui/two-factor");
const { MySessions } = await import("../modules/auth/ui/my-sessions");
const { loadIdentity } = await import("../modules/auth/ui/e2ee-store");
const { startActivityPing } = await import("../modules/auth/ui/activity-share");

function answer<T extends object>(body: T, status = 200) {
  replies.push(async () => win.Response.json(body, { status }));
}
async function mount(t: TestContext, children: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children })));
  return host;
}
function button(label: string) {
  const item = Array.from(document.querySelectorAll("button")).find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label);
  assert.ok(item, label);
  return item;
}
async function submit(selector: string) {
  const form = document.querySelector<HTMLFormElement>(selector);
  assert.ok(form, selector);
  await act(async () => {
    assert.equal(form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })), false);
  });
}
async function fill(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  assert.ok(input, selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

test("auth actions start in the gesture and only display local notices or safe refusals", async () => {
  const errors: string[] = [];
  const pending = Promise.withResolvers<void>();
  let started = false;
  const run = authAction(() => {
    started = true;
    return pending.promise;
  }, (message) => errors.push(message));
  assert.equal(run(), undefined);
  assert.ok(started);
  pending.reject(null);
  await Promise.resolve();
  assert.deepEqual(errors, ["Request failed"]);
  const failNow = authAction(() => { throw new Error("private"); }, (message) => errors.push(message));
  assert.equal(failNow(), undefined);
  assert.deepEqual(errors, ["Request failed", "Request failed"]);
  assert.equal(authMessage(new AuthNotice("The passphrase is wrong.")), "The passphrase is wrong.");
  assert.equal(accountMessage(new ApiError("Use another name.", 409)), "Use another name.");
  for (const cause of [
    null, undefined, "private", { message: "private" }, new Error("private"),
    new ApiError("private diagnostic", 500), new ApiError("private gateway", 403, true),
    new ApiError("Bearer private", 401), new ApiError("private@example.test", 409),
    new ApiError("/reset?token=private", 400), new ApiError("Use private", 400, false, { token: "private" }),
  ]) assert.equal(accountMessage(cause), "Request failed");
});

test("a refused sign-in can retry into the second factor without exposing the rejection or navigating", async (t) => {
  const host = await mount(t, h(Login, { localLogin: true }));
  replies.push(async () => { throw null; });
  await submit(".login-password form");
  assert.match(host.textContent, /Request failed/);
  assert.equal(button("Sign in").disabled, false);
  answer({ twoFactor: true });
  await submit(".login-password form");
  assert.ok(host.querySelector('input[name="code"]'));
  answer({ error: "Code rejected." }, 400);
  await submit("form.login-form");
  assert.match(host.textContent, /Code rejected/);
  assert.deepEqual(calls, ["/api/auth/password", "/api/auth/password", "/api/auth/totp-login"]);
  assert.deepEqual(destinations, []);
});

test("only a dormant response offers reactivation and its request stays out of the message", async (t) => {
  const host = await mount(t, h(Login, { localLogin: true }));
  answer({ error: "private", dormant: "request", request: "private" }, 500);
  await submit(".login-password form");
  assert.equal(host.querySelector(".login-request"), null);
  answer({ error: "Sent to a•••@example.test", dormant: "mail" }, 403);
  await submit(".login-password form");
  assert.match(host.textContent, /Sent to a•••@example.test/);
  assert.equal(host.querySelector(".login-request"), null);
  answer({ error: "Account dormant.", dormant: "request", request: "private" }, 403);
  await submit(".login-password form");
  assert.match(host.textContent, /Account dormant/);
  assert.doesNotMatch(host.textContent, /private/);
  answer({ ok: true });
  await act(async () => button("Request reactivation").click());
  assert.equal(host.querySelector(".login-request"), null);
  assert.equal(calls.at(-1), "/api/auth/reactivation-request");
  assert.deepEqual(destinations, []);
});

test("desktop sign-in returns directly to its challenge", async (t) => {
  const challenge = "a".repeat(43);
  win.history.replaceState(null, "", "/login?desktop=" + challenge);
  await mount(t, h(Login, { localLogin: true }));
  answer({ ok: true });
  await submit(".login-password form");
  assert.deepEqual(destinations, ["/api/auth/desktop?challenge=" + challenge]);
});

test("link cancellation still leaves after a rejected POST and never submits the form", async (t) => {
  await mount(t, h(LinkAccount, { info: { email: "user@example.test", password: true, passkey: false, ldap: false, secondFactor: false, separate: true } }));
  replies.push(async () => { throw new Error("private"); });
  await act(async () => button("Cancel").click());
  assert.deepEqual(calls, ["/api/auth/link-cancel"]);
  assert.deepEqual(destinations, ["/login"]);
});

test("reactivation is explicit, stays retryable and never echoes a server diagnostic", async (t) => {
  const host = await mount(t, h(AccountLink, { token: "synthetic", keep: false }));
  assert.deepEqual(calls, []);
  answer({ error: "Cannot accept synthetic" }, 400);
  await act(async () => button("Reactivate account").click());
  assert.equal(host.querySelector('[role="alert"]')?.textContent, "Request failed");
  answer({ error: "private diagnostic" }, 500);
  await act(async () => button("Reactivate account").click());
  assert.doesNotMatch(host.textContent, /private/);
  assert.equal(button("Reactivate account").disabled, false);
  answer({ ok: true });
  await act(async () => button("Reactivate account").click());
  assert.match(host.textContent, /active again/);
  assert.deepEqual(calls, ["/api/auth/reactivate", "/api/auth/reactivate", "/api/auth/reactivate"]);
});

test("demo failure enables a single retry and only success redirects", async (t) => {
  replies.push(async () => { throw new Error("private"); });
  const host = await mount(t, h(DemoStart));
  assert.equal(host.querySelector('[role="alert"]')?.textContent, "The demo could not start.");
  assert.deepEqual(destinations, []);
  answer({ ok: true });
  await act(async () => button("Start the demo").click());
  assert.deepEqual(calls, ["/api/auth/trial", "/api/auth/trial"]);
  assert.deepEqual(destinations, ["/"]);
});

test("Enter saves a changed profile name and handles a rejected refresh without leaking its details", async (t) => {
  let refreshes = 0;
  const host = await mount(t, h(ProfileNameRow, { name: "Ada", onRenamed: async () => {
    refreshes++;
    if (refreshes === 1) throw null;
  } }));
  const input = await fill("#profile-name", "Mia");
  const press = async (key: string) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key });
    await act(async () => { input.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  assert.equal(await press("Tab"), false);
  assert.deepEqual(calls, []);
  answer({ ok: true });
  assert.equal(await press("Enter"), true);
  assert.equal(host.querySelector(".save-state.error")?.textContent, "Request failed");
  answer({ ok: true });
  await press("Enter");
  assert.ok(host.querySelector(".save-state.saved"));
  assert.equal(refreshes, 2);
});

test("SSO mapping failures retain input, display no private details and allow a retry", async (t) => {
  let attempts = 0;
  const host = await mount(t, h(SsoMappings, {
    groups: [], workspaceId: "one", mappings: [{ id: "map", workspace_id: "one", sso_group: "Red", role: "editor", group_id: null }],
    onDelete: async () => { throw new Error("private"); },
    onAdd: async () => {
      attempts++;
      if (attempts === 1) throw null;
      return true;
    },
  }));
  await act(async () => button("Remove the mapping for Red").click());
  assert.equal(host.querySelector('[role="alert"]')?.textContent, "Request failed");
  const input = await fill("#sso-map-group", "Blue");
  await submit(".sso-mapping-form");
  assert.equal(input.value, "Blue");
  await submit(".sso-mapping-form");
  assert.equal(input.value, "");
  assert.equal(host.querySelector('[role="alert"]'), null);
  assert.deepEqual(calls, []);
});

test("a failed refresh after changing sign-in methods closes the confirmation and reports the refresh failure", async (t) => {
  const methods = { local: true, password: true, identities: 1, list: [], confirm: { recentOk: true } };
  answer(methods);
  const host = await mount(t, h(SignInMethods, { onChanged: async () => { throw new Error("private"); } }));
  await act(async () => button("Remove password …").click());
  answer({ ...methods, password: false });
  await submit(".step-up-form");
  assert.equal(document.querySelector(".step-up-form"), null);
  assert.equal(host.querySelector(".sign-in-note")?.textContent, "Request failed");
  assert.ok(button("Set password …"));
  assert.deepEqual(calls, ["/api/auth/sign-in-methods", "/api/auth/password-remove"]);
});

test("MCP copy reports a clipboard rejection without including the configuration and starts in the click", async (t) => {
  const errors: string[] = [];
  answer([]);
  const host = await mount(t, [h(IntegrationSettings, { key: "settings", onError: (message) => errors.push(message) }), h(Toaster, { key: "toast" })]);
  await act(async () => {
    button("Copy configuration").click();
    assert.equal(clipboard.writes, 1);
  });
  assert.equal(document.querySelector(".toast-message")?.textContent, "Copying did not work – the text is selected, copy it yourself.");
  assert.equal(document.getSelection()?.toString(), host.querySelector(".mcp-config")?.textContent);
  await act(async () => button("Copy").click());
  assert.equal(clipboard.writes, 2);
  assert.ok(button("Copied"));
  assert.deepEqual(errors, []);
});

test("two-factor recovery codes stay visible for manual copy after rejection and only report success on retry", async (t) => {
  answer({ status: { enabled: false } });
  const host = await mount(t, h(TwoFactorSettings));
  answer({ secret: "synthetic" });
  await act(async () => button("Set up an authenticator app").click());
  answer({ status: { enabled: true }, recoveryCodes: ["sample"] });
  await submit(".totp-setup");
  await act(async () => button("Copy").click());
  assert.match(host.textContent, /Please copy the codes by hand/);
  assert.doesNotMatch(host.textContent, /Copied|private/);
  assert.equal(host.querySelector(".recovery-code-list")?.textContent, "sample");
  await act(async () => button("Copy").click());
  assert.ok(button("Copied"));
  assert.doesNotMatch(host.textContent, /Please copy the codes by hand/);
});

test("two-factor sign-out removes account data and retains unrelated tab data before redirect", async (t) => {
  answer({ status: { enabled: false } });
  await mount(t, h(TwoFactorRequired, { name: "Ada" }));
  sessionStorage.setItem("flowplan-ask:one", "synthetic");
  sessionStorage.setItem("preference", "dark");
  answer({ redirect: "/portal" });
  await act(async () => button("Sign out").click());
  assert.equal(sessionStorage.getItem("flowplan-ask:one"), null);
  assert.equal(sessionStorage.getItem("preference"), "dark");
  assert.deepEqual(destinations, ["/portal"]);
});

test("ending another session refreshes the list without clearing this tab", async (t) => {
  const errors: string[] = [];
  const current = { id: "one", current: true, browser: "Here" };
  answer({ sessions: [current, { id: "two", current: false, browser: "There" }] });
  const host = await mount(t, h(MySessions, { onError: (message) => errors.push(message) }));
  sessionStorage.setItem("flowplan-ask:one", "synthetic");
  answer({ ended: 1, current: false });
  answer({ sessions: [current] });
  await act(async () => button("Sign out There").click());
  assert.equal(sessionStorage.getItem("flowplan-ask:one"), "synthetic");
  assert.equal(host.querySelectorAll("li").length, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(destinations, []);
  answer({ ended: 1, current: true });
  await act(async () => button("Sign out on this device").click());
  assert.equal(sessionStorage.getItem("flowplan-ask:one"), null);
  assert.deepEqual(destinations, ["reload"]);
});

test("a late identity response cannot replace the next account's identity", async () => {
  const pending = Promise.withResolvers<BrowserResponse>();
  replies.push(() => pending.promise);
  answer({ identity: null });
  const first = loadIdentity("first");
  assert.equal(await loadIdentity("second"), null);
  pending.resolve(win.Response.json({ identity: { version: 1 } }));
  assert.equal(await first, undefined);
  assert.equal(await loadIdentity("second"), null);
  assert.deepEqual(calls, ["/api/e2ee/identity", "/api/e2ee/identity"]);
});

test("a failed activity request keeps polling until a 401 stops it", async () => {
  const timers = new Set<() => void>();
  let ended = 0, sent = 0;
  const ping = startActivityPing("user", "workspace", {
    tab: "tab", scope: {}, now: () => 0, visible: () => true,
    ping: async () => {
      sent++;
      if (sent === 1) throw null;
      return 401;
    },
    ended: () => { ended++; },
    setTimeout: (fn) => { timers.add(fn); return fn; },
    clearTimeout: (timer) => { for (const fn of timers) if (fn === timer) timers.delete(fn); },
  });
  const tick = async () => {
    const next = timers.values().next().value;
    assert.ok(next);
    timers.delete(next);
    next();
    await Promise.resolve();
  };
  await tick();
  await tick();
  assert.equal(ended, 0);
  await tick();
  assert.equal(ended, 1);
  assert.equal(timers.size, 0);
  ping.stop();
});

test("a cancelled app passkey does not claim success and failed refreshes never expose private errors", async (t) => {
  let result = "cancelled";
  const app = {
    addPasskey() {
      win.dispatchEvent(new win.CustomEvent("flowplan:passkey", { detail: { status: result } }));
    },
  };
  Object.assign(win, { FlowplanApp: app });
  t.after(() => { Reflect.deleteProperty(win, "FlowplanApp"); });
  answer({ passkeys: [] });
  const host = await mount(t, h(PasskeysRow));
  const add = async () => {
    answer({ url: "https://auth.test/passkey-add" });
    replies.push(async () => { throw new Error("private"); });
    await act(async () => button("Add a passkey").click());
  };
  await add();
  assert.equal(host.querySelector('[role="alert"]'), null);
  assert.doesNotMatch(host.textContent, /Passkey added/);
  result = "added";
  await add();
  assert.equal(host.querySelector('[role="alert"]')?.textContent, "Request failed");
  assert.equal(button("Add a passkey").disabled, false);
  assert.doesNotMatch(host.textContent, /private/);
  answer({ url: "https://auth.test/passkey-add" });
  answer({ passkeys: [{ id: "one", name: "Sample", created_at: 1, last_used_at: null }] });
  await act(async () => button("Add a passkey").click());
  assert.match(host.textContent, /Passkey added/);
  assert.equal(host.querySelector('[role="alert"]'), null);
});

test("a failed restore keeps the form usable and only a server key request focuses the key input", async (t) => {
  const host = await mount(t, h(SetupRestore, { onCancel: assert.fail }));
  await act(async () => button("S3").click());
  const key = host.querySelector<HTMLInputElement>('[placeholder="FLOWPLAN_ENCRYPTION_KEY"]');
  assert.ok(key);
  replies.push(async () => { throw null; });
  await submit(".setup-restore-form");
  assert.equal(key.disabled, false);
  assert.notEqual(document.activeElement, key);
  await fill('[name="secretAccessKey"]', "synthetic");
  answer({ error: "Rejected synthetic" }, 400);
  await submit(".setup-restore-form");
  assert.equal(host.querySelector('[role="alert"]')?.textContent, "Request failed");
  answer({ error: "Key required.", needsKey: true }, 400);
  await submit(".setup-restore-form");
  assert.equal(host.querySelector('[role="alert"]')?.textContent, "Key required.");
  assert.equal(document.activeElement, key);
  assert.deepEqual(calls, ["/api/setup/restore", "/api/setup/restore", "/api/setup/restore"]);
  assert.deepEqual(destinations, []);
});
