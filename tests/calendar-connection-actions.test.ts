import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";

let respond: (url: URL) => Promise<BrowserResponse>;
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    beforeAsyncRequest: ({ request }) => respond(new URL(request.url)),
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
  localStorage: win.localStorage, sessionStorage: win.sessionStorage,
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, DOMRect: win.DOMRect,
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
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CalendarWizard } = await import("../modules/calendar/ui/calendar-wizard");
const { CalendarSubscribe } = await import("../modules/calendar/ui/calendar-subscribe");
const { CalendarSyncModal } = await import("../modules/calendar/ui/calendar-sync-dialog");
const { CalendarConnections } = await import("../modules/calendar/ui/calendar-connections");
const { CalDavProfile } = await import("../modules/calendar/ui/caldav-profile");
const { CALENDAR_CHANGED_EVENT } = await import("../modules/calendar/ui/calendar-wizard-event");
hooks.deregister();

async function mount(t: TestContext, component: React.ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(component));
  return (next: React.ReactNode) => act(async () => root.render(next));
}

function button(text: string) {
  const found = Array.from(document.querySelectorAll("button")).find((node) => node.textContent.trim() === text);
  assert.ok(found, text);
  return found;
}

const connections = ["Work", "Home"].map((account) => ({ id: account, account, provider: "caldav" }));
const status = { providers: [], connections, mappings: [] };

test("a failed sync reports a safe error and waits for the latest status before allowing retry", async (t) => {
  const late = Promise.withResolvers<BrowserResponse>();
  const errors: string[] = [];
  let reads = 0;
  respond = async (url) => {
    if (url.pathname === "/api/calendar-sync/run") return Promise.reject({ message: "private address" });
    assert.equal(url.pathname, "/api/calendar-sync/status");
    if (++reads === 2) return late.promise;
    return win.Response.json({ ...status, mappings: [{ id: "m", connectionId: "Work", calendarId: "id", pageTitle: reads === 1 ? "Before" : "After" }] });
  };
  await mount(t, h(CalendarConnections, { onError: (message) => errors.push(message) }));
  // "Sync now" sits in the account's ⋯ menu; while the status reloads the menu is locked.
  const menu = () => Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]'))
    .find((node) => node.closest("li")?.textContent.includes("Work"));
  await act(async () => menu()?.click());
  const sync = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((node) => node.textContent.trim() === "Sync now");
  assert.ok(sync, "Sync now");
  await act(async () => sync.click());
  assert.deepEqual(errors, ["That did not work. Try again."]);
  assert.equal(reads, 2);
  assert.equal(menu()?.disabled, true);
  await act(async () => { window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT)); });
  assert.equal(menu()?.disabled, false);
  await act(async () => late.resolve(win.Response.json(status)));
  assert.match(document.body.textContent, /After/);
});

test("switching accounts discards late calendars and blocks mapping on a failed read", async (t) => {
  const late = Promise.withResolvers<BrowserResponse>();
  let first = true;
  respond = async (url) => {
    if (url.pathname === "/api/calendar-sync/status") return win.Response.json(status);
    if (url.searchParams.get("connection") === "Home") return win.Response.json({ calendars: [{ id: "home", name: "Personal" }] });
    if (!first) return Promise.reject(null);
    first = false;
    return late.promise;
  };
  await mount(t, h(CalendarSyncModal, {
    pageId: "page", open: true, onClose: assert.fail,
    fields: [{ id: "date", name: "Date", type: "date" }],
    views: [{ id: "view", name: "Plan", type: "calendar", filters: [], sorts: [] }],
  }));
  const account = document.querySelector<HTMLSelectElement>('select[aria-label="Account"]');
  assert.ok(account);
  const choose = (id: string) => act(async () => {
    account.value = id;
    account.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await choose("Home");
  await act(async () => late.resolve(win.Response.json({ calendars: [{ id: "old", name: "Stale" }] })));
  assert.equal(document.querySelector<HTMLSelectElement>('select[aria-label="Calendar"]')?.value, "home");
  assert.equal(button("Connect").disabled, false);
  await choose("Work");
  assert.equal(button("Connect").disabled, true);
  assert.match(document.body.textContent, /That did not work/);
});

test("subscription failures stay visible and CalDAV copy refusal selects the credential only in its own view", async (t) => {
  let attempts = 0;
  respond = async (url) => {
    if (url.pathname === "/api/calendar-feed") return Promise.reject(null);
    if (++attempts === 1) return Promise.reject({ message: "private server" });
    return win.Response.json({ server: "server", username: "name", password: "secret", calendar: "address" });
  };
  const render = await mount(t, h(CalendarSubscribe, { pageId: "page", viewId: "one" }));
  await act(async () => button("Subscribe").click());
  assert.equal(document.querySelector('[role="status"]')?.textContent, "That did not work. Try again.");
  await act(async () => button("Set up access").click());
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That did not work. Try again.");
  await act(async () => button("Set up access").click());
  const password = Array.from(document.querySelectorAll("input")).find((input) => input.value === "secret");
  assert.ok(password);
  await act(async () => password.parentElement?.querySelector("button")?.click());
  assert.match(document.body.textContent, /Copying did not work/);
  assert.equal(document.activeElement, password);
  assert.equal(password.selectionStart, 0);
  assert.equal(password.selectionEnd, password.value.length);
  await render(h(CalendarSubscribe, { pageId: "page", viewId: "two" }));
  assert.equal(password.isConnected, false);
  assert.equal(button("Set up access").disabled, false);
});

test("a rejected profile download keeps the chosen calendar and releases the button", async (t) => {
  const errors: string[] = [];
  let reads = 0;
  respond = async () => {
    if (reads++) return Promise.reject(null);
    return win.Response.json({ calendars: [{ pageId: "page", viewId: "one", page: "Plan", view: "Week", workspace: "Work", syncing: true }] });
  };
  await mount(t, h(CalDavProfile, { onError: (message) => errors.push(message) }));
  await act(async () => button("Download profile").click());
  assert.deepEqual(errors, ["That did not work. Try again."]);
  assert.equal(button("Download profile").disabled, false);
  assert.equal(document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked, true);
});

test("a late feed read keeps a new link visible and an old view's new link never appears in another view", async (t) => {
  const feed = Promise.withResolvers<BrowserResponse>();
  const link = Promise.withResolvers<BrowserResponse>();
  let reads = 0;
  let writes = 0;
  respond = async (url) => {
    if (url.pathname === "/api/calendar-feed") {
      if (reads++ === 0) return feed.promise;
      return win.Response.json({ active: false });
    }
    if (writes++ === 0) return win.Response.json({ url: "https://flowplan.test/token" });
    return link.promise;
  };
  const render = await mount(t, h(CalendarSubscribe, { pageId: "page", viewId: "one" }));
  await act(async () => button("Subscribe").click());
  await act(async () => button("Create link").click());
  await act(async () => feed.resolve(win.Response.json({ active: false })));
  assert.equal(document.querySelector<HTMLInputElement>('input[aria-label="Subscription link"]')?.value, "https://flowplan.test/token");
  await render(h(CalendarSubscribe, { pageId: "page", viewId: "two" }));
  await act(async () => button("Create link").click());
  await render(h(CalendarSubscribe, { pageId: "page", viewId: "three" }));
  await act(async () => link.resolve(win.Response.json({ url: "https://flowplan.test/old-token" })));
  assert.equal(document.querySelector('input[aria-label="Subscription link"]'), null);
  assert.equal(button("Create link").disabled, false);
});

test("the wizard keeps the chosen account's calendar when the previous list finishes late", async (t) => {
  const late = Promise.withResolvers<BrowserResponse>();
  const reads: string[] = [];
  respond = async (url) => {
    if (url.pathname === "/api/calendar-sync/status") return win.Response.json(status);
    const account = url.searchParams.get("connection");
    assert.ok(account);
    reads.push(account);
    if (account === "Work") return late.promise;
    return win.Response.json({ calendars: [{ id: "personal", name: "Personal" }] });
  };
  await mount(t, h(CalendarWizard, {
    journals: [], databases: [{ id: "page", title: "Tasks" }], spaces: [], demo: false,
    initial: { pageId: "page", viewId: "view" }, onClose: assert.fail,
  }));
  const home = document.querySelector<HTMLInputElement>('input[value="account:Home"]');
  assert.ok(home);
  await act(async () => home.click());
  assert.deepEqual(reads, ["Work", "Home"]);
  await act(async () => late.resolve(win.Response.json({ calendars: [{ id: "stale", name: "Stale" }] })));
  await act(async () => button("Next").click());
  assert.equal(document.querySelector("select")?.value, "personal");
  assert.doesNotMatch(document.body.textContent, /Stale/);
});
