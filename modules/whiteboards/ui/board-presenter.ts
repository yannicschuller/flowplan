"use client";
// The presenter view for whiteboard presentations: the same second window
// as for documents (app/presenter, modules/documents/ui/presenter-view.tsx), fed over
// its BroadcastChannel. Each slide is the frame drawn as SVG (modules/whiteboards/
// whiteboard-svg.ts – escaped text only, no scripts), the notes are the
// frame's speaker notes as escaped paragraphs.
import { useEffectEvent, useRef } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { presenterChannel, type Deck, type PresenterMessage } from "@/modules/ui/ui/presenter-channel";
import { whiteboardSvg } from "@/modules/whiteboards/whiteboard-svg";
import { frameMembers } from "@/modules/whiteboards/whiteboard-frames";
import { connectorPoint, type WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { PageRef, RowCard } from "./render";

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function notesHtml(notes: string | undefined) {
  return (notes || "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
export function boardDeck(
  title: string,
  slides: WhiteboardItem[],
  items: WhiteboardItem[],
  pages: PageRef[],
  cards: Map<string, RowCard>,
  label: (de: string, en: string) => string,
): Deck {
  const byId = new Map(items.map((i) => [i.id, i]));
  return {
    title,
    slides: slides.map((frame) => {
      const members = frameMembers(frame, items, (end) => connectorPoint(end, byId));
      const svg = whiteboardSvg(
        items.filter((i) => members.has(i.id)),
        {
          image: (src) => src,
          page: (id) => {
            const page = pages.find((p) => p.id === id);
            return page ? { title: page.title, kind: page.kind || "document" } : null;
          },
          record: (_db, rowId) => {
            const card = cards.get(rowId);
            return card ? { title: card.title, database: card.database } : null;
          },
          label,
        },
        frame.text || "",
      );
      return { html: `<div class="wb-presenter-slide">${svg || ""}</div>`, notes: notesHtml(frame.notes) };
    }),
  };
}

// Hosts the channel while the board presents; returns how to open the view.
export function useBoardPresenter(options: {
  active: boolean;
  index: number;
  deck: () => Deck;
  onGo: (index: number) => void;
}) {
  const id = useRef("");
  const channel = useRef<BroadcastChannel | null>(null);
  const startedAt = useRef(0);
  const receive = useEffectEvent((bc: BroadcastChannel, message: PresenterMessage) => {
    if (message?.type === "hello")
      bc.postMessage({ type: "deck", deck: options.deck(), index: options.index, startedAt: startedAt.current } satisfies PresenterMessage);
    else if (message?.type === "go" && Number.isInteger(message.index)) options.onGo(message.index);
  });
  useSubscription(() => {
    if (options.active && globalThis.BroadcastChannel !== undefined) {
      id.current = crypto.randomUUID();
      startedAt.current = Date.now();
      channel.current = new BroadcastChannel(presenterChannel(id.current));
    }
    return () => {
      channel.current?.postMessage({ type: "end" } satisfies PresenterMessage);
      channel.current?.close();
      channel.current = null;
    };
  }, [options.active]);
  useSubscription(() => {
    const bc = channel.current;
    if (options.active && bc) {
      bc.onmessage = (event: MessageEvent<PresenterMessage>) => receive(bc, event.data);
      bc.postMessage({ type: "index", index: options.index } satisfies PresenterMessage);
    }
    return () => {
      if (bc) bc.onmessage = null;
    };
  }, [options.active, options.index]);
  return () => {
    if (!id.current) return;
    const url = `/presenter?deck=${encodeURIComponent(id.current)}`;
    const view = window.open(url, "flowplan-presenter", "popup,width=1100,height=720");
    if (!view) window.open(url, "_blank");
  };
}
