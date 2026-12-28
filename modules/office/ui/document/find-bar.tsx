"use client";
// Search (and replace) in a text document, over the pages at the top.
import { useCallback, useRef, useState } from "react";
import { ArrowsLeftRight, CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { htmlElementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { DocView, SearchMatch } from "./core";
import type { Run } from "./run";

export function FindBar({ view, initial, replace, readOnly, run, close }: { view: DocView; initial: string; replace: boolean; readOnly: boolean; run: Run; close: () => void }) {
  const t = useT();
  const [query, setQuery] = useState(initial);
  const [other, setOther] = useState("");
  const [replacing, setReplacing] = useState(replace);
  const [exact, setExact] = useState(false);
  const [found, setFound] = useState({ count: 0, at: 0 });
  const [replaced, setReplaced] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Found, but none shown yet: the next step goes to the first one.
  const [fresh, setFresh] = useState(true);
  const matches = useRef<SearchMatch[]>([]);
  const replacedAt = useRef(0);
  const search = useCallback(() => {
    const { commands } = view.core();
    if (query) matches.current = commands.setSearchSession(query, { caseSensitive: exact, searchModel: "visible" }).matches;
    else {
      commands.clearSearchSession();
      matches.current = [];
    }
    setFound({ count: matches.current.length, at: 0 });
    setFresh(true);
  }, [view, query, exact]);
  // Something else is looked for: what was replaced before says nothing of it.
  const [sought, setSought] = useState({ view, query, exact });
  if (sought.view !== view || sought.query !== query || sought.exact !== exact) {
    setSought({ view, query, exact });
    setReplaced(null);
  }
  useSubscription(() => {
    const timer = setTimeout(search, 120);
    return () => clearTimeout(timer);
  }, [search]);
  // The text changes under it, also by others.
  useSubscription(() => {
    const editor = view.core();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      if (Date.now() - replacedAt.current < 500) return;
      clearTimeout(timer);
      timer = setTimeout(search, 500);
    };
    editor.on("update", later);
    return () => {
      clearTimeout(timer);
      editor.off("update", later);
    };
  }, [view, search]);
  useSubscription(() => {
    input.current?.select();
    return () => {
      try {
        view.core().commands.clearSearchSession();
      } catch {
        // The view is gone already.
      }
    };
  }, [view]);
  // The library takes the caret to the match; typing goes on here.
  const stay = (act: () => void) => {
    const from = htmlElementOf(document.activeElement);
    act();
    from?.focus();
  };
  const next = (back = false) => {
    if (!found.count) return;
    stay(() => {
      const { commands } = view.core();
      if (fresh && !back) commands.goToSearchResult(matches.current[0]);
      else {
        const { activeMatchIndex: at } = back ? commands.previousSearchMatch() : commands.nextSearchMatch();
        setFound((now) => ({ ...now, at }));
      }
      setFresh(false);
    });
  };
  const one = () => {
    // What is replaced has been seen before.
    if (fresh) return next();
    stay(() =>
      run((v) => {
        replacedAt.current = Date.now();
        const state = v.core().commands.replaceSearchMatch(other);
        matches.current = state.matches;
        setFound({ count: state.matches.length, at: state.activeMatchIndex });
      }, false),
    );
  };
  const all = () => {
    run((v) => {
      replacedAt.current = Date.now();
      setReplaced(v.core().commands.replaceAllSearchMatches(other).replacedCount);
      setFound({ count: 0, at: 0 });
    }, false);
    input.current?.focus();
  };
  const leave = () => {
    close();
    view.core().view.focus();
  };
  return (
    <div
      className="absolute top-3 right-4 left-3 z-3 ml-auto display-grid max-w-110 gap-2 rounded-(--radius-lg) border border-border bg-background p-2 shadow-md max-phone:inset-x-2 max-phone:top-2 max-phone:max-w-none pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11"
      role="search"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        leave();
      }}
    >
      <div className="flex items-center gap-1 max-phone:flex-wrap">
        <div className="flex min-w-0 flex-1 items-center gap-1 max-phone:basis-full">
          {!readOnly && (
            <IconButton size="sm" icon={<ArrowsLeftRight />} label={t("Ersetzen", "Replace")} pressed={replacing} onClick={() => setReplacing((on) => !on)} />
          )}
          <input
            ref={input}
            className="h-(--control-md) min-w-0 flex-1 text-md max-phone:text-field pointer-coarse:h-11 pointer-coarse:text-field"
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
        </div>
        <div className="flex flex-none items-center gap-1 max-phone:w-full max-phone:justify-end">
          <span className="flex-none text-sm text-secondary-text tabular-nums max-phone:mr-auto max-phone:pl-2" role="status">
            {replaced !== null
              ? t(`${replaced} ersetzt`, `${replaced} replaced`)
              : query
                ? found.count
                  ? fresh
                    ? String(found.count)
                    : t(`${found.at + 1} von ${found.count}`, `${found.at + 1} of ${found.count}`)
                  : t("Nichts gefunden", "Nothing found")
                : ""}
          </span>
          <IconButton size="sm" icon={<span className="text-sm font-semibold">Aa</span>} label={t("Groß- und Kleinschreibung beachten", "Match case")} pressed={exact} onClick={() => setExact((on) => !on)} />
          <IconButton size="sm" icon={<CaretUp />} label={t("Vorheriger Treffer", "Previous match")} disabled={!found.count} onClick={() => next(true)} />
          <IconButton size="sm" icon={<CaretDown />} label={t("Nächster Treffer", "Next match")} disabled={!found.count} onClick={() => next()} />
          <IconButton size="sm" icon={<X />} label={t("Suche schließen", "Close the search")} onClick={leave} />
        </div>
      </div>
      {replacing && (
        <div className="flex items-center gap-1">
          <input
            className="h-(--control-md) min-w-0 flex-1 text-md max-phone:text-field pointer-coarse:h-11 pointer-coarse:text-field"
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
