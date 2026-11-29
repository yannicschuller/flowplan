"use client";
// What a file viewer shows before its own code is there (#725): the
// viewers (PDF, office, spreadsheet, HTML, 3D, 2D) load on first use, and
// until their chunk has arrived – or when it cannot (offline, an older
// build) – the screen shows a frame of the viewer's shape with the file's
// name and a close button: a spinner while it loads, the "Try again" card
// (view-fallback.tsx) when it failed. Mounted by the hosts in the root
// layout, so this and its styles are in the shell, not in the viewers.
import type { ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { useViewerDialog } from "./use-viewer-dialog";
import "@/app/viewer-state.css";

export function ViewerFrame({ title, onClose, children }: { title?: string; onClose?: () => void; children: ReactNode }) {
  const t = useT();
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") onClose?.();
  });
  const name = title || t("Datei", "File");
  return (
    <div className="viewer-state" role="dialog" aria-modal="true" aria-label={name} ref={dialog} tabIndex={-1}>
      <header className="viewer-state-bar">
        <strong title={name}>{name}</strong>
        {onClose && (
          <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
            <X size={18} />
          </button>
        )}
      </header>
      <div className="viewer-state-body">{children}</div>
    </div>
  );
}

// The Suspense fallback of a viewer host.
export function ViewerLoading({ title, onClose }: { title?: string; onClose?: () => void }) {
  const t = useT();
  return (
    <ViewerFrame title={title} onClose={onClose}>
      <div className="viewer-state-loading" role="status">
        <span className="viewer-state-spinner" aria-hidden />
        <span>{t("Wird geladen …", "Loading …")}</span>
      </div>
    </ViewerFrame>
  );
}
