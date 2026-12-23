// Opening the Flowlet editor (#1318, modules/flowlets/ui/flowlet-editor.tsx) from a
// block or the settings, and the word that a Flowlet was published or
// changed there. Without React, for the blocks' plain DOM code.
export const FLOWLET_EDITOR = "flowplan:flowlet-editor";
export const FLOWLETS_CHANGED = "flowplan:flowlets-changed";
// `version`: go on from this published version instead of the draft.
export type FlowletEditorTarget = { pluginId: string; version?: string };
export function openFlowletEditor(target: FlowletEditorTarget) {
  window.dispatchEvent(new CustomEvent(FLOWLET_EDITOR, { detail: target }));
}
export function flowletsChanged() {
  window.dispatchEvent(new CustomEvent(FLOWLETS_CHANGED));
}
