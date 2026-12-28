// Paper, margins and page numbers of a text document: read and set for the
// whole document or one of its sections. A docx keeps them at the end of
// every section; the last one's are in the shared document's "meta".
import { emptyFooter, footerNumbers, withNumbers, type FooterNumbers, type PageNumbers, type XmlNode } from "@/modules/office/office-doc-footer";
import { turned, twips, TWIPS, type PageMargins, type PageSize } from "@/modules/office/office-doc-page";
import { oneStep, undoable, writePart } from "./shared";
import type { DocCore, DocView } from "./view";

type Refs = { default?: string; first?: string; even?: string };
type Address = { kind: "section"; sectionId: string };
type Section = { address: Address; pageSetup?: Partial<PageSize>; margins?: Partial<PageMargins>; headerFooterMargins?: { header?: number; footer?: number }; oddEvenHeadersFooters?: boolean; footerRefs?: Refs };
export type PageApi = {
  sections: {
    list: () => { items: Section[] };
    setPageSetup: (input: { target: Address; width: number; height: number; orientation: "portrait" | "landscape" }) => unknown;
    setPageMargins: (input: { target: Address } & PageMargins) => unknown;
    setHeaderFooterRef: (input: { target: Address; kind: "footer"; variant: keyof Refs; refId: string }) => unknown;
  };
  headerFooters: { parts: { create: (input: { kind: "footer"; sourceRefId?: string }) => { success: boolean; refId?: string }; list: (input: { kind: "footer" }) => { items: { refId: string; partPath: string }[] } } };
};
export type SectionSetup = { size: PageSize; margins: PageMargins; numbers: FooterNumbers };
export type SetupChange = { paper?: PageSize; landscape?: boolean; margins?: PageMargins; numbers?: PageNumbers | null };

// A paragraph carries the setup of the section it ends.
type Walk = { nodesBetween: (from: number, to: number, each: (node: { type: { name: string }; nodeSize: number; attrs: { paragraphProperties?: { sectPr?: unknown } } }, pos: number) => boolean | void) => void };
const sectionAt = (core: DocCore) => {
  const at = core.state.selection.from;
  let index = 0;
  (core.state.doc as unknown as Walk).nodesBetween(0, at, (node, pos) => {
    if (node.type.name === "paragraph" && node.attrs.paragraphProperties?.sectPr && pos + node.nodeSize <= at) index++;
  });
  return index;
};
// (The library takes a list without anything in it for a mistake.)
const footers = (core: DocCore) => new Map((!Object.keys(core.converter?.convertedXml ?? {}).some((name) => /^word\/footer/.test(name)) ? [] : core.doc.headerFooters.parts.list({ kind: "footer" }).items).map(({ refId, partPath }) => [refId, partPath]));
// Without a footer of its own a section shows the one before.
const footerOf = (sections: Section[], index: number, variant: keyof Refs) => {
  for (let i = index; i >= 0; i--) if (sections[i].footerRefs?.[variant]) return { refId: sections[i].footerRefs![variant]!, own: i === index };
  return null;
};
const partOf = (core: DocCore, paths: Map<string, string>, refId: string | undefined) => (refId ? core.converter?.convertedXml?.[paths.get(refId) ?? ""] : undefined);

export function readSetup(view: DocView): { sections: SectionSetup[]; current: number } {
  const core = view.core();
  const { items } = core.doc.sections.list();
  const paths = footers(core);
  return {
    sections: items.map(({ pageSetup, margins }, index) => ({
      size: { width: twips(pageSetup?.width ?? 8.5), height: twips(pageSetup?.height ?? 11) },
      margins: { top: twips(margins?.top ?? 1), right: twips(margins?.right ?? 1), bottom: twips(margins?.bottom ?? 1), left: twips(margins?.left ?? 1) },
      numbers: footerNumbers(partOf(core, paths, footerOf(items, index, "default")?.refId)),
    })),
    current: Math.min(sectionAt(core), items.length - 1),
  };
}

// `section`: only that one; null: all of them. `pattern`: "Seite # von ##".
export function changeSetup(view: DocView, change: SetupChange, section: number | null, pattern: string) {
  const core = view.core();
  const { shared } = view;
  if (!shared) return;
  const list = () => core.doc.sections.list().items;
  const count = list().length;
  const wanted = Array.from({ length: count }, (_, i) => i).filter((i) => section === null || i === section);
  // The text's own steps can be undone as they are.
  const set = (index: number, act: () => unknown) => void (index === count - 1 ? undoable(shared, core, act) : act());
  oneStep(core, () => {
    for (const index of wanted) {
      const { address: target, pageSetup } = list()[index];
      if (change.paper || change.landscape !== undefined) {
        const now = { width: twips(pageSetup?.width ?? 8.5), height: twips(pageSetup?.height ?? 11) };
        const size = turned(change.paper ?? now, change.landscape ?? now.width > now.height);
        set(index, () => core.doc.sections.setPageSetup({ target, width: size.width / TWIPS, height: size.height / TWIPS, orientation: size.width > size.height ? "landscape" : "portrait" }));
      }
      const { margins } = change;
      if (margins) set(index, () => core.doc.sections.setPageMargins({ target, top: margins.top / TWIPS, right: margins.right / TWIPS, bottom: margins.bottom / TWIPS, left: margins.left / TWIPS }));
    }
    const { numbers } = change;
    if (numbers === undefined) return;
    const write = (refId: string, data: (now: XmlNode) => XmlNode) => {
      const path = footers(core).get(refId);
      if (path) writePart(shared, core, path, data(core.converter?.convertedXml?.[path] ?? emptyFooter()));
    };
    const create = (index: number, variant: keyof Refs, sourceRefId?: string) => {
      const { refId } = core.doc.headerFooters.parts.create({ kind: "footer", ...(sourceRefId ? { sourceRefId } : {}) });
      if (refId) set(index, () => core.doc.sections.setHeaderFooterRef({ target: list()[index].address, kind: "footer", variant, refId }));
      return refId;
    };
    const even = !!list()[0].oddEvenHeadersFooters;
    for (const variant of even ? (["default", "even"] as const) : (["default"] as const)) {
      const done = new Set<string>();
      for (const index of wanted) {
        const sections = list();
        const found = footerOf(sections, index, variant);
        if (!found && !numbers) continue;
        let refId: string | undefined;
        if (section === null) refId = found?.refId ?? create(index, variant);
        else {
          // The next section showed the same footer and goes on doing so.
          if (index + 1 < count && !sections[index + 1].footerRefs?.[variant]) {
            if (found) set(index + 1, () => core.doc.sections.setHeaderFooterRef({ target: sections[index + 1].address, kind: "footer", variant, refId: found.refId }));
            else create(index + 1, variant);
          }
          const alone = found?.own && !list().some((other, i) => i !== index && other.footerRefs?.[variant] === found.refId);
          refId = alone ? found.refId : create(index, variant, found?.refId);
        }
        if (!refId || done.has(refId)) continue;
        done.add(refId);
        write(refId, (now) => withNumbers(now, numbers, pattern));
      }
    }
  });
}
