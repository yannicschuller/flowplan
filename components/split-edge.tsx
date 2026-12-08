"use client";
// The parts of the split view (#279, #910) the workspace needs before a
// split view shows: the drop zones at the right and bottom edges of the
// window while a page is dragged (the frames' sizes live in the tabs'
// layout since #993, lib/split-tree.ts). The frames themselves
// (components/split-pane.tsx) load on demand.
import { useState } from "react";
import { SquareSplitHorizontal, SquareSplitVertical } from "@phosphor-icons/react";
import { useT } from "./i18n";
import type { SplitDirection } from "@/lib/split-layout";

// While a page from the tree is dragged: the drop zones at the right edge
// (side by side) and, in a window high enough, the bottom edge (stacked).
export function PageEdgeDrop({ canStack, onDrop }: { canStack: boolean; onDrop: (id: string, direction: SplitDirection) => void }) {
  const t = useT();
  const [over, setOver] = useState<SplitDirection | null>(null);
  const zone = (direction: SplitDirection) => (
    <div
      key={direction}
      className={`split-dropzone${direction === "stacked" ? " bottom" : ""}${over === direction ? " over" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("application/x-flowplan-page")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(direction);
      }}
      onDragLeave={() => setOver((o) => (o === direction ? null : o))}
      onDrop={(e) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("application/x-flowplan-page");
        setOver(null);
        if (id) onDrop(id, direction);
      }}
    >
      {direction === "stacked" ? <SquareSplitVertical size={24} aria-hidden="true" /> : <SquareSplitHorizontal size={24} aria-hidden="true" />}
      <span>
        {direction === "stacked"
          ? t("Hier ablegen, um die Seite darunter zu öffnen", "Drop here to open the page below it")
          : t("Hier ablegen, um die Seite daneben zu öffnen", "Drop here to open the page beside it")}
      </span>
    </div>
  );
  return (
    <>
      {zone("side")}
      {canStack && zone("stacked")}
    </>
  );
}
