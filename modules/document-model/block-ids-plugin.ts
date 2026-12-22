// The editor side of block ids (modules/document-model/block-ids.ts, #88):
// - BlockIds gives blocks that are new or changed by this person an id, and
//   a block that shares its id with an earlier one (a copy) a new one. Only
//   local changes: ids from other people arrive with their blocks, so two
//   editors never race to name the same new block. Blocks of older
//   documents get theirs once they are edited, or when someone copies a
//   link to them.
// - HeadingLinks shows a small link symbol after a heading (on hover, and
//   in the outline); a click copies the heading's link.
import { z } from "zod";
import { Extension, getChangedRanges } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
import { linkableBlocks, newBlockId, validBlockId } from "./block-ids";
import { tr } from "@/modules/i18n/locale-tag";

export const blockIdsKey = new PluginKey("blockIds");

type Range = { from: number; to: number };
// The ids for the blocks in `ranges` (where this person changed something):
// a block without id, or one whose id an earlier block already has (a
// copy), gets a new one. Attribute steps only: suggestions
// (modules/document-model/suggestions.ts) leave them alone. Null when nothing is missing.
export function blockIdTransaction(state: EditorState, ranges: Range[]): Transaction | null {
  if (!ranges.length) return null;
  const touched = (pos: number, size: number) => ranges.some((r) => pos <= r.to && pos + size >= r.from);
  const seen = new Set<string>();
  const fix: { pos: number; id: string }[] = [];
  for (const { node, pos } of linkableBlocks(state.doc)) {
    const id = validBlockId(node.attrs.blockId);
    if (id && !seen.has(id)) {
      seen.add(id);
      continue;
    }
    if (!touched(pos, node.nodeSize)) continue;
    let fresh = newBlockId();
    while (seen.has(fresh)) fresh = newBlockId();
    seen.add(fresh);
    fix.push({ pos, id: fresh });
  }
  if (!fix.length) return null;
  const change = state.tr;
  for (const { pos, id } of fix) change.setNodeAttribute(pos, "blockId", id);
  // A step clears the stored marks: the bold an input rule ("**fetter**")
  // just ended would otherwise go on with the text typed next.
  if (state.storedMarks) change.setStoredMarks(state.storedMarks);
  return change.setMeta(blockIdsKey, true);
}

// Script animations (Web Animations, not CSS) running in the editor: the
// glide of moved blocks and their neighbours.
const gliding = (dom: HTMLElement | undefined) =>
  (dom?.getAnimations?.({ subtree: true }) ?? []).some(
    (a) => a.playState === "running" && !("animationName" in a) && !("transitionProperty" in a),
  );

// Dispatches the ids as part of the undo step of the change that needed
// them, however long after it they come. Yjs joins a change with the last
// undo step only within its capture time (half a second) and not after
// stopCapturing() (modules/documents/block-shortcuts.ts): ids that came later – the
// browser busy right after a change, as after turning a block into a
// toggle – were an undo step of their own, so the first ⌘Z only took the
// ids back and the change itself needed a second one. Ids for changes
// kept out of undo, or after an undo in between, stay out of it. Either
// way the capture time stays as it was, so typing on is grouped as without
// the ids.
function dispatchIds(view: EditorView, change: Transaction, joinLastStep: boolean) {
  const undo = yUndoPluginKey.getState(view.state)?.undoManager;
  if (!undo) {
    view.dispatch(change);
    return;
  }
  const last = undo.lastChange;
  if (joinLastStep && undo.undoStack.length) undo.lastChange = Date.now();
  else change.setMeta("addToHistory", false);
  try {
    view.dispatch(change);
  } finally {
    undo.lastChange = last;
  }
}

// Collects where local changes happened and names the blocks there right
// after the change, in a transaction of its own: appended to the typing
// itself, the Yjs binding could not follow it (its position tracking
// expects the synced text of the previous change).
export function blockIdsPlugin() {
  let ranges: Range[] = [];
  // Whether a change behind `ranges` is in the undo history, and whether
  // an undo or redo came after it (its step is no longer the last one).
  let tracked = false;
  let undone = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Plugin({
    key: blockIdsKey,
    appendTransaction(transactions) {
      for (const t of transactions) {
        if (!t.docChanged) continue;
        ranges = ranges.map((r) => ({ from: t.mapping.map(r.from, -1), to: t.mapping.map(r.to, 1) }));
        const sync: { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined = t.getMeta(ySyncPluginKey);
        if (sync?.isUndoRedoOperation && ranges.length) undone = true;
        if (t.getMeta(blockIdsKey) || sync?.isChangeOrigin) continue;
        const changed = getChangedRanges(t).map((r) => r.newRange);
        if (!changed.length) continue;
        ranges.push(...changed);
        if (t.getMeta("addToHistory") !== false) tracked = true;
      }
      return null;
    },
    view: () => ({
      update(view) {
        if (!ranges.length || timer) return;
        const since = Date.now();
        const run = () => {
          if (view.isDestroyed) return;
          const observer = "domObserver" in view ? view.domObserver : undefined;
          // Leave compositions and deliberately deferred DOM reads (Android
          // Backspace) alone. flush() would skip the latter.
          if (view.composing || (z.util.isObject(observer) && Number(observer.flushingSoon) >= 0)) {
            timer = setTimeout(run, 200);
            return;
          }
          // Not while moved blocks glide into place (modules/documents/block-shortcuts.ts):
          // a new id redraws the block, which ends its glide – the block
          // would jump while its handle still glides. At most two seconds.
          if (Date.now() - since < 2000 && gliding(view.dom)) {
            timer = setTimeout(run, 50);
            return;
          }
          // An arrow key can move the DOM caret before selectionchange. Let
          // ProseMirror read it and any pending input before ids redraw the
          // block. Keep the timer set while flush dispatches and remaps ranges.
          try {
            if (z.util.isObject(observer) && observer.flush instanceof Function) observer.flush();
            if (!timer || view.isDestroyed) return;
          } finally {
            timer = null;
          }
          const change = blockIdTransaction(view.state, ranges);
          const joinLastStep = tracked && !undone;
          ranges = [];
          tracked = undone = false;
          if (change) dispatchIds(view, change, joinLastStep);
        };
        timer = setTimeout(run, 0);
      },
      destroy() {
        if (timer) clearTimeout(timer);
        timer = null;
      },
    }),
  });
}
export const BlockIds = Extension.create({
  name: "blockIds",
  addProseMirrorPlugins: () => [blockIdsPlugin()],
});

const LINK_ICON =
  '<svg viewBox="0 0 256 256" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M137.54 186.36a8 8 0 0 1 0 11.31l-9.94 10a56 56 0 0 1-79.22-79.27l24.12-24.12a56 56 0 0 1 76.81-2.28 8 8 0 1 1-10.64 12 40 40 0 0 0-54.85 1.63L59.7 139.72a40 40 0 0 0 56.58 56.58l9.94-9.94a8 8 0 0 1 11.32 0Zm70.08-138a56.08 56.08 0 0 0-79.22 0l-9.94 9.95a8 8 0 0 0 11.32 11.31l9.94-9.94a40 40 0 0 1 56.58 56.58l-24.12 24.14a40 40 0 0 1-54.85 1.6 8 8 0 1 0-10.64 12 56 56 0 0 0 76.81-2.26l24.12-24.12a56.08 56.08 0 0 0 0-79.24Z"/></svg>';

type HeadingLinkOptions = { copy: (pos: number) => void; enabled: () => boolean };

function linkButton(view: EditorView, getPos: () => number | undefined, copy: (pos: number) => void) {
  const button = document.createElement("span");
  button.className = "heading-link";
  button.contentEditable = "false";
  button.setAttribute("role", "button");
  button.tabIndex = -1;
  const label = tr("Link zur Überschrift kopieren", "Copy link to heading");
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = LINK_ICON;
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const pos = getPos();
    // The widget sits at the end of the heading's text.
    if (pos === undefined || !Number.isFinite(pos)) return;
    const $pos = view.state.doc.resolve(pos);
    if ($pos.parent.type.name === "heading") copy($pos.before());
  });
  return button;
}

// On touch screens the link symbol is hidden (app/globals.css: the block
// menu and the outline copy the link), so it is left out there altogether:
// a hidden widget right after the heading's text is where ProseMirror
// measured the caret at the end of the heading – a rectangle of zeros, and
// every keystroke in a new heading scrolled the page towards it (#789).
const linkHidden = () => z.util.getParsedType(globalThis.matchMedia) === "function" && globalThis.matchMedia("(pointer: coarse)").matches;

// The heading's link symbol at the end of its text (with text only).
function headingLink(node: PMNode, pos: number, copy: (pos: number) => void) {
  return Decoration.widget(pos + node.nodeSize - 1, (view, getPos) => linkButton(view, getPos, copy), {
    side: 1,
    ignoreSelection: true,
    stopEvent: () => true,
    key: "heading-link",
  });
}
export function headingLinkSet(doc: PMNode, copy: (pos: number) => void) {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") return node.isBlock && !node.isAtom;
    if (node.textContent.trim()) decorations.push(headingLink(node, pos, copy));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}
// The symbols after a change: mapped, and drawn anew only for the text
// blocks the change touched – not a walk through the whole document on
// every keystroke and every move of the cursor (as the decorations prop did).
export function nextHeadingLinks(set: DecorationSet, tr: Transaction, copy: (pos: number) => void) {
  if (!tr.docChanged) return set;
  let next = set.map(tr.mapping, tr.doc);
  const doc = tr.doc;
  for (const { newRange } of getChangedRanges(tr)) {
    const from = Math.max(0, newRange.from),
      to = Math.min(doc.content.size, newRange.to);
    doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return node.isBlock && !node.isAtom;
      const end = pos + node.nodeSize;
      const stale = next.find(pos, end, (spec) => spec.key === "heading-link");
      if (stale.length) next = next.remove(stale);
      if (node.type.name === "heading" && node.textContent.trim()) next = next.add(doc, [headingLink(node, pos, copy)]);
      return false;
    });
  }
  return next;
}
export const HeadingLinks = Extension.create<HeadingLinkOptions>({
  name: "headingLinks",
  addOptions() {
    return { copy: () => {}, enabled: () => true };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    const key = new PluginKey<DecorationSet>("headingLinks");
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_config, state) => headingLinkSet(state.doc, options.copy),
          apply: (tr, set) => nextHeadingLinks(set, tr, options.copy),
        },
        props: {
          decorations(state) {
            if (!options.enabled() || linkHidden()) return null;
            return key.getState(state) ?? null;
          },
        },
      }),
    ];
  },
});

