"use client";
// Search and replace, between the tools and the grid: it covers no cells.
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowsLeftRight, CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { showNotice } from "@/modules/ui/ui/ui";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { nextHit, replaceAll, replaced, search, type Hit, type Search } from "./find";
import type { SheetView } from "./view";

const ROW = "flex min-h-(--control-md) min-w-75 max-w-110 flex-1 items-center gap-1 max-phone:max-w-none",
  FIELD = "h-(--control-md) min-w-0 flex-1 py-0 text-md tasks-field-touch:h-11 tasks-field-touch:text-field";

export function FindBar({ view, replace, readOnly, close }: { view: SheetView; replace: boolean; readOnly: boolean; close: () => void }) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const [query, setQuery] = useState(""),
    [other, setOther] = useState(""),
    [replacing, setReplacing] = useState(replace),
    [exact, setExact] = useState(false),
    [whole, setWhole] = useState(false),
    [formulas, setFormulas] = useState(false),
    [everywhere, setEverywhere] = useState(false);
  const [hits, setHits] = useState<Hit[]>([]);
  // Which one is shown; none yet: the next step goes to the closest.
  const [at, setAt] = useState<number | null>(null);
  const [done, setDone] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const sheet = everywhere ? "" : view.sheet,
    what = useMemo<Search & { sheet: string }>(() => ({ query, exact, whole, formulas, everywhere, sheet }), [query, exact, whole, formulas, everywhere, sheet]);
  const look = useCallback(() => {
    const found = search(view, what);
    setHits(found);
    return found;
  }, [view, what]);
  // Something else is looked for, or somewhere else.
  const [asked, setAsked] = useState(what);
  if (asked !== what) {
    setAsked(what);
    setDone("");
    setAt(null);
  }
  const [wanted, setWanted] = useState(replace);
  if (wanted !== replace) {
    setWanted(replace);
    if (replace) setReplacing(true);
  }
  useSubscription(() => {
    const timer = setTimeout(look, 150);
    return () => clearTimeout(timer);
  }, [look]);
  // Cells change under it, also by others.
  useSubscription(() => {
    let timer: ReturnType<typeof setTimeout> | undefined,
      { book } = view,
      { changes } = book;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const found = look();
        setAt((now) => (now === null || now < found.length ? now : null));
      }, 400);
    };
    soon();
    const stop = view.subscribe(() => {
      if (view.book === book && book.changes === changes) return;
      ({ book } = view);
      ({ changes } = book);
      soon();
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [look, view]);
  useLayoutSync(() => {
    input.current?.select();
  }, []);
  const show = (hit: Hit) => view.go(hit.s, [hit.r, hit.c, hit.r, hit.c]);
  const next = (back = false) => {
    const found = look();
    if (!found.length) return;
    // From the chosen cell on, wherever somebody has gone since.
    const { s, r, c } = view.selection(),
      here = found.findIndex((hit) => hit.s === s && hit.r === r && hit.c === c);
    const to = at === null && here >= 0 && !back ? here : nextHit(view, found, back);
    setDone("");
    setAt(to);
    show(found[to]);
  };
  const one = () => {
    const found = look(),
      { s, r, c } = view.selection(),
      here = found.findIndex((hit) => hit.s === s && hit.r === r && hit.c === c);
    // What is replaced has been seen before.
    if (at === null || here < 0) return next();
    const text = replaced(view, found[here], what, other);
    if (text === null) showNotice(t("Das ist das Ergebnis einer Formel oder gehört zum Zahlenformat. Hier wird nichts ersetzt.", "This is the result of a formula or part of the number format. Nothing is replaced here."));
    else view.run([{ k: "in", s, r, c, t: text, l: view.language }]);
    next();
  };
  const all = () => {
    const { done: n, kept } = replaceAll(view, look(), what, other);
    setHits([]);
    setAt(null);
    setDone(t(`${n} ersetzt`, `${n} replaced`));
    if (kept) showNotice(t(`${kept} Zellen bleiben, wie sie sind: Ergebnisse von Formeln oder Teile des Zahlenformats.`, `${kept} cells stay as they are: results of formulas or parts of the number format.`));
    input.current?.focus();
  };
  const option = (on: boolean, set: (on: boolean) => void, sign: string, label: string) => (
    <button
      type="button"
      className="h-(--control-sm) flex-none px-2 py-0 text-sm font-semibold text-secondary-text aria-pressed:bg-blue-light aria-pressed:text-primary tasks-field-touch:h-11 tasks-field-touch:min-w-11"
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={() => set(!on)}
    >
      {sign}
    </button>
  );
  return (
    <div
      className="flex flex-none flex-wrap items-start gap-x-4 gap-y-2 border-b border-border bg-background px-3 py-2 max-phone:gap-y-1 max-phone:px-2"
      role="search"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        close();
      }}
    >
      <div className={ROW}>
        {!readOnly && <IconButton size="sm" className="tasks-field-touch:size-11" icon={<ArrowsLeftRight />} label={t("Ersetzen", "Replace")} pressed={replacing} onClick={() => setReplacing((on) => !on)} />}
        <input
          ref={input}
          autoFocus
          type="text"
          className={FIELD}
          value={query}
          placeholder={t("In der Tabelle suchen", "Find in the spreadsheet")}
          aria-label={t("In der Tabelle suchen", "Find in the spreadsheet")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            next(event.shiftKey);
          }}
        />
        <span className="flex-none text-sm text-secondary-text tabular-nums" role="status">
          {done || (!query ? "" : !hits.length ? t("Nichts gefunden", "Nothing found") : at === null || at >= hits.length ? String(hits.length) : t(`${at + 1} von ${hits.length}`, `${at + 1} of ${hits.length}`))}
        </span>
        <IconButton size="sm" className="tasks-field-touch:size-11" icon={<CaretUp />} label={t("Vorheriger Treffer", "Previous match")} disabled={!hits.length} onClick={() => next(true)} />
        <IconButton size="sm" className="tasks-field-touch:size-11" icon={<CaretDown />} label={t("Nächster Treffer", "Next match")} disabled={!hits.length} onClick={() => next()} />
        <IconButton size="sm" className="tasks-field-touch:size-11" icon={<X />} label={t("Suche schließen", "Close the search")} onClick={close} />
      </div>
      {replacing && !readOnly && (
        <div className={ROW}>
          <input
            type="text"
            className={FIELD}
            value={other}
            placeholder={t("Ersetzen durch", "Replace with")}
            aria-label={t("Ersetzen durch", "Replace with")}
            onChange={(event) => setOther(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              one();
            }}
          />
          <Button size="sm" className="tasks-field-touch:h-11" disabled={!hits.length} onClick={one}>
            {t("Ersetzen", "Replace")}
          </Button>
          <Button size="sm" className="tasks-field-touch:h-11" disabled={!hits.length} onClick={all}>
            {t("Alle ersetzen", "Replace all")}
          </Button>
        </div>
      )}
      <div className="flex min-h-(--control-md) flex-none flex-wrap items-center gap-1 max-phone:w-full">
        {option(exact, setExact, "Aa", t("Groß- und Kleinschreibung beachten", "Match case"))}
        {option(whole, setWhole, t("Ganze Zelle", "Whole cell"), t("Nur ganze Zellen", "Whole cells only"))}
        {option(formulas, setFormulas, t("Formeln", "Formulas"), t("Auch in Formeln", "In formulas, too"))}
        {option(everywhere, setEverywhere, t("Alle Blätter", "All sheets"), t("In allen Blättern", "In all sheets"))}
      </div>
    </div>
  );
}
