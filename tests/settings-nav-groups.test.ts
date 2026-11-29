// Folding the settings sidebar's groups (#744, lib/settings-nav-groups.ts):
// the defaults, what is stored on the device and the open section's group.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS_GROUPS } from "../lib/settings-sections";
import { allGroupsOpen, defaultOpen, isGroupOpen, navGroupKey, parseNavGroups, serializeNavGroups, setAllGroups, setGroupOpen } from "../lib/settings-nav-groups";

const group = (area: "settings" | "admin", id: string) => SETTINGS_GROUPS.find((g) => g.area === area && g.id === id)!;
const personal = group("settings", "personal");
const help = group("settings", "help");
const data = group("admin", "data");

test("defaults: personal groups open, the instance's folded", () => {
  assert.equal(defaultOpen("settings"), true);
  assert.equal(defaultOpen("admin"), false);
  for (const g of SETTINGS_GROUPS) assert.equal(isGroupOpen({}, g, null), g.area === "settings", navGroupKey(g));
  assert.equal(navGroupKey(data), "admin-data");
});

test("the open section's group stays open, whatever was chosen", () => {
  const folded = setGroupOpen(setGroupOpen({}, help, false), data, false);
  assert.equal(isGroupOpen(folded, help, null), false);
  assert.equal(isGroupOpen(folded, help, "settings-help"), true);
  assert.equal(isGroupOpen(folded, data, "admin-data"), true);
  // The choice itself is kept for when the section is left.
  assert.equal(folded["settings-help"], false);
});

test("expand and collapse all", () => {
  const groups = SETTINGS_GROUPS;
  assert.equal(allGroupsOpen({}, groups, null), false);
  const open = setAllGroups({}, groups, true);
  assert.equal(allGroupsOpen(open, groups, null), true);
  const closed = setAllGroups(open, groups, false);
  for (const g of groups) assert.equal(isGroupOpen(closed, g, null), false);
  // Every group folded but the open section's: that one counts as open.
  const onlyHelp = setGroupOpen(setAllGroups({}, groups, true), help, false);
  assert.equal(allGroupsOpen(onlyHelp, groups, null), false);
  assert.equal(allGroupsOpen(onlyHelp, groups, "settings-help"), true);
  // A member sees only the personal groups: all open by default.
  assert.equal(
    allGroupsOpen(
      {},
      groups.filter((g) => g.area === "settings"),
      null,
    ),
    true,
  );
});

test("stored: only what differs from the default, anything unreadable ignored", () => {
  const state = setGroupOpen(setGroupOpen(setGroupOpen({}, personal, true), help, false), data, true);
  const raw = serializeNavGroups(state);
  assert.deepEqual(JSON.parse(raw), { "settings-help": false, "admin-data": true });
  assert.deepEqual(parseNavGroups(raw), { "settings-help": false, "admin-data": true });
  for (const bad of [null, undefined, "", "{", "[]", "null", "42", '"x"']) assert.deepEqual(parseNavGroups(bad), {}, String(bad));
  assert.deepEqual(parseNavGroups('{"settings-help":"no","admin-data":false,"__proto__":true,"x y":true}'), { "admin-data": false });
});
