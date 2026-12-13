"use client";
// "Suchen …" of My tasks (#865): narrows the list and the board, kept only
// while My tasks is open; "/" goes to it, Esc empties it, and on phones it
// is a button that opens the field. The words: modules/tasks/task-search.ts.
import { useDocumentListener } from "@/modules/ui/ui/browser-effects";
import { useRef, useState } from "react";
import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";

// `compact`: the start page's widget (#1029) has no search, so "/" stays with the page.
export function useTaskSearch(phone: boolean, compact = false) {
  const t = useT();
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchToggle = useRef<HTMLButtonElement>(null);
  // "/" goes to the search – unless someone is typing or a dialog is open.
  useDocumentListener("keydown", (e) => {
    if (compact) return;
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[role="dialog"], [role="menu"]'))) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    e.preventDefault();
    setSearchOpen(true);
    requestAnimationFrame(() => searchInput.current?.focus());
  });
  const searching = search.trim() !== "";
  // Empties the search; `focus`: back into the field (or to the phone's
  // button, which stays when the field closes).
  const reset = (focus = false) => {
    setSearch("");
    if (phone) setSearchOpen(false);
    if (focus) requestAnimationFrame(() => (phone ? searchToggle.current : searchInput.current)?.focus());
  };
  // The search field: in the row of "Filter"; on phones a button opens it.
  const field =
    phone && !searchOpen && !searching ? (
      <button
        ref={searchToggle}
        type="button"
        className="toolbar-chip my-tasks-search-toggle justify-center tasks-touch:size-11 tasks-touch:p-0"
        aria-label={t("Aufgaben durchsuchen", "Search tasks")}
        aria-expanded={false}
        onClick={() => {
          setSearchOpen(true);
          requestAnimationFrame(() => searchInput.current?.focus());
        }}
      >
        <MagnifyingGlass size={17} aria-hidden="true" />
      </button>
    ) : (
      // Not a label: WebKit passes a tap on the "×" in a label to the input.
      // A tap beside the input still goes to it.
      <div
        role="search"
        className={`my-tasks-search inline-flex flex-row items-center gap-1.5 w-55 h-9 m-0 py-0 pr-1.5 pl-3 border rounded-control bg-background font-normal focus-within:border-primary focus-within:shadow-field-glow tasks-touch:h-11 tasks-touch:pr-0 phone-sheet:flex-[1_1_100%] phone-sheet:w-auto ${searching ? "border-primary text-primary" : "border-border text-muted-foreground"}`}
        onMouseDown={(e) => {
          if (e.target !== searchInput.current && !(e.target instanceof Element && e.target.closest("button"))) {
            e.preventDefault();
            searchInput.current?.focus();
          }
        }}
      >
        <MagnifyingGlass size={15} aria-hidden="true" />
        <input
          ref={searchInput}
          type="search"
          className="flex-1 self-stretch min-w-0 h-auto p-0 [border:0] [outline:0] [background:transparent] text-foreground text-md shadow-off [&::-webkit-search-cancel-button]:appearance-none tasks-field-touch:text-[1rem]"
          value={search}
          maxLength={200}
          enterKeyHint="search"
          placeholder={t("Suchen …", "Search …")}
          aria-label={t("Aufgaben durchsuchen", "Search tasks")}
          aria-keyshortcuts="/"
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            reset(phone);
          }}
          onBlur={() => phone && !search.trim() && setSearchOpen(false)}
        />
        {searching && (
          <button type="button" className="icon-button my-tasks-search-clear flex-none size-6.5 text-muted-foreground tasks-touch:size-11" aria-label={t("Suche zurücksetzen", "Reset search")} onClick={() => reset(true)}>
            <X size={13} />
          </button>
        )}
      </div>
    );
  return { search, searching, clear: () => setSearch(""), reset, field };
}
