"use client";
// The mapping step of a database's CSV and Excel import (#779,
// lib/import-mapping.ts), loaded with the first import
// (components/database-view.tsx). Each column of the file with where it
// goes: the property of its name, a new property of the type its values
// have, or nowhere – the person can point it at any property instead. New
// properties only for whoever may change the properties (the server checks
// it again, rows.import). When every column is named like a property (a
// CSV exported from Flowplan) nothing is asked: the import goes ahead.
import { useEffect, useMemo, useRef, useState } from "react";
import { applyMapping, chooseTarget, importTargets, mappingNeeded, NEW_FIELD_TYPES, proposeMapping, type ColumnTarget, type ImportRows, type NewFieldType } from "@/lib/import-mapping";
import type { Field } from "@/lib/types";
import { useT } from "./i18n";
import { Select } from "./select";
import { Modal } from "./ui";

export type MappedImport = ImportRows & { newFields: Field[] };

const valueOf = (target: ColumnTarget) => (target.kind === "field" ? `field:${target.fieldId}` : target.kind === "new" ? `new:${target.type}` : "skip");
const targetOf = (value: string): ColumnTarget =>
  value.startsWith("field:")
    ? { kind: "field", fieldId: value.slice(6) }
    : value.startsWith("new:") && (NEW_FIELD_TYPES as readonly string[]).includes(value.slice(4))
      ? { kind: "new", type: value.slice(4) as NewFieldType }
      : { kind: "skip" };

export default function ImportMapping({
  data,
  fields,
  canCreate,
  onImport,
  onClose,
  onError,
}: {
  // The file's rows by column name (parseCsvFile, sheetRecords).
  data: ImportRows;
  fields: Field[];
  // Whether new properties may be made (the person may change them).
  canCreate: boolean;
  onImport: (mapped: MappedImport) => Promise<void>;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const named = useMemo(() => ({ ...data, columns: data.columns.filter((c) => c.trim()) }), [data]);
  const needed = mappingNeeded(named.columns, fields);
  const [mappings, setMappings] = useState(() => proposeMapping(named, fields, canCreate));
  const [busy, setBusy] = useState(false);
  const run = async (mapped: MappedImport) => {
    setBusy(true);
    try {
      await onImport(mapped);
      onClose();
    } catch (e) {
      onError((e as Error).message);
      setBusy(false);
    }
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
  if (!needed) return null;
  const typeNames: Record<NewFieldType, string> = {
    text: t("Text", "Text"),
    number: t("Zahl", "Number"),
    date: t("Datum", "Date"),
    checkbox: t("Kontrollkästchen", "Checkbox"),
    url: "URL",
  };
  const targets = importTargets(fields);
  const used = mappings.filter((m) => m.target.kind !== "skip").length;
  const added = mappings.filter((m) => m.target.kind === "new").length;
  const records = data.rows.length;
  return (
    <Modal sheet open onClose={onClose} title={t("Spalten zuordnen", "Match the columns")}>
      <form
        className="import-mapping"
        onSubmit={(e) => {
          e.preventDefault();
          void run(applyMapping(mappings, named, fields));
        }}
      >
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
                <option value="skip">{t("Nicht übernehmen", "Skip")}</option>
              </Select>
            </li>
          ))}
        </ul>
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
          <button type="button" className="button" onClick={onClose}>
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
