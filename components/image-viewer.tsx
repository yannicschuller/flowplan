"use client";
// The image alone over the page (components/image-tools.tsx, comment
// attachments #450, Files properties #928); Escape, the close button or a
// click beside it closes it.
//
// Opened from inside a modal dialog (a database record), it is rendered in
// that dialog, as menus are (components/layer-host.ts): in <body> it would
// take no clicks (the dialog turns pointer events off there) and Escape
// would close the record instead (#928). Marked as a layer of the dialog,
// Escape closes the viewer and the record stays; it takes the focus of a
// click on the image, so that holds after one too.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { useT } from "./i18n";

// The modal dialog an element is in (not a popover inside it).
export const modalOf = (el: Element | null | undefined) => el?.closest?.<HTMLElement>('[role="dialog"][aria-modal="true"]') ?? null;

export function ImageViewer({ image, onClose, from }: { image: { src: string; alt: string }; onClose: () => void; from?: Element | null }) {
  const t = useT();
  const close = useRef<HTMLButtonElement>(null);
  // Where it opened from: the element clicked, else the focus.
  const [host] = useState(() => modalOf(from ?? document.activeElement) ?? document.body);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      before?.focus?.({ preventScroll: true });
    };
  }, [onClose]);
  return createPortal(
    <div
      className="image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={image.alt || t("Bild", "Image")}
      data-layer=""
      tabIndex={-1}
      onClick={(e) => {
        // Not on to the record or row below in React's tree.
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image.src} alt={image.alt} />
      <button ref={close} type="button" className="image-viewer-close" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
        <X size={20} />
      </button>
    </div>,
    host,
  );
}
