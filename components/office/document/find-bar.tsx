"use client";
// Search (and replace) in a text document, over the pages at the top.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowsLeftRight, CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { Button, IconButton } from "../../ui-kit";
import type { DocView, SearchState } from "./view";

export function FindBar({ view, initial, replace, readOnly, run, close }: { view: DocView; initial: string; replace: boolean; readOnly: boolean; run: (act: (view: DocView) => unknown, focus?: boolean) => void; close: () => void }) {
  const t = useT();
  const [query, setQuery] = useState(initial);
  const [other, setOther] = useState("");
  const [replacing, setReplacing] = useState(replace);
  const [exact, setExact] = useState(false);
  const [found, setFound] = useState({ count: 0, at: -1 });
  const [replaced, setReplaced] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const take = (state: SearchState | undefined) => state && setFound((now) => ({ count: state.matches?.length ?? now.count, at: state.activeMatchIndex }));
  const search = useCallback(() => {
    const { commands } = view.core();
    if (query) take(commands.setSearchSession(query, { caseSensitive: exact, searchModel: "visible" }));
    else {
      commands.clearSearchSession();
      setFound({ count: 0, at: -1 });
    }
  }, [view, query, exact]);
  useEffect(() => {
    const timer = setTimeout(search, 120);
    return () => clearTimeout(timer);
  }, [search]);
  // The text changes under it, also by others.
  useEffect(() => {
    const editor = view.core();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const { commands } = view.core();
        if (query) setFound((now) => ({ count: commands.setSearchSession(query, { caseSensitive: exact, searchModel: "visible" }).matches.length, at: now.at }));
      }, 500);
    };
    editor.on("update", later);
    return () => {
      clearTimeout(timer);
      editor.off("update", later);
    };
  }, [view, query, exact]);
  useEffect(() => {
    input.current?.select();
    return () => {
      try {
        view.core().commands.clearSearchSession();
      } catch {
        // The view is gone already.
      }
    };
  }, [view]);
  const go = (back = false) => {
    if (!found.count) return;
    // The library takes the caret to the match; typing goes on here.
    const from = document.activeElement as HTMLElement | null;
    const { commands } = view.core();
    const state = back ? commands.previousSearchMatch() : commands.nextSearchMatch();
    setFound((now) => ({ ...now, at: state.activeMatchIndex }));
    from?.focus();
  };
  // The first match is shown with the first Enter, not jumped over.
  const fresh = useRef(true);
  useEffect(() => {
    fresh.current = true;
    setReplaced(null);
  }, [query, exact]);
  const next = (back = false) => {
    if (fresh.current && !back && found.count) {
      fresh.current = false;
      const { commands } = view.core();
      if (found.count > 1) commands.previousSearchMatch();
    }
    fresh.current = false;
    go(back);
  };
  const one = () =>
    run((v) => {
      if (fresh.current) return next();
      take(v.core().commands.replaceSearchMatch(other));
    }, false);
  const all = () =>
    run((v) => {
      setReplaced(v.core().commands.replaceAllSearchMatches(other).replacedCount);
      setFound({ count: 0, at: -1 });
    }, false);
  const leave = () => {
    close();
    view.core().view.focus();
  };
  return (
    <div
      className="office-doc-find"
      role="search"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        leave();
      }}
    >
      <div className="office-doc-find-row">
        {!readOnly && (
          <IconButton size="sm" icon={<ArrowsLeftRight />} label={t("Ersetzen", "Replace")} pressed={replacing} onClick={() => setReplacing((on) => !on)} />
        )}
        <input
          ref={input}
          autoFocus
          type="text"
          value={query}
          placeholder={t("Im Dokument suchen", "Find in the document")}
          aria-label={t("Im Dokument suchen", "Find in the document")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            next(event.shiftKey);
          }}
        />
        <span className="office-doc-find-count" role="status">
          {replaced !== null
            ? t(`${replaced} ersetzt`, `${replaced} replaced`)
            : query
              ? found.count
                ? fresh.current
                  ? String(found.count)
                  : t(`${found.at + 1} von ${found.count}`, `${found.at + 1} of ${found.count}`)
                : t("Nichts gefunden", "Nothing found")
              : ""}
        </span>
        <button type="button" className="office-doc-case" aria-pressed={exact} aria-label={t("Groß- und Kleinschreibung beachten", "Match case")} title={t("Groß- und Kleinschreibung beachten", "Match case")} onClick={() => setExact((on) => !on)}>
          Aa
        </button>
        <IconButton size="sm" icon={<CaretUp />} label={t("Vorheriger Treffer", "Previous match")} disabled={!found.count} onClick={() => next(true)} />
        <IconButton size="sm" icon={<CaretDown />} label={t("Nächster Treffer", "Next match")} disabled={!found.count} onClick={() => next()} />
        <IconButton size="sm" icon={<X />} label={t("Suche schließen", "Close the search")} onClick={leave} />
      </div>
      {replacing && (
        <div className="office-doc-find-row">
          <input
            type="text"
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
          <Button size="sm" disabled={!found.count} onClick={one}>
            {t("Ersetzen", "Replace")}
          </Button>
          <Button size="sm" disabled={!found.count} onClick={all}>
            {t("Alle ersetzen", "Replace all")}
          </Button>
        </div>
      )}
    </div>
  );
}
