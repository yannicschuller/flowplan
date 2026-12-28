// Marks vocabulary terms while writing (#1799, lib/vocabulary.ts):
// decorations over the text, never part of the document – nothing of them
// reaches collaboration, history, saving or the clipboard.
//
// Typing stays fast on long documents: the marks move along with every
// change, and only the text blocks that changed are read again, shortly
// after the last keystroke and never while an input method composes. The
// marks of a block are remembered by its node, so a change from someone
// else that replaces the whole document (as y-prosemirror does) puts them
// back at once without reading the text again.
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { subscribeVocabulary, vocabularyMatcher } from "./vocabulary-store";
import { VOCABULARY_ATTRIBUTE, VOCABULARY_LIMITS, vocabularyClass, vocabularyKey } from "@/lib/vocabulary-mark";
import { HIDDEN_CHARACTER, OBJECT_CHARACTER, type VocabularyMatch, type VocabularyMatcher } from "@/lib/vocabulary-match";

type Range = { from: number; to: number };
type State = { marks: DecorationSet; dirty: Range | null };
export const vocabularyPluginKey = new PluginKey<State>("vocabulary");
const PAUSE = 250;

// The text of a block, one character per position: what is no text and
// what is never marked (links, code) as characters no term has.
export function blockText(block: PMNode): string {
  let text = "";
  block.forEach((child) => {
    if (!child.isText) text += OBJECT_CHARACTER.repeat(child.nodeSize);
    else if (child.marks.some((m) => m.type.name === "link" || m.type.name === "code")) text += HIDDEN_CHARACTER.repeat(child.nodeSize);
    else text += child.text;
  });
  return text;
}

export function vocabularyPlugin(skip: string | undefined, source: () => VocabularyMatcher | null) {
  let matcher: VocabularyMatcher | null = null;
  let known = new WeakMap<PMNode, VocabularyMatch[]>();
  const decorate = (pos: number, found: VocabularyMatch[]) =>
    found.map(({ from, to, list, term }) =>
      Decoration.inline(pos + 1 + from, pos + 1 + to, {
        class: vocabularyClass(list.style, term.color ?? list.color),
        [VOCABULARY_ATTRIBUTE]: vocabularyKey(list.id, term.id),
      }),
    );
  // Renews the marks of the blocks in a range; with `read` also those of
  // blocks not read yet. Returns whether some were left out.
  const renew = (doc: PMNode, marks: DecorationSet, range: Range, read: boolean) => {
    const add: Decoration[] = [];
    const drop: Decoration[] = [];
    let left = false;
    let room = VOCABULARY_LIMITS.marks;
    if (read) room -= marks.find(0, range.from).length + marks.find(range.to).length;
    doc.nodesBetween(Math.max(0, range.from), Math.min(doc.content.size, range.to), (node, pos) => {
      if (!node.isTextblock) return true;
      if (node.type.spec.code) return false;
      let found = known.get(node);
      if (!found && !read) {
        left = true;
        return false;
      }
      if (!found) known.set(node, (found = matcher!.find(blockText(node), { skip })));
      drop.push(...marks.find(pos, pos + node.nodeSize));
      if (room > 0) add.push(...decorate(pos, found.slice(0, room)));
      room -= found.length;
      return false;
    });
    return { marks: marks.remove(drop).add(doc, add), left };
  };
  const apply = (tr: Transaction, old: State): State => {
    const meta = tr.getMeta(vocabularyPluginKey) as "read" | "reset" | undefined;
    if (meta === "reset") {
      matcher = source();
      known = new WeakMap();
      return { marks: DecorationSet.empty, dirty: matcher ? { from: 0, to: tr.doc.content.size } : null };
    }
    if (!matcher) return old;
    let { marks, dirty } = old;
    if (tr.docChanged) {
      marks = marks.map(tr.mapping, tr.doc);
      let from = Infinity,
        to = -1;
      tr.mapping.maps.forEach((map, i) => {
        const rest = tr.mapping.slice(i + 1);
        map.forEach((_from, _to, a, b) => {
          from = Math.min(from, rest.map(a, -1));
          to = Math.max(to, rest.map(b, 1));
        });
      });
      if (to >= 0) {
        // One further on each side: joined and split blocks as well.
        const changed = { from: Math.max(0, from - 1), to: Math.min(tr.doc.content.size, to + 1) };
        const next = renew(tr.doc, marks, changed, false);
        marks = next.marks;
        if (dirty) dirty = { from: tr.mapping.map(dirty.from, -1), to: tr.mapping.map(dirty.to, 1) };
        if (next.left) dirty = dirty ? { from: Math.min(dirty.from, changed.from), to: Math.max(dirty.to, changed.to) } : changed;
      }
    }
    if (meta === "read" && dirty) return { marks: renew(tr.doc, marks, dirty, true).marks, dirty: null };
    return marks === old.marks && dirty === old.dirty ? old : { marks, dirty };
  };
  return new Plugin<State>({
    key: vocabularyPluginKey,
    state: {
      init: () => ({ marks: DecorationSet.empty, dirty: null }),
      apply: (tr, old) => apply(tr, old),
    },
    props: { decorations: (state) => vocabularyPluginKey.getState(state)?.marks },
    view(view) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const send = (meta: "read" | "reset") => view.dispatch(view.state.tr.setMeta(vocabularyPluginKey, meta).setMeta("addToHistory", false));
      const plan = (delay: number) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          if (view.isDestroyed) return;
          if (view.composing) return plan(PAUSE);
          send("read");
        }, delay);
      };
      const reset = () => {
        // The same terms as before (another page moved): nothing to do.
        if (view.isDestroyed || matcher === source()) return;
        send("reset");
        if (matcher) plan(0);
      };
      // Not while the view is being made.
      const start = setTimeout(reset);
      const unsubscribe = subscribeVocabulary(reset);
      return {
        update(next, before) {
          const state = vocabularyPluginKey.getState(next.state);
          if (state?.dirty && next.state.doc !== before.doc) plan(PAUSE);
        },
        destroy() {
          clearTimeout(start);
          if (timer) clearTimeout(timer);
          unsubscribe();
        },
      };
    },
  });
}

// `space`: the space of the page the text stands on, asked for each time
// (the page may move). A synced block takes that of the page showing it.
export const VocabularyMarks = Extension.create<{ skip?: string; space: () => string | undefined }>({
  name: "vocabularyMarks",
  addOptions: () => ({ skip: undefined, space: () => undefined }),
  addProseMirrorPlugins() {
    return [vocabularyPlugin(this.options.skip, () => vocabularyMatcher(this.options.space()))];
  },
});
