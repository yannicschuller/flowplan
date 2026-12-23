"use client";
// Where a display is chosen (present-dialog.tsx, send-display.tsx): a panel
// at the button it was asked for from; a sheet on phones, and a dialog where
// that button is not there (the presentation, a whiteboard).
import type { ReactNode } from "react";
import { AnchoredPanel } from "@/modules/ui/ui/anchored-panel";
import { Modal } from "@/modules/ui/ui/ui";
import { useMediaQuery } from "@/modules/ui/ui/use-media-query";
import "@/modules/displays/ui/present-remote.css";

export function DisplayPanel({ title, anchor, className = "", onClose, children }: { title: string; anchor: HTMLElement | null; className?: string; onClose: () => void; children: ReactNode }) {
  const phone = useMediaQuery("(max-width: 600px)", "immediate");
  const classes = `present-dialog ${className}`.trim();
  if (anchor && !phone)
    return (
      <AnchoredPanel open onClose={onClose} anchor={anchor} label={title} className={classes}>
        <h2 className="present-dialog-title">{title}</h2>
        {children}
      </AnchoredPanel>
    );
  return (
    <Modal open sheet onClose={onClose} title={title} className={classes}>
      {children}
    </Modal>
  );
}
