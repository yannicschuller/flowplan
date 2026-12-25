import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Window, type Response as DomResponse } from "happy-dom";
import type { UserSettingsProps } from "../modules/settings/ui/user-context";
import type { SharingOverview, SharingRow, SharingScope } from "../modules/workspaces/sharing-overview";

// Settings → Freigaben (#1232, modules/settings/ui/user/sharing.tsx): an
// administrator's switch between "Nur meine" and "Alle" never leaves a list
// on screen that an action or a failed load made wrong.

// Every GET /api/sharing waits here until the test answers it.
type Waiting = { url: string; answer: (response: DomResponse) => void };
const waiting: Waiting[] = [];
const win = new Window({
  url: "https://settings.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const { pathname, search } = new URL(request.url);
      // The settings' own load (user-context.tsx): nothing this section uses.
      if (pathname === "/api/settings") return window.Response.json({ groups: [], invites: [], grants: [], groupMembers: [] });
      assert.equal(pathname, "/api/sharing");
      const { promise, resolve } = Promise.withResolvers<DomResponse>();
      waiting.push({ url: pathname + search, answer: resolve });
      return promise;
    },
  } } },
});
win.document.documentElement.lang = "en";
Object.defineProperty(win, "confirm", { configurable: true, value: () => true });
const browser = {
  window: win, document: win.document, location: win.location, history: win.history, fetch: win.fetch.bind(win),
  HTMLElement: win.HTMLElement, HTMLSelectElement: win.HTMLSelectElement, HTMLInputElement: win.HTMLInputElement,
  HTMLOptGroupElement: win.HTMLOptGroupElement, Element: win.Element, Node: win.Node, MutationObserver: win.MutationObserver,
  Event: win.Event, CustomEvent: win.CustomEvent, getComputedStyle: win.getComputedStyle.bind(win),
  localStorage: win.localStorage, IS_REACT_ACT_ENVIRONMENT: true,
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
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { UserSettingsProvider } = await import("../modules/settings/ui/user-context");
const { default: SharingSection } = await import("../modules/settings/ui/user/sharing");

const row = (links: string[]): SharingRow => ({
  pageId: "plan", title: "Plan", pageKind: "document", workspaceId: "garden", workspace: "Garden", spaceId: "", space: "",
  owner: "Ada", mine: true, sharedAt: 1, can: { open: true, write: true, share: true, owner: true },
  shares: [
    { kind: "web", domain: null, password: false, expiresAt: null, since: 1, by: "Ada" },
    ...links.map((name) => ({ kind: "link" as const, id: name, token: `${name}-token`, name, role: "viewer" as const, subpages: false, password: false, expiresAt: null, since: 1, by: "Ada" })),
  ],
});
const overview = (scope: SharingScope, rows: SharingRow[]): SharingOverview => ({ scope, admin: true, rows, truncated: false });

// The next waiting load of this address, answered with a list or a failure.
async function answer(url: string, body: SharingOverview | null) {
  for (let i = 0; i < 50 && !waiting.some((w) => w.url === url); i++) await act(async () => setImmediate());
  const at = waiting.findIndex((w) => w.url === url);
  assert.notEqual(at, -1, `no request of ${url}; waiting: ${waiting.map((w) => w.url).join(", ")}`);
  const [request] = waiting.splice(at, 1);
  await act(async () => {
    request!.answer(body ? win.Response.json(body) : win.Response.json({ error: "Internal error" }, { status: 500 }));
    for (let i = 0; i < 5; i++) await setImmediate();
  });
}

async function mount(t: TestContext, mutate: UserSettingsProps["mutate"], onError: UserSettingsProps["onError"]) {
  waiting.length = 0;
  win.history.replaceState(null, "", "/#settings/sharing");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const workspace = { id: "garden", role: "owner" as const, name: "Garden", icon: "" };
  const settings = h(UserSettingsProvider, {
    boot: {
      user: { id: "ada", name: "Ada", email: "ada@example.test", disabled: 0, created_at: "2026-01-01", groups: [], isAdmin: true },
      workspace, workspaces: [workspace], spaces: [], pages: [], favorites: [], members: [], notifications: [],
    },
    mutate, onRefresh: async () => {}, onWorkspaceExit: () => {}, onError,
    theme: "system", setTheme: () => {}, describePlace: () => ({ title: "" }), children: h(SharingSection),
  });
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children: settings })));
  const scopeButton = (name: string) => {
    const button = [...host.querySelectorAll<HTMLButtonElement>('[role="group"] button')].find((b) => b.textContent === name);
    assert.ok(button, name);
    return button;
  };
  return { host, scopeButton };
}

test("a link deleted in “Only mine” disappears from “Everyone's” when the switch came before the deletion ended", async (t) => {
  const deleted = Promise.withResolvers<{ ok: boolean }>();
  const writes: object[] = [];
  const errors: string[] = [];
  const { host, scopeButton } = await mount(t, async (body) => {
    writes.push(body);
    return deleted.promise;
  }, (message) => errors.push(message));
  await answer("/api/sharing?scope=mine", overview("mine", [row(["Agency"])]));
  const remove = [...host.querySelectorAll<HTMLButtonElement>(".sharing-list button")].find((b) => b.textContent === "Delete link");
  assert.ok(remove);
  await act(async () => remove.click());
  await act(async () => scopeButton("Everyone's").click());
  // Everyone's list arrives while the deletion still runs: the link is in it.
  await answer("/api/sharing?scope=all", overview("all", [row(["Agency"])]));
  assert.match(host.querySelector(".sharing-list")?.textContent ?? "", /Agency/);
  await act(async () => deleted.resolve({ ok: true }));
  // The reload after the deletion is the list on screen: Everyone's, without the link.
  await answer("/api/sharing?scope=all", overview("all", [row([])]));
  assert.deepEqual(writes, [{ action: "share.revoke", pageId: "plan", token: "Agency-token" }]);
  assert.doesNotMatch(host.querySelector(".sharing-list")?.textContent ?? "", /Agency/);
  assert.deepEqual(waiting.map((w) => w.url), []);
  assert.deepEqual(errors, []);
});

test("a failed load of “Only mine” after switching back never shows its earlier empty list", async (t) => {
  const errors: string[] = [];
  const { host, scopeButton } = await mount(t, async () => ({ ok: true }), (message) => errors.push(message));
  await answer("/api/sharing?scope=mine", overview("mine", []));
  assert.match(host.textContent ?? "", /You have not shared anything/);
  await act(async () => scopeButton("Everyone's").click());
  await act(async () => scopeButton("Only mine").click());
  // The new list of "Only mine" fails: no list is known, not "nothing shared".
  await answer("/api/sharing?scope=mine", null);
  assert.doesNotMatch(host.textContent ?? "", /You have not shared anything/);
  assert.equal(host.querySelector(".sharing-list"), null);
  assert.equal(errors.length, 1);
});
