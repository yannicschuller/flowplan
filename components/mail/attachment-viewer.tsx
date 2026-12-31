"use client";
// An attachment of a mail open in the app's viewers (#1985): pictures and
// PDFs (lib/mail-app/attachment-view.ts), from their bytes in this browser –
// nothing is uploaded or fetched. Part of the mail's own tree, so it closes
// with the mail and when the mail client locks.
import { lazy, Suspense, useCallback, useEffect, useRef, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { attachmentView, type AttachmentView } from "@/lib/mail-app/attachment-view";
import { ImagesViewer } from "../image-viewer";
import { loadView } from "../load-view";
import { useViewerEntry } from "../use-viewer-entry";
import { ViewerLoading } from "../viewer-state";

const PdfViewerDialog = lazy(() => loadView(() => import("../pdf-viewer-dialog"), { viewer: true }));

type Shown = { kind: AttachmentView["kind"]; src: string; name: string; from: Element | null; release: () => void };

export function useAttachmentViewer() {
  const [shown, setShown] = useViewerEntry<Shown>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  // The bytes are kept only while they are shown.
  useEffect(() => (shown ? () => shown.release() : undefined), [shown]);
  const show = useCallback(
    async (file: { mimeType?: string | null; filename?: string | null }, name: string, bytes: Uint8Array, from: Element | null) => {
      const view = attachmentView(file);
      if (!view || !alive.current) return;
      const blob = new Blob([bytes as BlobPart], { type: view.mime });
      if (view.kind === "image") {
        const src = URL.createObjectURL(blob);
        return setShown({ kind: "image", src, name, from, release: () => URL.revokeObjectURL(src) });
      }
      const { holdPdf } = await import("../pdf-viewer");
      if (alive.current) setShown({ kind: "pdf", name, from, ...holdPdf(blob) });
    },
    [setShown],
  );
  const close = useCallback(() => setShown(null), [setShown]);
  const viewer = !shown ? null : shown.kind === "image" ? (
    <ImagesViewer images={[{ src: shown.src, alt: shown.name }]} index={0} onClose={close} from={shown.from} />
  ) : (
    createPortal(
      // Clicks in the viewer are not the mail's (React's tree goes on through a portal).
      <div onClick={(event: MouseEvent) => event.stopPropagation()}>
        <Suspense fallback={<ViewerLoading title={shown.name} onClose={close} />}>
          <PdfViewerDialog key={shown.src} src={shown.src} title={shown.name} onClose={close} />
        </Suspense>
      </div>,
      document.body,
    )
  );
  return { show, viewer };
}
