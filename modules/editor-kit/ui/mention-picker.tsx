"use client";
// The mention dialog of "@" (documents, modules/screens/ui/editor.tsx, and
// whiteboard texts, modules/whiteboards/ui/board-mention.tsx, #567): the
// day of the journal ("@heute", "@2026-10-27"), pages (by title or alias),
// records (the workspace search, only what the person may read) and
// people – and, where the caller takes them, files of the media library
// (#947: images and documents, only what the person may read). The arrows move the highlight while the focus stays in the
// search field, Enter picks, Escape closes. What is picked goes back to
// the caller, which writes it into its own text.
//
// Dates (#983, where the caller takes them – documents): a text that is a
// date ("morgen", "next friday 2pm", modules/documents/date-chip-parse.ts) offers it as
// a date chip under "Datum einfügen", first in the list. Only "@heute" /
// "@today" (also while typed, "heu") keep their journal day first, under
// "Link zum Journal-Tag", with today's date chip right below. A word still
// being typed ("übermo") offers its date after the pages
// (dateChipPlace()).
//
// In a task's line (#997, peopleFirst): the people come first, the person
// writing first among them – picking one gives the task to them (#998,
// modules/screens/ui/editor.tsx).
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { useCallback, useEffectEvent, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CalendarBlank, CalendarDots, FilePlus } from "@phosphor-icons/react";
import { nodeOf } from "@/modules/ui/dom-target";
import { useEscapeLayer } from "@/modules/ui/ui/escape-layers";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { safeInsets } from "@/modules/ui/ui/safe-area";
import { usePhone } from "@/modules/ui/ui/use-phone";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, Modal, PageIcon } from "@/modules/ui/ui/ui";
import { matchedAlias, pageAliases } from "@/modules/shared/aliases";
import { journalDayQuery, localDate as todayLocal } from "@/modules/shared/journal-links";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { chipIso, type DateChipValue } from "@/modules/document-model/date-chip";
import { dateChipPlace, dateChipSuggestions } from "@/modules/editor-kit/date-chip-parse";
import { readerZone, shownDateChip } from "@/modules/document-model/date-chip-show";
import { mentionPeople } from "@/modules/editor-kit/mention-people";

// A page as the dialog needs it (the person's page list: only what they may read).
export type MentionPage = {
  id: string;
  title: string;
  icon?: string;
  kind?: string;
  journal_date?: string | null;
  aliases?: string | null;
};
export type MentionMember = { id: string; name: string };
export type RecordHit = { id: string; rowId: string; title: string; pageTitle?: string; alias?: string; icon?: string };
// A file of the media library (GET /api/media).
export type FileHit = { id: string; name: string; url: string; kind: string; pageTitle: string };
export type MentionChoice =
  // `title` is what the link shows: the alias it was found by, else the title.
  | { kind: "page"; page: MentionPage; title: string }
  | { kind: "record"; record: RecordHit; title: string }
  | { kind: "person"; member: MentionMember }
  | { kind: "file"; file: FileHit }
  | { kind: "day"; date: string }
  // A date chip (#983).
  | { kind: "date"; value: DateChipValue };
// One hit of the dialog: an option of its list.
export type ReferenceOptionProps = ComponentProps<"button"> & { "data-active": boolean };
type Item = { key: string; pick: () => void };

const dayFormat = (date: Date) => displayWeekdayDate(date, LOCALE_TAG, "long", "UTC");
const dayLabel = (date: string) => dayFormat(new Date(`${date}T00:00:00Z`));

// The day of the journal for a "@heute" pick: the server creates today's
// entry when it is missing and answers with the day's page.
export function linkJournalDay(workspaceId: string, fromPageId: string, date: string) {
  return api<{ dayId: string; title: string }>("/api/command", {
    action: "journal.link",
    workspaceId,
    fromPageId,
    date,
    today: todayLocal(),
  });
}

export function MentionPicker({
  open,
  query,
  onQuery,
  onPick,
  onClose,
  onUnmatched,
  onCloseAutoFocus,
  pages,
  members,
  workspaceId,
  excludePageId,
  excludeRowId,
  extra,
  files = false,
  dates = false,
  peopleFirst = false,
  selfId,
  anchor,
  onCreatePage,
}: {
  open: boolean;
  query: string;
  onQuery: (query: string) => void;
  onPick: (choice: MentionChoice) => void;
  onClose: () => void;
  // Escape, or Enter without a hit (opened by "@": the caller types the
  // "@" and the search into the text).
  onUnmatched?: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  pages: MentionPage[];
  members: MentionMember[];
  workspaceId?: string;
  // The page (and record) the text belongs to: not offered.
  excludePageId?: string;
  excludeRowId?: string;
  // More hits after the pages (the document's headings and blocks).
  extra?: { items: Item[]; render: (option: (key: string) => ReferenceOptionProps) => ReactNode };
  // Files of the media library too (the caller links them, #947).
  files?: boolean;
  // Dates as date chips too (#983).
  dates?: boolean;
  // People first, the person writing first among them (#997: "@" in a
  // task line, where a person is who the task is given to).
  peopleFirst?: boolean;
  selfId?: string;
  // Where the caret is: the picker is a small popover there (Notion's "@"),
  // not a dialog. Then the dates come first (today and tomorrow while
  // nothing is typed), then people and pages; records and files only once
  // something is typed, "New page" last. On a phone it stays a sheet.
  // `host`: the editor, so the popover stays inside a dialog around it.
  anchor?: { left: number; top: number; bottom: number; host?: Element | null } | null;
  // "Neue Seite": a sub-page linked where the "@" was.
  onCreatePage?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const listId = useId();
  const phone = usePhone();
  const popover = !!anchor && !phone;
  const panel = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const term = query.trim().toLowerCase();
  // Pages match by title or by an alias ("Chauffage · PAC"). Only while the
  // dialog is open: a workspace with years of journal days has thousands.
  const found = !open
    ? []
    : pages
        .flatMap((p): { page: MentionPage; alias?: string }[] => {
          if (p.id === excludePageId) return [];
          if (!term || p.title.toLowerCase().includes(term)) return [{ page: p, alias: undefined }];
          const alias = matchedAlias(p.title, pageAliases(p), term);
          return alias ? [{ page: p, alias }] : [];
        })
        // Journal days after all other pages (a journal has hundreds).
        .sort((a, b) => Number(!!a.page.journal_date) - Number(!!b.page.journal_date));
  // The popover without a search: a few pages, journal days left out.
  const pageHits = popover && !term ? found.filter(({ page }) => !page.journal_date).slice(0, 5) : found;
  // "@heute", "@gestern", "@2026-10-27": a link to that day of the journal.
  const day = journalDayQuery(term);
  const journalDays = new Set(open ? pages.filter((p) => p.journal_date).map((p) => p.journal_date) : []);
  // A day without a journal entry (other than today) cannot be linked.
  const dayOpen = !!day && (day.date === todayLocal() || journalDays.has(day.date));
  const records = useRecordReferences(workspaceId, open ? query : "", excludeRowId);
  const fileHits = useFileReferences(files ? workspaceId : undefined, open ? query : "");
  // In a task line (#997): yourself first.
  const people = open ? mentionPeople(members, term, peopleFirst ? selfId : null) : [];
  const peopleItems = people.map((member) => ({ key: `member:${member.id}`, pick: () => onPick({ kind: "person", member }) }));
  const untitled = t("Ohne Titel", "Untitled");
  // The text is a date: first; a word being typed: after the pages.
  const dateContext = { today: todayLocal(), locale, zone: readerZone() };
  const dateHits = !dates || !open
    ? { exact: false, dates: [] }
    : popover && !term
      ? // Nothing typed yet: today and tomorrow, as Notion offers them.
        { exact: true, dates: ["today", "tomorrow"].flatMap((word) => dateChipSuggestions(word, dateContext).dates.slice(0, 1)) }
      : dateChipSuggestions(query, dateContext);
  const dateItems = dateHits.dates.map((value) => ({ key: `date:${chipIso(value)}`, pick: () => onPick({ kind: "date", value }) }));
  const place = dateChipPlace({ exact: dateHits.exact, journalToday: !!day && dayOpen && day.label === "today" });
  const items: Item[] = [
    ...(peopleFirst ? peopleItems : []),
    ...(place === "first" ? dateItems : []),
    ...(day && dayOpen ? [{ key: "day", pick: () => onPick({ kind: "day", date: day.date }) }] : []),
    ...(place === "after-journal" ? dateItems : []),
    ...(popover && !peopleFirst ? peopleItems : []),
    ...pageHits.map(({ page, alias }) => ({
      key: `page:${page.id}`,
      // Found by an alias: the alias is the link text.
      pick: () => onPick({ kind: "page", page, title: alias || page.title || untitled }),
    })),
    ...(place === "after-pages" ? dateItems : []),
    ...(extra?.items || []),
    ...records.map((record) => ({
      key: `record:${record.rowId}`,
      pick: () => onPick({ kind: "record", record, title: record.alias || record.title || untitled }),
    })),
    ...(peopleFirst || popover ? [] : peopleItems),
    ...fileHits.map((file) => ({ key: `file:${file.id}`, pick: () => onPick({ kind: "file", file }) })),
    // "Neue Seite" only before a search: the new page has no title yet.
    ...(popover && onCreatePage && !term ? [{ key: "new-page", pick: () => onCreatePage() }] : []),
  ];
  // The highlight follows its hit, not its place: records and blocks that
  // arrive later from the server do not move it. It starts at the first hit
  // when the dialog opens or the search changes, and goes back there when
  // its hit is gone. It stays in view; the field names it
  // (aria-activedescendant).
  const activeFound = items.findIndex((item) => item.key === active);
  const index = Math.max(0, activeFound);
  const optionId = useCallback((i: number) => `${listId}-option-${i}`, [listId]);
  const [activeFor, setActiveFor] = useState({ open, query });
  if (activeFor.open !== open || activeFor.query !== query) {
    setActiveFor({ open, query });
    setActive(null);
  }
  const gone = active !== null && activeFound < 0;
  if (gone) setActive(null);
  useLayoutSync(() => {
    if (open) document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  }, [open, index, optionId]);
  const indexes = new Map(items.map((item, i) => [item.key, i]));
  const option = (key: string): ReferenceOptionProps => {
    const i = indexes.get(key) ?? -1;
    return {
      type: "button",
      role: "option",
      id: optionId(i),
      "aria-selected": i === index,
      "data-active": i === index,
      onMouseMove: () => i !== index && setActive(key),
      onClick: () => items[i]?.pick(),
    };
  };
  const dateGroup = dateHits.dates.length > 0 && (
    <div role="group" aria-labelledby={`${listId}-dates`}>
      <h3 id={`${listId}-dates`} role="presentation">{t("Datum einfügen", "Insert date")}</h3>
      {dateHits.dates.map((value) => {
        const shown = shownDateChip(value);
        return (
          <button key={chipIso(value)} className="reference-date" {...option(`date:${chipIso(value)}`)}>
            <CalendarDots />
            <span>
              {shown.label}
              <small className="muted"> · {shown.title}</small>
            </span>
          </button>
        );
      })}
    </div>
  );
  const peopleGroup = people.length > 0 && (
    <div role="group" aria-labelledby={`${listId}-people`}>
      <h3 id={`${listId}-people`} role="presentation">{peopleFirst ? t("Aufgabe zuweisen", "Assign task") : t("Personen", "People")}</h3>
      {people.map((u) => (
        <button key={u.id} {...option(`member:${u.id}`)}>
          @{u.name}
          {u.id === selfId && peopleFirst && <small className="muted"> · {t("du", "you")}</small>}
        </button>
      ))}
    </div>
  );
  const close = (unmatched: boolean) => {
    if (unmatched) onUnmatched?.();
    onClose();
    if (popover) {
      const event = new Event("focus", { cancelable: true });
      onCloseAutoFocus?.(event);
    }
  };
  const content = (
      <div className={`reference-list${popover ? " reference-popover-list" : ""}`}>
        <input
          className="input"
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={`${listId}-list`}
          aria-autocomplete="list"
          aria-activedescendant={items.length ? optionId(index) : undefined}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            // The arrows move the highlight while the focus stays here.
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const count = items.length;
              if (count) setActive(items[(index + (e.key === "ArrowDown" ? 1 : count - 1)) % count].key);
            } else if (e.key === "Enter") {
              e.preventDefault();
              const item = items[index];
              if (item) item.pick();
              else onUnmatched?.();
            } else if (popover && e.key === "Backspace" && !query) {
              // Back over the "@": the popover goes, as in the text.
              e.preventDefault();
              close(false);
            }
          }}
          placeholder={popover ? t("Seite, Person oder Datum …", "Page, person or date …") : t("Suchen …", "Search …")}
          aria-label={t("Seiten, Einträge und Personen suchen", "Search pages, records and people")}
        />
        <div id={`${listId}-list`} role="listbox" aria-label={t("Seite, Eintrag oder Person erwähnen", "Mention a page, record or person")}>
          {peopleFirst && peopleGroup}
          {place === "first" && dateGroup}
          {day && (
            <div role="group" aria-labelledby={`${listId}-day`}>
              <h3 id={`${listId}-day`} role="presentation">{dates ? t("Link zum Journal-Tag", "Link to journal day") : t("Journal", "Journal")}</h3>
              <button
                className="reference-day"
                disabled={!dayOpen}
                {...(dayOpen ? option("day") : { role: "option", "aria-selected": false, "aria-disabled": true })}
              >
                <CalendarBlank />
                <span>
                  {day.label === "today" ? t("Heute", "Today") : day.label === "yesterday" ? t("Gestern", "Yesterday") : day.date}
                  <small className="muted"> · {dayLabel(day.date)}</small>
                  {!dayOpen && <small className="muted"> · {t("kein Eintrag", "no entry")}</small>}
                </span>
              </button>
            </div>
          )}
          {place === "after-journal" && dateGroup}
          {popover && !peopleFirst && peopleGroup}
          {pageHits.length > 0 && (
            <div role="group" aria-labelledby={`${listId}-pages`}>
              <h3 id={`${listId}-pages`} role="presentation">{popover ? t("Link zur Seite", "Link to page") : t("Seiten", "Pages")}</h3>
              {pageHits.map(({ page: p, alias }) => (
                <button key={p.id} {...option(`page:${p.id}`)}>
                  <PageIcon name={shownPageIcon(p.icon || "", p.kind || "document")} />
                  {p.title}
                  {alias && <span className="alias-hit text-secondary-text [font-weight:400]"> · {alias}</span>}
                </button>
              ))}
            </div>
          )}
          {place === "after-pages" && dateGroup}
          {extra?.render(option)}
          {(!popover || term) && <RecordReferences hits={records} query={query} labelId={`${listId}-records`} option={option} />}
          {!peopleFirst && !popover && peopleGroup}
          {fileHits.length > 0 && (
            <div role="group" aria-labelledby={`${listId}-files`}>
              <h3 id={`${listId}-files`} role="presentation">{t("Dateien", "Files")}</h3>
              {fileHits.map((file) => (
                <button key={file.id} {...option(`file:${file.id}`)}>
                  <PageIcon name={file.kind === "image" ? file.url : "document"} />
                  <span>
                    {file.name}
                    {file.pageTitle && <small className="muted"> · {file.pageTitle}</small>}
                  </span>
                </button>
              ))}
            </div>
          )}
          {popover && onCreatePage && !term && (
            <div role="group" aria-label={t("Neu", "New")} className="reference-new">
              <button {...option("new-page")}>
                <FilePlus />
                {t("Neue Seite", "New page")}
              </button>
            </div>
          )}
        </div>
      </div>
  );
  // The popover: under the caret, above it without room; a press elsewhere
  // or Escape closes it (Escape types the "@" and the search back).
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  useLayoutSync(() => {
    if (!popover || !open || !anchor) return;
    const el = panel.current;
    if (!el) return;
    const place = () => {
      const safe = safeInsets();
      const width = el.offsetWidth,
        height = el.offsetHeight;
      const left = Math.max(safe.left + 8, Math.min(anchor.left, window.innerWidth - safe.right - 8 - width));
      const below = anchor.bottom + 4;
      const room = window.innerHeight - safe.bottom - 8;
      setSpot({ left, top: below + height > room && anchor.top - 4 - height > safe.top + 8 ? anchor.top - 4 - height : below });
    };
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [popover, open, anchor]);
  const onOutside = useEffectEvent((event: PointerEvent) => {
    if (!panel.current?.contains(nodeOf(event.target))) close(false);
  });
  useSubscription(() => {
    if (!popover || !open) return () => {};
    const outside = (event: PointerEvent) => onOutside(event);
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [popover, open]);
  useEscapeLayer(popover && open, (event) => {
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  if (popover) {
    if (!open || typeof document === "undefined") return null;
    return createPortal(
      <div
        ref={panel}
        data-layer=""
        role="dialog"
        aria-label={t("Seite, Eintrag oder Person erwähnen", "Mention a page, record or person")}
        className="mention-popover"
        style={{ position: "fixed", left: spot?.left ?? -9999, top: spot?.top ?? 0 }}
      >
        {content}
      </div>,
      layerHost(anchor?.host),
    );
  }
  return (
    <Modal sheet
      onCloseAutoFocus={onCloseAutoFocus}
      open={open}
      onEscapeKeyDown={() => onUnmatched?.()}
      onClose={onClose}
      title={t("Seite, Eintrag oder Person erwähnen", "Mention a page, record or person")}
    >
      {content}
    </Modal>
  );
}

// Records for the mention dialog: the workspace search (kind "row") finds
// them and leaves out what the person may not read.
function useRecordReferences(workspaceId: string | undefined, query: string, exclude?: string) {
  const [hits, setHits] = useState<RecordHit[]>([]);
  const term = query.trim();
  useSubscription(() => {
    if (!workspaceId || !term) {
      setHits([]);
      return () => {};
    }
    let active = true;
    const timer = setTimeout(() => {
      api<(RecordHit & { rowId?: string })[]>(`/api/search?workspace=${workspaceId}&kind=row&q=${encodeURIComponent(term)}`)
        .then((found) => {
          if (!active) return;
          const seen = new Set<string>();
          setHits(
            found
              .filter((hit): hit is RecordHit => {
                if (!hit.rowId || hit.rowId === exclude || seen.has(hit.rowId)) return false;
                seen.add(hit.rowId);
                return true;
              })
              .slice(0, 20),
          );
        })
        .catch(() => active && setHits([]));
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [workspaceId, term, exclude]);
  return hits;
}
// Files for the mention dialog (#947): the media library's search by name,
// images and documents (no videos or sound), only what the person may read.
function useFileReferences(workspaceId: string | undefined, query: string) {
  const [hits, setHits] = useState<FileHit[]>([]);
  const term = query.trim();
  useSubscription(() => {
    if (!workspaceId || !term) {
      setHits([]);
      return () => {};
    }
    let active = true;
    const timer = setTimeout(() => {
      api<{ items: FileHit[] }>(`/api/media?${new URLSearchParams({ workspace: workspaceId, q: term })}`)
        .then((found) => active && setHits(found.items.filter((f) => f.kind !== "video" && f.kind !== "audio").slice(0, 8)))
        .catch(() => active && setHits([]));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [workspaceId, term]);
  return hits;
}
function RecordReferences({
  hits,
  query,
  labelId,
  option,
}: {
  hits: RecordHit[];
  query: string;
  labelId: string;
  option: (key: string) => ReferenceOptionProps;
}) {
  const t = useT();
  return (
    <div role="group" aria-labelledby={labelId}>
      <h3 id={labelId} role="presentation">{t("Einträge", "Records")}</h3>
      {!query.trim() && <p className="muted reference-hint">{t("Tippe, um Einträge aus Datenbanken zu finden.", "Type to find records in databases.")}</p>}
      {hits.map((hit) => (
        <button key={hit.rowId} {...option(`record:${hit.rowId}`)}>
          <PageIcon name={shownPageIcon(hit.icon, "record")} />
          <span>
            {hit.title || t("Ohne Titel", "Untitled")}
            {hit.alias && <span className="alias-hit text-secondary-text [font-weight:400]"> · {hit.alias}</span>}
            {hit.pageTitle && <small className="muted"> · {hit.pageTitle}</small>}
          </span>
        </button>
      ))}
    </div>
  );
}
