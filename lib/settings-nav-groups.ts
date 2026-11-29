// Which groups of the settings sidebar are open (#744). The person folds a
// group by its heading; the choice is remembered on the device
// (localStorage) as the groups that differ from the default: the personal
// groups open, the instance's groups (admins only) folded. The group of the
// section that is open is always shown open, whatever was chosen for it.
import type { GroupMeta, SettingsArea } from "./settings-sections";

export const NAV_GROUPS_STORAGE_KEY = "flowplan-settings-nav-groups";

// The choices made, by group key ("settings-personal", "admin-data" …):
// true open, false folded. A group without a choice has its default.
export type NavGroupState = Record<string, boolean>;

export function navGroupKey(g: { area: SettingsArea; id: string }) {
  return `${g.area}-${g.id}`;
}

export function defaultOpen(area: SettingsArea) {
  return area === "settings";
}

// What was stored, or no choices for anything unreadable.
export function parseNavGroups(raw: string | null | undefined): NavGroupState {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: NavGroupState = {};
    for (const [key, open] of Object.entries(value as Record<string, unknown>)) {
      if (typeof open === "boolean" && /^(settings|admin)-[a-z0-9-]+$/.test(key)) out[key] = open;
    }
    return out;
  } catch {
    return {};
  }
}

// Only the choices that differ from the default are kept.
export function serializeNavGroups(state: NavGroupState): string {
  const out: NavGroupState = {};
  for (const [key, open] of Object.entries(state)) {
    const area: SettingsArea = key.startsWith("admin-") ? "admin" : "settings";
    if (open !== defaultOpen(area)) out[key] = open;
  }
  return JSON.stringify(out);
}

// The group holding the open section (null on a start page) is always open.
export function isGroupOpen(state: NavGroupState, g: GroupMeta, currentKey: string | null) {
  const key = navGroupKey(g);
  if (key === currentKey) return true;
  return state[key] ?? defaultOpen(g.area);
}

export function setGroupOpen(state: NavGroupState, g: GroupMeta, open: boolean): NavGroupState {
  return { ...state, [navGroupKey(g)]: open };
}

// "Alle aufklappen" / "Alle zuklappen" over the groups shown.
export function setAllGroups(state: NavGroupState, groups: GroupMeta[], open: boolean): NavGroupState {
  const next = { ...state };
  for (const g of groups) next[navGroupKey(g)] = open;
  return next;
}

// The one button offers "Alle zuklappen" once every group shown is open,
// otherwise "Alle aufklappen". The group of the open section counts as open
// (it can't be folded while its section is open).
export function allGroupsOpen(state: NavGroupState, groups: GroupMeta[], currentKey: string | null) {
  return groups.every((g) => isGroupOpen(state, g, currentKey));
}
