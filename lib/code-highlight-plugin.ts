import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { highlightTokens, isLanguageReady, loadLanguage, type CodeToken } from "./code-highlight";
import { survives } from "./code-lines-plugin";

// Highlighting of code blocks in the editor as decorations: nothing of it is
// part of the document, so every collaborator has the same content however
// far their grammars have loaded. A block whose grammar is still loading
// shows plain text; the plugin loads it and draws the decorations again.
export const codeHighlightKey = new PluginKey<DecorationSet>("codeHighlight");
const REFRESH = "refresh";

// The ranges of a block and how long reading its text for them took (ms).
type Colours = { tokens: CodeToken[]; took: number };
// Per block node: unchanged blocks (the same node object) are not tokenized
// again.
const cache = new WeakMap<PMNode, Colours>();
type Block = { pos: number; node: PMNode; colours?: Colours };
// A block that took longer than this is not read again with every key: the
// letters would show late. Its colours move along with the text and are
// renewed after a rest this long.
const SLOW = 8;
const REST = 150;

function blocks(doc: PMNode, name: string) {
  const found: Block[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === name) {
      found.push({ pos, node });
      return false;
    }
    return node.isBlock;
  });
  return found;
}

// The ranges of a text after it became another one: those before and behind
// the changed part move along.
export function movedTokens(tokens: CodeToken[], before: string, after: string): CodeToken[] {
  const most = Math.min(before.length, after.length);
  let start = 0,
    same = 0;
  while (start < most && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  while (same < most - start && before.charCodeAt(before.length - 1 - same) === after.charCodeAt(after.length - 1 - same)) same++;
  const end = before.length - same,
    by = after.length - before.length;
  return tokens
    .map((token) => ({
      ...token,
      from: token.from < start ? token.from : Math.max(token.from, end) + by,
      to: token.to <= start ? token.to : token.to >= end ? token.to + by : start,
    }))
    .filter((token) => token.from < token.to);
}

const sameBlocks = (a: Block[], b: Block[]) => a.length === b.length && a.every((block, i) => block.node === b[i].node);

export function codeHighlightPlugin(name = "codeBlock") {
  let view: EditorView | null = null;
  let last: Block[] = [];
  // Blocks shown with moved colours; `rest`: count the pause from now on.
  let waiting = false,
    rest = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const requested = new Set<string>();
  // Loads what is missing; the decorations follow in one transaction.
  const load = (missing: Set<string>) => {
    for (const language of missing) {
      if (requested.has(language) || isLanguageReady(language)) continue;
      requested.add(language);
      void loadLanguage(language).then(() => {
        requested.delete(language);
        if (view && !view.isDestroyed) view.dispatch(view.state.tr.setMeta(codeHighlightKey, REFRESH));
      });
    }
  };
  const build = (state: { doc: PMNode }, now: boolean) => {
    const missing = new Set<string>();
    const before = last;
    waiting = false;
    last = blocks(state.doc, name);
    const all: Decoration[] = [];
    for (const [i, block] of last.entries()) {
      const { pos, node } = block;
      const language = String(node.attrs.language || "");
      const old = before.length === last.length && before[i].node.attrs.language === node.attrs.language ? before[i] : undefined;
      block.colours = cache.get(node);
      if (!block.colours && view && !now && old?.colours && old.colours.took > SLOW) {
        waiting = true;
        rest ||= old.node !== node;
        block.colours = old.node === node ? old.colours : { ...old.colours, tokens: movedTokens(old.colours.tokens, old.node.textContent, node.textContent) };
      }
      if (!block.colours) {
        const start = performance.now();
        const tokens = highlightTokens(language, node.textContent);
        if (!tokens) {
          missing.add(language);
          continue;
        }
        cache.set(node, (block.colours = { tokens, took: performance.now() - start }));
      }
      for (const token of block.colours.tokens)
        all.push(Decoration.inline(pos + 1 + token.from, pos + 1 + token.to, { class: token.className }));
    }
    // Not from inside a state update: a microtask later.
    if (missing.size) queueMicrotask(() => load(missing));
    return DecorationSet.create(state.doc, all);
  };
  // Not while an input method composes a word: the text it works on stays as
  // it is until then.
  const renew = () => {
    if (!view || view.isDestroyed || !waiting) return;
    if (view.composing) timer = setTimeout(renew, REST);
    else view.dispatch(view.state.tr.setMeta(codeHighlightKey, REFRESH));
  };
  return new Plugin<DecorationSet>({
    key: codeHighlightKey,
    state: {
      init: (_, state) => build(state, true),
      apply(tr, set, _old, state: EditorState) {
        if (tr.getMeta(codeHighlightKey) === REFRESH) return build(state, true);
        if (!tr.docChanged) return set;
        // Only when a code block changed, appeared or went away; otherwise
        // the decorations move along with the text.
        const now = blocks(state.doc, name);
        if (sameBlocks(now, last) && survives(tr, last)) {
          last = now.map((block, i) => ({ ...block, colours: last[i].colours }));
          return set.map(tr.mapping, tr.doc);
        }
        return build(state, false);
      },
    },
    view(editorView) {
      view = editorView;
      // A plugin added later draws all of them anew: the pause as well.
      if (waiting) timer = setTimeout(renew, REST);
      return {
        update() {
          if (!rest) return;
          rest = false;
          clearTimeout(timer);
          timer = setTimeout(renew, REST);
        },
        destroy() {
          clearTimeout(timer);
          view = null;
        },
      };
    },
    props: {
      decorations: (state) => codeHighlightKey.getState(state),
    },
  });
}
