"use client";
// A property of a record in the text (#1885, lib/record-value-node.ts) as
// the reader sees it: select options as their coloured chips, everything
// else as text of the sentence. Plain DOM, for the editor's node and for
// stored HTML in read-only views. Drawing never changes the document. A
// click opens the record like a link to it.
import { DOMSerializer, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import type { NodeView } from "@tiptap/pm/view";
import { addImeGuards, androidKeyboard } from "@/lib/ime-guard";
import { tr } from "@/lib/locale-tag";
import { RECORD_VALUE, RECORD_VALUE_TEXT, RecordValue, recordValueHref, recordValueOfNode, recordValueRef, shownRecordValue, type RecordValueRef } from "@/lib/record-value-node";
import { openReference } from "./link-preview";
import { recordValue, subscribeRecordValues } from "./record-value-store";
import { chipClass, recordValueText } from "./record-value-text";

function draw(content: HTMLElement, label: HTMLElement, ref: RecordValueRef | null) {
  const value = ref ? recordValue(ref) : null;
  const text = value ? recordValueText(value) : "";
  const state = value === undefined ? "loading" : value === null ? "unavailable" : text ? "value" : "empty";
  const line = state === "loading" ? RECORD_VALUE_TEXT : state === "unavailable" ? tr("Nicht verfügbar", "Not available") : text || tr("Leer", "Empty");
  const record = value ? value.record || tr("Ohne Titel", "Untitled") : "";
  const title = value ? tr(`${value.property} von ${record}: ${line}`, `${value.property} of ${record}: ${line}`) : "";
  const drawn = JSON.stringify([state, line, title, value?.chips]);
  if (label.dataset.drawn === drawn) return;
  label.dataset.drawn = drawn;
  label.dataset.state = state;
  label.classList.toggle("linked", !!value);
  label.title = title;
  if (value) {
    label.setAttribute("role", "link");
    label.setAttribute("aria-label", title);
  } else {
    label.removeAttribute("role");
    label.removeAttribute("aria-label");
  }
  if (value?.chips?.length)
    content.replaceChildren(
      ...value.chips.map((chip) => {
        const element = document.createElement("span");
        element.className = chipClass(chip);
        element.textContent = chip.text;
        return element;
      }),
    );
  else content.textContent = line;
}
const opens = (event: MouseEvent) => event.button === 0 && !event.shiftKey && !event.altKey;

export function recordValueView(initial: PMNode): NodeView {
  let node = initial;
  const dom = document.createElement("span");
  dom.className = "live-value";
  dom.contentEditable = "false";
  const content = document.createElement("span");
  content.className = "live-value-content";
  dom.append(content);
  const redraw = () => draw(content, dom, recordValueOfNode(node));
  redraw();
  if (androidKeyboard()) addImeGuards(dom);
  const unsubscribe = subscribeRecordValues(redraw);
  const click = (event: MouseEvent) => {
    const ref = recordValueOfNode(node);
    if (!opens(event) || !ref || !recordValue(ref)) return;
    event.preventDefault();
    event.stopPropagation();
    openReference(recordValueHref(ref), event);
  };
  dom.addEventListener("click", click);
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      node = next;
      redraw();
      return true;
    },
    ignoreMutation: (mutation) => mutation.type !== "selection",
    stopEvent: (event) => event.type === "click",
    destroy() {
      unsubscribe();
      dom.removeEventListener("click", click);
    },
  };
}
// What is copied says the value as the reader sees it, for programs that
// paste the formatted text (mail, Word). Pasted into Flowplan the element is
// read by its attributes alone, so the text never gets into a document.
function copySerializer(schema: Schema) {
  const nodes = DOMSerializer.nodesFromSchema(schema);
  const element = nodes[RECORD_VALUE];
  nodes[RECORD_VALUE] = (node) => {
    const [tag, attrs] = element(node) as [string, Record<string, string>, string];
    return [tag, attrs, shownRecordValue(node)];
  };
  return new DOMSerializer(nodes, DOMSerializer.marksFromSchema(schema));
}
export const RecordValueView = RecordValue.extend({
  addNodeView: () => ({ node }) => recordValueView(node),
  addProseMirrorPlugins() {
    return [new Plugin({ props: { clipboardSerializer: copySerializer(this.editor.schema) } })];
  },
});

// The elements of stored HTML (reading mode, embeds, feeds); returns the
// cleanup. Published pages and share links carry no reference: there they
// say "Not available" and nothing is asked for.
export function mountRecordValues(root: HTMLElement): () => void {
  const mounted = [...root.querySelectorAll<HTMLElement>("span[data-record-value]")].map((element) => {
    const ref = recordValueRef(element.getAttribute("data-record-value"), element.getAttribute("data-record-field"));
    const content = document.createElement("span");
    content.className = "live-value-content";
    element.replaceChildren(content);
    delete element.dataset.drawn;
    const redraw = () => {
      draw(content, element, ref);
      if (element.classList.contains("linked")) element.tabIndex = 0;
      else element.removeAttribute("tabindex");
    };
    redraw();
    const click = (event: MouseEvent) => {
      if (!opens(event) || !ref || !recordValue(ref)) return;
      event.preventDefault();
      event.stopPropagation();
      openReference(recordValueHref(ref), event);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !ref || !recordValue(ref)) return;
      event.preventDefault();
      openReference(recordValueHref(ref));
    };
    element.addEventListener("click", click);
    element.addEventListener("keydown", key);
    return {
      redraw,
      destroy() {
        element.removeEventListener("click", click);
        element.removeEventListener("keydown", key);
      },
    };
  });
  if (!mounted.length) return () => {};
  const unsubscribe = subscribeRecordValues(() => mounted.forEach((m) => m.redraw()));
  return () => {
    unsubscribe();
    mounted.forEach((m) => m.destroy());
  };
}
