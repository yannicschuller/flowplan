"use client";
// A property of a record in the text (#1885, lib/record-value-node.ts) as
// the reader sees it: select options as their coloured chips, everything
// else as text of the sentence. Plain DOM, for the editor's node (stored
// HTML in read-only views: components/record-values-shown.ts). Drawing never
// changes the document. A click opens the record like a link to it.
import { DOMSerializer, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import type { NodeView } from "@tiptap/pm/view";
import { addImeGuards, androidKeyboard } from "@/lib/ime-guard";
import { RECORD_VALUE, RecordValue, recordValueHref, recordValueOfNode, shownRecordValue } from "@/lib/record-value-node";
import { openReference } from "./link-preview";
import { recordValue, subscribeRecordValues } from "./record-value-store";
import { draw, opens } from "./record-values-shown";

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
