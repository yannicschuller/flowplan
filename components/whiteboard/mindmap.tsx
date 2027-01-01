"use client";
// Mind maps on the board (docs/specs/mind-maps.md): the view with its laid
// out topics and lines, the keyboard, the text editing of topics, the fold
// and "+" controls on the topics, dragging topics to another place in
// their map, the context menu, the map's bar, the shortcut help, the hint for new maps and the announcements. The tree, the
// layout and every operation are pure functions (lib/whiteboard-mindmap.ts);
// this file applies their changes, one transaction and one undo step each.
//
// The board (whiteboard.tsx) calls useMindView where it reads its items –
// before the frame folding, so frames hide, hit and copy the laid-out
// topics – and useMindMap once the board's actions exist. Lines are never
// stored: they are drawn without data-item, never selected (dropMindLines),
// never copied (forCopy) and never listed in a collapsed frame
// (storableProps).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type * as Y from "yjs";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowElbowDownRight,
  CaretDown,
  CaretUp,
  CornersIn,
  Keyboard,
  PaintBrush,
  RowsPlusBottom,
  PencilSimple,
  Plus,
  TextIndent,
  TextOutdent,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useT } from "../i18n";
import { haptic } from "@/lib/haptics";
import { BlockMenu, type BlockMenuItem } from "../block-menu";
import { showUndo } from "../toast";
import { useToolbarKeys } from "../toolbar-keys";
import { WhiteboardShape } from "./render";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { formatCombo } from "@/lib/keymap";
import type { WhiteboardItem } from "@/lib/whiteboard-model";
import {
  MIND_GAP,
  MIND_LINE_PREFIX,
  applyMindLayout,
  createMindMap,
  isMindLine,
  isMindRoot,
  isMindTopic,
  mindAddChild,
  mindAddSibling,
  mindBranchIds,
  mindDemote,
  mindDrop,
  mindDropAt,
  mindDropPreview,
  mindFolded,
  mindMove,
  mindNeighbor,
  mindPromote,
  mindRemoveBranch,
  mindRemoveOnly,
  mindSetFolded,
  mindShowLevels,
  mindTrees,
  type FoldOverride,
  type MindChange,
  type MindDrop,
  type MindKey,
  type MindTree,
} from "@/lib/whiteboard-mindmap";

type T = ReturnType<typeof useT>;
type Point = { x: number; y: number };
type View = { x: number; y: number; zoom: number };

// The help column is open (per person, this browser).
const HELP_KEY = "flowplan-board-mind-help";
// Width of the help column with its margin: the view moves by half of it.
const HELP_WIDTH = 312;
// Size of the controls on topics, in screen pixels.
const CONTROL = 24;
// The touch area around a fold control on phones, in screen pixels.
const TOUCH = 44;
// What the phone bar and the tool dock below it cover at the bottom.
const DOCK_HEIGHT = 176;
// The same on a phone held sideways (one row of icons).
const DOCK_HEIGHT_LOW = 124;
// Dragging a topic (§4.6), in screen pixels: how far the pointer moves before
// a press is a drag, and how near an edge the board pans along.
const DRAG_START = 5;
const DRAG_EDGE = 36;
// A finger resting this long on a topic opens its menu; further than this it
// moves the board.
const HOLD_MS = 500,
  HOLD_SLOP = 10;
// How long the map takes to make room (app/whiteboard-board.css .wb-mind-glide).
const GLIDE_MS = 160;
const OPPOSITE: Record<MindKey, MindKey> = { ArrowLeft: "ArrowRight", ArrowRight: "ArrowLeft", ArrowUp: "ArrowDown", ArrowDown: "ArrowUp" };
const ARROWS = new Set<string>(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

// ---- Pure helpers for the board's own paths ----

// A selection never holds a line (Ctrl+A, the marquee, anything else).
export function dropMindLines(ids: Set<string>): Set<string> {
  for (const id of ids) if (id.startsWith(MIND_LINE_PREFIX)) return new Set([...ids].filter((i) => !i.startsWith(MIND_LINE_PREFIX)));
  return ids;
}
// Props written by the frame folding: lines are never listed in a collapsed
// frame; the folded topics of a branch it hides are listed with the branch,
// so they stay hidden when the branch is unfolded inside the frame.
export function storableProps(props: Partial<WhiteboardItem>, stored: readonly WhiteboardItem[]): Partial<WhiteboardItem> {
  if (!Array.isArray(props.collapsed)) return props;
  const listed = new Set(props.collapsed.filter((id) => !id.startsWith(MIND_LINE_PREFIX)));
  const topics = stored.filter((i) => listed.has(i.id) && isMindTopic(i));
  if (topics.length)
    for (const tree of mindTrees(stored).values())
      for (const topic of topics) if (tree.depth.has(topic.id)) for (const id of mindBranchIds(tree, topic.id)) listed.add(id);
  return { ...props, collapsed: [...listed] };
}
const plural = (t: T, n: number) => (n === 1 ? t("1 Thema", "1 topic") : t(`${n} Themen`, `${n} topics`));
const topicName = (t: T, item: WhiteboardItem | undefined) => (item?.text || "").replace(/\s+/g, " ").trim().slice(0, 60) || t("ohne Text", "untitled");

// ---- The view ----

// A topic being dragged: where it would go now (null: nowhere). `released`:
// let go, its new place is written but not yet read back.
type MindDrag = { id: string; to: MindDrop | null; released?: boolean };

export type MindView = {
  // The board's items with laid-out topics and lines, folded branches left
  // out; while a topic is dragged, as they are after the drop.
  items: WhiteboardItem[];
  // The same without the drag.
  laidOut: WhiteboardItem[];
  drag: MindDrag | null;
  setDrag: Dispatch<SetStateAction<MindDrag | null>>;
  // This viewer's own folding (people who may not edit, revealed topics).
  own: FoldOverride;
  setOwn: Dispatch<SetStateAction<ReadonlyMap<string, boolean>>>;
  // Unfolds the folded ancestors of a topic on this screen only (spec
  // §4.4: a search hit, a link); true when it was hidden.
  reveal: (id: string) => boolean;
};

export function useMindView(stored: WhiteboardItem[]): MindView {
  const [own, setOwn] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [drag, setDrag] = useState<MindDrag | null>(null);
  const laidOut = useMemo(() => applyMindLayout(stored, own.size ? own : undefined), [stored, own]);
  // Only on this screen: nothing is written before the drop, and what others
  // change meanwhile is in it.
  const items = useMemo(() => (drag ? mindDropPreview(stored, drag.id, drag.to, own) : laidOut), [stored, own, drag, laidOut]);
  const latest = useRef({ stored, own });
  latest.current = { stored, own };
  const reveal = useCallback((id: string) => {
    const { stored, own } = latest.current;
    const topic = stored.find((i) => i.id === id);
    if (!topic || !isMindTopic(topic)) return false;
    const tree = [...mindTrees(stored).values()].find((tr) => tr.depth.has(id));
    if (!tree) return false;
    const byId = new Map(stored.map((i) => [i.id, i]));
    const open: string[] = [];
    for (let at = tree.parent.get(id); at; at = tree.parent.get(at)) {
      const item = byId.get(at);
      if (item && mindFolded(item, own)) open.push(at);
    }
    if (!open.length) return false;
    setOwn((before) => {
      const next = new Map(before);
      for (const a of open) next.set(a, false);
      return next;
    });
    return true;
  }, []);
  return { items, laidOut, drag, setDrag, own, setOwn, reveal };
}

// ---- The interaction ----

type Session = {
  id: string;
  // A topic just created: left empty or discarded, it goes again.
  fresh: boolean;
  // A new map: discarding keeps the central topic with its first text.
  created?: boolean;
  // Where the selection goes back to when a fresh topic goes.
  from?: string;
  before: string;
  // The undo stack's length before the step began.
  stackLen: number;
  selectAll?: boolean;
};
type Menu = { anchor: DOMRect; topic: string };

export type MindMapApi = {
  mv: MindView;
  editable: boolean;
  // The stored items (with the rack layout), read now.
  read: () => WhiteboardItem[];
  // The stored items as of this render.
  stored: WhiteboardItem[];
  // What the board shows (frame folding applied).
  items: WhiteboardItem[];
  byId: Map<string, WhiteboardItem>;
  itemsMap: Y.Map<Y.Map<unknown>>;
  selection: Set<string>;
  setSelection: Dispatch<SetStateAction<Set<string>>>;
  editing: string | null;
  setEditing: (id: string | null) => void;
  editRef: { current: string | null };
  change: (fn: () => void) => void;
  setProps: (id: string, props: Partial<WhiteboardItem>) => void;
  addItem: (item: Omit<WhiteboardItem, "id" | "z"> & { z?: number }, id?: string) => string;
  undo: Y.UndoManager;
  container: { current: HTMLDivElement | null };
  view: View;
  setView: Dispatch<SetStateAction<View>>;
  fitToContent: (list: WhiteboardItem[]) => void;
  center: () => Point;
  // Removes the board's selection (several topics in the bar).
  removeSelection: () => void;
  // Another panel is docked at the right edge (frames, libraries).
  docked: boolean;
  // The board is laid out for phones.
  phone: boolean;
  // The focus is where a finger or the mouse pressed (components/toolbar-keys.ts).
  clicked: () => boolean;
};

export function useMindMap(api: MindMapApi) {
  const t = useT();
  const hints = useKeyboardHints();
  const { mv, editable, stored, items, byId, selection, editing, view } = api;
  const ref = useRef(api);
  ref.current = api;
  const hasTopics = useMemo(() => stored.some(isMindTopic), [stored]);
  const trees = useMemo(() => (hasTopics ? mindTrees(stored) : new Map<string, MindTree>()), [stored, hasTopics]);
  // Read on every render (controls, tree roles): worked out once per change
  // of the maps, not per topic and not on pan or zoom.
  const index = useMemo(() => {
    const treeById = new Map<string, MindTree>();
    // Place among its siblings (1-based) and number of siblings.
    const place = new Map<string, [number, number]>();
    // How many topics are below a topic (what folding it hides).
    const below = new Map<string, number>();
    for (const tree of trees.values()) {
      for (const id of tree.order) treeById.set(id, tree);
      place.set(tree.rootId, [1, 1]);
      for (const list of tree.children.values()) list.forEach((k, i) => place.set(k, [i + 1, list.length]));
      // Children come after their parent in tree.order: sum from the end.
      for (let i = tree.order.length - 1; i >= 0; i--) {
        const id = tree.order[i];
        let n = 0;
        for (const k of tree.children.get(id) ?? []) n += 1 + (below.get(k) ?? 0);
        below.set(id, n);
      }
    }
    return { treeById, place, below };
  }, [trees]);
  const treeOf = useCallback((id: string) => index.treeById.get(id), [index]);
  // Where "outwards" points for a topic (mindOutwardKey, from this render's trees).
  const outwardOf = (id: string): MindKey => {
    const tree = treeOf(id);
    if (tree?.layout === "down") return "ArrowDown";
    return tree?.side.get(id) === "left" ? "ArrowLeft" : "ArrowRight";
  };
  const storedById = useMemo(() => (hasTopics ? new Map(stored.map((i) => [i.id, i])) : new Map<string, WhiteboardItem>()), [stored, hasTopics]);
  const single = selection.size === 1 ? [...selection][0] : null;
  const topic = single && isMindTopic(byId.get(single)) ? single : null;

  // ---- Announcements (spec §8) ----
  const [said, setSaid] = useState("");
  const say = (text: string) => setSaid((before) => (before === text ? `${text}\u00a0` : text));

  // ---- Help column (spec §4.8) ----
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => {
    try {
      setHelpOpen(localStorage.getItem(HELP_KEY) === "1");
    } catch {}
  }, []);
  // Not on touch screens without a keyboard, not on phones.
  const helpAvailable = hints.visible && !api.phone && hasTopics;
  const helpShown = helpOpen && helpAvailable && !api.docked;
  const toggleHelp = (open = !helpOpen) => {
    setHelpOpen(open);
    try {
      localStorage.setItem(HELP_KEY, open ? "1" : "0");
    } catch {}
  };
  // Opening or closing the column leaves the map where it is, so nothing
  // moves under the pointer; only a selected topic it would cover comes out.
  const helpWas = useRef(helpShown);
  useEffect(() => {
    if (helpWas.current === helpShown) return;
    helpWas.current = helpShown;
    const item = topic ? byId.get(topic) : undefined;
    const el = api.container.current;
    if (!helpShown || !item || !el) return;
    const left = (item.x - view.x) * view.zoom,
      over = left + item.w * view.zoom - (el.clientWidth - HELP_WIDTH - 60);
    if (over > 0 && left < el.clientWidth) api.setView((v) => ({ ...v, x: v.x + over / v.zoom }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [helpShown]);

  // ---- Bringing a topic into view ----
  const pendingShow = useRef<string | null>(null);
  const showTopic = (id: string) => {
    pendingShow.current = id;
  };
  // A topic moved to another place in the map: shown once it is laid out there.
  const moved = useRef<string | null>(null);
  const placedAt = topic ? byId.get(topic) : undefined;
  useEffect(() => {
    if (topic && moved.current === topic) pendingShow.current = topic;
    moved.current = null;
  }, [topic, placedAt?.x, placedAt?.y]);
  useEffect(() => {
    const id = pendingShow.current;
    const item = id ? byId.get(id) : undefined;
    const el = api.container.current;
    if (!item || !el) return;
    pendingShow.current = null;
    const m = 60,
      w = el.clientWidth - (helpShown ? HELP_WIDTH : 0),
      h = el.clientHeight - (api.phone && editable ? (el.clientHeight < 500 ? DOCK_HEIGHT_LOW : DOCK_HEIGHT) : 0);
    const sx = (item.x - view.x) * view.zoom,
      sy = (item.y - view.y) * view.zoom,
      sw = item.w * view.zoom,
      sh = item.h * view.zoom;
    let dx = 0,
      dy = 0;
    if (sx < m) dx = sx - m;
    else if (sx + sw > w - m) dx = Math.min(sx - m, sx + sw - (w - m));
    if (sy < m) dy = sy - m;
    else if (sy + sh > h - m) dy = Math.min(sy - m, sy + sh - (h - m));
    if (dx || dy) api.setView((v) => ({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom }));
  });

  // ---- Opening a board with a map and nothing at all in view (a phone, a
  // new window size): the view moves to the nearest map, once per board. A
  // saved view that shows anything stays as it is. ----
  const framed = useRef(false);
  useEffect(() => {
    if (framed.current || !hasTopics) return;
    // Checked once the board has placed its own view (a saved one, the content).
    const timer = setTimeout(() => {
      const { container, view, items, fitToContent } = ref.current;
      const el = container.current;
      if (!el?.clientWidth) return;
      framed.current = true;
      const topics = items.filter(isMindTopic);
      const seen = items.some(
        (i) =>
          i.type !== "connector" &&
          (i.x + i.w - view.x) * view.zoom > 0 &&
          (i.x - view.x) * view.zoom < el.clientWidth &&
          (i.y + i.h - view.y) * view.zoom > 0 &&
          (i.y - view.y) * view.zoom < el.clientHeight,
      );
      const roots = topics.filter(isMindRoot);
      if (seen || !roots.length) return;
      const c = { x: view.x + el.clientWidth / 2 / view.zoom, y: view.y + el.clientHeight / 2 / view.zoom };
      const near = roots.reduce((a, b) => (Math.hypot(b.x - c.x, b.y - c.y) < Math.hypot(a.x - c.x, a.y - c.y) ? b : a));
      fitToContent(topics.filter((i) => i.mindMap === near.mindMap));
    }, 400);
    return () => clearTimeout(timer);
  }, [hasTopics]);

  // ---- A selection hidden by folding: the nearest shown ancestor (§4.4) ----
  useEffect(() => {
    if (!single || byId.has(single) || !isMindTopic(storedById.get(single))) return;
    const tree = treeOf(single);
    for (let at = tree?.parent.get(single); at; at = tree!.parent.get(at))
      if (byId.has(at)) {
        api.setSelection(new Set([at]));
        return;
      }
  });

  // ---- Editing a topic (spec §4.2) ----
  const session = useRef<Session | null>(null);
  const select = (id: string) => {
    ref.current.setSelection(new Set([id]));
    showTopic(id);
  };
  const removeIds = (ids: Iterable<string>) => {
    const { itemsMap, read, byId } = ref.current;
    const gone = new Set(ids);
    const all = read();
    const at = new Map(all.map((i) => [i.id, i]));
    for (const id of gone) itemsMap.delete(id);
    // Connectors attached to removed topics keep their last position.
    for (const c of all) {
      if (c.type !== "connector" || gone.has(c.id) || isMindLine(c)) continue;
      const map = itemsMap.get(c.id);
      if (!map) continue;
      for (const end of ["from", "to"] as const) {
        const e = c[end];
        const target = e?.id && gone.has(e.id) ? (byId.get(e.id) ?? at.get(e.id)) : undefined;
        if (target) map.set(end, { x: target.x + target.w / 2, y: target.y + target.h / 2 });
      }
    }
  };
  const textOf = (id: string) => {
    const value = ref.current.itemsMap.get(id)?.get("text");
    return typeof value === "string" ? value : "";
  };
  // Back to one step per gesture.
  const release = () => {
    const { undo } = ref.current;
    undo.captureTimeout = 400;
    undo.stopCapturing();
  };
  const dropSteps = (s: Session) => {
    const { undo } = ref.current;
    while (undo.undoStack.length > s.stackLen) {
      undo.undo();
      undo.redoStack.pop();
    }
  };
  // Ends the running edit; false when a fresh topic went away again.
  function finish(discard = false): boolean {
    const s = session.current;
    if (!s) return true;
    session.current = null;
    const { itemsMap, change, setProps } = ref.current;
    const exists = !!itemsMap.get(s.id);
    const text = textOf(s.id);
    let kept = exists;
    if (exists && s.fresh && (discard || !text.trim())) {
      // The new topic and what was typed into it: gone as if never made.
      if (ref.current.undo.undoStack.length > s.stackLen) dropSteps(s);
      else change(() => removeIds([s.id]));
      kept = false;
      if (s.from && itemsMap.get(s.from)) select(s.from);
      else ref.current.setSelection(new Set());
    } else if (exists && discard && text !== s.before) {
      if (s.created || ref.current.undo.undoStack.length <= s.stackLen) change(() => setProps(s.id, { text: s.before }));
      else dropSteps(s);
    } else if (exists && text !== text.trim()) change(() => setProps(s.id, { text: text.trim() }));
    release();
    if (ref.current.editing === s.id || ref.current.editRef.current === s.id) {
      ref.current.editRef.current = null;
      ref.current.setEditing(null);
    }
    return kept;
  }
  // Starts editing a topic; `text` replaces its text (typing on it).
  function startEdit(id: string, text?: string) {
    const { undo, change, setProps, editRef, setEditing, itemsMap } = ref.current;
    if (!itemsMap.get(id)) return;
    finish();
    undo.stopCapturing();
    session.current = { id, fresh: false, before: textOf(id), stackLen: undo.undoStack.length };
    undo.captureTimeout = Infinity;
    if (text !== undefined) change(() => setProps(id, { text }));
    ref.current.setSelection(new Set([id]));
    editRef.current = id;
    setEditing(id);
    showTopic(id);
  }
  // Edits opened elsewhere (double click) are one undo step too; edits
  // ended elsewhere (a click on the board, the field losing the focus) end
  // the step.
  useEffect(() => {
    const s = session.current;
    if (s && s.id !== editing && api.editRef.current !== s.id) finish();
    if (editing && !session.current && isMindTopic(storedById.get(editing) ?? byId.get(editing))) {
      const { undo } = ref.current;
      undo.stopCapturing();
      session.current = { id: editing, fresh: false, before: textOf(editing), stackLen: undo.undoStack.length };
      undo.captureTimeout = Infinity;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  // A new map: its text selected, so typing replaces it.
  const editorShown = !!editing && byId.has(editing);
  useEffect(() => {
    const s = session.current;
    if (!s?.selectAll || !editorShown || s.id !== editing) return;
    s.selectAll = false;
    api.container.current?.querySelector<HTMLTextAreaElement>("textarea.wb-editor")?.select();
  }, [editorShown, editing, api.container]);
  // Leaving the board while editing.
  useEffect(
    () => () => {
      if (session.current) release();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // ---- Applying a change ----
  function apply(c: MindChange | null, o: { from?: string; created?: boolean; selectAll?: boolean } = {}): boolean {
    if (!c) return false;
    const { editable, undo, change, setProps, addItem, editRef, setEditing } = ref.current;
    const setOwn = ref.current.mv.setOwn;
    if (!editable) {
      // People who may not edit fold on their own screen only (§4.4).
      const folds = [...c.set].filter(([, p]) => "mindFolded" in p);
      if (!folds.length || c.add.length || c.remove.length) return false;
      setOwn((before) => {
        const next = new Map(before);
        for (const [id, p] of folds) next.set(id, !!p.mindFolded);
        return next;
      });
      if (c.select) select(c.select);
      return true;
    }
    const edit = c.edit && c.select ? c.select : null;
    undo.stopCapturing();
    const stackLen = undo.undoStack.length;
    if (edit) undo.captureTimeout = Infinity;
    const removed = new Set(c.remove);
    change(() => {
      for (const item of c.add) {
        const { id, ...rest } = item;
        addItem(rest, id);
      }
      for (const [id, props] of c.set) if (!removed.has(id)) setProps(id, props);
      if (removed.size) removeIds(removed);
    });
    // What an editor folds counts for everyone: own overrides of it go.
    const folded = [...c.set].filter(([, p]) => "mindFolded" in p).map(([id]) => id);
    if (folded.some((id) => ref.current.mv.own.has(id)))
      setOwn((before) => {
        const next = new Map(before);
        for (const id of folded) next.delete(id);
        return next;
      });
    if (!edit) undo.stopCapturing();
    if (c.select) select(c.select);
    else if (removed.size) ref.current.setSelection(new Set());
    if (edit) {
      session.current = { id: edit, fresh: !o.created, created: o.created, from: o.from, before: "", stackLen, selectAll: o.selectAll };
      editRef.current = edit;
      setEditing(edit);
    }
    return true;
  }

  // ---- Actions ----
  const newId = () => crypto.randomUUID();
  const storedNow = () => ref.current.read();
  const levelText = (id: string, by: number) => {
    const depth = treeOf(id)?.depth.get(id);
    return depth === undefined ? "" : t(`Ebene ${depth + 1 + by}`, `Level ${depth + 1 + by}`);
  };
  // The undo offer after deleting topics undoes exactly that deletion: the
  // undo step itself while it is still the last one, else (edits since)
  // the deleted items come back as they were and the later edits stay.
  function removedToast(n: number, removed: readonly WhiteboardItem[] = [], text = t(`Ast gelöscht (${plural(t, n)})`, `Branch deleted (${plural(t, n)})`)) {
    if (!n) return;
    say(text);
    const { undo } = ref.current;
    undo.stopCapturing();
    const step = undo.undoStack[undo.undoStack.length - 1];
    showUndo(text, () => {
      const { undo, itemsMap, change, addItem } = ref.current;
      if (step && undo.undoStack[undo.undoStack.length - 1] === step) {
        undo.undo();
        return;
      }
      const missing = removed.filter((i) => !itemsMap.get(i.id));
      if (!missing.length) return;
      undo.stopCapturing();
      change(() => {
        for (const { id, ...rest } of missing) addItem(rest, id);
      });
      undo.stopCapturing();
    });
  }
  const act = {
    child(id: string) {
      if (!finish()) return;
      apply(mindAddChild(storedNow(), id, newId()), { from: id });
    },
    sibling(id: string) {
      if (!finish()) return;
      apply(mindAddSibling(storedNow(), id, newId()), { from: id });
    },
    promote(id: string) {
      finish();
      const text = levelText(id, -1);
      if (!apply(mindPromote(storedNow(), id))) return;
      moved.current = id;
      say(text);
    },
    demote(id: string) {
      finish();
      const text = levelText(id, 1);
      if (!apply(mindDemote(storedNow(), id))) return;
      moved.current = id;
      say(text);
    },
    move(id: string, by: -1 | 1) {
      finish();
      if (apply(mindMove(storedNow(), id, by))) moved.current = id;
    },
    fold(id: string) {
      finish();
      const now = storedNow();
      const item = now.find((i) => i.id === id);
      if (!item) return;
      const folded = mindFolded(item, ref.current.mv.own);
      if (apply(mindSetFolded(now, id, !folded))) say(folded ? t("Ausgeklappt", "Expanded") : t("Eingeklappt", "Collapsed"));
    },
    levels(rootId: string, levels: number) {
      finish();
      apply(mindShowLevels(storedNow(), rootId, levels));
    },
    remove(id: string) {
      finish();
      const now = storedNow();
      const c = mindRemoveBranch(now, id);
      if (!c) return;
      const gone = new Set(c.remove);
      apply(c);
      removedToast(c.remove.length, now.filter((i) => gone.has(i.id)));
    },
    removeOnly(id: string) {
      finish();
      const now = storedNow();
      if (apply(mindRemoveOnly(now, id)))
        removedToast(1, now.filter((i) => i.id === id), t("Thema gelöscht, seine Unterthemen rücken auf", "Topic deleted, its subtopics moved up"));
    },
    edit(id: string) {
      startEdit(id);
    },
    undo() {
      finish();
      ref.current.undo.undo();
    },
    redo() {
      finish();
      ref.current.undo.redo();
    },
    center(rootId: string) {
      const list = ref.current.items.filter((i) => i.mindMap === rootId && isMindTopic(i));
      if (list.length) ref.current.fitToContent(list);
    },
  };

  // ---- Dragging a topic to another place in its map (spec §4.6) ----
  // The press on a topic; `on` once it moved far enough to be a drag.
  const press = useRef<{
    id: string;
    from: Point;
    client: Point;
    // Where on the topic it was taken, in board units.
    grab: Point;
    // Topics a collapsed frame hides: no places to go to.
    hidden: Set<string>;
    to: MindDrop | null;
    on: boolean;
  } | null>(null);
  const ghost = useRef<SVGGElement>(null);
  const drag = mv.drag;
  const dragging = !!drag && !drag.released;
  // Where the topics were before the map made room, for the movement there.
  const places = useRef<ReadonlyMap<string, Point>>(new Map());
  const [glide, setGlide] = useState(false);
  const boardPoint = (client: Point): Point => {
    const { container, view } = ref.current;
    const r = container.current?.querySelector("svg.wb-canvas")?.getBoundingClientRect();
    return { x: (client.x - (r?.left ?? 0)) / view.zoom + view.x, y: (client.y - (r?.top ?? 0)) / view.zoom + view.y };
  };
  // A press on a topic that can be dragged: mouse and pen, editors only. A
  // finger pans the board (§4.9), the central topic moves the whole map.
  function pressTopic(e: React.PointerEvent, item: WhiteboardItem): boolean {
    const { editable, editing, items, mv } = ref.current;
    if (!editable || e.button !== 0 || e.pointerType === "touch" || editing === item.id || !isMindTopic(item) || isMindRoot(item)) return false;
    const tree = treeOf(item.id);
    if (!tree || mindBranchIds(tree, item.id).some((id) => storedById.get(id)?.locked)) return false;
    const client = { x: e.clientX, y: e.clientY };
    const at = boardPoint(client);
    const shown = new Set(items.map((i) => i.id));
    press.current = {
      id: item.id,
      from: client,
      client,
      grab: { x: at.x - item.x, y: at.y - item.y },
      hidden: new Set(mv.laidOut.filter((i) => isMindTopic(i) && !shown.has(i.id)).map((i) => i.id)),
      to: null,
      on: false,
    };
    return true;
  }
  // The dragged topic under the pointer, and the place it would go to.
  const follow = () => {
    const p = press.current;
    if (!p?.on) return;
    const { mv, stored } = ref.current;
    const at = boardPoint(p.client);
    ghost.current?.setAttribute("transform", `translate(${at.x - p.grab.x} ${at.y - p.grab.y})`);
    const shown = new Map(mv.laidOut.filter((i) => isMindTopic(i) && !p.hidden.has(i.id)).map((i) => [i.id, i]));
    const to = mindDropAt(stored, shown, p.id, at);
    const was = p.to;
    if (mv.drag && was?.parentId === to?.parentId && was?.index === to?.index && was?.side === to?.side) return;
    p.to = to;
    mv.setDrag({ id: p.id, to });
  };
  function dragTo(client: Point) {
    const p = press.current;
    if (!p) return;
    p.client = client;
    if (!p.on) {
      if (Math.hypot(client.x - p.from.x, client.y - p.from.y) < DRAG_START) return;
      p.on = true;
      places.current = new Map(ref.current.items.filter(isMindTopic).map((i) => [i.id, { x: i.x, y: i.y }]));
      setGlide(true);
    }
    follow();
  }
  // Let go (`drop`) or given up: Escape, a cancelled pointer, a second finger.
  function endDrag(drop: boolean) {
    endHold();
    const p = press.current;
    press.current = null;
    if (!p?.on) return;
    const { mv } = ref.current;
    const now = storedNow();
    // A board locked meanwhile takes no drop (apply would still unfold the
    // target on this screen).
    if (drop && ref.current.editable && p.to && apply(mindDrop(now, p.id, p.to))) {
      mv.setDrag({ id: p.id, to: p.to, released: true });
      const name = topicName(t, now.find((i) => i.id === p.to!.parentId));
      say(t(`Verschoben, jetzt unter „${name}“`, `Moved, now under “${name}”`));
    } else mv.setDrag(null);
  }
  // The board panned or zoomed, or someone changed the map: the place under
  // the resting pointer may be another one.
  useLayoutEffect(() => {
    if (press.current?.on) follow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, mv.laidOut, dragging]);
  // Written changes arrive with the next frame: the preview stays until then.
  useLayoutEffect(() => {
    ref.current.mv.setDrag((d) => (d?.released ? null : d));
  }, [stored]);
  // The board is locked or no longer this person's to edit: the drag is given up.
  useEffect(() => {
    if (!editable) endDrag(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editable]);
  // Near an edge the board pans along.
  useEffect(() => {
    if (!dragging) return;
    let last = performance.now(),
      frame = 0;
    const step = (now: number) => {
      const ms = Math.min(50, now - last);
      last = now;
      const p = press.current;
      const r = ref.current.container.current?.getBoundingClientRect();
      if (p && r) {
        // From 0 at DRAG_EDGE to 1 at the edge and past it.
        const pull = (at: number, low: number, high: number) =>
          Math.max(0, Math.min(1, 1 - (high - at) / DRAG_EDGE)) - Math.max(0, Math.min(1, 1 - (at - low) / DRAG_EDGE));
        const dx = pull(p.client.x, r.left, r.right) * ms,
          dy = pull(p.client.y, r.top, r.bottom) * ms;
        if (dx || dy) ref.current.setView((v) => ({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom }));
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [dragging]);
  // Topics move to their new place from where they are on screen; their
  // lines follow in CSS with the same time and easing.
  useLayoutEffect(() => {
    if (!glide) return;
    const before = places.current;
    const now = new Map(items.filter(isMindTopic).map((i) => [i.id, { x: i.x, y: i.y }]));
    places.current = now;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [id, to] of now) {
      const from = before.get(id);
      if (!from || (from.x === to.x && from.y === to.y)) continue;
      const el = document.getElementById(topicDomId(id));
      if (!el) continue;
      const on = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      for (const a of el.getAnimations()) a.cancel();
      el.animate([{ transform: `translate(${from.x + on.e - to.x}px, ${from.y + on.f - to.y}px)` }, { transform: "translate(0px, 0px)" }], { duration: GLIDE_MS, easing: "ease-out" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glide, items]);
  useEffect(() => {
    if (!glide || drag) return;
    const timer = setTimeout(() => setGlide(false), GLIDE_MS + 60);
    return () => clearTimeout(timer);
  }, [glide, drag]);
  const itemClass = (item: WhiteboardItem) => {
    if (!glide) return "";
    if (isMindLine(item)) return ` wb-mind-glide${dragging && item.to?.id === drag.id ? " wb-mind-held-line" : ""}`;
    if (!dragging || item.id !== drag.id) return "";
    return drag.to ? " wb-mind-held" : " wb-mind-away";
  };

  // A new map at `at` (the middle of the view): its central topic selected
  // and in edit mode with its text selected (spec §3).
  const insert = (at = ref.current.center()) => {
    if (!ref.current.editable) return;
    finish();
    apply(createMindMap(newId(), at, t("Zentrales Thema", "Central topic")), { created: true, selectAll: true });
  };

  // ---- Keyboard with a topic selected (spec §4.1) ----
  const menuByKey = useRef(0);
  function onKeyDown(e: React.KeyboardEvent): boolean {
    if (e.nativeEvent.isComposing) return false;
    // While a topic is dragged only Escape counts: it gives up the drag.
    if (press.current?.on) {
      e.preventDefault();
      if (e.key === "Escape") endDrag(false);
      return true;
    }
    const mod = (e.ctrlKey || e.metaKey) && !e.getModifierState?.("AltGraph");
    const { editRef, editable } = ref.current;
    // The editor of a topic is opening: its keys; typing goes on below.
    const opening = editRef.current && editRef.current !== editing ? editRef.current : null;
    if (opening && isMindTopic(storedById.get(opening) ?? byId.get(opening))) {
      if (e.key === "Enter" || e.key === "Tab" || e.key === "Escape") return editorKey(e, opening);
      return false;
    }
    if (!topic) return false;
    const id = topic;
    const item = byId.get(id)!;
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      menuByKey.current = Date.now();
      openMenu({ anchor: topicRect(item), topic: id });
      return true;
    }
    if (mod) return false;
    const tree = treeOf(id);
    if (ARROWS.has(e.key)) {
      e.preventDefault();
      const key = e.key as MindKey;
      if (e.altKey) {
        // Alt+← is "back" in the browser: always taken here (§4.1).
        if (!editable || item.locked || !tree || isMindRoot(item)) return true;
        const out = outwardOf(id);
        const orderKeys: MindKey[] = tree.layout === "down" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
        if (key === orderKeys[0]) act.move(id, -1);
        else if (key === orderKeys[1]) act.move(id, 1);
        else if (key === out) act.demote(id);
        else if (key === OPPOSITE[out]) act.promote(id);
        return true;
      }
      if (e.shiftKey) return true;
      // Outwards on a folded topic unfolds it.
      const out = isMindRoot(item) ? null : outwardOf(id);
      if (key === out && mindFolded(item, mv.own) && tree?.children.get(id)?.length) {
        act.fold(id);
        return true;
      }
      const next = mindNeighbor(stored, id, key, mv.own);
      if (next) {
        // Read out as the board's active tree item (boardProps).
        select(next);
      }
      return true;
    }
    // Space folds a topic with subtopics when it is let go, unless the board
    // was panned while it was held; the board pans with Space either way
    // (onKeyUp). A topic without subtopics leaves Space to the board.
    if (e.key === " ") {
      if (!e.repeat && tree?.children.get(id)?.length) {
        const v = ref.current.view;
        spaceFold.current = { id, view: `${v.x},${v.y},${v.zoom}` };
      }
      return false;
    }
    if (!editable) return false;
    if (e.key === "Tab") {
      e.preventDefault();
      if (item.locked) return true;
      if (e.shiftKey) act.promote(id);
      else act.child(id);
      return true;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      act.sibling(id);
      return true;
    }
    if (e.key === "F2") {
      e.preventDefault();
      if (!item.locked) act.edit(id);
      return true;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      act.remove(id);
      return true;
    }
    // Typing replaces the text (§4.1); dead keys and IME open it empty.
    const typed = (e.key.length === 1 && (!e.altKey || e.getModifierState?.("AltGraph"))) || e.key === "Dead" || e.key === "Process";
    if (typed && !item.locked && !item.covered) {
      e.preventDefault();
      startEdit(id, e.key.length === 1 ? e.key : "");
      return true;
    }
    return false;
  }

  const spaceFold = useRef<{ id: string; view: string } | null>(null);
  function onKeyUp(e: React.KeyboardEvent) {
    if (e.key !== " ") return;
    const pending = spaceFold.current;
    spaceFold.current = null;
    if (!pending) return;
    const v = ref.current.view;
    // Panned while held, or the selection moved on: no fold.
    if (`${v.x},${v.y},${v.zoom}` !== pending.view || !ref.current.selection.has(pending.id) || ref.current.selection.size !== 1) return;
    act.fold(pending.id);
  }

  // ---- Keys in the text field of a topic (spec §4.2) ----
  function editorKey(e: React.KeyboardEvent, id: string): boolean {
    // Composing (IME, accents): the keys belong to the keyboard.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return false;
    const back = () => requestAnimationFrame(() => ref.current.container.current?.focus({ preventScroll: true }));
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      finish();
      back();
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      finish(true);
      back();
      return true;
    }
    if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      back();
      if (e.shiftKey) {
        if (finish()) act.promote(id);
      } else act.child(id);
      return true;
    }
    return false;
  }
  const onEditorKey = (e: React.KeyboardEvent, item: WhiteboardItem) => (isMindTopic(item) ? editorKey(e, item.id) : false);

  // ---- Context menu (spec §4.7) ----
  const [menu, setMenu] = useState<Menu | null>(null);
  const openMenu = (m: Menu) => {
    finish();
    setMenu(m);
  };
  const topicRect = (item: WhiteboardItem) => {
    const box = ref.current.container.current?.getBoundingClientRect();
    const { view } = ref.current;
    const x = (box?.left ?? 0) + (item.x - view.x) * view.zoom,
      y = (box?.top ?? 0) + (item.y + item.h - view.y) * view.zoom;
    return new DOMRect(x, y + 4, 0, 0);
  };
  function onContextMenu(e: React.MouseEvent) {
    const target = e.target as Element;
    // Typing: the browser's own menu (paste, spelling).
    if (target.closest?.("textarea, input, [contenteditable=true]")) return;
    if (Date.now() - menuByKey.current < 600) {
      e.preventDefault();
      return;
    }
    if (!target.closest?.(".wb-canvas")) return;
    // A right press on an item captures the pointer for the canvas
    // (whiteboard.tsx onItemDown), and Chromium then sends the menu event to
    // the canvas: the item is the one under the pointer.
    const at = e.button === 2 && !target.closest?.("[data-item]") ? document.elementFromPoint(e.clientX, e.clientY) : target;
    const id = at?.closest?.("[data-item]")?.getAttribute("data-item");
    const item = id ? byId.get(id) : undefined;
    // The menu key without a pointer: at the selected topic.
    if (!item && e.button !== 2 && topic) {
      e.preventDefault();
      return openMenu({ anchor: topicRect(byId.get(topic)!), topic });
    }
    endHold();
    // Everything else (other elements, the empty canvas) keeps the
    // browser's menu, as before.
    if (!item || !isMindTopic(item)) return;
    e.preventDefault();
    ref.current.setSelection(new Set([item.id]));
    openMenu({ anchor: new DOMRect(e.clientX, e.clientY, 0, 0), topic: item.id });
  }
  // A finger resting on a topic opens the same menu, a sheet on phones.
  const held = useRef<{ x: number; y: number; pointer: number; timer: number } | null>(null);
  function endHold() {
    if (held.current) window.clearTimeout(held.current.timer);
    held.current = null;
  }
  useEffect(() => endHold, []);
  function holdTopic(e: React.PointerEvent, item: WhiteboardItem, opened: () => void) {
    const second = !!held.current;
    endHold();
    if (second || e.pointerType !== "touch" || !isMindTopic(item) || ref.current.editing === item.id) return;
    const { clientX: x, clientY: y, pointerId: pointer } = e;
    const timer = window.setTimeout(() => {
      held.current = null;
      // Android sends its own menu event as well.
      menuByKey.current = Date.now();
      haptic("light");
      opened();
      // Lifting the finger is no tap on the sheet that is now under it.
      const lift = (up: TouchEvent) => {
        window.removeEventListener("touchend", lift, true);
        window.removeEventListener("touchcancel", lift, true);
        if (up.type === "touchend" && up.cancelable) up.preventDefault();
      };
      window.addEventListener("touchend", lift, { capture: true, passive: false });
      window.addEventListener("touchcancel", lift, true);
      ref.current.setSelection(new Set([item.id]));
      openMenu({ anchor: new DOMRect(x, y, 0, 0), topic: item.id });
    }, HOLD_MS);
    held.current = { x, y, pointer, timer };
  }
  function moveHold(e: React.PointerEvent) {
    const h = held.current;
    if (h && h.pointer === e.pointerId && Math.hypot(e.clientX - h.x, e.clientY - h.y) > HOLD_SLOP) endHold();
  }
  const keysOf = (id: string) => {
    const tree = treeOf(id);
    if (!tree || isMindRoot(storedById.get(id))) return { out: "ArrowRight", up: "ArrowUp", down: "ArrowDown" };
    const down = tree.layout === "down";
    return { out: outwardOf(id), up: down ? "ArrowLeft" : "ArrowUp", down: down ? "ArrowRight" : "ArrowDown" };
  };
  const menuItems = (m: Menu): BlockMenuItem[] => {
    const all = stored;
    const id = m.topic;
    const item = all.find((i) => i.id === id);
    if (!item) return [];
    const root = isMindRoot(item);
    const off = !editable || !!item.locked;
    const keys = keysOf(id);
    const kids = treeOf(id)?.children.get(id)?.length ?? 0;
    const folded = mindFolded(item, mv.own);
    return [
      { icon: <PencilSimple size={16} />, label: t("Text bearbeiten", "Edit text"), shortcut: "F2", disabled: off, run: () => act.edit(id) },
      "separator",
      { icon: <Plus size={16} />, label: t("Unterthema hinzufügen", "Add subtopic"), shortcut: "Tab", disabled: off, run: () => act.child(id) },
      {
        icon: <Plus size={16} />,
        label: root ? t("Hauptast hinzufügen", "Add main branch") : t("Thema darunter hinzufügen", "Add topic below"),
        shortcut: "Enter",
        disabled: !editable,
        run: () => act.sibling(id),
      },
      "separator",
      { icon: <TextOutdent size={16} />, label: t("Eine Ebene höher", "Promote one level"), shortcut: "Shift+Tab", disabled: !editable || !mindPromote(all, id), run: () => act.promote(id) },
      { icon: <TextIndent size={16} />, label: t("Eine Ebene tiefer", "Demote one level"), shortcut: `Alt+${keys.out}`, disabled: !editable || !mindDemote(all, id), run: () => act.demote(id) },
      { icon: <CaretUp size={16} />, label: t("Thema nach oben", "Move topic up"), shortcut: `Alt+${keys.up}`, disabled: !editable || !mindMove(all, id, -1), run: () => act.move(id, -1) },
      { icon: <CaretDown size={16} />, label: t("Thema nach unten", "Move topic down"), shortcut: `Alt+${keys.down}`, disabled: !editable || !mindMove(all, id, 1), run: () => act.move(id, 1) },
      "separator",
      {
        icon: folded ? <Plus size={16} /> : <CaretUp size={16} />,
        label: folded ? t("Ast ausklappen", "Expand branch") : t("Ast einklappen", "Collapse branch"),
        shortcut: "Space",
        disabled: !kids,
        run: () => act.fold(id),
      },
      "separator",
      { icon: <Trash size={16} />, label: t("Nur dieses Thema löschen", "Delete only this topic"), danger: true, disabled: !editable || !mindRemoveOnly(all, id), run: () => act.removeOnly(id) },
      {
        icon: <Trash size={16} />,
        label: root ? t("Mindmap löschen", "Delete mind map") : t("Ast löschen", "Delete branch"),
        shortcut: "Delete",
        danger: true,
        disabled: !editable || !mindRemoveBranch(all, id),
        run: () => act.remove(id),
      },
      ];
  };

  // Worked out once per change of the map, not on every pan or zoom.
  const menuList = useMemo(
    () => (menu ? menuItems(menu) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [menu, stored, mv.own, editable],
  );

  // ---- Controls on the topics (spec §4.4, §4.6) ----
  const shownTopics = useMemo(() => (hasTopics ? items.filter(isMindTopic) : []), [items, hasTopics]);
  // In board units: the same while the board pans; worked out again when the
  // zoom, the maps, the folding or the selected topic change.
  const zoom = view.zoom;
  const controls: ReactNode = useMemo(
    () =>
    shownTopics.length && zoom >= 0.3 ? (
      <g className="wb-mind-controls" data-ui>
        {shownTopics.map((item) => {
          const tree = treeOf(item.id);
          if (!tree) return null;
          const kids = tree.children.get(item.id)?.length ?? 0;
          const root = isMindRoot(item);
          const folded = mindFolded(item, mv.own);
          const s = CONTROL / zoom,
            gap = 4 / zoom;
          const down = tree.layout === "down";
          const left = !root && tree.side.get(item.id) === "left";
          const cy = item.y + item.h / 2;
          // The k-th place outwards from the topic, on its branch side.
          const outAt = (k: number) =>
            down
              ? { x: item.x + item.w / 2 - s / 2, y: item.y + item.h + gap + k * (s + gap) }
              : { x: left ? item.x - gap - s - k * (s + gap) : item.x + item.w + gap + k * (s + gap), y: cy - s / 2 };
          // The central topic's branches go both ways: its control only folded.
          const foldShown = kids > 0 && (!root || folded);
          // Phones: the bar at the bottom adds topics (dock).
          const chosen = topic === item.id && !editing && editable && !item.locked && !api.phone;
          const out: ReactNode[] = [];
          if (foldShown) {
            const n = folded ? (index.below.get(item.id) ?? 0) : 0;
            const label = folded ? t(`Ausklappen: ${plural(t, n)}`, `Expand: ${plural(t, n)}`) : t("Einklappen", "Collapse");
            const p = outAt(0);
            const w = folded && n > 9 ? s * (n > 99 ? 1.7 : 1.35) : s;
            out.push(
              <Control key="fold" x={left && !down ? p.x - (w - s) : p.x} y={p.y} w={w} h={s} label={label} className={`wb-mind-fold${folded ? " folded" : ""}`} stroke={item.stroke} expanded={!folded} touch={api.phone ? Math.min(TOUCH / zoom, item.h + MIND_GAP.sibling) : undefined} onRun={() => act.fold(item.id)}>
                {folded ? String(n) : "−"}
              </Control>,
            );
          }
          if (chosen) {
            const p = outAt(foldShown ? 1 : 0);
            out.push(
              <Control key="child" x={p.x} y={p.y} w={s} h={s} label={t("Unterthema hinzufügen", "Add subtopic") + hints.suffix("Tab")} className="wb-mind-add" onRun={() => act.child(item.id)}>
                +
              </Control>,
            );
            if (!root) {
              const q = down ? { x: item.x + item.w + gap, y: cy - s / 2 } : { x: item.x + item.w / 2 - s / 2, y: item.y + item.h + gap };
              out.push(
                <Control key="sibling" x={q.x} y={q.y} w={s} h={s} label={t("Thema darunter hinzufügen", "Add topic below") + hints.suffix("Enter")} className="wb-mind-add" onRun={() => act.sibling(item.id)}>
                  +
                </Control>,
              );
            }
          }
          return out.length ? <g key={item.id}>{out}</g> : null;
        })}
      </g>
    ) : null,
    // act and the labels read the latest board through ref; hints.suffix
    // only depends on hints.visible and hints.mac.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownTopics, zoom, index, mv.own, topic, editing, editable, api.phone, t, hints.visible, hints.mac],
  );

  // ---- The dragged topic, and where it goes (spec §4.6) ----
  const dragWorld = (): ReactNode => {
    const item = drag && byId.get(drag.id);
    if (!item) return null;
    const parent = drag.to ? byId.get(drag.to.parentId) : undefined;
    const pad = 4 / zoom,
      s = CONTROL / zoom;
    const more = index.below.get(item.id) ?? 0;
    const w = more > 9 ? s * 1.7 : s * 1.35;
    return (
      <g className="wb-mind-drag" data-ui aria-hidden>
        {parent && (
          <>
            <rect className="wb-mind-hole" x={item.x} y={item.y} width={item.w} height={item.h} rx={12} />
            <rect className="wb-mind-target" x={parent.x - pad} y={parent.y - pad} width={parent.w + 2 * pad} height={parent.h + 2 * pad} rx={12 + pad} />
          </>
        )}
        {/* follow() places it under the pointer. */}
        <g ref={ghost} className="wb-mind-ghost">
          <WhiteboardShape item={{ ...(storedById.get(item.id) ?? item), x: 0, y: 0 }} items={byId} pages={[]} />
          {more > 0 && (
            <g className="wb-mind-count">
              <rect x={item.w - w / 2} y={-s / 2} width={w} height={s} rx={s / 2} />
              <text x={item.w} y={0} fontSize={s * 0.54} textAnchor="middle" dominantBaseline="central">
                +{more}
              </text>
            </g>
          )}
        </g>
      </g>
    );
  };
  const world = dragging ? dragWorld() : controls;

  // ---- Accessibility of the topics (spec §8) ----
  // Each map is a tree that owns its topics (aria-owns in the chrome below);
  // the focused board points at the selected one. "application": screen
  // readers hand Tab, Enter and the arrows to the map.
  const uid = useId();
  const topicDomId = (id: string) => `${uid}-${id}`;
  const boardProps = topic && !editing ? { role: "application", "aria-activedescendant": topicDomId(topic) } : {};
  const itemProps = (item: WhiteboardItem): Record<string, string | number | boolean | undefined> => {
    if (isMindLine(item)) return { "aria-hidden": true };
    if (!isMindTopic(item)) return {};
    const tree = treeOf(item.id);
    const kids = tree?.children.get(item.id)?.length ?? 0;
    const [pos, size] = index.place.get(item.id) ?? [1, 1];
    return {
      id: topicDomId(item.id),
      role: "treeitem",
      "aria-posinset": pos,
      "aria-setsize": size,
      "aria-level": (tree?.depth.get(item.id) ?? 0) + 1,
      "aria-expanded": kids ? !mindFolded(item, mv.own) : undefined,
      "aria-selected": selection.has(item.id),
      "aria-label": topicName(t, item),
    };
  };

  // ---- The map's bar (spec §4.6, §5) ----
  // Topics show the map's actions; their own format after "Format".
  const [formatOpen, setFormatOpen] = useState(false);
  const selectionKey = [...selection].sort().join(" ");
  useEffect(() => setFormatOpen(false), [selectionKey]);
  const onlyTopics = (selected: WhiteboardItem[]) => selected.length > 0 && selected.every(isMindTopic);
  const bar = (selected: WhiteboardItem[]): ReactNode => {
    // Phones: the map's actions are in the bar at the bottom (dock).
    if (!onlyTopics(selected) || (api.phone && topic)) return null;
    const one = selected.length === 1 ? selected[0] : null;
    const isRoot = !!one && isMindRoot(one);
    const root = one ? (isRoot ? one.id : one.mindMap) : selected[0].mindMap;
    const tip = (label: string, combo: string) => label + hints.suffix(combo);
    const sibling = isRoot ? t("Hauptast", "Main branch") : t("Thema darunter", "Topic below");
    const remove = isRoot ? t("Mindmap löschen", "Delete mind map") : t("Ast löschen", "Delete branch");
    return (
      <>
        <button className="wb-mind-text" disabled={!one || !!one.locked} title={tip(t("Unterthema", "Subtopic"), "Tab")} onClick={() => one && act.child(one.id)}>
          <Plus size={14} weight="bold" /> {t("Unterthema", "Subtopic")}
        </button>
        <button className="wb-mind-text" disabled={!one} title={tip(sibling, "Enter")} onClick={() => one && act.sibling(one.id)}>
          <Plus size={14} weight="bold" /> {sibling}
        </button>
        <span className="wb-sep" />
        <span className="wb-mind-levels" role="group" aria-label={t("Zeigen", "Show")}>
          <span aria-hidden>{t("Zeigen:", "Show:")}</span>
          <button className="wb-mind-text" title={t("Zeigen: 1 Ebene", "Show: 1 level")} disabled={!root} onClick={() => root && act.levels(root, 1)}>
            {t("1 Ebene", "1 level")}
          </button>
          <button className="wb-mind-text" title={t("Zeigen: 2 Ebenen", "Show: 2 levels")} disabled={!root} onClick={() => root && act.levels(root, 2)}>
            {t("2 Ebenen", "2 levels")}
          </button>
          <button className="wb-mind-text" title={t("Zeigen: Alles", "Show: All")} disabled={!root} onClick={() => root && act.levels(root, 99)}>
            {t("Alles", "All")}
          </button>
        </span>
        <span className="wb-sep" />
        <button aria-label={t("Rückgängig", "Undo")} title={tip(t("Rückgängig", "Undo"), "Mod+Z")} onClick={act.undo}>
          <ArrowCounterClockwise size={16} />
        </button>
        <button aria-label={t("Wiederholen", "Redo")} title={tip(t("Wiederholen", "Redo"), hints.mac ? "Mod+Shift+Z" : "Mod+Y")} onClick={act.redo}>
          <ArrowClockwise size={16} />
        </button>
        <button className="wb-mind-center" aria-label={t("Mindmap zentrieren", "Centre the mind map")} title={t("Mindmap zentrieren", "Centre the mind map")} disabled={!root} onClick={() => root && act.center(root)}>
          <CornersIn size={16} />
        </button>
        <span className="wb-sep" />
        <button
          aria-label={t("Format", "Format")}
          title={t("Format des Themas", "Format of the topic")}
          aria-expanded={formatOpen}
          className={formatOpen ? "active" : ""}
          onClick={() => setFormatOpen((open) => !open)}
        >
          <PaintBrush size={16} />
        </button>
        {/* Phones have it at the end of the bar, outside what scrolls. */}
        {!api.phone && (
          <button aria-label={remove} title={tip(remove, "Delete")} onClick={() => (one ? act.remove(one.id) : ref.current.removeSelection())}>
            <Trash size={16} />
          </button>
        )}
        {formatOpen && <span className="wb-mind-break" />}
      </>
    );
  };
  // Phones: the board's style bar of a topic only for its format.
  const hidesBar = () => dragging || (api.phone && !!topic && (!formatOpen || !!editing));
  const hidesStyle = (selected: WhiteboardItem[]) => onlyTopics(selected) && !formatOpen;
  // What the bar keeps clear of: the shown topics of the selected maps.
  const barBox = (selected: WhiteboardItem[]) => {
    if (!onlyTopics(selected)) return null;
    const maps = new Set(selected.map((i) => i.mindMap));
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const i of shownTopics)
      if (maps.has(i.mindMap)) {
        x0 = Math.min(x0, i.x);
        y0 = Math.min(y0, i.y);
        x1 = Math.max(x1, i.x + i.w);
        y1 = Math.max(y1, i.y + i.h);
      }
    return x0 < x1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };

  // ---- Removing a selection with topics (spec §4.5) ----
  // Every topic goes with its branch; branches with a locked topic stay.
  const removal = (ids: Iterable<string>) => {
    const out = new Set<string>();
    const at = new Map(storedNow().map((i) => [i.id, i]));
    for (const id of ids) {
      if (!isMindTopic(at.get(id))) continue;
      const tree = treeOf(id);
      if (!tree) continue;
      const branch = mindBranchIds(tree, id);
      if (branch.some((b) => at.get(b)?.locked)) continue;
      for (const b of branch) out.add(b);
    }
    return out;
  };

  // ---- Copies (spec §7) ----
  // A copied topic takes its branch along (folded topics too); lines never.
  const forCopy = <I extends WhiteboardItem>(list: I[]): WhiteboardItem[] => {
    const plain = list.filter((i) => !isMindLine(i));
    if (!plain.some(isMindTopic)) return plain;
    const at = new Map(storedNow().map((i) => [i.id, i]));
    const out = new Map<string, WhiteboardItem>(plain.map((i) => [i.id, i]));
    for (const item of plain) {
      if (!isMindTopic(item)) continue;
      const tree = treeOf(item.id);
      if (tree) for (const id of mindBranchIds(tree, item.id)) if (!out.has(id) && at.has(id)) out.set(id, at.get(id)!);
    }
    return [...out.values()].sort((a, b) => (a.z || 0) - (b.z || 0));
  };

  // A click into the field being edited does not end the step.
  const keepsStep = (e: React.PointerEvent) => !!session.current && !!(e.target as Element).closest?.("textarea.wb-editor");

  // ---- Phones: the actions of the selected topic (spec §4.9) ----
  const dockKeys = useToolbarKeys<HTMLDivElement>(api.clicked);
  const dockItem = api.phone && editable && topic && !editing ? byId.get(topic) : undefined;
  const dock = (() => {
    if (!dockItem) return null;
    const id = dockItem.id;
    const root = isMindRoot(dockItem);
    const off = !!dockItem.locked;
    const folded = mindFolded(dockItem, mv.own);
    const actions: { key: string; icon: ReactNode; label: string; disabled?: boolean; danger?: boolean; pressed?: boolean; run: () => void }[] = [
      { key: "child", icon: <ArrowElbowDownRight size={20} />, label: t("Unterthema", "Subtopic"), disabled: off, run: () => act.child(id) },
      { key: "sibling", icon: <RowsPlusBottom size={20} />, label: root ? t("Hauptast", "Main branch") : t("Thema darunter", "Topic below"), run: () => act.sibling(id) },
      { key: "promote", icon: <TextOutdent size={20} />, label: t("Ebene höher", "Level up"), disabled: !mindPromote(stored, id), run: () => act.promote(id) },
      { key: "demote", icon: <TextIndent size={20} />, label: t("Ebene tiefer", "Level down"), disabled: !mindDemote(stored, id), run: () => act.demote(id) },
      { key: "edit", icon: <PencilSimple size={20} />, label: t("Bearbeiten", "Edit"), disabled: off, run: () => act.edit(id) },
      {
        key: "fold",
        icon: folded ? <CaretDown size={20} /> : <CaretUp size={20} />,
        label: folded ? t("Ausklappen", "Expand") : t("Einklappen", "Collapse"),
        disabled: !treeOf(id)?.children.get(id)?.length,
        run: () => act.fold(id),
      },
      { key: "format", icon: <PaintBrush size={20} />, label: t("Format", "Format"), pressed: formatOpen, run: () => setFormatOpen((open) => !open) },
      { key: "remove", icon: <Trash size={20} />, label: t("Löschen", "Delete"), danger: true, disabled: !mindRemoveBranch(stored, id), run: () => act.remove(id) },
    ];
    return (
      <div ref={dockKeys} className="wb-mind-dock" role="toolbar" aria-label={t("Thema", "Topic")} onPointerDown={(e) => e.stopPropagation()}>
        {actions.map((a) => (
          <button key={a.key} className={a.danger ? "danger" : a.pressed ? "active" : undefined} title={a.label} aria-pressed={a.pressed} disabled={a.disabled} onClick={a.run}>
            {a.icon}
            <span>{a.label}</span>
          </button>
        ))}
      </div>
    );
  })();
  // A tapped topic the bar would cover moves above it.
  const dockId = dockItem?.id;
  const [, relaid] = useState(0);
  useEffect(() => {
    if (!dockId) return;
    showTopic(dockId);
    // Turning the phone: the topic comes out from under the bar again.
    const again = () => {
      showTopic(dockId);
      relaid((n) => n + 1);
    };
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [dockId]);

  // ---- Chrome: hint, help, menu, announcements ----
  const hintTree = topic ? treeOf(topic) : undefined;
  const hint = editable && hints.visible && !!hintTree && hintTree.order.length < 4;
  const k = (combo: string) => formatCombo(combo, hints.mac);
  // [what to press, what it does, a key (not words like "Arrow keys")]
  const rows: [string, string, boolean?][] = [
    [k("Tab"), t("Unterthema", "Subtopic")],
    [k("Enter"), t("Bestätigen; noch einmal: Thema darunter", "Confirm; again: topic below")],
    [k("Shift+Enter"), t("Zeilenumbruch", "New line")],
    [k("Shift+Tab"), t("Eine Ebene höher", "Promote one level")],
    [`${k("Alt+ArrowLeft")} / ${k("Alt+ArrowRight")}`, t("Zur Mitte: höher; nach außen: tiefer", "Towards the centre: promote; outwards: demote")],
    [`${k("Alt+ArrowUp")} / ${k("Alt+ArrowDown")}`, t("Reihenfolge ändern", "Change the order")],
    [k("Space"), t("Ein- oder ausklappen", "Collapse or expand")],
    [k("F2"), t("Bearbeiten, Text behalten", "Edit, keeping the text")],
    [k("Delete"), t("Ast löschen", "Delete the branch")],
    [t("Pfeiltasten", "Arrow keys"), t("Zu einem anderen Thema", "Go to another topic"), false],
    [t("Tippen", "Typing"), t("Ersetzt den Text", "Replaces the text"), false],
    [k("Escape"), t("Eingabe verwerfen", "Discard the typing")],
    [k("Mod+Z"), t("Rückgängig", "Undo")],
    [t("Ziehen", "Drag"), t("Unter ein anderes Thema oder an eine andere Stelle", "Under another topic or to another place"), false],
    [t("Rechtsklick", "Right click"), t("Menü mit allen Aktionen", "Menu with every action"), false],
  ];
  const chrome = (
    <>
      <div className="sr-only" role="status" aria-live="polite">
        {said}
      </div>
      {[...trees.values()].map((tree) => (
        <div
          key={tree.rootId}
          role="tree"
          className="sr-only"
          aria-label={t("Mindmap", "Mind map")}
          aria-owns={tree.order.filter((id) => byId.has(id)).map(topicDomId).join(" ")}
        />
      ))}
      {dock}
      {hint && (
        <div className="wb-mind-hint" aria-hidden>
          <kbd>{k("Tab")}</kbd>: {t("Unterthema", "subtopic")} · <kbd>{k("Enter")}</kbd>: {t("weiteres Thema", "another topic")}
        </div>
      )}
      {helpAvailable && !api.docked && (
        <button
          className={`wb-mind-help-toggle${helpShown ? " active" : ""}`}
          aria-expanded={helpShown}
          aria-controls="wb-mind-help"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
          }}
          onClick={() => toggleHelp()}
        >
          <Keyboard size={16} /> {t("Tastenkürzel", "Shortcuts")}
        </button>
      )}
      {helpShown && (
        <aside
          id="wb-mind-help"
          className="wb-side-panel wb-mind-help"
          aria-label={t("Tastenkürzel der Mindmap", "Mind map shortcuts")}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              toggleHelp(false);
              ref.current.container.current?.focus({ preventScroll: true });
            }
            e.stopPropagation();
          }}
        >
          <header>
            <strong>{t("Tastenkürzel", "Shortcuts")}</strong>
            <button className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => toggleHelp(false)}>
              <X size={16} />
            </button>
          </header>
          <dl className="wb-mind-keys">
            {rows.map(([key, what, isKey = true]) => (
              <div key={key + what}>
                <dt>{isKey ? <kbd>{key}</kbd> : key}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </aside>
      )}
      {menu && (
        <div className="wb-mind-menu" onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <BlockMenu
            anchor={menu.anchor}
            label={t("Thema", "Topic")}
            views={{ main: { title: t("Thema", "Topic"), items: menuList } }}
            onClose={(reason) => {
              setMenu(null);
              if (reason !== "away") requestAnimationFrame(() => ref.current.container.current?.focus({ preventScroll: true }));
            }}
          />
        </div>
      )}
    </>
  );

  return {
    hasTopics,
    // Topics other than the central one are placed by the layout: the board
    // does not move or size them, a drag gives them another place in the map.
    pinned: (item: WhiteboardItem | undefined) => isMindTopic(item) && !isMindRoot(item),
    dragging,
    pressTopic,
    dragTo,
    endDrag,
    holdTopic,
    moveHold,
    endHold,
    itemClass,
    onKeyDown,
    onKeyUp,
    onEditorKey,
    onContextMenu,
    keepsStep,
    world,
    chrome,
    bar,
    hidesStyle,
    barBox,
    itemProps,
    boardProps,
    hidesBar,
    // Text fields of topics: as tall as the topic (app/whiteboard-board.css).
    editorClass: (item: WhiteboardItem) => (isMindTopic(item) ? " wb-mind-editor" : ""),
    insert,
    removal,
    removedToast,
    forCopy,
    stored: (id: string) => storedById.get(id),
  };
}

// A round button on the board (fold, "+"): the press does not reach the
// board, so it neither selects nor drags.
function Control({
  x,
  y,
  w,
  h,
  label,
  className,
  stroke,
  expanded,
  touch,
  onRun,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  className: string;
  stroke?: string;
  expanded?: boolean;
  // Side of a larger, unseen area that takes taps.
  touch?: number;
  onRun: () => void;
  children: ReactNode;
}) {
  return (
    <g
      className={`wb-mind-control ${className}`}
      role="button"
      aria-label={label}
      aria-expanded={expanded}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      onClick={(e) => {
        e.stopPropagation();
        onRun();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <title>{label}</title>
      {touch && touch > h ? <rect className="wb-mind-touch" x={x + (w - Math.max(w, touch)) / 2} y={y + (h - touch) / 2} width={Math.max(w, touch)} height={touch} /> : null}
      <rect x={x} y={y} width={w} height={h} rx={h / 2} style={stroke ? { stroke } : undefined} />
      <text x={x + w / 2} y={y + h / 2} fontSize={h * 0.58} textAnchor="middle" dominantBaseline="central">
        {children}
      </text>
    </g>
  );
}
