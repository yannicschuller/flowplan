// Inline atoms with text (a page chip, a mention, a status badge) and the
// on-screen keyboards of Android (#916).
//
// The keyboard reads the text around the caret from the browser, and in
// Chrome that text includes what an uneditable inline node shows. Right
// after the chip "Glossary" the keyboard (Gboard) takes "Glossary" for the
// word being typed: it makes it its composition and rewrites it with every
// key. The browser cannot change text inside the chip, so the rewritten
// word lands in the text as a copy – "GlossaryGlossaryGlossary…" – and the
// keyboard's idea of the text no longer matches the page (Backspace then
// deletes in the wrong place).
//
// A zero-width space at both ends of the atom's element ends a word there
// for the keyboard: the typed word starts after the chip (or ends before
// it). Only on Android and only in the editor's DOM – the stored HTML, the
// clipboard and the exports (renderHTML) stay as they are, and so does the
// editor on computers and iOS.
import { Extension } from "@tiptap/core";
import { DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { NodeView } from "@tiptap/pm/view";

export const IME_GUARD = "​";

// Android's keyboards, in the browser and in the app's web view.
export const androidKeyboard = (userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent) => /\bAndroid\b/i.test(userAgent);

const isGuard = (node: ChildNode | null) => !!node && node.nodeType === 3 && (node as Text).data === IME_GUARD;

// Puts a guard at the start and the end of the element (once each).
export function addImeGuards(dom: HTMLElement) {
  if (!isGuard(dom.firstChild)) dom.prepend(dom.ownerDocument.createTextNode(IME_GUARD));
  if (dom.childNodes.length < 2 || !isGuard(dom.lastChild)) dom.append(dom.ownerDocument.createTextNode(IME_GUARD));
}

// A text without the guards (an element's textContent).
export const withoutImeGuards = (text: string) => text.split(IME_GUARD).join("");

// The inline atoms drawn from their schema (no view of their own) that show
// words. Page chips draw themselves and add the guards there
// (components/page-link-icons.tsx).
export const GUARDED_ATOMS = ["mention", "statusBadge"] as const;

// The editor's view of such an atom: its usual element (toDOM) with the guards.
export function guardedAtomView(node: PMNode): NodeView {
  const spec = node.type.spec.toDOM;
  const { dom } = DOMSerializer.renderSpec(document, spec ? spec(node) : ["span"]);
  const element = dom as HTMLElement;
  addImeGuards(element);
  return {
    dom: element,
    // A leaf: ProseMirror draws it anew when it changes.
    ignoreMutation: (mutation) => mutation.type !== "selection",
  };
}

export const ImeGuards = Extension.create({
  name: "imeGuards",
  addProseMirrorPlugins() {
    if (!androidKeyboard()) return [];
    const nodeViews = Object.fromEntries(
      GUARDED_ATOMS.filter((name) => this.editor.schema.nodes[name]).map((name) => [name, (node: PMNode) => guardedAtomView(node)]),
    );
    return [new Plugin({ key: new PluginKey("imeGuards"), props: { nodeViews } })];
  },
});
