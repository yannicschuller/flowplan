import { Node } from "@tiptap/core";
import { blockIdOf } from "./block-ids";
// The knowledge-base blocks (#807, lib/page-blocks.ts). The lists are drawn
// by the editor and the read-only views (components/page-blocks-node.tsx)
// for whoever reads the page; the stored HTML holds only the settings, so a
// published page shows nothing there (the table of contents is drawn from
// the page's own headings, also there). The settings are cleaned on the
// server (lib/document-server.ts) and read by the lazily loaded views, so
// the editor carries no parser of its own for them.
const atomBlock = (name: string, attribute: string, fallback: string) =>
  Node.create({
    name,
    group: "block",
    atom: true,
    draggable: true,
    addAttributes() {
      return { config: { default: fallback } };
    },
    parseHTML: () => [{ tag: `div[${attribute}]`, getAttrs: (element) => ({ config: (element as HTMLElement).getAttribute(attribute) || fallback }) }],
    renderHTML: ({ node, HTMLAttributes }) => ["div", { ...blockIdOf(HTMLAttributes), [attribute]: String(node.attrs.config ?? fallback), class: "page-list-block" }],
  });
export const TocBlock = atomBlock("tocBlock", "data-toc-block", "3");
export const SubPagesBlock = atomBlock("subPages", "data-sub-pages", '{"depth":1,"sort":"tree"}');
export const RecentPagesBlock = atomBlock("recentPages", "data-recent-pages", '{"scope":"space","limit":10,"journal":false}');
// "Verlinkt von" and "Nicht verlinkte Erwähnungen" (#2011): the block with
// another list (lib/page-blocks.ts).
export const discoveryBlockOf = (config: unknown) => (/"list":"(backlinks|mentions)"/.exec(String(config ?? ""))?.[1] ?? null) as "backlinks" | "mentions" | null;
export const LibraryNavBlock = atomBlock("libraryNav", "data-library-nav", '{"view":"list"}');

// A badge's colour (one of the option colours, lib/option-colors.ts) and text.
export const badgeColor = (value: unknown) =>
  /^(gray|blue|green|red|yellow|orange|purple|pink|teal)$/.test(String(value)) ? String(value) : "gray";
export const badgeText = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 60);

// The inline status badge: a short text in one of the option colours.
export const StatusBadge = Node.create({
  name: "statusBadge",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { text: { default: "" }, color: { default: "gray" } };
  },
  parseHTML: () => [
    {
      tag: "span[data-status-badge]",
      getAttrs: (element) => {
        const el = element as HTMLElement;
        return { color: badgeColor(el.getAttribute("data-status-badge")), text: badgeText((el.textContent || "").replace(/\u200b/g, "")) };
      },
    },
  ],
  renderHTML: ({ node }) => {
    const color = badgeColor(node.attrs.color);
    return ["span", { "data-status-badge": color, class: `status-badge tag tag-colored opt-${color}` }, badgeText(node.attrs.text) || "–"];
  },
  renderText: ({ node }) => `[${badgeText(node.attrs.text)}]`,
});
