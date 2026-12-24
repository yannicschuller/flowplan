import { z } from "zod";
import { useSyncExternalStore } from "react";
import { ownSettingSaved } from "@/modules/ui/own-setting-saves";
import { defaultToolbarLayout, sameToolbarLayout, toolbarLayoutOf, type ToolbarLayout } from "@/modules/shared/toolbar-layout";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

// "Formatierungsleiste anpassen" (#292, modules/shared/toolbar-layout.ts) in the
// browser: the current layout, set from the bootstrap
// (modules/app-shell/ui/workspace-app.tsx) and by the settings; the editor reads it.
// Along with it the default it falls back to – own layout → the instance's
// default → the built-in one – and whether the layout is the person's own.
type State = { layout: ToolbarLayout; standard: ToolbarLayout; custom: boolean };
const listeners = new Set<() => void>();
const fallback: State = { layout: defaultToolbarLayout(), standard: defaultToolbarLayout(), custom: false };
let current: State = fallback;
const emit = () => listeners.forEach((listener) => listener());
export function toolbarLayout(): ToolbarLayout {
  return current.layout;
}
export function toolbarLayoutState(): State {
  return current;
}
// A layout the person chose: their own unless it is the default (then it
// is stored as none, as on the server).
export function setToolbarLayoutLocal(value: JsonValue | undefined) {
  const next = toolbarLayoutOf(value, current.standard);
  const custom = !sameToolbarLayout(next, current.standard);
  if (sameToolbarLayout(next, current.layout) && custom === current.custom) return;
  current = { ...current, layout: next, custom };
  emit();
}
// The settings save each change at once, one after the other, always the
// layout as it is by then. While one is on its way, a bootstrap loaded in
// between (after the previous save) is older than what is shown here and
// is ignored.
let pending = 0;
let queue: Promise<unknown> = Promise.resolve();
// The layout the server last said it has (#945): sent along with every
// save as its `base`. The server refuses (409) a save made on an older
// layout than it stores – changed meanwhile in another tab or app.
let confirmed: ToolbarLayout = fallback.layout;
function adopt(value: JsonValue | undefined, standard?: JsonValue, custom?: boolean) {
  const nextStandard = toolbarLayoutOf(standard);
  const layout = toolbarLayoutOf(value, nextStandard);
  const nextCustom = custom ?? !sameToolbarLayout(layout, nextStandard);
  confirmed = layout;
  if (sameToolbarLayout(layout, current.layout) && sameToolbarLayout(nextStandard, current.standard) && nextCustom === current.custom) return;
  current = { layout, standard: nextStandard, custom: nextCustom };
  emit();
}
export function setToolbarLayoutFromServer(value: JsonValue | undefined, standard?: JsonValue, custom?: boolean) {
  if (pending) return;
  adopt(value, standard, custom);
}
// What the server answers: the layout as it now applies.
export type ToolbarLayoutAnswer = { toolbarLayout?: JsonValue; standard?: JsonValue; custom?: boolean } | null | undefined;
export type ToolbarLayoutSave<Answer = CommandAnswer> = {
  // Sends the layout with the base it was made on.
  save: (layout: ToolbarLayout, base: ToolbarLayout) => Promise<Answer>;
  // The layout as the server has it now (profile.toolbarLayoutState).
  reload: () => Promise<ToolbarLayoutAnswer>;
  // The change made again on that layout – for changes that name what
  // they change (a button shown or hidden, a preset, the reset); null or
  // absent: the reloaded layout is shown and the refusal passed on.
  redo?: ((fresh: ToolbarLayout, standard: ToolbarLayout) => ToolbarLayout) | null;
};
const isStale = (cause: unknown) => (z.object({ status: z.unknown().optional() }).safeParse(cause).data)?.status === 409;
// `next` at once here, then on the server; back to the previous layout
// when that fails – but refused as made on an older layout (409), the
// layout is loaded again and the change made again on it (`redo`).
export function saveToolbarLayout<Answer>(next: ToolbarLayout, { save, reload, redo }: ToolbarLayoutSave<Answer>): Promise<Answer> {
  const before = current.layout;
  setToolbarLayoutLocal(next);
  const send = async () => {
    const answer = await save(current.layout, confirmed);
    const stated = z.object({ toolbarLayout: z.json().optional() }).safeParse(answer).data;
    if (stated?.toolbarLayout !== undefined) confirmed = toolbarLayoutOf(stated.toolbarLayout, current.standard);
    return answer;
  };
  pending++;
  const done = queue.then(async () => {
    try {
      return await send();
    } catch (e) {
      if (!isStale(e)) throw e;
      const fresh = await reload();
      adopt(fresh?.toolbarLayout, fresh?.standard, fresh?.custom);
      if (!redo) throw Object.assign(Object(e), { reloaded: true });
      const reloaded = current.layout;
      setToolbarLayoutLocal(redo(reloaded, current.standard));
      try {
        return await send();
      } catch (again) {
        setToolbarLayoutLocal(reloaded);
        throw Object.assign(Object(again), { reloaded: true });
      }
    }
  });
  queue = Promise.allSettled([done]);
  return done
    .catch((e) => {
      // Reloaded: what is shown is the server's layout, not the old one.
      if (!z.object({ reloaded: z.boolean().optional() }).safeParse(e).data?.reloaded) setToolbarLayoutLocal(before);
      throw e;
    })
    .finally(() => {
      pending--;
      ownSettingSaved();
    });
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useToolbarLayout(): ToolbarLayout {
  return useSyncExternalStore(subscribe, toolbarLayout, () => fallback.layout);
}
export function useToolbarLayoutState(): State {
  return useSyncExternalStore(subscribe, toolbarLayoutState, () => fallback);
}
