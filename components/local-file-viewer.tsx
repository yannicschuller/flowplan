"use client";
// A picture or PDF that only this browser can read, open in the app's
// viewers: a mail's attachment (#1985), a file of an encrypted folder
// (#1662). From its bytes, nothing is uploaded or fetched; what needs the
// server (annotations, versions, flashcards) is not offered for it. Part of
// the tree of whoever shows it, so it closes with the mail or folder and
// when they lock. The app's own host (PdfViewerHost) takes no such address.
import { lazy, Suspense, useCallback, useEffect, useRef, type MouseEvent } from "react";
import type { AttachmentView } from "@/lib/mail-app/attachment-view";
import { ImagesViewer } from "./image-viewer";
import { loadView } from "./load-view";
import { useViewerEntry } from "./use-viewer-entry";
import { ViewerLayer } from "./viewer-layer";
import { ViewerLoading } from "./viewer-state";

const PdfViewerDialog = lazy(() => loadView(() => import("./pdf-viewer-dialog"), { viewer: true }));

type Shown = { kind: AttachmentView["kind"]; mime: string; src: string; name: string; from: Element | null; release: () => void };

export function useLocalFileViewer() {
  const [shown, setShown] = useViewerEntry<Shown>();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  // The bytes are kept only while they are shown.
  useEffect(() => (shown ? () => shown.release() : undefined), [shown]);
  const show = useCallback(
    async (view: AttachmentView, name: string, bytes: Uint8Array, from: Element | null) => {
      if (!alive.current) return;
      const blob = new Blob([bytes as BlobPart], { type: view.mime });
      if (view.kind === "image") {
        const src = URL.createObjectURL(blob);
        return setShown({ ...view, src, name, from, release: () => URL.revokeObjectURL(src) });
      }
      const { holdPdf } = await import("./pdf-document");
      if (alive.current) setShown({ ...view, name, from, ...holdPdf(blob) });
    },
    [setShown],
  );
  const close = useCallback(() => setShown(null), [setShown]);
  const viewer = !shown ? null : shown.kind === "image" ? (
    <ImagesViewer images={[{ src: shown.src, alt: shown.name, mime: shown.mime }]} index={0} onClose={close} from={shown.from} />
  ) : (
    <ViewerLayer>
      {/* Clicks in the viewer are not the page's below (React's tree goes on through a portal). */}
      <div onClick={(event: MouseEvent) => event.stopPropagation()}>
        <Suspense fallback={<ViewerLoading title={shown.name} onClose={close} />}>
          <PdfViewerDialog key={shown.src} src={shown.src} title={shown.name} onClose={close} />
        </Suspense>
      </div>
    </ViewerLayer>
  );
  return { show, viewer };
}
