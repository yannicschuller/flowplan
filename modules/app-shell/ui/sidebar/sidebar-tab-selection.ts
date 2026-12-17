// Adding and deleting a sidebar tab choose a tab at once (the new tab, the
// deleted one's neighbour) and may correct that choice once the change
// leaves the queue (modules/app-shell/ui/sidebar/sidebar-layout-client.ts):
// a preset made again where its fixed id is taken added nothing, a delete
// made again on a reordered layout has other neighbours. The correction
// applies only while no tab was chosen since – a revision counted by the
// mounted sidebar on every choice, not the device's storage.
import { addTabOp, neighbourSidebarTab, removeTabOp, visibleSidebarTabs, type SidebarAvailability, type SidebarLayout, type SidebarLayoutOp, type SidebarLayoutTab } from "@/modules/shared/sidebar-layout";

export type TabSelection = {
  // Chooses a tab (and counts the choice).
  pick: (tab: string) => void;
  // How many choices were made so far.
  revision: () => number;
  // The sidebar that started the change is still mounted: a correction
  // from one that is gone (the shell mounted again) changes nothing.
  active: () => boolean;
};
// The sidebars mounted now, by a token each holds (TabSelection.active).
export type SidebarMount = { readonly mount: number };
let mountCount = 0;
export const newSidebarMount = (): SidebarMount => ({ mount: ++mountCount });
const mounts = new Set<SidebarMount>();
export function mountTabSelection(token: SidebarMount) {
  mounts.add(token);
  return () => {
    mounts.delete(token);
  };
}
export const tabSelectionMounted = (token: SidebarMount) => mounts.has(token);
// A counter for TabSelection.revision.
export function createSelectionRevision() {
  let revision = 0;
  return { bump: () => ++revision, revision: () => revision };
}

// A tab added and chosen. A built-in one that was not added after all (its
// fixed id taken on the layout it was made on): the tab chosen before is
// chosen again, if nothing else was chosen meanwhile. Settles with the edit.
export async function addTabAndChoose(
  tab: SidebarLayoutTab,
  { before, edit, layoutNow, selection }: { before: string; edit: (op: SidebarLayoutOp) => Promise<void>; layoutNow: () => SidebarLayout; selection: TabSelection },
) {
  const done = edit(addTabOp(tab));
  selection.pick(tab.id);
  const chosen = selection.revision();
  await done;
  if (tab.kind === "custom") return;
  const added = layoutNow().tabs.find((own) => own.id === tab.id);
  if (added?.kind !== tab.kind && selection.active() && selection.revision() === chosen) selection.pick(before);
}

// A tab deleted; when it was the chosen one, its neighbour (right, else
// left) is chosen at once from what shows, then from the layout the delete
// was made on, if nothing else was chosen meanwhile. Settles with the edit
// (rejects with its refusal, e.g. SidebarTabChangedError).
export async function removeTabAndChoose(
  tabId: string,
  { available, seen, shown, chosen, edit, selection }: { available: SidebarAvailability; seen: readonly string[]; shown: readonly string[]; chosen: string; edit: (op: SidebarLayoutOp) => Promise<void>; selection: TabSelection },
) {
  const next = tabId === chosen ? neighbourSidebarTab(shown, tabId) : null;
  let picked = -1;
  if (next) {
    selection.pick(next);
    picked = selection.revision();
  }
  await edit(
    removeTabOp(tabId, available, seen, (base) => {
      if (!next || !selection.active() || selection.revision() !== picked) return;
      const there = neighbourSidebarTab(visibleSidebarTabs(base, available).map((own) => own.id), tabId);
      if (there && there !== next) selection.pick(there);
    }),
  );
}
