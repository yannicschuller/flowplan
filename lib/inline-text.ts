// The plain text of a text block, chips included: where formatted text
// becomes plain (a toggle's title, code, a formula) a mention stays "@Ann"
// and a page link its title. ProseMirror's own textBetween() knows only the
// kinds with a leafText; the others came out empty.
import type { Node as PMNode } from "@tiptap/pm/model";

export function inlineText(node: PMNode): string {
  if (node.isText) return node.text ?? "";
  const { spec, name } = node.type;
  if (name === "hardBreak") return "\n";
  if (name === "mention") return `@${node.attrs.label ?? ""}`;
  if (name === "mathInline") return String(node.attrs.expression ?? "");
  if (spec.leafText) return spec.leafText(node);
  // Tiptap keeps an extension's renderText() as toText.
  const toText = spec.toText as ((props: { node: PMNode }) => string) | undefined;
  return toText?.({ node }) ?? "";
}
export const blockPlainText = (block: PMNode) => {
  let text = "";
  block.forEach((child) => (text += inlineText(child)));
  return text;
};
