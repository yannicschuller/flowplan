// Back in the settings on phones: one arrow at the top left that names where
// it leads (modules/settings-kit/ui/settings-back.tsx). And the address of the "Übersicht"
// there: phones show the search and the list first, the cards (account,
// setup, storage, workspace, instance) are a page of their own. Wider
// screens show them on #settings itself; the address leads there too.
import type { Step } from "./history-nav";
import { parseSettingsHash, settingsHash } from "./settings-sections";
import { isSettingsOverview, SETTINGS_OVERVIEW } from "./navigation-place";

export { isSettingsOverview, SETTINGS_OVERVIEW };

const LIST = settingsHash({ area: "settings" }).slice(1);
const INSTANCE = settingsHash({ area: "admin" }).slice(1);

// Where back leads from `current` (without "#"): a step of the history when
// that is the place, so forward stays possible, else the address to open.
// `back`: the steps before, the nearest first.
// Where the arrow leads: the address, and the step of the history that reaches it (null: a new one).
export type SettingsBackTarget = { hash: string; step: Step | null };
export function settingsBackTarget(current: string, back: readonly Step[]): SettingsBackTarget {
  // The tabs and anchors of one section are one place.
  const place = (hash: string) => {
    const parsed = parseSettingsHash(hash);
    return parsed?.section ? `${parsed.area}/${parsed.section}` : hash;
  };
  const before = back.find((step) => place(step.hash) !== place(current)) ?? null;
  // The list itself: out of the settings, past sections seen in between.
  if (current === LIST) {
    const outside = back.find((step) => !parseSettingsHash(step.hash)) ?? null;
    return outside ? { hash: outside.hash, step: outside } : { hash: "home", step: null };
  }
  // Opened from elsewhere (the inbox, a page, #775): back there.
  if (before && !parseSettingsHash(before.hash)) return { hash: before.hash, step: before };
  if (before?.hash === LIST) return { hash: LIST, step: before };
  // A section opened from one of the overviews.
  const overview = current === SETTINGS_OVERVIEW || current === INSTANCE;
  if (!overview && before && (before.hash === SETTINGS_OVERVIEW || before.hash === INSTANCE)) return { hash: before.hash, step: before };
  return { hash: LIST, step: null };
}
