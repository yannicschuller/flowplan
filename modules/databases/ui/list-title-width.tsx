"use client";

// The width of the titles in a list view (#932, modules/databases/list-title-width.ts):
// the custom properties the rows are laid out with, and the handle on the
// titles' edge that changes it. No style attributes (strict CSP): both
// properties are set on the list through the CSSOM.
//
//   --list-title-width  the saved (or dragged) width; read by
//                       .record-list-sized in app/globals.css
//   --list-title-edge   where the titles end, for the handle (with
//                       data-title-edge on the list while there is one)
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { reportDatabaseError } from "./database-action";
import { useEffectEvent, useState, type RefObject } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import {
  LIST_TITLE_MAX,
  LIST_TITLE_MIN,
  clampListTitleWidth,
  listTitleStart,
  listTitleWidthAfterKey,
} from "@/modules/databases/list-title-width";

const TITLE = ".record-list-title";

// The right edge of the widest title, from the list's left edge; null
// without titles on screen.
function titleEdge(list: HTMLElement) {
  const left = list.getBoundingClientRect().left;
  let edge: number | null = null;
  for (const title of list.querySelectorAll<HTMLElement>(TITLE)) {
    const box = title.getBoundingClientRect();
    if (!box.width) continue;
    edge = Math.max(edge ?? 0, box.right - left);
  }
  return edge === null ? null : Math.round(edge);
}
// The width the titles have on screen (the widest one while automatic); 0
// without titles. Not clamped: the handle sits at this edge.
function shownWidth(list: HTMLElement) {
  let width = 0;
  for (const title of list.querySelectorAll<HTMLElement>(TITLE)) width = Math.max(width, title.getBoundingClientRect().width);
  return width;
}

// Sets the custom properties on the list as rows come and go, titles
// change and the list changes size.
export function useListTitleLayout(ref: RefObject<HTMLElement | null>, width: number | undefined, active: boolean) {
  const place = useEffectEvent(() => {
    const list = ref.current;
    if (!list || !active) return;
    const edge = titleEdge(list);
    if (edge === null) {
      list.style.removeProperty("--list-title-edge");
      list.removeAttribute("data-title-edge");
    } else {
      list.style.setProperty("--list-title-edge", `${edge}px`);
      list.setAttribute("data-title-edge", "");
    }
  });
  useLayoutSync(() => {
    const list = ref.current;
    if (!list || !active) return;
    if (width) list.style.setProperty("--list-title-width", `${width}px`);
    else list.style.removeProperty("--list-title-width");
    place();
  }, [ref, active, width]);
  useSubscription(() => {
    const list = ref.current;
    if (!list || !active) return () => {};
    const sizes = globalThis.ResizeObserver && new ResizeObserver(() => place());
    const rows = globalThis.MutationObserver && new MutationObserver(() => place());
    sizes?.observe(list);
    rows?.observe(list, { childList: true, characterData: true, subtree: true });
    return () => {
      sizes?.disconnect();
      rows?.disconnect();
    };
  }, [ref, active]);
}

// The handle on the titles' edge, over the whole list: drag it (mouse, pen
// or finger), or focus it and use the arrow keys; a double-click goes back
// to the automatic width. `onLive` gets the width while dragging (null when
// done), `onSave` the width to keep (undefined: automatic).
export function ListTitleResizer({
  listRef,
  width,
  onLive,
  onSave,
}: {
  listRef: RefObject<HTMLElement | null>;
  width: number | undefined;
  onLive: (width: number | null) => void;
  onSave: (width: number | undefined) => ReturnType<CommandRunner>;
}) {
  const t = useT();
  const [drag, setDrag] = useState<{ startX: number; startWidth: number; width: number } | null>(null);
  // From the width on screen, where the handle is (modules/databases/list-title-width.ts).
  const current = () => listTitleStart(listRef.current ? shownWidth(listRef.current) : 0, width);
  const end = () => {
    setDrag(null);
    onLive(null);
  };
  return (
    <span
      className={`list-title-resizer absolute top-[0] bottom-[0] left-(--list-title-edge) z-2 touch-none${drag ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={t("Breite des Titels", "Title width")}
      aria-valuenow={drag?.width ?? width ?? undefined}
      aria-valuemin={LIST_TITLE_MIN}
      aria-valuemax={LIST_TITLE_MAX}
      title={t("Ziehen, um die Breite des Titels zu ändern; Doppelklick: automatisch", "Drag to change the title width; double-click: automatic")}
      tabIndex={0}
      draggable={false}
      data-no-edge-swipe=""
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const startWidth = current();
        setDrag({ startX: e.clientX, startWidth, width: startWidth });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const next = clampListTitleWidth(drag.startWidth + e.clientX - drag.startX);
        if (next === drag.width) return;
        setDrag({ ...drag, width: next });
        onLive(next);
      }}
      onPointerUp={(e) => {
        if (!drag) return;
        const next = clampListTitleWidth(drag.startWidth + e.clientX - drag.startX);
        // A click without a move changes nothing.
        if (e.clientX !== drag.startX && next !== width) onSave(next).finally(end).catch(reportDatabaseError);
        else end();
      }}
      onPointerCancel={end}
      onDoubleClick={() => {
        if (width !== undefined) onSave(undefined).catch(reportDatabaseError);
      }}
      onKeyDown={(e) => {
        const next = listTitleWidthAfterKey(current(), e.key);
        if (next === null) return;
        e.preventDefault();
        if (next !== width) onSave(next).catch(reportDatabaseError);
      }}
    />
  );
}
