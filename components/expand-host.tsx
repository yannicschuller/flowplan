"use client";
// Opens the viewer of a document's images and Mermaid diagrams (#1046):
// the Expand buttons (diagrams: lib/diagram-tools.ts; images in the
// editor: components/image-tools.tsx; in read-only documents, shared and
// published pages too: lib/expand-items.ts) ask for it through
// EXPAND_EVENT, and a double click on an image of a document in view mode
// opens it as well. Mounted once in the root layout, like the viewer of
// Files images (components/file-image-viewer.tsx); the viewer itself is
// loaded on first use.
import { useCallback, useEffect } from "react";
import { loadView } from "./view-fallback";
import { EXPAND_EVENT, expandableImage, isDocumentImage, resolveExpand, type ExpandOpen, type ExpandRequest } from "@/lib/expand-items";
import dynamic from "next/dynamic";
import { useViewerEntry } from "./use-viewer-entry";
// The viewer loads with the first image that opens: every page carries this
// host (app/layout.tsx), the sign-in page included.
const ExpandViewer = dynamic(() => loadView(() => import("./image-viewer").then((m) => ({ default: m.ExpandViewer })), { viewer: true }), { ssr: false });

export function ExpandHost() {
  const [open, setOpen] = useViewerEntry<ExpandOpen & { key: number }>();
  useEffect(() => {
    let count = 0;
    const show = (request: ExpandRequest) => {
      const found = resolveExpand(request);
      if (found) setOpen({ ...found, key: ++count });
    };
    const onRequest = (event: Event) => show((event as CustomEvent<ExpandRequest>).detail);
    // View mode only: in edit mode a double click marks the image up (#404).
    const onDoubleClick = (event: MouseEvent) => {
      const img = event.target as Element | null;
      if (!(img instanceof HTMLImageElement) || img.closest('[contenteditable="true"]')) return;
      if (!isDocumentImage(img) || !expandableImage(img)) return;
      event.preventDefault();
      // The focus goes back to the image's button when it has one.
      show({ from: img.closest(".expand-frame")?.querySelector(".expand-button") || img });
    };
    window.addEventListener(EXPAND_EVENT, onRequest);
    document.addEventListener("dblclick", onDoubleClick);
    return () => {
      window.removeEventListener(EXPAND_EVENT, onRequest);
      document.removeEventListener("dblclick", onDoubleClick);
    };
  }, [setOpen]);
  const close = useCallback(() => setOpen(null), [setOpen]);
  return open ? <ExpandViewer key={open.key} items={open.items} index={open.index} from={open.from} onClose={close} /> : null;
}
