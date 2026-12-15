import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";

const requests: string[] = [];
type DirectoryRead = (params: URLSearchParams) => Promise<BrowserResponse>;
let directoryRead: DirectoryRead | undefined;
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const route = new URL(request.url).pathname;
      requests.push(route);
      switch (route) {
        case "/api/contacts":
          if (directoryRead) return directoryRead(new URL(request.url).searchParams);
          if (requests.length === 1) return Promise.reject({ message: "private vCard" });
          return window.Response.json({ error: "Select a contact." }, { status: 400 });
        case "/api/calendar-sync/status":
          return window.Response.json({ providers: [], connections: [{ id: "account", provider: "caldav", account: "Work" }], mappings: [] });
        case "/api/calendar-sync/ics-test":
          if (requests.filter((entry) => entry === route).length === 1) return Promise.reject(null);
          return window.Response.json({ url: "https://calendar.test/private.ics", events: 3 });
        case "/api/calendar-sync/calendars":
          return window.Response.json({ calendars: [{ id: "calendar", name: "Work", primary: true }] });
        case "/api/pages/page":
          return window.Response.json({ database: { fields: [{ id: "date", type: "date" }], views: [{ id: "view", name: "Planning", type: "calendar" }] } });
        case "/api/command":
          return window.Response.json({ id: "mapping" });
        case "/api/calendar-sync/run":
          return Promise.reject("private calendar URL");
        default:
          assert.fail(route);
      }
    },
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
const { ContactCard, ContactsMenu } = await import("../modules/contacts/ui/contacts");
const { defaultScheduler, notifyManager } = await import("@tanstack/react-query");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { CalendarWizard } = await import("../modules/calendar/ui/calendar-wizard");
const { MappingStatus } = await import("../modules/calendar/ui/calendar-mapping-status");
hooks.deregister();

async function mount(t: TestContext, component: React.ReactNode) {
  requests.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(component));
  return (next: React.ReactNode) => act(async () => root.render(next));
}

const directoryStatus = { available: true, allowed: true, units: [], mapping: {}, defaultMapping: {}, allowedAttributes: [] };

async function contacts(t: TestContext, read: DirectoryRead) {
  directoryRead = read;
  notifyManager.setScheduler(queueMicrotask);
  t.after(() => {
    directoryRead = undefined;
    notifyManager.setScheduler(defaultScheduler);
  });
  const render = await mount(t, null);
  return (pageId: string, accountId = "member") => render(h(QueryBoundary, {
    accountId, children: h(ContactsMenu, {
      pageId, title: "Team", editable: true, selected: [], onChanged: async () => {}, onError: assert.fail,
    }),
  }));
}

async function openDirectory() {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label="Contacts"]');
  assert.ok(button);
  await act(async () => {
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((entry) => entry.textContent?.includes("Import from LDAP"));
  assert.ok(item);
  await act(async () => item.click());
  assert.ok(document.querySelector('input[type="search"]'));
}

test("contacts reload on open and discard old status and LDAP drafts across pages and accounts", async (t) => {
  const late = Promise.withResolvers<void>();
  const refreshOnReopen = Promise.withResolvers<void>();
  const pages: string[] = [];
  const show = await contacts(t, async (params) => {
    const page = params.get("page")!;
    if (params.get("view") === "units") return win.Response.json({ base: "dc=" + page, units: [] });
    if (params.get("view") === "people") return win.Response.json({ people: [{ dn: "cn=" + page, name: page }] });
    pages.push(page);
    if (page === "old") await late.promise;
    if (pages.length === 4) await refreshOnReopen.promise;
    return win.Response.json({ ...directoryStatus, available: page !== "old", allowed: page !== "old" });
  });
  await show("old");
  await show("current");
  await openDirectory();
  assert.deepEqual(pages, ["old", "current", "current"]);
  await act(async () => late.resolve());
  assert.equal(document.querySelector("li strong")?.textContent, "current");
  await act(async () => document.querySelector<HTMLButtonElement>(".modal-actions button:not(.primary)")!.click());
  await openDirectory();
  await act(async () => refreshOnReopen.resolve());
  await show("next");
  assert.equal(document.querySelector('input[type="search"]'), null);
  await openDirectory();
  assert.equal(document.querySelector("li strong")?.textContent, "next");
  await show("next", "other");
  assert.equal(document.querySelector('input[type="search"]'), null);
});

test("LDAP keeps picks and edits across unit changes and ignores a late search after debounce", async (t) => {
  const late = Promise.withResolvers<void>();
  const terms: string[] = [];
  const show = await contacts(t, async (params) => {
    if (params.get("view") === "status") return win.Response.json(directoryStatus);
    if (params.get("view") === "units") return win.Response.json({ base: "dc=team", units: [{ dn: "ou=Sales", name: "Sales" }] });
    const term = params.get("q") || "";
    terms.push(term);
    if (term === "slow") await late.promise;
    const name = term || params.get("unit");
    return win.Response.json({ people: [{ dn: "cn=" + name, name }], truncated: term === "slow" });
  });
  await show("current");
  await openDirectory();
  const type = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const mapping = document.querySelector<HTMLInputElement>("details input")!;
  await type(mapping, "customName");
  await act(async () => document.querySelector<HTMLInputElement>("li input")!.click());
  const whole = document.querySelector<HTMLInputElement>('section input[type="checkbox"]')!;
  await act(async () => whole.click());
  assert.equal(whole.checked, true);
  await act(async () => document.querySelector<HTMLButtonElement>('button[title="ou=Sales"]')!.click());
  assert.equal(document.querySelector<HTMLInputElement>('section input[type="checkbox"]')?.checked, false);
  assert.equal(document.querySelector("li strong")?.textContent, "ou=Sales");
  const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tick = (ms: number) => act(async () => t.mock.timers.tick(ms));
  await type(search, "s");
  await tick(299);
  await type(search, "slow");
  await tick(299);
  assert.deepEqual(terms, ["", ""]);
  await tick(1);
  await type(search, "new");
  await tick(300);
  assert.deepEqual(terms, ["", "", "slow", "new"]);
  await act(async () => late.resolve());
  assert.equal(document.querySelector("li strong")?.textContent, "new");
  assert.doesNotMatch(document.body.textContent, /Only the first 500/);
  assert.equal(document.querySelector(".modal-actions .primary")?.textContent, "Import 1");
  assert.equal(document.querySelector<HTMLInputElement>("details input")?.value, "customName");
});

test("LDAP child units load on expansion and clear a failed read on retry", async (t) => {
  let attempts = 0;
  const show = await contacts(t, async (params) => {
    if (params.get("view") === "status") return win.Response.json(directoryStatus);
    if (params.get("view") === "people") return win.Response.json({ people: [] });
    if (!params.has("parent")) return win.Response.json({ base: "dc=team", units: [{ dn: "ou=Sales", name: "Sales" }] });
    assert.equal(params.get("parent"), "ou=Sales");
    if (++attempts === 1) return win.Response.json({ error: "Directory unavailable." }, { status: 400 });
    return win.Response.json({ units: [{ dn: "ou=Local,ou=Sales", name: "Local" }] });
  });
  await show("current");
  await openDirectory();
  assert.equal(attempts, 0);
  const toggle = document.querySelector<HTMLButtonElement>('button[aria-label="Expand"]')!;
  await act(async () => toggle.click());
  assert.equal(document.querySelector('[role="tree"] .error')?.textContent, "Directory unavailable.");
  await act(async () => toggle.click());
  await act(async () => toggle.click());
  assert.equal(attempts, 2);
  assert.equal(document.querySelector('[role="tree"] .error'), null);
  assert.equal(document.querySelector('button[title="ou=Local,ou=Sales"]')?.textContent, "Local");
});

test("vCard export hides non-error rejections and preserves the API explanation on retry", async (t) => {
  const errors: string[] = [];
  await mount(t, h(ContactCard, {
    row: { id: "contact", page_id: "page", cells: {}, position: 0, created_at: "", updated_at: "", created_by: "", updated_by: "", version: 1 },
    fields: [], pageId: "page", onError: (message) => errors.push(message),
  }));
  const download = document.querySelector<HTMLButtonElement>('button[aria-label="Download as vCard"]');
  assert.ok(download);
  await act(async () => download.click());
  assert.deepEqual(errors, ["That did not work. Try again."]);
  await act(async () => download.click());
  assert.deepEqual(errors, ["That did not work. Try again.", "Select a contact."]);
});

test("a saved mapping with a rejected first sync shows a failure and the automatic retry", async (t) => {
  await mount(t, h(CalendarWizard, {
    journals: [], databases: [{ id: "page", title: "Tasks" }], demo: false,
    initial: { pageId: "page", viewId: "view" }, onClose: assert.fail,
  }));
  for (const label of ["Next", "Next", "Next", "Connect"]) {
    const button = document.querySelector<HTMLButtonElement>(".step-dialog-actions .primary");
    assert.ok(button);
    assert.equal(button.textContent, label);
    assert.equal(button.disabled, false);
    await act(async () => button.click());
  }
  assert.deepEqual(requests.slice(-2), ["/api/command", "/api/calendar-sync/run"]);
  assert.match(document.body.textContent, /first sync failed.*tries again every 10 minutes/);
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That did not work. Try again.");
  assert.doesNotMatch(document.body.textContent, /private calendar URL|Connected and synced/);
});

test("a failed iCal check unlocks the wizard and saves only after a successful retry", async (t) => {
  await mount(t, h(CalendarWizard, {
    journals: [{ id: "journal", title: "Journal" }], databases: [], demo: false, onClose: assert.fail,
  }));
  const input = document.querySelector<HTMLInputElement>('input[type="url"]');
  const connect = document.querySelector<HTMLButtonElement>(".step-dialog-actions .primary");
  assert.ok(input && connect);
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, "https://calendar.test/private.ics");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => connect.click());
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That did not work. Try again.");
  assert.equal(connect.disabled, false);
  assert.ok(!requests.includes("/api/command"));
  await act(async () => connect.click());
  assert.deepEqual(requests.slice(-3), ["/api/calendar-sync/ics-test", "/api/calendar-sync/ics-test", "/api/command"]);
  assert.match(document.body.textContent, /The events \(3\) appear/);
});

test("a sync's next try disappears once its time has passed, though the mapping did not change", async (t) => {
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  const nextAt = 1_800_000_600_000;
  const mapping = (failures: number) => ({
    id: "m", connectionId: "c", pageId: "p", pageTitle: "Plan", pageDeleted: false, viewId: "v", viewName: "View", viewMissing: false,
    calendarId: "cal", calendarName: "Work", lastSyncAt: 1, lastError: "Server answered 500.", failures, nextAt, events: 0, unsynced: {},
  });
  Date.now = () => nextAt - 60_000;
  const render = await mount(t, h(MappingStatus, { mapping: mapping(1) }));
  assert.match(document.body.textContent, /next try/);
  Date.now = () => nextAt + 60_000;
  await render(h(MappingStatus, { mapping: { ...mapping(1) } }));
  assert.doesNotMatch(document.body.textContent, /next try/);
});
