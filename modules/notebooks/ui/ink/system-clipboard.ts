"use client";
// Copied ink on the system clipboard as well (best effort): a PNG of the
// selection, an SVG where the browser takes one, and the typed text as
// plain text – so it can be pasted into other apps. Flowplan itself pastes
// from its own clipboard (modules/notebooks/ink/clipboard.ts), which keeps the strokes.
// The write has to start inside the click or key press (Safari): the
// picture is handed over as a promise.
import type { InkItem } from "@/modules/shared/ink/model";
import { inkAreaPng, inkAreaSvg } from "./ink-image";

type ClipboardItemData = {
  "image/png": Promise<Blob>;
  "image/svg+xml"?: Promise<Blob>;
  "text/plain"?: Promise<Blob>;
};

export function writeSystemClipboard(items: InkItem[]) {
  try {
    const Ctor = globalThis.ClipboardItem;
    if (!Ctor || !navigator.clipboard?.write) return;
    const text = items.flatMap((i) => (i.type === "text" ? [i.text] : [])).join("\n");
    const data: ClipboardItemData = {
      "image/png": inkAreaPng(items, { target: 1200, background: "" }).then((png) => {
        if (!png) throw new Error("empty");
        return png.blob;
      }),
    };
    if (Ctor.supports?.("image/svg+xml")) {
      const area = inkAreaSvg(items);
      if (area) data["image/svg+xml"] = Promise.resolve(new Blob([area.svg], { type: "image/svg+xml" }));
    }
    if (text) data["text/plain"] = Promise.resolve(new Blob([text], { type: "text/plain" }));
    navigator.clipboard.write([new Ctor(data)]).catch(() => console.debug("System clipboard unavailable. Ink remains in the editor clipboard."));
  } catch {
    // Not allowed here (no focus, an older browser): the tab's clipboard still has it.
  }
}
