"use client";
// The grid is a picture to a screen reader: this says where the selection is
// and what the cell shows, while the grid has the focus.
import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { areaName } from "./ops";
import { count, type SheetView } from "./view";

// Longer texts are read in the bar above the grid.
const LONGEST = 300;

// What the name box shows: "B3", "B3:D7", "B:D", "2:5".
export function placeName(view: SheetView) {
  const { a, r, c } = view.selection();
  return merged(view) ? areaName([r, c, r, c]) : areaName(a).replace(/(\D)1:(\D+)1048576$/, "$1:$2").replace(/^A(\d+):XFD(\d+)$/, "$1:$2");
}
function merged(view: SheetView) {
  const { a } = view.selection();
  return view.live.getMergedCells(view.index).some((m) => m.row === a[0] && m.column === a[1] && m.row + m.height - 1 === a[2] && m.column + m.width - 1 === a[3]);
}
// "B3: 12,5", "B4: leer", an area by its name alone.
export function spokenPlace(view: SheetView, t: (de: string, en: string) => string) {
  const { a, r, c } = view.selection(),
    name = placeName(view);
  if (count(a) > 1 && !merged(view)) return name;
  const shown = view.live.getFormattedCellValue(view.index, r, c).trim();
  return `${name}: ${shown.length > LONGEST ? `${shown.slice(0, LONGEST)} …` : shown || t("leer", "empty")}`;
}

export function Spoken({ view, host }: { view: SheetView; host: HTMLElement | null }) {
  const t = useT();
  const [text, setText] = useState("");
  const sheet = useRef(view.selection().s);
  useEffect(() => {
    if (!host) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const say = () => {
      timer = undefined;
      if (!host.contains(document.activeElement) || view.writing()) return;
      const { s } = view.selection(),
        place = spokenPlace(view, t);
      const name = s !== sheet.current && view.book.sheets().find((one) => one.id === s)?.name;
      sheet.current = s;
      setText(name ? `${name}, ${place}` : place);
    };
    // Once the selection rests: a key held down passes many cells.
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(say, 120);
    };
    const stop = view.subscribe(soon);
    host.addEventListener("focusin", soon);
    return () => {
      stop();
      host.removeEventListener("focusin", soon);
      clearTimeout(timer);
    };
  }, [view, host, t]);
  return (
    <p className="sr-only" aria-live="polite">
      {text}
    </p>
  );
}
