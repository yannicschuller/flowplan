"use client";
// The pages of a text document for the print dialog: the document as it is
// now, opened a second time out of sight. The one on the screen only has the
// pages in view, at some zoom, with the caret and the marks of changes.
import { printLeaves } from "../print-view";
import { openView } from "./view";
import type { DocView } from "./core";

const LONGEST_MS = 60_000;

export async function printDocx(docx: Blob, name: string): Promise<string> {
  const file = await docx.arrayBuffer();
  const host = document.createElement("div");
  host.className = "office-doc office-doc-print";
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  document.body.append(host);
  let view: DocView | null = null;
  try {
    view = await openView({ host, file, room: null, me: { name: "" }, color: "", readOnly: true, phone: false, label: "", printed: true });
    const pages = await settled(view.element);
    return printLeaves(
      name,
      pages.map((page) => ({ element: bare(page), width: parseFloat(page.style.width), height: parseFloat(page.style.height) })),
    );
  } finally {
    view?.destroy();
    host.remove();
  }
}
// The library says when it has laid out the pages, but not whether it will
// once more (fonts, page numbers): they count once nothing moves any more.
async function settled(root: HTMLElement): Promise<HTMLElement[]> {
  const end = Date.now() + LONGEST_MS;
  let last = "",
    since = 0;
  for (;;) {
    await new Promise((done) => setTimeout(done, 100));
    const pages = [...root.querySelectorAll<HTMLElement>(".superdoc-page")],
      now = pages.map((page) => page.childElementCount).join();
    const loading = [...root.querySelectorAll("img")].some((img) => !img.complete);
    if (!pages.length || loading || now !== last) [last, since] = [now, Date.now()];
    else if (Date.now() - since > 500) return pages;
    if (Date.now() > end) {
      if (pages.length) return pages;
      throw new Error("print");
    }
  }
}
// Without the frame it has on the screen.
function bare(page: HTMLElement): HTMLElement {
  const copy = page.cloneNode(true) as HTMLElement;
  copy.style.setProperty("border-color", "transparent");
  copy.style.setProperty("box-shadow", "none");
  copy.style.setProperty("margin", "0");
  copy.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  return copy;
}
