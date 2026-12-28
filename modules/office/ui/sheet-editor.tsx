"use client";
// Flowplan's spreadsheet editor: IronCalc's grid and engine (MIT or
// Apache-2.0) with Flowplan's own tools around them. Every change is a small
// record (sheet/ops.ts) that goes through the server's order
// (sheet/session.ts), so several people can write at once; xlsx files are
// read and written here in the browser (sheet/read.ts, sheet/write.ts).
import { lazy, Suspense, useCallback, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { init, IronCalc, type IronCalcHandle } from "@ironcalc/workbook";
import "@ironcalc/workbook/style.css";
import "@/modules/office/ui/office-sheet.css";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Clipboard, ClipboardText, Copy, Eraser, EyeSlash, Eye, Info, Scissors, Snowflake, Trash, X } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import type { OfficePeer } from "@/modules/office/office-channel";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { showNotice } from "@/modules/ui/ui/ui";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { OfficeEditorProps } from "./types";
import { Note } from "./frame";
import { clear, freeze, frozen, hidden, hide, insert, remove, toggle } from "./sheet/actions";
import { LANGUAGES } from "./sheet/book";
import { CELLS, copyCells, pasteCells, type Clipping, type Pasted } from "./sheet/clipboard";
import { engine, openFile, packState, unpackState, writeFile, type Workbook } from "./sheet/file";
import { areaName, LAST_COLUMN, LAST_ROW } from "./sheet/refs";
import { Overlay } from "./sheet/overlay";
import type { Loss, Unseen } from "./sheet/read";
import type { Shown } from "./sheet/panel";
import { FindBar } from "./sheet/find-bar";
import { ListArrow } from "./sheet/list-arrow";
import { ListPanel } from "./sheet/list-panel";
import { RulesPanel } from "./sheet/rules-panel";
import { Session } from "./sheet/session";
import { Tabs } from "./sheet/tabs";
import { gatherHandles } from "./sheet/handles";
import { notePen } from "./sheet/pen";
import { sheetFormats } from "./sheet/formats";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import { menuHost } from "./menu-host";
import { placeAt, type Grid } from "./sheet/menu";
import { Toolbar } from "./sheet/toolbar";
import { Item, Line } from "./tools";
import { catchTyping, waiting } from "./sheet/typing";
import { columnsOnly, rowsOnly, SheetView } from "./sheet/view";

const DatabasePanel = lazy(() => import("./sheet/database-panel").then((m) => ({ default: m.DatabasePanel })));
const Charts = lazy(() => import("./sheet/chart-layer").then((m) => ({ default: m.Charts })));
const ChartPanel = lazy(() => import("./sheet/chart-panel").then((m) => ({ default: m.ChartPanel })));

type Open = { view: SheetView; unseen: Unseen[] };
const LIBRARY = new Map([
  ["en", "en-US"],
  ["de", "de-DE"],
  ["fr", "fr-FR"],
  ["es", "es-ES"],
  ["it", "it-IT"],
]);

// The engine and the grid's few texts, once per page (app/ironcalc).
type Loading = ReturnType<typeof init>;
let loading: Loading | null = null;
function loadEngine(): Loading {
  loading ??= init({ module_or_path: "/ironcalc/wasm_bg.wasm" }).catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}

type Told = {
  register: OfficeEditorProps["register"];
  lost: (losses: Loss[]) => void;
  opened: (open: Open) => void;
  peers: (peers: OfficePeer[]) => void;
  trouble: () => void;
  fail: (cause: unknown) => void;
};
// Opens the workbook for one person and keeps it in step with everybody
// else's; gives what ends that.
function openSession(start: OfficeEditorProps["start"], channel: OfficeEditorProps["channel"], language: string, me: string, tell: Told): () => void {
  let current = true,
    session: Session | null = null;
  const stops: (() => void)[] = [];
  const open = async () => {
    try {
      // The grid also draws without its font.
      const [book] = await Promise.all([loadEngine().then(() => ("state" in start ? unpackState(start.state) : openFile(new Uint8Array(start.file)))), Promise.allSettled([document.fonts?.load('14px "Instrument Sans"')])]);
      if (!current) return;
      const { kept, unseen, losses } = book;
      const trouble = (cause: unknown) => {
        console.error(cause);
        tell.trouble();
      };
      const own = new Session(engine, book.bytes, book.info, language, channel.seq, me + channel.client, (data) => channel.push(data));
      session = own;
      const view = new SheetView(own, language, trouble);
      const capture = (): Workbook => ({ ...own.capture(), kept, unseen, losses }),
        copy = () => writeFile({ ...own.now(), kept, unseen, losses });
      stops.push(
        channel.on("update", ({ seq, mine, data }) => {
          try {
            view.receive(seq, mine, data);
          } catch (error) {
            tell.fail(error);
          }
        }),
        channel.on("peers", (list) => tell.peers(list.filter((peer) => peer.client !== channel.client))),
      );
      tell.register({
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
      if (losses.length) tell.lost(losses);
      tell.opened({ view, unseen });
    } catch (error) {
      if (current) tell.fail(error);
    }
  };
  open().catch(console.error);
  return () => {
    current = false;
    tell.register(null);
    // The last changes come back first (office-screen.tsx, register), and
    // the grid may draw once more while it goes.
    const gone = session;
    channel
      .settled()
      .then(() => {
        stops.forEach((stop) => stop());
        setTimeout(() => gone?.free(), 1000);
      })
      .catch(console.error);
  };
}

export default function SheetEditor(props: OfficeEditorProps) {
  const { opened, start, channel, readOnly, dark, me, register, ready, onLosses, onError } = props;
  const t = useT(),
    locale = useLocale(),
    language = LANGUAGES.includes(locale) ? locale : "en";
  const [open, setOpen] = useState<Open | null>(null),
    [failure, setFailure] = useState<unknown>(null);
  const [peers, setPeers] = useState<OfficePeer[]>([]);
  const registers = useEffectEvent(register),
    shows = useEffectEvent(ready),
    troubles = useEffectEvent(() => onError(t("Diese Änderung hat nicht geklappt.", "This change did not work."))),
    loses = useEffectEvent((losses: Loss[]) => onLosses(losses.map((loss) => lossName(loss, t))));
  // The screen shows what to do instead.
  if (failure) throw failure;

  // One file, one session: the rest is read when it is needed.
  useSubscription(
    () =>
      openSession(start, channel, language, me.id, {
        register: (handle) => registers(handle),
        lost: (losses) => loses(losses),
        opened(next) {
          setOpen(next);
          shows();
        },
        peers: setPeers,
        trouble: () => troubles(),
        fail: setFailure,
      }),
    [start, channel, language, me.id],
  );

  return open ? <Editor key={language} {...open} peers={peers} file={opened.file.id} channel={channel} readOnly={readOnly} dark={dark} /> : null;
}
const lossName = (loss: Loss, t: ReturnType<typeof useT>) => (loss === "calculated" ? t("berechnete Datentabellen", "calculated data tables") : t("Schutz einzelner Formeln", "the protection of some formulas"));

// The grid for the tools around it: its focus and what is being written.
function gridOf(host: HTMLElement | null, writing: () => HTMLTextAreaElement | null): Grid {
  const root = () => host?.querySelector<HTMLElement>(".ic-workbook-container") ?? null;
  let begun: string | null = null;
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
}

function Editor({ view, unseen, peers, file, channel, readOnly, dark }: Open & { peers: OfficePeer[]; file: string; channel: OfficeEditorProps["channel"]; readOnly: boolean; dark: boolean }) {
  const t = useT();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const library = useRef<IronCalcHandle>(null);
  const writing = useCallback(() => {
    const el = document.activeElement;
    return el instanceof HTMLTextAreaElement && host?.contains(el) && !waiting(el) ? el : null;
  }, [host]);
  // Leaving the field is what the library takes over at; in a window that
  // has lost the focus itself the browser does not say so.
  useSubscription(
    () =>
      view.writes(
        () => !!writing(),
        () => writing()?.dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
      ),
    [view, writing],
  );
  const grid = useMemo(() => gridOf(host, writing), [host, writing]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [noted, setNoted] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  // Open, and whether for replacing.
  const [finding, setFinding] = useState<"find" | "replace" | null>(null);
  const close = () => {
    setShown(null);
    const chart = view.chart && host?.closest(".office-sheet-body")?.querySelector<HTMLElement>(`[data-chart="${CSS.escape(view.chart)}"][tabindex]`);
    if (chart) chart.focus({ preventScroll: true });
    else grid.focus();
  };
  const show = (what: Shown) => {
    if (what !== "chart") return setShown(what);
    // Made from the cells that are chosen, then changed in its panel.
    import("./sheet/chart-form").then(({ guess, newChart }) => {
      const from = guess(view);
      if (!from) return showNotice(t("Markiere zuerst Zellen mit Zahlen.", "Select cells with numbers first."));
      const { id, at, spec } = newChart(view, from);
      view.run([{ k: "chart", s: view.sheet, id, at, spec }]);
      view.pick(id);
      setShown("chart");
    }).catch(console.error);
  };
  const charted = useSyncExternalStore(
    view.subscribe,
    () => !!view.book.info.charts?.[view.sheet]?.length,
    () => false,
  );
  const last = useRef<Clipping | null>(null);
  view.adopt({
    readOnly,
    offered: ({ strict, more }) => showNotice(more?.error || (strict === "stop" ? t("Diese Zelle nimmt nur Werte aus ihrer Liste.", "This cell only takes values from its list.") : t("Der Wert steht nicht in der Liste dieser Zelle.", "The value is not in the list of this cell."))),
  });

  useSubscription(() => (host && !readOnly ? catchTyping(host) : () => {}), [host, readOnly]);

  // The grid draws itself again after a key it knows, and this one does
  // nothing else (view.ts). Rendering it anew would throw away what is being
  // written in a cell.
  useSubscription(() => {
    if (!host) return () => {};
    const undrawn = view.draws(dark, () => {
      const root = host.querySelector(".ic-workbook-container");
      if (!root || view.still) return;
      gatherHandles(host);
      notePen(host);
      view.quietly(() => root.dispatchEvent(new window.KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true })));
    });
    view.redraw();
    return undrawn;
  }, [host, view, dark]);
  useSubscription(() => {
    if (!host) return () => {};
    library.current?.setLanguage(LIBRARY.get(view.language) ?? "en-US");
    view.writtenIn(getComputedStyle(host).getPropertyValue("--palette-sheet-default-cell-font-family").trim() || "sans-serif");
    // Others moved the cell somebody writes in: its field goes along.
    const along = view.follow(() => {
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
      view.measured(area.clientWidth, area.clientHeight);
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
    };
  }, [host, view, grid]);

  // Where this person is, for the others.
  useSubscription(() => {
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
      // Not allowed either: what was copied here last.
      const [asked] = await Promise.allSettled([navigator.clipboard.readText()]);
      const text = asked.status === "fulfilled" ? asked.value : last.current?.text;
      if (text === undefined) return;
      data.set("text/plain", text);
    }
    paste({ get: (type) => data.get(type) ?? "" }, values);
  };

  // ---- Keys ----

  const keys = (event: KeyboardEvent) => {
    if (view.still || inCell(event.target)) return;
    const mod = event.ctrlKey || event.metaKey,
      key = event.key.toLowerCase();
    const mine = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (mod && !event.altKey && key === "a") {
      mine();
      // What there is; once more: everything.
      const { s, a } = view.selection(),
        [rows, columns] = view.book.size(s),
        used = areaName([1, 1, Math.max(1, rows), Math.max(1, columns)]),
        end: [number, number] = areaName(a) === used || !rows ? [LAST_ROW, LAST_COLUMN] : [rows, Math.max(1, columns)];
      view.live.setSelectedCell(1, 1);
      view.live.setSelectedRange(1, 1, ...end);
      view.redraw();
      view.tell();
    } else if (event.key === "Escape" && view.cut) {
      view.uncut();
      view.place();
    } else if (readOnly) return;
    else if (mod && !event.shiftKey && !event.altKey && key === "5") {
      mine();
      toggle(view, "strike");
    } else if (event.altKey && !mod && event.key === "ArrowDown") {
      if (view.openList()) mine();
    } else if (mod && event.shiftKey && key === "v") {
      mine();
      pasteFromMenu(true).catch(console.error);
    } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      mine();
      const { r, c } = view.selection(),
        box = view.box([r, c, r, c]),
        area = host?.querySelector(".ic-worksheet-wrapper")?.getBoundingClientRect();
      if (box && area) setMenu({ x: area.left + box.left + box.width / 2, y: area.top + box.top + box.height });
    }
  };

  const searchField = () => host?.closest(".office-sheet-editor")?.querySelector<HTMLInputElement>("[role=search] input");
  const shortcuts = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    if (view.still || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || (key !== "f" && (key !== "h" || readOnly || event.metaKey))) return;
    event.preventDefault();
    event.stopPropagation();
    grid.settle();
    setFinding(key === "h" ? "replace" : "find");
    searchField()?.select();
  };
  const find = () => {
    setFinding("find");
    // Another way to look for it: what is written there is chosen again.
    if (finding === "replace") searchField()?.select();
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
    if (!area || inCell(target) || !(target instanceof Element) || !target.closest(".ic-worksheet-wrapper")) return false;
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
    if (!area) {
      over.current = "";
      return;
    }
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

  const names = {
    charts: t("Diagramme", "charts"),
    pictures: t("Bilder und Formen", "pictures and shapes"),
    comments: t("Kommentare", "comments"),
    pivots: t("Pivot-Tabellen", "pivot tables"),
    dropdowns: t("Auswahllisten", "dropdown lists"),
    sheets: t("Diagrammblätter", "chart sheets"),
    tables: t("Filter von Tabellen", "table filters"),
  } satisfies Record<Unseen, string>;
  const component = useMemo(() => host && <IronCalc ref={library} model={view.model} rootContainer={host} canEdit={!readOnly} />, [host, view, readOnly]);
  return (
    <div className="office-sheet-editor flex min-h-0 min-w-0 flex-1 flex-col" data-readonly={readOnly || undefined} onKeyDownCapture={shortcuts}>
      {/* While the focus is in here, the grid does not take it back: it
          spares elements of this class. */}
      {!readOnly && (
        <div className="ic-border-picker contents font-inherit">
          <Toolbar view={view} grid={grid} show={show} find={find} />
        </div>
      )}
      {unseen.length > 0 && !noted && (
        <Note
          role="note"
          icon={<Info size={18} aria-hidden />}
          actions={<IconButton size="sm" className="tasks-field-touch:size-11" icon={<X />} label={t("Hinweis schließen", "Close this note")} onClick={() => setNoted(true)} />}
        >
          {t(`Hier nicht zu sehen: ${unseen.map((one) => names[one]).join(", ")}. In der Datei bleiben sie erhalten.`, `Not shown here: ${unseen.map((one) => names[one]).join(", ")}. They stay in the file.`)}
        </Note>
      )}
      {finding && (
        <div className="ic-border-picker contents font-inherit">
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
      <div className="relative flex min-h-0 flex-1">
        <div className="office-sheet-body relative min-h-0 min-w-0 flex-1">
          <div className="ic-border-picker contents font-inherit">
            <NameBox view={view} grid={grid} />
          </div>
          <div
            className="office-sheet-grid absolute inset-0"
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
            <div className="ic-border-picker contents font-inherit">
              <Suspense>
                <Charts view={view} readOnly={readOnly} editing={shown === "chart"} edit={() => setShown("chart")} leave={() => grid.focus()} />
              </Suspense>
            </div>
          )}
          <Overlay view={view} peers={peers} />
          {!readOnly && (
            <div className="ic-border-picker contents font-inherit">
              <ListArrow view={view} grid={grid} />
            </div>
          )}
        </div>
        {shown && !readOnly && (
          <div className="ic-border-picker contents font-inherit">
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
      <div className="ic-border-picker contents font-inherit">
        <Tabs view={view} grid={grid} readOnly={readOnly} />
      </div>
      {menu && (
        <Dropdown.Root key={`${menu.x}:${menu.y}`} open modal={false} onOpenChange={(isOpen) => !isOpen && setMenu(null)}>
          <Dropdown.Trigger asChild>
            <span className="context-anchor" ref={(el) => placeAt(el, menu)} aria-hidden="true" />
          </Dropdown.Trigger>
          <Dropdown.Portal container={menuHost()}>
            <MenuContent
              className="dropdown min-w-50"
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
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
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
      <Item icon={<Clipboard />} hint={`${modifier}V`} onSelect={() => paste().catch(console.error)}>
        {t("Einfügen", "Paste")}
      </Item>
      <Item icon={<ClipboardText />} onSelect={() => paste(true).catch(console.error)}>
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
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const { a, r, c } = view.selection(),
    merged = view.live.getMergedCells(view.index).some((m) => m.row === a[0] && m.column === a[1] && m.row + m.height - 1 === a[2] && m.column + m.width - 1 === a[3]);
  const name = merged ? areaName([r, c, r, c]) : areaName(a).replace(/(\D)1:(\D+)1048576$/, "$1:$2").replace(/^A(\d+):XFD(\d+)$/, "$1:$2");
  const [text, setText] = useState<string | null>(null),
    [wrong, setWrong] = useState(false);
  return (
    <input
      className="absolute top-1 left-2 z-3 h-(--control-sm) w-23 px-2 py-0 text-md tabular-nums not-focus:border-transparent not-focus:bg-transparent hover:not-focus:bg-hover aria-invalid:border-danger max-phone:left-1 max-phone:w-19 tasks-field-touch:top-0 tasks-field-touch:h-11 tasks-field-touch:text-field"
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
