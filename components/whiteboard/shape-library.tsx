"use client";
// The shape library: searchable sets of flowchart, BPMN, UML, ERD, org
// chart, network, cloud and wireframe shapes, plus the timeline element.
// A side panel next to the board (it stays open while shapes are added);
// on phones a sheet. Shapes are inserted with a click, Enter or by dragging
// them onto the board; arrow keys move between them.
import { useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ChartBarHorizontal, MagnifyingGlass, X } from "@phosphor-icons/react";
import { choiceKeys } from "../choice-keys";
import { useT } from "../i18n";
import { Modal } from "../ui";
import type { Point } from "@/lib/whiteboard-model";
import { libraryDraft, librarySetNames, librarySetOrder, searchLibrary, type LibrarySetId } from "@/lib/whiteboard-shapes-library";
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
  useLayoutEffect(() => {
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
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    e.preventDefault();
    const top = buttons[index].offsetTop;
    const columns = Math.max(1, buttons.filter((b) => b.offsetTop === top).length);
    const next =
      e.key === "ArrowRight" ? index + 1 : e.key === "ArrowLeft" ? index - 1 : e.key === "ArrowDown" ? index + columns : e.key === "ArrowUp" ? index - columns : e.key === "Home" ? 0 : buttons.length - 1;
    buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
  };
  const shapeButton = (id: string, name: [string, string], w: number, h: number) => (
    <button
      key={id}
      type="button"
      data-shape={id}
      className="wb-lib-shape"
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
      {/* A long name breaks after its slash, not within a word. */}
      <span>{t(...name).replaceAll("/", "/\u200b")}</span>
    </button>
  );
  const body = (
    <>
      <div className="wb-lib-search">
        <MagnifyingGlass size={16} aria-hidden="true" />
        <input
          type="search"
          autoFocus={!board.dock}
          aria-label={t("Formen suchen", "Search shapes")}
          placeholder={t("Formen suchen", "Search shapes")}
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
      <div className="wb-lib-sets" role="radiogroup" aria-label={t("Bibliothek", "Library")} onKeyDown={choiceKeys}>
        <button type="button" role="radio" aria-checked={!set} tabIndex={set ? -1 : 0} className={!set ? "active" : undefined} onClick={() => setSet(null)}>
          {t("Alle", "All")}
        </button>
        {librarySetOrder.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={set === id} tabIndex={set === id ? 0 : -1} className={set === id ? "active" : undefined} onClick={() => setSet(set === id ? null : id)}>
            {t(...librarySetNames[id])}
          </button>
        ))}
      </div>
      <div className="wb-lib-results" ref={grid} onKeyDown={navigate} onScroll={(e) => !query && storeScroll(e.currentTarget.scrollTop)}>
        {timelineMatches && (
          <section aria-label={t("Planung", "Planning")}>
            <h2>{t("Planung", "Planning")}</h2>
            <div className="wb-lib-grid">{shapeButton("timeline", ["Zeitleiste", "Timeline"], 1, 1)}</div>
          </section>
        )}
        {groups.map((g) => (
          <section key={g.id} aria-label={t(...librarySetNames[g.id])}>
            <h2>{t(...librarySetNames[g.id])}</h2>
            <div className="wb-lib-grid">{g.shapes.map((s) => shapeButton(s.id, s.name, s.w, s.h))}</div>
          </section>
        ))}
        {!groups.length && !timelineMatches && <p className="muted">{t("Keine passenden Formen.", "No matching shapes.")}</p>}
      </div>
      <p className="wb-lib-note muted">
        {t(
          "Alle Formen und Symbole sind für Flowplan gezeichnet (keine Herstellerlogos). Öffne eine Form, um ihren Text zu bearbeiten; Abschnitte mit einer Zeile „--“ trennen.",
          "All shapes and icons are drawn for Flowplan (no vendor logos). Open a shape to edit its text; separate compartments with a line “--”.",
        )}
      </p>
    </>
  );
  if (board.dock)
    return (
      <Modal open onClose={onClose} title={t("Formenbibliothek", "Shape library")} sheet className="wb-lib-sheet">
        {body}
      </Modal>
    );
  return (
    <div
      className="wb-library"
      role="dialog"
      aria-label={t("Formenbibliothek", "Shape library")}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="wb-lib-head">
        <strong>{t("Formenbibliothek", "Shape library")}</strong>
        <button type="button" aria-label={t("Formenbibliothek schließen", "Close shape library")} onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      {body}
    </div>
  );
}
