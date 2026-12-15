"use client";
// The style bar's buttons for a table: rows and columns, header row and
// header column, and background colours of whole rows and columns (#455)
// from the board's fill palette or the colour wheel. The colour goes to the row or column of
// the cell last clicked or edited (modules/whiteboards/whiteboard-tables.ts).
import { ARRANGE_ANCHOR, ARRANGE_TABLE_MENU } from "./arrange-styles";
import { useState } from "react";
import { PaintBucket } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { fillColors, type WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { cellFill, setFill, tableOwnColors, tableShape } from "@/modules/whiteboards/whiteboard-tables";
import { fitBarMenu } from "./item-tools";
import { BoardColorPicker } from "./board-color-picker";

type Cell = { r: number; c: number };
type Target = `row:${number}` | `col:${number}`;
// The target per table, kept while the style bar comes and goes (it hides
// during every pointer gesture, a click on a cell included).
const targets = new Map<string, Target>();
// A reader with the state it depends on as arguments, so the compiled
// component rereads the map when a target was chosen or a cell edited.
const targetOf = (id: string, _chosen: number, _row: number | undefined): Target => targets.get(id) || "row:0";
let listening = false;
function listen() {
  if (listening || !globalThis.document) return;
  listening = true;
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target instanceof Element ? e.target.closest("[data-cell]") : null;
      const id = el?.closest("[data-item]")?.getAttribute("data-item");
      const [r] = (el?.getAttribute("data-cell") || "").split(":").map(Number);
      if (id && Number.isInteger(r)) targets.set(id, `row:${r}`);
    },
    true,
  );
}

export function TableTools({
  item,
  cell,
  set,
  resize,
}: {
  item: WhiteboardItem;
  // The cell being edited, if any.
  cell: Cell | null;
  set: (props: Partial<WhiteboardItem>) => void;
  resize: (rows: number, cols: number) => void;
}) {
  const t = useT();
  const { cells, cols } = tableShape(item);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState(0);
  listen();
  // The cell last edited or clicked picks the row (its column stays one
  // choice away).
  if (cell) targets.set(item.id, `row:${cell.r}`);
  const target = targetOf(item.id, chosen, cell?.r);
  const setTarget = (next: Target) => {
    targets.set(item.id, next);
    setChosen((n) => n + 1);
  };
  const [kind, at] = target.split(":");
  const index = Math.min(Number(at), (kind === "row" ? cells.length : cols) - 1);
  const current = kind === "row" ? cellFill({ rowFills: item.rowFills }, index, -1) : cellFill({ colFills: item.colFills }, -1, index);
  // A colour of the palette or the colour wheel (own colours stay as
  // chosen on the dark canvas, modules/whiteboards/whiteboard-own-colors.ts).
  const paint = (color: string) => {
    const rowFills = kind === "row" ? setFill(item.rowFills, index, color, cells.length) : item.rowFills;
    const colFills = kind === "col" ? setFill(item.colFills, index, color, cols) : item.colFills;
    set({ rowFills, colFills, ownColors: tableOwnColors(item, rowFills, colFills, fillColors) });
  };
  const rowName = (r: number) => (r === 0 && item.header !== false ? t("Kopfzeile", "Header row") : t(`Zeile ${r + 1}`, `Row ${r + 1}`));
  const colName = (c: number) => (c === 0 && item.headerCol ? t("Kopfspalte", "Header column") : t(`Spalte ${c + 1}`, `Column ${c + 1}`));
  return (
    <>
      <span className="wb-sep" />
      <button title={t("Zeile hinzufügen", "Add row")} onClick={() => resize(1, 0)}>
        {t("+ Zeile", "+ Row")}
      </button>
      <button title={t("Letzte Zeile entfernen", "Remove last row")} onClick={() => resize(-1, 0)}>
        {t("− Zeile", "− Row")}
      </button>
      <button title={t("Spalte hinzufügen", "Add column")} onClick={() => resize(0, 1)}>
        {t("+ Spalte", "+ Column")}
      </button>
      <button title={t("Letzte Spalte entfernen", "Remove last column")} onClick={() => resize(0, -1)}>
        {t("− Spalte", "− Column")}
      </button>
      <button className={item.header !== false ? "active" : ""} aria-pressed={item.header !== false} onClick={() => set({ header: item.header === false })}>
        {t("Kopfzeile", "Header row")}
      </button>
      <button className={item.headerCol ? "active" : ""} aria-pressed={!!item.headerCol} onClick={() => set({ headerCol: !item.headerCol })}>
        {t("Kopfspalte", "Header column")}
      </button>
      <span className={ARRANGE_ANCHOR}>
        <button
          aria-label={t("Farbe von Zeile oder Spalte", "Colour of row or column")}
          title={t("Zeilen und Spalten färben", "Colour rows and columns")}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <PaintBucket size={16} />
        </button>
        {open && (
          <span ref={fitBarMenu} className={ARRANGE_TABLE_MENU} role="dialog" aria-label={t("Tabellenfarben", "Table colours")}>
            <small>{t("Färben", "Colour")}</small>
            <Select aria-label={t("Zeile oder Spalte", "Row or column")} value={`${kind}:${index}`} onChange={(e) => {
              const [axis, position] = e.target.value.split(":");
              if (axis === "row" || axis === "col") setTarget(`${axis}:${Number(position)}`);
            }}>
              <optgroup label={t("Zeilen", "Rows")}>
                {cells.map((_, r) => (
                  <option key={`r${r}`} value={`row:${r}`}>
                    {rowName(r)}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("Spalten", "Columns")}>
                {Array.from({ length: cols }, (_, c) => (
                  <option key={`c${c}`} value={`col:${c}`}>
                    {colName(c)}
                  </option>
                ))}
              </optgroup>
            </Select>
            <span className="wb-table-swatches" role="radiogroup" aria-label={t("Hintergrundfarbe", "Background colour")}>
              {fillColors.map((c) => {
                const none = c === "transparent";
                const active = none ? !current : current === c.toLowerCase();
                return (
                  <button
                    key={c}
                    role="radio"
                    aria-checked={active}
                    className={`wb-swatch${active ? " active" : ""}${none ? " none" : ""}`}
                    style={{ background: c }}
                    aria-label={none ? t("Keine Farbe", "No colour") : t(`Hintergrund ${c}`, `Background ${c}`)}
                    onClick={() => paint(none ? "" : c)}
                  />
                );
              })}
              <BoardColorPicker inline label={t("Eigene Hintergrundfarbe", "Custom background colour")} value={current ?? undefined} presets={fillColors} onPick={(c) => paint(c)} />
            </span>
          </span>
        )}
      </span>
    </>
  );
}
