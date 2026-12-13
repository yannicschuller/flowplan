import { useSyncExternalStore } from "react";
import {
  ALL_PANELS_OFF,
  ALL_PANELS_ON,
  LEGACY_HIDDEN_KEY,
  panelChoiceOf,
  resolveDiscoveryPanels,
  samePanels,
  type DiscoveryPanels,
  type DiscoveryPanelsBoot,
} from "@/modules/shared/discovery-panels";

// The panels below pages and records (#191, #1015, modules/shared/discovery-panels.ts)
// in the browser: set from the bootstrap (modules/app-shell/ui/workspace-app.tsx) –
// the first one before anything renders, so a panel turned off never loads –
// and by the settings. Other tabs and devices load the bootstrap again when
// the choice changes (profile.* → profileChanged; the workspace's default →
// treeChanged).
type State = { own: Partial<DiscoveryPanels> | null; workspace: DiscoveryPanels; shown: DiscoveryPanels };
const listeners = new Set<() => void>();
const stateOf = (own: Partial<DiscoveryPanels> | null, workspace: DiscoveryPanels): State => ({ own, workspace, shown: resolveDiscoveryPanels(own, workspace) });
let current: State = stateOf(null, ALL_PANELS_ON);
let primed = false;
// A save on its way wins over a bootstrap loaded meanwhile.
let pending = 0;

function emit() {
  listeners.forEach((listener) => listener());
}
function setState(next: State) {
  const same = samePanels(next.shown, current.shown) && samePanels(next.workspace, current.workspace) && JSON.stringify(next.own) === JSON.stringify(current.own);
  if (same) return;
  current = next;
  emit();
}

// Until 0.14.1 an "off" was kept on this device only (LEGACY_HIDDEN_KEY).
function legacyHidden(): boolean {
  try {
    return globalThis.localStorage?.getItem(LEGACY_HIDDEN_KEY) === "true";
  } catch {
    return false;
  }
}
function forgetLegacy() {
  try {
    localStorage.removeItem(LEGACY_HIDDEN_KEY);
  } catch {}
}

function fromBoot(boot: Partial<DiscoveryPanelsBoot>): State {
  const workspace = resolveDiscoveryPanels(null, panelChoiceOf(boot.workspace));
  let own = panelChoiceOf(boot.own);
  // Not taken over yet (takeOverDeviceChoice): this device's "off" holds
  // meanwhile, so nothing loads before the save.
  if (!own && legacyHidden()) own = { ...ALL_PANELS_OFF };
  return stateOf(own, workspace);
}

export function discoveryPanels(): DiscoveryPanels {
  return current.shown;
}
export function discoveryPanelsState(): State {
  return current;
}
// The first bootstrap, while rendering: no listener is told.
export function primeDiscoveryPanels(boot: Partial<DiscoveryPanelsBoot> | null | undefined) {
  if (primed || !boot) return;
  primed = true;
  current = fromBoot(boot);
}
export function setDiscoveryPanelsFromServer(boot: Partial<DiscoveryPanelsBoot> | null | undefined) {
  if (pending || !boot) return;
  primed = true;
  setState(fromBoot(boot));
}

type PanelCommand =
  | { action: "profile.discoveryPanels"; discoveryPanels: DiscoveryPanels | null }
  | { action: "workspace.discoveryPanels"; workspaceId: string; discoveryPanels: DiscoveryPanels };
type Mutate<Result> = (body: PanelCommand) => Promise<Result>;
// The person's own choice (all three; null: back to the workspace's
// default): at once here, then on the server (profile.discoveryPanels, all
// devices); back to the previous one when that fails.
export async function saveOwnDiscoveryPanels<Result>(mutate: Mutate<Result>, panels: DiscoveryPanels | null) {
  const before = current;
  setState(stateOf(panels ? { ...panels } : null, current.workspace));
  pending++;
  try {
    await mutate({ action: "profile.discoveryPanels", discoveryPanels: panels });
  } catch (e) {
    setState(before);
    throw e;
  } finally {
    pending--;
  }
}
// One switch of the person: the other two keep what applies now.
export async function setOwnDiscoveryPanel<Result>(mutate: Mutate<Result>, panel: keyof DiscoveryPanels, on: boolean) {
  await saveOwnDiscoveryPanels(mutate, { ...current.shown, [panel]: on });
}
// The workspace's default (owners): here at once; the members' tabs follow
// with the bootstrap.
export async function saveWorkspaceDiscoveryPanels<Result>(mutate: Mutate<Result>, workspaceId: string, panels: DiscoveryPanels) {
  const before = current;
  setState(stateOf(current.own, { ...panels }));
  pending++;
  try {
    await mutate({ action: "workspace.discoveryPanels", workspaceId, discoveryPanels: panels });
  } catch (e) {
    setState(before);
    throw e;
  } finally {
    pending--;
  }
}

// The device's "off" from before 0.14.1 becomes the account's choice for
// all three panels, once, and is then removed. A choice the account already
// has (made on another device) is kept. Without a connection it stays for
// the next start.
let takingOver = false;
export async function takeOverDeviceChoice<Result>(mutate: Mutate<Result>, boot: Partial<DiscoveryPanelsBoot> | null | undefined) {
  if (takingOver || !boot || !legacyHidden()) return;
  if (panelChoiceOf(boot.own)) return forgetLegacy();
  takingOver = true;
  try {
    await saveOwnDiscoveryPanels(mutate, { ...ALL_PANELS_OFF });
    forgetLegacy();
  } catch {
    // Tried again with the next bootstrap.
  } finally {
    takingOver = false;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useDiscoveryPanels(): DiscoveryPanels {
  return useSyncExternalStore(subscribe, discoveryPanels, () => ALL_PANELS_ON);
}
export function useDiscoveryPanelsState(): State {
  return useSyncExternalStore(subscribe, discoveryPanelsState, () => current);
}
