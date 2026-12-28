// The headings of a text document: for its table of contents and the outline
// at the side. A German Word calls the style "berschrift1", so the style's
// name in the file counts, not its id.
import type { DocCore } from "./core";

// `start`: where its words begin, behind the borders of what holds them.
export type Heading = { pos: number; start: number; level: number; text: string; id: string };
export type Properties = { styleId?: string; outlineLvl?: number; outlineLevel?: number };
type Attributes = { sdBlockId?: string; paraId?: string; paragraphProperties?: Properties };
type Styled = { converter?: Pick<NonNullable<DocCore["converter"]>, "linkedStyles"> };
interface Piece {
  type: { name: string };
  attrs: Attributes;
  textContent: string;
  isText?: boolean;
  descendants(each: (node: Piece, pos: number) => boolean): void;
}
type Read = Styled & { state: { doc: Pick<Piece, "descendants"> } };
const isNumber = (value: number | undefined): value is number => typeof value === "number";

// Style id → level (1 to 9), for the file's paragraph styles called `name` n.
export function levels(core: Styled, name: "heading" | "toc") {
  const found = new Map<string, number>();
  for (const { id, definition } of core.converter?.linkedStyles ?? []) {
    const level = Number(new RegExp(`^${name} ([1-9])$`, "i").exec(definition?.attrs?.name?.trim() ?? "")?.[1]);
    if (level) found.set(id, level);
  }
  return found;
}
export function headings(core: Read, each?: (properties: Properties, level: number) => void): Heading[] {
  const styles = levels(core, "heading");
  const found: Heading[] = [];
  core.state.doc.descendants((node, pos) => {
    const { type, attrs, textContent } = node;
    if (type.name === "tableOfContents") return false;
    if (type.name !== "paragraph") return true;
    const { styleId = "", outlineLvl } = attrs.paragraphProperties ?? {};
    const level = isNumber(outlineLvl) && outlineLvl < 9 ? outlineLvl + 1 : (styles.get(styleId) ?? Number(/^heading([1-9])$/i.exec(styleId)?.[1] ?? 0));
    const text = level ? textContent.replace(/\s+/g, " ").trim() : "";
    if (text) {
      let start = 0;
      node.descendants(({ isText }, at) => {
        if (isText) start ||= pos + 1 + at;
        return !start;
      });
      found.push({ pos, start, level, text, id: attrs.sdBlockId ?? attrs.paraId ?? String(pos) });
      each?.(attrs.paragraphProperties!, level);
    }
    return false;
  });
  return found;
}
