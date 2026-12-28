"use client";
// Colours and table sizes in the menus of the office editors' toolbars.
import { useState, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";

/** The colour an element with bg-(--office-ink) shows. */
export const ink = (colour: string | null | undefined) => (el: HTMLElement | null) => el?.style.setProperty("--office-ink", colour || "transparent");

/** A tool's icon with the chosen colour as a line below it. */
export function Tinted({ colour, icon }: { colour: string | null | undefined; icon: ReactNode }) {
  return (
    <span
      ref={ink(colour)}
      data-none={!colour || undefined}
      className="relative inline-flex pb-0.75 after:absolute after:inset-x-0 after:-bottom-px after:h-0.75 after:rounded-full after:bg-(--office-ink) after:content-[''] data-none:after:bg-border [&>svg]:size-4"
    >
      {icon}
    </span>
  );
}

export type Colour = { colour: string; name: string };
/** `keep`: the menu stays open for more choices; `few`: larger ones, six in a row. */
export function Swatches({ label, colours, value, onPick, keep, few }: { label: string; colours: Colour[]; value?: string | null; onPick: (colour: string) => void; keep?: boolean; few?: boolean }) {
  return (
    <div role="group" aria-label={label} className={`display-grid gap-1.5 px-2 py-1.5 ${few ? "grid-cols-6" : "grid-cols-10"}`}>
      {colours.map(({ colour, name }) => (
        <Dropdown.Item
          asChild
          key={name + colour}
          aria-label={name}
          title={name}
          data-active={value?.toLowerCase() === colour.toLowerCase() || undefined}
          onSelect={(event) => {
            if (keep) event.preventDefault();
            onPick(colour);
          }}
        >
          <div
            ref={ink(colour)}
            className="aspect-square min-w-5.5 cursor-pointer rounded-(--radius-xs) border border-border-strong bg-(--office-ink) outline-none data-active:outline-2 data-active:outline-offset-1 data-active:outline-primary data-highlighted:outline-2 data-highlighted:outline-offset-1 data-highlighted:outline-primary"
          />
        </Dropdown.Item>
      ))}
    </div>
  );
}

const ROWS = 6,
  COLUMNS = 8;
/** A new table's size: the field under the pointer is its last cell. */
export function SizeGrid({ onPick }: { onPick: (rows: number, columns: number) => void }) {
  const t = useT();
  const [to, setTo] = useState({ rows: 0, columns: 0 });
  return (
    <>
      <div className="display-grid grid-cols-8 gap-1 p-2">
        {Array.from({ length: ROWS * COLUMNS }, (_, i) => ({ rows: Math.floor(i / COLUMNS) + 1, columns: (i % COLUMNS) + 1 })).map(({ rows, columns }) => (
          <Dropdown.Item
            asChild
            key={`${rows}.${columns}`}
            aria-label={t(`${rows} Zeilen, ${columns} Spalten`, `${rows} rows, ${columns} columns`)}
            data-on={(rows <= to.rows && columns <= to.columns) || undefined}
            onFocus={() => setTo({ rows, columns })}
            onPointerEnter={() => setTo({ rows, columns })}
            onSelect={() => onPick(rows, columns)}
          >
            <div className="size-5.5 cursor-pointer rounded-(--radius-xs) border border-border outline-none data-on:border-primary data-on:bg-blue-light pointer-coarse:size-9" />
          </Dropdown.Item>
        ))}
      </div>
      <p className="m-0 px-2 pb-2 text-sm text-secondary-text">{to.rows ? `${to.rows} × ${to.columns}` : t("Größe wählen", "Choose a size")}</p>
    </>
  );
}
