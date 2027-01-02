// The list of references under a document, in the editor
// (components/citation-views.ts) and on pages to read. Plain DOM, text only.
import { formatReference, type CslItem } from "@/lib/citations";
import { tr } from "@/lib/locale-tag";

// The references as list items; links only for http(s) addresses.
export function renderReferences(list: HTMLElement, items: CslItem[], empty: string) {
  if (!items.length) {
    const li = document.createElement("li");
    li.className = "bibliography-empty";
    li.textContent = empty;
    list.replaceChildren(li);
    return;
  }
  list.replaceChildren(
    ...items.map((item) => {
      const li = document.createElement("li");
      li.id = `ref-${item.id}`;
      for (const part of formatReference(item, tr)) {
        if (/^https?:\/\/\S+$/.test(part.text)) {
          const a = document.createElement("a");
          a.href = part.text;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = part.text;
          li.append(a);
        } else if (part.italic) {
          const em = document.createElement("em");
          em.textContent = part.text;
          li.append(em);
        } else li.append(document.createTextNode(part.text));
      }
      return li;
    }),
  );
}
export const emptyBibliography = () =>
  tr("Noch keine Zitate in diesem Dokument – mit /zitat einfügen.", "No citations in this document yet – insert them with /cite.");
