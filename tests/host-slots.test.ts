// The host screens are loaded through a registration, not an import, by the
// feature files that show one inside themselves (modules/ui/host-slots.ts):
// modules/app-shell/ui/host-registration.ts registers the loaders and the
// slots when it loads. Without it loadHost() and slot() throw at once – not
// a rejected promise, which modules/ui/ui/view-fallback.tsx would show as
// "could not be loaded" of an outdated build.
import { lazy, memo } from "react";
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { loadHost, registerHosts, registerSlots, slot, type HostLoaders } from "../modules/ui/host-slots";

const WHERE =
  'import "@/modules/app-shell/ui/host-registration" before a host loads (it registers the host loaders and the slots; docs/architecture/modules.md, "Hosts and slots")';

const envVars: Record<string, string | undefined> = process.env;
let env: string | undefined;
beforeEach(() => {
  Reflect.deleteProperty(globalThis, "flowplanHostSlots");
  env = process.env.NODE_ENV;
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, "flowplanHostSlots");
  if (env === undefined) delete envVars.NODE_ENV;
  else envVars.NODE_ENV = env;
});

// Fake host modules: the registry only passes them on.
function loaders(tag: string) {
  const calls = { editor: 0, databaseView: 0 };
  const promises: Promise<unknown>[] = [];
  const unused = () => assert.fail("the registry must not render a host or load another chunk");
  const make = <Component>(name: keyof typeof calls, component: Component) => () => {
    calls[name]++;
    const promise = Promise.resolve({ default: component, CellInput: unused, loadSheetDatabaseUpload: unused, tag, name });
    promises.push(promise);
    return promise;
  };
  return { calls, promises, hosts: { editor: make("editor", memo<typeof unused>(unused)), databaseView: make("databaseView", unused) } satisfies HostLoaders };
}
const slots = () => {
  const unused = () => assert.fail("The registry must only forward the slots");
  return { SidePanel: lazy(async () => ({ default: unused })), useSoftKeyboard: unused, undoFor: unused, PeoplePicker: lazy(async () => ({ default: unused })), ConversationCallChat: lazy(async () => ({ default: unused })), SendDisplay: lazy(async () => ({ default: unused })), SameNamesDialog: lazy(async () => ({ default: unused })), CalendarChanged: lazy(async () => ({ default: unused })), HostChange: lazy(async () => ({ default: unused })), CollectDialog: lazy(async () => ({ default: unused })), transferFiles: unused };
};

test("hosts: without a registration loadHost throws at once with the error that names the registration file", () => {
  for (const name of ["editor", "databaseView"] as const) {
    let returned: ReturnType<typeof loadHost> | "nothing" = "nothing";
    assert.throws(
      () => {
        returned = loadHost(name);
      },
      { message: `The host "${name}" is not registered: ${WHERE}.` },
    );
    assert.equal(returned, "nothing", "no promise came back to reject later");
  }
});

test("slots: without a registration slot() throws at once with the error that names the registration file", () => {
  assert.throws(() => slot("SidePanel"), { message: `The slot "SidePanel" is not registered: ${WHERE}.` });
});

test("hosts: registered loaders without the slots still throw at once, before the host's chunk loads", () => {
  const { calls, hosts } = loaders("a");
  registerHosts(hosts);
  assert.throws(() => loadHost("editor"), { message: `The slots of the hosts are not registered: ${WHERE}.` });
  assert.equal(calls.editor, 0);
});

test("hosts: loadHost returns the promise of the registered loader, which runs once per load", async () => {
  const { calls, promises, hosts } = loaders("a");
  registerHosts(hosts);
  const panelSlots = slots();
  registerSlots(panelSlots);
  const first = loadHost("editor");
  assert.equal(first, promises[0]);
  assert.deepEqual(calls, { editor: 1, databaseView: 0 });
  const view = loadHost("databaseView");
  assert.equal(view, promises[1]);
  const second = loadHost("editor");
  assert.deepEqual(calls, { editor: 2, databaseView: 1 });
  assert.equal(slot("SidePanel"), panelSlots.SidePanel);
  await Promise.all([first, view, second]);
});

test("registering twice: in production the first registration stays", async () => {
  envVars.NODE_ENV = "production";
  const a = loaders("a");
  const b = loaders("b");
  registerHosts(a.hosts);
  const firstSlots = slots();
  registerSlots(firstSlots);
  registerHosts(b.hosts);
  const secondSlots = slots();
  registerSlots(secondSlots);
  const editor = loadHost("editor");
  assert.deepEqual([a.calls.editor, b.calls.editor], [1, 0]);
  assert.equal(slot("SidePanel"), firstSlots.SidePanel);
  await editor;
});

test("registering twice: in development a later registration replaces the first (hot reload)", async () => {
  envVars.NODE_ENV = "development";
  const a = loaders("a");
  const b = loaders("b");
  registerHosts(a.hosts);
  const firstSlots = slots();
  registerSlots(firstSlots);
  registerHosts(b.hosts);
  const secondSlots = slots();
  registerSlots(secondSlots);
  const editor = loadHost("editor");
  assert.deepEqual([a.calls.editor, b.calls.editor], [0, 1]);
  assert.equal(slot("SidePanel"), secondSlots.SidePanel);
  await editor;
});
