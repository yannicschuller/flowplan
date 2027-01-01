"use client";
// The picture viewer before its own code is there (components/
// image-viewer.tsx), in its shape: the page dimmed, the panel with the
// picture's name and a close button, so the first click on a picture shows
// at once that it opens. In the shell, as components/viewer-state.tsx is.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { useViewerDialog } from "./use-viewer-dialog";

// The modal dialog an element is in (not a popover inside it, nor this frame,
// which has the focus until the viewer takes its place).
export const modalOf = (el: Element | null | undefined) => el?.closest?.<HTMLElement>('[role="dialog"][aria-modal="true"]:not(.expand-viewer)') ?? null;

// Quiet, and only after a moment (app/expand-viewer.css).
export function PictureWait({ over }: { over?: boolean }) {
  const t = useT();
  return (
    <span className="expand-viewer-wait" role="status" aria-label={t("Wird geladen …", "Loading …")} data-over={over || undefined}>
      <span className="viewer-state-spinner" aria-hidden />
    </span>
  );
}

// `onShown`: the viewer that follows does not open a second time.
export function ExpandViewerLoading({ title, from, onClose, onShown }: { title: string; from?: Element | null; onClose: () => void; onShown: (shown: true) => void }) {
  const t = useT();
  const [host] = useState(() => modalOf(from ?? document.activeElement) ?? document.body);
  const dialog = useViewerDialog((event) => {
    if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    onClose();
  });
  useEffect(() => onShown(true), [onShown]);
  return createPortal(
    <div
      ref={dialog}
      className="image-viewer expand-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      aria-busy="true"
      data-layer=""
      tabIndex={-1}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="expand-viewer-panel">
        <div className="expand-viewer-bar">
          <span className="expand-viewer-title" title={title}>
            {title}
          </span>
          <button type="button" className="expand-viewer-button image-viewer-close" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="expand-viewer-stage" data-loading="">
          <PictureWait />
        </div>
      </div>
    </div>,
    host,
  );
}
