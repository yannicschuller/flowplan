// The text of a node of a document as this reader sees it. A page link keeps
// the target's title in the document everybody shares; who may not open the
// target sees "Seite ohne Zugriff" in its place (lib/link-labels.ts). Whatever
// repeats a document's text elsewhere – the table of contents, the names of
// blocks – has to take it from here and not from node.textContent.
//
// The page knows who may see what (components/page-link-icons-store.tsx) and
// says so with showLinksAs(); without it the stored text counts.
import type { Node } from "@tiptap/pm/model";
import { PAGE_CHIP } from "./page-chip-name";

let linkText = (_href: string, title: string) => title;
let version = () => 0;
export function showLinksAs(text: (href: string, title: string) => string, changed: () => number) {
  linkText = text;
  version = changed;
}
// Moves whenever a text may read differently.
export const shownTextVersion = () => version();

// Once per node object and version (#1415); most nodes hold no page link.
const texts = new WeakMap<Node, { text: string; version: number | null }>();
export function shownText(node: Node): string {
  const known = texts.get(node);
  if (known && (known.version === null || known.version === version())) return known.text;
  let links = false;
  if (!known || known.version !== null)
    node.descendants((child) => {
      links ||= child.type.name === PAGE_CHIP;
      return !links;
    });
  const at = version();
  const text = links
    ? node.textBetween(0, node.content.size, "", (leaf) =>
        leaf.type.name === PAGE_CHIP ? linkText(String(leaf.attrs.href || ""), String(leaf.attrs.title || "")) : (leaf.type.spec.leafText?.(leaf) ?? ""),
      )
    : node.textContent;
  texts.set(node, { text, version: links ? at : null });
  return text;
}
