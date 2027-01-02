"use client";
import { singleKeyOff } from "@/lib/keymap";
import { OptionChecks, OptionItems } from "./option-groups";
import { choiceChipClass, optionColor } from "@/lib/option-colors";
import { useT } from "./i18n";
import { focusKeys, tabStop } from "./choice-keys";
import { Select } from "./select";
import { useState, useEffect, useId, useRef, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { isEmptyValue } from "@/lib/empty-value";
import { InlineText } from "./inline-text";
import { fieldUnit, ratingMax, stripUnit } from "@/lib/field-format";
import { parseNumber } from "@/lib/table-database";
import { numberDraft, parseNumberInput } from "@/lib/number-input";
import { useDecimalSeparator, useNotANumber } from "./number-text-input";
import DateInput from "./date-input";
import { useInlineCell } from "./inline-cell-editor";
import { ChecklistInput } from "./checklist-input";
import { cellText } from "@/lib/database";
import {
  fileIdOf,
  fileLabel,
  fileRefSchema,
  fileUrls,
  MAX_CELL_FILES,
} from "@/lib/file-cells";
import type { Field, Row, User } from "@/lib/types";
import { useSprints } from "./sprint-context";
import { aliasList } from "@/lib/aliases";
import { linkedTitle } from "@/lib/cell-label";
import { isLinkField } from "@/lib/cell-links";
import { LinkInput } from "./link-cell";
import { TagCellInput } from "./tag-cell-input";
import { OptionInput, type CreateOption } from "./option-picker";
import { isMultiPerson, personIds } from "@/lib/person-values";
import { PageIcon } from "./ui";
import type { RelationOrder } from "@/lib/relation-order";
import { searchRelation } from "@/lib/relation-search";
import { useRelationFilter, type RelationFilterSource } from "./use-relation-filter";
import { ClockCounterClockwise, Cube, Eye, PencilSimple, Plus } from "@phosphor-icons/react";
import { isModelName } from "@/lib/model-formats";
import { isHtmlName } from "@/lib/html-files";
import { openHtml } from "./html-viewer";
import { isPreviewableSheet } from "@/lib/sheet-files";
import { openSheet } from "./sheet-viewer";
import { isPreviewableOffice } from "@/lib/office-files";
import { openOffice } from "./office-viewer";
import { fileImageProps } from "./file-image-viewer";
import { FileNameField } from "./file-name-field";
import { onFileRenamed } from "./file-rename";
import { openFileVersions } from "./file-versions";
import { OfficeEditLink } from "./office-edit-link";
import { sameCell } from "@/lib/row-patch";
import { smallPictureUrl } from "@/lib/small-picture-address";
import { isCancelled, type Watch } from "@/lib/progress-fetch";
import { UploadLines, useUploadLines } from "./upload-lines";
// The records of a relation's database that can be made in its picker (#1517):
// the database's name and what creates one there; true once it is there. The
// id is the picker's, so trying the same title again never makes a second one.
export type RelationCreate = { database: string; create: (id: string, title: string) => Promise<boolean> };
export type CellFile = { url: string; name: string; mime: string };
type UploadCell = (file: File, watch?: Watch) => Promise<string>;
// The editor of formatted text (#126) loads with the first text cell that
// is edited (TipTap is shared with the comment composer's chunk). Without a
// connection it may not load (no offline copy on this device): the cell then
// takes the plain text field instead of taking the whole view down, and the
// next edit tries again.
const loadRichTextEditor = () => import("./rich-text-editor");
let richTextEditor: Awaited<ReturnType<typeof loadRichTextEditor>>["default"] | null = null;
function useRichTextEditor(wanted: boolean) {
  const [editor, setEditor] = useState(() => richTextEditor);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted || editor) return;
    let live = true;
    loadRichTextEditor().then(
      (m) => {
        richTextEditor = m.default;
        if (live) setEditor(() => m.default);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [wanted, editor]);
  return { editor, failed };
}
// The label around a CellInput – or, for a date, a group that looks the same:
// a <label> passes taps on the date's buttons ("Datum entfernen", the time
// switch) to the date input in WebKit, which opens the picker instead.
// Tag-backed multi-selects (chips with remove buttons) are no <label> either:
// a tap on "+ Tag" would remove the first tag.
// People of a property with "Mehrere Personen" (#535) neither, nor a
// relation's picker: a tap beside its filter would go to the search; nor a
// checklist: a tap beside its fields would tick the first item.
export function FieldLabel({ field, children }: { field: Pick<Field, "type" | "tagOptions" | "multiPerson">; children: ReactNode }) {
  return field.type === "date" || field.type === "relation" || field.type === "checklist" || (field.type === "multiselect" && field.tagOptions) || isMultiPerson(field) ? <div className="field-group">{children}</div> : <label>{children}</label>;
}
// A stored record's value (`keepRequired`: the property is required in this
// record): a required property (#443,
// lib/field-required.ts) that has a value is not offered empty – a select
// has no empty choice, the picker no ✕ for the last option – and an edit
// that would clear it anyway (a text deleted) is not saved: the field
// shows the value again with the server's message. Values already empty
// may stay so. Forms and bulk changes leave it out.
export function CellInput({ keepRequired, ...props }: Omit<ComponentProps<typeof CellInputBody>, "onChange" | "onTyping"> & {
  keepRequired?: boolean;
  // `from`: what a typed value was made on.
  onChange: (v: unknown, from?: { value: unknown }) => void | Promise<unknown>;
}) {
  const t = useT();
  const { field, value, onChange } = props;
  const keep = !!keepRequired && !isEmptyValue(value, field.type);
  const [refused, setRefused] = useState(false);
  // The value the text being typed was made on. The editor keeps it – and
  // with it what is typed – when somebody else changes the value meanwhile;
  // which one counts is asked with the save (`onChange`'s second argument).
  const started = useRef<{ value: unknown } | null>(null);
  const [frozen, setFrozen] = useState<{ value: unknown } | null>(null);
  // One's own last save, until it is the value shown.
  const own = useRef<{ value: unknown } | null>(null);
  useEffect(() => void (own.current = null), [value]);
  const typing = (from: { value: unknown } | null) => {
    if (from && started.current) return;
    started.current = from && (own.current ?? from);
    setFrozen(started.current && { value: from!.value });
  };
  // Remounting the editor shows the stored value again.
  const [reset, setReset] = useState(0);
  useEffect(() => setRefused(false), [value]);
  const change = (next: unknown) => {
    const from = started.current;
    typing(null);
    if (keep && isEmptyValue(next, field.type)) {
      setRefused(true);
      setReset((n) => n + 1);
      return undefined;
    }
    setRefused(false);
    // Typed and taken back: nothing to save over another value.
    if (from && sameCell(next, from.value)) return undefined;
    const mine = (own.current = { value: next });
    const result = onChange(next, from ?? undefined);
    void Promise.resolve(result).then(
      () => own.current === mine && (own.current = null),
      () => {},
    );
    return result;
  };
  return (
    <>
      <CellInputBody key={reset} {...props} value={frozen ? frozen.value : value} keep={keep} onChange={change} onTyping={typing} />
      {refused && keep && (
        <span className="cell-required-error" role="alert">
          {t(`„${field.name}“ ist ein Pflichtfeld und kann nicht leer sein.`, `“${field.name}” is required and cannot be empty.`)}
        </span>
      )}
    </>
  );
}
function CellInputBody({
  field: f,
  value,
  members,
  related,
  schemas,
  disabled,
  onChange,
  onTyping,
  commit = "blur",
  upload,
  files = [],
  placeholder,
  links = false,
  editing,
  onCancel,
  formatted,
  multiline = false,
  optionPicker,
  relationCreate,
  relationFilter,
  relationOrder,
  keep = false,
  describedBy,
  autoComplete,
}: {
  // Forms: the explanation of the question, and what the browser may fill in.
  describedBy?: string;
  autoComplete?: string;
  // A required property's value that may not become empty (CellInput).
  keep?: boolean;
  // Select and multi-select values with the search (#423,
  // components/option-picker.tsx) – in the database's own views; `create`
  // for people who may change its properties. Left out (forms, bulk
  // changes, shared records): the plain list and checkboxes.
  optionPicker?: { create?: CreateOption };
  // "+ Create …" in a relation's picker (#1517), for people who may create
  // records in the related database. Left out for forms, shared records and
  // page properties.
  relationCreate?: RelationCreate;
  // The filter in a relation's picker (#1694). Left out for forms and shared
  // records, whose readers do not see the related database itself.
  relationFilter?: RelationFilterSource;
  // The order set on a relation (#2137): its records as the picker lists them.
  relationOrder?: RelationOrder;
  // A formatted text property (#126, lib/inline-markdown.ts) edited with
  // its formatting. Left out for the title, page properties and forms
  // (answers are plain text; the server escapes them).
  formatted?: boolean;
  // Rich text: Enter makes a line break (the record) instead of ending the
  // edit (a table cell).
  multiline?: boolean;
  // Link properties (url, email, phone) as links with a pencil to edit
  // (records, list editors, table cells); forms keep the plain input.
  links?: boolean;
  // With links: open in the input, focused (a table cell that was clicked).
  editing?: boolean;
  // With links: the edit ended without a change (Escape and the like).
  onCancel?: () => void;
  // Uploads a file to the database page and returns its URL.
  upload?: UploadCell;
  files?: CellFile[];
  // Text fields: what an empty field says (default "Empty", as in a table).
  placeholder?: string;
  commit?: "change" | "blur";
  field: Field;
  value: unknown;
  members: User[];
  related: Record<string, Row[]>;
  // The properties of the related databases: what their records are called
  // where the title is a person or a date.
  schemas?: Record<string, Field[]>;
  disabled?: boolean;
  onChange: (v: unknown) => void | Promise<unknown>;
  onTyping: (from: { value: unknown } | null) => void;
}) {
  const t = useT();
  const sprints = useSprints();
  const inCell = useInlineCell();
  const rich = useRichTextEditor(f.type === "text" && !!formatted);
  // Numbers are typed as text (#1411): a decimal comma counts whatever the
  // browser's language; what cannot be read is marked, never saved.
  const decimal = useDecimalSeparator();
  const notANumber = useNotANumber();
  const errorId = useId();
  const isNumber = f.type === "number";
  const shown = (v: unknown) => (isNumber ? numberDraft(v, decimal) : cellText(v));
  const readNumber = (text: string) => (text.trim() === "" ? null : parseNumberInput(text, decimal));
  const [draft, setDraft] = useState(() => shown(value));
  // What was typed into a plain field (commit "blur") and not saved yet.
  const unsaved = useRef<{ value: unknown } | null>(null);
  const type = (next: unknown) => {
    unsaved.current = { value: next };
    onTyping({ value });
  };
  useEffect(() => {
    // A number typed as "1,50" stays as typed when it is the value.
    setDraft((d) => (isNumber && d.trim() !== "" && readNumber(d) === value ? d : shown(value)));
    unsaved.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, decimal]);
  const numberInvalid = isNumber && draft.trim() !== "" && readNumber(draft) === null;
  const numberInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    numberInput.current?.setCustomValidity(numberInvalid ? notANumber : "");
  }, [numberInvalid, notANumber]);
  // Plain fields saved on blur: Enter saves too and, without a change, ends
  // the edit (a table cell closes) – as in the other cell editors.
  // Escape in an edited cell (#711) drops what was typed and ends the edit.
  const discarded = useRef(false);
  const enterSaves = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    // The cell's editor (components/inline-cell-editor.tsx) closes on it.
    if (e.key === "Escape" && inCell) {
      discarded.current = true;
      unsaved.current = null;
      return;
    }
    if (e.key !== "Enter" || commit !== "blur") return;
    e.preventDefault();
    e.currentTarget.blur();
    if (isNumber ? !numberInvalid && readNumber(draft) === (value ?? null) : draft === cellText(value)) onCancel?.();
  };
  // They also save when they unmount: a record closed with Escape or a
  // click outside removes the field without a blur.
  const latestChange = useRef(onChange);
  useEffect(() => {
    latestChange.current = onChange;
  });
  useEffect(
    () => () => {
      if (unsaved.current) void latestChange.current(unsaved.current.value);
    },
    [],
  );
  const blurred = (v: unknown) => {
    unsaved.current = null;
    if (discarded.current) return;
    if (commit === "blur") onChange(v);
  };
  if (f.type === "date")
    return (
      <DateInput
        name={f.name}
        value={value}
        disabled={disabled}
        onChange={onChange}
        onTyping={onTyping}
        commit={commit}
        allowTime={!f.noTime}
      />
    );
  if (f.type === "number" && f.rollupDisplay === "rating") {
    const max = ratingMax(f),
      current = typeof value === "number" ? value : 0;
    return (
      <span
        className="rating-input"
        role="radiogroup"
        aria-label={f.name}
        // Choosing saves: the arrow keys only move, Enter or Space chooses,
        // 0 or Delete clears.
        onKeyDown={(e) => {
          if (!["0", "Delete", "Backspace"].includes(e.key) || e.ctrlKey || e.metaKey || e.altKey || singleKeyOff(e)) return focusKeys(e);
          e.preventDefault();
          e.stopPropagation();
          if (current && !disabled) void onChange(null);
        }}
      >
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={current === n}
            // An imported 3.5, or 7 of what are 5 stars by now, has a Tab stop too.
            tabIndex={tabStop(n - 1, Math.min(max, Math.round(current)) - 1)}
            aria-label={n === 1 ? t("1 Stern", "1 star") : t(`${n} Sterne`, `${n} stars`)}
            className={n <= current ? "on" : ""}
            disabled={disabled}
            // Choosing the current rating again clears it.
            title={current === n && !disabled ? t("Noch einmal klicken entfernt die Bewertung", "Click again to remove the rating") : undefined}
            onClick={() => void onChange(current === n ? null : n)}
          >
            ★
          </button>
        ))}
      </span>
    );
  }
  if (f.type === "checkbox")
    return (
      <input
        type="checkbox"
        aria-label={f.name}
        disabled={disabled}
        checked={!!value}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  if (f.type === "files")
    return (
      <FilesInput
        name={f.name}
        value={value}
        disabled={disabled}
        upload={upload}
        files={files}
        onChange={onChange}
      />
    );
  if (f.type === "relation") {
    return (
      <RelationPicker
        key={f.id}
        name={f.name}
        rows={relationOrder?.rows ?? related[f.relationPage || ""]}
        titleOf={(r) => linkedTitle(r, f.relationPage, { members, related, schemas, t })}
        value={Array.isArray(value) ? (value as string[]) : []}
        disabled={disabled}
        single={!!f.parent}
        create={relationCreate}
        filter={relationFilter}
        members={members}
        draft={commit === "change"}
        onChange={onChange}
      />
    );
  }
  if (f.type === "sprint")
    return (
      <Select aria-label={f.name} disabled={disabled} autoFocus={!!editing} value={cellText(value)} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("Backlog (kein Sprint)", "Backlog (no sprint)")}</option>
        {sprints
          .filter((s) => s.state !== "closed" || s.id === value)
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.state === "active" ? t(" (läuft)", " (active)") : ""}
            </option>
          ))}
      </Select>
    );
  // "Mehrere Personen" (#535): the members as chips with ✕ and a search.
  if (isMultiPerson(f))
    return (
      <OptionInput
        field={f}
        value={value}
        disabled={disabled}
        editing={editing}
        keep={keep}
        people={members.map((u) => ({ id: u.id, name: u.name }))}
        onChange={onChange}
        onCancel={onCancel}
      />
    );
  if (optionPicker && (f.type === "select" || (f.type === "multiselect" && !f.tagOptions)))
    return (
      <OptionInput
        field={f}
        value={value}
        disabled={disabled}
        editing={editing}
        create={optionPicker.create}
        keep={keep}
        onChange={onChange}
        onCancel={onCancel}
      />
    );
  if (["select", "person"].includes(f.type)) {
    return (
      <Select
        aria-label={f.name}
        disabled={disabled}
        autoFocus={!!editing}
        value={f.type === "person" ? (personIds(value)[0] ?? "") : cellText(value)}
        onChange={(e) => onChange(e.target.value)}
      >
        {!keep && <option value="">{t("Auswählen …", "Select …")}</option>}
        {f.type === "person" ? (
          members.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))
        ) : (
          <OptionItems field={f} />
        )}
      </Select>
    );
  }
  // The workspace's tags as options (#79).
  if (f.type === "multiselect" && f.tagOptions)
    return <TagCellInput field={f} value={value} disabled={disabled} onChange={onChange} />;
  if (f.type === "multiselect")
    return (
      <div className="multi-options">
        <OptionChecks
          field={f}
          item={(o) => (
            <label className="checkbox-label">
              <input
                type="checkbox"
                disabled={disabled}
                checked={Array.isArray(value) && value.includes(o)}
                onChange={(e) =>
                  onChange(
                    e.target.checked
                      ? [...(Array.isArray(value) ? value : []), o]
                      : (Array.isArray(value) ? value : []).filter(
                          (s) => s !== o,
                        ),
                  )
                }
              />
              {/* A coloured option as its chip (#242). */}
              {optionColor(f, o) ? <span className={choiceChipClass(f, o)}>{o}</span> : o}
            </label>
          )}
        />
      </div>
    );
  // Aliases: other names, separated by commas.
  if (f.type === "aliases")
    return (
      <input
        aria-label={f.name}
        disabled={disabled}
        autoFocus={!!editing}
        value={draft}
        placeholder={placeholder ?? t("z. B. PAC, Pompe à chaleur", "e.g. PAC, heat pump")}
        title={t("Andere Namen, durch Kommas getrennt – @-Erwähnungen und die Suche finden den Eintrag auch darüber.", "Other names, separated by commas – @ mentions and search find the record by them too.")}
        onChange={(e) => {
          setDraft(e.target.value);
          if (commit === "change") onChange(aliasList(e.target.value));
          else type(aliasList(e.target.value));
        }}
        onKeyDown={enterSaves}
        onBlur={() => blurred(aliasList(draft))}
      />
    );
  if (f.type === "checklist")
    return <ChecklistInput name={f.name} value={value} disabled={disabled} autoFocus={!!editing} dropOnEscape={inCell} onChange={onChange} onTyping={onTyping} />;
  if (f.type === "text" && formatted && !rich.failed)
    return rich.editor ? (
      <rich.editor
        value={typeof value === "string" ? value : cellText(value)}
        label={f.name}
        placeholder={placeholder ?? t("Leer", "Empty")}
        disabled={disabled}
        commit={commit}
        multiline={multiline}
        autoFocus={!!editing}
        onChange={onChange}
        onTyping={onTyping}
        onCancel={onCancel}
      />
    ) : (
      <span className="rich-text-input loading">
        <InlineText value={value} links={false} />
      </span>
    );
  if (links && isLinkField(f.type))
    return (
      <LinkInput
        type={f.type}
        name={f.name}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        editing={editing}
        onTyping={onTyping}
        onChange={onChange}
        onCancel={onCancel}
      />
    );
  // Own unit of a number property (#522): shown after the input, never
  // typed; "12 kg" pasted into it reads as 12.
  const unit = f.type === "number" ? fieldUnit(f) : "";
  const input = (
    <input
      aria-label={unit ? `${f.name} (${unit})` : f.name}
      aria-describedby={[describedBy, numberInvalid && !inCell && errorId].filter(Boolean).join(" ") || undefined}
      autoComplete={autoComplete}
      onPaste={
        unit
          ? (e) => {
              const text = e.clipboardData.getData("text");
              const stripped = stripUnit(text, f);
              const n = stripped === text ? null : parseNumber(stripped);
              if (n === null) return;
              e.preventDefault();
              setDraft(numberDraft(n, decimal));
              if (commit === "change") onChange(n);
              else type(n);
            }
          : undefined
      }
      ref={isNumber ? numberInput : undefined}
      inputMode={isNumber ? "decimal" : undefined}
      aria-invalid={numberInvalid || undefined}
      title={numberInvalid ? notANumber : undefined}
      type={
        f.type === "email"
            ? "email"
            : f.type === "url"
              ? "url"
              : f.type === "phone"
                ? "tel"
                : "text"
      }
      disabled={disabled}
      autoFocus={!!editing}
      value={draft}
      placeholder={placeholder ?? t("Leer", "Empty")}
      onChange={(e) => {
        setDraft(e.target.value);
        if (isNumber && e.target.value.trim() !== "" && readNumber(e.target.value) === null) {
          // Not a number: nothing is saved, the input says so.
          if (commit === "blur") onTyping({ value });
          unsaved.current = null;
          return;
        }
        const next = isNumber ? readNumber(e.target.value) : e.target.value;
        if (commit === "change") onChange(next);
        else type(next);
      }}
      onKeyDown={enterSaves}
      onBlur={() => {
        if (numberInvalid) {
          unsaved.current = null;
          return;
        }
        blurred(isNumber ? readNumber(draft) : draft);
      }}
    />
  );
  // Outside a table cell the message shows under the input.
  const error = numberInvalid && !inCell && (
    <span className="field-error number-input-error" id={errorId} role="alert">
      {notANumber}
    </span>
  );
  if (!unit)
    return error ? (
      <>
        {input}
        {error}
      </>
    ) : (
      input
    );
  return (
    <>
      <span className="number-unit-input">
        {input}
        <span className="number-unit" aria-hidden="true">
          {unit}
        </span>
      </span>
      {error}
    </>
  );
}

function RelationPicker({
  name,
  rows: given,
  titleOf,
  value,
  disabled,
  single = false,
  create,
  filter: filterSource,
  members,
  draft = false,
  onChange,
}: {
  name: string;
  rows?: Row[];
  titleOf: (row: Pick<Row, "cells">) => string;
  value: string[];
  disabled?: boolean;
  // One record only (parent record of subtasks).
  single?: boolean;
  // Only for people who may create records in the related database (#1517).
  create?: RelationCreate;
  // By the related database's properties (#1694); opens with the conditions
  // of the property's settings (#1709), changes last while the picker is open.
  filter?: RelationFilterSource;
  members: User[];
  // A value that is saved with others later (bulk change, quick add): once
  // the picker is gone, so is what the value belonged to.
  draft?: boolean;
  onChange: (value: string[]) => void | Promise<unknown>;
}) {
  const t = useT();
  const [query, setQuery] = useState(""),
    [limit, setLimit] = useState(50);
  const [selection, setSelection] = useState(value),
    [pending, setPending] = useState(false);
  const [creating, setCreating] = useState(false),
    [failure, setFailure] = useState(""),
    // Records made here, until the reloaded view brings them.
    [made, setMade] = useState<{ id: string; title: string }[]>([]);
  // Set before the next render: a double click or a held Enter asks twice.
  const busy = useRef(false);
  const attempt = useRef<{ id: string; title: string } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const online = useOnline();
  // As last rendered: creating takes a moment, in which the record's data
  // was loaded again.
  const latest = useRef({ selection, onChange });
  latest.current = { selection, onChange };
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => setSelection(value), [value]);
  // What was linked while the picker is open stays in the list whatever the
  // filter says, also once it is unticked.
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const filter = useRelationFilter(disabled && filterSource ? { ...filterSource, initial: undefined } : filterSource, given?.length ?? 0);
  async function change(next: string[]) {
    setKept((ids) => new Set([...ids, ...selection, ...next]));
    setSelection(next);
    setPending(true);
    try {
      const result = await latest.current.onChange(next);
      if (result === null || result === false) setSelection(value);
    } catch {
      setSelection(value);
    } finally {
      setPending(false);
    }
  }
  const rows: Pick<Row, "id" | "icon" | "cells">[] | undefined = given && [
    ...given,
    ...made.filter((m) => !given.some((r) => r.id === m.id)).map((m) => ({ id: m.id, cells: { title: m.title } })),
  ];
  const found = searchRelation(
    rows || [],
    query,
    titleOf,
    filter.within && { within: filter.within, keep: new Set([...kept, ...selection]) },
  );
  const filtered = filter.opening ? [] : found.matches;
  const outside = filter.opening ? [] : found.outside;
  // Not without a connection: the new record could not be shown anywhere.
  const newTitle = rows && create && online && !disabled ? found.create : undefined;
  async function createRecord() {
    if (!newTitle || !create || busy.current || pending) return;
    busy.current = true;
    // Reached by keyboard, "+ Create" goes away with the focus on it.
    if (document.activeElement?.classList.contains("relation-create")) search.current?.focus({ preventScroll: true });
    setCreating(true);
    setFailure("");
    const record = attempt.current?.title === newTitle ? attempt.current : { id: crypto.randomUUID(), title: newTitle };
    attempt.current = record;
    try {
      if (!(await create.create(record.id, record.title))) throw new Error();
      attempt.current = null;
      setMade((list) => [...list, record]);
      if (!alive.current && draft) return;
      // The text stays: the list shows the new record, ticked.
      const now = latest.current.selection;
      await change(single ? [record.id] : [...now.filter((id) => id !== record.id), record.id]);
    } catch (e) {
      const reason = (e as Error).message;
      setFailure(t(`„${record.title}“ wurde nicht erstellt.`, `“${record.title}” was not created.`) + (reason ? ` ${reason}` : ""));
    } finally {
      busy.current = false;
      setCreating(false);
    }
  }
  const option = (r: Pick<Row, "id" | "icon" | "cells">) => (
    <label className="checkbox-label" key={r.id}>
      <input
        type="checkbox"
        disabled={disabled}
        // Not disabled while it saves: the box would lose the focus, and a
        // table cell's editor hears Escape and clicks elsewhere through it.
        aria-disabled={pending || creating || undefined}
        checked={selection.includes(r.id)}
        onChange={(e) => {
          if (pending || creating) return;
          void change(
            e.target.checked
              ? single
                ? [r.id]
                : [...selection, r.id]
              : selection.filter((v) => v !== r.id),
          );
        }}
      />
      {/* The record's own icon, as in the relation cell (#190). */}
      {r.icon && <PageIcon name={r.icon} size={15} className="relation-icon" />}
      {titleOf(r) || t("Ohne Titel", "Untitled")}
    </label>
  );
  // ↓ and ↑ move through the search, the records and "+ Create", Enter in the
  // search creates when nothing else is found.
  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Enter" && e.target === search.current) {
      if (!newTitle || filtered.length || filter.opening) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void createRecord();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input[type="search"], .relation-options input:not(:disabled), .relation-create')];
    const at = stops.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    stops[(at + (e.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length].focus();
  }
  return (
    // tabIndex: Safari does not focus a clicked button or checkbox; the focus
    // then goes here instead of leaving the picker, which would close a table
    // cell's editor.
    <div className="relation-picker" tabIndex={-1} onKeyDown={keyDown}>
      <input
        ref={search}
        type="search"
        aria-label={t(`${name}: Einträge suchen`, `${name}: search records`)}
        placeholder={t("Einträge suchen …", "Search records …")}
        value={query}
        disabled={disabled || !rows}
        // Not disabled meanwhile: the field keeps the focus.
        readOnly={pending || creating}
        onChange={(e) => {
          setQuery(e.target.value);
          setLimit(50);
          setFailure("");
        }}
      />
      {/* Not without a connection: the server judges the conditions. */}
      {rows && filterSource && !disabled && (online || filter.group.rules.length > 0) && (
        <filterSource.Bar
          name={name}
          source={filterSource}
          group={filter.group}
          onChange={(group) => {
            filter.setGroup(group);
            setLimit(50);
          }}
          members={members}
          error={filter.error}
          onRetry={filter.retry}
          search={search}
        />
      )}
      <small aria-live="polite">
        {selection.length} {t("ausgewählt", "selected")}
        {!rows
          ? t(" · Datenbank nicht zugänglich", " · database not accessible")
          : filter.loading
            ? ` · ${t("Filter wird angewendet …", "Applying filter …")}`
            : ` · ${filtered.length === 1 ? t("1 Treffer", "1 match") : t(`${filtered.length} Treffer`, `${filtered.length} matches`)}`}
      </small>
      <div className="relation-options">
        {filtered.slice(0, limit).map(option)}
        {filter.opening ? null : found.hidden ? (
          <p className="muted" role="status">
            {t(`„${titleOf(found.hidden)}“ gibt es schon, passt aber nicht zum Filter.`, `“${titleOf(found.hidden)}” already exists but does not match the filter.`)}
          </p>
        ) : (
          rows && !filtered.length && <p className="muted">{t("Keine passenden Einträge.", "No matching records.")}</p>
        )}
        {/* Linked records the filter hides: still there to be unlinked. */}
        {outside.length > 0 && (
          <div role="group" aria-label={t("Passt nicht zum Filter", "Not matching the filter")}>
            <p className="muted relation-outside" aria-hidden="true">
              {t("Passt nicht zum Filter", "Not matching the filter")}
            </p>
            {outside.slice(0, limit).map(option)}
          </div>
        )}
      </div>
      {/* Below the scrolling list, so it shows however many records match. */}
      {newTitle && create && (
        <button
          className="relation-create"
          type="button"
          aria-disabled={creating || pending || undefined}
          aria-busy={creating || undefined}
          // The focus stays in the search: a table cell's editor closes once
          // the focus leaves it (Safari does not focus a clicked button).
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void createRecord()}
        >
          <Plus size={14} aria-hidden="true" />
          <span>
            {create.database
              ? t(`„${newTitle}“ in ${create.database} erstellen`, `Create “${newTitle}” in ${create.database}`)
              : t(`„${newTitle}“ erstellen`, `Create “${newTitle}”`)}
          </span>
        </button>
      )}
      {failure && (
        <p className="error field-error" role="alert">
          {failure}
        </p>
      )}
      {Math.max(filtered.length, outside.length) > limit && (
        <button
          className="button"
          type="button"
          onClick={() => setLimit(limit + 50)}
        >
          {t("Weitere Einträge anzeigen", "Show more records")}
        </button>
      )}
      {selection.length > 0 && (
        <button
          className="button"
          type="button"
          disabled={disabled || !rows}
          aria-disabled={pending || creating || undefined}
          // The second click of a double click on "+ Create", which stood here.
          // The button goes away with the last link: the search takes the focus.
          onClick={(e) => {
            if (e.detail > 1 || pending || creating) return;
            search.current?.focus({ preventScroll: true });
            void change([]);
          }}
        >
          {t("Auswahl leeren", "Clear selection")}
        </button>
      )}
    </div>
  );
}
// Whether this device has a connection.
function useOnline() {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener("online", changed);
      window.addEventListener("offline", changed);
      return () => {
        window.removeEventListener("online", changed);
        window.removeEventListener("offline", changed);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

function FilesInput({
  name,
  value,
  disabled,
  upload,
  files,
  onChange,
}: {
  name: string;
  value: unknown;
  disabled?: boolean;
  upload?: UploadCell;
  files: CellFile[];
  onChange: (v: unknown) => void | Promise<unknown>;
}) {
  const t = useT();
  const urls = fileUrls(value);
  const [link, setLink] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    // Renaming a file in place (#1138): the one being renamed, and the new
    // names until the database's files are fetched again.
    [renaming, setRenaming] = useState<string | null>(null),
    [renamed, setRenamed] = useState<Record<string, string>>({});
  useEffect(() => onFileRenamed((file) => setRenamed((current) => ({ ...current, [file.url]: file.name }))), []);
  const names = new Map(files.map((file) => [file.url, renamed[file.url] ?? file.name]));
  const image = (url: string) =>
    files.find((file) => file.url === url)?.mime.startsWith("image/") ||
    (!fileIdOf(url) && /\.(png|jpe?g|gif|webp|avif)$/i.test(url));
  const latest = useRef(urls);
  latest.current = urls;
  const full = urls.length >= MAX_CELL_FILES;
  const uploads = useUploadLines();
  const fileInput = useRef<HTMLInputElement>(null);
  async function add() {
    const parsed = fileRefSchema.safeParse(link.trim());
    if (!parsed.success) {
      setError(t("Bitte einen vollständigen http(s)-Link eingeben.", "Please enter a complete http(s) link."));
      return;
    }
    setError("");
    setLink("");
    if (!urls.includes(parsed.data)) await onChange([...urls, parsed.data]);
  }
  return (
    <div className="files-input" role="group" aria-label={name}>
      {urls.length > 0 && (
        <ul>
          {urls.map((url) => (
            <li key={url}>
              {image(url) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={smallPictureUrl(url, 96, fileLabel(url, names))} alt="" className="file-thumb" />
              )}
              {/* A 3D file (#384): the link opens the 3D viewer. */}
              {!image(url) && isModelName(fileLabel(url, names)) && <Cube size={16} aria-hidden className="file-model-icon" />}
              {/* An uploaded image opens the in-app viewer (#928, file-image-viewer.tsx). */}
              {renaming === url && fileIdOf(url) ? (
                <FileNameField fileId={fileIdOf(url)!} name={fileLabel(url, names)} onDone={() => setRenaming(null)} />
              ) : (
                <a href={url} target="_blank" rel="noreferrer noopener" {...(fileIdOf(url) ? fileImageProps(files.find((file) => file.url === url)?.mime) : {})}>
                  {fileLabel(url, names)}
                </a>
              )}
              {/* An HTML file (#398): its sandboxed preview (the link opens it too). */}
              {fileIdOf(url) && isHtmlName(fileLabel(url, names)) && (
                <button
                  type="button"
                  className="file-preview-button"
                  onClick={() => openHtml(url, fileLabel(url, names))}
                  aria-label={t(`Vorschau von ${fileLabel(url, names)}`, `Preview of ${fileLabel(url, names)}`)}
                >
                  <Eye size={13} aria-hidden />
                  {t("Vorschau", "Preview")}
                </button>
              )}
              {/* A spreadsheet (#402): the read-only table viewer (the link opens it too). */}
              {fileIdOf(url) && isPreviewableSheet(fileLabel(url, names)) && (
                <button
                  type="button"
                  className="file-preview-button"
                  onClick={() => openSheet(url, fileLabel(url, names))}
                  aria-label={t(`Vorschau von ${fileLabel(url, names)}`, `Preview of ${fileLabel(url, names)}`)}
                >
                  <Eye size={13} aria-hidden />
                  {t("Vorschau", "Preview")}
                </button>
              )}
              {/* A presentation or text document (#562): the content preview (the link opens it too). */}
              {fileIdOf(url) && isPreviewableOffice(fileLabel(url, names)) && (
                <button
                  type="button"
                  className="file-preview-button"
                  onClick={() => openOffice(url, fileLabel(url, names))}
                  aria-label={t(`Vorschau von ${fileLabel(url, names)}`, `Preview of ${fileLabel(url, names)}`)}
                >
                  <Eye size={13} aria-hidden />
                  {t("Vorschau", "Preview")}
                </button>
              )}
              {/* An office server edits it (#1664), or shows what has no preview here. */}
              {fileIdOf(url) && (
                <OfficeEditLink src={url} name={fileLabel(url, names)} className="file-preview-button" view={!isPreviewableOffice(fileLabel(url, names)) && !isPreviewableSheet(fileLabel(url, names))} />
              )}
              {/* Its stored name (#1138): an uploaded file of this database. */}
              {!disabled && renaming !== url && fileIdOf(url) && names.has(url) && (
                <button
                  type="button"
                  className="icon-button"
                  title={t("Umbenennen", "Rename")}
                  aria-label={t(`${fileLabel(url, names)} umbenennen`, `Rename ${fileLabel(url, names)}`)}
                  onClick={() => setRenaming(url)}
                >
                  <PencilSimple size={13} aria-hidden />
                </button>
              )}
              {!disabled && fileIdOf(url) && names.has(url) && (
                <button
                  type="button"
                  className="icon-button"
                  title={t("Versionen", "Versions")}
                  aria-label={t(`Versionen von ${fileLabel(url, names)}`, `Versions of ${fileLabel(url, names)}`)}
                  onClick={() => openFileVersions({ id: fileIdOf(url)!, name: fileLabel(url, names) })}
                >
                  <ClockCounterClockwise size={13} aria-hidden />
                </button>
              )}
              {!disabled && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t(`${fileLabel(url, names)} entfernen`, `Remove ${fileLabel(url, names)}`)}
                  onClick={() => onChange(urls.filter((u) => u !== url))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <UploadLines of={uploads} />
      {!disabled && !full && (
        <div className="files-actions">
          {upload && (
            <>
              {/* A real button (#712): the hidden file input in a <label>
                  could not be reached with the keyboard. */}
              <button
                type="button"
                className="button compact"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                {busy ? t("Wird hochgeladen …", "Uploading …") : t("Datei hochladen", "Upload file")}
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                tabIndex={-1}
                disabled={busy}
                aria-label={t(`${name}: Datei hochladen`, `${name}: upload file`)}
                onChange={async (event) => {
                  const chosen = [...(event.target.files || [])].slice(
                    0,
                    MAX_CELL_FILES - urls.length,
                  );
                  event.target.value = "";
                  if (!chosen.length) return;
                  setBusy(true);
                  setError("");
                  const added: string[] = [];
                  const refused: string[] = [];
                  // One that fails or is cancelled does not hold up the others.
                  for (const file of chosen)
                    try {
                      added.push(await uploads.run(file.name, file.size, (watch) => upload(file, watch)));
                    } catch (e) {
                      if (isCancelled(e)) continue;
                      const reason = (e as Error).message;
                      refused.push(chosen.length > 1 && !reason.includes(file.name) ? `${file.name}: ${reason}` : reason);
                    }
                  setError(refused.join(" "));
                  setBusy(false);
                  // To what the cell holds now: one can go on working in it.
                  if (added.length) await onChange([...latest.current, ...added].slice(0, MAX_CELL_FILES));
                }}
              />
            </>
          )}
          <input
            type="url"
            aria-label={t(`${name}: Link einfügen`, `${name}: insert link`)}
            placeholder={t("Link einfügen (https://…)", "Insert link (https://…)")}
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void add();
              }
            }}
          />
          <button
            type="button"
            className="button compact"
            disabled={!link.trim()}
            onClick={() => void add()}
          >
            {t("Hinzufügen", "Add")}
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
