import { Node } from "@tiptap/core";
import { cleanEmbedBlock, cleanEmbedHeading, embedAttributes, embedPageId } from "./page-embed";
// The live embed of a page or section (#809, modules/document-model/page-embed.ts): only the
// source and the section are stored; the content is drawn by the editor
// and the read-only views (modules/documents/ui/page-embed-node.tsx) for whoever
// reads the page. The section's heading is `sectionId` (`blockId` is the
// block's own id, modules/document-model/block-ids.ts).
export const PageEmbed = Node.create({
  name: "pageEmbed",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes() {
    return { pageId: { default: "", rendered: false }, sectionId: { default: "", rendered: false }, heading: { default: "", rendered: false } };
  },
  parseHTML: () => [
    {
      tag: "div[data-page-embed]",
      getAttrs: (element) => {
        const el = element;
        return {
          pageId: embedPageId(el.getAttribute("data-page-embed")),
          sectionId: cleanEmbedBlock(el.getAttribute("data-embed-block")),
          heading: cleanEmbedHeading(el.getAttribute("data-embed-heading")),
        };
      },
    },
  ],
  // The block's own id (block links, modules/document-model/block-ids.ts) as the other blocks carry it.
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    {
      ...(!!HTMLAttributes["data-block-id"] && { "data-block-id": HTMLAttributes["data-block-id"] }),
      ...embedAttributes({ pageId: String(node.attrs.pageId || ""), blockId: String(node.attrs.sectionId || ""), heading: String(node.attrs.heading || "") }),
      class: "page-embed-placeholder",
    },
  ],
});
