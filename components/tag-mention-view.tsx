"use client";
// The editor's side of tags in the text (#984, lib/tag-mention.ts): the
// chip drawn in the tag's current name, colour and icon, like the chips of
// the properties bar and the tag view (.page-tag, components/tag-symbol.tsx).
// A click opens the tag's pages (#tags/<id>, components/tag-view.tsx).
//
// The workspace app tells which tags there are (setMentionTags, its whole
// taxonomy as the person sees it); a chip whose tag is not among them – a
// deleted one, one of another workspace, a public page – shows its stored
// name in gray and opens nothing.
import { createRoot, type Root } from "react-dom/client";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { addImeGuards, androidKeyboard } from "@/lib/ime-guard";
import { TagMention, tagOfMention } from "@/lib/tag-mention";
import type { PageTag } from "@/lib/page-properties";
import { TagSymbol } from "./tag-symbol";
import { tr } from "@/lib/locale-tag";
import { tagLabel } from "@/lib/tag-paths";

import { mentionTags, setMentionTags, subscribeMentionTags, useMentionTags } from "./tag-mention-store";
export { mentionTags, setMentionTags, useMentionTags };

// Opens the tag's pages: true when the chip stands for a known tag.
export function openTagMention(id: unknown) {
  const tag = tagOfMention(mentionTags(), id);
  if (!tag) return false;
  location.hash = `tags/${tag.id}`;
  return true;
}

export function tagMentionView(initial: PMNode): NodeView {
  let node = initial;
  // A link while the tag is known; stored it stays a span (lib/tag-mention.ts).
  const dom = document.createElement("a");
  dom.contentEditable = "false";
  dom.draggable = false;
  const name = document.createElement("span");
  name.className = "page-tag-name";
  const icon = document.createElement("span");
  icon.className = "tag-mention-symbol";
  const text = document.createTextNode("");
  name.append(icon, text);
  dom.append(name);
  let root: Root | null = null,
    drawnIcon = "";
  const draw = () => {
    const id = String(node.attrs.id || "");
    const tag = tagOfMention(mentionTags(), id);
    const label = tag?.name || String(node.attrs.name || "");
    dom.dataset.tag = id;
    if (tag) dom.setAttribute("href", `#tags/${tag.id}`);
    else dom.removeAttribute("href");
    dom.className = `tag-mention page-tag page-tag-${tag?.color || "gray"}${tag ? " linked" : ""}`;
    // A deep path shortened ("#…/Skin/Eczema", #1045), whole in the title.
    const shown = "#" + tagLabel(label);
    if (text.data !== shown) text.data = shown;
    dom.title = tag ? tr(`Alle Seiten mit #${label}`, `All pages with #${label}`) : shown !== "#" + label ? "#" + label : "";
    const wanted = tag?.icon || "";
    if (wanted !== drawnIcon) {
      drawnIcon = wanted;
      if (!wanted) {
        root?.render(null);
        icon.hidden = true;
      } else {
        root ??= createRoot(icon);
        root.render(<TagSymbol icon={wanted} size={12} />);
        icon.hidden = false;
      }
    }
  };
  icon.hidden = true;
  draw();
  if (androidKeyboard()) addImeGuards(dom);
  const unsubscribe = subscribeMentionTags(draw);
  // A plain click (also in an editable text) opens the tag's pages;
  // modifier clicks select the chip like any other, and are the browser's
  // (a new tab) where the text is only read.
  const click = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      if (dom.closest('.ProseMirror[contenteditable="true"]')) event.preventDefault();
      return;
    }
    if (openTagMention(node.attrs.id)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  dom.addEventListener("click", click);
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      node = next;
      draw();
      return true;
    },
    ignoreMutation: (mutation) => mutation.type !== "selection",
    // Also the keys while the link itself has the focus.
    stopEvent: (event) => event.type === "click" || (event.type.startsWith("key") && event.target === dom),
    destroy() {
      unsubscribe();
      dom.removeEventListener("click", click);
      const r = root;
      root = null;
      // Not while React may be rendering.
      if (r) setTimeout(() => r.unmount());
    },
  };
}

// The node with its view, for the document editor.
export const TagMentionView = TagMention.extend({
  addNodeView: () => ({ node }) => tagMentionView(node),
});
