"use client";
// Where the file viewers of the root layout (PDF, spreadsheet, office, HTML,
// 3D, 2D) are drawn: in the dialog that is open – a record in the centre, any
// record on a phone – else in <body>. A modal dialog turns pointer events off
// on <body>, stops scrolling outside itself and keeps the focus: beside it a
// viewer took no clicks, did not scroll, and Escape closed the record below.
// In it the viewer is a layer of the dialog (components/layer-host.ts), as
// images are (components/expand-viewer.tsx).
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { markFocus, returnFocus } from "./dialog-focus";
import { openModal } from "./layer-host";

export function ViewerLayer({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!host) return setHost(openModal() ?? document.body);
    if (host === document.body) return;
    // A dialog that closes with the click that opened the viewer (the versions
    // of a file, a menu's sheet) does not take it along.
    const watch = new MutationObserver(() => {
      if (!host.isConnected || host.dataset.state !== "open") setHost(openModal() ?? document.body);
    });
    watch.observe(host, { attributes: true, attributeFilter: ["data-state"] });
    watch.observe(document.body, { childList: true });
    return () => watch.disconnect();
  }, [host]);
  // Back to the opener before the viewer leaves the document: the dialog
  // around it takes the focus itself when it finds it gone.
  useLayoutEffect(() => {
    const opener = markFocus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => returnFocus(opener, layer.current);
  }, []);
  if (!host) return null;
  return createPortal(
    // No box of its own; a drag in it is not one of the sheet around it.
    <div ref={layer} className="viewer-layer" data-layer="" data-sheet-no-drag="">
      {children}
    </div>,
    host,
  );
}
