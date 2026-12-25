import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { Bootstrap } from "../modules/shared/types";
import type { CommandAnswer } from "../modules/shared/command-answer";

async function workspaceFeatures(t: TestContext) {
  const win = new Window({ url: "https://flowplan.test/" });
  const browser = {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries(browser)) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
  const { UserSettingsProvider } = await import("../modules/settings/ui/user-context");
  const { default: WorkspaceFeaturesSection } = await import("../modules/settings/ui/user/workspace-features");
  const { setFeatureModulesFromServer } = await import("../modules/feature-modules/feature-modules-client");
  setFeatureModulesFromServer({ workspaceOff: ["chat"] });
  t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const questions: string[] = [];
  Object.assign(win, {
    confirm(text: string) {
      questions.push(text);
      return false;
    },
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    try {
      await act(async () => root.unmount());
      await win.happyDOM.close();
    } finally {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });
  const requests: unknown[] = [];
  const render = (id: string, role: "owner" | "editor", response?: Promise<CommandAnswer>) => act(async () => {
    const workspace = { id, role, name: id, icon: "" };
    const boot: Bootstrap = {
      workspace, workspaces: [workspace], spaces: [], pages: [], favorites: [], members: [], notifications: [],
      user: { id: "user", name: "User", email: "user@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" },
    };
    const settings = h(UserSettingsProvider, {
      boot,
      mutate: async (body) => {
        requests.push(body);
        return response;
      },
      onRefresh: async () => {},
      onWorkspaceExit: () => {},
      theme: "system",
      setTheme: () => {}, describePlace: () => ({ title: "" }),
      onError: assert.fail,
      children: h(WorkspaceFeaturesSection),
    });
    root.render(h(LocaleProvider, { locale: "en", children: settings }));
  });
  const toggle = (id: string) => document.querySelector<HTMLButtonElement>(`[data-block="${id}"] [role="switch"]`)!;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tick = (ms: number) => act(async () => t.mock.timers.tick(ms));
  return { act, render, toggle, tick, requests, questions, root };
}

test("only owners can switch off content, with a count or a generic confirmation on failure", async (t) => {
  const { act, render, toggle, tick, requests, questions } = await workspaceFeatures(t);
  const first = Promise.withResolvers<CommandAnswer>();
  const second = Promise.withResolvers<CommandAnswer>();
  await render("first", "editor");
  assert.equal(toggle("whiteboards").disabled, true);
  assert.deepEqual(requests, []);

  await render("first", "owner", first.promise);
  assert.equal(toggle("whiteboards").disabled, true);
  assert.equal(toggle("chat").disabled, false);
  assert.equal(toggle("drawio").disabled, false);
  await act(async () => first.resolve({ counts: { whiteboards: 1 } }));
  await tick(5_000);
  assert.equal(toggle("whiteboards").disabled, false);
  await act(async () => toggle("whiteboards").click());
  assert.deepEqual(questions, ["This workspace has 1 whiteboard – switch “Whiteboards” off anyway?"]);

  await render("second", "owner", second.promise);
  assert.equal(toggle("whiteboards").disabled, true);
  await act(async () => second.reject(new Error("offline")));
  assert.equal(toggle("whiteboards").disabled, false);
  await act(async () => toggle("whiteboards").click());
  assert.equal(questions[1], "Switch “Whiteboards” off?");
  assert.deepEqual(requests, [
    { action: "features.counts", scope: "workspace", workspaceId: "first" },
    { action: "features.counts", scope: "workspace", workspaceId: "second" },
  ]);
});

test("a stalled count or bootstrap unlocks switches after five seconds and ignores a late answer", async (t) => {
  const { act, render, toggle, tick, questions, requests } = await workspaceFeatures(t);
  const stalled = Promise.withResolvers<CommandAnswer>();
  await render("slow", "owner", stalled.promise);
  await tick(4_999);
  assert.equal(toggle("whiteboards").disabled, true);
  await tick(1);
  assert.equal(toggle("whiteboards").disabled, false);
  await act(async () => toggle("whiteboards").click());
  assert.deepEqual(questions, ["Switch “Whiteboards” off?"]);

  await act(async () => stalled.resolve({ counts: { whiteboards: 9 } }));
  await act(async () => toggle("whiteboards").click());
  assert.equal(questions[1], "Switch “Whiteboards” off?");
  assert.deepEqual(requests, [{ action: "features.counts", scope: "workspace", workspaceId: "slow" }]);
});

test("changing workspace starts a fresh wait and ignores the previous response", async (t) => {
  const { act, render, toggle, tick, questions } = await workspaceFeatures(t);
  const previous = Promise.withResolvers<CommandAnswer>();
  const current = Promise.withResolvers<CommandAnswer>();
  await render("previous", "owner", previous.promise);
  await tick(4_000);
  await render("current", "owner", current.promise);
  await tick(1_000);
  assert.equal(toggle("whiteboards").disabled, true);
  await act(async () => current.resolve({ counts: { whiteboards: 2 } }));
  await act(async () => previous.resolve({ counts: { whiteboards: 7 } }));
  await act(async () => toggle("whiteboards").click());
  assert.deepEqual(questions, ["This workspace has 2 whiteboards – switch “Whiteboards” off anyway?"]);
});

test("the count timer is cleared on completion, workspace change and unmount", async (t) => {
  const { act, render, root } = await workspaceFeatures(t);
  const start = t.mock.method(globalThis, "setTimeout");
  const stop = t.mock.method(globalThis, "clearTimeout");
  const countTimer = () => {
    const timer = start.mock.calls.findLast((call) => call.arguments[1] === 5_000)?.result;
    assert.ok(timer);
    return timer;
  };
  const cleared = (timer: ReturnType<typeof countTimer>) => stop.mock.calls.some((call) => call.arguments[0] === timer);
  const first = Promise.withResolvers<CommandAnswer>();
  await render("first", "owner", first.promise);
  const loading = countTimer();
  assert.equal(cleared(loading), false);
  await act(async () => first.resolve({ counts: {} }));
  assert.equal(cleared(loading), true);

  const stalled = Promise.withResolvers<CommandAnswer>();
  await render("second", "owner", stalled.promise);
  const previous = countTimer();
  assert.equal(cleared(previous), false);
  await render("third", "owner", stalled.promise);
  assert.equal(cleared(previous), true);
  const current = countTimer();
  assert.equal(cleared(current), false);
  await act(async () => root.render(null));
  assert.equal(cleared(current), true);
});
