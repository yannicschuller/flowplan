"use client";
// Over the grid: where the others are, and what was cut.
import { useMemo, useRef } from "react";
import { z } from "zod";
import type { OfficePeer } from "@/modules/office/office-channel";
import type { JsonValue } from "@/modules/shared/json-value";
import { useSubscription } from "@/modules/ui/ui/effects";
import { cursorColor } from "@/modules/document-model/cursor-protocol";
import type { SheetView } from "./view";

const line = z.number().int().positive(),
  presence = z.object({ s: z.string(), a: z.tuple([line, line, line, line]) });
export const presenceOf = (data: JsonValue) => presence.safeParse(data).data ?? null;

export function Overlay({ view, peers }: { view: SheetView; peers: OfficePeer[] }) {
  const layer = useRef<HTMLDivElement>(null);
  const places = useMemo(() => new Map(peers.map((peer) => [peer.client, presenceOf(peer.data)])), [peers]);
  useSubscription(() => {
    const place = () => {
      const el = layer.current;
      if (!el) return;
      for (const box of el.children) {
        if (!(box instanceof HTMLElement)) continue;
        const where = box.dataset.client ? places.get(box.dataset.client) : view.cut;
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
    return view.follow(place);
  }, [view, places]);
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
