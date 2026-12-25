import test from "node:test";
import assert from "node:assert/strict";
import { isSettingsOverview, settingsBackTarget } from "../modules/settings-kit/settings-back";
import type { Step } from "../modules/settings-kit/history-nav";
import { stepOf } from "../modules/settings-kit/navigation-place";
import { parentLocation } from "../modules/settings-kit/app-back";

const steps = (...hashes: string[]): Step[] => hashes.map((hash, i) => ({ key: `k${i}`, hash, delta: -1 - i }));
const target = (current: string, ...back: string[]) => {
  const { hash, step } = settingsBackTarget(current, steps(...back));
  return [hash, step?.delta ?? null];
};

test("back in the settings: a section to the list, the overview or where it was opened from", () => {
  assert.deepEqual(target("settings/appearance", "settings", "home"), ["settings", -1]);
  assert.deepEqual(target("settings/usage", "settings/overview", "settings"), ["settings/overview", -1]);
  assert.deepEqual(target("settings/instance/users", "settings/instance", "settings"), ["settings/instance", -1]);
  assert.deepEqual(target("settings/notifications", "inbox"), ["inbox", -1]);
  // A tab of the same section in between is no place of its own.
  assert.deepEqual(target("settings/usage/ai", "settings/usage", "settings"), ["settings", -2]);
  // From one section into another, and opened by its address: the list.
  assert.deepEqual(target("settings/account", "settings/security", "settings"), ["settings", null]);
  assert.deepEqual(target("settings/account"), ["settings", null]);
});

test("back in the settings: the list leaves the settings, the overviews lead to the list", () => {
  assert.deepEqual(target("settings", "settings/appearance", "settings", "inbox", "home"), ["inbox", -3]);
  assert.deepEqual(target("settings"), ["home", null]);
  assert.deepEqual(target("settings/overview", "settings"), ["settings", -1]);
  assert.deepEqual(target("settings/overview", "settings/usage"), ["settings", null]);
  assert.deepEqual(target("settings/instance", "settings/overview"), ["settings", null]);
});

test("the overview's address is a place of its own", () => {
  assert.ok(isSettingsOverview("#settings/overview"));
  assert.ok(!isSettingsOverview("#settings"));
  assert.equal(stepOf("#settings/overview"), "settings/overview");
  // The app's back: to the list first, then out of the settings.
  assert.deepEqual(parentLocation("#settings/overview", ["home", "settings"], "settings"), { hash: "settings", pop: false });
  assert.deepEqual(parentLocation("#settings/instance", ["home", "settings"], "settings"), { hash: "settings", pop: false });
  assert.deepEqual(parentLocation("#settings/usage", ["home", "settings"], "settings/overview"), { hash: "settings/overview", pop: false });
  assert.deepEqual(parentLocation("#settings", ["home", "settings"], "home"), { hash: "home", pop: true });
});
