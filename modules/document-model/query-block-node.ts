import { Node } from "@tiptap/core";
import { blockIdOf } from "./block-ids";
// The query block (#808, modules/document-model/query-block.ts): its configuration as JSON in
// data-query-block; the results are drawn by the editor and the read-only
// views (modules/documents/ui/query-block-node.tsx) for whoever reads the page. The
// stored HTML holds no results – a published page shows nothing there.
export const QueryBlock = Node.create({
  name: "queryBlock",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { config: { default: "" } };
  },
  parseHTML: () => [{ tag: "div[data-query-block]", getAttrs: (element) => ({ config: element.getAttribute("data-query-block") || "" }) }],
  renderHTML: ({ node, HTMLAttributes }) => ["div", { ...blockIdOf(HTMLAttributes), "data-query-block": String(node.attrs.config || ""), class: "query-block-placeholder" }],
});
