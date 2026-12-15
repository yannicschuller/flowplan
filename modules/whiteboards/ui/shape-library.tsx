"use client";
// The shape library: searchable sets of flowchart, BPMN, UML, ERD, org
// chart, network, cloud and wireframe shapes, plus the timeline element.
// A side panel next to the board (it stays open while shapes are added);
// on phones a sheet. Shapes are inserted with a click, Enter or by dragging
// them onto the board; arrow keys move between them.
import { useRef, useState, type DragEvent, type KeyboardEvent, useMemo } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { ChartBarHorizontal, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import type { Point } from "@/modules/whiteboards/whiteboard-model";
import { libraryDraft, librarySetNames, librarySetOrder, searchLibrary, type LibrarySetId } from "@/modules/whiteboards/whiteboard-shapes-library";
import { LibraryPreview } from "./library-shape";
import { timelineDraft } from "./timeline-item";
import type { BoardApi } from "./board-context";

export const LIBRARY_DRAG_TYPE = "application/x-flowplan-shape";
type T = (de: string, en: string) => string;

// Inserts a library shape (or "timeline") in front of everything else, like
// every new element – containers too: a lane added to a pool lies on top of
// it (#942; they used to go below everything, so new lanes vanished behind
// their pool).
export function insertLibraryShape(board: BoardApi, id: string, t: T, at?: Point) {
  const draft = id === "timeline" ? timelineDraft(t) : libraryDraft(id, t);
  if (!draft) return null;
  const [item] = board.insertDrafts([draft], at);
  return item;
}
// A shape dragged from the library onto the board; true when handled.
export function dropLibraryShape(board: BoardApi, e: DragEvent, at: Point, t: T) {
  const id = e.dataTransfer.getData(LIBRARY_DRAG_TYPE);
  if (!id) return false;
  e.preventDefault();
  insertLibraryShape(board, id, t, at);
  return true;
}

// The chosen set (per person, this browser) and how far the shapes were
// scrolled (this tab) outlive the panel: it comes back as it was left when
// the board is opened again (#957). The search starts empty.
const SET_KEY = "flowplan-board-library-set",
  SCROLL_KEY = "flowplan-board-library-scroll";
function storedSet(): LibrarySetId | null {
  try {
    const value = localStorage.getItem(SET_KEY);
    return librarySetOrder.find((id) => id === value) ?? null;
  } catch {
    return null;
  }
}
function storeSet(set: LibrarySetId | null) {
  try {
    if (set) localStorage.setItem(SET_KEY, set);
    else localStorage.removeItem(SET_KEY);
  } catch {}
}
function storedScroll() {
  try {
    return Math.max(0, Number(sessionStorage.getItem(SCROLL_KEY)) || 0);
  } catch {
    return 0;
  }
}
function storeScroll(top: number) {
  try {
    sessionStorage.setItem(SCROLL_KEY, String(Math.round(top)));
  } catch {}
}

// The frame of a library beside the board, shared with the rack library and
// the rack details (rack-panels.tsx): a panel at the right edge (on phones a
// sheet: no frame), its head with a close button, the search field, the
// scrolling results with their headings, and the note below. wb-library is a
// hook (tests/browser/whiteboard-docks.spec.ts).
export const LIB_FRAME =
  "wb-library absolute top-16 right-3 bottom-3 w-75 wb-narrow:w-[min(18.75rem,calc(100%-1.5rem))] max-h-[calc(100%-4.75rem)] flex flex-col gap-2 p-2.5 rounded-[0.75rem] bg-background border border-border shadow-raised text-foreground z-6 select-none";
export const LIB_HEAD = "flex items-center justify-between text-base";
export const LIB_CLOSE = "inline-flex p-1.5 rounded-control text-muted-foreground hover-any:bg-hover hover-any:text-foreground";
export const LIB_SEARCH = "flex items-center gap-1.5 px-2.5 border border-border rounded-control bg-surface text-muted-foreground focus-within:border-primary";
export const LIB_SEARCH_INPUT = "flex-1 min-w-0 py-2 px-0 border-0 border-none border-current rounded-none shadow-off outline-none [background:transparent] text-foreground font-wb-field";
export const libResults = (dock: boolean) => `flex-1 min-h-0 overflow-y-auto overscroll-contain pr-0.5 ${dock ? "max-h-[52dvh]" : ""}`;
export const LIB_HEADING = "mt-2.5 mb-1.5 mx-0 text-xs font-semibold tracking-[0.04em] uppercase text-muted-foreground";
// Docked, the note is a modal paragraph of the old CSS (.modal p.muted): text-md.
export const libNote = (dock: boolean) => `m-0 leading-[1.4] ${dock ? "mt-2 text-md" : "text-xs"}`;
// An import dialog's error and its buttons (the Mermaid/PlantUML import of
// diagram-panels.tsx, the NetBox import of rack-panels.tsx).
export const IMPORT_ERROR = "text-wb-import-error dark:text-wb-import-error-dark";
export const IMPORT_ACTIONS = "no-select flex justify-end gap-2";

// A set of the library: a pill, the chosen one blue.
const SET_BUTTON = "py-0.75 px-2.25 rounded-control border text-sm";
const SET_IDLE = "border-border text-secondary-text bg-transparent hover-any:bg-hover";
const SET_ACTIVE = "bg-blue-light bg-position-[initial] border-primary text-primary";

export function ShapeLibrary({ board, onClose }: { board: BoardApi; onClose: () => void }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [set, setSetState] = useState<LibrarySetId | null>(storedSet);
  const setSet = (next: LibrarySetId | null) => {
    setSetState(next);
    storeSet(next);
    storeScroll(0);
  };
  const grid = useRef<HTMLDivElement>(null);
  useLayoutSync(() => {
    if (grid.current) grid.current.scrollTop = storedScroll();
  }, []);
  const results = useMemo(() => searchLibrary(query, t, set), [query, set, t]);
  const groups = librarySetOrder.map((id) => ({ id, shapes: results.filter((s) => s.set === id) })).filter((g) => g.shapes.length);
  const timelineMatches = !set && (!query.trim() || /zeit|time|road|plan|gantt|chrono/i.test(query));
  const add = (id: string) => {
    insertLibraryShape(board, id, t);
    if (board.dock) onClose();
  };
  // Arrow keys move between the shapes (rows follow the grid's layout).
  const navigate = (e: KeyboardEvent) => {
    if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    const buttons = [...(grid.current?.querySelectorAll<HTMLButtonElement>("button[data-shape]") || [])];
    const index = buttons.findIndex((button) => button === document.activeElement);
    if (index < 0) return;
    e.preventDefault();
    const top = buttons[index].offsetTop;
    const columns = Math.max(1, buttons.filter((b) => b.offsetTop === top).length);
    const next =
      e.key === "ArrowRight" ? index + 1 : e.key === "ArrowLeft" ? index - 1 : e.key === "ArrowDown" ? index + columns : e.key === "ArrowUp" ? index - columns : e.key === "Home" ? 0 : buttons.length - 1;
    buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
  };
  const libraryButton = (id: string, name: [string, string], w: number, h: number) => (
    <button
      key={id}
      type="button"
      data-shape={id}
      className="flex flex-col items-center gap-1 min-h-19.5 py-1.5 px-1 rounded-[0.5rem] border border-transparent bg-transparent text-foreground cursor-grab hover-any:bg-hover hover-any:border-border focus-visible:bg-hover focus-visible:bg-position-[initial] focus-visible:border-border focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-1"
      title={t(...name)}
      aria-label={t(...name)}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(LIBRARY_DRAG_TYPE, id);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => add(id)}
    >
      {id === "timeline" ? <ChartBarHorizontal size={30} /> : <LibraryPreview id={id} w={w} h={h} />}
      <span className="text-xs text-center text-secondary-text line-clamp-2 leading-[1.2]">{t(...name)}</span>
    </button>
  );
  const libraryGrid = `display-grid gap-1 ${board.dock ? "grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))]"}`;
  const body = (
    <>
      <div className={LIB_SEARCH}>
        <MagnifyingGlass size={16} aria-hidden="true" />
        <input
          type="search"
          className={LIB_SEARCH_INPUT}
          autoFocus={!board.dock}
          aria-label={t("Formen suchen", "Search shapes")}
          placeholder={t("Formen suchen, z. B. Entscheidung, Server, Button …", "Search shapes, e.g. decision, server, button …")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              grid.current?.querySelector<HTMLButtonElement>("button[data-shape]")?.focus();
            } else if (e.key === "Enter") {
              e.preventDefault();
              const first = timelineMatches && !results.length ? "timeline" : results[0]?.id;
              if (first) add(first);
            }
          }}
        />
      </div>
      <div className={`flex gap-1 ${board.dock ? "mt-2 mb-1 flex-nowrap overflow-x-auto overflow-y-hidden overscroll-x-contain pb-0.5" : "flex-wrap"}`} role="radiogroup" aria-label={t("Bibliothek", "Library")}>
        <button type="button" role="radio" aria-checked={!set} className={`${SET_BUTTON} ${board.dock ? "flex-none" : ""} ${!set ? SET_ACTIVE : SET_IDLE}`} onClick={() => setSet(null)}>
          {t("Alle", "All")}
        </button>
        {librarySetOrder.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={set === id} className={`${SET_BUTTON} ${board.dock ? "flex-none" : ""} ${set === id ? SET_ACTIVE : SET_IDLE}`} onClick={() => setSet(set === id ? null : id)}>
            {t(...librarySetNames[id])}
          </button>
        ))}
      </div>
      <div className={libResults(board.dock)} ref={grid} onKeyDown={navigate} onScroll={(e) => !query && storeScroll(e.currentTarget.scrollTop)}>
        {timelineMatches && (
          <section aria-label={t("Planung", "Planning")}>
            <h3 className={LIB_HEADING}>{t("Planung", "Planning")}</h3>
            <div className={libraryGrid}>{libraryButton("timeline", ["Zeitleiste", "Timeline"], 1, 1)}</div>
          </section>
        )}
        {groups.map((g) => (
          <section key={g.id} aria-label={t(...librarySetNames[g.id])}>
            <h3 className={LIB_HEADING}>{t(...librarySetNames[g.id])}</h3>
            <div className={libraryGrid}>{g.shapes.map((s) => libraryButton(s.id, s.name, s.w, s.h))}</div>
          </section>
        ))}
        {!groups.length && !timelineMatches && <p className="muted">{t("Keine passenden Formen.", "No matching shapes.")}</p>}
      </div>
      <p className={`${libNote(board.dock)} muted`}>
        {t(
          "Alle Formen und Symbole sind für K-Note gezeichnet (keine Herstellerlogos). Texte per Doppelklick bearbeiten; Abschnitte mit einer Zeile „--“ trennen.",
          "All shapes and icons are drawn for K-Note (no vendor logos). Double-click to edit texts; separate compartments with a line “--”.",
        )}
      </p>
    </>
  );
  if (board.dock)
    return (
      <Modal open onClose={onClose} title={t("Formenbibliothek", "Shape library")} sheet>
        {body}
      </Modal>
    );
  return (
    <div
      className={LIB_FRAME}
      role="dialog"
      aria-label={t("Formenbibliothek", "Shape library")}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className={LIB_HEAD}>
        <strong>{t("Formenbibliothek", "Shape library")}</strong>
        <button type="button" className={LIB_CLOSE} aria-label={t("Formenbibliothek schließen", "Close shape library")} onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      {body}
    </div>
  );
}
