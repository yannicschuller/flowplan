"use client";
// The mention dialog of "@" (documents, components/editor.tsx, and
// whiteboard texts, components/whiteboard/board-mention.tsx, #567): the
// day of the journal ("@heute", "@2026-10-27"), pages (by title or alias),
// records (the workspace search, only what the person may read) and
// people – and, where the caller takes them, files of the media library
// (#947: images and documents, only what the person may read). The arrows move the highlight while the focus stays in the
// search field, Enter picks, Escape closes. What is picked goes back to
// the caller, which writes it into its own text.
//
// Dates (#983, where the caller takes them – documents): a text that is a
// date ("morgen", "next friday 2pm", lib/date-chip-parse.ts) offers it as
// a date chip under "Datum einfügen", first in the list. Only "@heute" /
// "@today" (also while typed, "heu") keep their journal day first, under
// "Link zum Journal-Tag", with today's date chip right below. A word still
// being typed ("übermo") offers its date after the pages
// (dateChipPlace()).
//
// People the search names come before the pages ("@Ben" is Ben, not a
// passage that says "Ben"), passages of pages after everything else
// (lib/mention-people.ts).
//
// In a task's line (#997, peopleFirst): the people come first, the person
// writing first among them – picking one gives the task to them (#998,
// components/editor.tsx).
//
// Properties of a record (#1885, where the caller takes them – documents):
// the arrow to the right on a highlighted record, or the small arrow at its
// row's end, opens its properties with their current values
// (GET /api/record-values: only what the person may read); one picked is
// shown live in the text. Escape and the arrow to the left go back. With
// `properties="only"` ("/Eigenschaft eines Eintrags") the dialog finds
// records only, and one picked goes straight on to its properties.
//
// In a record's own text (#2006, `own`) its properties whose names match
// come first, under "This record"; a bare "@" shows none of them, so people
// and pages stay where they are.
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ArrowLeft, CalendarBlank, CalendarDots, CaretRight } from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { api, ApiError, Modal, PageIcon } from "./ui";
import { LoadFailed, SearchFailed } from "./load-state";
import { matchedAlias, pageAliases } from "@/lib/aliases";
import { journalDayQuery, localDate as todayLocal } from "@/lib/journal-links";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { shownPageIcon } from "@/lib/page-link-icons";
import { chipIso, type DateChipValue } from "@/lib/date-chip";
import { dateChipPlace, dateChipSuggestions } from "@/lib/date-chip-parse";
import { readerZone, shownDateChip } from "@/lib/date-chip-show";
import type { RecordProperty } from "@/lib/record-values-server";
import { currentClockHours } from "@/lib/clock";
import { useBackLayer } from "./use-back-layer";
import { chipClass, recordValueText } from "./record-value-text";
import type { OwnRecord } from "@/lib/record-value-input";
import { mentionOrder, mentionPeople, namedBy, ownProperties, type MentionPart } from "@/lib/mention-people";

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
  // A property of a record, shown live (#1885).
  | { kind: "property"; record: RecordHit; fieldId: string }
  // A date chip (#983).
  | { kind: "date"; value: DateChipValue };
// One hit of the dialog: an option of its list.
export type ReferenceOptionProps = ComponentProps<"button"> & { "data-active": boolean };
type Item = { key: string; pick: () => void };

const dayFormat = new Intl.DateTimeFormat(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const dayLabel = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));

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
  properties,
  own,
  peopleFirst = false,
  selfId,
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
  // More hits after pages and records (the document's headings and blocks).
  extra?: { items: Item[]; search?: ServerSearch; render: (option: (key: string) => ReferenceOptionProps) => ReactNode };
  // Files of the media library too (the caller links them, #947).
  files?: boolean;
  // Dates as date chips too (#983).
  dates?: boolean;
  // Properties of records too, or nothing else (#1885).
  properties?: "too" | "only";
  // The record the text belongs to, with its properties (#2006).
  own?: OwnRecord | null;
  // People first, the person writing first among them (#997: "@" in a
  // task line, where a person is who the task is given to).
  peopleFirst?: boolean;
  selfId?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const listId = useId();
  const [active, setActive] = useState<string | null>(null);
  const only = properties === "only";
  const [chosen, setChosen] = useState<RecordHit | null>(null);
  // Back to the records: the search is still there.
  const back = () => setChosen(null);
  useBackLayer(open && !!chosen, back);
  // On opening, not on closing: the closing dialog keeps what it shows.
  useLayoutEffect(() => {
    if (open) setChosen(null);
  }, [open]);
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
  // "@heute", "@gestern", "@2026-10-27": a link to that day of the journal.
  const day = journalDayQuery(term);
  const journalDays = new Set(open ? pages.filter((p) => p.journal_date).map((p) => p.journal_date) : []);
  // A day without a journal entry (other than today) cannot be linked.
  const dayOpen = !!day && (day.date === todayLocal() || journalDays.has(day.date));
  const recordSearch = useRecordReferences(workspaceId, open ? query : "", only ? undefined : excludeRowId);
  const records = recordSearch.hits;
  const fileSearch = useFileReferences(files ? workspaceId : undefined, open ? query : "");
  const fileHits = fileSearch.hits;
  const searches = [recordSearch, fileSearch, ...(extra?.search ? [extra.search] : [])];
  const failed = searches.filter((s) => s.failed);
  // In a task line (#997): yourself first.
  const people = open ? mentionPeople(members, term, peopleFirst ? selfId : null) : [];
  const peopleItems = people.map((member) => ({ key: `member:${member.id}`, pick: () => onPick({ kind: "person", member }) }));
  // Named by the record as this tab knows it, so they are there with the
  // first letter; their values follow, and with them goes whatever the
  // server no longer shows this person.
  const ownNamed = open && own && !only ? ownProperties(own.fields, term) : [];
  const ownValues = useOwnValues(ownNamed.length ? own! : null);
  const ownHits = ownNamed.filter((f) => !ownValues || ownValues.has(f.id));
  const untitled = t("Ohne Titel", "Untitled");
  // The text is a date: first; a word being typed: after the pages.
  const dateHits = dates && open ? dateChipSuggestions(query, { today: todayLocal(), locale, zone: readerZone() }) : { exact: false, dates: [] };
  const dateItems = dateHits.dates.map((value) => ({ key: `date:${chipIso(value)}`, pick: () => onPick({ kind: "date", value }) }));
  const place = dateChipPlace({ exact: dateHits.exact, journalToday: !!day && dayOpen && day.label === "today" });
  const order: MentionPart[] = only ? ["records"] : mentionOrder({ own: !!own, peopleFirst, named: !!term && people.some((u) => namedBy(u.name, term)), dates: place });
  const itemsOf: Record<MentionPart, Item[]> = {
    own: ownHits.map((f) => ({ key: `own:${f.id}`, pick: () => onPick({ kind: "property", record: { id: own!.pageId, rowId: own!.rowId, title: "" }, fieldId: f.id }) })),
    people: peopleItems,
    dates: dateItems,
    day: day && dayOpen ? [{ key: "day", pick: () => onPick({ kind: "day", date: day.date }) }] : [],
    pages: found.map(({ page, alias }) => ({
      key: `page:${page.id}`,
      // Found by an alias: the alias is the link text.
      pick: () => onPick({ kind: "page", page, title: alias || page.title || untitled }),
    })),
    records: records.map((record) => ({
      key: `record:${record.rowId}`,
      pick: () => (only ? setChosen(record) : onPick({ kind: "record", record, title: record.alias || record.title || untitled })),
    })),
    passages: extra?.items || [],
    files: fileHits.map((file) => ({ key: `file:${file.id}`, pick: () => onPick({ kind: "file", file }) })),
  };
  const items = order.flatMap((part) => itemsOf[part]);
  // The highlight follows its hit, not its place: records and blocks that
  // arrive later from the server do not move it. It starts at the first hit
  // when the dialog opens or the search changes, and goes back there when
  // its hit is gone. It stays in view; the field names it
  // (aria-activedescendant).
  const activeFound = items.findIndex((item) => item.key === active);
  const index = Math.max(0, activeFound);
  const optionId = (i: number) => `${listId}-option-${i}`;
  useEffect(() => {
    setActive(null);
  }, [open, query]);
  const gone = active !== null && activeFound < 0;
  useEffect(() => {
    if (gone) setActive(null);
  }, [gone]);
  useEffect(() => {
    if (open) document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index]);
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
  const groups: Record<MentionPart, ReactNode> = {
    own: ownHits.length > 0 && (
      <div role="group" aria-labelledby={`${listId}-own`}>
        <h3 id={`${listId}-own`} role="presentation">{t("Dieser Eintrag", "This record")}</h3>
        {ownHits.map((f) => {
          const value = ownValues?.get(f.id);
          return (
            <button key={f.id} className="reference-property" {...option(`own:${f.id}`)}>
              <span className="reference-property-name">{f.name}</span>
              {value && <PropertyValue value={value} />}
            </button>
          );
        })}
      </div>
    ),
    people: peopleGroup,
    dates: dateGroup,
    day: day && (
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
    ),
    pages: found.length > 0 && (
      <div role="group" aria-labelledby={`${listId}-pages`}>
        <h3 id={`${listId}-pages`} role="presentation">{t("Seiten", "Pages")}</h3>
        {found.map(({ page: p, alias }) => (
          <button key={p.id} {...option(`page:${p.id}`)}>
            <PageIcon name={shownPageIcon(p.icon || "", p.kind || "document")} />
            {p.title}
            {alias && <span className="alias-hit"> · {alias}</span>}
          </button>
        ))}
      </div>
    ),
    records: <RecordReferences hits={records} query={query} labelId={`${listId}-records`} option={option} onProperties={properties === "too" ? setChosen : undefined} />,
    passages: extra?.render(option),
    files: fileHits.length > 0 && (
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
    ),
  };
  // Nothing to choose: still searching, or nothing there (a failed search
  // says so itself, below). A day without an entry is an answer too.
  const nothing =
    !term || items.length || (day && !only) || failed.length
      ? ""
      : searches.some((s) => s.loading)
        ? t("Wird gesucht …", "Searching …")
        : t("Nichts gefunden.", "Nothing found.");
  const activeRecord = properties ? records.find((r) => items[index]?.key === `record:${r.rowId}`) : undefined;
  const chosenName = chosen?.title || untitled;
  const heading = only ? t("Eigenschaft eines Eintrags", "Property of a record") : t("Seite, Eintrag oder Person erwähnen", "Mention a page, record or person");
  return (
    <Modal sheet
      onCloseAutoFocus={onCloseAutoFocus}
      open={open}
      onEscapeKeyDown={(event) => {
        if (!chosen) return onUnmatched?.();
        event.preventDefault();
        back();
      }}
      onClose={onClose}
      title={chosen ? t(`Eigenschaften von „${chosenName}“`, `Properties of “${chosenName}”`) : heading}
    >
      {chosen ? (
        <RecordProperties key={chosen.rowId} record={chosen} onBack={back} onPick={(fieldId) => onPick({ kind: "property", record: chosen, fieldId })} />
      ) : (
      <>
      <div className="reference-list">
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
            } else if (e.key === "ArrowRight" && activeRecord && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
              // Only at the end of what is typed: before it the caret moves.
              const field = e.currentTarget;
              if (field.selectionStart !== field.value.length || field.selectionEnd !== field.value.length) return;
              e.preventDefault();
              setChosen(activeRecord);
            }
          }}
          placeholder={t("Suchen …", "Search …")}
          aria-label={only ? t("Einträge suchen", "Search records") : t("Seiten, Einträge und Personen suchen", "Search pages, records and people")}
        />
        <div id={`${listId}-list`} role="listbox" aria-label={heading}>
          {order.map((part) => (
            <Fragment key={part}>{groups[part]}</Fragment>
          ))}
        </div>
        <div role="status">{nothing && <p className="muted reference-hint">{nothing}</p>}</div>
        {!only && activeRecord && <p className="muted reference-hint reference-keys">{t("→ zeigt die Eigenschaften des Eintrags", "→ shows the record's properties")}</p>}
      </div>
      {failed.length > 0 && <SearchFailed onRetry={() => failed.forEach((s) => s.retry())} />}
      </>
      )}
    </Modal>
  );
}

const loadProperties = (pageId: string, rowId: string) =>
  api<{ properties: RecordProperty[] }>(`/api/record-values?${new URLSearchParams({ page: pageId, row: rowId, zone: readerZone(), hours: String(currentClockHours()) })}`).then((answer) => answer.properties);

// The current values of the record one writes in (#2006), by property; null
// while they load and offline.
function useOwnValues(record: OwnRecord | null) {
  const [found, setFound] = useState<Map<string, RecordProperty> | null>(null);
  const pageId = record?.pageId,
    rowId = record?.rowId;
  useEffect(() => {
    if (!pageId || !rowId) return setFound(null);
    let current = true;
    loadProperties(pageId, rowId)
      .then((properties) => current && setFound(new Map(properties.map((p) => [p.id, p]))))
      // Not theirs to read: none at all.
      .catch((e) => current && setFound(e instanceof ApiError && e.status < 500 ? new Map() : null));
    return () => {
      current = false;
    };
  }, [pageId, rowId]);
  return found;
}

function PropertyValue({ value }: { value: RecordProperty }) {
  const t = useT();
  const text = recordValueText(value);
  return (
    <span className={`reference-property-value${text ? "" : " muted"}`}>
      {value.chips?.length
        ? value.chips.map((chip, at) => (
            <span key={at} className={chipClass(chip)}>
              {chip.text}
            </span>
          ))
        : text || t("Leer", "Empty")}
    </span>
  );
}

// The second step (#1885): the record's properties with their values.
function RecordProperties({ record, onBack, onPick }: { record: RecordHit; onBack: () => void; onPick: (fieldId: string) => void }) {
  const t = useT();
  const listId = useId();
  const [found, setFound] = useState<RecordProperty[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(null);
    loadProperties(record.id, record.rowId)
      .then((properties) => current && setFound(properties))
      .catch((e) => current && setFailed(e));
    return () => {
      current = false;
    };
  }, [record.id, record.rowId, attempt]);
  const term = query.trim().toLowerCase();
  const shown = (found || []).filter((p) => !term || p.property.toLowerCase().includes(term));
  const index = Math.min(active, Math.max(0, shown.length - 1));
  const optionId = (i: number) => `${listId}-option-${i}`;
  useEffect(() => {
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);
  const label = t("Eigenschaften", "Properties");
  return (
    <>
    <div className="reference-list">
      <div className="reference-properties-head">
        <button type="button" className="icon-button" onClick={onBack} aria-label={t("Zurück zu den Einträgen", "Back to the records")}>
          <ArrowLeft />
        </button>
        <input
          className="input"
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={`${listId}-list`}
          aria-autocomplete="list"
          aria-activedescendant={shown.length ? optionId(index) : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (shown.length) setActive((index + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (shown[index]) onPick(shown[index].id);
            } else if (e.key === "ArrowLeft" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
              e.preventDefault();
              onBack();
            }
          }}
          placeholder={t("Eigenschaft suchen …", "Search properties …")}
          aria-label={t("Eigenschaft suchen", "Search properties")}
        />
      </div>
      <div id={`${listId}-list`} role="listbox" aria-label={label} aria-busy={!found && failed === null}>
        {shown.map((p, i) => {
          return (
            <button
              key={p.id}
              type="button"
              role="option"
              id={optionId(i)}
              className="reference-property"
              aria-selected={i === index}
              data-active={i === index}
              onMouseMove={() => i !== index && setActive(i)}
              onClick={() => onPick(p.id)}
            >
              <span className="reference-property-name">{p.property}</span>
              <PropertyValue value={p} />
            </button>
          );
        })}
      </div>
      {!found && failed === null && <p className="muted reference-hint" role="status">{t("Wird geladen …", "Loading …")}</p>}
      {found && !shown.length && <p className="muted reference-hint" role="status">{t("Keine passende Eigenschaft.", "No matching property.")}</p>}
    </div>
    {failed !== null && <LoadFailed size="sm" name={label} error={failed} onRetry={() => setAttempt((n) => n + 1)} />}
    </>
  );
}

// What the server finds for the dialog, a moment after the last letter
// (`url`: null while there is nothing to ask). The hits so far stay until
// the next answer; a search that failed is not one without hits.
export type ServerSearch = { loading: boolean; failed: boolean; retry: () => void };
const NO_ANSWER = { url: null, hits: [], failed: false };
export function useServerHits<Answer, Hit>(url: string | null, delay: number, hitsOf: (answer: Answer) => Hit[]): ServerSearch & { hits: Hit[] } {
  const [answered, setAnswered] = useState<{ url: string | null; hits: Hit[]; failed: boolean }>(NO_ANSWER);
  const [attempt, setAttempt] = useState(0);
  const read = useRef(hitsOf);
  useEffect(() => {
    read.current = hitsOf;
  });
  useEffect(() => {
    if (!url) {
      setAnswered(NO_ANSWER);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      api<Answer>(url)
        .then((answer) => active && setAnswered({ url, hits: read.current(answer), failed: false }))
        .catch(() => active && setAnswered({ url, hits: [], failed: true }));
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [url, delay, attempt]);
  return {
    hits: answered.hits,
    loading: !!url && answered.url !== url,
    failed: !!url && answered.failed,
    retry: () => {
      setAnswered(NO_ANSWER);
      setAttempt((n) => n + 1);
    },
  };
}

// Records for the mention dialog: the workspace search (kind "row") finds
// them and leaves out what the person may not read.
function useRecordReferences(workspaceId: string | undefined, query: string, exclude?: string) {
  const term = query.trim();
  return useServerHits(workspaceId && term ? `/api/search?workspace=${workspaceId}&kind=row&q=${encodeURIComponent(term)}` : null, 200, (found: (RecordHit & { rowId?: string })[]) => {
    const seen = new Set<string>();
    return found
      .filter((hit): hit is RecordHit => {
        if (!hit.rowId || hit.rowId === exclude || seen.has(hit.rowId)) return false;
        seen.add(hit.rowId);
        return true;
      })
      .slice(0, 20);
  });
}
// Files for the mention dialog (#947): the media library's search by name,
// images and documents (no videos or sound), only what the person may read.
function useFileReferences(workspaceId: string | undefined, query: string) {
  const term = query.trim();
  return useServerHits(workspaceId && term ? `/api/media?${new URLSearchParams({ workspace: workspaceId, q: term })}` : null, 250, (found: { items: FileHit[] }) =>
    found.items.filter((f) => f.kind !== "video" && f.kind !== "audio").slice(0, 8),
  );
}
function RecordReferences({
  hits,
  query,
  labelId,
  option,
  onProperties,
}: {
  hits: RecordHit[];
  query: string;
  labelId: string;
  option: (key: string) => ReferenceOptionProps;
  // Opens a record's properties (#1885).
  onProperties?: (hit: RecordHit) => void;
}) {
  const t = useT();
  if (query.trim() && !hits.length) return null;
  return (
    <div role="group" aria-labelledby={labelId}>
      <h3 id={labelId} role="presentation">{t("Einträge", "Records")}</h3>
      {!query.trim() && <p className="muted reference-hint">{t("Tippe, um Einträge aus Datenbanken zu finden.", "Type to find records in databases.")}</p>}
      {hits.map((hit) => {
        const row = (
          <button key={hit.rowId} {...option(`record:${hit.rowId}`)}>
            <PageIcon name={shownPageIcon(hit.icon, "record")} />
            <span>
              {hit.title || t("Ohne Titel", "Untitled")}
              {hit.alias && <span className="alias-hit"> · {hit.alias}</span>}
              {hit.pageTitle && <small className="muted"> · {hit.pageTitle}</small>}
            </span>
          </button>
        );
        if (!onProperties) return row;
        const label = t("Eigenschaft einfügen", "Insert a property");
        return (
          <div key={hit.rowId} className="reference-record" role="presentation">
            {row}
            {/* In a list of options only options are allowed; the arrow keys
                pass over it (→ does the same). */}
            <button type="button" role="option" aria-selected={false} className="reference-more" tabIndex={-1} aria-label={label} title={label} onClick={() => onProperties(hit)}>
              <CaretRight />
            </button>
          </div>
        );
      })}
    </div>
  );
}
