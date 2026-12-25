import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { UserSettingsProps } from "../modules/settings/ui/user-context";

const requests: string[] = [];
const win = new Window({
  url: "https://settings.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const { pathname, search } = new URL(request.url);
      requests.push(pathname + search);
      assert.equal(pathname, "/api/settings");
      return window.Response.json({ groups: [], invites: [], grants: [], groupMembers: [] });
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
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
const { UserSettingsProvider, settingsError, settingsHandler } = await import("../modules/settings/ui/user-context");
const { ApiError } = await import("../modules/ui/ui/ui");
const { default: GroupsSection } = await import("../modules/settings/ui/user/groups");
const { default: AppearanceSection } = await import("../modules/settings/ui/user/appearance");
const { default: WorkspaceFeaturesSection } = await import("../modules/settings/ui/user/workspace-features");
const { motionPref, setMotionPrefLocal } = await import("../modules/ui/motion-pref-client");
const { setFeatureModulesFromServer } = await import("../modules/feature-modules/feature-modules-client");

async function mount(t: TestContext, role: "owner" | "editor", children: React.ReactNode, mutate: UserSettingsProps["mutate"], onError: UserSettingsProps["onError"] = assert.fail) {
  requests.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const workspace = { id: "garden", role, name: "Garden", icon: "" };
  const settings = h(UserSettingsProvider, {
    boot: {
      user: { id: "ada", name: "Ada", email: "ada@example.test", disabled: 0, created_at: "2026-01-01", groups: [], isAdmin: false },
      workspace, workspaces: [workspace], spaces: [], pages: [], favorites: [], members: [], notifications: [],
    },
    mutate, onRefresh: async () => {}, onWorkspaceExit: () => {}, onError,
    theme: "system", setTheme: () => {}, describePlace: () => ({ title: "" }), children,
  });
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children: settings })));
  return host;
}

test("settings events return synchronously and expose only safe refusal reasons", async () => {
  const errors: string[] = [];
  const handler = settingsHandler(async () => { throw new ApiError("Remove the last grant first.", 409); }, (message) => errors.push(message));
  assert.equal(handler(), undefined);
  await Promise.resolve();
  assert.deepEqual(errors, ["Remove the last grant first."]);
  for (const cause of [
    null, new Error("private response"), { message: "private payload" }, new ApiError("private server log", 500),
    new ApiError("private proxy", 400, true), new ApiError("Bearer private-token", 403),
    Object.assign(new Error("private status"), { status: 400 }), new ApiError("private@example.test", 400),
    new ApiError("https://private.test/secret", 409), new ApiError("/reset#code=private", 403),
    new ApiError("Use private-value", 409, false, { token: "private-value" }), new ApiError("/?invite=private", 400),
  ]) {
    const message = settingsError(cause);
    assert.ok(message);
    assert.doesNotMatch(message, /private|Bearer|invite=/);
  }
});

test("a failed appearance save rolls back immediately and a retry saves only the personal preference", async (t) => {
  setMotionPrefLocal("normal");
  const pending = Promise.withResolvers<void>();
  const writes: object[] = [];
  const host = await mount(t, "editor", h(AppearanceSection), async (body) => {
    writes.push(body);
    if (writes.length === 1) return pending.promise;
    return { ok: true };
  });
  const motion = host.querySelector<HTMLSelectElement>('select[name="motion"]');
  assert.ok(motion);
  const chooseOff = () =>
    act(async () => {
      motion.value = "off";
      motion.dispatchEvent(new window.Event("input", { bubbles: true }));
      motion.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  await chooseOff();
  assert.equal(motionPref(), "off");
  await act(async () => pending.reject(null));
  assert.equal(motionPref(), "normal");
  assert.ok(host.querySelector(".save-state.error")?.textContent);
  await chooseOff();
  assert.equal(motionPref(), "off");
  assert.ok(host.querySelector(".save-state.saved"));
  assert.deepEqual(writes, Array(2).fill({ action: "profile.motion", motion: "off" }));
  assert.deepEqual(requests, []);
});

test("a refused workspace change rolls back, shows the reason and leaves the save queue open", async (t) => {
  setFeatureModulesFromServer({ workspaceOff: ["chat", "drawio"] });
  const writes: object[] = [];
  const host = await mount(t, "owner", h(WorkspaceFeaturesSection), async (body) => {
    if (body.action === "features.counts") return { counts: {} };
    writes.push(body);
    if (writes.length === 1) throw new ApiError("Enable diagrams first.", 409);
    return { workspaceOff: ["chat"], workspaceOffBy: "Ada" };
  });
  const toggle = host.querySelector<HTMLButtonElement>('[data-block="drawio"] [role="switch"]');
  assert.ok(toggle);
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-checked"), "false");
  assert.equal(host.querySelector(".save-state.error")?.textContent, "Enable diagrams first.");
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-checked"), "true");
  assert.ok(host.querySelector(".save-state.saved"));
  assert.deepEqual(writes, Array(2).fill({ action: "workspace.modules", workspaceId: "garden", turnOn: ["drawio"], turnOff: [] }));
  assert.deepEqual(requests, ["/api/settings?workspace=garden"]);
});

test("group creation keeps the draft on refusal and reloads only the current workspace after retry", async (t) => {
  const errors: string[] = [];
  const writes: object[] = [];
  const host = await mount(t, "owner", h(GroupsSection), async (body) => {
    writes.push(body);
    if (writes.length === 1) throw new ApiError("That group already exists.", 409);
    return { ok: true };
  }, (message) => errors.push(message));
  const name = host.querySelector<HTMLInputElement>("#new-group");
  assert.ok(name);
  const form = name.form;
  assert.ok(form);
  const change = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set;
  assert.ok(change);
  await act(async () => {
    change.call(name, "Operations");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const send = () => act(async () => {
    assert.equal(form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })), false);
  });
  await send();
  assert.equal(name.value, "Operations");
  assert.deepEqual(errors, ["That group already exists."]);
  assert.deepEqual(requests, ["/api/settings?workspace=garden"]);
  await send();
  assert.equal(name.value, "");
  assert.deepEqual(writes, Array(2).fill({ action: "group.create", workspaceId: "garden", name: "Operations" }));
  assert.deepEqual(requests, Array(2).fill("/api/settings?workspace=garden"));
});
