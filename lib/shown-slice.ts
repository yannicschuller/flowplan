import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import { PAGE_CHIP } from "./page-chip-name";
import { shownChipText } from "./shown-text";

// What is copied or dragged, with the link texts this reader sees. A neutral
// text in a link is a placeholder: whoever may open the page reads its title.
export function shownSlice(slice: Slice): Slice {
  const content = shownFragment(slice.content);
  return content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd);
}
function shownFragment(fragment: Fragment): Fragment {
  let changed = false;
  const nodes: Node[] = [];
  fragment.forEach((node) => {
    let next = node;
    if (node.type.name === PAGE_CHIP) {
      const title = shownChipText(node);
      if (title !== node.attrs.title) next = node.type.create({ ...node.attrs, title }, null, node.marks);
    } else if (!node.isLeaf) {
      const content = shownFragment(node.content);
      if (content !== node.content) next = node.copy(content);
    }
    changed ||= next !== node;
    nodes.push(next);
  });
  return changed ? Fragment.fromArray(nodes) : fragment;
}
