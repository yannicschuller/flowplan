"use client";
// Over the grid: where the others are, and what was cut.
import { useEffect, useRef } from "react";
import type { OfficePeer } from "@/modules/office/office-channel";
import { cursorColor } from "@/modules/document-model/cursor-protocol";
import type { Area } from "./refs";
import type { SheetView } from "./view";

export type Presence = { s: string; a: Area };
export const presenceOf = (data: unknown): Presence | null => {
  const { s, a } = (data ?? {}) as Partial<Presence>;
  return typeof s === "string" && Array.isArray(a) && a.length === 4 && a.every((n) => Number.isInteger(n) && n > 0) ? { s, a } : null;
};

export function Overlay({ view, peers }: { view: SheetView; peers: OfficePeer[] }) {
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const place = () => {
      const el = layer.current;
      if (!el) return;
      for (const box of el.children as HTMLCollectionOf<HTMLElement>) {
        const peer = peers.find((p) => p.client === box.dataset.client),
          where = box.dataset.client ? presenceOf(peer?.data) : view.cut;
        const at = where && where.s === view.sheet ? view.box(where.a) : null;
        box.hidden = !at;
        if (!at) continue;
        box.style.transform = `translate(${at.left}px, ${at.top}px)`;
        box.style.width = `${at.width}px`;
        box.style.height = `${at.height}px`;
        // No room above the first row.
        box.dataset.below = at.top < 46 ? "" : undefined;
        if (at.top >= 46) delete box.dataset.below;
      }
    };
    place();
    return view.onPlace(place);
  }, [view, peers]);
  return (
    <div className="sheet-overlay" ref={layer} aria-hidden>
      <div className="sheet-cut" hidden />
      {peers.map((peer) => (
        <div key={peer.client} className="sheet-peer" data-client={peer.client} ref={(el) => el?.style.setProperty("--peer", cursorColor(peer.user.id))} hidden>
          <span>{peer.user.name}</span>
        </div>
      ))}
    </div>
  );
}
