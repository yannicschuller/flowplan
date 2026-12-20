// Mind maps for tests, browser specs and the UI gallery: built with the
// board's own operations (modules/whiteboards/whiteboard-mindmap.ts), so they look and are
// stored exactly as maps made on the board.
import { createMindMap, mindAddChild, mindSetFolded, type MindChange } from "../../modules/whiteboards/whiteboard-mindmap";
import type { WhiteboardItem } from "../../modules/whiteboards/whiteboard-model";

export type MindSpec = { text: string; folded?: boolean; children?: MindSpec[] };

// The items after a change, as the board writes it (undefined deletes).
export function applyMindChange(items: readonly WhiteboardItem[], change: MindChange | null): WhiteboardItem[] {
  if (!change) throw new Error("mind map change refused");
  const removed = new Set(change.remove);
  let z = Math.max(0, ...items.map((i) => i.z || 0));
  const out = items
    .filter((i) => !removed.has(i.id))
    .map((i) => {
      const props = change.set.get(i.id);
      if (!props) return i;
      const next = { ...i } as Record<string, unknown>;
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined) delete next[k];
        else next[k] = v;
      }
      return next as WhiteboardItem;
    });
  for (const a of change.add) out.push({ ...a, z: a.z ?? ++z } as WhiteboardItem);
  return out;
}

// A map from a spec: ids `${prefix}0`, `${prefix}1` … in depth-first order;
// `ids` maps each text to its topic's id.
export function buildMindMap(spec: MindSpec, at = { x: 0, y: 0 }, prefix = "mm-") {
  let n = 0;
  const ids = new Map<string, string>();
  const rootId = `${prefix}${n++}`;
  ids.set(spec.text, rootId);
  let items = applyMindChange([], createMindMap(rootId, at, spec.text));
  const folds: string[] = [];
  const add = (node: MindSpec, parentId: string) => {
    for (const child of node.children ?? []) {
      const id = `${prefix}${n++}`;
      ids.set(child.text, id);
      items = applyMindChange(items, mindAddChild(items, parentId, id));
      items = items.map((i) => (i.id === id ? { ...i, text: child.text } : i));
      add(child, id);
      if (child.folded) folds.push(id);
    }
  };
  add(spec, rootId);
  if (spec.folded) folds.push(rootId);
  for (const id of folds) items = applyMindChange(items, mindSetFolded(items, id, true));
  return { items, ids, rootId };
}

// A small map for screens: a launch plan with four branches, "Design" folded.
export const LAUNCH_PLAN: MindSpec = {
  text: "Product launch",
  children: [
    { text: "Research", children: [{ text: "Interviews" }, { text: "Competitors" }] },
    { text: "Design", folded: true, children: [{ text: "Logo" }, { text: "Colours" }, { text: "Website" }] },
    { text: "Marketing", children: [{ text: "Newsletter" }, { text: "Social media" }, { text: "Press kit" }] },
    { text: "Budget" },
  ],
};
