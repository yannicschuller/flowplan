"use client";
// The arrow beside a chosen cell with a dropdown list, and the list itself.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { CaretDown } from "@phosphor-icons/react";
import { useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { choices, listHere, type Choice } from "./lists";
import type { Op } from "./op";
import { Item } from "../tools";
import { Menu, type Grid } from "./menu";
import { OVER_CELLS } from "./overlay";
import type { SheetView } from "./view";

// More than this nobody reads through; typing finds them all the same.
const SHOWN = 500;

export function ListArrow({ view, grid }: { view: SheetView; grid: Grid }) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const list = listHere(view),
    // Files can hide the arrow.
    arrow = list && list.more?.showDropDown !== "1";
  return arrow ? <Arrow view={view} grid={grid} t={t} /> : null;
}
function Arrow({ view, grid, t }: { view: SheetView; grid: Grid; t: ReturnType<typeof useT> }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useSubscription(() => {
    const place = () => {
      const el = button.current;
      if (!el) return;
      const { r, c } = view.selection(),
        merged = view.live.getMergedCells(view.index).find((m) => m.row === r && m.column === c),
        box = view.box(merged ? [r, c, r + merged.height - 1, c + merged.width - 1] : [r, c, r, c]);
      el.hidden = !box;
      if (!box) return;
      // Beside the cell; without room there, on its right end.
      const wide = el.offsetWidth || 24,
        left = box.left + box.width + 3 + wide > view.size.width ? box.left + box.width - wide - 2 : box.left + box.width + 3;
      el.style.transform = `translate(${left}px, ${box.top + (box.height - (el.offsetHeight || 24)) / 2}px)`;
    };
    place();
    return view.follow(place);
  }, [view]);
  useSubscription(
    () =>
      view.opensList(() => {
        grid.settle();
        setOpen(true);
      }),
    [view, grid],
  );
  return (
    <div className={`z-2 ${OVER_CELLS}`}>
      <Menu
        grid={grid}
        open={open}
        onOpen={setOpen}
        label={t("Liste öffnen", "Open the list")}
        title={t("Auswahlliste", "Dropdown list")}
        width="content"
        align="end"
        trigger={
          <button
            type="button"
            ref={button}
            className="pointer-events-auto absolute top-0 left-0 size-5.5 scale-none rounded-(--radius-sm) border border-border bg-background p-0 text-secondary-text hover:bg-hover hover:text-foreground data-[state=open]:bg-blue-light data-[state=open]:text-primary tasks-field-touch:size-8 tasks-field-touch:after:absolute tasks-field-touch:after:-inset-1.75 tasks-field-touch:after:content-[''] [&[hidden]]:hidden"
            tabIndex={-1}
            aria-label={t("Liste öffnen", "Open the list")}
          >
            <CaretDown className="size-3" aria-hidden />
          </button>
        }
      >
        <Choices view={view} t={t} />
      </Menu>
    </div>
  );
}
function Choices({ view, t }: { view: SheetView; t: ReturnType<typeof useT> }) {
  const [{ all, now }] = useState(() => {
    const { r, c } = view.selection(),
      list = listHere(view);
    return { all: list ? choices(view, list, r, c) : [], now: view.live.getFormattedCellValue(view.index, r, c) };
  });
  const pick = ({ typed }: Choice) => {
    const { s, r, c } = view.selection();
    const op: Op = { k: "in", s, r, c, t: typed, l: view.language };
    view.run([op]);
  };
  return (
    <>
      {all.slice(0, SHOWN).map((one) => (
        <Item key={one.shown} checked={one.shown === now} onSelect={() => pick(one)}>
          {one.shown}
        </Item>
      ))}
      {!all.length && <Dropdown.Label className="menu-label">{t("Die Liste ist leer.", "The list is empty.")}</Dropdown.Label>}
      {all.length > SHOWN && <Dropdown.Label className="menu-label">{t(`Und ${all.length - SHOWN} weitere. Tippe den Wert in die Zelle.`, `And ${all.length - SHOWN} more. Type the value into the cell.`)}</Dropdown.Label>}
    </>
  );
}
