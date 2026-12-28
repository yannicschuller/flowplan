import type { DocView } from "./view";

type Piece = { from: number; to: number; href: string | null };
type Node = { isText: boolean; text?: string; nodeSize: number; marks: readonly { type: { name: string }; attrs: Record<string, unknown> }[]; descendants: (each: (node: Node, pos: number) => void) => void };
type Place = { pos: number; depth: number; node: (depth: number) => Node & { type: { name: string } }; start: (depth: number) => number };

// The link the caret stands in or at the edge of (a click on a link ends up
// there), over all the pieces its text is made of. The library itself only
// knows one when the caret is truly inside.
export function linkAround(view: DocView): { from: number; to: number; href: string } | null {
  const { selection } = view.core().state;
  const at = (selection as unknown as { $from: Place }).$from;
  let depth = at.depth;
  while (depth > 0 && at.node(depth).type.name !== "paragraph") depth--;
  if (!depth) return null;
  const start = at.start(depth);
  const pieces: Piece[] = [];
  at.node(depth).descendants((node, pos) => {
    if (!node.isText) return;
    const mark = node.marks.find(({ type }) => type.name === "link");
    const href = mark ? String(mark.attrs.href || (mark.attrs.anchor ? `#${mark.attrs.anchor}` : "")) : "";
    pieces.push({ from: start + pos, to: start + pos + node.nodeSize, href: href || null });
  });
  const index = pieces.findIndex(({ from, to, href }) => href && from <= selection.to && to >= selection.from);
  if (index < 0) return null;
  const { href } = pieces[index];
  let first = index,
    last = index;
  while (pieces[first - 1]?.href === href) first--;
  while (pieces[last + 1]?.href === href) last++;
  return { from: pieces[first].from, to: pieces[last].to, href: href! };
}
