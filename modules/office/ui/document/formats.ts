// A text document in other formats. Markdown, HTML and text come from what
// the editor holds (modules/office/office-doc-text.ts); for the PDF the document opens a
// second time out of sight, with all its pages (print.ts).
import type { OfficeExport, OfficeFormats } from "../types";
import { exportDocx } from "./view";
import type { DocView, Notes } from "./core";

export function documentFormats(view: DocView): OfficeFormats {
  const source = () => {
    const core = view.core(),
      { storage, converter } = core,
      styles = new Map(converter?.linkedStyles?.map(({ id, definition }) => [id, { name: definition?.attrs?.name, outline: definition?.attrs?.outlineLevel }])),
      media = storage?.image?.media ?? {};
    const notes = (list: Notes | undefined) => Object.fromEntries((list ?? []).map(({ id, content }) => [String(id), content ?? []]));
    return {
      doc: core.getJSON(),
      style: (id: string) => styles.get(id),
      picture: (src: string) => (src.startsWith("data:image/") ? src : media[src]?.startsWith("data:image/") ? media[src] : undefined),
      footnotes: notes(converter?.footnotes),
      endnotes: notes(converter?.endnotes),
    };
  };
  const written =
    (extension: "md" | "html" | "txt", type: string) =>
    async (name: string): Promise<OfficeExport> => {
      // Before anything is waited for: the document as it is now.
      const from = source(),
        { docHtml, docMarkdown, docText } = await import("@/modules/office/office-doc-text");
      const text = extension === "md" ? docMarkdown(from) : extension === "html" ? docHtml(from, name) : docText(from);
      return { file: new Blob([text], { type: `${type};charset=utf-8` }), extension };
    };
  return {
    pdf: async (name) => {
      const file = exportDocx(view);
      return { print: await (await import("./print")).printDocx(await file, name) };
    },
    md: written("md", "text/markdown"),
    html: written("html", "text/html"),
    txt: written("txt", "text/plain"),
  };
}
