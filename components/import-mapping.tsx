"use client";
// The mapping step of a database's CSV and Excel import (#779,
// lib/import-mapping.ts), loaded with the first import
// (components/database-view.tsx). Each column of the file with where it
// goes: the property of its name, a new property of the type its values
// have, or nowhere – the person can point it at any property instead. New
// properties only for whoever may change the properties (the server checks
// it again, rows.import). When every column is named like a property (a
// CSV exported from Flowplan) nothing is asked: the import goes ahead.
// A column can also go into the ticket number (#1087): the preview says how
// many numbers are kept, and the old values can be kept in a copy. One
// column can go into the records' content (#1096).
// A file of more than one batch (lib/import-batches.ts) shows how far the
// import is ("12.000 von 70.000 Einträgen") and can be cancelled between
// two batches.
// Into a database that has records already, the step also asks how
// (#1175, lib/import-keys.ts): "Neue Einträge hinzufügen" (as before) or
// "Bestehende aktualisieren (nach Schlüsselspalte)" – a column whose values
// identify a record (an order number) updates the matching records, with a
// preview of what is updated, added and skipped before anything happens.
// So it is asked also when every column has its property.
// A column that goes into a relation finds its records by their title, or
// (#1268, lib/import-relations.ts) by another property of the related
// database – an e-mail address, a user name –, chosen under the column, with
// a preview of the values that find no record or several (those links stay
// empty; nothing is created in the other database). When such a column has
// values no record has as its title, the step is asked even if every
// column has its property.
// Values a number, date or checkbox property cannot hold are named before
// anything is imported (lib/import-unread.ts): the person imports without
// them or cancels.
import { useEffect, useMemo, useRef, useState } from "react";
import { IMPORT_BATCH_ROWS, type ImportProgress } from "@/lib/import-batches";
import {
  applyMapping,
  chooseTarget,
  importIdentity,
  importTargets,
  mappingNeeded,
  NEW_FIELD_TYPES,
  proposeMapping,
  ticketColumnValues,
  ticketField,
  type ColumnTarget,
  type ImportRows,
  type NewFieldType,
} from "@/lib/import-mapping";
import { fileKeys, importPreview, isKeyField, type FileKeys, type MatchAnswer, type RelationMatchAnswer } from "@/lib/import-keys";
import { unreadValues, type UnreadValues } from "@/lib/import-unread";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { importBegun, rowsImport } from "@/lib/unfinished-imports";
import type { Field } from "@/lib/types";
import { useT } from "./i18n";
import { Select } from "./select";
import { TicketTakeover, useTicketPreview, type TakeoverChoice } from "./ticket-numbers";
import { skippedReasons, summaryLine } from "./import-summary";
import { confirmDanger } from "./confirm-dialog";
import { importAgain } from "./import-again";
import { Modal } from "./ui";

// `match`: update records by a key column (#1175) instead of only adding.
export type ImportMatchChoice = { fieldId: string; addMissing: boolean; clearEmpty: boolean };
export type MappedImport = ImportRows & {
  newFields: Field[];
  ticket?: { fieldId: string; values: string[] };
  contents?: (string | null)[];
  match?: ImportMatchChoice;
  // Relations matched by another property (#1268): relation property id →
  // property id of its database.
  relationMatch?: Record<string, string>;
};
// The keys of the file as the import reads them, and what the server says
// about them (rows.import.match).
export type MatchPreview = (mapped: MappedImport, fieldId: string) => Promise<{ keys: string[]; answer: MatchAnswer }>;
// What the values of a relation column would link, matched by a property of
// the related database (rows.import.relations).
export type RelationPreview = (fieldId: string, propertyId: string, values: string[]) => Promise<RelationMatchAnswer>;

// Asks about the values of `records` that cannot be read, if there are any:
// true to import without them, false when every value can be read, null to
// import nothing. `row`: which row of the file a record is, from 0.
export type AskUnread = (fields: Field[], records: readonly Record<string, unknown>[], row: (index: number) => number) => Promise<boolean | null>;

const valueOf = (target: ColumnTarget) =>
  target.kind === "field" ? `field:${target.fieldId}` : target.kind === "new" ? `new:${target.type}` : target.kind;
const targetOf = (value: string): ColumnTarget =>
  value === "ticket"
    ? { kind: "ticket" }
    : value === "content"
    ? { kind: "content" }
    : value.startsWith("field:")
    ? { kind: "field", fieldId: value.slice(6) }
    : value.startsWith("new:") && (NEW_FIELD_TYPES as readonly string[]).includes(value.slice(4))
      ? { kind: "new", type: value.slice(4) as NewFieldType }
      : { kind: "skip" };

export default function ImportMapping({
  pageId,
  data,
  fields,
  canCreate,
  onImport,
  onClose,
  onError,
  previewMatch,
  relationProperties,
  previewRelations,
  relationTitlesMiss,
}: {
  pageId: string;
  // The file's rows by column name (parseCsvFile, sheetRecords).
  data: ImportRows;
  fields: Field[];
  // Whether new properties may be made (the person may change them).
  canCreate: boolean;
  // `progress` reports each batch; `signal` asks to stop before the next.
  // `identity`: the same for the same import started once more.
  onImport: (mapped: MappedImport, progress: (p: ImportProgress) => void, signal: AbortSignal, askUnread: AskUnread, identity: string) => Promise<void>;
  onClose: () => void;
  onError: (message: string) => void;
  // Set when the database has records and the person may change them: the
  // step then offers the update by a key column.
  previewMatch?: MatchPreview;
  // The properties of a relation's database it can be matched by besides
  // the title (the ones the person may read), and their preview (#1268).
  relationProperties?: (field: Field) => { title?: Field; properties: Field[] };
  previewRelations?: RelationPreview;
  // Whether some of these values of a relation column find no record by
  // its title: then the step is asked even when every column has its
  // property, so the person can choose another property to link by.
  relationTitlesMiss?: (field: Field, values: string[]) => boolean;
}) {
  const t = useT();
  const named = useMemo(() => ({ ...data, columns: data.columns.filter((c) => c.trim()) }), [data]);
  const [mappings, setMappings] = useState(() => proposeMapping(named, fields, canCreate));
  // Per column into a relation: the property its records are found by
  // (none: the title).
  const [relationBy, setRelationBy] = useState<Record<string, string>>({});
  const relationOf = (target: ColumnTarget) => {
    if (target.kind !== "field" || !relationProperties) return undefined;
    const field = fields.find((f) => f.id === target.fieldId);
    return field?.type === "relation" ? { field, ...relationProperties(field) } : undefined;
  };
  const relationMatch = () => {
    const out: Record<string, string> = {};
    for (const m of mappings) {
      const relation = relationOf(m.target);
      const by = relationBy[m.column];
      if (relation && by && relation.properties.some((f) => f.id === by)) out[relation.field.id] = by;
    }
    return Object.keys(out).length ? out : undefined;
  };
  const [needed] = useState(
    () =>
      mappingNeeded(named.columns, fields) ||
      !!previewMatch ||
      mappings.some((m) => {
        const relation = relationOf(m.target);
        return !!relation?.properties.length && !!relationTitlesMiss?.(relation.field, named.rows.slice(0, 1000).map((row) => row[m.column] ?? ""));
      }),
  );
  // The ticket number column (#1087): its values for the preview (long
  // ones hold no number), the copy of the old values and the prefix of a
  // new ticket number property.
  const ticketValues = useMemo(() => ticketColumnValues(mappings, named), [mappings, named]);
  const ticketMapping = mappings.find((m) => m.target.kind === "ticket");
  const ticketAnswer = useTicketPreview(
    pageId,
    ticketValues ? { numbers: ticketValues.map((v) => (v.trim().length > 40 ? null : v.trim())) } : null,
  );
  const [ticketChoice, setTicketChoice] = useState<TakeoverChoice>({ keep: true, keepOld: true });
  const [ticketPrefix, setTicketPrefix] = useState<string | undefined>(undefined);
  const ownTicket = ticketField(fields);
  const ticketOptions = () =>
    ticketMapping
      ? {
          ...(ticketChoice.keepOld ? { copyName: t(`${ticketMapping.column} (alt)`, `${ticketMapping.column} (old)`) } : {}),
          ...(!ownTicket && ticketPrefix ? { prefix: ticketPrefix } : {}),
        }
      : {};
  // The import mode (#1175): add (default) or update by a key column.
  const [mode, setMode] = useState<"add" | "update">("add");
  const [keyColumn, setKeyColumn] = useState<string | null>(null);
  const [addMissing, setAddMissing] = useState(true);
  const [clearEmpty, setClearEmpty] = useState(false);
  // The columns that can be the key: those that go into a property of one
  // value (text, number, date, select …).
  const keyCandidates = mappings.flatMap((m) => {
    if (m.target.kind !== "field") return [];
    const fieldId = m.target.fieldId;
    const field = fields.find((f) => f.id === fieldId);
    return field && isKeyField(field) ? [{ column: m.column, field }] : [];
  });
  const key = mode === "update" ? (keyCandidates.find((c) => c.column === keyColumn) ?? keyCandidates[0]) : undefined;
  const [match, setMatch] = useState<{ for: string; file: FileKeys; answer: MatchAnswer } | "error" | null>(null);
  const matchFor = key ? `${key.column}\u0000${key.field.id}` : "";
  useEffect(() => {
    if (!key || !previewMatch) return;
    let live = true;
    setMatch(null);
    previewMatch(applyMapping(mappings, named, fields, undefined), key.field.id)
      .then(({ keys, answer }) => live && setMatch({ for: matchFor, file: fileKeys(keys), answer }))
      .catch(() => live && setMatch("error"));
    return () => {
      live = false;
    };
    // `matchFor` stands for the key column and its property.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchFor]);
  const preview = match && match !== "error" && match.for === matchFor ? importPreview(match.file, match.answer, addMissing) : null;
  const matchChoice = (): ImportMatchChoice | undefined => (key ? { fieldId: key.field.id, addMissing, clearEmpty } : undefined);
  const [busy, setBusy] = useState(false);
  // A large file: how far it is, and whether cancel was asked for.
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [stopping, setStopping] = useState(false);
  const stop = useRef<AbortController | null>(null);
  // Closed while it imports: what is under way ends, nothing more is sent.
  const left = useRef(false);
  const leave = () => {
    left.current = true;
    stop.current?.abort();
    onClose();
  };
  // Values that cannot be read, while the person is asked about them.
  const [question, setQuestion] = useState<(UnreadValues & { answer: (skip: true | null) => void }) | null>(null);
  const askUnread: AskUnread = async (all, records, row) => {
    const found = unreadValues(all, records);
    if (!found.count) return false;
    return await new Promise<true | null>((answer) => setQuestion({ count: found.count, values: found.values.map((v) => ({ ...v, index: row(v.index) })), answer })).finally(() => setQuestion(null));
  };
  const run = async (mapped: MappedImport) => {
    setBusy(true);
    setStopping(false);
    const controller = new AbortController();
    stop.current = controller;
    const large = mapped.rows.length > IMPORT_BATCH_ROWS;
    const begin = () => setProgress(large ? { done: 0, total: mapped.rows.length } : null);
    begin();
    try {
      const identity = await importIdentity(mappings, named, fields, [mapped.match, mapped.relationMatch], ticketOptions());
      const scope = rowsImport(pageId, identity);
      if (!controller.signal.aborted && importBegun(scope)) {
        // It does not run while the person is asked.
        setProgress(null);
        if (!(await importAgain(scope))) return needed ? setBusy(false) : onClose();
        begin();
      }
      // A small file shows how far it is only while it waits for the server.
      await onImport(mapped, (p) => setProgress((shown) => (large || p.waiting || shown ? p : null)), controller.signal, askUnread, identity);
      if (!left.current) onClose();
    } catch (e) {
      onError((e as Error).message);
      // Without the step nothing stays open, and the file can be chosen again.
      if (!needed) return onClose();
      setBusy(false);
      setProgress(null);
      setStopping(false);
    }
  };
  const cancel = () => {
    setStopping(true);
    stop.current?.abort();
  };
  // Closing the progress is no answer yet: only its button stops at once.
  const askCancel = async () => {
    if (stopping) return;
    const text = t("Den Import abbrechen? Was schon importiert ist, bleibt.", "Cancel the import? What is already imported stays.");
    if (await confirmDanger(text, t("Import abbrechen", "Cancel import"), { dismiss: t("Weiter importieren", "Keep importing") })) cancel();
  };
  // Every column has its property: nothing to ask (once, also when React
  // runs the effect twice).
  const started = useRef(false);
  useEffect(() => {
    if (needed || started.current) return;
    started.current = true;
    void run(applyMapping(mappings, named, fields));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (question) return <UnreadQuestion found={question} onAnswer={question.answer} />;
  if (progress) {
    const count = (n: number) => n.toLocaleString(LOCALE_TAG);
    return (
      <Modal sheet open onClose={() => void askCancel()} title={t("Import läuft", "Importing")}>
        <div className="import-progress">
          <progress max={progress.total || 1} value={progress.done} aria-label={t("Fortschritt des Imports", "Import progress")} />
          <p role="status">
            {progress.waiting
              ? t("Keine Verbindung zum Server. Der Import versucht es weiter.", "No connection to the server. The import keeps trying.")
              : t(`${count(progress.done)} von ${count(progress.total)} Einträgen`, `${count(progress.done)} of ${count(progress.total)} records`)}
          </p>
          {progress.total > IMPORT_BATCH_ROWS && (
            <p className="muted small">
              {t(
                "Der Import geht in Schritten zu je 5.000 Einträgen. „Rückgängig“ gibt es dafür nicht: Den Stand vor dem Import findest du im Versionsverlauf der Datenbank.",
                "The import goes in steps of 5,000 records. It cannot be undone with “Undo”: the state before the import is in the database's version history.",
              )}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="button" onClick={cancel} disabled={stopping}>
              {stopping ? t("Wird abgebrochen …", "Cancelling …") : t("Abbrechen", "Cancel")}
            </button>
          </div>
        </div>
      </Modal>
    );
  }
  if (!needed) return null;
  const typeNames: Record<NewFieldType, string> = {
    text: t("Text", "Text"),
    number: t("Zahl", "Number"),
    date: t("Datum", "Date"),
    checkbox: t("Checkbox", "Checkbox"),
    url: "URL",
  };
  const targets = importTargets(fields);
  const used = mappings.filter((m) => m.target.kind !== "skip").length;
  const added = mappings.filter((m) => m.target.kind === "new").length;
  const contentMapping = mappings.find((m) => m.target.kind === "content");
  const records = data.rows.length;
  return (
    <Modal sheet open onClose={leave} title={t("Spalten zuordnen", "Match the columns")}>
      <form
        className="import-mapping"
        onSubmit={(e) => {
          e.preventDefault();
          const mapped = applyMapping(mappings, named, fields, undefined, mode === "update" ? {} : ticketOptions());
          const relations = relationMatch();
          const withRelations = relations ? { ...mapped, relationMatch: relations } : mapped;
          void run(mode === "update" ? { ...withRelations, match: matchChoice() } : withRelations);
        }}
      >
        {previewMatch && (
          <fieldset className="import-mode">
            <legend>{t("Art des Imports", "Kind of import")}</legend>
            <label className="checkbox-label">
              <input type="radio" name="import-mode" checked={mode === "add"} onChange={() => setMode("add")} disabled={busy} />
              {t("Neue Einträge hinzufügen", "Add new records")}
            </label>
            <label className="checkbox-label">
              <input type="radio" name="import-mode" checked={mode === "update"} onChange={() => setMode("update")} disabled={busy || !keyCandidates.length} />
              {t("Bestehende aktualisieren (nach Schlüsselspalte)", "Update existing ones (by a key column)")}
            </label>
            {!keyCandidates.length && (
              <p className="muted small">
                {t(
                  "Zum Aktualisieren braucht es eine Spalte, die in eine Text-, Zahl-, Datums- oder Auswahl-Eigenschaft geht – etwa eine Bestellnummer.",
                  "Updating needs a column that goes into a text, number, date or select property – an order number, say.",
                )}
              </p>
            )}
            {key && (
              <div className="import-mode-update">
                <label className="import-mode-key">
                  <span>{t("Schlüsselspalte", "Key column")}</span>
                  <Select value={key.column} onChange={(e) => setKeyColumn(e.target.value)} disabled={busy}>
                    {keyCandidates.map((c) => (
                      <option key={c.column} value={c.column}>
                        {c.column === c.field.name ? c.column : `${c.column} → ${c.field.name}`}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="checkbox-label">
                  <input type="checkbox" checked={addMissing} onChange={(e) => setAddMissing(e.target.checked)} disabled={busy} />
                  {t("Neue hinzufügen", "Add new ones")}
                </label>
                <label className="checkbox-label">
                  <input type="checkbox" checked={clearEmpty} onChange={(e) => setClearEmpty(e.target.checked)} disabled={busy} />
                  {t("Leere Zellen leeren", "Clear empty cells")}
                </label>
                <p className="muted small">
                  {t(
                    "Zeilen, deren Schlüssel genau einen Eintrag trifft, ändern nur dessen zugeordnete Eigenschaften; leere Zellen lassen den Wert stehen, außer „Leere Zellen leeren“ ist an. Zeilen ohne Treffer werden neue Einträge.",
                    "Rows whose key matches exactly one record change only its mapped properties; empty cells keep the value unless “Clear empty cells” is on. Rows without a match become new records.",
                  )}
                </p>
                <div className="import-mode-preview" aria-live="polite">
                  {match === "error" ? (
                    <p className="small">{t("Die Vorschau ist gerade nicht verfügbar.", "The preview is not available right now.")}</p>
                  ) : !preview ? (
                    <p className="muted small">{t("Vorschau wird berechnet …", "Working out the preview …")}</p>
                  ) : (
                    <>
                      <p className="small">
                        <strong>{summaryLine(t, preview)}</strong>
                      </p>
                      {skippedReasons(t, preview).map((line) => (
                        <p key={line} className="muted small">
                          {line}
                        </p>
                      ))}
                      {match && match.file.duplicates.length > 0 && (
                        <p className="muted small">
                          {t("Mehrfach in der Datei:", "More than once in the file:")}{" "}
                          {match.file.duplicates
                            .slice(0, 10)
                            .map((d) => d.key.slice(0, 40))
                            .join(", ")}
                          {match.file.duplicates.length > 10 ? " …" : ""}
                        </p>
                      )}
                      {match && match.answer.ambiguousKeys.length > 0 && (
                        <p className="muted small">
                          {t("Mehrfach in der Datenbank:", "More than once in the database:")} {match.answer.ambiguousKeys.join(", ")}
                          {match.answer.ambiguous > match.answer.ambiguousKeys.length ? " …" : ""}
                        </p>
                      )}
                    </>
                  )}
                </div>
                {ticketMapping && (
                  <p className="small" role="alert">
                    {t(
                      "Ticketnummern übernimmt nur „Neue Einträge hinzufügen“. Stell die Spalte auf eine andere Eigenschaft oder „Nicht übernehmen“.",
                      "Only “Add new records” takes over ticket numbers. Point the column at another property or “Skip”.",
                    )}
                  </p>
                )}
              </div>
            )}
          </fieldset>
        )}
        <p className="muted small">
          {t(
            "Wähle für jede Spalte der Datei, in welche Eigenschaft sie kommt. Spalten ohne passende Eigenschaft können eine neue werden.",
            "Choose for each column of the file which property it goes into. Columns without a matching property can become a new one.",
          )}
        </p>
        <ul className="import-mapping-list">
          {mappings.map((m, i) => (
            <li key={`${i}-${m.column}`} className="import-mapping-row" data-target={m.target.kind}>
              <span className="import-mapping-column">
                <strong>{m.column}</strong>
                {m.sample && <small className="muted">{m.sample}</small>}
              </span>
              <Select
                aria-label={t(`Ziel der Spalte „${m.column}“`, `Target of the column “${m.column}”`)}
                value={valueOf(m.target)}
                onChange={(e) => setMappings((now) => chooseTarget(now, i, targetOf(e.target.value)))}
              >
                <optgroup label={t("Eigenschaften", "Properties")}>
                  {targets.map((f) => (
                    <option key={f.id} value={`field:${f.id}`}>
                      {f.name}
                    </option>
                  ))}
                </optgroup>
                {canCreate && (
                  <optgroup label={t("Neue Eigenschaft", "New property")}>
                    {[m.detected, ...(m.detected === "text" ? [] : (["text"] as const))].map((type) => (
                      <option key={type} value={`new:${type}`}>
                        {t(`Neu: ${typeNames[type]}`, `New: ${typeNames[type]}`)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {canCreate && (
                  <option value="ticket">
                    {ownTicket
                      ? t(`Ticketnummer: ${ownTicket.name}`, `Ticket number: ${ownTicket.name}`)
                      : t("Neu: Ticketnummer", "New: Ticket number")}
                  </option>
                )}
                <option value="content">{t("Inhalt des Eintrags", "Record content")}</option>
                <option value="skip">{t("Nicht übernehmen", "Skip")}</option>
              </Select>
              {(() => {
                const relation = relationOf(m.target);
                if (!relation || !relation.properties.length) return null;
                const by = relation.properties.some((f) => f.id === relationBy[m.column]) ? relationBy[m.column] : "";
                return (
                  <RelationMatch
                    column={m.column}
                    fieldId={relation.field.id}
                    title={relation.title}
                    properties={relation.properties}
                    value={by}
                    onChange={(id) => setRelationBy((now) => ({ ...now, [m.column]: id }))}
                    values={named.rows.map((row) => row[m.column] ?? "")}
                    preview={previewRelations}
                    disabled={busy}
                  />
                );
              })()}
            </li>
          ))}
        </ul>
        {ticketMapping && mode === "add" && (
          <TicketTakeover
            answer={ticketAnswer}
            choice={ticketChoice}
            onChoice={setTicketChoice}
            copyName={t(`${ticketMapping.column} (alt)`, `${ticketMapping.column} (old)`)}
            prefix={ownTicket ? ownTicket.prefix : ticketPrefix}
            onPrefix={ownTicket ? undefined : setTicketPrefix}
            disabled={busy}
            fixed
          />
        )}
        {contentMapping && (
          <p className="muted small" role="note">
            {t(
              `„${contentMapping.column}“ wird zum Inhalt der Einträge: Markdown wird umgewandelt, sonst wird jede Zeile ein Absatz. Leere Werte ergeben keinen Inhalt.`,
              `“${contentMapping.column}” becomes the records' content: Markdown is converted, otherwise each line becomes a paragraph. Empty values add no content.`,
            )}
          </p>
        )}
        {!canCreate && (
          <p className="muted small" role="note">
            {t(
              "Neue Eigenschaften kann nur erstellen, wer die Eigenschaften dieser Datenbank ändern darf. Spalten ohne Eigenschaft werden nicht übernommen.",
              "Only those who may change this database's properties can add new ones. Columns without a property are skipped.",
            )}
          </p>
        )}
        <p className="muted small" role="status">
          {records === 1 ? t("1 Eintrag", "1 record") : t(`${records} Einträge`, `${records} records`)}
          {added > 0 && (added === 1 ? t(" · 1 neue Eigenschaft", " · 1 new property") : t(` · ${added} neue Eigenschaften`, ` · ${added} new properties`))}
        </p>
        <div className="modal-actions">
          <button type="button" className="button" onClick={leave}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !used || (mode === "update" && (!key || !!ticketMapping))}>
            {busy ? t("Wird importiert …", "Importing …") : t("Importieren", "Import")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// The values no property of theirs can hold, by row, property and value.
function UnreadQuestion({ found, onAnswer }: { found: UnreadValues; onAnswer: (skip: true | null) => void }) {
  const t = useT();
  const count = (n: number) => n.toLocaleString(LOCALE_TAG);
  const more = found.count - found.values.length;
  return (
    <Modal sheet open onClose={() => onAnswer(null)} title={t("Nicht lesbare Werte", "Values that can't be read")}>
      <div className="import-mapping">
        <p>
          {found.count === 1
            ? t("1 Wert passt nicht zu seiner Eigenschaft. Es wurde noch nichts importiert.", "1 value does not fit its property. Nothing has been imported yet.")
            : t(`${count(found.count)} Werte passen nicht zu ihrer Eigenschaft. Es wurde noch nichts importiert.`, `${count(found.count)} values do not fit their property. Nothing has been imported yet.`)}
        </p>
        <ul className="import-mapping-list import-unread">
          {found.values.map((v) => (
            <li key={`${v.index}-${v.field}`}>
              {/* The header is row 1. */}
              <span className="muted">{t(`Zeile ${count(v.index + 2)} · ${v.name}`, `Row ${count(v.index + 2)} · ${v.name}`)}</span>
              <strong>{v.value}</strong>
            </li>
          ))}
        </ul>
        {more > 0 && <p className="muted small">{more === 1 ? t("und 1 weiterer", "and 1 more") : t(`und ${count(more)} weitere`, `and ${count(more)} more`)}</p>}
        <p className="muted small">
          {t(
            "Ohne diese Werte bleiben die Felder neuer Einträge leer. Einträge, die der Import aktualisiert, behalten dort ihren Wert.",
            "Without these values, the fields of new records stay empty. Records the import updates keep the value they have there.",
          )}
        </p>
        <div className="modal-actions">
          <button type="button" className="button" onClick={() => onAnswer(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" onClick={() => onAnswer(true)}>
            {t("Ohne diese Werte importieren", "Import without these values")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Under a column that goes into a relation (#1268): what its records are
// found by – the title (as before) or another property of the related
// database –, and for another property what the file's values find.
function RelationMatch({
  column,
  fieldId,
  title,
  properties,
  value,
  onChange,
  values,
  preview,
  disabled,
}: {
  column: string;
  fieldId: string;
  title?: Field;
  properties: Field[];
  value: string;
  onChange: (propertyId: string) => void;
  values: string[];
  preview?: RelationPreview;
  disabled: boolean;
}) {
  const t = useT();
  const [answer, setAnswer] = useState<{ for: string; answer: RelationMatchAnswer } | "error" | null>(null);
  useEffect(() => {
    if (!value || !preview) return;
    let live = true;
    setAnswer(null);
    const unique = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
    preview(fieldId, value, unique)
      .then((a) => live && setAnswer({ for: value, answer: a }))
      .catch(() => live && setAnswer("error"));
    return () => {
      live = false;
    };
    // The file's values stay the same while the step is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, fieldId]);
  const shown = answer && answer !== "error" && answer.for === value ? answer.answer : null;
  const more = (n: number, list: string[]) => (n > list.length ? " …" : "");
  return (
    <div className="import-mapping-match">
      <label>
        <span className="muted small">{t("Verknüpfen über", "Link by")}</span>
        <Select
          aria-label={t(`Verknüpfen über (Spalte „${column}“)`, `Link by (column “${column}”)`)}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        >
          <option value="">{title ? t(`${title.name} (Titel)`, `${title.name} (title)`) : t("Titel", "Title")}</option>
          {properties.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
      </label>
      {value && (
        <div className="import-mapping-match-preview" aria-live="polite">
          {answer === "error" ? (
            <p className="small">{t("Die Vorschau ist gerade nicht verfügbar.", "The preview is not available right now.")}</p>
          ) : !shown ? (
            <p className="muted small">{t("Vorschau wird berechnet …", "Working out the preview …")}</p>
          ) : (
            <>
              <p className="small">
                {shown.matched === 1 ? t("1 Wert gefunden", "1 value found") : t(`${shown.matched} Werte gefunden`, `${shown.matched} values found`)}
              </p>
              {shown.missing > 0 && (
                <p className="muted small">
                  {t(`Nicht gefunden (${shown.missing}, bleibt leer):`, `Not found (${shown.missing}, left empty):`)}{" "}
                  {shown.missingValues.map((v) => v.slice(0, 40)).join(", ")}
                  {more(shown.missing, shown.missingValues)}
                </p>
              )}
              {shown.ambiguous > 0 && (
                <p className="muted small">
                  {t(`Mehrere Einträge (${shown.ambiguous}, bleibt leer):`, `Several records (${shown.ambiguous}, left empty):`)}{" "}
                  {shown.ambiguousValues.map((v) => v.slice(0, 40)).join(", ")}
                  {more(shown.ambiguous, shown.ambiguousValues)}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
