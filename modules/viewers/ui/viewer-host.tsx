"use client";
// What the hosts of the file viewers share (HTML, spreadsheet, Office, 3D
// and drawings; the root layout mounts each once and each loads its dialog
// only when a file is opened). A viewer opens from anywhere through an
// event on window (openViewer), and a click on a link to such a file
// (documents, record attachments, the media library, read-only and
// published pages) opens it instead of downloading; in text being edited
// only with ⌘/Ctrl, and never a link marked as a download.
import { Suspense, type ReactNode } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useViewerEntry } from "@/modules/ui/ui/use-viewer-entry";
import { ViewerLoading } from "@/modules/ui/ui/viewer-state";
import { fileLink } from "@/modules/shared/file-url";

// `block`: the file's block in a document, whose data-title names the file;
// `data`: the link's own data attribute with the name (data-html, …);
// `kindOf`: what the viewer makes of a name, nothing when it cannot show it.
export type FileViewer<K> = { event: string; block: string; data: string; kindOf: (name: string) => K | null | undefined | false };
type OpenedFile<K> = { src: string; title: string; kind: K; n: number };

export function openViewer(event: string, src: string, title: string) {
  window.dispatchEvent(new CustomEvent(event, { detail: { src, title } }));
}

function hasClosest(target: EventTarget | null): target is EventTarget & Pick<Element, "closest"> {
  return !!target && "closest" in target;
}

// The file a click opens in this viewer; null lets the click go on.
export function clickedFile<K>(event: Pick<MouseEvent, "button" | "defaultPrevented" | "metaKey" | "ctrlKey" | "target">, viewer: FileViewer<K>) {
  if (event.button !== 0 || event.defaultPrevented) return null;
  if (!hasClosest(event.target)) return null;
  const link = event.target.closest?.<HTMLAnchorElement>("a[href]");
  if (!link || link.hasAttribute("download")) return null;
  const href = link.getAttribute("href") || "";
  if (!fileLink.test(href)) return null;
  const title = link.dataset[viewer.data] || link.closest<HTMLElement>(viewer.block)?.dataset.title || link.textContent?.trim() || "";
  if (!viewer.kindOf(title)) return null;
  if (link.closest("[contenteditable=true]") && !(event.metaKey || event.ctrlKey)) return null;
  return { src: href, title };
}

export function ViewerHost<K>({ viewer, children }: { viewer: FileViewer<K>; children: (file: OpenedFile<K>, close: () => void) => ReactNode }) {
  const [open, setOpen] = useViewerEntry<OpenedFile<K>>();
  useSubscription(() => {
    const click = (event: MouseEvent) => {
      const file = clickedFile(event, viewer);
      if (!file) return;
      event.preventDefault();
      openViewer(viewer.event, file.src, file.title);
    };
    let n = 0;
    const show = (event: Event & { detail?: { src: string; title: string } }) => {
      const detail = event.detail;
      const kind = viewer.kindOf(detail?.title || "");
      if (!detail || !fileLink.test(detail.src || "") || !kind) return;
      setOpen({ src: detail.src, title: detail.title, kind, n: ++n });
    };
    document.addEventListener("click", click, true);
    window.addEventListener(viewer.event, show);
    return () => {
      document.removeEventListener("click", click, true);
      window.removeEventListener(viewer.event, show);
    };
  }, [viewer, setOpen]);
  if (!open) return null;
  const close = () => setOpen(null);
  return <Suspense fallback={<ViewerLoading title={open.title} onClose={close} />}>{children(open, close)}</Suspense>;
}
