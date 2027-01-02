"use client";
// An Excel workbook (.xlsx) or Numbers file as records of this database
// (#779), loaded with the first one chosen (components/database-view.tsx).
// The server reads the workbook (POST /api/pages/<id>/import-sheet,
// lib/sheet-database.ts) – it keeps nothing; a workbook with several sheets asks which one (the first
// by default). The rows then go the CSV's way: the first row names the
// columns, which are matched to properties by name – or by the person in
// the mapping step (components/import-mapping.tsx; lib/sheet-records.ts,
// lib/database-csv.ts).
//
// Also here, in the same chunk (a lazy chunk of its own regrouped the
// shell's chunks: +2 KB on every page): "Datei hochladen …" in "Neue Seite"
// with the kind "Datenbank" (SheetDatabaseUpload, loaded through
// components/database-view.tsx by components/workspace-app.tsx). Each chosen
// .csv, .xlsx or .numbers becomes a new database where the dialog would have made the
// page (POST /api/import/sheet-database, lib/sheet-database.ts – the server
// reads the file and keeps nothing), one after the other; a workbook with
// several sheets asks which one (SheetPicker). The other files go the file
// pages' way (components/file-page-uploads.tsx).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { serverMessage } from "@/lib/server-message";
import type { CreatedFilePage, FilePagePlace } from "@/lib/file-page-uploads";
import type { SheetPreview } from "@/lib/sheet-files";
import { sheetRecords } from "@/lib/sheet-records";
import { postOnce } from "@/lib/upload-retry";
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

// Which sheet of a workbook? The first one chosen; `onChoose` gets its index.
// A single sheet (a CSV) asks nothing; `children` are further choices below
// (components/sheet-to-table.tsx, #790).
export function SheetPicker({
  title,
  sheets,
  hint,
  action,
  onChoose,
  onClose,
  children,
}: {
  title: string;
  // The names of the sheets; null while the workbook is read.
  sheets: string[] | null;
  hint: ReactNode;
  // The button's label.
  action: string;
  onChoose: (sheet: number) => Promise<void>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const t = useT();
  const [chosen, setChosen] = useState(0);
  const [busy, setBusy] = useState(false);
  return (
    <Modal sheet open onClose={onClose} title={title}>
      {!sheets ? (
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
              await onChoose(chosen);
            } finally {
              setBusy(false);
            }
          }}
        >
          {sheets.length > 1 && (
            <fieldset className="sheet-import-sheets">
              <legend>{t("Welches Tabellenblatt?", "Which sheet?")}</legend>
              {sheets.map((name, i) => (
                <label key={i} className="checkbox-label">
                  <input type="radio" name="sheet" value={i} checked={chosen === i} onChange={() => setChosen(i)} />
                  {name || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`)}
                </label>
              ))}
            </fieldset>
          )}
          {children}
          <p className="muted small">{hint}</p>
          <div className="modal-actions">
            <button type="button" className="button" onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button className="button primary" disabled={busy}>
              {busy ? t("Einen Moment …", "One moment …") : action}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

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
    <SheetPicker
      title={/\.numbers$/i.test(file.name) ? t("Numbers importieren", "Import Numbers") : t("Excel importieren", "Import Excel")}
      sheets={first?.sheets ?? null}
      action={t("Importieren", "Import")}
      hint={t(
        "Die erste Zeile nennt die Spalten. Passen nicht alle zu Eigenschaften, wählst du danach, wohin sie kommen. Die Datei selbst bleibt unverändert.",
        "The first row names the columns. If they don't all match a property, you choose next where they go. The file itself stays unchanged.",
      )}
      onClose={onClose}
      onChoose={async (chosen) => {
        try {
          await onRows(records(chosen === first!.sheet ? first! : await readSheet(pageId, file, chosen)));
          onClose();
        } catch (error) {
          onError((error as Error).message);
        }
      }}
    />
  );
}

/* ---------- A spreadsheet as a new database ("Neue Seite") ---------- */

type Answer = { id?: string; title?: string; sheets?: string[] };

async function sendSheet(file: File, place: FilePagePlace, signal: AbortSignal, deleted: (pageId: unknown) => boolean, sheet?: number): Promise<Answer> {
  const body = new FormData();
  body.set("spaceId", place.spaceId);
  if (place.parentId) body.set("parentId", place.parentId);
  if (sheet !== undefined) body.set("sheet", String(sheet));
  body.set("file", file);
  const response = await postOnce("/api/import/sheet-database", body, { signal, gone: (made) => deleted(made.id) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage(result.error) || "Upload failed.");
  return result as Answer;
}

export function SheetDatabaseUpload({
  files,
  place,
  deleted,
  onCreated,
  onDone,
  onError,
}: {
  files: File[];
  place: FilePagePlace;
  // Whether this tab knows that a page was deleted (components/import-wizard.tsx).
  deleted: (pageId: unknown) => boolean;
  // A database was made (the caller shows and opens it).
  onCreated: (page: CreatedFilePage) => void;
  // Every file is through (made, refused or cancelled).
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [index, setIndex] = useState(0);
  // The sheets of the current workbook, once the server asks which one.
  const [sheets, setSheets] = useState<string[] | null>(null);
  const file = files[index];
  // Cancelled, the file is not sent again.
  const passed = useRef<AbortSignal | null>(null);
  const latest = useRef({ onCreated, onDone, onError });
  latest.current = { onCreated, onDone, onError };
  const next = () => {
    setSheets(null);
    setIndex((i) => i + 1);
  };
  const created = (answer: Answer) => {
    if (answer.id) latest.current.onCreated({ id: answer.id, title: answer.title || file.name, spaceId: place.spaceId, parentId: place.parentId });
  };
  useEffect(() => {
    if (!file) {
      latest.current.onDone();
      return;
    }
    const controller = new AbortController();
    const signal = (passed.current = controller.signal);
    sendSheet(file, place, signal, deleted)
      .then((answer) => {
        if (signal.aborted) return;
        if (answer.sheets) setSheets(answer.sheets);
        else {
          created(answer);
          next();
        }
      })
      .catch((e) => {
        if (signal.aborted) return;
        latest.current.onError((e as Error).message);
        next();
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);
  if (!file) return null;
  return (
    <SheetPicker
      key={index}
      title={t(`„${file.name}“ als Datenbank`, `“${file.name}” as a database`)}
      sheets={sheets}
      action={t("Datenbank erstellen", "Create database")}
      hint={t(
        "Das gewählte Blatt wird eine neue Datenbank: Die erste Zeile nennt die Eigenschaften. Die Datei selbst wird nicht gespeichert.",
        "The chosen sheet becomes a new database: the first row names the properties. The file itself is not stored.",
      )}
      onClose={next}
      onChoose={async (sheet) => {
        const signal = passed.current!;
        try {
          created(await sendSheet(file, place, signal, deleted, sheet));
        } catch (e) {
          if (!signal.aborted) onError((e as Error).message);
        }
        if (!signal.aborted) next();
      }}
    />
  );
}
