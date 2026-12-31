"use client";
// Flowplan's spreadsheet editor: IronCalc's grid and engine (MIT or
// Apache-2.0) with Flowplan's own tools around them. Every change is a small
// record (sheet/ops.ts) that goes through the server's order
// (sheet/session.ts), so several people can write at once; xlsx files are
// read and written here in the browser (sheet/read.ts, sheet/write.ts).
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { loadView } from "../load-view";
import { init, IronCalc, type IronCalcHandle } from "@ironcalc/workbook";
import "@ironcalc/workbook/style.css";
import "@/app/office-sheet.css";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Clipboard, ClipboardText, Copy, Eraser, EyeSlash, Eye, Info, Scissors, Snowflake, Trash, X } from "@phosphor-icons/react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import type { OfficePeer } from "@/lib/office-channel";
import { shownFocusable } from "../cell-popover";
import { useLocale, useT } from "../i18n";
import { MenuContent } from "../menu-sheet";
import { safeCollisionPadding } from "../safe-area";
import { showNotice } from "../ui";
import type { OfficeEditorProps } from "./types";
import { clear, freeze, frozen, hidden, hide, insert, remove, toggle } from "./sheet/actions";
import { LANGUAGES } from "./sheet/book";
import { CELLS, copyCells, pasteCells, type Clipping, type Pasted } from "./sheet/clipboard";
import { engine, openFile, packState, unpackState, writeFile, type Workbook } from "./sheet/file";
import { areaName, LAST_COLUMN, LAST_ROW } from "./sheet/ops";
import { Overlay } from "./sheet/overlay";
import type { Loss, Unseen } from "./sheet/read";
import type { Shown } from "./sheet/panel";
import { FindBar } from "./sheet/find-bar";
import { ListArrow } from "./sheet/list-arrow";
import { ListPanel } from "./sheet/list-panel";
import { RulesPanel } from "./sheet/rules-panel";
import { Session } from "./sheet/session";
import { placeName, Spoken } from "./sheet/spoken";
import { Tabs } from "./sheet/tabs";
import { gatherHandles } from "./sheet/handles";
import { notePen } from "./sheet/pen";
import { tellOverwritten } from "../replaced-draft";
import { sheetFormats } from "./sheet/formats";
import { Item, Line, menuHost, Toolbar, type Grid } from "./sheet/toolbar";
import { catchTyping, waiting } from "./sheet/typing";
import { columnsOnly, rowsOnly, SheetView } from "./sheet/view";

const DatabasePanel = lazy(() => loadView(() => import("./sheet/database-panel").then((m) => ({ default: m.DatabasePanel }))));
const Charts = lazy(() => loadView(() => import("./sheet/chart-layer").then((m) => ({ default: m.Charts }))));
const ChartPanel = lazy(() => loadView(() => import("./sheet/chart-panel").then((m) => ({ default: m.ChartPanel }))));

type Open = { view: SheetView; unseen: Unseen[] };
const LIBRARY: Record<string, string> = { en: "en-US", de: "de-DE", fr: "fr-FR", es: "es-ES", it: "it-IT" };

// The engine and the grid's few texts, once per page (app/ironcalc).
let loading: Promise<unknown> | null = null;
function loadEngine(): Promise<unknown> {
  loading ??= init({ module_or_path: "/ironcalc/wasm_bg.wasm" }).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

export default function SheetEditor(props: OfficeEditorProps) {
  const { opened, start, channel, readOnly, dark, me, register, ready, onLosses, onError } = props;
  const t = useT(),
    locale = useLocale(),
    language = LANGUAGES.includes(locale) ? locale : "en";
  const [open, setOpen] = useState<Open | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  const [peers, setPeers] = useState<OfficePeer[]>([]);
  const latest = useRef({ t, onError, onLosses, ready, register });
  useEffect(() => {
    latest.current = { t, onError, onLosses, ready, register };
  });
  // The screen shows what to do instead.
  if (failure) throw failure;

  useEffect(() => {
    let current = true,
      session: Session | null = null;
    const stops: (() => void)[] = [];
    void (async () => {
      try {
        const [book] = await Promise.all([loadEngine().then(() => ("state" in start ? unpackState(start.state) : openFile(new Uint8Array(start.file)))), document.fonts?.load('14px "Instrument Sans"').catch(() => null)]);
        if (!current) return;
        const { kept, unseen, losses } = book;
        const trouble = (error: unknown) => {
          console.error(error);
          latest.current.onError(latest.current.t("Diese Änderung hat nicht geklappt.", "This change did not work."));
        };
        session = new Session(engine, book.bytes, book.info, language, channel.seq, me.id + channel.client, (data) => channel.push(data));
        const view = new SheetView(session, language, trouble);
        const capture = (): Workbook => ({ ...session!.capture(), kept, unseen, losses }),
          copy = () => writeFile({ ...session!.now(), kept, unseen, losses });
        stops.push(
          channel.on("update", ({ seq, mine, data }) => {
            try {
              view.receive(seq, mine, data);
            } catch (error) {
              setFailure(error);
            }
          }),
          channel.on("peers", (list) => setPeers(list.filter((peer) => peer.client !== channel.client))),
        );
        latest.current.register({
          flush(all) {
            if (all) view.settle();
          },
          copy,
          capture() {
            const now = capture();
            return { state: packState(now), file: () => writeFile(now) };
          },
          formats: sheetFormats(view, copy),
        });
        if (losses.length) latest.current.onLosses(losses.map((loss) => lossName(loss, latest.current.t)));
        setOpen({ view, unseen });
        latest.current.ready();
      } catch (error) {
        if (current) setFailure(error);
      }
    })();
    return () => {
      current = false;
      latest.current.register(null);
      // The last changes come back first (office-screen.tsx, register), and
      // the grid may draw once more while it goes.
      const gone = session;
      void channel.settled().then(() => {
        stops.forEach((stop) => stop());
        setTimeout(() => gone?.free(), 1000);
      });
    };
    // One file, one session: the rest is read when it is needed.
  }, [start, channel, language, me.id]);

  return open ? <Editor key={language} {...open} peers={peers} file={opened.file.id} channel={channel} readOnly={readOnly} dark={dark} /> : null;
}
const lossName = (loss: Loss, t: ReturnType<typeof useT>) => (loss === "calculated" ? t("berechnete Datentabellen", "calculated data tables") : t("Schutz einzelner Formeln", "the protection of some formulas"));

function Editor({ view, unseen, peers, file, channel, readOnly, dark }: Open & { peers: OfficePeer[]; file: string; channel: OfficeEditorProps["channel"]; readOnly: boolean; dark: boolean }) {
  const t = useT();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const library = useRef<IronCalcHandle>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [noted, setNoted] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  // Open, and whether for replacing.
  const [finding, setFinding] = useState<"find" | "replace" | null>(null);
  const close = () => {
    setShown(null);
    const chart = view.chart && host?.closest(".sheet-body")?.querySelector<HTMLElement>(`[data-chart="${CSS.escape(view.chart)}"][tabindex]`);
    if (chart) chart.focus({ preventScroll: true });
    else grid.focus();
  };
  const show = (what: Shown) => {
    if (what !== "chart") return setShown(what);
    // Made from the cells that are chosen, then changed in its panel.
    void import("./sheet/chart-form").then(({ guess, newChart }) => {
      const from = guess(view);
      if (!from) return showNotice(t("Markiere zuerst Zellen mit Zahlen.", "Select cells with numbers first."));
      const { id, at, spec } = newChart(view, from);
      view.run([{ k: "chart", s: view.sheet, id, at, spec }]);
      view.pick(id);
      setShown("chart");
    });
  };
  const charted = useSyncExternalStore(
    view.subscribe,
    () => !!view.book.info.charts?.[view.sheet]?.length,
    () => false,
  );
  const last = useRef<Clipping | null>(null);
  view.readOnly = readOnly;
  view.offered = ({ strict, more }) => showNotice(more?.error || (strict === "stop" ? t("Diese Zelle nimmt nur Werte aus ihrer Liste.", "This cell only takes values from its list.") : t("Der Wert steht nicht in der Liste dieser Zelle.", "The value is not in the list of this cell.")));
  view.overwritten = tellOverwritten;
  view.dark = dark;

  const grid = useMemo<Grid>(() => {
    const root = () => host?.querySelector<HTMLElement>(".ic-workbook-container") ?? null;
    const writing = () => {
      const el = document.activeElement;
      return el instanceof HTMLTextAreaElement && host?.contains(el) && !waiting(el) ? el : null;
    };
    let begun: string | null = null;
    view.writing = () => !!writing();
    // Leaving the field is what the library takes over at; in a window that
    // has lost the focus itself the browser does not say so.
    view.settle = () => writing()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    return {
      settle: () => writing()?.blur(),
      focus() {
        const el = root();
        el?.focus({ preventScroll: true });
        const text = begun;
        begun = null;
        if (!el || text === null) return;
        // As if the person began with "=".
        el.dispatchEvent(new window.KeyboardEvent("keydown", { key: "=", bubbles: true, cancelable: true }));
        requestAnimationFrame(() => {
          const field = host?.querySelector<HTMLTextAreaElement>(".ic-worksheet-editor-wrapper textarea");
          if (!field) return;
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
          field.setSelectionRange(text.length, text.length);
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.focus({ preventScroll: true });
        });
      },
      write(text) {
        begun = text;
      },
    };
  }, [host, view]);

  useEffect(() => (host && !readOnly ? catchTyping(host) : undefined), [host, readOnly]);

  // The library's own fields (in the cell and in the bar above the grid) have
  // no name, and come anew with the sheet.
  useEffect(() => {
    if (!host) return;
    const name = t("Inhalt der Zelle", "Cell content");
    const label = () => {
      for (const field of host.querySelectorAll(".ic-editor-container textarea")) if (field.getAttribute("aria-label") !== name) field.setAttribute("aria-label", name);
      const root = host.querySelector(".ic-workbook-container");
      if (root && !root.hasAttribute("role")) {
        root.setAttribute("role", "application");
        root.setAttribute("aria-label", t("Tabelle", "Spreadsheet"));
      }
      // With a mouse the focus is in the field of the cell (typing.ts).
      for (const el of [root, host.querySelector(".ic-worksheet-editor-wrapper textarea")])
        if (el && !el.hasAttribute("aria-description")) el.setAttribute("aria-description", t("Escape, dann Tab verlässt die Tabelle.", "Escape, then Tab leaves the grid."));
    };
    const watch = new MutationObserver(label);
    watch.observe(host, { childList: true, subtree: true });
    label();
    return () => watch.disconnect();
  }, [host, t]);

  // The grid draws itself again after a key it knows, and this one does
  // nothing else (view.ts). Rendering it anew would throw away what is being
  // written in a cell.
  useEffect(() => {
    if (!host) return;
    library.current?.setLanguage(LIBRARY[view.language] ?? "en-US");
    view.redraw = () => {
      const root = host.querySelector(".ic-workbook-container");
      if (!root || view.still) return;
      gatherHandles(host);
      notePen(host);
      view.still = true;
      root.dispatchEvent(new window.KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }));
      view.still = false;
    };
    view.font = getComputedStyle(host).getPropertyValue("--palette-sheet-default-cell-font-family").trim() || "sans-serif";
    // Others moved the cell somebody writes in: its field goes along.
    const along = view.onPlace(() => {
      const field = host.querySelector<HTMLElement>(".ic-worksheet-editor-wrapper");
      if (!field) return;
      field.style.translate = "";
      const { r, c } = view.selection(),
        at = view.shifted && view.box([r, c, r, c]),
        area = at && host.querySelector(".ic-worksheet-wrapper")?.getBoundingClientRect();
      if (!at || !area) return;
      const now = field.getBoundingClientRect();
      field.style.translate = `${Math.round(area.left + at.left - now.left)}px ${Math.round(area.top + at.top - now.top)}px`;
    });
    const measure = () => {
      const area = host.querySelector(".ic-worksheet-wrapper");
      if (!area) return;
      view.size = { width: area.clientWidth, height: area.clientHeight };
      view.redraw();
      view.tell();
    };
    const watch = new ResizeObserver(measure);
    watch.observe(host);
    measure();
    grid.focus();
    return () => {
      watch.disconnect();
      along();
      view.redraw = () => {};
    };
  }, [host, view, grid]);
  useEffect(() => {
    view.redraw();
  }, [view, dark]);

  // Where this person is, for the others.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined,
      told = "";
    const tell = () => {
      timer = undefined;
      const { s, a } = view.selection(),
        now = JSON.stringify({ s, a });
      if (now === told) return;
      told = now;
      channel.setPresence({ s, a });
    };
    const soon = () => (timer ??= setTimeout(tell, 200));
    tell();
    const stop = view.subscribe(soon);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [view, channel]);

  // ---- Copying and pasting ----

  const inCell = (target: EventTarget) => (target instanceof HTMLTextAreaElement && !waiting(target)) || target instanceof HTMLInputElement;
  const copy = (event: ClipboardEvent, cut: boolean) => {
    if (inCell(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    const what = copyCells(view, file, cut && !readOnly);
    if (!what) return;
    last.current = what;
    event.clipboardData.setData("text/plain", what.text);
    event.clipboardData.setData("text/html", what.html);
    event.clipboardData.setData(CELLS, what.cells);
    view.place();
  };
  const paste = useCallback(
    (from: Pasted, values = false) => {
      if (readOnly) return;
      // Browsers that drop Flowplan's own kind: the same text is the same cells.
      const own = last.current;
      const get = (type: string) => from.get(type) || (type === CELLS && own && from.get("text/plain").replace(/\r\n/g, "\n") === own.text ? own.cells : "");
      const what = pasteCells(view, file, { get }, values);
      if (!what) return;
      view.run(what.ops);
      view.go(view.sheet, what.a);
    },
    [view, file, readOnly],
  );
  const command = (what: "copy" | "cut") => {
    grid.focus();
    document.execCommand(what);
  };
  const pasteFromMenu = async (values = false) => {
    grid.focus();
    const data = new Map<string, string>();
    try {
      for (const item of await navigator.clipboard.read()) for (const type of item.types) if (type.startsWith("text/")) data.set(type, await (await item.getType(type)).text());
    } catch {
      const text = await navigator.clipboard.readText().catch(() => null);
      if (text === null && !last.current) return;
      data.set("text/plain", text ?? last.current!.text);
    }
    paste({ get: (type) => data.get(type) ?? "" }, values);
  };

  // ---- Keys ----

  // Tab goes from cell to cell; after Escape it leaves the grid, also for who
  // only reads. The library's own fields come next in the page, so the focus
  // is placed: on the sheet tabs, or with Shift on the name of the cell.
  const escaped = useRef(false);
  const leave = (back: boolean) => {
    const editor = host?.closest<HTMLElement>(".sheet-editor");
    if (!host || !editor) return;
    const side = back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    const stops = shownFocusable(editor).filter((el) => el.tabIndex >= 0 && !host.contains(el) && host.compareDocumentPosition(el) & side);
    (back ? stops.at(-1) : stops[0])?.focus();
  };
  const keys = (event: KeyboardEvent) => {
    if (view.still || inCell(event.target)) return;
    const mod = event.ctrlKey || event.metaKey,
      key = event.key.toLowerCase();
    const mine = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const out = escaped.current && event.key === "Tab" && !mod && !event.altKey;
    if (!/^(Control|Shift|Alt|AltGraph|Meta|CapsLock)$/.test(event.key)) escaped.current = event.key === "Escape";
    if (out) {
      mine();
      leave(event.shiftKey);
    } else if (mod && !event.altKey && key === "a") {
      mine();
      // What there is; once more: everything.
      const { s, a } = view.selection(),
        [rows, columns] = view.book.size(s),
        used = areaName([1, 1, Math.max(1, rows), Math.max(1, columns)]);
      view.live.setSelectedCell(1, 1);
      view.live.setSelectedRange(1, 1, ...((areaName(a) === used || !rows ? [LAST_ROW, LAST_COLUMN] : [rows, Math.max(1, columns)]) as [number, number]));
      view.redraw();
      view.tell();
    } else if (event.key === "Escape" && view.cut) {
      view.cut = null;
      view.place();
    } else if (readOnly) return;
    else if (mod && !event.shiftKey && !event.altKey && key === "5") {
      mine();
      toggle(view, "strike");
    } else if (event.altKey && !mod && event.key === "ArrowDown") {
      if (view.openList()) mine();
    } else if (mod && event.shiftKey && key === "v") {
      mine();
      void pasteFromMenu(true);
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      mine();
      const { r, c } = view.selection(),
        box = view.box([r, c, r, c]),
        area = host?.querySelector(".ic-worksheet-wrapper")?.getBoundingClientRect();
      if (box && area) setMenu({ x: area.left + box.left + box.width / 2, y: area.top + box.top + box.height });
    }
  };

  const shortcuts = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if (view.still || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || (key !== "f" && (key !== "h" || readOnly || event.metaKey))) return;
    event.preventDefault();
    event.stopPropagation();
    grid.settle();
    setFinding(key === "h" ? "replace" : "find");
    host?.closest(".sheet-editor")?.querySelector<HTMLInputElement>(".sheet-find input")?.select();
  };
  const context = (event: MouseEvent) => {
    release();
    // In a field the browser's own menu, never the library's.
    if (inCell(event.target)) return event.stopPropagation();
    if (menuAt(event.target, event.clientX, event.clientY)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const menuAt = (target: EventTarget, x: number, y: number) => {
    const area = host?.querySelector(".ic-worksheet-wrapper")?.getBoundingClientRect();
    if (!area || inCell(target) || !(target as HTMLElement).closest(".ic-worksheet-wrapper")) return false;
    const { r, c } = view.cellAt(x - area.left, y - area.top),
      { a } = view.selection();
    if (!r && !c) return true;
    const inside = !r ? columnsOnly(a) && c >= a[1] && c <= a[3] : !c ? rowsOnly(a) && r >= a[0] && r <= a[2] : r >= a[0] && r <= a[2] && c >= a[1] && c <= a[3];
    if (!inside) {
      view.live.setSelectedCell(r || 1, c || 1);
      view.live.setSelectedRange(r || 1, c || 1, r || LAST_ROW, c || LAST_COLUMN);
      view.redraw();
      view.tell();
    }
    setMenu({ x, y });
    return true;
  };
  // Not every touch screen says when it is pressed long.
  const press = useRef<{ since: number; x: number; y: number } | null>(null);
  const release = () => {
    press.current = null;
  };
  const pressed = (event: PointerEvent) => {
    release();
    escaped.current = false;
    if (event.pointerType !== "touch" || !event.isPrimary) return;
    press.current = { x: event.clientX, y: event.clientY, since: event.timeStamp };
  };
  const lifted = (event: PointerEvent) => {
    const long = press.current && event.timeStamp - press.current.since > 500 ? press.current : null;
    release();
    // After the click that follows, which would close it again.
    if (long && host) setTimeout(() => menuAt(host.querySelector(".ic-worksheet-sheet-canvas") ?? host, long.x, long.y), 60);
  };
  // Within one cell nothing changes; the grid would draw itself all the same.
  const over = useRef("");
  const still = (event: PointerEvent) => {
    const area = event.buttons === 1 && !inCell(event.target) && host?.querySelector(".ic-worksheet-wrapper")?.getBoundingClientRect();
    if (!area) return void (over.current = "");
    const { r, c } = view.cellAt(event.clientX - area.left, event.clientY - area.top),
      { s, a } = view.selection(),
      now = r && c ? [s, r, c, ...a].join() : "";
    if (now && now === over.current) event.stopPropagation();
    over.current = now;
  };
  const dragged = (event: PointerEvent) => {
    still(event);
    if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 8) release();
  };

  const names: Record<Unseen, string> = {
    charts: t("Diagramme", "charts"),
    pictures: t("Bilder und Formen", "pictures and shapes"),
    comments: t("Kommentare", "comments"),
    pivots: t("Pivot-Tabellen", "pivot tables"),
    dropdowns: t("Auswahllisten", "dropdown lists"),
    sheets: t("Diagrammblätter", "chart sheets"),
    tables: t("Filter von Tabellen", "table filters"),
  };
  const component = useMemo(() => host && <IronCalc ref={library} model={view.model} rootContainer={host} canEdit={!readOnly} />, [host, view, readOnly]);
  return (
    <div className="sheet-editor" data-readonly={readOnly || undefined} onKeyDownCapture={shortcuts}>
      {/* While the focus is in here, the grid does not take it back: it
          spares elements of this class. */}
      {!readOnly && (
        <div className="ic-border-picker sheet-part">
          <Toolbar view={view} grid={grid} show={show} find={() => setFinding("find")} />
        </div>
      )}
      {unseen.length > 0 && !noted && (
        <div className="office-note sheet-note" role="note">
          <Info size={18} aria-hidden />
          <span>{t(`Hier nicht zu sehen: ${unseen.map((one) => names[one]).join(", ")}. In der Datei bleiben sie erhalten.`, `Not shown here: ${unseen.map((one) => names[one]).join(", ")}. They stay in the file.`)}</span>
          <button type="button" className="icon-button" onClick={() => setNoted(true)} aria-label={t("Hinweis schließen", "Close this note")}>
            <X size={16} />
          </button>
        </div>
      )}
      {finding && (
        <div className="ic-border-picker sheet-part">
          <FindBar
            view={view}
            replace={finding === "replace"}
            readOnly={readOnly}
            close={() => {
              setFinding(null);
              grid.focus();
            }}
          />
        </div>
      )}
      <div className="sheet-work">
        <div className="sheet-body">
          <div className="ic-border-picker sheet-part">
            <NameBox view={view} grid={grid} />
          </div>
          <div
            className="sheet-grid"
            ref={setHost}
            onCopyCapture={(event) => copy(event, false)}
            onCutCapture={(event) => copy(event, true)}
            onPasteCapture={(event) => {
              if (inCell(event.target)) return;
              event.preventDefault();
              event.stopPropagation();
              paste({ get: (type) => event.clipboardData.getData(type) });
            }}
            onKeyDownCapture={keys}
            onContextMenuCapture={context}
            onPointerDownCapture={pressed}
            onPointerMoveCapture={dragged}
            onPointerUpCapture={lifted}
            onPointerCancelCapture={release}
            onScrollCapture={release}
          >
            {/* It waits a moment while its language is set. */}
            <Suspense fallback={null}>{component}</Suspense>
          </div>
          {charted && (
            <div className="ic-border-picker sheet-part">
              <Suspense>
                <Charts view={view} readOnly={readOnly} editing={shown === "chart"} edit={() => setShown("chart")} leave={() => grid.focus()} />
              </Suspense>
            </div>
          )}
          <Overlay view={view} peers={peers} />
          <Spoken view={view} host={host} />
          {!readOnly && (
            <div className="ic-border-picker sheet-part">
              <ListArrow view={view} grid={grid} />
            </div>
          )}
        </div>
        {shown && !readOnly && (
          <div className="ic-border-picker sheet-part">
            {shown === "rules" && <RulesPanel view={view} close={close} />}
            {shown === "list" && <ListPanel view={view} close={close} />}
            {shown === "chart" && (
              <Suspense>
                <ChartPanel view={view} close={close} />
              </Suspense>
            )}
            {shown === "database" && (
              <Suspense>
                <DatabasePanel view={view} close={close} />
              </Suspense>
            )}
          </div>
        )}
      </div>
      <div className="ic-border-picker sheet-part">
        <Tabs view={view} grid={grid} readOnly={readOnly} />
      </div>
      {menu && (
        <Dropdown.Root key={`${menu.x}:${menu.y}`} open modal={false} onOpenChange={(isOpen) => !isOpen && setMenu(null)}>
          <Dropdown.Trigger asChild>
            <span className="context-anchor" ref={(el) => void (el && ((el.style.left = `${menu.x}px`), (el.style.top = `${menu.y}px`)))} aria-hidden="true" />
          </Dropdown.Trigger>
          <Dropdown.Portal container={menuHost()}>
            <MenuContent
              className="dropdown sheet-menu"
              align="start"
              sideOffset={2}
              collisionPadding={safeCollisionPadding()}
              aria-label={t("Zelle", "Cell")}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                grid.focus();
              }}
            >
              <CellMenu view={view} readOnly={readOnly} command={command} paste={pasteFromMenu} />
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
    </div>
  );
}

function CellMenu({ view, readOnly, command, paste }: { view: SheetView; readOnly: boolean; command: (what: "copy" | "cut") => void; paste: (values?: boolean) => Promise<void> }) {
  const t = useT();
  const { a, r, c } = view.selection(),
    [columns, rows] = [columnsOnly(a), rowsOnly(a)],
    n = a[2] - a[0] + 1,
    m = a[3] - a[1] + 1,
    ice = frozen(view),
    modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : t("Strg+", "Ctrl+");
  const later = (what: () => void) => () => setTimeout(what);
  if (readOnly)
    return (
      <Item icon={<Copy />} hint={`${modifier}C`} onSelect={later(() => command("copy"))}>
        {t("Kopieren", "Copy")}
      </Item>
    );
  return (
    <>
      <Item icon={<Scissors />} hint={`${modifier}X`} onSelect={later(() => command("cut"))}>
        {t("Ausschneiden", "Cut")}
      </Item>
      <Item icon={<Copy />} hint={`${modifier}C`} onSelect={later(() => command("copy"))}>
        {t("Kopieren", "Copy")}
      </Item>
      <Item icon={<Clipboard />} hint={`${modifier}V`} onSelect={() => void paste()}>
        {t("Einfügen", "Paste")}
      </Item>
      <Item icon={<ClipboardText />} onSelect={() => void paste(true)}>
        {t("Nur Werte einfügen", "Paste values only")}
      </Item>
      <Line />
      {!columns && (
        <>
          <Item icon={<ArrowUp />} onSelect={() => insert(view, "above")}>
            {n > 1 ? t(`${n} Zeilen darüber einfügen`, `Insert ${n} rows above`) : t("Zeile darüber einfügen", "Insert row above")}
          </Item>
          <Item icon={<ArrowDown />} onSelect={() => insert(view, "below")}>
            {n > 1 ? t(`${n} Zeilen darunter einfügen`, `Insert ${n} rows below`) : t("Zeile darunter einfügen", "Insert row below")}
          </Item>
        </>
      )}
      {!rows && (
        <>
          <Item icon={<ArrowLeft />} onSelect={() => insert(view, "left")}>
            {m > 1 ? t(`${m} Spalten links einfügen`, `Insert ${m} columns left`) : t("Spalte links einfügen", "Insert column left")}
          </Item>
          <Item icon={<ArrowRight />} onSelect={() => insert(view, "right")}>
            {m > 1 ? t(`${m} Spalten rechts einfügen`, `Insert ${m} columns right`) : t("Spalte rechts einfügen", "Insert column right")}
          </Item>
        </>
      )}
      {rows !== columns && (
        <>
          <Line />
          <Item icon={<EyeSlash />} onSelect={() => hide(view, rows ? "rows" : "columns", true)}>
            {rows ? t("Zeilen ausblenden", "Hide rows") : t("Spalten ausblenden", "Hide columns")}
          </Item>
          {hidden(view, rows ? "rows" : "columns") && (
            <Item icon={<Eye />} onSelect={() => hide(view, rows ? "rows" : "columns", false)}>
              {rows ? t("Zeilen einblenden", "Show rows") : t("Spalten einblenden", "Show columns")}
            </Item>
          )}
          <Item icon={<Snowflake />} onSelect={() => (rows ? freeze(view, a[2], ice.columns) : freeze(view, ice.rows, a[3]))}>
            {rows ? t(`Bis Zeile ${a[2]} fixieren`, `Freeze up to row ${a[2]}`) : t("Bis zu dieser Spalte fixieren", "Freeze up to this column")}
          </Item>
        </>
      )}
      {!rows && !columns && (r > 1 || c > 1) && (
        <Item icon={<Snowflake />} onSelect={() => freeze(view, r - 1, c - 1)}>
          {t("Alles darüber und links fixieren", "Freeze all above and left")}
        </Item>
      )}
      <Line />
      <Item icon={<Eraser />} hint={t("Entf", "Del")} onSelect={() => clear(view, "contents")}>
        {t("Inhalt löschen", "Clear contents")}
      </Item>
      {!columns && (
        <Item danger icon={<Trash />} onSelect={() => remove(view, "rows")}>
          {n > 1 ? t(`${n} Zeilen löschen`, `Delete ${n} rows`) : t("Zeile löschen", "Delete row")}
        </Item>
      )}
      {!rows && (
        <Item danger icon={<Trash />} onSelect={() => remove(view, "columns")}>
          {m > 1 ? t(`${m} Spalten löschen`, `Delete ${m} columns`) : t("Spalte löschen", "Delete column")}
        </Item>
      )}
    </>
  );
}

// Which cell it is; typing another one goes there.
function NameBox({ view, grid }: { view: SheetView; grid: Grid }) {
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const name = placeName(view);
  const [text, setText] = useState<string | null>(null),
    [wrong, setWrong] = useState(false);
  return (
    <input
      className="sheet-name"
      aria-label={t("Zelle, zu der es geht", "Cell to go to")}
      aria-invalid={wrong}
      title={t("Zelle, Bereich oder Name", "Cell, range or name")}
      value={text ?? name}
      spellCheck={false}
      autoCapitalize="characters"
      onFocus={(event) => {
        setText(name);
        const field = event.currentTarget;
        // Selecting takes the focus back when it is gone already.
        requestAnimationFrame(() => document.activeElement === field && field.select());
      }}
      onBlur={() => {
        setText(null);
        setWrong(false);
      }}
      onChange={(event) => {
        setText(event.target.value);
        setWrong(false);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") grid.focus();
        if (event.key !== "Enter") return;
        if (view.goTo(text ?? name)) grid.focus();
        else setWrong(true);
      }}
    />
  );
}
