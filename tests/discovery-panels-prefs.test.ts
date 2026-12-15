// The panels below pages and records in the browser (#191, #1015,
// modules/document-model/discovery-panels-prefs.ts): what applies comes with the bootstrap –
// the person's choice, else the workspace's default, else on – and this
// device's "off" from before 0.14.1 becomes the account's choice once.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import type { JsonValue } from "../modules/shared/json-value";

const win = new Window({ url: "https://flowplan.test/" });
const store = win.localStorage;
for (const [key, value] of Object.entries({ localStorage: store })) Object.assign(globalThis, { [key]: value });
after(() => win.happyDOM.close());
const prefs = await import("../modules/document-model/discovery-panels-prefs");
const { ALL_PANELS_ON, ALL_PANELS_OFF, LEGACY_HIDDEN_KEY } = await import("../modules/shared/discovery-panels");

const on = { ...ALL_PANELS_ON },
  off = { ...ALL_PANELS_OFF };
type Body = Record<string, JsonValue | undefined>;
const recorder = (fail = false) => {
  const calls: Body[] = [];
  const mutate = async (b: Body) => {
    calls.push(b);
    if (fail) throw new Error("offline");
    return {};
  };
  return { calls, mutate };
};

test("the device's old off holds from the first bootstrap and is taken over once for all three panels", async () => {
  assert.equal(LEGACY_HIDDEN_KEY, "flowplan.discovery-panels-hidden");
  store.setItem(LEGACY_HIDDEN_KEY, "true");
  const boot = { shown: on, own: null, workspace: on };
  prefs.primeDiscoveryPanels(boot);
  assert.deepEqual(prefs.discoveryPanels(), off, "nothing loads before the save");

  // Without a connection the key stays for the next start.
  const failing = recorder(true);
  await prefs.takeOverDeviceChoice(failing.mutate, boot);
  assert.equal(failing.calls.length, 1);
  assert.equal(store.getItem(LEGACY_HIDDEN_KEY), "true");
  assert.deepEqual(prefs.discoveryPanels(), off);

  const { calls, mutate } = recorder();
  await prefs.takeOverDeviceChoice(mutate, boot);
  assert.deepEqual(calls, [{ action: "profile.discoveryPanels", discoveryPanels: off }]);
  assert.equal(store.getItem(LEGACY_HIDDEN_KEY), null, "removed after the save");
  await prefs.takeOverDeviceChoice(mutate, boot);
  assert.equal(calls.length, 1, "only once");
});

test("a choice the account already has is kept; the old key just goes", async () => {
  store.setItem(LEGACY_HIDDEN_KEY, "true");
  const { calls, mutate } = recorder();
  const boot = { shown: on, own: on, workspace: on };
  await prefs.takeOverDeviceChoice(mutate, boot);
  assert.equal(calls.length, 0);
  assert.equal(store.getItem(LEGACY_HIDDEN_KEY), null);
  prefs.setDiscoveryPanelsFromServer(boot);
  assert.deepEqual(prefs.discoveryPanels(), on);
});

test("later bootstraps: the own choice per panel, else the workspace's default", async () => {
  const before = prefs.discoveryPanelsState();
  prefs.setDiscoveryPanelsFromServer({ own: null, workspace: { related: false, backlinks: true, mentions: false } });
  assert.notEqual(prefs.discoveryPanelsState(), before);
  assert.deepEqual(prefs.discoveryPanels(), { related: false, backlinks: true, mentions: false });
  prefs.setDiscoveryPanelsFromServer({ own: { related: true, backlinks: false, mentions: false }, workspace: { related: false, backlinks: true, mentions: false } });
  assert.deepEqual(prefs.discoveryPanels(), { related: true, backlinks: false, mentions: false });
  // The same again changes nothing (the same object for React).
  const same = prefs.discoveryPanelsState();
  prefs.setDiscoveryPanelsFromServer({ own: { related: true, backlinks: false, mentions: false }, workspace: { related: false, backlinks: true, mentions: false } });
  assert.equal(prefs.discoveryPanelsState(), same);
  // A bootstrap without the field means all on.
  prefs.setDiscoveryPanelsFromServer({});
  assert.deepEqual(prefs.discoveryPanels(), on);
});

test("switching one panel keeps the others as they apply; Default goes back to the workspace's; a failure takes it back", async () => {
  prefs.setDiscoveryPanelsFromServer({ own: null, workspace: { related: true, backlinks: false, mentions: true } });
  const { calls, mutate } = recorder();
  await prefs.setOwnDiscoveryPanel(mutate, "mentions", false);
  assert.deepEqual(calls.at(-1), { action: "profile.discoveryPanels", discoveryPanels: { related: true, backlinks: false, mentions: false } });
  assert.deepEqual(prefs.discoveryPanelsState().own, { related: true, backlinks: false, mentions: false });

  await prefs.saveOwnDiscoveryPanels(mutate, null);
  assert.deepEqual(calls.at(-1), { action: "profile.discoveryPanels", discoveryPanels: null });
  assert.equal(prefs.discoveryPanelsState().own, null);
  assert.deepEqual(prefs.discoveryPanels(), { related: true, backlinks: false, mentions: true });

  const failing = recorder(true);
  await assert.rejects(() => prefs.setOwnDiscoveryPanel(failing.mutate, "related", false));
  assert.deepEqual(prefs.discoveryPanels(), { related: true, backlinks: false, mentions: true });
  assert.equal(prefs.discoveryPanelsState().own, null);
});

test("the workspace's default changes for those without a choice; a save on its way wins over a bootstrap", async () => {
  prefs.setDiscoveryPanelsFromServer({ own: null, workspace: on });
  let release!: () => void;
  const mutate = (b: Body) =>
    new Promise<unknown>((resolve) => {
      release = () => resolve(b);
    });
  const saving = prefs.saveWorkspaceDiscoveryPanels(mutate, "w1", { related: false, backlinks: true, mentions: true });
  assert.deepEqual(prefs.discoveryPanels(), { related: false, backlinks: true, mentions: true });
  prefs.setDiscoveryPanelsFromServer({ own: null, workspace: on });
  assert.deepEqual(prefs.discoveryPanels(), { related: false, backlinks: true, mentions: true }, "the stale bootstrap is ignored");
  release();
  await saving;
  prefs.setDiscoveryPanelsFromServer({ own: null, workspace: { related: false, backlinks: true, mentions: true } });
  assert.deepEqual(prefs.discoveryPanelsState().workspace, { related: false, backlinks: true, mentions: true });
});
