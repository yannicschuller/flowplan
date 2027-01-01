"use client";
// Quick capture into an existing record (#1930): "In vorhandenen Eintrag …"
// under the database opens a search over the records the person may edit
// (GET /api/capture/entries, lib/capture-entries.ts); the chosen one takes
// the database's place in the form. A combobox like the destinations of
// "Verschieben" (components/move-target-picker.tsx, whose styles it uses):
// the focus stays in the field, ArrowUp/Down and Enter choose.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { shownPageIcon } from "@/lib/page-link-icons";
import { useT } from "./i18n";
import { api, friendlyError, PageIcon } from "./ui";

export type CaptureEntryHit = { pageId: string; rowId: string; name: string; database: string; icon: string; space: string };

const DELAY = 200;

export function CaptureEntrySearch({ workspaceId, onChoose, onCancel }: { workspaceId: string; onChoose: (entry: CaptureEntryHit) => void; onCancel: () => void }) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  // The answer and the query it is for: an older one is never shown.
  const [found, setFound] = useState<{ query: string; entries: CaptureEntryHit[]; error?: string } | null>(null);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const asked = query.trim();
  const enough = [...asked].length >= 2;
  useEffect(() => {
    if (!enough) return;
    let current = true;
    const timer = window.setTimeout(() => {
      api<{ entries: CaptureEntryHit[] }>(`/api/capture/entries?${new URLSearchParams({ workspace: workspaceId, q: asked.slice(0, 200) })}`).then(
        ({ entries }) => {
          if (!current) return;
          setFound({ query: asked, entries });
          setActive(0);
        },
        (e) => current && setFound({ query: asked, entries: [], error: friendlyError(e) }),
      );
    }, DELAY);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [asked, enough, workspaceId]);
  const shown = enough && found?.query === asked ? found : null;
  const entries = shown?.entries ?? [];
  useEffect(() => {
    list.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (entries.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length);
    } else if (e.key === "Enter") {
      // Never saves the capture while a record is being looked for.
      e.preventDefault();
      if (entries[active]) onChoose(entries[active]);
    } else if (e.key === "Escape") {
      // The capture stays open (searchHoldsEscape) while there is text.
      setQuery("");
    }
  };
  return (
    <div className="field-group capture-entry">
      <span>{t("Eintrag", "Record")}</span>
      <div className="capture-entry-row">
        <div className="move-target-search">
          <MagnifyingGlass size={16} aria-hidden />
          <input
            type="search"
            role="combobox"
            autoFocus
            aria-label={t("Eintrag suchen …", "Search record …")}
            aria-expanded={entries.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={entries.length ? `${id}-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            value={query}
            placeholder={t("Eintrag suchen …", "Search record …")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
        </div>
        <button type="button" className="icon-button" aria-label={t("Neuer Eintrag stattdessen", "New record instead")} title={t("Neuer Eintrag stattdessen", "New record instead")} onClick={onCancel}>
          <X size={16} aria-hidden />
        </button>
      </div>
      {shown && (
        <div className="move-target-list capture-entry-list" role="listbox" id={`${id}-list`} aria-label={t("Einträge", "Records")} ref={list}>
          {entries.map((entry, i) => (
            <div
              key={entry.rowId}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`move-target-option${i === active ? " active" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => i !== active && setActive(i)}
              onClick={() => onChoose(entry)}
            >
              <PageIcon name={shownPageIcon(entry.icon, "record")} />
              <span className="move-target-text">
                <span className="move-target-label">{entry.name}</span>
                <span className="move-target-path">{[entry.space, entry.database].filter(Boolean).join(" / ")}</span>
              </span>
            </div>
          ))}
          {!entries.length && (
            <p className="move-target-empty muted" role="presentation">
              {shown.error || t("Nichts gefunden.", "Nothing found.")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// The chosen record, and whether the capture becomes a task in its text.
export function CaptureEntryChosen({ entry, task, onTask, onRemove }: { entry: CaptureEntryHit; task: boolean; onTask: (on: boolean) => void; onRemove: () => void }) {
  const t = useT();
  return (
    <>
      <div className="field-group capture-entry">
        <span>{t("Eintrag", "Record")}</span>
        <div className="capture-entry-row">
          <span className="capture-entry-chosen">
            <PageIcon name={shownPageIcon(entry.icon, "record")} />
            <span className="move-target-text">
              <span className="move-target-label">{entry.name}</span>
              <span className="move-target-path">{entry.database}</span>
            </span>
          </span>
          <button type="button" className="icon-button" aria-label={t("Neuer Eintrag stattdessen", "New record instead")} title={t("Neuer Eintrag stattdessen", "New record instead")} onClick={onRemove}>
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>
      <label className="checkbox-label">
        <input type="checkbox" checked={task} onChange={(e) => onTask(e.target.checked)} />
        {t("Als Aufgabe", "As a task")}
      </label>
    </>
  );
}
