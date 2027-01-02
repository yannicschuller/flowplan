"use client";
// The pen's running stroke on the board (lib/whiteboard-pen-stroke.ts), drawn
// by itself once per frame: the board and its other elements stay as they are
// until the stroke is finished and in the document.
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type * as Y from "yjs";
import type { Point, WhiteboardItem } from "@/lib/whiteboard-model";
import { penStroke, type StrokeLook } from "@/lib/whiteboard-pen-stroke";
import { withOwnColors } from "@/lib/whiteboard-own-colors";
import { BoardColors, useBoardColors } from "./board-colors";
import { WhiteboardShape } from "./render";

export function createPen(board: { doc: Y.Doc; items: Y.Map<Y.Map<unknown>>; undo: Y.UndoManager; origin: unknown }) {
  const stroke = penStroke(board);
  // The running stroke last; before it finished ones the board does not show yet.
  let drafts: WhiteboardItem[] = [];
  let frame = 0;
  let show = (_drafts: WhiteboardItem[]) => {};
  const draw = () => {
    const draft = stroke.draft();
    if (!draft) return;
    drafts = [...drafts.filter((d) => d.id !== draft.id), draft];
    show(drafts);
  };
  return {
    start(point: Point, look: StrokeLook, pressure: number | null) {
      this.finish();
      stroke.start(point, look, pressure);
      draw();
    },
    add(point: Point, pressure: number) {
      stroke.add(point, pressure);
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
    },
    finish(instead?: () => void) {
      draw();
      stroke.finish(instead);
    },
    save: stroke.save,
    get running() {
      return stroke.running;
    },
    // The elements for the board's next picture: without the running stroke
    // as it was saved so far, and with the finished ones, whose drafts go in
    // the same update.
    shown(items: WhiteboardItem[]) {
      const id = stroke.running?.id;
      if (drafts.some((d) => d.id !== id)) show((drafts = drafts.filter((d) => d.id === id)));
      return id ? items.filter((i) => i.id !== id) : items;
    },
    watch(listener: typeof show) {
      show = listener;
      show(drafts);
      return () => {
        if (show === listener) show = () => {};
      };
    },
  };
}
export type Pen = ReturnType<typeof createPen>;

export function usePen(doc: Y.Doc, items: Y.Map<Y.Map<unknown>>, undo: Y.UndoManager, origin: unknown) {
  const pen = useMemo(() => createPen({ doc, items, undo, origin }), [doc, items, undo, origin]);
  // Before the board's own handlers, which send and keep what the document
  // has: a layout effect's end runs before the other effects', and capturing
  // listeners come first.
  useLayoutEffect(() => {
    const hidden = () => document.visibilityState === "hidden" && pen.save();
    window.addEventListener("beforeunload", pen.save, true);
    window.addEventListener("pagehide", pen.save, true);
    document.addEventListener("visibilitychange", hidden, true);
    return () => {
      window.removeEventListener("beforeunload", pen.save, true);
      window.removeEventListener("pagehide", pen.save, true);
      document.removeEventListener("visibilitychange", hidden, true);
      pen.save();
    };
  }, [pen]);
  return pen;
}

const NO_ITEMS = new Map<string, WhiteboardItem>();
export function PenDraft({ pen }: { pen: Pen }) {
  const [drafts, setDrafts] = useState<WhiteboardItem[]>([]);
  useEffect(() => pen.watch(setDrafts), [pen]);
  const colors = useBoardColors();
  return (
    <g data-ui data-pen-draft="" pointerEvents="none">
      {drafts.map((draft) => (
        <BoardColors key={draft.id} value={withOwnColors(colors, new Set(draft.ownColors))}>
          <WhiteboardShape item={draft} items={NO_ITEMS} pages={[]} />
        </BoardColors>
      ))}
    </g>
  );
}
