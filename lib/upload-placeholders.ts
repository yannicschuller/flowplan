// Files on their way to the server (#561): where a dropped or pasted file
// will go, a placeholder with its name, the upload's progress and a cancel
// button. Only a widget decoration of this editor – never a node of the
// document, so neither saves nor collaborators ever see it. Its position
// follows the edits (local ones through the transaction's mapping, those of
// others through a Yjs relative position), and the finished file is
// inserted there.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { LOCALE_TAG } from "./locale-tag";
import { sizeText } from "./size-text";

// `passed`: a file dropped after this one at the same place landed already.
// `typed`: someone here writes on where it was dropped.
// `anchor`: the place in the shared document, taken before each change of it.
type Entry = { pos: number; anchor?: Y.RelativePosition | null; element: HTMLElement; passed?: boolean; typed?: boolean };
type Meta = { add: { id: string; pos: number; element: HTMLElement } } | { remove: string };
const key = new PluginKey<Map<string, Entry>>("uploadPlaceholders");

type SyncState = {
  doc: Y.Doc;
  type: Y.XmlFragment;
  binding?: { mapping: Parameters<typeof relativePositionToAbsolutePosition>[3] };
  isChangeOrigin?: boolean;
  snapshot?: unknown;
  prevSnapshot?: unknown;
};
const syncOf = (state: EditorState) => {
  const sync = ySyncPluginKey.getState(state) as SyncState | undefined;
  return sync?.binding?.mapping.size && !sync.snapshot && !sync.prevSnapshot ? sync : null;
};

function move(entry: Entry, tr: Transaction, state: EditorState): Entry {
  const size = state.doc.content.size;
  let pos: number | null = null;
  const sync = syncOf(state);
  // Changes of others replace whole blocks: the Yjs position knows better.
  if (sync?.isChangeOrigin && entry.anchor)
    try {
      pos = relativePositionToAbsolutePosition(sync.doc, sync.type, entry.anchor, sync.binding!.mapping);
    } catch {
      pos = null;
    }
  // Text typed right there goes before the file, as before (#561).
  pos ??= tr.mapping.map(entry.pos, 1);
  const typed = entry.typed || (!sync?.isChangeOrigin && tr.mapping.map(entry.pos, -1) < tr.mapping.map(entry.pos, 1));
  return { ...entry, typed, pos: Math.max(0, Math.min(size, pos)) };
}

// Where a step wrote, in the document it left.
function written(tr: Transaction) {
  let from = Infinity,
    to = 0;
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_oldStart, _oldEnd, start, end) => {
      from = Math.min(from, rest.map(start, -1));
      to = Math.max(to, rest.map(end, 1));
    });
  });
  return { from, to };
}
// Files dropped together have one place and land there in any order: those
// dropped before the one that lands now stay before it, the others after.
function beside(entry: Entry, tr: Transaction, state: EditorState, range: { from: number; to: number }, before: boolean): Entry {
  const moved = move(entry, tr, state);
  const pos = before ? Math.min(tr.mapping.map(entry.pos, -1), range.from) : Math.max(moved.pos, range.to);
  return { ...moved, typed: entry.typed, pos, passed: moved.passed || before };
}

// Before the shared document changes: where each file goes now. Taken only
// when it was dropped, the place was the old one as soon as another file of
// the same drop had landed, and what somebody else wrote put this one in
// front of it. (A change of one's own takes places nobody reads: the editor
// is ahead of the shared document then, and the next change takes new ones.)
function anchorEntries(state: EditorState) {
  const entries = key.getState(state);
  if (!entries?.size) return;
  const sync = syncOf(state);
  for (const entry of entries.values())
    try {
      entry.anchor = sync && absolutePositionToRelativePosition(entry.pos, sync.type, sync.binding!.mapping);
    } catch {
      entry.anchor = null;
    }
}

export const uploadPlaceholderPlugin = new Plugin<Map<string, Entry>>({
  key,
  view(view) {
    const doc = (ySyncPluginKey.getState(view.state) as SyncState | undefined)?.doc;
    if (!doc) return {};
    const take = () => anchorEntries(view.state);
    doc.on("beforeAllTransactions", take);
    return { destroy: () => doc.off("beforeAllTransactions", take) };
  },
  state: {
    init: () => new Map(),
    apply(tr, previous, _old, state) {
      const meta = tr.getMeta(key) as Meta | undefined;
      if (!tr.docChanged && !meta) return previous;
      const next = new Map<string, Entry>();
      const lands = tr.docChanged && meta && "remove" in meta ? previous.get(meta.remove) : undefined;
      const range = lands && written(tr);
      let before = true;
      for (const [id, entry] of previous) {
        if (entry === lands) before = false;
        next.set(id, !tr.docChanged ? entry : range && entry.pos === lands.pos ? beside(entry, tr, state, range, before) : move(entry, tr, state));
      }
      if (meta && "add" in meta) next.set(meta.add.id, { pos: meta.add.pos, element: meta.add.element });
      if (meta && "remove" in meta) next.delete(meta.remove);
      return next;
    },
  },
  props: {
    decorations(state) {
      const entries = key.getState(state);
      if (!entries?.size) return DecorationSet.empty;
      return DecorationSet.create(
        state.doc,
        [...entries].map(([id, entry]) =>
          Decoration.widget(entry.pos, entry.element, { key: `upload-${id}`, side: 1, ignoreSelection: true, stopEvent: () => true }),
        ),
      );
    },
  },
});
export const UploadPlaceholders = Extension.create({ name: "uploadPlaceholders", addProseMirrorPlugins: () => [uploadPlaceholderPlugin] });

// Where the file of this placeholder goes now (null: it is gone, e.g. the
// editor was set up anew).
export const placeholderPosition = (state: EditorState, id: string) => key.getState(state)?.get(id)?.pos ?? null;
// Whether the caret is still where the file was dropped. Not at a picture
// that landed there meanwhile: it is selected, and this one goes before it.
export const placeholderAtCaret = (state: EditorState, id: string) => {
  const entry = key.getState(state)?.get(id);
  return !!entry && !entry.passed && state.selection.from === entry.pos;
};
// Someone is writing right there: the file goes below the text, or it tore
// the word apart they were in. null: nobody is, or it cannot go there.
export function belowTyped(state: EditorState, id: string, type: string) {
  const entry = key.getState(state)?.get(id);
  if (!entry?.typed || state.selection.from !== entry.pos) return null;
  const $pos = state.doc.resolve(entry.pos);
  const node = state.schema.nodes[type];
  if (!node || !$pos.depth || !$pos.parent.isTextblock || !$pos.parent.content.size) return null;
  const index = $pos.indexAfter(-1);
  return $pos.node(-1).canReplaceWith(index, index, node) ? $pos.after() : null;
}
export const removePlaceholder = (tr: Transaction, id: string) => tr.setMeta(key, { remove: id } satisfies Meta);

export type PlaceholderTexts = {
  // The progress bar's name, e.g. "Hochladen von „a.pdf“".
  label: (name: string) => string;
  cancel: (name: string) => string;
  // "12 MB von 48 MB"
  of: (loaded: string, total: string) => string;
};

export { sizeText };
const percent = (share: number) => new Intl.NumberFormat(LOCALE_TAG, { style: "percent", maximumFractionDigits: 0 }).format(share);

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
const SVG = "http://www.w3.org/2000/svg";
function icon(size: number, d: string) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "currentColor");
  svg.append(path);
  return svg;
}
function crossIcon() {
  const svg = icon(14, "M205.66 194.34a8 8 0 0 1-11.32 11.32L128 139.31l-66.34 66.35a8 8 0 0 1-11.32-11.32L116.69 128 50.34 61.66a8 8 0 0 1 11.32-11.32L128 116.69l66.34-66.35a8 8 0 0 1 11.32 11.32L139.31 128Z");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}
function spinnerIcon() {
  const svg = icon(16, "M136,32V64a8,8,0,0,1-16,0V32a8,8,0,0,1,16,0Zm88,88H192a8,8,0,0,0,0,16h32a8,8,0,0,0,0-16Zm-45.09,47.6a8,8,0,0,0-11.31,11.31l22.62,22.63a8,8,0,0,0,11.32-11.32ZM128,184a8,8,0,0,0-8,8v32a8,8,0,0,0,16,0V192A8,8,0,0,0,128,184ZM77.09,167.6,54.46,190.22a8,8,0,0,0,11.32,11.32L88.4,178.91A8,8,0,0,0,77.09,167.6ZM72,128a8,8,0,0,0-8-8H32a8,8,0,0,0,0,16H64A8,8,0,0,0,72,128ZM65.78,54.46A8,8,0,0,0,54.46,65.78L77.09,88.4A8,8,0,0,0,88.4,77.09Z");
  svg.setAttribute("class", "upload-placeholder-spinner spin");
  return svg;
}

// One placeholder at `pos` (the current selection); `progress` updates it in
// place (no transaction), `working` shows a spinner instead of the bar while
// nobody can say how far it is, `failed` says why it did not work, with a
// button for another try (the ✕ then only closes the line), `remove` takes it
// out (also inside a transaction that inserts the file).
export function addPlaceholder(view: EditorView, name: string, size: number, texts: PlaceholderTexts, onCancel: () => void, pos = view.state.selection.from) {
  const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const element = make("span", "upload-placeholder");
  element.contentEditable = "false";
  element.dataset.upload = id;
  const title = make("span", "upload-placeholder-name", name);
  title.title = name;
  const bar = make("span", "upload-placeholder-bar");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-label", texts.label(name));
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.append(make("span", "upload-placeholder-fill"));
  const status = make("span", "upload-placeholder-status");
  const cancel = make("button", "upload-placeholder-cancel");
  cancel.type = "button";
  cancel.setAttribute("aria-label", texts.cancel(name));
  cancel.title = texts.cancel(name);
  cancel.append(crossIcon());
  cancel.addEventListener("mousedown", (e) => e.preventDefault());
  cancel.addEventListener("click", (e) => {
    e.preventDefault();
    onCancel();
  });
  element.append(title, bar, status, cancel);
  let spinner: SVGElement | null = null;
  let over: (() => void) | null = null;
  const failed = (text: string, why: string, again: { label: string; close: string; run: () => void }) => {
    over?.();
    spinner?.remove();
    spinner = null;
    bar.remove();
    element.classList.remove("is-working");
    element.classList.add("is-failed");
    title.textContent = text;
    title.title = text;
    status.textContent = why;
    const retry = make("button", "button upload-placeholder-retry", again.label);
    retry.type = "button";
    retry.addEventListener("mousedown", (e) => e.preventDefault());
    retry.addEventListener("click", (e) => {
      e.preventDefault();
      again.run();
    });
    cancel.before(retry);
    const named = cancel.title;
    cancel.title = again.close;
    cancel.setAttribute("aria-label", again.close);
    over = () => {
      over = null;
      retry.remove();
      element.classList.remove("is-failed");
      title.textContent = name;
      title.title = name;
      cancel.title = named;
      cancel.setAttribute("aria-label", named);
    };
  };
  const working = () => {
    over?.();
    if (spinner) return;
    spinner = spinnerIcon();
    spinner.setAttribute("role", "progressbar");
    spinner.setAttribute("aria-label", texts.label(name));
    status.textContent = "";
    element.classList.add("is-working");
    bar.remove();
    element.prepend(spinner);
  };
  const progress = (loaded: number, total: number) => {
    if (spinner) {
      element.classList.remove("is-working");
      spinner.remove();
      spinner = null;
      title.after(bar);
    }
    const share = total > 0 ? Math.min(1, loaded / total) : 0;
    const value = String(Math.round(share * 100));
    if (bar.getAttribute("aria-valuenow") === value && status.textContent) return;
    bar.setAttribute("aria-valuenow", value);
    const of = texts.of(sizeText(loaded), sizeText(total));
    bar.setAttribute("aria-valuetext", `${percent(share)} – ${of}`);
    // The width through a custom property: no style attribute (CSP).
    element.style.setProperty("--upload-share", String(share));
    status.textContent = `${percent(share)} · ${of}`;
  };
  progress(0, size);
  view.dispatch(view.state.tr.setMeta(key, { add: { id, pos, element } } satisfies Meta).setMeta("addToHistory", false));
  return {
    id,
    progress,
    working,
    failed,
    remove() {
      if (!view.isDestroyed && placeholderPosition(view.state, id) !== null) view.dispatch(removePlaceholder(view.state.tr, id).setMeta("addToHistory", false));
    },
  };
}

// A polite line for screen readers when an upload is done.
let region: HTMLElement | null = null;
export function announce(text: string) {
  if (typeof document === "undefined") return;
  if (!region?.isConnected) {
    region = make("div", "sr-only");
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  region.textContent = "";
  const target = region;
  setTimeout(() => (target.textContent = text), 50);
}
