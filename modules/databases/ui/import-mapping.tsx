"use client";
// The mapping step of a database's CSV and Excel import (#779,
// modules/databases/import-mapping.ts), loaded with the first import
// (modules/screens/ui/database-view.tsx). Each column of the file with where it
// goes: the property of its name, a new property of the type its values
// have, or nowhere – the person can point it at any property instead. New
// properties only for whoever may change the properties (the server checks
// it again, rows.import). When every column is named like a property (a
// CSV exported from Flowplan) nothing is asked: the import goes ahead.
// A column can also go into the ticket number (#1087): the preview says how
// many numbers are kept, and the old values can be kept in a copy. One
// column can go into the records' content (#1096).
// A file of more than one batch (modules/databases/import-batches.ts) shows how far the
// import is ("12.000 von 70.000 Datensätzen") and can be cancelled between
// two batches.
import { isOneOf } from "@/modules/shared/is-one-of";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { reportDatabaseError, validationError } from "./database-action";
import { useRef, useState, useMemo } from "react";
import { IMPORT_BATCH_ROWS, type ImportProgress } from "@/modules/databases/import-batches";
import {
  applyMapping,
  chooseTarget,
  importTargets,
  mappingNeeded,
  NEW_FIELD_TYPES,
  proposeMapping,
  ticketColumnValues,
  ticketField,
  type ColumnTarget,
  type ImportRows,
  type NewFieldType,
} from "@/modules/databases/import-mapping";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { Field } from "@/modules/shared/types";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { TicketTakeover, useTicketPreview, type TakeoverChoice } from "./ticket-numbers";
import { Modal } from "@/modules/ui/ui/ui";

export type MappedImport = ImportRows & { newFields: Field[]; ticket?: { fieldId: string; values: string[] }; contents?: (string | null)[] };

const valueOf = (target: ColumnTarget) =>
  target.kind === "field" ? `field:${target.fieldId}` : target.kind === "new" ? `new:${target.type}` : target.kind;
function targetOf(value: string): ColumnTarget {
  if (value === "ticket") return { kind: "ticket" };
  if (value === "content") return { kind: "content" };
  if (value.startsWith("field:")) return { kind: "field", fieldId: value.slice(6) };
  const type = value.slice(4);
  return value.startsWith("new:") && isOneOf(NEW_FIELD_TYPES, type) ? { kind: "new", type } : { kind: "skip" };
}

export default function ImportMapping({
  pageId,
  data,
  fields,
  canCreate,
  onImport,
  onClose,
  onError,
}: {
  pageId: string;
  // The file's rows by column name (parseCsvFile, sheetRecords).
  data: ImportRows;
  fields: Field[];
  // Whether new properties may be made (the person may change them).
  canCreate: boolean;
  // `progress` reports each batch; `signal` asks to stop before the next.
  onImport: (mapped: MappedImport, progress: (p: ImportProgress) => void, signal: AbortSignal) => Promise<void>;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const named = useMemo(() => ({ ...data, columns: data.columns.filter((c) => c.trim()) }), [data]);
  const needed = mappingNeeded(named.columns, fields);
  const [mappings, setMappings] = useState(() => proposeMapping(named, fields, canCreate));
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
          ...(ticketChoice.keepOld && { copyName: t(`${ticketMapping.column} (alt)`, `${ticketMapping.column} (old)`) }),
          ...(!ownTicket && !!ticketPrefix && { prefix: ticketPrefix }),
        }
      : {};
  const [busy, setBusy] = useState(false);
  // A large file: how far it is, and whether cancel was asked for.
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [stopping, setStopping] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const [retry, setRetry] = useState(false);
  const run = async (mapped: MappedImport) => {
    if (stop.current) return;
    setBusy(true);
    const controller = new AbortController();
    stop.current = controller;
    const large = mapped.rows.length > IMPORT_BATCH_ROWS;
    if (large) setProgress({ done: 0, total: mapped.rows.length });
    try {
      await onImport(mapped, large ? setProgress : () => {}, controller.signal);
    } catch (e) {
      if (controller.signal.aborted) {
        onClose();
        return;
      }
      stop.current = null;
      setRetry(true);
      onError(validationError(e));
      setBusy(false);
      setProgress(null);
      setStopping(false);
      return;
    }
    onClose();
  };
  const cancel = () => {
    setStopping(true);
    stop.current?.abort();
  };
  // Every column has its property: nothing to ask (once, also when React
  // runs the effect twice).
  const started = useRef(false);
  const [startImport] = useState(() => async () => {
    if (needed || started.current) return;
    started.current = true;
    await run(applyMapping(mappings, named, fields));
  });
  useAbortableTask(startImport, { onError: reportDatabaseError });
  if (progress) {
    const count = (n: number) => n.toLocaleString(LOCALE_TAG);
    return (
      <Modal sheet open onClose={cancel} title={t("Import läuft", "Importing")}>
        <div className="import-progress display-grid gap-fixed-8">
          <progress max={progress.total || 1} value={progress.done} aria-label={t("Fortschritt des Imports", "Import progress")} />
          <p role="status">
            {t(`${count(progress.done)} von ${count(progress.total)} Datensätzen`, `${count(progress.done)} of ${count(progress.total)} records`)}
          </p>
          <p className="muted small">
            {t(
              "Der Import geht in Schritten zu je 5.000 Datensätzen. „Rückgängig“ gibt es dafür nicht: Den Stand vor dem Import findest du im Versionsverlauf der Datenbank.",
              "The import goes in steps of 5,000 records. It cannot be undone with “Undo”: the state before the import is in the database's version history.",
            )}
          </p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={cancel} disabled={stopping}>
              {stopping ? t("Wird abgebrochen …", "Cancelling …") : t("Abbrechen", "Cancel")}
            </button>
          </div>
        </div>
      </Modal>
    );
  }
  if (!needed && !retry) return null;
  const typeNames = {
    text: t("Text", "Text"),
    number: t("Zahl", "Number"),
    date: t("Datum", "Date"),
    checkbox: t("Kontrollkästchen", "Checkbox"),
    url: "URL",
  } satisfies Record<NewFieldType, string>;
  const targets = importTargets(fields);
  const used = mappings.filter((m) => m.target.kind !== "skip").length;
  const added = mappings.filter((m) => m.target.kind === "new").length;
  const contentMapping = mappings.find((m) => m.target.kind === "content");
  const records = data.rows.length;
  return (
    <Modal sheet open onClose={() => !stop.current && onClose()} title={t("Spalten zuordnen", "Match the columns")}>
      <form
        className="import-mapping"
        onSubmit={(e) => {
          e.preventDefault();
          run(applyMapping(mappings, named, fields, undefined, ticketOptions())).catch(reportDatabaseError);
        }}
      >
        <p className="muted small">
          {t(
            "Wähle für jede Spalte der Datei, in welche Eigenschaft sie kommt. Spalten ohne passende Eigenschaft können eine neue werden.",
            "Choose for each column of the file which property it goes into. Columns without a matching property can become a new one.",
          )}
        </p>
        <ul className="import-mapping-list display-grid gap-fixed-8 max-h-[min(50vh,theme(--spacing-fixed-420))] m-[0_0_theme(--spacing-fixed-12)] p-[0] overflow-y-auto [list-style:none]">
          {mappings.map((m, i) => (
            <li key={`${i}-${m.column}`} className="import-mapping-row display-grid items-center" data-target={m.target.kind}>
              <span className="import-mapping-column display-grid min-w-[0]">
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
            </li>
          ))}
        </ul>
        {ticketMapping && (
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
              "Neue Eigenschaften kann nur anlegen, wer die Eigenschaften dieser Datenbank ändern darf. Spalten ohne Eigenschaft werden nicht übernommen.",
              "Only those who may change this database's properties can add new ones. Columns without a property are skipped.",
            )}
          </p>
        )}
        <p className="muted small" role="status">
          {records === 1 ? t("1 Eintrag", "1 record") : t(`${records} Einträge`, `${records} records`)}
          {added > 0 && (added === 1 ? t(" · 1 neue Eigenschaft", " · 1 new property") : t(` · ${added} neue Eigenschaften`, ` · ${added} new properties`))}
        </p>
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !used}>
            {busy ? t("Wird importiert …", "Importing …") : t("Importieren", "Import")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
