// The date chip of the text (#983, modules/document-model/date-chip.ts): an inline atom with
// the day, the time of day and the zone it was written in. Stored and
// copied as <time data-date-chip datetime="…" data-zone="…">ISO</time>; the
// editors show it in the reader's own format (their language – 12 or 24
// hours – and zone). Where `onOpen` is set (the document editor) a click
// or Enter on the selected chip opens its dialog (modules/documents/ui/date-chip-dialog.tsx).
import { z } from "zod";
import { Node } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { tr } from "@/modules/i18n/locale-tag";
import { chipFromElement, chipIso, cleanDateChip } from "./date-chip";
import { shownDateChip } from "./date-chip-show";
import { addImeGuards, androidKeyboard } from "./ime-guard";

export const DATE_CHIP = "dateChip";

export const chipValue = (node: PMNode) => cleanDateChip(node.attrs);
const isoOf = (node: PMNode) => {
  const value = chipValue(node);
  return value ? chipIso(value) : "";
};
export type DateChipOptions = { onOpen: ((pos: number, anchor: HTMLElement) => void) | null };

export const DateChip = Node.create<DateChipOptions>({
  name: DATE_CHIP,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: true,
  addOptions: () => ({ onOpen: null }),
  addAttributes() {
    return {
      date: { default: "", rendered: false, parseHTML: (el) => chipFromElement(el)?.date ?? null },
      time: { default: "", rendered: false, parseHTML: (el) => chipFromElement(el)?.time ?? null },
      zone: { default: "", rendered: false, parseHTML: (el) => chipFromElement(el)?.zone ?? null },
    };
  },
  // Before the other parse rules of <time> (none) and plain text.
  parseHTML: () => [{ tag: "time[data-date-chip]", priority: 60, getAttrs: (el) => (chipFromElement(el) ? null : false) }],
  renderHTML: ({ node }) => {
    const value = chipValue(node);
    const iso = value ? chipIso(value) : "";
    return ["time", { "data-date-chip": "", datetime: iso, ...(!!value?.time && { "data-zone": value.zone }) }, iso || "​"];
  },
  renderText: ({ node }) => isoOf(node),
  // Its ISO text in textContent and textBetween (search, copies as text).
  extendNodeSchema: (extension) => (extension.name === DATE_CHIP ? { leafText: (node: PMNode) => isoOf(node) } : {}),
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { selection } = this.editor.state;
        const open = this.options.onOpen;
        if (!open || !this.editor.isEditable || !(selection instanceof NodeSelection) || selection.node.type.name !== DATE_CHIP) return false;
        const dom = this.editor.view.nodeDOM(selection.from);
        if (!(dom instanceof HTMLElement)) return false;
        open(selection.from, dom);
        return true;
      },
    };
  },
  addNodeView() {
    return ({ node: initial, getPos, editor }) => {
      let node = initial;
      const dom = document.createElement("time");
      dom.className = "date-chip";
      dom.contentEditable = "false";
      dom.setAttribute("data-date-chip", "");
      const render = () => {
        const value = chipValue(node);
        if (!value) {
          dom.textContent = "​";
          return;
        }
        const shown = shownDateChip(value);
        dom.setAttribute("datetime", chipIso(value));
        dom.textContent = shown.label;
        const open = !!this.options.onOpen && editor.isEditable;
        // Android keyboards would take the chip's text for the word being
        // typed (#916, modules/document-model/ime-guard.ts).
        if (androidKeyboard()) addImeGuards(dom);
        dom.title = open ? tr(`${shown.title} – klicken zum Ändern`, `${shown.title} – click to change`) : shown.title;
      };
      render();
      dom.addEventListener("click", (event) => {
        const open = this.options.onOpen;
        const pos = z.util.getParsedType(getPos) === "function" ? getPos() : undefined;
        if (!open || !editor.isEditable || pos == null) return;
        event.preventDefault();
        open(pos, dom);
      });
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          node = next;
          render();
          return true;
        },
        ignoreMutation: (mutation) => mutation.type !== "selection",
      };
    };
  },
});
