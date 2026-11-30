"use client";
// An Excel workbook (.xlsx) as records of this database (#779), loaded with
// the first one chosen (components/database-view.tsx). The server reads the
// workbook (POST /api/pages/<id>/import-sheet, lib/sheet-database.ts) – it
// keeps nothing; a workbook with several sheets asks which one (the first
// by default). The rows then go the CSV's way: the first row names the
// columns, which are matched to properties by name (lib/sheet-records.ts,
// lib/database-csv.ts).
import { useEffect, useState } from "react";
import { serverMessage } from "@/lib/server-message";
import type { SheetPreview } from "@/lib/sheet-files";
import { sheetRecords } from "@/lib/sheet-records";
import { useT } from "./i18n";
import { Modal } from "./ui";

export type SheetImport = ReturnType<typeof sheetRecords> & { truncated: boolean };

async function readSheet(pageId: string, file: File, sheet: number) {
  const body = new FormData();
  body.append("file", file);
  body.set("sheet", String(sheet));
  const response = await fetch(`/api/pages/${pageId}/import-sheet`, { method: "POST", body });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage(result.error) || "Import failed.");
  return result as SheetPreview;
}
const records = (preview: SheetPreview): SheetImport => ({ ...sheetRecords(preview.rows), truncated: preview.truncated });

export default function SheetRecordsImport({
  pageId,
  file,
  onRows,
  onClose,
  onError,
}: {
  pageId: string;
  file: File;
  // The rows by column name; the caller imports them as a CSV's.
  onRows: (sheet: SheetImport) => Promise<void>;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [first, setFirst] = useState<SheetPreview | null>(null);
  const [chosen, setChosen] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    readSheet(pageId, file, 0)
      .then(async (preview) => {
        if (!current) return;
        // One sheet: nothing to ask.
        if (preview.sheets.length <= 1) {
          await onRows(records(preview));
          onClose();
        } else setFirst(preview);
      })
      .catch((e) => {
        if (!current) return;
        onError((e as Error).message);
        onClose();
      });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, file]);
  return (
    <Modal open onClose={onClose} title={t("Excel importieren", "Import Excel")}>
      {!first ? (
        <p className="muted" role="status">
          {t("Arbeitsmappe wird gelesen …", "Reading the workbook …")}
        </p>
      ) : (
        <form
          className="sheet-import"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await onRows(records(chosen === first.sheet ? first : await readSheet(pageId, file, chosen)));
              onClose();
            } catch (error) {
              onError((error as Error).message);
              setBusy(false);
            }
          }}
        >
          <fieldset className="sheet-import-sheets">
            <legend>{t("Welches Tabellenblatt?", "Which sheet?")}</legend>
            {first.sheets.map((name, i) => (
              <label key={i} className="checkbox-label">
                <input type="radio" name="sheet" value={i} checked={chosen === i} onChange={() => setChosen(i)} />
                {name || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`)}
              </label>
            ))}
          </fieldset>
          <p className="muted small">
            {t(
              "Die erste Zeile nennt die Spalten; Spalten mit dem Namen einer Eigenschaft werden übernommen. Die Datei selbst bleibt unverändert.",
              "The first row names the columns; columns named like a property are taken over. The file itself stays unchanged.",
            )}
          </p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={busy}>
              {busy ? t("Wird importiert …", "Importing …") : t("Importieren", "Import")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
