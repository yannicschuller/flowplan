// Toggle blocks in the editor (#137): the arrow opens and closes the block,
// the title is edited in place.
//
// Without a node view of its own a toggle was drawn from the schema
// (`<details open>`): the browser's own opening and closing changed the
// `open` attribute, ProseMirror took that for a foreign change of its DOM
// and drew the node again – open. Here the arrow is a button of its own, the
// summary is no part of ProseMirror's DOM (stopEvent, ignoreMutation) and
// whether a toggle is open is plugin state.
//
// Open or closed is a way of looking at the document, like folded headings
// (#71, lib/heading-folds.ts): it is not stored in the document, so others
// editing at the same time, exports and published pages are not affected
// (they show toggles as before). A toggle is known by its block id (it
// travels with the block through moves and Yjs), by its position without
// one. What is closed opens again when the caret gets into it. Closed
// toggles are remembered per person and device by their block id (#230,
// lib/toggle-memory.ts), so they stay closed after a reload; a toggle
// without one (imported, written through the API) gets its id the first
// time it is closed – a document change like any other, synced and saved.
import { isMacOS, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView, type NodeView, type ViewMutationRecord } from "@tiptap/pm/view";
import { tr } from "./locale-tag";
import { browserStorage, readClosedToggles, writeClosedToggles } from "./toggle-memory";
import { emptyTitleToParagraph, titleToParagraph, toggleAfter } from "./toggle-commands";
import { nestToggle } from "./toggle-nesting";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { editorUndo, keepNativeRedo, keepNativeRedoAfterKeys, nativeUndoStep, undoKeyStep, type UndoStep } from "./native-undo";
import { linkableBlocks, newBlockId, validBlockId } from "./block-ids";
import { blockIdsKey } from "./block-ids-plugin";
import { onEditableChange } from "./editable-change";

// `restoring`: remembered closed toggles not seen in the document yet (it
// arrives through Yjs after the editor started).
// `focusOffset`: where in the title the caret goes (its end without one).
type ToggleState = {
  closed: ReadonlySet<string>;
  restoring: ReadonlySet<string>;
  focusTitle: number | null;
  focusOffset: number | null;
  decorations: DecorationSet;
};
// `title`: the caret goes into the title of the (new) toggle at that
// position (at `offset`, else its end); with `open` too (a toggle moved by
// Tab into a closed one, #246).
type ToggleMeta = { toggle: number; focusTitle?: boolean } | { open: number[]; title?: number; offset?: number } | { title: number; offset?: number };
export const toggleKey = new PluginKey<ToggleState>("toggleBlocks");

// How a toggle is known: its block id, or its position ("@12").
export const toggleIdentity = (node: PMNode, pos: number) =>
  typeof node.attrs.blockId === "string" && node.attrs.blockId ? node.attrs.blockId : `@${pos}`;

// The toggles around a position (innermost last) whose content holds it.
export function togglesAround(doc: PMNode, pos: number): { node: PMNode; pos: number }[] {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  const out: { node: PMNode; pos: number }[] = [];
  for (let d = 1; d <= $pos.depth; d++) {
    const node = $pos.node(d);
    if (node.type.name === "toggle") out.push({ node, pos: $pos.before(d) });
  }
  return out;
}

function buildDecorations(doc: PMNode, closed: ReadonlySet<string>) {
  if (!closed.size) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "toggle" && closed.has(toggleIdentity(node, pos)))
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: "toggle-closed" }, { toggleClosed: true }));
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, decorations);
}

export function isToggleClosed(state: EditorState, pos: number) {
  const node = state.doc.nodeAt(pos);
  const value = toggleKey.getState(state);
  return !!node && node.type.name === "toggle" && !!value?.closed.has(toggleIdentity(node, pos));
}
export function toggleOpen(view: EditorView, pos: number, focusTitle = false) {
  view.dispatch(view.state.tr.setMeta(toggleKey, { toggle: pos, focusTitle } satisfies ToggleMeta));
}
export function openToggles(view: EditorView, positions: number[]) {
  view.dispatch(view.state.tr.setMeta(toggleKey, { open: positions } satisfies ToggleMeta));
}
// Marks a transaction so the caret goes into the title of the toggle at
// `pos` once it is applied (a toggle just inserted, #230).
export const withTitleFocus = (trn: Transaction, pos: number) => trn.setMeta(toggleKey, { title: pos } satisfies ToggleMeta);

// Positional identities follow their toggle through changes; a toggle
// that got a block id meanwhile is known by it from then on.
function mapClosed(closed: ReadonlySet<string>, trn: Transaction) {
  if (![...closed].some((id) => id.startsWith("@"))) return closed;
  const next = new Set<string>();
  for (const id of closed) {
    if (!id.startsWith("@")) next.add(id);
    else {
      const result = trn.mapping.mapResult(Number(id.slice(1)), 1);
      if (result.deleted) continue;
      const node = trn.doc.nodeAt(result.pos);
      next.add(node?.type.name === "toggle" ? toggleIdentity(node, result.pos) : `@${result.pos}`);
    }
  }
  return next;
}

// Block ids for closed toggles that have none (#230 follow-up), so they
// can be remembered: one attribute step per toggle, unique in the
// document, kept out of undo (closing is no edit to take back). Null when
// every closed toggle has its id.
export function closedToggleIdTransaction(state: EditorState, closed: ReadonlySet<string>): Transaction | null {
  const positions = [...closed].filter((id) => id.startsWith("@")).map((id) => Number(id.slice(1)));
  const missing = positions.filter((pos) => {
    const node = state.doc.nodeAt(pos);
    return node?.type.name === "toggle" && !validBlockId(node.attrs.blockId);
  });
  if (!missing.length) return null;
  const taken = new Set(linkableBlocks(state.doc).map((b) => validBlockId(b.node.attrs.blockId)).filter(Boolean));
  const change = state.tr;
  for (const pos of missing) {
    let id = newBlockId();
    while (taken.has(id)) id = newBlockId();
    taken.add(id);
    change.setNodeAttribute(pos, "blockId", id);
  }
  return change.setMeta(blockIdsKey, true).setMeta("addToHistory", false);
}

// The toggles of a document by identity.
function presentIds(doc: PMNode) {
  const ids = new Set<string>();
  doc.descendants((node, pos) => {
    if (node.type.name === "toggle") ids.add(toggleIdentity(node, pos));
    return !node.isTextblock;
  });
  return ids;
}

// `storageKey` names the person's document in the device's storage
// (lib/toggle-memory.ts); without one nothing is remembered.
export function toggleBlocksPlugin({ storageKey = null }: { storageKey?: string | null } = {}) {
  return new Plugin<ToggleState>({
    key: toggleKey,
    state: {
      init: (_config, state) => {
        const stored = storageKey ? readClosedToggles(browserStorage(), storageKey) : [];
        const closed = new Set(stored);
        const present = stored.length ? presentIds(state.doc) : new Set<string>();
        return {
          closed,
          restoring: new Set(stored.filter((id) => !present.has(id))),
          focusTitle: null,
          focusOffset: null,
          decorations: buildDecorations(state.doc, closed),
        };
      },
      apply: (trn, value, old, state) => {
        let closed = trn.docChanged ? mapClosed(value.closed, trn) : value.closed;
        // A change from elsewhere (Yjs: the document arriving, others'
        // edits, undo) replaces the whole document, which mapping would
        // lose the closed toggles' decorations through: drawn anew.
        const sync = trn.getMeta("y-sync$") as { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
        const remote = !!sync?.isChangeOrigin;
        let rebuild = trn.docChanged && remote && closed.size > 0;
        // Remembered toggles showing up (the document loading): drawn closed.
        let restoring = value.restoring;
        if (trn.docChanged && restoring.size) {
          const present = presentIds(trn.doc);
          if ([...restoring].some((id) => present.has(id))) {
            restoring = new Set([...restoring].filter((id) => !present.has(id)));
            rebuild = true;
          }
        }
        // Kept through the transaction appended right after (the caret
        // leaving), so the view sees it.
        let focusTitle: number | null =
          trn.getMeta("appendedTransaction") && value.focusTitle !== null ? trn.mapping.map(value.focusTitle) : null;
        let focusOffset = focusTitle === null ? null : value.focusOffset;
        const meta = trn.getMeta(toggleKey) as ToggleMeta | undefined;
        if (meta && "toggle" in meta) {
          const node = trn.doc.nodeAt(meta.toggle);
          if (node?.type.name === "toggle") {
            const id = toggleIdentity(node, meta.toggle);
            const next = new Set(closed);
            if (next.has(id)) next.delete(id);
            else {
              next.add(id);
              if (meta.focusTitle) {
                focusTitle = meta.toggle;
                focusOffset = null;
              }
            }
            closed = next;
          }
        } else if (meta && !("open" in meta)) {
          focusTitle = meta.title;
          focusOffset = meta.offset ?? null;
        } else if (meta && "open" in meta) {
          if (typeof meta.title === "number") {
            focusTitle = meta.title;
            focusOffset = meta.offset ?? null;
          }
          const next = new Set(closed);
          for (const pos of meta.open) {
            const node = trn.doc.nodeAt(pos);
            if (node?.type.name === "toggle") next.delete(toggleIdentity(node, pos));
          }
          closed = next;
        }
        // The caret never stays in a closed toggle: what it got into opens.
        // Not when the document itself arrives or others change it (Yjs):
        // a remembered toggle stays closed when the page loads. Undo does
        // open what the caret lands in.
        // A change can carry the caret in without setting it: ⌫ in the
        // line after a closed toggle joins the line to its content, and
        // what was just written was gone from view.
        const carried = !trn.selectionSet && trn.docChanged;
        if ((trn.selectionSet || carried) && !meta && (!remote || sync?.isUndoRedoOperation) && closed.size) {
          const sel = state.selection;
          const already = carried ? togglesAround(old.doc, old.selection.from).map(({ node, pos }) => toggleIdentity(node, pos)) : [];
          const around = [sel.from, sel.to].flatMap((pos) => togglesAround(trn.doc, pos)).filter(({ node, pos }) => {
            // A selected toggle itself is not inside it.
            return !(sel.from <= pos && sel.to >= pos + node.nodeSize);
          });
          const ids = around.map(({ node, pos }) => toggleIdentity(node, pos)).filter((id) => closed.has(id) && !already.includes(id));
          if (ids.length) {
            const next = new Set(closed);
            for (const id of ids) next.delete(id);
            closed = next;
          }
        }
        if (closed === value.closed && !trn.docChanged && focusTitle === value.focusTitle && focusOffset === value.focusOffset) return value;
        return {
          closed,
          restoring,
          focusTitle,
          focusOffset,
          decorations: rebuild
            ? buildDecorations(trn.doc, closed)
            : closed === value.closed && trn.docChanged
              ? value.decorations.map(trn.mapping, trn.doc)
              : closed === value.closed
                ? value.decorations
                : buildDecorations(trn.doc, closed),
        };
      },
    },
    // Closing moves the caret out of what is now hidden: before the toggle
    // (or after it, when nothing comes before).
    appendTransaction: (transactions, _old, state) => {
      if (!transactions.some((t) => t.getMeta(toggleKey))) return null;
      const value = toggleKey.getState(state);
      if (!value?.closed.size) return null;
      const { from, to } = state.selection;
      const hidden = [...togglesAround(state.doc, from), ...togglesAround(state.doc, to)].find(
        ({ node, pos }) => value.closed.has(toggleIdentity(node, pos)) && !(from <= pos && to >= pos + node.nodeSize),
      );
      if (!hidden) return null;
      const outer = togglesAround(state.doc, hidden.pos).find(({ node, pos }) => value.closed.has(toggleIdentity(node, pos))) || hidden;
      const before = Selection.findFrom(state.doc.resolve(outer.pos), -1, true);
      const after = Selection.findFrom(state.doc.resolve(outer.pos + outer.node.nodeSize), 1, true);
      const target = before || after;
      if (!target) return null;
      return state.tr.setSelection(target).setMeta("addToHistory", false);
    },
    props: {
      decorations: (state) => toggleKey.getState(state)?.decorations,
    },
    view: (initial) => {
      let handled: ToggleState | undefined = toggleKey.getState(initial.state);
      let saved = handled?.closed;
      return {
        update: (view) => {
          const value = toggleKey.getState(view.state);
          if (!value || value === handled) return;
          handled = value;
          // A closed toggle without block id gets one, right after this
          // update (the next one remembers it under that id).
          if (storageKey && view.editable && value.closed !== saved && [...value.closed].some((id) => id.startsWith("@")))
            setTimeout(() => {
              if (view.isDestroyed || !view.editable) return;
              const current = toggleKey.getState(view.state);
              const ids = current && closedToggleIdTransaction(view.state, current.closed);
              if (ids) view.dispatch(ids);
            }, 0);
          // Remembered: the closed toggles that have a block id, those of
          // the document and those not loaded yet.
          if (storageKey && value.closed !== saved) {
            saved = value.closed;
            const present = presentIds(view.state.doc);
            writeClosedToggles(
              browserStorage(),
              storageKey,
              [...value.closed].filter((id) => !id.startsWith("@") && (present.has(id) || value.restoring.has(id))),
            );
          }
          // Closed by keyboard from inside, or just inserted: the caret goes
          // to the title – again after a focus of the editor still to come
          // (Tiptap focuses in the next frame).
          const pos = value.focusTitle;
          if (typeof pos !== "number") return;
          const title = titleElement(view, pos);
          if (!title) return;
          const offset = value.focusOffset;
          focusEnd(title, offset);
          requestAnimationFrame(() => {
            if (title.isConnected && title.ownerDocument.activeElement !== title) focusEnd(title, offset);
          });
        },
      };
    },
  });
}

// The caret into an element's text: at `offset` (characters), else at its end.
function focusEnd(el: HTMLElement, offset: number | null = null) {
  el.focus({ preventScroll: true });
  const selection = el.ownerDocument.getSelection();
  if (!selection) return;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const text = el.firstChild;
  if (offset !== null && text?.nodeType === 3) {
    range.setStart(text, Math.min(offset, (text.textContent || "").length));
    range.collapse(true);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

// Whether the caret is at the end of an element's text.
function caretAtEnd(el: HTMLElement) {
  const selection = el.ownerDocument.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.endContainer)) return false;
  const rest = el.ownerDocument.createRange();
  rest.selectNodeContents(el);
  rest.setStart(range.endContainer, range.endOffset);
  return rest.toString() === "";
}

// How many characters of an element's text come before the caret (null
// when it is not in it).
function caretOffset(el: HTMLElement) {
  const selection = el.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer)) return null;
  const before = el.ownerDocument.createRange();
  before.selectNodeContents(el);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString().length;
}

// A collapsed caret before the first character (nothing selected).
function caretAtStart(el: HTMLElement) {
  const selection = el.ownerDocument.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer)) return false;
  const before = el.ownerDocument.createRange();
  before.selectNodeContents(el);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString() === "";
}

// The caret at the start of the toggle's content (opening it).
function enterContent(view: EditorView, pos: number) {
  // First: the focus may bring a change of its own (block ids, a line at the end).
  view.focus();
  const node = view.state.doc.nodeAt(pos);
  if (!node) return;
  const target = Selection.findFrom(view.state.doc.resolve(pos + 1), 1, true);
  const trn = view.state.tr;
  if (target && target.from < pos + node.nodeSize) trn.setSelection(target);
  view.dispatch(trn.scrollIntoView());
}

// Whether the caret is at the very start of a toggle's content: there,
// ↑ and ← go to its title.
export function titleAbove(state: EditorState): number | null {
  const sel = state.selection;
  if (!sel.empty || !(sel instanceof TextSelection) || sel.$from.parentOffset !== 0) return null;
  const around = togglesAround(state.doc, sel.from);
  const inner = around[around.length - 1];
  if (!inner) return null;
  const first = Selection.findFrom(state.doc.resolve(inner.pos + 1), 1, true);
  return first && first.from === sel.from ? inner.pos : null;
}
function titleElement(view: EditorView, pos: number) {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom.querySelector<HTMLElement>(":scope > summary .toggle-title") : null;
}
export function focusToggleTitle(view: EditorView, pos: number) {
  const title = titleElement(view, pos);
  if (!title?.isContentEditable) return false;
  focusEnd(title);
  return true;
}

// ⌫ at the very start of a toggle's content goes to the end of its title,
// ⌦ right before a toggle to the start of it. ProseMirror's own joining
// took the content out of the toggle there, and the title was gone. An
// empty line in the way goes (one the toggle needs stays, as a paragraph).
const emptyLine = (state: EditorState) => state.selection.empty && !state.selection.$from.parent.content.size;
function backToTitle(state: EditorState): { pos: number; trn: Transaction } | null {
  const pos = titleAbove(state);
  if (pos === null) return null;
  const { $from } = state.selection;
  const text = $from.parent;
  // Lists, quotes and indented text keep their own ⌫.
  if ($from.node(-1).type.name !== "toggle" || text.attrs.indent) return null;
  const trn = state.tr;
  if (emptyLine(state)) {
    if ($from.node(-1).childCount > 1) trn.delete($from.before(), $from.after());
    else if (text.type.name !== "paragraph") trn.setNodeMarkup($from.before(), state.schema.nodes.paragraph, { blockId: text.attrs.blockId ?? null });
  }
  return { pos, trn };
}
const AROUND_TEXT = ["blockquote", "callout"];
function toggleBelow(state: EditorState): { pos: number; trn: Transaction } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $from } = selection;
  if ($from.parentOffset !== $from.parent.content.size) return null;
  let depth = $from.depth;
  while (depth > 0 && $from.index(depth - 1) === $from.node(depth - 1).childCount - 1) {
    depth--;
    if ($from.node(depth).type.spec.isolating) return null;
  }
  if (depth === 0) return null;
  let pos = $from.after(depth);
  let next = state.doc.nodeAt(pos);
  while (next && AROUND_TEXT.includes(next.type.name)) next = state.doc.nodeAt(++pos);
  if (next?.type.name !== "toggle") return null;
  const trn = state.tr;
  // Only a line of its own: an item's or a quote's only line stays.
  if (emptyLine(state) && depth === $from.depth && ($from.index(-1) > 0 || !LIST_ITEMS.includes($from.node(-1).type.name)))
    trn.delete($from.before(), $from.after());
  return { pos: trn.mapping.map(pos), trn };
}
const LIST_ITEMS = ["listItem", "taskItem"];

// ↵ in an empty line right inside a toggle. ProseMirror lifts such a line
// out of its parent: the only line took the toggle and its title with it,
// one between others split the toggle in two with the same title. Here the
// only line stays and the caret leaves the toggle, into the line after it
// (a new one unless that is empty); one between others gets a line below.
// The first and the last line of several still leave the toggle.
export function enterInEmptyLine(state: EditorState, dispatch?: (tr: Transaction) => void): boolean {
  const { $from } = state.selection;
  if (!emptyLine(state) || !$from.parent.isTextblock || $from.depth < 2 || $from.node(-1).type.name !== "toggle") return false;
  const lines = $from.node(-1).childCount;
  const index = $from.index(-1);
  if (lines > 1 && (index === 0 || index === lines - 1)) return false;
  const trn = state.tr;
  const at = lines > 1 ? $from.after() : $from.after(-1);
  const next = state.doc.nodeAt(at);
  if (lines > 1 || next?.type.name !== "paragraph" || next.content.size) {
    const $at = state.doc.resolve(at);
    const { paragraph } = state.schema.nodes;
    if (!$at.parent.canReplaceWith($at.index(), $at.index(), paragraph)) return false;
    trn.insert(at, paragraph.create());
  }
  dispatch?.(trn.setSelection(TextSelection.create(trn.doc, at + 1)).scrollIntoView());
  return true;
}
// Tiptap binds more than the two keys to the same joining.
export function toggleEdgeKeys(viewOf: () => EditorView): Record<string, () => boolean> {
  const go = (find: typeof backToTitle, offset?: number) => () => {
    const view = viewOf();
    const found = find(view.state);
    if (!found) return false;
    view.dispatch(found.trn.setMeta(toggleKey, { title: found.pos, offset } satisfies ToggleMeta));
    return true;
  };
  const back = go(backToTitle),
    forward = go(toggleBelow, 0);
  return {
    ...Object.fromEntries(["Backspace", "Mod-Backspace", "Shift-Backspace", ...(isMacOS() ? ["Ctrl-h", "Alt-Backspace", "Ctrl-Alt-Backspace"] : [])].map((key) => [key, back])),
    ...Object.fromEntries(["Delete", "Mod-Delete", ...(isMacOS() ? ["Ctrl-d", "Alt-Delete", "Alt-d"] : [])].map((key) => [key, forward])),
  };
}

const CARET =
  '<svg viewBox="0 0 256 256" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M181.66 133.66l-80 80a8 8 0 0 1-11.32-11.32L164.69 128 90.34 53.66a8 8 0 0 1 11.32-11.32l80 80a8 8 0 0 1 0 11.32Z"/></svg>';

// The titles on screen, and how each takes a step back or forth.
const titleHistory = new WeakMap<Element, (step: UndoStep) => void>();
// The title one wrote in last, until something else in the text has the focus:
// a menu of the toolbar ("More" on a phone) takes the focus while it is open.
const leftTitle = new WeakMap<EditorView, HTMLElement>();
/** Undo or redo of a toolbar while one writes in a toggle's title: the caret
 *  stays there. The editor's own focus put it at the start of the page on an
 *  iPhone. False: the focus is not in a title. */
export function undoInTitle(view: EditorView, step: UndoStep): boolean {
  const doc = view.dom.ownerDocument;
  const field = doc.activeElement;
  const title = field && view.dom.contains(field) ? field : leftTitle.get(view);
  const go = title?.isConnected ? titleHistory.get(title) : undefined;
  if (!title || !go) return false;
  go(step);
  if (title === field || !title.isConnected) return true;
  const back = () => {
    if (!title.isConnected || doc.activeElement === title) return;
    (title as HTMLElement).focus({ preventScroll: true });
    doc.getSelection()?.collapse(title, title.childNodes.length);
  };
  // At once for iOS, which opens the keyboard only then, and again when the
  // menu has closed: until then it takes the focus back.
  back();
  requestAnimationFrame(back);
  return true;
}

/** Whether an input in a title is the ↵ of an on-screen keyboard. */
export const titleEnter = (e: Pick<InputEvent, "inputType" | "data">) =>
  e.inputType === "insertParagraph" || e.inputType === "insertLineBreak" || (e.inputType === "insertText" && e.data === "\n");

// Not taken from the node's attributes: the title is the summary (not a
// tooltip), open is plugin state, classes come from decorations too.
const SKIPPED_ATTRIBUTES = new Set(["title", "open", "class"]);

export function toggleNodeView({
  node: initial,
  editor,
  view,
  getPos,
  decorations,
  attributesOf,
}: {
  node: PMNode;
  editor: Editor;
  view: EditorView;
  getPos: () => number | undefined;
  decorations: readonly Decoration[];
  // The node's HTML attributes (block id, direction …).
  attributesOf: (node: PMNode) => Record<string, unknown>;
}): NodeView {
  let node = initial;
  const dom = document.createElement("details");
  dom.className = "toggle-block";
  let applied = new Map<string, string>();
  const applyAttributes = () => {
    const next = new Map<string, string>();
    for (const [name, value] of Object.entries(attributesOf(node)))
      if (!SKIPPED_ATTRIBUTES.has(name) && value !== null && value !== undefined && value !== false) next.set(name, String(value));
    for (const name of applied.keys()) if (!next.has(name)) dom.removeAttribute(name);
    for (const [name, value] of next) if (dom.getAttribute(name) !== value) dom.setAttribute(name, value);
    applied = next;
  };
  applyAttributes();
  const summary = document.createElement("summary");
  summary.className = "toggle-summary";
  summary.contentEditable = "false";
  const arrow = document.createElement("button");
  arrow.type = "button";
  arrow.className = "toggle-arrow";
  arrow.tabIndex = -1;
  arrow.innerHTML = CARET;
  const title = document.createElement("span");
  title.className = "toggle-title";
  title.spellcheck = true;
  title.setAttribute("role", "textbox");
  title.setAttribute("aria-label", tr("Titel des aufklappbaren Blocks", "Toggle title"));
  // An empty title (a toggle just inserted, #230) says what it is.
  title.dataset.placeholder = tr("Aufklappbarer Block", "Toggle");
  title.textContent = String(node.attrs.title ?? "");
  summary.append(arrow, title);
  const content = document.createElement("div");
  dom.append(summary, content);

  let open = true;
  let labelled: boolean | null = null;
  const setOpen = (value: boolean) => {
    open = value;
    if (labelled === value) {
      if (dom.open !== value) dom.open = value;
      return;
    }
    labelled = value;
    if (dom.open !== value) dom.open = value;
    const label = value ? tr("Zuklappen", "Collapse") : tr("Aufklappen", "Expand");
    arrow.setAttribute("aria-expanded", value ? "true" : "false");
    arrow.setAttribute("aria-label", label);
    arrow.title = label;
  };
  const closedIn = (decos: readonly Decoration[]) => decos.some((d) => (d as Decoration & { spec: { toggleClosed?: boolean } }).spec?.toggleClosed);
  setOpen(!closedIn(decorations));
  const editable = () => view.editable;
  // Only when it changes: setting it again blurs a focused title.
  const syncEditable = () => {
    const want = editable();
    // Tab moves the toggle in the text (#246), not the focus to the next
    // summary; read-only, the summary stays reachable by keyboard (↵ opens).
    if (want) summary.tabIndex = -1;
    else summary.removeAttribute("tabindex");
    if (want === title.isContentEditable) return;
    if (!want) {
      title.contentEditable = "false";
      return;
    }
    try {
      title.contentEditable = "plaintext-only";
    } catch {
      // Browsers without "plaintext-only".
      title.contentEditable = "true";
    }
  };
  syncEditable();
  const unsubscribe = onEditableChange(editor, syncEditable);

  const flip = (focusTitle = false) => {
    const pos = getPos();
    if (typeof pos === "number") toggleOpen(view, pos, focusTitle);
  };
  // The caret stays where it is; the arrow opens or closes.
  arrow.addEventListener("mousedown", (e) => e.preventDefault());
  arrow.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    flip();
  });
  arrow.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    flip();
  });
  // The summary never opens or closes by itself (the browser's own toggle):
  // the arrow does, and in a read-only document the whole line.
  summary.addEventListener("click", (e) => {
    e.preventDefault();
    if (!editable() && !arrow.contains(e.target as globalThis.Node)) flip();
  });
  // Opened from outside (find in the page, a jump to a block in it).
  dom.addEventListener("toggle", () => {
    if (dom.open === open) return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    if (dom.open) openToggles(view, [pos]);
    else toggleOpen(view, pos);
  });

  const commit = () => {
    const pos = getPos();
    if (typeof pos !== "number" || !editable()) return;
    const text = (title.textContent || "").replace(/\s*\n\s*/g, " ");
    if (text !== title.textContent) title.textContent = text;
    const current = view.state.doc.nodeAt(pos);
    if (!current || current.type.name !== "toggle" || current.attrs.title === text) return;
    view.dispatch(view.state.tr.setNodeAttribute(pos, "title", text));
  };
  // Undo in the title is the document's: the browser's own would reach into
  // the text around it (lib/native-undo.ts).
  const takeBack = (step: UndoStep) => {
    if (!editable()) return;
    commit();
    editorUndo(view, step);
    // The toggle itself is gone: on in the text.
    if (!title.isConnected) return view.focus();
    // A focused title is left alone by update(); leaving it would write the
    // old text back.
    const text = String(node.attrs.title ?? "");
    if (title.textContent === text) return;
    title.textContent = text;
    title.ownerDocument.getSelection()?.collapse(title, title.childNodes.length);
  };
  titleHistory.set(title, takeBack);
  const intoContent = (pos: number) => {
    commit();
    if (!open) openToggles(view, [pos]);
    enterContent(view, pos);
  };
  const enter = (pos: number) => {
    // ↵ in an empty title (#230): the toggle becomes a paragraph, its
    // content stays after it.
    if (editable() && !(title.textContent || "").trim()) {
      const trn = emptyTitleToParagraph(view.state, pos);
      if (!trn) return;
      view.focus();
      view.dispatch(trn.scrollIntoView());
      return;
    }
    // ↵ at the end of a closed toggle's title (#230): a new closed toggle
    // right after it, the caret in its title – a list of toggles.
    if (editable() && !open && caretAtEnd(title)) {
      commit();
      const made = toggleAfter(view.state, pos);
      if (!made) return;
      view.dispatch(made.tr.setMeta(toggleKey, { toggle: made.pos, focusTitle: true } satisfies ToggleMeta).scrollIntoView());
      return;
    }
    // Else into the content (opening it).
    intoContent(pos);
  };
  title.addEventListener("beforeinput", (e) => {
    // ↵ of an on-screen keyboard, which need not come as a key: a title has
    // one line, and a second one ran into it once saved.
    if (titleEnter(e)) {
      // Android, the last word still underlined: nothing to prevent, the
      // break is taken out again below ("input").
      if (!e.cancelable) return;
      e.preventDefault();
      const pos = getPos();
      if (typeof pos === "number" && editable()) enter(pos);
      return;
    }
    const step = nativeUndoStep(e.inputType);
    if (step || !editable()) e.preventDefault();
    if (!step || title.ownerDocument.activeElement !== title) return;
    takeBack(step);
    if (step === "undo") keepNativeRedo(view);
  });
  title.addEventListener("input", (e) => {
    const { inputType = "" } = e as InputEvent;
    const text = title.textContent || "";
    if (titleEnter(e as InputEvent) || (text.includes("\n") && !inputType.startsWith("insertFrom"))) {
      title.textContent = text.replace(/\n/g, "");
      const pos = getPos();
      if (typeof pos === "number" && editable()) enter(pos);
      return;
    }
    // Also while a word is still being composed: Android's keyboards keep the
    // last one open, and it was lost when the app was closed then.
    commit();
  });
  title.addEventListener("compositionend", commit);
  title.addEventListener("blur", () => {
    leftTitle.set(view, title);
    view.dom.addEventListener("focusin", () => leftTitle.delete(view), { once: true });
    commit();
    const text = String(node.attrs.title ?? "");
    if (title.textContent !== text) title.textContent = text;
  });
  title.addEventListener("keydown", (e) => {
    const pos = getPos();
    if (typeof pos !== "number") return;
    const step = undoKeyStep(e);
    if (step) {
      e.preventDefault();
      if (!e.isComposing) {
        takeBack(step);
        if (step === "undo") keepNativeRedoAfterKeys(view);
      }
      return;
    }
    // ⌘⌥↵ / Ctrl+Alt+Enter: open or close, as inside the toggle.
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.altKey) {
      e.preventDefault();
      flip();
      return;
    }
    // Tab / ⇧Tab (#246): the toggle into the toggle or list before it, or
    // out of the one it is in; the caret stays in its title. Tab never
    // leaves the document from here.
    if (e.key === "Tab" && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      if (e.isComposing || !editable()) return;
      commit();
      const made = nestToggle(view.state, pos, e.shiftKey);
      if (!made) return;
      const at = made.positions[0];
      const closedInto = made.into.filter((p) => isToggleClosed(view.state, p));
      const undo = yUndoPluginKey.getState(view.state)?.undoManager;
      undo?.stopCapturing();
      view.dispatch(made.tr.setMeta(toggleKey, { open: closedInto, title: at, offset: caretOffset(title) ?? undefined } satisfies ToggleMeta).scrollIntoView());
      return;
    }
    // Esc: back to the document, the caret where it was.
    if (e.key === "Escape") {
      e.preventDefault();
      commit();
      view.focus();
      return;
    }
    // ⌫ at the very start of the title (#244), empty or not: the toggle
    // becomes a paragraph with the title's text, its content after it; one
    // undo brings it back, ⌫ again joins the paragraph with the block above.
    if (e.key === "Backspace" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !e.isComposing && editable() && caretAtStart(title)) {
      e.preventDefault();
      if (!titleToParagraph(view.state, pos, title.textContent || "")) return;
      // No longer remembered as closed: the paragraph keeps the id, and a
      // toggle made of it later would start closed.
      if (!open) openToggles(view, [pos]);
      const trn = titleToParagraph(view.state, pos, title.textContent || "")!;
      view.focus();
      view.dispatch(trn.scrollIntoView());
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.isComposing) intoContent(pos);
      else enter(pos);
      return;
    }
    // ↓: into the content (opening it).
    if (e.key === "ArrowDown") {
      e.preventDefault();
      intoContent(pos);
    }
  });

  return {
    dom,
    contentDOM: content,
    update(next, decos) {
      if (next.type !== node.type) return false;
      // Other attributes (block id, direction …) change in place: a title
      // being edited keeps its focus.
      const changed = Object.keys({ ...next.attrs, ...node.attrs }).some((k) => k !== "title" && next.attrs[k] !== node.attrs[k]);
      node = next;
      if (changed) applyAttributes();
      const text = String(next.attrs.title ?? "");
      if (title.textContent !== text && title.ownerDocument.activeElement !== title) title.textContent = text;
      syncEditable();
      setOpen(!closedIn(decos));
      return true;
    },
    destroy: unsubscribe,
    stopEvent: (event) => summary.contains(event.target as globalThis.Node),
    ignoreMutation: (mutation: ViewMutationRecord) => {
      if (mutation.type === "selection") return summary.contains(mutation.target);
      if (summary.contains(mutation.target)) return true;
      return mutation.type === "attributes" && mutation.target === dom;
    },
  };
}

// The whole toggle at `pos` (title and content) tinted, while its block
// handle is under the mouse (#246, components/document-block-controls.tsx);
// its arrow does the same in the stylesheet. Returns the element marked,
// to unmark it later. A class on the node view's own element: no change of
// the document (ignoreMutation above).
export function markToggleScope(view: EditorView, pos: number): HTMLElement | null {
  const dom = view.state.doc.nodeAt(pos)?.type.name === "toggle" ? view.nodeDOM(pos) : null;
  if (!(dom instanceof HTMLElement) || !dom.classList.contains("toggle-block")) return null;
  dom.classList.add("toggle-scope");
  return dom;
}
