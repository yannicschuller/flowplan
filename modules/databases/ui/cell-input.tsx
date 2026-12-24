"use client";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { util } from "zod";
import { choiceChipClass, optionColor } from "@/modules/database-model/option-colors";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useState, useEffectEvent, useRef, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { isCellNumber, isEmptyValue } from "@/modules/database-model/empty-value";
import { isRequired } from "@/modules/database-model/field-required";
import { InlineText } from "@/modules/ui/ui/inline-text";
import { fieldUnit, ratingMax, stripUnit } from "@/modules/database-model/field-format";
import { parseNumber } from "@/modules/database-model/table-database";
import { numberDraft, parseNumberInput } from "@/modules/database-model/number-input";
import { useDecimalSeparator, useNotANumber } from "@/modules/database-model/ui/number-text-input";
import DateInput from "@/modules/ui/ui/date-input";
import { useInlineCell } from "./inline-cell-editor";
import { cellText } from "@/modules/database-model/database";
import {
  fileIdOf,
  fileLabel,
  fileRefSchema,
  fileUrls,
  MAX_CELL_FILES,
} from "@/modules/database-model/file-cells";
import type { Field, Row, MemberProfile } from "@/modules/shared/types";
import { useSprints } from "./sprint-context";
import { aliasList } from "@/modules/shared/aliases";
import { isLinkField } from "@/modules/database-model/cell-links";
import { LinkInput } from "./link-cell";
import { TagCellInput } from "./tag-cell-input";
import { OptionInput, type CreateOption } from "./option-picker";
import { isMultiPerson, personIds } from "@/modules/database-model/person-values";
import { PageIcon, reportError } from "@/modules/ui/ui/ui";
import { searchRelation } from "@/modules/databases/relation-search";
import { useRelationFilter, type RelationFilterSource } from "./use-relation-filter";
import { ClockCounterClockwise, Cube, Eye, PencilSimple, Plus } from "@phosphor-icons/react";
import { isModelName } from "@/modules/files/model-formats";
import { isHtmlName } from "@/modules/files/html-files";
import { openHtml } from "@/modules/viewers/ui/html-viewer";
import { isPreviewableSheet } from "@/modules/files/sheet-files";
import { openSheet } from "@/modules/viewers/ui/sheet-viewer";
import { isPreviewableOffice } from "@/modules/files/office-files";
import { openOffice } from "@/modules/viewers/ui/office-viewer";
import { fileImageProps } from "./file-image-viewer";
import { FileNameField } from "@/modules/files/ui/file-name-field";
import { onFileRenamed as subscribeFileRenamed } from "@/modules/files/ui/file-rename";
import { openFileVersions } from "@/modules/files/ui/file-version-requests";
import { OfficeEditLink } from "@/modules/files/ui/office-edit-link";
type RelationRow = Pick<Row, "id" | "cells" | "icon">;
// The records of a relation's database that can be made in its picker (#1517):
// the database's name and what creates one there; true once it is there. The
// id is the picker's, so trying the same title again never makes a second one.
export type RelationCreate = { database: string; create: (id: string, title: string) => Promise<boolean> };
export type CellFile = { url: string; name: string; mime: string };
// The editor of formatted text (#126) loads with the first text cell that
// is edited (TipTap is shared with the comment composer's chunk). Without a
// connection it may not load (no offline copy on this device): the cell then
// takes the plain text field instead of taking the whole view down, and the
// next edit tries again.
const loadRichTextEditor = () => import("./rich-text-editor");
let richTextEditor: Awaited<ReturnType<typeof loadRichTextEditor>>["default"] | null = null;
function subscribeRichTextEditor(receive: (editor: typeof richTextEditor) => void) {
  let live = true;
  loadRichTextEditor().then(
    (m) => {
      richTextEditor = m.default;
      if (live) receive(m.default);
    },
    () => { if (live) receive(null); },
  );
  return () => { live = false; };
}
function useRichTextEditor(wanted: boolean) {
  const [editor, setEditor] = useState(() => richTextEditor);
  const [failed, setFailed] = useState(false);
  useSubscription(() => {
    const stop = wanted && !editor && subscribeRichTextEditor((loaded) => {
      if (loaded) setEditor(() => loaded);
      else setFailed(true);
    });
    return () => { if (stop) stop(); };
  }, [wanted, editor]);
  return { editor, failed };
}
// The label around a CellInput – or, for a date, a group that looks the same:
// a <label> passes taps on the date's buttons ("Datum entfernen", the time
// switch) to the date input in WebKit, which opens the picker instead.
// Tag-backed multi-selects (chips with remove buttons) are no <label> either:
// a tap on "+ Tag" would remove the first tag.
// People of a property with "Mehrere Personen" (#535) neither, nor a
// relation's picker: a tap beside its filter would go to the search.
export function FieldLabel({ field, children }: { field: Pick<Field, "type" | "tagOptions" | "multiPerson">; children: ReactNode }) {
  return field.type === "date" || field.type === "relation" || (field.type === "multiselect" && field.tagOptions) || isMultiPerson(field) ? <div className="field-group">{children}</div> : <label>{children}</label>;
}
// A stored record's value (`keepRequired`): a required property (#443,
// modules/database-model/field-required.ts) that has a value is not offered empty – a select
// has no empty choice, the picker no ✕ for the last option – and an edit
// that would clear it anyway (a text deleted) is not saved: the field
// shows the value again with the server's message. Values already empty
// may stay so. Forms and bulk changes leave it out.
export function CellInput({ keepRequired, ...props }: ComponentProps<typeof CellInputBody> & { keepRequired?: boolean }) {
  const t = useT();
  const { field, value, onChange } = props;
  const keep = !!keepRequired && isRequired(field) && !isEmptyValue(value, field.type);
  const [refused, setRefused] = useState<{ value: unknown } | null>(null);
  // Remounting the editor shows the stored value again.
  const [reset, setReset] = useState(0);
  if (refused && !Object.is(refused.value, value)) setRefused(null);
  // The pickers interpret false as a failed save. Report thrown errors here
  // too, since the editor may already have closed when the request fails.
  const change: typeof onChange = (next) => {
    if (keep && isEmptyValue(next, field.type)) {
      setRefused({ value });
      setReset((n) => n + 1);
      return undefined;
    }
    setRefused(null);
    try {
      const result = onChange(next);
      if (result && util.getParsedType(result) === "promise") return result.catch((error) => {
        reportError(error);
        return false;
      });
    } catch (error) {
      reportError(error);
      return Promise.resolve(false);
    }
  };
  return (
    <>
      <CellInputBody key={reset} {...props} keep={keep} onChange={change} />
      {refused && keep && (
        <span className="cell-required-error block [font-size:var(--text-sm)] text-(--required-missing) whitespace-normal" role="alert">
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
  me,
  dateGrid,
  related,
  disabled,
  onChange,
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
  keep = false,
}: {
  // A required property's value that may not become empty (CellInput).
  keep?: boolean;
  // Select and multi-select values with the search (#423,
  // modules/databases/ui/option-picker.tsx) – in the database's own views; `create`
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
  // A formatted text property (#126, modules/shared/inline-markdown.ts) edited with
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
  upload?: (file: File) => Promise<string>;
  files?: CellFile[];
  // Text fields: what an empty field says (default "Empty", as in a table).
  placeholder?: string;
  commit?: "change" | "blur";
  field: Field;
  value: unknown;
  members: (Pick<MemberProfile, "id" | "name"> & Partial<Pick<MemberProfile, "email">>)[];
  // The reader: "(You)" in the person list, and first.
  me?: string;
  // A date in a table cell's popover: the month grid shown at once; "Today"
  // in its foot when there is no "Now" (a date without time, #904).
  dateGrid?: boolean;
  related: Record<string, RelationRow[]>;
  disabled?: boolean;
  onChange: (v: Row["cells"][string]) => void | Promise<CommandAnswer>;
}) {
  const t = useT();
  const sprints = useSprints();
  const inCell = useInlineCell();
  const rich = useRichTextEditor(f.type === "text" && !!formatted);
  // Numbers are typed as text (#1411): a decimal comma counts whatever the
  // browser's language; what cannot be read is marked, never saved.
  const decimal = useDecimalSeparator();
  const notANumber = useNotANumber();
  const isNumber = f.type === "number";
  const readNumber = (text: string) => (text.trim() === "" ? null : parseNumberInput(text, decimal));
  const stored = isNumber ? numberDraft(value, decimal) : cellText(value);
  const [edit, setEdit] = useState<{ text: string; source: string | null } | null>(null);
  // A previous save can arrive while the next edit is still being typed.
  // Only follow the stored value once the current draft has been submitted.
  // A number typed as "1,50" stays as typed when it is the value.
  if (edit && edit.source !== null && edit.source !== stored)
    setEdit(isNumber && edit.text.trim() !== "" && readNumber(edit.text) === value ? { ...edit, source: stored } : null);
  const draft = edit?.text ?? stored;
  const numberInvalid = isNumber && draft.trim() !== "" && readNumber(draft) === null;
  const numberInput = useRef<HTMLInputElement>(null);
  useLayoutSync(() => {
    numberInput.current?.setCustomValidity(numberInvalid ? notANumber : "");
  }, [numberInvalid, notANumber]);
  // What was typed into a plain field (commit "blur") and not saved yet.
  type PlainValue = string | string[] | number | null;
  const unsaved = useRef<{ value: PlainValue } | null>(null);
  const typed = (text: string, next: PlainValue) => {
    setEdit({ text, source: commit === "change" ? stored : null });
    if (commit === "change") return onChange(next);
    unsaved.current = { value: next };
  };
  // Plain fields saved on blur: Enter saves too and, without a change, ends
  // the edit (a table cell closes) – as in the other cell editors.
  // Escape in an edited cell (#711) drops what was typed and ends the edit.
  const discarded = useRef(false);
  const enterSaves = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    // The cell's editor (modules/databases/ui/inline-cell-editor.tsx) closes on it.
    if (e.key === "Escape" && inCell) {
      discarded.current = true;
      unsaved.current = null;
      return;
    }
    if (e.key !== "Enter" || commit !== "blur") return;
    e.preventDefault();
    e.currentTarget.blur();
    if (isNumber ? !numberInvalid && readNumber(draft) === (value ?? null) : draft === stored) onCancel?.();
  };
  // They also save when they unmount: a record closed with Escape or a
  // click outside removes the field without a blur.
  const saveOnClose = useEffectEvent((pending: PlainValue) => onChange(pending));
  useSubscription(() => {
    const pending = unsaved;
    return () => {
      const edit = pending.current;
      pending.current = null;
      if (edit) saveOnClose(edit.value)?.catch((error) => reportError(error));
    };
  }, []);
  const blurred = (v: PlainValue) => {
    unsaved.current = null;
    if (discarded.current) return;
    if (commit === "blur") {
      if (edit) setEdit({ text: draft, source: stored });
      return onChange(v);
    }
  };
  if (f.type === "date")
    return (
      <DateInput
        name={f.name}
        value={value}
        disabled={disabled}
        onChange={onChange}
        commit={commit}
        allowTime={!f.noTime}
        calendar={dateGrid ? "open" : "closed"}
      />
    );
  if (f.type === "number" && f.rollupDisplay === "rating") {
    const max = ratingMax(f),
      current = isCellNumber(value) ? value : 0;
    return (
      <span className="rating-input" role="radiogroup" aria-label={f.name}>
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={current === n}
            aria-label={n === 1 ? t("1 Stern", "1 star") : t(`${n} Sterne`, `${n} stars`)}
            className={n <= current ? "on" : ""}
            disabled={disabled}
            // Choosing the current rating again clears it.
            onClick={() => onChange(current === n ? null : n)}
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
        key={f.id}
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
        rows={related[f.relationPage || ""]}
        value={Array.isArray(value) ? value : []}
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
  // "Mehrere Personen" (#535): the members as chips with ✕ and a search; a
  // person opened in a table cell takes the same list (avatars, search,
  // "(You)") with one value.
  if (isMultiPerson(f) || (f.type === "person" && editing))
    return (
      <OptionInput
        field={f}
        value={value}
        disabled={disabled}
        editing={editing}
        keep={keep}
        people={members.map((u) => ({ id: u.id, name: u.name, email: u.email, you: !!me && u.id === me }))}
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
    const options =
      f.type === "person"
        ? members.map((u) => ({ id: u.id, name: u.name }))
        : (f.options || []).map((s) => ({ id: s, name: s }));
    return (
      <Select
        aria-label={f.name}
        disabled={disabled}
        autoFocus={!!editing}
        value={f.type === "person" ? (personIds(value)[0] ?? "") : cellText(value)}
        onChange={(e) => onChange(e.target.value)}
      >
        {!keep && <option value="">{t("Auswählen …", "Select …")}</option>}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
    );
  }
  // The workspace's tags as options (#79).
  if (f.type === "multiselect" && f.tagOptions)
    return <TagCellInput field={f} value={value} disabled={disabled} onChange={onChange} />;
  if (f.type === "multiselect")
    return (
      <div className="multi-options">
        {(f.options || []).map((o) => (
          <label className="checkbox-label" key={o}>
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
        ))}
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
        onChange={(e) => typed(e.target.value, aliasList(e.target.value))}
        onKeyDown={enterSaves}
        onBlur={() => blurred(aliasList(draft))}
      />
    );
  if (f.type === "checklist") {
    const items: { text: string; done: boolean }[] = Array.isArray(value) ? value : [];
    return (
      <div className="cell-checklist">
        {items.map((item, i) => (
          <label className="checkbox-label" key={i}>
            <input
              type="checkbox"
              disabled={disabled}
              checked={item.done}
              onChange={(e) =>
                onChange(
                  items.map((x, j) =>
                    i === j ? { ...x, done: e.target.checked } : x,
                  ),
                )
              }
            />
            {item.text}
          </label>
        ))}
        {!disabled && (
          <input
            placeholder={t("Punkt hinzufügen, dann Enter", "Add an item, then Enter")}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              const input = e.currentTarget, text = input.value;
              if (!text || input.readOnly) return;
              const result = onChange([...items, { text, done: false }]);
              if (!result) {
                input.value = "";
                return;
              }
              input.readOnly = true;
              result.then((saved) => {
                input.readOnly = false;
                if (saved !== false && saved !== null && input.value === text) input.value = "";
              }).catch((error) => {
                input.readOnly = false;
                reportError(error);
              });
            }}
          />
        )}
      </div>
    );
  }
  if (f.type === "text" && formatted && !rich.failed)
    return rich.editor ? (
      <rich.editor
        value={stored}
        label={f.name}
        placeholder={placeholder ?? t("Leer", "Empty")}
        disabled={disabled}
        commit={commit}
        multiline={multiline}
        autoFocus={!!editing}
        onChange={onChange}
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
      onPaste={
        unit
          ? (e) => {
              const text = e.clipboardData.getData("text");
              const stripped = stripUnit(text, f);
              const n = stripped === text ? null : parseNumber(stripped);
              if (n === null) return;
              e.preventDefault();
              return typed(numberDraft(n, decimal), n);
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
        if (isNumber && e.target.value.trim() !== "" && readNumber(e.target.value) === null) {
          // Not a number: nothing is saved, the input says so.
          setEdit({ text: e.target.value, source: commit === "change" ? stored : null });
          unsaved.current = null;
          return;
        }
        return typed(e.target.value, isNumber ? readNumber(e.target.value) : e.target.value);
      }}
      onKeyDown={enterSaves}
      onBlur={() => {
        if (numberInvalid) {
          unsaved.current = null;
          return;
        }
        return blurred(isNumber ? readNumber(draft) : draft);
      }}
    />
  );
  // Outside a table cell the message shows under the input.
  const error = numberInvalid && !inCell && (
    <span className="field-error number-input-error" role="alert">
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
      <span className="number-unit-input flex items-center gap-fixed-6 min-w-[0]">
        {input}
        <span className="number-unit flex-none text-secondary-text whitespace-nowrap" aria-hidden="true">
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
  rows?: RelationRow[];
  value: string[];
  disabled?: boolean;
  // One record only (parent record of subtasks).
  single?: boolean;
  // Only for people who may create records in the related database (#1517).
  create?: RelationCreate;
  // By the related database's properties (#1694); opens with the conditions
  // of the property's settings (#1709), changes last while the picker is open.
  filter?: RelationFilterSource;
  members: Pick<MemberProfile, "id" | "name">[];
  // A value that is saved with others later (bulk change, quick add): once
  // the picker is gone, so is what the value belonged to.
  draft?: boolean;
  onChange: (value: string[]) => void | ReturnType<CommandRunner>;
}) {
  const t = useT();
  const [query, setQuery] = useState(""),
    [limit, setLimit] = useState(50);
  const key = JSON.stringify(value);
  const [picked, setPicked] = useState<{ key: string; ids: string[] } | null>(null),
    [pending, setPending] = useState(false);
  if (picked && picked.key !== key) setPicked(null);
  const selection = picked?.ids ?? value;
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
  // was loaded again. Kept when the picker closes meanwhile: the new record
  // still joins what was linked last, not what was linked when it started.
  const latest = useRef({ key, selection, onChange, open: true });
  useLayoutSync(() => {
    latest.current = { key, selection, onChange, open: true };
    return () => {
      latest.current = { ...latest.current, open: false };
    };
  }, [key, selection, onChange]);
  // What was linked while the picker is open stays in the list whatever the
  // filter says, also once it is unticked.
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const filter = useRelationFilter(disabled && filterSource ? { ...filterSource, initial: undefined } : filterSource, given?.length ?? 0);
  async function change(next: string[]) {
    setKept((ids) => new Set([...ids, ...selection, ...next]));
    const now = latest.current;
    setPicked({ key: now.key, ids: next });
    setPending(true);
    try {
      const result = await now.onChange(next);
      if (result === null || result === false) setPicked(null);
    } catch (error) {
      setPicked(null);
      reportError(error);
    } finally {
      setPending(false);
    }
  }
  const rows: RelationRow[] | undefined = given && [
    ...given,
    ...made.filter((m) => !given.some((r) => r.id === m.id)).map((m) => ({ id: m.id, cells: { title: m.title } })),
  ];
  const found = searchRelation(
    rows || [],
    query,
    (r) => cellText(r.cells.title),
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
      if (!(await create.create(record.id, record.title))) throw new Error("");
      attempt.current = null;
      setMade((list) => [...list, record]);
      if (!latest.current.open && draft) return;
      // The text stays: the list shows the new record, ticked.
      const now = latest.current.selection;
      await change(single ? [record.id] : [...now.filter((id) => id !== record.id), record.id]);
    } catch (e) {
      const reason = e instanceof Error ? e.message : "";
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
        disabled={disabled || pending || creating}
        checked={selection.includes(r.id)}
        onChange={(e) =>
          change(
            e.target.checked
              ? single
                ? [r.id]
                : [...selection, r.id]
              : selection.filter((v) => v !== r.id),
          )
        }
      />
      {/* The record's own icon, as in the relation cell (#190). */}
      {r.icon && <PageIcon name={r.icon} size={15} className="relation-icon" />}
      {cellText(r.cells.title) || t("Ohne Titel", "Untitled")}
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
      if (!e.repeat) createRecord().catch(reportError);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('input[type="search"], .relation-options input:not(:disabled), .relation-create')];
    const at = stops.findIndex((stop) => stop === e.target);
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
            {t(`„${cellText(found.hidden.cells.title)}“ gibt es schon, passt aber nicht zum Filter.`, `“${cellText(found.hidden.cells.title)}” already exists but does not match the filter.`)}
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
          className="relation-create mt-1 flex min-h-(--control-md) w-full items-center justify-start gap-2 rounded-sm border-0 bg-transparent px-2 py-1 text-start text-sm text-foreground hover:bg-hover aria-busy:cursor-progress aria-busy:text-secondary-text pointer-coarse:min-h-(--control-touch)"
          type="button"
          aria-disabled={creating || pending || undefined}
          aria-busy={creating || undefined}
          // The focus stays in the search: a table cell's editor closes once
          // the focus leaves it (Safari does not focus a clicked button).
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { createRecord().catch(reportError); }}
        >
          <Plus size={14} className="flex-none text-secondary-text" aria-hidden="true" />
          <span className="min-w-0 wrap-anywhere">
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
          disabled={disabled || pending || creating || !rows}
          // The second click of a double click on "+ Create", which stood here.
          onClick={(e) => { if (e.detail <= 1) change([]).catch(reportError); }}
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
  upload?: (file: File) => Promise<string>;
  files: CellFile[];
  onChange: (v: string[]) => void | ReturnType<CommandRunner>;
}) {
  const t = useT();
  const urls = fileUrls(value);
  const [link, setLink] = useState(""),
    [busy, setBusy] = useState<"upload" | "save" | null>(null),
    [unattached, setUnattached] = useState<{ urls: string[]; blocked: boolean } | null>(null),
    [error, setError] = useState(""),
    // Renaming a file in place (#1138): the one being renamed, and the new
    // names until the database's files are fetched again.
    [renaming, setRenaming] = useState<string | null>(null),
    [renamed, setRenamed] = useState<Record<string, string>>({});
  useSubscription(() => subscribeFileRenamed((file) => setRenamed((current) => ({ ...current, [file.url]: file.name }))), []);
  const names = new Map(files.map((file) => [file.url, renamed[file.url] ?? file.name]));
  const image = (url: string) =>
    files.find((file) => file.url === url)?.mime.startsWith("image/") ||
    (!fileIdOf(url) && /\.(png|jpe?g|gif|webp|avif)$/i.test(url));
  const full = urls.length >= MAX_CELL_FILES;
  const limitError = t("Zu viele Dateien.", "Too many files.");
  const saveError = t("Konnte nicht gespeichert werden.", "Could not be saved.");
  const group = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  function save(next: string[], done?: (saved: boolean) => void) {
    const result = onChange(next);
    const finish = (saved: boolean) => {
      setBusy(null);
      done?.(saved);
    };
    if (!result) return finish(true);
    setBusy("save");
    result.then((saved) => finish(saved !== false && saved !== null)).catch((error) => {
      setBusy(null);
      reportError(error);
    });
  }
  // Uploads already completed before a failure need only the cell write
  // retried. Merge with the current files in case the record has changed.
  function attach(added: string[]) {
    const pending = added.filter((url) => !urls.includes(url));
    const tooMany = urls.length + pending.length > MAX_CELL_FILES;
    if (!group.current) {
      if (pending.length) reportError(tooMany ? limitError : saveError);
      return;
    }
    const blocked = !!disabled || tooMany;
    setUnattached(pending.length ? { urls: pending, blocked } : null);
    if (!pending.length || blocked) {
      setBusy(null);
      return;
    }
    save([...urls, ...pending], (saved) => {
      if (saved) setUnattached(null);
    });
  }
  const attachUploaded = useRef(attach);
  const registerGroup = (element: HTMLDivElement | null) => {
    group.current = element;
    if (element) attachUploaded.current = attach;
  };
  const missing = unattached?.urls.filter((url) => !urls.includes(url)) ?? [];
  const overLimit = urls.length + missing.length > MAX_CELL_FILES;
  function add() {
    if (busy) return;
    const parsed = fileRefSchema.safeParse(link.trim());
    if (!parsed.success) {
      setError(t("Bitte einen vollständigen http(s)-Link eingeben.", "Please enter a complete http(s) link."));
      return;
    }
    setError("");
    if (urls.includes(parsed.data)) setLink("");
    else save([...urls, parsed.data], (saved) => {
      if (saved) setLink("");
    });
  }
  return (
    <div ref={registerGroup} className="files-input display-grid gap-fixed-8 min-w-[0]" role="group" aria-label={name}>
      {urls.length > 0 && (
        <ul>
          {urls.map((url) => (
            <li key={url}>
              {image(url) && (
                <img src={url} alt="" className="file-thumb w-fixed-32 h-fixed-32 object-cover rounded-[theme(--spacing-fixed-4)] shrink-0" />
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
                  className="file-preview-button inline-flex shrink-0 items-center gap-fixed-4 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-8)]"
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
                  className="file-preview-button inline-flex shrink-0 items-center gap-fixed-4 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-8)]"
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
                  className="file-preview-button inline-flex shrink-0 items-center gap-fixed-4 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-8)]"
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
                  disabled={!!busy}
                  onClick={() => save(urls.filter((u) => u !== url))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && !full && (
        <div className="files-actions flex flex-wrap gap-fixed-6 items-center">
          {upload && (
            <>
              {/* A real button (#712): the hidden file input in a <label>
                  could not be reached with the keyboard. */}
              <button
                type="button"
                className="button compact"
                disabled={!!busy || !!missing.length}
                onClick={() => fileInput.current?.click()}
              >
                {busy === "upload" ? t("Wird hochgeladen …", "Uploading …") : t("Datei hochladen", "Upload file")}
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                tabIndex={-1}
                disabled={!!busy || !!missing.length}
                aria-label={t(`${name}: Datei hochladen`, `${name}: upload file`)}
                onChange={async (event) => {
                  const chosen = [...(event.target.files || [])].slice(
                    0,
                    MAX_CELL_FILES - urls.length,
                  );
                  event.target.value = "";
                  if (!chosen.length) return;
                  setBusy("upload");
                  setError("");
                  const added: string[] = [];
                  try {
                    for (const file of chosen) added.push(await upload(file));
                  } catch (e) {
                    const message = e instanceof Error && e.message ? e.message : t("Upload fehlgeschlagen.", "Upload failed.");
                    if (!group.current) return reportError(message);
                    setError(message);
                  }
                  attachUploaded.current(added);
                }}
              />
            </>
          )}
          <input
            type="url"
            aria-label={t(`${name}: Link einfügen`, `${name}: insert link`)}
            placeholder={t("Link einfügen (https://…)", "Insert link (https://…)")}
            value={link}
            readOnly={!!busy}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                add();
              }
            }}
          />
          <button
            type="button"
            className="button compact"
            disabled={!!busy || !link.trim()}
            onClick={add}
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
      {overLimit && <p className="error" role="alert">{limitError}</p>}
      {disabled && unattached?.blocked && !overLimit && missing.length > 0 && <p className="error" role="alert">{saveError}</p>}
      {!disabled && !busy && !overLimit && missing.length > 0 && (
        <button type="button" className="button compact" onClick={() => attach(missing)}>
          {t("Erneut versuchen", "Retry")}
        </button>
      )}
    </div>
  );
}
