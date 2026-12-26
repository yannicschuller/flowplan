import { isCellText } from "@/modules/database-model/empty-value";
// Mind maps on the whiteboard (docs/specs/mind-maps.md). Pure functions over
// the board's items: no DOM, no Yjs. The board (modules/whiteboards/ui/
// mindmap.tsx) calls them and writes their changes in one transaction.
//
// A topic is a shape with `mindMap` set (WhiteboardItem, modules/whiteboards/whiteboard-
// model.ts). The tree is read from `mindParent`/`mindOrder`/`mindSide`,
// repaired when concurrent edits left it impossible (§6.1 of the spec), and
// laid out from the central topic's stored x/y and every topic's stored w/h.
// Lines are not stored: applyMindLayout() adds them to the view as
// connectors marked `mindLine`.
//
// CONTRACT – the signatures and documented behaviour below are what the
// board, the readers (export, minimap, MCP, AI, search) and the tests rely
// on. Change them only together with their callers.
import { anchorPoint, type AnchorSide, type ConnectorAnchor, type MindLayout, type WhiteboardItem } from "./whiteboard-model";
import { plainText } from "./whiteboard-richtext";
import { NEW_TEXT_FIT } from "./whiteboard-text-fit";
import { isMindLine, isMindTopic, MIND_LAYOUTS, MIND_LINE_PREFIX, mindIndent } from "./whiteboard-mind-kind";

// What an item is and how deep text indents: modules/whiteboards/whiteboard-mind-kind.ts.
export { isMindLine, isMindRoot, isMindTopic, MIND_LAYOUTS, MIND_LINE_PREFIX, MIND_TEXT_DEPTH, mindIndent } from "./whiteboard-mind-kind";

export type Side = "left" | "right";
// Folding as one viewer sees it: topic id → folded. People who may not edit
// fold on their own screen only (spec §4.4); absent: the stored mindFolded.
export type FoldOverride = ReadonlyMap<string, boolean>;

// Gaps of the layout, in board units.
export const MIND_GAP = { level: 64, rootLevel: 90, sibling: 14, branch: 26 } as const;
// Widths of new topics by depth (0 = central topic); heights grow with the
// text (textFit "grow").
export const MIND_TOPIC_WIDTH = [220, 170, 150] as const;

export type MindTree = {
  rootId: string;
  layout: MindLayout;
  // Every topic of the map, the central one included, depth-first in order.
  order: string[];
  // child → parent, repaired: every non-root topic has a parent in the map.
  parent: Map<string, string>;
  // parent → children, sorted by mindOrder, then id.
  children: Map<string, string[]>;
  // 0 for the central topic.
  depth: Map<string, number>;
  // The side of every non-root topic (its main branch's side). In "right"
  // and "down" layouts every topic is "right".
  side: Map<string, Side>;
  // The main branch (depth-1 topic) every non-root topic belongs to; its
  // index among the main branches picks the branch colour.
  branch: Map<string, string>;
  // Topics whose stored parent was replaced by the repair (spec §6.1).
  repaired: string[];
};

// ---- Small helpers ----

// Ids compare by code unit, the same on every client (not localeCompare).
const cmpId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const num = (v: number | undefined, fallback = 0) => (v !== undefined && Number.isFinite(v) ? v : fallback);
const orderOf = (item: Pick<WhiteboardItem, "mindOrder"> | undefined) => num(item?.mindOrder);
const storedSide = (item: Pick<WhiteboardItem, "mindSide"> | undefined): Side => (item?.mindSide === "left" ? "left" : "right");
const layoutOf = (item: Pick<WhiteboardItem, "mindLayout"> | undefined): MindLayout =>
  MIND_LAYOUTS.find((layout) => layout === item?.mindLayout) ?? "both";
// Topics are read from items with a map; lines that slipped into the items
// (a view fed back) are never topics.
const topicItem = (item: WhiteboardItem) => isMindTopic(item) && !isMindLine(item);

// Breaks every cycle of `parent` among `ids` (a node pointing into the
// cycle or at a root reaches the end): in each cycle the smallest id is
// handed to `cut`, which must give it a parent outside the cycle (or none).
// Deterministic: the cycles are the same whatever order they are found in.
function breakCycles(ids: readonly string[], parent: Map<string, string>, cut: (id: string) => void) {
  // 0 unseen, 1 on the current path, 2 known to end.
  const state = new Map<string, number>();
  for (const start of [...ids].sort(cmpId)) {
    if (state.get(start)) continue;
    const path: string[] = [];
    let at: string | undefined = start;
    while (at !== undefined && parent.has(at) && !state.get(at)) {
      state.set(at, 1);
      path.push(at);
      at = parent.get(at);
    }
    if (at !== undefined && state.get(at) === 1) {
      const cycle = path.slice(path.indexOf(at));
      cut(cycle.reduce((min, id) => (cmpId(id, min) < 0 ? id : min)));
    }
    for (const id of path) state.set(id, 2);
  }
}

// The tree below `rootId` from a repaired parent map.
function buildTree(
  rootId: string,
  layout: MindLayout,
  members: readonly string[],
  parent: Map<string, string>,
  byId: ReadonlyMap<string, WhiteboardItem>,
  repaired: string[],
): MindTree {
  const children = new Map<string, string[]>();
  for (const id of members) children.set(id, []);
  for (const id of members) {
    const p = parent.get(id);
    if (p !== undefined) children.get(p)?.push(id);
  }
  for (const list of children.values())
    if (list.length > 1) list.sort((a, b) => orderOf(byId.get(a)) - orderOf(byId.get(b)) || cmpId(a, b));
  const order: string[] = [];
  const depth = new Map<string, number>([[rootId, 0]]);
  const side = new Map<string, Side>();
  const branch = new Map<string, string>();
  const treeParent = new Map<string, string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    order.push(id);
    const kids = children.get(id)!;
    const d = depth.get(id)! + 1;
    for (let i = kids.length - 1; i >= 0; i--) {
      const k = kids[i];
      treeParent.set(k, id);
      depth.set(k, d);
      if (d === 1) {
        side.set(k, layout === "both" ? storedSide(byId.get(k)) : "right");
        branch.set(k, k);
      } else {
        side.set(k, side.get(id)!);
        branch.set(k, branch.get(id)!);
      }
      stack.push(k);
    }
  }
  return { rootId, layout, order, parent: treeParent, children, depth, side, branch, repaired: repaired.sort(cmpId) };
}

// Every map on the board, by central topic. Repair (spec §6.1), never
// throwing and never dropping a topic:
// - parent missing or of another map → hangs from the central topic;
// - cycle → the topic with the smallest id in the cycle hangs from the
//   central topic;
// - topics whose central topic is gone: each topic without a valid parent in
//   its map becomes the central topic of a map of its own (its id is the
//   rootId; descendants follow it). A cycle there: its smallest id does.
// A topic of depth 1 without mindSide gets "right".
export function mindTrees(items: readonly WhiteboardItem[]): Map<string, MindTree> {
  const byId = new Map<string, WhiteboardItem>();
  const groups = new Map<string, string[]>();
  for (const item of items) {
    if (!topicItem(item) || byId.has(item.id)) continue;
    byId.set(item.id, item);
    const list = groups.get(item.mindMap!);
    if (list) list.push(item.id);
    else groups.set(item.mindMap!, [item.id]);
  }
  const out = new Map<string, MindTree>();
  for (const [mapId, members] of groups) {
    const rootItem = byId.get(mapId);
    const hasRoot = !!rootItem && rootItem.mindMap === mapId;
    const inMap = new Set(members);
    const parent = new Map<string, string>();
    const repaired: string[] = [];
    const roots: string[] = hasRoot ? [mapId] : [];
    for (const id of members) {
      if (id === mapId && hasRoot) continue;
      const p = byId.get(id)!.mindParent;
      if (isCellText(p) && p !== id && inMap.has(p)) parent.set(id, p);
      else if (hasRoot) {
        parent.set(id, mapId);
        repaired.push(id);
      } else {
        roots.push(id);
        repaired.push(id);
      }
    }
    breakCycles([...parent.keys()], parent, (id) => {
      repaired.push(id);
      if (hasRoot) parent.set(id, mapId);
      else {
        parent.delete(id);
        roots.push(id);
      }
    });
    if (roots.length === 1) {
      out.set(roots[0], buildTree(roots[0], layoutOf(byId.get(roots[0])), members, parent, byId, repaired));
      continue;
    }
    // Several maps from one group: split the members by the root they reach.
    const rootOf = new Map<string, string>(roots.map((r) => [r, r]));
    const find = (id: string): string => {
      const path: string[] = [];
      let at = id;
      while (!rootOf.has(at)) {
        path.push(at);
        at = parent.get(at)!;
      }
      const r = rootOf.get(at)!;
      for (const p of path) rootOf.set(p, r);
      return r;
    };
    const split = new Map<string, string[]>(roots.map((r) => [r, []]));
    for (const id of members) split.get(find(id))!.push(id);
    for (const r of [...roots].sort(cmpId)) {
      const part = split.get(r)!;
      const set = new Set(part);
      out.set(r, buildTree(r, layoutOf(byId.get(r)), part, parent, byId, repaired.filter((id) => set.has(id))));
    }
  }
  return out;
}

type Index = { byId: Map<string, WhiteboardItem>; trees: Map<string, MindTree>; treeOf: Map<string, MindTree> };
function indexOf(items: readonly WhiteboardItem[]): Index {
  const byId = new Map<string, WhiteboardItem>();
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
  const trees = mindTrees(items);
  const treeOf = new Map<string, MindTree>();
  for (const tree of trees.values()) for (const id of tree.order) treeOf.set(id, tree);
  return { byId, trees, treeOf };
}

// The tree a topic belongs to.
export function mindTreeOf(items: readonly WhiteboardItem[], id: string): MindTree | undefined {
  return indexOf(items).treeOf.get(id);
}
// The topic and every descendant, in tree order, folded ones included.
export function mindBranchIds(tree: MindTree, id: string): string[] {
  if (!tree.children.has(id)) return [];
  const out: string[] = [];
  const stack = [id];
  while (stack.length) {
    const at = stack.pop()!;
    out.push(at);
    const kids = tree.children.get(at)!;
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}
// The items plus the whole branch of every topic among them, folded topics
// included (taken from `stored`, where the view leaves them out), for what
// keeps a map: templates, copies. Lines are dropped.
export function mindWithBranches(list: readonly WhiteboardItem[], stored: readonly WhiteboardItem[]): WhiteboardItem[] {
  const plain = list.filter((i) => !isMindLine(i));
  if (!plain.some(isMindTopic)) return plain;
  const ix = indexOf(stored);
  const out = new Map(plain.map((i) => [i.id, i]));
  for (const item of plain) {
    const tree = isMindTopic(item) ? ix.treeOf.get(item.id) : undefined;
    if (tree) for (const id of mindBranchIds(tree, item.id)) if (!out.has(id)) out.set(id, ix.byId.get(id)!);
  }
  return [...out.values()];
}
// Whether a topic is folded for this viewer.
export function mindFolded(item: Pick<WhiteboardItem, "id" | "mindFolded">, own?: FoldOverride): boolean {
  const mine = own?.get(item.id);
  return mine === true || mine === false ? mine : item.mindFolded === true;
}
// How many topics a folded topic hides (all descendants), 0 when open.
export function mindHiddenCount(items: readonly WhiteboardItem[], id: string, own?: FoldOverride): number {
  const { byId, treeOf } = indexOf(items);
  const tree = treeOf.get(id);
  const item = byId.get(id);
  if (!tree || !item || !mindFolded(item, own)) return 0;
  return mindBranchIds(tree, id).length - 1;
}

// ---- Layout ----

// The shown topics in tree order (descendants of folded topics left out).
function shownOrder(byId: ReadonlyMap<string, WhiteboardItem>, tree: MindTree, own?: FoldOverride): string[] {
  const out: string[] = [];
  const stack = [tree.rootId];
  while (stack.length) {
    const id = stack.pop()!;
    out.push(id);
    if (mindFolded(byId.get(id)!, own)) continue;
    const kids = tree.children.get(id)!;
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

// Exact (unrounded) boxes of the shown topics.
type Box = { x: number; y: number; w: number; h: number };
function layoutBoxes(byId: ReadonlyMap<string, WhiteboardItem>, tree: MindTree, own?: FoldOverride): Map<string, Box> {
  const shown = shownOrder(byId, tree, own);
  const size = (id: string) => {
    const item = byId.get(id)!;
    return { w: Math.max(0, num(item.w)), h: Math.max(0, num(item.h)) };
  };
  const open = (id: string) => (mindFolded(byId.get(id)!, own) ? [] : tree.children.get(id)!);
  const down = tree.layout === "down";
  // Across the axis of growth: height of a subtree in "both"/"right", width in "down".
  const across = (id: string) => (down ? size(id).w : size(id).h);
  const gapOf = (parent: string) => (down ? MIND_GAP.branch : tree.depth.get(parent) === 0 ? MIND_GAP.branch : MIND_GAP.sibling);
  const levelOf = (parent: string) => (tree.depth.get(parent) === 0 ? MIND_GAP.rootLevel : MIND_GAP.level);
  const extent = new Map<string, number>();
  const stackOf = (list: readonly string[], gap: number) => {
    let s = 0;
    for (const k of list) s += extent.get(k)!;
    return s + Math.max(0, list.length - 1) * gap;
  };
  for (let i = shown.length - 1; i >= 0; i--) {
    const id = shown[i];
    extent.set(id, Math.max(across(id), stackOf(open(id), gapOf(id))));
  }
  const root = byId.get(tree.rootId)!;
  const boxes = new Map<string, Box>([[tree.rootId, { x: num(root.x), y: num(root.y), ...size(tree.rootId) }]]);
  for (const id of shown) {
    const kids = open(id);
    if (!kids.length) continue;
    const box = boxes.get(id)!;
    const gap = gapOf(id),
      level = levelOf(id);
    if (down) {
      const y = box.y + box.h + level;
      let left = box.x + box.w / 2 - stackOf(kids, gap) / 2;
      for (const k of kids) {
        const s = size(k),
          ext = extent.get(k)!;
        boxes.set(k, { x: left + ext / 2 - s.w / 2, y, ...s });
        left += ext + gap;
      }
      continue;
    }
    const mid = box.y + box.h / 2;
    const columns: [readonly string[], number][] =
      id === tree.rootId && tree.layout === "both"
        ? [
            [kids.filter((k) => tree.side.get(k) === "right"), 1],
            [kids.filter((k) => tree.side.get(k) === "left"), -1],
          ]
        : [[kids, id !== tree.rootId && tree.side.get(id) === "left" ? -1 : 1]];
    for (const [list, dir] of columns) {
      const edge = dir > 0 ? box.x + box.w + level : box.x - level;
      let top = mid - stackOf(list, gap) / 2;
      for (const k of list) {
        const s = size(k),
          ext = extent.get(k)!;
        boxes.set(k, { x: dir > 0 ? edge : edge - s.w, y: top + ext / 2 - s.h / 2, ...s });
        top += ext + gap;
      }
    }
  }
  return boxes;
}

// Positions of the shown topics of one map (folded descendants left out):
// top-left x/y, rounded to whole units. The central topic keeps its stored
// x/y.
// - "both": main branches by their side, children stacked outwards; each
//   subtree as high as its shown leaves need, centred on its parent.
// - "right": everything to the right.
// - "down": an org chart; children side by side below their parent.
export function mindLayoutPositions(
  items: readonly WhiteboardItem[],
  tree: MindTree,
  own?: FoldOverride,
): Map<string, { x: number; y: number }> {
  const byId = new Map<string, WhiteboardItem>();
  for (const item of items) if (!byId.has(item.id)) byId.set(item.id, item);
  return positionsOf(byId, tree, own);
}
function positionsOf(byId: ReadonlyMap<string, WhiteboardItem>, tree: MindTree, own?: FoldOverride) {
  const out = new Map<string, { x: number; y: number }>();
  for (const [id, b] of layoutBoxes(byId, tree, own))
    out.set(id, id === tree.rootId ? { x: b.x, y: b.y } : { x: Math.round(b.x), y: Math.round(b.y) });
  return out;
}

const sideMidpoint = (side: AnchorSide): ConnectorAnchor =>
  side === "top" ? { x: 0.5, y: 0, side } : side === "bottom" ? { x: 0.5, y: 1, side } : side === "left" ? { x: 0, y: 0.5, side } : { x: 1, y: 0.5, side };
// The colour of a branch's lines: its main branch's stroke when it has one
// (a branch recoloured, or reordered after it was created), else the colour
// of its place among the main branches.
function branchStroke(tree: MindTree, byId: ReadonlyMap<string, WhiteboardItem>, mainId: string): string {
  const stroke = byId.get(mainId)?.stroke;
  if (isCellText(stroke) && /^#[0-9a-f]{3,8}$/i.test(stroke)) return stroke;
  return mindBranchColor(tree.children.get(tree.rootId)!.indexOf(mainId));
}

// The view of the board (used where the board reads its items, next to
// applyRackLayout, and by every reader that draws or exports a board):
// - topics get their laid-out x/y;
// - descendants of folded topics are left out;
// - for every shown non-root topic a line is added: a connector with id
//   MIND_LINE_PREFIX + topic id, mindLine: true, from { id: parent } and
//   to { id: topic } with anchors on the facing sides (left/right, or
//   bottom/top in "down"), route "curved", no arrows, strokeWidth 3 to main
//   branches and 2 below, stroke = the branch colour (the main branch's
//   stroke, else mindBranchColor of its place), z just below the lower of
//   its two topics (min z − 0.5);
// - other items unchanged, in the same order (lines inserted right after
//   the last topic of their map). Mind lines already in `items` are
//   dropped (they are made again).
// Boards without topics are returned as they are (same array).
export function applyMindLayout(items: WhiteboardItem[], own?: FoldOverride): WhiteboardItem[] {
  let any = false;
  for (const item of items)
    if (isMindTopic(item)) {
      any = true;
      break;
    }
  if (!any) return items;
  const { byId, trees, treeOf } = indexOf(items);
  const placed = new Map<string, WhiteboardItem>();
  const lines = new Map<MindTree, WhiteboardItem[]>();
  for (const tree of trees.values()) {
    const boxes = layoutBoxes(byId, tree, own);
    for (const [id, b] of boxes) {
      const item = byId.get(id)!;
      const x = id === tree.rootId ? b.x : Math.round(b.x),
        y = id === tree.rootId ? b.y : Math.round(b.y);
      placed.set(id, item.x === x && item.y === y ? item : { ...item, x, y });
    }
    const out: WhiteboardItem[] = [];
    const down = tree.layout === "down";
    for (const id of tree.order) {
      if (id === tree.rootId || !boxes.has(id)) continue;
      const parentId = tree.parent.get(id)!;
      const parent = placed.get(parentId)!,
        topic = placed.get(id)!;
      const left = tree.side.get(id) === "left";
      const fromAnchor = sideMidpoint(down ? "bottom" : left ? "left" : "right");
      const toAnchor = sideMidpoint(down ? "top" : left ? "right" : "left");
      const a = anchorPoint(parent, fromAnchor),
        b = anchorPoint(topic, toAnchor);
      out.push({
        id: MIND_LINE_PREFIX + id,
        type: "connector",
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        z: Math.min(num(parent.z), num(topic.z)) - 0.5,
        from: { id: parentId, x: Math.round(a.x), y: Math.round(a.y), anchor: fromAnchor },
        to: { id, x: Math.round(b.x), y: Math.round(b.y), anchor: toAnchor },
        route: "curved",
        startArrow: false,
        endArrow: false,
        stroke: branchStroke(tree, byId, tree.branch.get(id)!),
        strokeWidth: tree.depth.get(id) === 1 ? 3 : 2,
        mindLine: true,
      });
    }
    lines.set(tree, out);
  }
  // Where each map's lines go: after its last topic in the items.
  const lastAt = new Map<number, MindTree[]>();
  const seen = new Map<MindTree, number>();
  items.forEach((item, i) => {
    const tree = topicItem(item) && byId.get(item.id) === item ? treeOf.get(item.id) : undefined;
    if (tree) seen.set(tree, i);
  });
  for (const [tree, i] of seen) {
    const list = lastAt.get(i);
    if (list) list.push(tree);
    else lastAt.set(i, [tree]);
  }
  const result: WhiteboardItem[] = [];
  items.forEach((item, i) => {
    if (isMindLine(item)) return;
    if (topicItem(item) && byId.get(item.id) === item) {
      const shown = placed.get(item.id);
      if (shown) result.push(shown);
    } else result.push(item);
    for (const tree of lastAt.get(i) || []) result.push(...lines.get(tree)!);
  });
  return result;
}

// ---- Style ----

export type TopicStyle = Pick<WhiteboardItem, "shape" | "fill" | "stroke" | "strokeWidth" | "textColor" | "fontSize" | "bold" | "w">;
// Branch colours: mid tones (lines and outlines readable on the light and
// the dark canvas, none dark enough to be turned into light ink) with the
// light tints of the existing mind-map fills (MINDMAP_FILLS, mindmapFills).
export const MIND_BRANCH_COLORS = [
  { stroke: "#1c7ed6", fill: "#dbe4ff" },
  { stroke: "#2f9e44", fill: "#d3f9d8" },
  { stroke: "#e8590c", fill: "#ffe8cc" },
  { stroke: "#7048e8", fill: "#e5dbff" },
  { stroke: "#e03131", fill: "#ffe3e3" },
  { stroke: "#0c8599", fill: "#c5f6fa" },
  { stroke: "#c2255c", fill: "#ffdeeb" },
] as const;
// The central topic: the accent, with white text.
export const MIND_ROOT_COLOR = "#4f52d9";
// The colour of a main branch by its index (stable: from the branch's
// position among the main branches when it was created is not stored, so
// the index is the branch's place in tree order). Readable on the light and
// on the dark canvas.
export function mindBranchColor(index: number): string {
  return branchColors(index).stroke;
}
// The colour for a new main branch: the palette entry the map's main
// branches use least, the first of them on a tie, so neighbouring branches
// differ even after branches were moved or removed.
function freshBranchIndex(ix: Index, tree: MindTree): number {
  const uses = MIND_BRANCH_COLORS.map(() => 0);
  for (const id of tree.children.get(tree.rootId) ?? []) {
    const stroke = ix.byId.get(id)?.stroke;
    const i = MIND_BRANCH_COLORS.findIndex((c) => c.stroke === stroke);
    if (i >= 0) uses[i]++;
  }
  return uses.indexOf(Math.min(...uses));
}
function branchColors(index: number) {
  const n = MIND_BRANCH_COLORS.length;
  const i = Number.isFinite(index) ? Math.trunc(index) : 0;
  return MIND_BRANCH_COLORS[((i % n) + n) % n];
}
// The font size of new topics by depth.
export const mindFontSize = (depth: number) => (depth <= 0 ? 20 : depth === 1 ? 16 : 14);
// The height of a new topic: one line of text at its font size (with the
// text box's padding; 56 for 16px, as new shapes of the board).
export const mindTopicHeight = (fontSize: number) => Math.round(fontSize * 1.5 + 32);
// The look of a new topic: central topic (depth 0) bold and filled with the
// accent, main branches (depth 1) bold, deeper topics plain; the fill a
// light tint of the branch colour, the stroke the branch colour.
export function mindTopicStyle(depth: number, branchIndex: number): TopicStyle {
  const w = MIND_TOPIC_WIDTH[Math.max(0, Math.min(2, depth))];
  if (depth <= 0)
    return { "shape": "rounded", fill: MIND_ROOT_COLOR, stroke: MIND_ROOT_COLOR, strokeWidth: 2, textColor: "#ffffff", fontSize: mindFontSize(0), bold: true, w };
  const c = branchColors(branchIndex);
  const style: TopicStyle = { "shape": "rounded", fill: c.fill, stroke: c.stroke, strokeWidth: 2, textColor: "#1f2937", fontSize: mindFontSize(depth), w };
  if (depth === 1) style.bold = true;
  return style;
}

// ---- Changes ----

// What an operation changes, written by the caller in one transaction (one
// undo step). `set` values of undefined delete the key. Every change also
// carries x/y for topics whose laid-out place moved, so stored positions stay
// close to what is shown (spec §6). `select`: what to select afterwards;
// `edit`: open the text editor on it (new topics).
export type MindChange = {
  add: (Omit<WhiteboardItem, "z"> & { z?: number })[];
  set: Map<string, Partial<WhiteboardItem>>;
  remove: string[];
  select?: string;
  edit?: boolean;
};

type Draft = MindChange;
const draft = (): Draft => ({ add: [], set: new Map(), remove: [] });
function patch(d: Draft, id: string, props: Partial<WhiteboardItem>) {
  const was = d.set.get(id);
  d.set.set(id, was ? { ...was, ...props } : { ...props });
}
// The items after a change (z of new items: 0; only for the layout).
function applied(items: readonly WhiteboardItem[], d: Draft): WhiteboardItem[] {
  const removed = new Set(d.remove);
  const out: WhiteboardItem[] = [];
  for (const item of items) {
    if (removed.has(item.id)) continue;
    const props = d.set.get(item.id);
    if (!props) {
      out.push(item);
      continue;
    }
    const next = { ...item };
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined) Reflect.deleteProperty(next, k);
      else Reflect.set(next, k, v);
    }
    out.push(next);
  }
  for (const a of d.add) out.push({ z: 0, ...a });
  return out;
}
// Completes a change: stores the repaired parent of every topic it touches
// (spec §6.1), then x/y of every topic of the affected maps whose laid-out
// place differs from the stored one (locked topics keep theirs; new topics
// get theirs in `add`).
function finish(items: readonly WhiteboardItem[], ix: Index, tree: MindTree | undefined, d: Draft): MindChange {
  if (tree && ix.byId.get(tree.rootId)?.mindMap === tree.rootId)
    for (const id of tree.repaired) {
      const props = d.set.get(id);
      if (props && !("mindParent" in props) && !d.remove.includes(id)) patch(d, id, { mindParent: tree.parent.get(id) });
    }
  const after = applied(items, d);
  const ax = indexOf(after);
  const touched = new Set<MindTree>();
  for (const id of tree?.order || []) {
    const t = ax.treeOf.get(id);
    if (t) touched.add(t);
  }
  for (const a of d.add) {
    const t = ax.treeOf.get(a.id);
    if (t) touched.add(t);
  }
  const added = new Map(d.add.map((a) => [a.id, a]));
  for (const t of touched) {
    for (const [id, p] of positionsOf(ax.byId, t)) {
      const item = ax.byId.get(id)!;
      if (item.x === p.x && item.y === p.y) continue;
      const fresh = added.get(id);
      if (fresh) {
        fresh.x = p.x;
        fresh.y = p.y;
      } else if (!item.locked) patch(d, id, { x: p.x, y: p.y });
    }
  }
  return d;
}

// mindOrder values for `list`, the siblings in the order wanted. `fresh`
// ids get new values (evenly between their known neighbours, the midpoint
// for one); `proposal` is tried first. When that does not sort (equal
// values, floating point exhausted) the whole list is numbered 1..n.
// Returns only the values that change.
function settleOrders(
  byId: ReadonlyMap<string, WhiteboardItem>,
  list: readonly string[],
  fresh: ReadonlySet<string>,
  proposal?: ReadonlyMap<string, number>,
): Map<string, number> {
  const sorted = (val: (id: string) => number) => {
    for (let i = 1; i < list.length; i++) {
      const a = val(list[i - 1]),
        b = val(list[i]);
      if (!(a < b || (a === b && cmpId(list[i - 1], list[i]) < 0))) return false;
    }
    return true;
  };
  const stored = (id: string) => orderOf(byId.get(id));
  const changes = (val: (id: string) => number) => {
    const out = new Map<string, number>();
    for (const id of list) {
      const v = val(id);
      if (fresh.has(id) || !byId.has(id) || stored(id) !== v) out.set(id, v);
    }
    return out;
  };
  if (proposal) {
    const val = (id: string) => proposal.get(id) ?? stored(id);
    if (sorted(val)) return changes(val);
  }
  const filled = new Map<string, number>();
  for (let i = 0; i < list.length; ) {
    if (!fresh.has(list[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < list.length && fresh.has(list[j])) j++;
    const k = j - i;
    const a = i > 0 ? stored(list[i - 1]) : undefined,
      b = j < list.length ? stored(list[j]) : undefined;
    for (let n = 0; n < k; n++)
      filled.set(list[i + n], a !== undefined && b !== undefined ? a + ((b - a) * (n + 1)) / (k + 1) : a !== undefined ? a + n + 1 : b !== undefined ? b - (k - n) : n + 1);
    i = j;
  }
  const val = (id: string) => filled.get(id) ?? stored(id);
  if (sorted(val)) return changes(val);
  const renumbered = new Map(list.map((id, i) => [id, i + 1]));
  return changes((id) => renumbered.get(id)!);
}
function writeOrders(d: Draft, orders: Map<string, number>) {
  for (const [id, order] of orders) {
    const fresh = d.add.find((a) => a.id === id);
    if (fresh) fresh.mindOrder = order;
    else patch(d, id, { mindOrder: order });
  }
}
// Siblings on the same side (main branches: of the same side).
function sameSide(tree: MindTree, id: string): string[] {
  const p = tree.parent.get(id);
  if (p === undefined) return [];
  const kids = tree.children.get(p)!;
  return p === tree.rootId ? kids.filter((k) => tree.side.get(k) === tree.side.get(id)) : kids;
}
const branchLocked = (ix: Index, tree: MindTree, id: string) => mindBranchIds(tree, id).some((x) => ix.byId.get(x)?.locked);
// The side with fewer shown leaves among the main branches (ties: right),
// by stored sides and folding.
function lighterSide(ix: Index, tree: MindTree): Side {
  const leaves = new Map<string, number>();
  for (let i = tree.order.length - 1; i >= 0; i--) {
    const id = tree.order[i];
    const kids = tree.children.get(id)!;
    leaves.set(id, !kids.length || ix.byId.get(id)!.mindFolded === true ? 1 : kids.reduce((s, k) => s + leaves.get(k)!, 0));
  }
  let left = 0,
    right = 0;
  for (const k of tree.children.get(tree.rootId)!) {
    if (storedSide(ix.byId.get(k)) === "left") left += leaves.get(k)!;
    else right += leaves.get(k)!;
  }
  return left < right ? "left" : "right";
}
// A new, empty topic under `parentId` (style from its main branch).
function newTopic(ix: Index, tree: MindTree, parentId: string, id: string, side: Side | undefined): Omit<WhiteboardItem, "z"> {
  const parent = ix.byId.get(parentId)!;
  const depth = tree.depth.get(parentId)! + 1;
  let style: TopicStyle;
  if (depth === 1) style = mindTopicStyle(1, freshBranchIndex(ix, tree));
  else {
    const main = ix.byId.get(tree.branch.get(parentId) ?? parentId);
    const index = tree.children.get(tree.rootId)!.indexOf(tree.branch.get(parentId) ?? parentId);
    style = mindTopicStyle(depth, index);
    if (isCellText(main?.stroke)) style.stroke = main.stroke;
    if (isCellText(main?.fill)) style.fill = main.fill;
  }
  const topic: Omit<WhiteboardItem, "z"> = {
    id,
    type: "shape",
    ...style,
    x: num(parent.x),
    y: num(parent.y),
    w: style.w!,
    h: mindTopicHeight(style.fontSize!),
    text: "",
    textFit: NEW_TEXT_FIT,
    mindMap: parent.mindMap,
    mindParent: parentId,
  };
  if (depth === 1) topic.mindSide = side ?? "right";
  return topic;
}

// A new map: one central topic at `at` (its centre), text as given, layout
// "both". `id` becomes the topic's id and the map's id.
export function createMindMap(id: string, at: { x: number; y: number }, text: string): MindChange {
  const style = mindTopicStyle(0, 0);
  const h = mindTopicHeight(style.fontSize!);
  return {
    add: [
      {
        id,
        type: "shape",
        ...style,
        x: Math.round(num(at.x) - style.w! / 2),
        y: Math.round(num(at.y) - h / 2),
        w: style.w!,
        h,
        text,
        textFit: NEW_TEXT_FIT,
        mindMap: id,
        mindLayout: "both",
      },
    ],
    set: new Map(),
    remove: [],
    select: id,
    edit: true,
  };
}
// A new, empty child at the end of `parentId`'s children; unfolds the parent
// (also a locked one: folding is not editing). A new main branch goes to the
// side with fewer shown leaves (stored sides, in every layout; ties: right).
// Selected and edited. null when `parentId` is not a topic.
export function mindAddChild(items: readonly WhiteboardItem[], parentId: string, newId: string): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(parentId);
  if (!tree || ix.byId.has(newId)) return null;
  const d = draft();
  const side = parentId === tree.rootId ? lighterSide(ix, tree) : undefined;
  d.add.push(newTopic(ix, tree, parentId, newId, side));
  if (ix.byId.get(parentId)!.mindFolded) patch(d, parentId, { mindFolded: false });
  const list = [...tree.children.get(parentId)!, newId];
  writeOrders(d, settleOrders(ix.byId, list, new Set([newId])));
  d.select = newId;
  d.edit = true;
  return finish(items, ix, tree, d);
}
// A new, empty sibling right after `ofId` (same side). On the central topic:
// a new main branch, as mindAddChild. Selected and edited.
export function mindAddSibling(items: readonly WhiteboardItem[], ofId: string, newId: string): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(ofId);
  if (!tree || ix.byId.has(newId)) return null;
  if (ofId === tree.rootId) return mindAddChild(items, ofId, newId);
  const d = draft();
  const parentId = tree.parent.get(ofId)!;
  d.add.push(newTopic(ix, tree, parentId, newId, parentId === tree.rootId ? storedSide(ix.byId.get(ofId)) : undefined));
  const list = [...tree.children.get(parentId)!];
  list.splice(list.indexOf(ofId) + 1, 0, newId);
  writeOrders(d, settleOrders(ix.byId, list, new Set([newId])));
  d.select = newId;
  d.edit = true;
  return finish(items, ix, tree, d);
}
// The look a topic's level gives it (font size, bold) and the colours of the
// branch it belongs to, for `id` and its branch after it moved to `depth`.
// A topic that becomes a main branch takes a new branch colour; one that
// moves into another branch takes that branch's colours. Only what differs is
// written.
function restyleBranch(ix: Index, tree: MindTree, d: Draft, id: string, depth: number, colors: { fill?: string; stroke?: string }) {
  const shift = depth - (tree.depth.get(id) ?? depth);
  for (const t of mindBranchIds(tree, id)) {
    const item = ix.byId.get(t);
    if (!item) continue;
    const level = (tree.depth.get(t) ?? 0) + shift;
    const want: Partial<WhiteboardItem> = { fontSize: mindFontSize(level), bold: level === 1 ? true : undefined, ...colors };
    const props: Partial<WhiteboardItem> = {};
    for (const key of ["fontSize", "bold", "fill", "stroke"] as const) {
      if (!(key in want)) continue;
      const value = want[key];
      if (item[key] !== value && (value !== undefined || key in item)) Reflect.set(props, key, value);
    }
    if (Object.keys(props).length) patch(d, t, props);
  }
}
// The colours of a branch: its main branch topic's, or a new branch colour.
function branchColorsFor(ix: Index, tree: MindTree, under: string) {
  if (under === tree.rootId) {
    const c = mindTopicStyle(1, freshBranchIndex(ix, tree));
    return { fill: c.fill, stroke: c.stroke };
  }
  const main = ix.byId.get(tree.branch.get(under) ?? under);
  const colors: Pick<WhiteboardItem, "fill" | "stroke"> = {};
  if (isCellText(main?.fill)) colors.fill = main.fill;
  if (isCellText(main?.stroke)) colors.stroke = main.stroke;
  return colors;
}
// Moves topic `id` (with its branch) under `parentId` at `index` of its
// children, with the side it gets there.
function reparent(ix: Index, tree: MindTree, d: Draft, id: string, parentId: string, list: string[]) {
  const item = ix.byId.get(id)!;
  const props: Partial<WhiteboardItem> = {};
  if (item.mindParent !== parentId) props.mindParent = parentId;
  if (parentId !== tree.rootId && item.mindSide !== undefined) props.mindSide = undefined;
  if (Object.keys(props).length) patch(d, id, props);
  writeOrders(d, settleOrders(ix.byId, list, new Set([id])));
}
// One level up (spec §4.3): becomes its parent's sibling, right after it;
// a topic that becomes a main branch takes its old parent's side. null for
// the central topic and main branches, or when a locked topic is involved
// (in its branch: the branch moves).
export function mindPromote(items: readonly WhiteboardItem[], id: string): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree || (tree.depth.get(id) ?? 0) < 2 || branchLocked(ix, tree, id)) return null;
  const d = draft();
  const p = tree.parent.get(id)!,
    g = tree.parent.get(p)!;
  const list = tree.children.get(g)!.filter((k) => k !== id);
  list.splice(list.indexOf(p) + 1, 0, id);
  reparent(ix, tree, d, id, g, list);
  if (g === tree.rootId) patch(d, id, { mindSide: storedSide(ix.byId.get(p)) });
  restyleBranch(ix, tree, d, id, tree.depth.get(id)! - 1, branchColorsFor(ix, tree, g));
  d.select = id;
  return finish(items, ix, tree, d);
}
// One level down: becomes the last child of the sibling before it on the
// same side, which unfolds. null without such a sibling, or when a locked
// topic is in its branch.
export function mindDemote(items: readonly WhiteboardItem[], id: string): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree || id === tree.rootId || branchLocked(ix, tree, id)) return null;
  const list = sameSide(tree, id);
  const to = list[list.indexOf(id) - 1];
  if (to === undefined) return null;
  const d = draft();
  reparent(ix, tree, d, id, to, [...tree.children.get(to)!, id]);
  if (ix.byId.get(to)!.mindFolded) patch(d, to, { mindFolded: false });
  restyleBranch(ix, tree, d, id, tree.depth.get(to)! + 1, branchColorsFor(ix, tree, to));
  d.select = id;
  return finish(items, ix, tree, d);
}
// Swaps the place with the previous (-1) or next (+1) sibling on the same
// side. null at the ends, for the central topic, and when a locked topic is
// in either branch.
export function mindMove(items: readonly WhiteboardItem[], id: string, by: -1 | 1): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree || id === tree.rootId) return null;
  const side = sameSide(tree, id);
  const other = side[side.indexOf(id) + by];
  if (other === undefined || branchLocked(ix, tree, id) || branchLocked(ix, tree, other)) return null;
  const list = [...tree.children.get(tree.parent.get(id)!)!];
  const i = list.indexOf(id),
    j = list.indexOf(other);
  list[i] = other;
  list[j] = id;
  const swap = new Map([
    [id, orderOf(ix.byId.get(other))],
    [other, orderOf(ix.byId.get(id))],
  ]);
  const d = draft();
  writeOrders(d, settleOrders(ix.byId, list, new Set([id, other]), swap));
  d.select = id;
  return finish(items, ix, tree, d);
}
// ---- Dragging (spec §4.6) ----

// Where a dragged branch goes: under `parentId`, at `index` among its
// children (of the central topic in "both": those on `side`), the dragged
// topic itself not counted.
export type MindDrop = { parentId: string; index: number; side: Side };

// Moves `id` with its branch to `to`; a folded parent unfolds. null for the
// central topic, a parent in the branch itself or in another map, a locked
// topic in the branch, and when nothing would change.
export function mindDrop(items: readonly WhiteboardItem[], id: string, to: MindDrop): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree || id === tree.rootId || ix.treeOf.get(to.parentId) !== tree) return null;
  if (mindBranchIds(tree, id).includes(to.parentId) || branchLocked(ix, tree, id)) return null;
  const was = tree.children.get(to.parentId)!;
  const list = was.filter((k) => k !== id);
  const main = to.parentId === tree.rootId;
  const twoSided = main && tree.layout === "both";
  const peers = twoSided ? list.filter((k) => tree.side.get(k) === to.side) : [...list];
  const index = Math.max(0, Math.min(peers.length, to.index));
  if (index < peers.length) list.splice(list.indexOf(peers[index]), 0, id);
  else if (peers.length) list.splice(list.indexOf(peers[peers.length - 1]) + 1, 0, id);
  else list.push(id);
  const oldParent = tree.parent.get(id)!;
  if (oldParent === to.parentId && (!twoSided || tree.side.get(id) === to.side)) {
    const order = twoSided ? was.filter((k) => tree.side.get(k) === to.side) : was;
    if (order.indexOf(id) === index) return null;
  }
  const d = draft();
  reparent(ix, tree, d, id, to.parentId, list);
  // The one-sided layouts keep the side a main branch has in "both".
  if (main) patch(d, id, { mindSide: twoSided ? to.side : oldParent === tree.rootId ? storedSide(ix.byId.get(id)) : lighterSide(ix, tree) });
  if (ix.byId.get(to.parentId)!.mindFolded) patch(d, to.parentId, { mindFolded: false });
  if (oldParent !== to.parentId) restyleBranch(ix, tree, d, id, tree.depth.get(to.parentId)! + 1, branchColorsFor(ix, tree, to.parentId));
  d.select = id;
  return finish(items, ix, tree, d);
}

// The view (applyMindLayout) while `id` is dragged: the map as it is after
// the drop at `to` (null: as it is), of the dragged branch only its topic.
export function mindDropPreview(items: WhiteboardItem[], id: string, to: MindDrop | null, own?: FoldOverride): WhiteboardItem[] {
  const change = to && mindDrop(items, id, to);
  const folds = new Map(own);
  if (change) for (const [t, props] of change.set) if ("mindFolded" in props) folds.delete(t);
  folds.set(id, true);
  return applyMindLayout(change ? applied(items, change) : items, folds);
}

// How far from a free place the pointer may be, in board units.
const MIND_DROP_REACH = 130;
// The part of a topic at either edge that means "beside it", not "onto it".
const MIND_DROP_EDGE = 0.25;

// Every place `id` can go to, next to the topics as `shown`, with the line
// that marks it (across the direction of growth).
function dropPlaces(tree: MindTree, shown: ReadonlyMap<string, Box>, branch: ReadonlySet<string>): (MindDrop & { line: Box })[] {
  const down = tree.layout === "down";
  const start = (b: Box) => (down ? b.x : b.y);
  const end = (b: Box) => (down ? b.x + b.w : b.y + b.h);
  const out: (MindDrop & { line: Box })[] = [];
  for (const parentId of tree.order) {
    const p = shown.get(parentId);
    if (!p || branch.has(parentId)) continue;
    const root = parentId === tree.rootId;
    const twoSided = root && tree.layout === "both";
    const level = root ? MIND_GAP.rootLevel : MIND_GAP.level;
    const gap = root || down ? MIND_GAP.branch : MIND_GAP.sibling;
    const all = tree.children.get(parentId)!.filter((k) => !branch.has(k));
    for (const side of twoSided ? (["right", "left"] as const) : [root ? "right" : tree.side.get(parentId)!]) {
      const peers = twoSided ? all.filter((k) => tree.side.get(k) === side) : all;
      const seen = peers.filter((k) => shown.has(k));
      const boxes = seen.map((k) => shown.get(k)!);
      const len = down ? mindTopicHeight(mindFontSize(2)) : MIND_TOPIC_WIDTH[2];
      const add = (index: number, across: number) =>
        out.push({
          parentId,
          index,
          side,
          line: down ? { x: across, y: p.y + p.h + level, w: 0, h: len } : { x: side === "left" ? p.x - level - len : p.x + p.w + level, y: across, w: len, h: 0 },
        });
      if (!boxes.length) {
        add(peers.length, (start(p) + end(p)) / 2);
        continue;
      }
      boxes.forEach((b, i) => add(peers.indexOf(seen[i]), i ? (end(boxes[i - 1]) + start(b)) / 2 : start(b) - gap / 2));
      add(peers.length, end(boxes[boxes.length - 1]) + gap / 2);
    }
  }
  return out;
}

// Where `id` goes when it is let go at `at`: on the middle of a topic its
// last subtopic, else the nearest place within reach. null: nowhere, it
// stays. `shown` are the laid-out topics without the preview, so the answer
// depends on the pointer alone and does not flicker while the map makes room.
export function mindDropAt(items: readonly WhiteboardItem[], shown: ReadonlyMap<string, Box>, id: string, at: { x: number; y: number }): MindDrop | null {
  const tree = mindTreeOf(items, id);
  if (!tree || id === tree.rootId) return null;
  const branch = new Set(mindBranchIds(tree, id));
  const places = dropPlaces(tree, shown, branch);
  for (const t of tree.order) {
    const b = shown.get(t);
    if (!b || branch.has(t) || at.x < b.x || at.x > b.x + b.w || at.y < b.y || at.y > b.y + b.h) continue;
    const across = tree.layout === "down" ? (at.x - b.x) / b.w : (at.y - b.y) / b.h;
    if (t !== tree.rootId && (across < MIND_DROP_EDGE || across > 1 - MIND_DROP_EDGE)) break;
    const side = t === tree.rootId && tree.layout === "both" ? (at.x < b.x + b.w / 2 ? "left" : "right") : undefined;
    const last = places.filter((p) => p.parentId === t && (!side || p.side === side)).pop()!;
    return { parentId: t, index: last.index, side: last.side };
  }
  let best: MindDrop | null = null;
  let reach = MIND_DROP_REACH;
  for (const { line, parentId, index, side } of places) {
    const dx = Math.max(line.x - at.x, 0, at.x - line.x - line.w),
      dy = Math.max(line.y - at.y, 0, at.y - line.y - line.h);
    const far = Math.hypot(dx, dy);
    if (far < reach) {
      best = { parentId, index, side };
      reach = far;
    }
  }
  return best;
}

// Folds or unfolds a topic that has children (stored state; locked topics
// too). null without children. Selects the topic.
export function mindSetFolded(items: readonly WhiteboardItem[], id: string, folded: boolean): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree || !tree.children.get(id)!.length) return null;
  const d = draft();
  patch(d, id, { mindFolded: folded });
  d.select = id;
  return finish(items, ix, tree, d);
}
// "Show N levels" for a whole map: topics at depth >= levels that have
// children fold, the others unfold. levels >= 99: everything open. Only
// topics whose stored state differs are written.
export function mindShowLevels(items: readonly WhiteboardItem[], rootId: string, levels: number): MindChange {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(rootId);
  const d = draft();
  if (!tree) return d;
  for (const id of tree.order) {
    const want = levels < 99 && tree.depth.get(id)! >= levels && tree.children.get(id)!.length > 0;
    if ((ix.byId.get(id)!.mindFolded === true) !== want) patch(d, id, { mindFolded: want });
  }
  return finish(items, ix, tree, d);
}
// Removes the topic and its whole branch (the central topic: the whole map).
// null when a topic in it is locked. Selects the next sibling on the same
// side, else the previous one, else the parent. Ordinary connectors attached
// to removed topics are left to the caller (as for any removed item).
export function mindRemoveBranch(items: readonly WhiteboardItem[], id: string): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree || branchLocked(ix, tree, id)) return null;
  const d = draft();
  d.remove = mindBranchIds(tree, id);
  if (id === tree.rootId) return d;
  const list = sameSide(tree, id),
    i = list.indexOf(id);
  d.select = list[i + 1] ?? list[i - 1] ?? tree.parent.get(id);
  return finish(items, ix, tree, d);
}
// Removes only this topic: its children take its place, in order, with its
// side. null for the central topic and when a locked topic is in its branch
// (the children move). Selects its first child, else its parent.
export function mindRemoveOnly(items: readonly WhiteboardItem[], id: string): MindChange | null {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree || id === tree.rootId || branchLocked(ix, tree, id)) return null;
  const d = draft();
  const p = tree.parent.get(id)!;
  const kids = tree.children.get(id)!;
  const list = tree.children.get(p)!.flatMap((k) => (k === id ? kids : [k]));
  for (const k of kids) {
    const props: Partial<WhiteboardItem> = { mindParent: p };
    if (p === tree.rootId) props.mindSide = storedSide(ix.byId.get(id));
    else if (ix.byId.get(k)!.mindSide !== undefined) props.mindSide = undefined;
    patch(d, k, props);
  }
  writeOrders(d, settleOrders(ix.byId, list, new Set(kids)));
  // Children that become main branches keep the colours of the branch they
  // were in; deeper ones only change their level's look.
  const colors = p === tree.rootId ? branchColorsFor(ix, tree, id) : {};
  for (const k of kids) restyleBranch(ix, tree, d, k, tree.depth.get(id)!, colors);
  d.remove = [id];
  d.select = kids[0] ?? p;
  return finish(items, ix, tree, d);
}

// Copies of topics (copy and paste, duplicate): `copies` already carry their
// new ids; `newId` maps every copied old id to its new one. Mind lines are
// dropped. A copied topic whose parent was copied too keeps that relation
// (mindParent and mindMap remapped); every other copied topic becomes the
// central topic of a new map (mindMap = its own id, no parent, order or side,
// unfolded; layout "both", a copied central topic keeps its layout). Other
// items are returned unchanged.
export function mindRemapCopies(copies: WhiteboardItem[], newId: ReadonlyMap<string, string>): WhiteboardItem[] {
  const kept = copies.filter((c) => !isMindLine(c));
  const topics = new Map<string, WhiteboardItem>();
  for (const c of kept) if (isMindTopic(c)) topics.set(c.id, c);
  const parent = new Map<string, string>();
  for (const c of topics.values()) {
    const p = isCellText(c.mindParent) ? newId.get(c.mindParent) : undefined;
    if (p !== undefined && p !== c.id && topics.has(p)) parent.set(c.id, p);
  }
  breakCycles([...parent.keys()], parent, (id) => parent.delete(id));
  // Root and depth of every copied topic, each chain walked once (deep
  // copies stay linear).
  const known = new Map<string, { root: string; depth: number }>();
  const place = (id: string) => {
    const path: string[] = [];
    let at = id;
    while (!known.has(at) && parent.has(at)) {
      path.push(at);
      at = parent.get(at)!;
    }
    let base = known.get(at) ?? { root: at, depth: 0 };
    known.set(at, base);
    for (let i = path.length - 1; i >= 0; i--) {
      base = { root: base.root, depth: base.depth + 1 };
      known.set(path[i], base);
    }
    return known.get(id)!;
  };
  const rootOf = (id: string) => place(id).root;
  const depthOf = (id: string) => place(id).depth;
  // A copied branch that starts a map of its own takes the look of its new
  // levels: the central topic's colours, the size and weight of each level.
  const leveled = (c: WhiteboardItem): WhiteboardItem => {
    const level = depthOf(c.id);
    const look: Partial<WhiteboardItem> = { fontSize: mindFontSize(level), bold: level <= 1 ? true : undefined };
    if (level === 0) Object.assign(look, { fill: MIND_ROOT_COLOR, stroke: MIND_ROOT_COLOR, textColor: "#ffffff" });
    const out = { ...c, ...look };
    if (out.bold === undefined) delete out.bold;
    return out;
  };
  return kept.map((c) => {
    if (!topics.has(c.id)) return c;
    const p = parent.get(c.id);
    const wasRoot = c.mindMap !== undefined && newId.get(c.mindMap) === c.id;
    if (p !== undefined) {
      const out = { ...c, mindParent: p, mindMap: rootOf(c.id) };
      return newId.get(c.mindMap ?? "") === out.mindMap ? out : leveled(out);
    }
    const { mindParent: _parent, mindOrder: _order, mindSide: _side, mindFolded: _folded, ...rest } = c;
    const root: WhiteboardItem = { ...rest, mindMap: c.id, mindLayout: wasRoot ? layoutOf(c) : "both" };
    return wasRoot ? root : leveled(root);
  });
}

// ---- Navigation and text ----

export type MindKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
// The topic an arrow key goes to, by what is shown (spec §4.1): outwards →
// the shown child nearest in height (a folded topic: undefined, the caller
// unfolds); inwards → the parent; up/down → the nearest shown topic of the
// same depth and side above/below. From the central topic left/right go to
// the nearest main branch on that side. In "down" the axes swap.
export function mindNeighbor(
  items: readonly WhiteboardItem[],
  id: string,
  key: MindKey,
  own?: FoldOverride,
): string | undefined {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(id);
  if (!tree) return undefined;
  const boxes = layoutBoxes(ix.byId, tree, own);
  const box = boxes.get(id);
  if (!box) return undefined;
  const down = tree.layout === "down";
  // Along: the axis of depth; across: the axis of siblings.
  const across = (b: Box) => (down ? b.x + b.w / 2 : b.y + b.h / 2);
  const along = (b: Box) => (down ? b.y + b.h / 2 : b.x + b.w / 2);
  const root = id === tree.rootId;
  const side = tree.side.get(id);
  const outward: MindKey = down ? "ArrowDown" : side === "left" ? "ArrowLeft" : "ArrowRight";
  const inward: MindKey = down ? "ArrowUp" : side === "left" ? "ArrowRight" : "ArrowLeft";
  const prevKey: MindKey = down ? "ArrowLeft" : "ArrowUp";
  const nextKey: MindKey = down ? "ArrowRight" : "ArrowDown";
  const nearest = (list: readonly string[], at: number) => {
    let best: string | undefined,
      dist = Infinity;
    for (const k of list) {
      const b = boxes.get(k);
      if (!b) continue;
      const dd = Math.abs(across(b) - at);
      if (dd < dist) {
        dist = dd;
        best = k;
      }
    }
    return best;
  };
  const kidsOut = (list: readonly string[]) => (mindFolded(ix.byId.get(id)!, own) ? undefined : nearest(list, across(box)));
  if (root) {
    const kids = tree.children.get(id)!;
    if (down) return key === "ArrowDown" ? kidsOut(kids) : undefined;
    if (key === "ArrowRight" || key === "ArrowLeft") {
      const want: Side = key === "ArrowRight" ? "right" : "left";
      return kidsOut(kids.filter((k) => tree.side.get(k) === want));
    }
    return undefined;
  }
  if (key === outward) return kidsOut(tree.children.get(id)!);
  if (key === inward) return tree.parent.get(id);
  if (key !== prevKey && key !== nextKey) return undefined;
  const dir = key === prevKey ? -1 : 1;
  const depth = tree.depth.get(id);
  const at = across(box);
  let best: string | undefined,
    bestKey: [number, number] = [Infinity, Infinity];
  for (const [k, b] of boxes) {
    if (k === id || tree.depth.get(k) !== depth || tree.side.get(k) !== side) continue;
    const d = (across(b) - at) * dir;
    if (d <= 0) continue;
    const off = Math.abs(along(b) - along(box));
    if (d < bestKey[0] || (d === bestKey[0] && off < bestKey[1])) {
      bestKey = [d, off];
      best = k;
    }
  }
  return best;
}
// Which arrow key means "outwards" (deeper) for a topic: ArrowRight on the
// right (and on the central topic), ArrowLeft on the left, ArrowDown in
// "down".
export function mindOutwardKey(items: readonly WhiteboardItem[], id: string): MindKey {
  const tree = mindTreeOf(items, id);
  if (tree?.layout === "down") return "ArrowDown";
  return tree?.side.get(id) === "left" ? "ArrowLeft" : "ArrowRight";
}
// The map as Markdown lines ("- topic", two spaces per level up to
// MIND_TEXT_DEPTH, the given topic as the first line without a dash),
// folded topics included; notes left out. Multi-line texts are joined with
// spaces. Walks the tree without recursion and stops after `maxLines`.
export function mindOutline(
  tree: MindTree,
  byId: ReadonlyMap<string, Pick<WhiteboardItem, "text">>,
  fromId: string,
  maxLines = Infinity,
): string[] {
  if (!tree.children.has(fromId) || maxLines < 1) return [];
  const text = (id: string) => {
    const raw = byId.get(id)?.text;
    return (isCellText(raw) ? plainText(raw) : "").replace(/\s*\n\s*/g, " ").trim();
  };
  const out: string[] = [];
  const stack: [string, number][] = [[fromId, 0]];
  while (stack.length && out.length < maxLines) {
    const [id, d] = stack.pop()!;
    out.push(d === 0 ? text(id) : mindIndent(d - 1) + "- " + text(id));
    const kids = tree.children.get(id)!;
    for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], d + 1]);
  }
  return out;
}
// The map (or, given another topic, its branch) as one Markdown string; see
// mindOutline().
export function mindMarkdown(items: readonly WhiteboardItem[], rootId: string, maxLines = Infinity): string {
  const ix = indexOf(items);
  const tree = ix.treeOf.get(rootId);
  return tree ? mindOutline(tree, ix.byId, rootId, maxLines).join("\n") : "";
}
