"use client";
// The spreadsheet viewer (#402), opened by openSheet() through
// SheetViewerHost (components/sheet-viewer.tsx) and loaded on first use.
// Read-only: the cells come as text from the preview route
// (lib/sheet-preview.ts) – the first 5,000 rows and 200 columns of one
// sheet – and are shown as React text. Sheet tabs, column letters and row
// numbers stay in view while scrolling; the filter and the sort by a column
// only change what is shown, never the file. Only the rows in view (and a
// margin) are rendered, so long sheets scroll smoothly. A column's right
// edge (in the row of letters) is dragged to another width, fits the content
// with a double-click and takes the arrow keys; the widths stay while the
// viewer is open. A click or Enter on a cell shows its whole text in a bar
// below the table, so long texts can be read and copied on phones too
// (#2084, lib/sheet-columns.ts). Column widths and
// the spacers' heights are set from script as CSS custom properties (no
// style attributes, proxy.ts).
//
// "As database" (#779): the shown sheet becomes a new database next to the
// file's page (POST …/sheet, lib/sheet-database.ts), which then opens; the
// file stays as it is. Offered only when the preview says the person may
// create a page there – never on published pages (their preview route
// does not say so).
import { useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Database, DownloadSimple, FileCsv, FileXls, Info, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { focusKeys, tabStop } from "./choice-keys";
import { OfficeEditLink } from "./office-edit-link";
import { useViewerDialog } from "./use-viewer-dialog";
import { sheetAsDatabase } from "./sheet-as-database";
import { localeTag } from "@/lib/i18n";
import { cellNumber } from "@/lib/cell-number";
import { columnName, filterRows, sheetKindOf, sheetPreviewUrl, sortRows, type SheetPreview } from "@/lib/sheet-files";
import { COLUMN_MAX, COLUMN_MIN, columnWidth, fitWidth, keyWidth, moveCell, startWidths } from "@/lib/sheet-columns";
import "@/app/viewer3d.css";
import "@/app/sheet-viewer.css";

type State = { status: "loading" } | { status: "ready"; data: SheetPreview } | { status: "large" | "missing" | "unreadable" | "failed" };

// Must match .sheet-grid's row height in app/sheet-viewer.css.
const ROW = 28;
// Rows rendered above and below those in view.
const MARGIN = 30;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i;

// A cell as the spreadsheet shows it: a number in its format.
const shownCell = (data: SheetPreview, row: number, column: number, locale: string) => {
  const text = data.rows[row]?.[column] ?? "";
  const mark = text ? data.cellFormats?.[row]?.[column] : 0;
  return mark ? cellNumber(text, data.formats?.[mark - 1] ?? "", locale) : text;
};

// The row numbers' column, as in app/sheet-viewer.css.
const NUMBERS = 48;
// A cell by the sheet's own row and column: it stays the same one while the
// rows are sorted or filtered.
type Cell = { row: number; column: number };
// The table's width: its columns, one of them maybe being dragged.
const setTableWidth = (el: HTMLElement, widths: number[], drag: { column: number; width: number } | null) =>
  el.style.setProperty("--sheet-width", `${NUMBERS + widths.reduce((sum, w, c) => sum + (drag?.column === c ? drag.width : w), 0)}px`);
const sameCell = (a: Cell | null, row: number, column: number) => a?.row === row && a.column === column;

export default function SheetViewerDialog({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  const t = useT();
  const locale = localeTag(useLocale());
  const name = title || "CSV";
  const kind = sheetKindOf(name);
  const [sheet, setSheet] = useState(0);
  const tabsId = useId();
  const [state, setState] = useState<State>({ status: "loading" });
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [header, setHeader] = useState(true);
  const [sort, setSort] = useState<{ column: number; descending: boolean } | null>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [sheets, setSheets] = useState<string[]>([]);
  const [making, setMaking] = useState(false);
  // The widths the reader gave, by sheet and column ("0:3").
  const [sized, setSized] = useState<Record<string, number>>({});
  const drag = useRef<{ column: number; from: number; start: number; width: number } | null>(null);
  // The cell the keyboard is on, and the one whose text the bar shows.
  const [cursor, setCursor] = useState<Cell | null>(null);
  const [picked, setPicked] = useState<Cell | null>(null);
  const focusCursor = useRef(false);
  const inGrid = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    fetch(sheetPreviewUrl(src, sheet), { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const s = response.status;
          return setState({ status: s === 413 ? "large" : s === 422 ? "unreadable" : [403, 404, 410, 415].includes(s) ? "missing" : "failed" });
        }
        const data = (await response.json()) as SheetPreview;
        setSheets(data.sheets);
        setSort(null);
        setCursor(null);
        setPicked(null);
        setState({ status: "ready", data });
        if (scroller.current) scroller.current.scrollTop = 0;
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "failed" });
      });
    return () => controller.abort();
  }, [src, sheet]);

  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.key !== "Escape") return;
    // Escape in a filled filter empties it first.
    const field = event.target as HTMLInputElement | null;
    if (field?.classList?.contains("sheet-viewer-search") && field.value) return;
    // And an open cell closes before the viewer.
    if (picked) return closeCell();
    onClose();
  });

  const data = state.status === "ready" ? state.data : null;
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const columns = data?.columns ?? 0;
  const first = header && rows.length > 1 ? 1 : 0;
  // The rows shown, as indices into `rows`: filtered, then sorted.
  const order = useMemo(() => {
    // Found by what is shown; sorted by the number itself.
    const shown = deferred.trim() && data?.formats ? rows.map((row, r) => row.map((_, c) => shownCell(data, r, c, locale))) : rows;
    const kept = filterRows(shown, deferred, first);
    return sort ? sortRows(rows, kept, sort.column, sort.descending) : kept;
  }, [rows, deferred, first, sort, data, locale]);
  const ownWidths = useMemo(
    () => startWidths(data?.formats ? rows.slice(0, 400).map((row, r) => row.map((_, c) => shownCell(data, r, c, locale))) : rows, columns),
    [rows, columns, data, locale],
  );
  const colWidths = useMemo(() => ownWidths.map((w, c) => sized[`${sheet}:${c}`] ?? w), [ownWidths, sized, sheet]);

  // The rows in view: from the scroll position, the body's offset (the
  // sticky header rows above it) and the stage's height.
  const head = (first ? 2 : 1) * ROW;
  const start = Math.max(0, Math.floor((view.top - head) / ROW) - MARGIN);
  const end = Math.min(order.length, Math.ceil((view.top + view.height) / ROW) + MARGIN);
  useLayoutEffect(() => {
    const el = table.current;
    if (!el) return;
    el.style.setProperty("--sheet-before", `${start * ROW}px`);
    el.style.setProperty("--sheet-after", `${Math.max(0, order.length - end) * ROW}px`);
    setTableWidth(el, colWidths, drag.current);
  }, [start, end, order.length, colWidths]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setView({ top: el.scrollTop, height: el.clientHeight }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", measure);
      resize.disconnect();
    };
  }, [data]);
  // Back to the top when the filter or the sort changes what is shown.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [deferred, sort]);

  // A width while the edge is dragged: set on the column itself, without
  // rendering the cells for every pixel.
  const showWidth = (width: number) => {
    const el = table.current;
    if (!el || !drag.current) return;
    drag.current.width = width;
    el.querySelectorAll<HTMLElement>("col")[drag.current.column + 1]?.style.setProperty("--w", `${width}px`);
    setTableWidth(el, colWidths, drag.current);
  };
  const setWidth = (column: number, width: number) => setSized((all) => ({ ...all, [`${sheet}:${column}`]: width }));
  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.width !== d.from) setWidth(d.column, d.width);
  };
  const fitColumn = (column: number) => {
    const el = table.current;
    const pen = document.createElement("canvas").getContext("2d");
    if (!el || !data || !pen) return;
    const style = getComputedStyle(el);
    // The header row is a little bolder.
    pen.font = `600 ${style.fontSize} ${style.fontFamily}`;
    setWidth(column, fitWidth(rows.map((_, r) => shownCell(data, r, column, locale)), (text) => pen.measureText(text).width));
  };

  // The rows a key moves through: the header row, then those shown.
  const rowAt = (place: number) => (first ? (place === 0 ? 0 : order[place - 1]) : order[place]);
  const placeOf = (row: number) => (first ? (row === 0 ? 0 : order.indexOf(row) + 1 || -1) : order.indexOf(row));
  const visible = order.slice(start, end);
  // One cell is in the tab order: the keyboard's, else the first in view.
  const stop: Cell =
    cursor && ((first && cursor.row === 0) || visible.includes(cursor.row))
      ? cursor
      : { row: first && view.top < ROW ? 0 : (order[Math.min(order.length - 1, Math.floor(view.top / ROW))] ?? 0), column: 0 };
  const cellElement = (cell: Cell) => table.current?.querySelector<HTMLElement>(`tr[data-row="${cell.row}"] > [data-column="${cell.column}"]`) ?? null;
  // Into view, clear of the letters, the header row and the row numbers.
  const reveal = (el: HTMLElement, headRow: boolean, sideways = true) => {
    const box = scroller.current;
    if (!box) return;
    const at = el.getBoundingClientRect();
    const room = box.getBoundingClientRect();
    const left = room.left + NUMBERS;
    const right = room.left + box.clientWidth;
    if (sideways) {
      if (at.left < left || at.width > right - left) box.scrollLeft += at.left - left;
      else if (at.right > right) box.scrollLeft += at.right - right;
    }
    if (headRow) return;
    const top = room.top + head;
    const bottom = room.top + box.clientHeight;
    if (at.top < top) box.scrollTop += at.top - top;
    else if (at.bottom > bottom) box.scrollTop += at.bottom - bottom;
  };
  // The keyboard's cell takes the focus; one far away is scrolled to first
  // and focused once it is rendered.
  useLayoutEffect(() => {
    if (focusCursor.current && cursor) {
      const el = cellElement(cursor);
      if (el) {
        focusCursor.current = false;
        el.focus({ preventScroll: true });
        reveal(el, first === 1 && cursor.row === 0);
      } else if (scroller.current) scroller.current.scrollTop = Math.max(0, (placeOf(cursor.row) - first) * ROW);
      return;
    }
    // The focused cell was scrolled out of the rendered rows: the focus stays
    // in the viewer, on the table.
    if (inGrid.current && document.activeElement === document.body) {
      inGrid.current = false;
      scroller.current?.focus({ preventScroll: true });
    }
  });
  // The bar takes its room from the table: the cell stays in view above it.
  useLayoutEffect(() => {
    const el = picked && cellElement(picked);
    if (el) reveal(el, first === 1 && picked.row === 0, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);
  function closeCell() {
    const back = picked && cellElement(picked);
    setPicked(null);
    (back || scroller.current)?.focus({ preventScroll: true });
  }
  const cellOf = (target: EventTarget): Cell | null => {
    const el = (target as HTMLElement).closest<HTMLElement>("[data-column]");
    const row = el?.closest<HTMLElement>("tr[data-row]")?.dataset.row;
    return el && row !== undefined ? { row: Number(row), column: Number(el.dataset.column) } : null;
  };
  const gridKey = (e: KeyboardEvent<HTMLTableElement>) => {
    const cell = cellOf(e.target);
    if (!cell || e.altKey || e.nativeEvent.isComposing) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setCursor(cell);
      setPicked(cell);
      return;
    }
    const page = Math.floor(((scroller.current?.clientHeight ?? 0) - head) / ROW) - 1;
    const place = placeOf(cell.row);
    const next = place < 0 ? null : moveCell({ row: place, column: cell.column }, e.key, { rows: order.length + first, columns, page, ctrl: e.ctrlKey || e.metaKey });
    if (!next) return;
    e.preventDefault();
    const to = { row: rowAt(next.row), column: next.column };
    focusCursor.current = true;
    setCursor(to);
    // With the bar open, it follows.
    if (picked) setPicked(to);
  };

  const number = (n: number) => n.toLocaleString(locale);
  const cycleSort = (column: number) =>
    setSort((s) => (!s || s.column !== column ? { column, descending: false } : !s.descending ? { column, descending: true } : null));
  // The shown sheet as a new database, then opened (#779).
  async function asDatabase() {
    setMaking(true);
    if (!(await sheetAsDatabase(src, t, { sheet, header }, onClose))) setMaking(false);
  }
  const download = (
    <a className="icon-button" href={src} download={name} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
      <DownloadSimple size={18} />
    </a>
  );
  const cells = (count: number, row: number) =>
    Array.from({ length: count }, (_, c) => {
      const raw = rows[row]?.[c];
      const text = data ? shownCell(data, row, c, locale) : raw;
      return (
        <td
          key={c}
          data-column={c}
          tabIndex={sameCell(stop, row, c) ? 0 : -1}
          aria-selected={sameCell(picked, row, c)}
          className={raw && NUMBER.test(raw) ? "is-number" : undefined}
          title={text && text.length > 24 ? text : undefined}
        >
          {text}
        </td>
      );
    });

  return (
    <div className="viewer3d sheet-viewer" role="dialog" aria-modal="true" aria-label={name} ref={dialog} tabIndex={-1}>
      <header className="viewer3d-bar">
        {kind === "csv" ? <FileCsv size={20} aria-hidden /> : <FileXls size={20} aria-hidden />}
        <strong title={name}>{name}</strong>
        <span className="viewer3d-format">{kind === "csv" ? "CSV" : kind === "numbers" ? "Numbers" : "XLSX"}</span>
        <span className="viewer3d-actions">
          <OfficeEditLink src={src} name={name} className="viewer3d-tool is-labelled office-edit-tool" view />
          {data?.asDatabase && (
            <button
              type="button"
              className="viewer3d-tool is-labelled sheet-viewer-database"
              disabled={making}
              aria-label={t("Als Datenbank", "As database")}
              title={t("Dieses Blatt als neue Datenbank neben der Seite erstellen – die Datei bleibt unverändert", "Create a new database from this sheet next to the page – the file stays unchanged")}
              onClick={() => void asDatabase()}
            >
              <Database size={18} aria-hidden />
              <span>{making ? t("Wird erstellt …", "Creating …") : t("Als Datenbank", "As database")}</span>
            </button>
          )}
          {download}
          <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
            <X size={18} />
          </button>
        </span>
      </header>
      {/* There while a sheet loads too (#731): switching sheets does not
          take the tools away and move the table up and back. */}
      {(data || state.status === "loading") && (
        <div className="sheet-viewer-tools">
          <div className="sheet-viewer-filter">
            <MagnifyingGlass size={16} aria-hidden />
            <input
              type="search"
              className="sheet-viewer-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && query) {
                  e.preventDefault();
                  e.stopPropagation();
                  setQuery("");
                }
              }}
              placeholder={t("Zeilen filtern …", "Filter rows …")}
              aria-label={t("Zeilen filtern", "Filter rows")}
            />
          </div>
          <button type="button" className="viewer3d-tool sheet-viewer-header" aria-pressed={header} onClick={() => setHeader((h) => !h)} title={t("Erste Zeile als Kopfzeile oben halten", "Keep the first row at the top as the header")}>
            {t("Kopfzeile", "Header row")}
          </button>
          <span className="sheet-viewer-count" role="status">
            {!data
              ? null
              : deferred.trim()
                ? t(`${number(order.length)} von ${number(rows.length - first)} Zeilen`, `${number(order.length)} of ${number(rows.length - first)} rows`)
                : rows.length - first === 1 ? t("1 Zeile", "1 row") : t(`${number(rows.length - first)} Zeilen`, `${number(rows.length - first)} rows`)}
          </span>
        </div>
      )}
      {data?.truncated && (
        <p className="viewer3d-note sheet-viewer-note">
          <Info size={16} aria-hidden />
          <span>
            {t(
              `Gezeigt werden höchstens die ersten ${number(data.limits.rows)} Zeilen und ${number(data.limits.columns)} Spalten – die ganze Tabelle bekommst du mit dem Download.`,
              `Showing at most the first ${number(data.limits.rows)} rows and ${number(data.limits.columns)} columns – download the file for all of it.`,
            )}
          </span>
        </p>
      )}
      <div className="viewer3d-stage sheet-viewer-stage" {...(sheets.length > 1 ? { role: "tabpanel", id: `${tabsId}-panel`, "aria-labelledby": `${tabsId}-${sheet}` } : {})}>
        {data && (
          <div className="sheet-viewer-scroll" ref={scroller} tabIndex={0} aria-label={t("Tabelle", "Spreadsheet")}>
            {columns === 0 ? (
              <p className="viewer3d-message">{t("Dieses Blatt ist leer.", "This sheet is empty.")}</p>
            ) : (
              <table
                className="sheet-grid"
                ref={table}
                role="grid"
                aria-readonly="true"
                aria-label={name}
                aria-rowcount={rows.length + 1}
                aria-colcount={columns + 1}
                onKeyDown={gridKey}
                onFocus={(e) => {
                  const cell = cellOf(e.target);
                  inGrid.current = !!cell;
                  if (cell && !sameCell(cursor, cell.row, cell.column)) setCursor(cell);
                }}
                onBlur={(e) => {
                  if (e.relatedTarget) inGrid.current = false;
                }}
                onClick={(e) => {
                  const cell = cellOf(e.target);
                  if (cell) setPicked(cell);
                }}
              >
                <colgroup>
                  <col className="sheet-col-number" />
                  {colWidths.map((w, c) => (
                    <col key={c} ref={(el) => el?.style.setProperty("--w", `${drag.current?.column === c ? drag.current.width : w}px`)} />
                  ))}
                </colgroup>
                <thead>
                  <tr className="sheet-letters">
                    <th className="sheet-corner">
                      <span className="sr-only">{t("Zeile", "Row")}</span>
                    </th>
                    {colWidths.map((width, c) => {
                      const sorted = sort?.column === c ? (sort.descending ? "descending" : "ascending") : undefined;
                      return (
                        <th key={c} aria-sort={sorted ?? "none"}>
                          <button
                            type="button"
                            onClick={() => cycleSort(c)}
                            title={t(`Nach Spalte ${columnName(c)} sortieren (nur die Ansicht)`, `Sort by column ${columnName(c)} (view only)`)}
                          >
                            {columnName(c)}
                            {sorted === "ascending" ? <ArrowUp size={11} weight="bold" aria-hidden /> : sorted === "descending" ? <ArrowDown size={11} weight="bold" aria-hidden /> : null}
                          </button>
                          <span
                            className="sheet-column-edge"
                            role="separator"
                            aria-orientation="vertical"
                            aria-label={t(`Spalte ${columnName(c)}: Breite`, `Column ${columnName(c)}: width`)}
                            title={t("Ziehen ändert die Breite, Doppelklick passt sie an den Inhalt an", "Drag to change the width, double-click to fit the content")}
                            aria-valuenow={width}
                            aria-valuemin={COLUMN_MIN}
                            aria-valuemax={COLUMN_MAX}
                            tabIndex={0}
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.preventDefault();
                              e.currentTarget.focus({ preventScroll: true });
                              e.currentTarget.setPointerCapture(e.pointerId);
                              drag.current = { column: c, from: width, start: e.clientX, width };
                            }}
                            onPointerMove={(e) => {
                              if (drag.current?.column === c) showWidth(columnWidth(drag.current.from + e.clientX - drag.current.start));
                            }}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                            onDoubleClick={() => fitColumn(c)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                return fitColumn(c);
                              }
                              const next = keyWidth(width, e.key, e.shiftKey);
                              if (next === null) return;
                              e.preventDefault();
                              setWidth(c, next);
                            }}
                          />
                        </th>
                      );
                    })}
                  </tr>
                  {first === 1 && (
                    <tr className="sheet-head" data-row={0}>
                      <th className="sheet-number" scope="row">
                        1
                      </th>
                      {Array.from({ length: columns }, (_, c) => {
                        const text = data ? shownCell(data, 0, c, locale) : "";
                        return (
                          <th
                            key={c}
                            scope="col"
                            data-column={c}
                            tabIndex={sameCell(stop, 0, c) ? 0 : -1}
                            aria-selected={sameCell(picked, 0, c)}
                            title={text.length > 24 ? text : undefined}
                          >
                            {text}
                          </th>
                        );
                      })}
                    </tr>
                  )}
                </thead>
                <tbody>
                  <tr className="sheet-spacer sheet-spacer-before" aria-hidden>
                    <td colSpan={columns + 1} />
                  </tr>
                  {visible.map((index) => (
                    <tr key={index} data-row={index} aria-rowindex={index + 2}>
                      <th className="sheet-number" scope="row">
                        {index + 1}
                      </th>
                      {cells(columns, index)}
                    </tr>
                  ))}
                  <tr className="sheet-spacer sheet-spacer-after" aria-hidden>
                    <td colSpan={columns + 1} />
                  </tr>
                </tbody>
              </table>
            )}
            {columns > 0 && !order.length && (
              <p className="sheet-viewer-empty">
                {deferred.trim() ? t(`Keine Zeile enthält „${deferred.trim()}“.`, `No row contains “${deferred.trim()}”.`) : t("Keine weiteren Zeilen.", "No further rows.")}
              </p>
            )}
          </div>
        )}
        {state.status === "loading" && (
          <p className="viewer3d-message" role="status">
            {t("Vorschau wird geladen …", "Loading preview …")}
          </p>
        )}
        {state.status !== "loading" && state.status !== "ready" && (
          <div className="viewer3d-message is-error viewer3d-problem" role="alert">
            <p>
              {state.status === "large"
                ? t("Die Datei ist zu groß für die Vorschau. Du kannst sie herunterladen.", "The file is too large for the preview. You can download it.")
                : state.status === "missing"
                  ? t("Diese Datei ist nicht (mehr) verfügbar.", "This file is not available (any more).")
                  : state.status === "unreadable"
                    ? t("Die Tabelle konnte nicht gelesen werden. Du kannst sie herunterladen.", "The spreadsheet could not be read. You can download it.")
                    : t("Die Vorschau konnte nicht geladen werden. Du kannst die Datei herunterladen.", "The preview could not be loaded. You can download the file.")}
            </p>
            {state.status !== "missing" && (
              <a className="button" href={src} download={name}>
                <DownloadSimple size={16} aria-hidden /> {t("Herunterladen", "Download")}
              </a>
            )}
          </div>
        )}
      </div>
      {data && picked && (
        <section className="sheet-cell" aria-label={t("Ausgewählte Zelle", "Selected cell")}>
          <strong>{`${columnName(picked.column)}${picked.row + 1}`}</strong>
          {/* Focusable: a long text scrolls with the keys. */}
          <p className="sheet-cell-text" tabIndex={0}>
            {shownCell(data, picked.row, picked.column, locale) || <span className="muted">{t("Leer", "Empty")}</span>}
          </p>
          <button type="button" className="icon-button" aria-label={t("Zelle schließen", "Close cell")} title={t("Zelle schließen", "Close cell")} onClick={closeCell}>
            <X size={16} aria-hidden />
          </button>
        </section>
      )}
      {sheets.length > 1 && (
        <div className="sheet-tabs" role="tablist" aria-label={t("Tabellenblätter", "Sheets||table")} onKeyDown={focusKeys}>
          {sheets.map((label, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              id={`${tabsId}-${i}`}
              className="sheet-tab"
              aria-selected={i === sheet}
              aria-controls={`${tabsId}-panel`}
              tabIndex={tabStop(i, sheet)}
              onClick={() => setSheet(i)}
            >
              {label || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
