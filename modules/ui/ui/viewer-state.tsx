"use client";
// What a file viewer shows before its own code is there (#725): the
// viewers (PDF, office, spreadsheet, HTML, 3D, 2D) load on first use, and
// until their chunk has arrived – or when it cannot (offline, an older
// build) – the screen shows a frame of the viewer's shape with the file's
// name and a close button: a spinner while it loads, the "Try again" card
// (view-fallback.tsx) when it failed. Mounted by the hosts in the root
// layout, so this and its styles are in the shell, not in the viewers.
// Over the page like the viewers themselves, clear of the safe areas (the
// app's tokens, zero in the Android app). Tailwind (the fork, unit U1);
// `viewer-state` is kept as a hook for the tests, without styles.
import type { ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useViewerDialog } from "./use-viewer-dialog";

export function ViewerFrame({ title, onClose, children }: { title?: string; onClose?: () => void; children: ReactNode }) {
  const t = useT();
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") onClose?.();
  });
  const name = title || t("Datei", "File");
  return (
    <div
      className="viewer-state position-fixed inset-0 z-(--z-viewer) flex flex-col pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) bg-background text-foreground animate-fade-in focus:outline-none print:hidden"
      data-window-view=""
      role="dialog"
      aria-modal="true"
      aria-label={name}
      ref={dialog}
      tabIndex={-1}
    >
      <header data-window-bar="" className="flex items-center gap-2.5 min-h-[calc(3.25rem+var(--safe-top,0rem))] pt-[calc(0.375rem+var(--safe-top,0rem))] pr-3 pb-1.5 pl-4 border-b border-b-border bg-surface">
        <strong className="min-w-0 truncate text-base" title={name}>
          {name}
        </strong>
        {onClose && (
          <button type="button" className="icon-button ml-auto" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
            <X size={18} />
          </button>
        )}
      </header>
      {/* The "could not load" card (view-fallback.tsx ViewUnavailable) as a card of its own here. */}
      <div className="flex flex-1 min-h-0 items-center justify-center p-6 overflow-auto [&_.view-unavailable]:py-7 [&_.view-unavailable]:px-6 [&_.view-unavailable]:border [&_.view-unavailable]:border-border [&_.view-unavailable]:rounded-[0.75rem] [&_.view-unavailable]:bg-surface [&_.view-unavailable_svg]:text-secondary-text">
        {children}
      </div>
    </div>
  );
}

// The Suspense fallback of a viewer host.
export function ViewerLoading({ title, onClose }: { title?: string; onClose?: () => void }) {
  const t = useT();
  return (
    <ViewerFrame title={title} onClose={onClose}>
      {/* A quick load shows only the frame, no flash of the spinner. */}
      <div className="flex flex-col items-center gap-3 text-secondary-text text-base animate-fade-in-late" role="status">
        <span className="size-7 border-3 border-border border-t-primary rounded-full animate-spinner motion-reduce:animate-spinner-slow" aria-hidden />
        <span>{t("Wird geladen …", "Loading …")}</span>
      </div>
    </ViewerFrame>
  );
}
