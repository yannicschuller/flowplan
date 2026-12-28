// A tracked replacement: the library only gives its text as it stands in the
// document, the old directly before the new. Which is which say the marks.
type Node = { isText?: boolean; text?: string; marks: readonly { type: { name: string }; attrs: { readonly id?: string } }[] };
export type Marked = { descendants: (look: (node: Node) => void) => void };

export function replaced(doc: Marked, id: string): { deletedText: string; insertedText: string } | null {
  const sides = { trackDelete: "", trackInsert: "" };
  doc.descendants((node) => {
    if (!node.isText || !node.text) return;
    for (const { type, attrs } of node.marks) if ((type.name === "trackDelete" || type.name === "trackInsert") && attrs.id === id) sides[type.name] += node.text;
  });
  return sides.trackDelete && sides.trackInsert ? { deletedText: sides.trackDelete, insertedText: sides.trackInsert } : null;
}
