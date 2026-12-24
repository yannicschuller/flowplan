import type { JsonValue } from "@/modules/shared/json-value";
import { useMemo, useSyncExternalStore } from "react";
import { ownSettingSaved } from "@/modules/ui/own-setting-saves";
import { hiddenModulesOf, moduleShownIn, sameModules, type FeatureModule, type FeatureModulesBoot } from "@/modules/instance/feature-modules";
import { resolveLevels } from "./feature-levels";
import { listDelta, type ListDelta } from "@/modules/shared/list-delta";
import { registerAiShown } from "@/modules/ui/ai-usable";

// The features switched off (#378, modules/instance/feature-modules.ts) in the browser:
// set from the bootstrap (modules/app-shell/ui/workspace-app.tsx) and by the switches
// in Settings; the entry points read it. `effective`: what the entry points
// leave out – the three levels of modules/feature-modules/feature-levels.ts (#836): what an
// administrator switched off for the instance (#386, `off`), what the
// workspace's owners switched off for the open workspace (`workspaceOff`)
// and the person's own choice, each with the blocks that need them.
type State = FeatureModulesBoot & { off: FeatureModule[]; workspaceOff: FeatureModule[]; workspaceOffBy: string | null; effective: FeatureModule[] };
const EMPTY: State = { hidden: [], own: false, standard: [], off: [], workspaceOff: [], workspaceOffBy: null, effective: [] };
const withEffective = (s: Omit<State, "effective">): State => ({ ...s, effective: resolveLevels({ instanceOff: s.off, workspaceOff: s.workspaceOff, hidden: s.hidden }).effective });
const listeners = new Set<() => void>();
let current: State = EMPTY;
let primed = false;
const emit = () => listeners.forEach((listener) => listener());

export function featureModules(): State {
  return current;
}
export function hiddenModules(): FeatureModule[] {
  return current.effective;
}
export const moduleShown = (module: FeatureModule | undefined) => moduleShownIn(current.effective, module);
// The AI entry points below this layer (modules/ui/ai-usable.ts, #1374) read it from here.
registerAiShown(() => moduleShown("ai"));
// Switched off for the instance (#386): what exists of it is read-only.
export const moduleOffHere = (module: FeatureModule | undefined) => !!module && resolveLevels({ instanceOff: current.off }).instance.includes(module);
// Switched off for the open workspace (#836): nothing new of it here; what
// exists stays editable.
export const moduleOffInWorkspace = (module: FeatureModule | undefined) =>
  !!module && resolveLevels({ instanceOff: current.off, workspaceOff: current.workspaceOff }).workspace.includes(module);

function stateOf(boot: Partial<FeatureModulesBoot> | null | undefined): State {
  return withEffective({
    hidden: hiddenModulesOf(boot?.hidden),
    own: !!boot?.own,
    standard: hiddenModulesOf(boot?.standard),
    off: hiddenModulesOf(boot?.off),
    workspaceOff: hiddenModulesOf(boot?.workspaceOff),
    workspaceOffBy: boot?.workspaceOffBy ?? null,
  });
}
const same = (a: State, b: State) =>
  a.own === b.own &&
  sameModules(a.hidden, b.hidden) &&
  sameModules(a.standard, b.standard) &&
  sameModules(a.off, b.off) &&
  sameModules(a.workspaceOff, b.workspaceOff) &&
  a.workspaceOffBy === b.workspaceOffBy;

// The first bootstrap, while the app renders for the first time: taken
// without telling anyone (nothing has read it yet), so the hidden entries
// never flash up.
export function primeFeatureModules(boot: Partial<FeatureModulesBoot> | null | undefined) {
  if (primed || !boot) return;
  primed = true;
  current = stateOf(boot);
}
// A save on its way wins over a bootstrap loaded meanwhile.
let pending = 0;
export function setFeatureModulesFromServer(boot: Partial<FeatureModulesBoot> | null | undefined) {
  if (pending || !boot) return;
  primed = true;
  const next = stateOf(boot);
  if (same(next, current)) return;
  current = next;
  emit();
}
function setLocal(raw: Omit<State, "effective">) {
  const next = withEffective(raw);
  if (same(next, current)) return;
  current = next;
  emit();
}

// The person's own choice (null: back to the instance's default): at once
// here, then on the server (profile.modules, all devices); back to the
// previous one when that fails. Saves go one after the other. Only what
// changed is sent (`hide` / `show`, #945): the server merges it into the
// list as stored, so a change made meanwhile in another tab or app stays.
// The server's answer – the merged list – is taken once no other save is
// on its way.
type ModuleChange = { action: "profile.modules" } & ({ hidden: null } | ListDelta<FeatureModule>);
type SavedChoice = { hidden?: unknown; own?: unknown; standard?: unknown };
function savedChoice<Result>(result: Result) {
  if (result == null) return;
  const reply: { modules?: unknown } = Object(result);
  const saved = reply.modules;
  if (!saved) return;
  const fields: SavedChoice = Object(saved);
  return fields;
}
let queue: Promise<unknown> = Promise.resolve();
export function saveFeatureModules<Result>(mutate: (body: Record<string, JsonValue | undefined>) => Promise<Result>, hidden: FeatureModule[] | null) {
  const before = current;
  setLocal(hidden === null ? { ...current, hidden: current.standard, own: false } : { ...current, hidden: hiddenModulesOf(hidden), own: true });
  const body: ModuleChange = hidden === null ? { action: "profile.modules", hidden: null } : { action: "profile.modules", ...listDelta(before.hidden, current.hidden) };
  pending++;
  const done = queue.then(() => mutate(body));
  queue = Promise.allSettled([done]);
  return done
    .then((result) => {
      const saved = savedChoice(result);
      if (pending === 1 && saved) setLocal({ ...current, hidden: hiddenModulesOf(saved.hidden), own: !!saved.own, standard: hiddenModulesOf(saved.standard) });
      return result;
    })
    .catch((e) => {
      setLocal(before);
      throw e;
    })
    .finally(() => {
      pending--;
      ownSettingSaved();
    });
}
// The instance's default changed (Administration → Instanz): whoever has no
// choice of their own sees it at once; `reset`: everyone was put on it
// ("Allen bestehenden Konten zuweisen"), this person as well.
export function setFeatureModulesStandard(standard: FeatureModule[], reset = false) {
  setLocal(current.own && !reset ? { ...current, standard } : { ...current, hidden: standard, own: false, standard });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
// `boot`: the bootstrap's modules where the caller has them (the workspace
// shell). The server renders with them, and hydration starts from the same
// state: otherwise the server's HTML shows every entry point (nothing hidden)
// and the switched-off ones – "Meetings" until the owners switch it on –
// vanish once the app has hydrated, moving the sidebar below them up under
// the pointer (a click on a space's "⋯" then landed on its menu's first
// item). Without it, nothing hidden until hydrated, as before.
export function useFeatureModules(boot?: Partial<FeatureModulesBoot> | null): State {
  const server = useMemo(() => (boot ? stateOf(boot) : EMPTY), [boot]);
  return useSyncExternalStore(subscribe, featureModules, () => server);
}
export function useHiddenModules(): FeatureModule[] {
  return useFeatureModules().effective;
}
// Whether an entry point of `module` shows, following the switches (#1374:
// the settings ask it for the AI's sections and parts).
export function useModuleShown(module: FeatureModule): boolean {
  return moduleShownIn(useFeatureModules().effective, module);
}
// The instance's switches changed (Administration → Instanz, #386): this
// browser follows at once.
export function setFeatureModulesOff(off: FeatureModule[]) {
  setLocal({ ...current, off: hiddenModulesOf(off) });
}
// The open workspace's switches changed (Settings → Arbeitsbereich →
// Funktionen, #836): this browser follows at once.
export function setWorkspaceModulesOff(workspaceOff: FeatureModule[], by: string | null = current.workspaceOffBy) {
  setLocal({ ...current, workspaceOff: hiddenModulesOf(workspaceOff), workspaceOffBy: by });
}
