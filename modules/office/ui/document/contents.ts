// The table of contents: Word's own field, so Word can update it as well.
// The library makes the entries from the headings; what it gets wrong is put
// right here (where the page numbers end, levels the file has no style for).
import { twips } from "@/modules/office/office-doc-page";
import { headings, levels } from "./headings";
import { oneStep } from "./shared";
import type { DocCore, DocView } from "./view";

type Address = { kind: "block"; nodeType: "tableOfContents"; nodeId: string };
type Block = { kind: "block"; nodeType: "paragraph" | "heading" | "listItem"; nodeId: string };
export type TocApi = {
  toc: { list: () => { items: { address: Address }[] }; update: (input: { target: Address; mode: "all" | "pageNumbers" }) => unknown; remove: (input: { target: Address }) => unknown };
  create: { tableOfContents: (input: { at: { kind: "documentStart" } | { kind: "before"; target: Block }; config: { rightAlignPageNumbers: boolean } }) => { success: boolean } };
};
type Paragraph = { type: { name: string }; attrs: Record<string, unknown> & { sdBlockId?: string; paragraphProperties?: Record<string, unknown> & { styleId?: string; tabStops?: unknown[] } }; nodeSize: number };
type Tree = Paragraph & { forEach: (each: (node: Tree, offset: number) => void) => void };
type Editable = { setNodeMarkup: (pos: number, type: undefined, attrs: unknown) => unknown; removeMark: (from: number, to: number, mark: unknown) => unknown; docChanged: boolean };

const INDENT = 220;
// Layout runs after the change; the numbers are known once it has.
const laidOut = (core: DocCore) =>
  new Promise<void>((done) => {
    const until = Date.now() + 4000;
    const look = () => {
      const { pageMap, pageMapDoc } = core.storage?.tableOfContents ?? {};
      if ((pageMap && pageMapDoc === core.state.doc) || Date.now() > until) done();
      else setTimeout(look, 60);
    };
    setTimeout(look, 60);
  });

// Word's table is often inside a control of its own.
function tables(core: DocCore) {
  const found: { toc: Tree; at: number }[] = [];
  (core.state.doc as unknown as { descendants: (each: (node: Tree, pos: number) => boolean) => void }).descendants((toc, at) => {
    if (toc.type.name === "tableOfContents") found.push({ toc, at });
    return toc.type.name === "documentPartObject";
  });
  return found;
}
function neaten(core: DocCore) {
  const last = core.doc.sections.list().items.at(-1);
  const width = twips((last?.pageSetup?.width ?? 8.5) - (last?.margins?.left ?? 1) - (last?.margins?.right ?? 1));
  const styles = new Map([...levels(core, "toc")].map(([id, level]) => [level, id]));
  const tr = core.state.tr as typeof core.state.tr & Editable;
  const { bold } = (core.schema as unknown as { marks: Record<string, unknown> }).marks;
  for (const { toc, at } of tables(core)) {
    // Bold is how the headings look, not something said about these words.
    tr.removeMark(at, at + toc.nodeSize, bold);
    toc.forEach((entry, offset) => {
      const properties = entry.attrs.paragraphProperties ?? {},
        level = Number(/^TOC(\d)$/.exec(properties.styleId ?? "")?.[1]);
      if (!level) return;
      const next = {
        ...properties,
        ...(properties.tabStops ? { tabStops: [{ tab: { tabType: "right", pos: width, leader: "dot" } }] } : {}),
        ...(styles.has(level) ? { styleId: styles.get(level) } : level > 1 ? { indent: { left: (level - 1) * INDENT } } : {}),
      };
      if (JSON.stringify(next) !== JSON.stringify(properties)) tr.setNodeMarkup(at + 1 + offset, undefined, { ...entry.attrs, paragraphProperties: next });
    });
  }
  if (tr.docChanged) core.view.dispatch(tr.setMeta("skipTrackChanges", true));
}
// The library finds headings by an English style id or by this property. It is
// lent to the others for as long as it looks: not enumerable, so it does not
// get into the document.
// And with changes being tracked every update would leave a struck out copy.
function withHeadings<T>(view: DocView, act: () => T): T {
  const core = view.core(),
    mode = view.ui.document.getSnapshot().mode;
  const lent: object[] = [];
  if (mode === "suggesting") view.ui.document.setMode("editing");
  headings(core, (properties, level) => {
    if (/heading\s*[1-6]/i.test(properties.styleId ?? "") || Object.hasOwn(properties, "outlineLevel")) return;
    Object.defineProperty(properties, "outlineLevel", { value: level - 1, configurable: true });
    lent.push(properties);
  });
  try {
    return act();
  } finally {
    if (mode === "suggesting") view.ui.document.setMode(mode);
    for (const properties of lent) delete (properties as { outlineLevel?: number }).outlineLevel;
  }
}

export const hasContents = (core: DocCore) => core.doc.toc.list().items.length > 0;

// Before the paragraph with the caret (of a table: the one before it).
export async function insertContents(view: DocView) {
  const core = view.core();
  const { from } = core.state.selection;
  let nodeId = "";
  (core.state.doc as unknown as Tree).forEach((node, offset) => {
    if (offset < from && node.type.name === "paragraph" && node.attrs.sdBlockId) nodeId = node.attrs.sdBlockId;
  });
  const make = (at: { kind: "documentStart" } | { kind: "before"; target: Block }) => core.doc.create.tableOfContents({ at, config: { rightAlignPageNumbers: true } }).success;
  // The library refuses a paragraph under any but its own name for it.
  const before = (nodeType: Block["nodeType"]) => {
    try {
      return make({ kind: "before", target: { kind: "block", nodeType, nodeId } });
    } catch {
      return false;
    }
  };
  await oneStep(core, async () => {
    const made = withHeadings(view, () => (!!nodeId && (["paragraph", "heading", "listItem"] as const).some(before)) || make({ kind: "documentStart" }));
    if (made) await update(view);
  });
}
export const updateContents = (view: DocView) => oneStep(view.core(), () => update(view));
async function update(view: DocView) {
  const core = view.core();
  const all = () => core.doc.toc.list().items.map(({ address }) => address);
  await laidOut(core);
  withHeadings(view, () => all().forEach((target) => core.doc.toc.update({ target, mode: "all" })));
  neaten(core);
  // Longer or shorter, the table itself may move the headings.
  await laidOut(core);
  withHeadings(view, () => all().forEach((target) => core.doc.toc.update({ target, mode: "pageNumbers" })));
}
export const removeContents = (view: DocView) => {
  const core = view.core();
  oneStep(core, () => withHeadings(view, () => core.doc.toc.list().items.forEach(({ address }) => core.doc.toc.remove({ target: address }))));
};
