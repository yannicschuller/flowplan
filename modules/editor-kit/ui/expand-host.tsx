"use client";
// Opens the viewer of a document's images and Mermaid diagrams (#1046):
// the Expand buttons (diagrams: modules/editor-kit/diagram-tools.ts; images in the
// editor: modules/documents/ui/image-tools.tsx; in read-only documents, shared and
// published pages too: modules/ui/expand-items.ts) ask for it through
// EXPAND_EVENT, and a double click on an image of a document in view mode
// opens it as well. Mounted once in the root layout, like the viewer of
// Files images (modules/databases/ui/file-image-viewer.tsx); the viewer itself is
// loaded on first use.
import { elementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { EXPAND_EVENT, expandableImage, isDocumentImage, resolveExpand, type ExpandOpen, type ExpandRequest } from "@/modules/ui/expand-items";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useViewerEntry } from "@/modules/ui/ui/use-viewer-entry";
// The viewer loads with the first image that opens: every page carries this
// host (app/layout.tsx), the sign-in page included.
const ExpandViewer = dynamic(() => import("./image-viewer").then((m) => ({ default: m.ExpandViewer })), { ssr: false });

export function ExpandHost() {
  const [open, setOpen] = useViewerEntry<ExpandOpen & { key: number }>();
  useSubscription(() => {
    let count = 0;
    const show = (request: ExpandRequest) => {
      const found = resolveExpand(request);
      if (found) {
        count += 1;
        setOpen({ ...found, key: count });
      }
    };
    const onRequest = (event: CustomEvent<ExpandRequest>) => show(event.detail);
    // View mode only: in edit mode a double click marks the image up (#404).
    const onDoubleClick = (event: MouseEvent) => {
      const img = elementOf(event.target);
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
  const close = () => setOpen(null);
  return open ? <ExpandViewer key={open.key} items={open.items} index={open.index} from={open.from} onClose={close} /> : null;
}

declare global {
  interface WindowEventMap {
    [EXPAND_EVENT]: CustomEvent<ExpandRequest>;
  }
}
