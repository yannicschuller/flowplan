"use client";
// The visible width of the box a table scrolls sideways in, on the table as
// --table-scroll-width (#718): the grouped table's group headers and its
// footer stay in view while it scrolls (position: sticky; left: 0 – as wide
// as what is visible, not the whole table, app/globals.css). A custom
// property set from script: the CSP allows no style attributes.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useState } from "react";

export function useTableScrollWidth() {
  const [table, setTable] = useState<HTMLTableElement | null>(null);
  useSubscription(() => {
    const scroller = table?.parentElement;
    if (!table || !scroller) return () => {};
    const update = () => table.style.setProperty("--table-scroll-width", `${scroller.clientWidth}px`);
    const sizes = new ResizeObserver(update);
    sizes.observe(scroller);
    update();
    return () => sizes.disconnect();
  }, [table]);
  return setTable;
}
