"use client";
// The spreadsheet viewer (#402), opened by openSheet() through
// SheetViewerHost (modules/viewers/ui/sheet-viewer.tsx) and loaded on first use.
// Read-only: the cells come as text from the preview route
// (modules/viewers/sheet-preview.ts) – the first 5,000 rows and 200 columns of one
// sheet – and are shown as React text. Sheet tabs, column letters and row
// numbers stay in view while scrolling; the filter and the sort by a column
// only change what is shown, never the file. Only the rows in view (and a
// margin) are rendered, so long sheets scroll smoothly. Column widths and
// the spacers' heights are set from script as CSS custom properties (no
// style attributes, proxy.ts).
//
// "As database" (#779): the shown sheet becomes a new database next to the
// file's page (POST …/sheet, modules/import-export/sheet-database.ts), which then opens; the
// file stays as it is. Offered only when the preview says the person may
// create a page there – never on published pages (their preview route
// does not say so).
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useDeferredValue, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Database, DownloadSimple, FileCsv, FileXls, Info, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { OfficeEditLink } from "@/modules/files/ui/office-edit-link";
import { useViewerDialog } from "@/modules/ui/ui/use-viewer-dialog";
import { sheetAsDatabase } from "@/modules/files/ui/sheet-as-database";
import { localeTag } from "@/modules/i18n/i18n";
import { columnName, filterRows, sheetKindOf, sheetPreviewUrl, sortRows, type SheetPreview } from "@/modules/files/sheet-files";
import { cn } from "@/modules/ui/cn";
import { ViewerBar, ViewerDialog, ViewerMessage, ViewerNote, ViewerProblem, ViewerStage, ViewerTool, previewProblem, type PreviewProblem } from "@/modules/ui/ui/viewer-parts";

type State = { status: "loading" } | { status: "ready"; data: SheetPreview } | { status: PreviewProblem };

// Must match the rows' height (h-7, CELL below).
const ROW = 28;
// Rows rendered above and below those in view.
const MARGIN = 30;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i;

// The grid: fixed layout, one height per row, no wrapping. Every cell, a
// header's or a row's; the column letters and the header row stay on top,
// the row numbers on the left (STICKY).
const CELL = "h-7 py-0 px-2 overflow-hidden border-r border-r-border border-b border-b-border text-left text-ellipsis whitespace-nowrap leading-6.75";
const STICKY = "position-sticky z-1 bg-surface text-secondary-text font-medium";
// A row number: in the header row also above the rows (z-3).
const NUMBER_CELL = "left-0 py-0 px-1.5 text-sm leading-6.75 text-right";
// The rows not rendered: spacers of the height of those above and below (--sheet-before, --sheet-after).
const SPACER = "h-0 p-0 border-0 border-none border-current text-foreground [tr:hover>&]:bg-hover";

// A column's width from its longest text among the first rows: 56–320 px.
function widths(rows: string[][], columns: number) {
  const out: number[] = [];
  out.length = columns;
  out.fill(0);
  for (let r = 0; r < Math.min(rows.length, 400); r++)
    for (let c = 0; c < Math.min(rows[r].length, columns); c++) out[c] = Math.max(out[c], Math.min(rows[r][c].length, 48));
  return out.map((chars) => Math.round(Math.min(320, Math.max(56, chars * 7.4 + 22))));
}

export default function SheetViewerDialog({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  const t = useT();
  const locale = localeTag(useLocale());
  const name = title || "CSV";
  const kind = sheetKindOf(name);
  const [sheet, setSheet] = useState(0);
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

  const loadPreview = useCallback(async (signal: AbortSignal): Promise<State> => {
    setState({ status: "loading" });
    const response = await fetch(sheetPreviewUrl(src, sheet), { credentials: "same-origin", signal });
    if (!response.ok) return { status: previewProblem(response.status) };
    const data: SheetPreview = await response.json();
    return { status: "ready", data };
  }, [src, sheet]);
  useAbortableTask(loadPreview, {
    onSuccess(next) {
      if (next.status === "ready") {
        setSheets(next.data.sheets);
        setSort(null);
        if (scroller.current) scroller.current.scrollTop = 0;
      }
      setState(next);
    },
    onError: () => setState({ status: "failed" }),
  });

  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.key !== "Escape") return;
    event.preventDefault();
    onClose();
  });

  const data = state.status === "ready" ? state.data : null;
  const rows = data?.rows ?? [];
  const columns = data?.columns ?? 0;
  const first = header && rows.length > 1 ? 1 : 0;
  // The rows shown, as indices into `rows`: filtered, then sorted.
  const order = (() => {
    const kept = filterRows(rows, deferred, first);
    return sort ? sortRows(rows, kept, sort.column, sort.descending) : kept;
  })();
  const colWidths = widths(rows, columns);

  // The rows in view: from the scroll position, the body's offset (the
  // sticky header rows above it) and the stage's height.
  const head = (first ? 2 : 1) * ROW;
  const start = Math.max(0, Math.floor((view.top - head) / ROW) - MARGIN);
  const end = Math.min(order.length, Math.ceil((view.top + view.height) / ROW) + MARGIN);
  useLayoutSync(() => {
    const el = table.current;
    if (!el) return;
    el.style.setProperty("--sheet-before", `${start * ROW}px`);
    el.style.setProperty("--sheet-after", `${Math.max(0, order.length - end) * ROW}px`);
    el.style.setProperty("--sheet-width", `${48 + colWidths.reduce((a, b) => a + b, 0)}px`);
  }, [start, end, order.length, colWidths]);
  useSubscription(() => {
    const el = scroller.current;
    if (!data || !el) return () => {};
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
  const previous = useRef({ deferred, sort });
  useLayoutSync(() => {
    const changed = previous.current.deferred !== deferred || previous.current.sort !== sort;
    previous.current = { deferred, sort };
    if (changed && scroller.current) scroller.current.scrollTop = 0;
  }, [deferred, sort]);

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
  const cell = (text: string | undefined, key: number) => (
    <td key={key} className={cn(CELL, "text-foreground [tr:hover>&]:bg-hover", text && NUMBER.test(text) && "text-right")} title={text && text.length > 24 ? text : undefined}>
      {text}
    </td>
  );
  const cells = (count: number, row: string[]) => Array.from({ length: count }, (_, c) => cell(row[c], c));

  return (
    // `sheet-viewer`, `sheet-viewer-filter`, `sheet-viewer-search`, `sheet-viewer-scroll`, `sheet-grid`,
    // `sheet-letters`, `sheet-head`, `sheet-number` and `sheet-spacer` stay as hooks for the tests, without styles.
    <ViewerDialog className="sheet-viewer" label={name} dialogRef={dialog}>
      <ViewerBar icon={kind === "csv" ? <FileCsv size={20} aria-hidden /> : <FileXls size={20} aria-hidden />} name={name} format={kind === "csv" ? "CSV" : kind === "numbers" ? "Numbers" : "XLSX"}>
        <OfficeEditLink src={src} name={name} className="viewer3d-tool is-labelled office-edit-tool" view />
        {data?.asDatabase && (
          <ViewerTool
            labelled
            disabled={making}
            aria-label={t("Als Datenbank", "As database")}
            title={t("Dieses Blatt als neue Datenbank neben der Seite erstellen – die Datei bleibt unverändert", "Create a new database from this sheet next to the page – the file stays unchanged")}
            onClick={asDatabase}
          >
            <Database size={18} aria-hidden />
            <span>{making ? t("Wird erstellt …", "Creating …") : t("Als Datenbank", "As database")}</span>
          </ViewerTool>
        )}
        {download}
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </ViewerBar>
      {/* There while a sheet loads too (#731): switching sheets does not
          take the tools away and move the table up and back. On a phone the
          filter takes a row of its own. */}
      {(data || state.status === "loading") && (
        <div className="flex flex-wrap items-center gap-y-2 gap-x-2.5 py-2 pr-3 pl-4 border-b border-b-border bg-surface max-sm:py-1.5 max-sm:px-2.5">
          <div className="sheet-viewer-filter flex grow-0 shrink basis-80 items-center gap-1.5 min-w-0 h-8.5 py-0 px-2.5 border border-border rounded-[0.5rem] bg-background text-secondary-text focus-within:border-primary focus-within:outline-2 focus-within:outline-ring-soft max-sm:grow max-sm:basis-full max-sm:order-0">
            <MagnifyingGlass size={16} aria-hidden />
            <input
              type="search"
              className="sheet-viewer-search flex-1 min-w-0 h-full p-0 border-0 border-none border-current rounded-none bg-transparent shadow-off text-foreground text-base outline-none"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Zeilen filtern …", "Filter rows …")}
              aria-label={t("Zeilen filtern", "Filter rows")}
            />
          </div>
          <ViewerTool className="max-sm:order-1" aria-pressed={header} onClick={() => setHeader((h) => !h)} title={t("Erste Zeile als Kopfzeile oben halten", "Keep the first row at the top as the header")}>
            {t("Kopfzeile", "Header row")}
          </ViewerTool>
          <span className="ml-auto text-secondary-text text-md tabular-nums whitespace-nowrap max-sm:order-2" role="status">
            {!data
              ? null
              : deferred.trim()
                ? t(`${number(order.length)} von ${number(rows.length - first)} Zeilen`, `${number(order.length)} of ${number(rows.length - first)} rows`)
                : t(`${number(rows.length - first)} Zeilen`, `${number(rows.length - first)} rows`)}
          </span>
        </div>
      )}
      {data?.truncated && (
        <ViewerNote>
          <Info size={16} aria-hidden />
          <span>
            {t(
              `Gezeigt werden höchstens die ersten ${number(data.limits.rows)} Zeilen und ${number(data.limits.columns)} Spalten – die ganze Tabelle bekommst du mit dem Download.`,
              `Showing at most the first ${number(data.limits.rows)} rows and ${number(data.limits.columns)} columns – download the file for all of it.`,
            )}
          </span>
        </ViewerNote>
      )}
      <ViewerStage plain>
        {data && (
          <div className="sheet-viewer-scroll absolute inset-0 overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2" ref={scroller} role="region" tabIndex={0} aria-label={t("Tabelle", "Spreadsheet")}>
            {columns === 0 ? (
              <ViewerMessage>{t("Dieses Blatt ist leer.", "This sheet is empty.")}</ViewerMessage>
            ) : (
              // Column widths (--w), the table's width and the spacers' heights are set from script.
              <table className="sheet-grid w-(--sheet-width,auto) border-separate border-spacing-0 table-fixed text-md tabular-nums max-sm:text-sm" ref={table} aria-rowcount={rows.length + 1} aria-colcount={columns + 1}>
                <colgroup>
                  <col className="w-12" />
                  {colWidths.map((w, c) => (
                    <col key={c} className="w-(--w,6rem)" ref={(el) => el?.style.setProperty("--w", `${w}px`)} />
                  ))}
                </colgroup>
                <thead>
                  <tr className="sheet-letters h-7">
                    <th className={cn(CELL, STICKY, "top-0 left-0 z-3 p-0 text-center")} aria-label={t("Zeile", "Row")} />
                    {colWidths.map((_, c) => {
                      const sorted = sort?.column === c ? (sort.descending ? "descending" : "ascending") : undefined;
                      return (
                        <th key={c} className={cn(CELL, STICKY, "top-0 z-2 p-0 text-center aria-[sort=ascending]:bg-blue-light aria-[sort=ascending]:text-accent-strong aria-[sort=descending]:bg-blue-light aria-[sort=descending]:text-accent-strong")} aria-sort={sorted ?? "none"}>
                          <button
                            type="button"
                            className="inline-flex items-center justify-center gap-0.75 w-full h-full py-0 px-1 bg-transparent text-sm cursor-pointer [&:hover]:bg-hover [&:hover]:text-foreground focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2"
                            onClick={() => cycleSort(c)}
                            title={t(`Nach Spalte ${columnName(c)} sortieren (nur die Ansicht)`, `Sort by column ${columnName(c)} (view only)`)}
                          >
                            {columnName(c)}
                            {sorted === "ascending" ? <ArrowUp size={11} weight="bold" aria-hidden /> : sorted === "descending" ? <ArrowDown size={11} weight="bold" aria-hidden /> : null}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                  {first === 1 && (
                    <tr className="sheet-head h-7">
                      <th className={cn(CELL, STICKY, NUMBER_CELL, "sheet-number top-7 z-3 border-b-border-strong")} scope="row">
                        1
                      </th>
                      {Array.from({ length: columns }, (_, c) => (
                        <th key={c} className={cn(CELL, STICKY, "top-7 z-2 text-foreground font-semibold border-b-border-strong")} scope="col" title={rows[0][c] && rows[0][c].length > 24 ? rows[0][c] : undefined}>
                          {rows[0][c]}
                        </th>
                      ))}
                    </tr>
                  )}
                </thead>
                <tbody>
                  <tr className="sheet-spacer h-auto" aria-hidden>
                    <td className={cn(CELL, SPACER, "h-(--sheet-before,0rem)")} colSpan={columns + 1} />
                  </tr>
                  {order.slice(start, end).map((index) => (
                    <tr key={index} className="h-7" aria-rowindex={index + 2}>
                      <th className={cn(CELL, STICKY, NUMBER_CELL, "sheet-number")} scope="row">
                        {index + 1}
                      </th>
                      {cells(columns, rows[index])}
                    </tr>
                  ))}
                  <tr className="sheet-spacer h-auto" aria-hidden>
                    <td className={cn(CELL, SPACER, "h-(--sheet-after,0rem)")} colSpan={columns + 1} />
                  </tr>
                </tbody>
              </table>
            )}
            {columns > 0 && !order.length && (
              <p className="position-sticky left-0 m-0 py-6 px-4 text-secondary-text text-base">
                {deferred.trim() ? t(`Keine Zeile enthält „${deferred.trim()}“.`, `No row contains “${deferred.trim()}”.`) : t("Keine weiteren Zeilen.", "No further rows.")}
              </p>
            )}
          </div>
        )}
        {state.status === "loading" && <ViewerMessage role="status">{t("Vorschau wird geladen …", "Loading preview …")}</ViewerMessage>}
        {state.status !== "loading" && state.status !== "ready" && (
          <ViewerProblem
            problem={state.status}
            text={state.status === "unreadable" ? t("Die Tabelle konnte nicht gelesen werden. Du kannst sie herunterladen.", "The spreadsheet could not be read. You can download it.") : undefined}
            src={src}
            name={name}
          />
        )}
      </ViewerStage>
      {/* Sheet tabs below, as in a spreadsheet. */}
      {sheets.length > 1 && (
        <div className="flex shrink-0 gap-0.5 py-0 px-2 border-t border-t-border bg-surface overflow-x-auto" role="tablist" aria-label={t("Tabellenblätter", "Sheets")}>
          {sheets.map((label, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              className="shrink-0 max-w-55 h-9 py-0 px-3.5 overflow-hidden rounded-control border-t-2 border-t-transparent bg-transparent text-secondary-text text-md text-ellipsis whitespace-nowrap cursor-pointer [&:hover:not([aria-selected=true])]:bg-hover [&:hover]:text-foreground aria-selected:border-t-primary aria-selected:bg-background aria-selected:text-foreground aria-selected:font-semibold focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2"
              aria-selected={i === sheet}
              onClick={() => setSheet(i)}
            >
              {label || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`)}
            </button>
          ))}
        </div>
      )}
    </ViewerDialog>
  );
}
