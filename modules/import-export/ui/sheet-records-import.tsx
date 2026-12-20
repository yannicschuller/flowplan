"use client";
// An Excel workbook (.xlsx) or Numbers file as records of this database
// (#779), loaded with the first one chosen (modules/screens/ui/database-view.tsx).
// The server reads the workbook (POST /api/pages/<id>/import-sheet,
// modules/import-export/sheet-database.ts) – it keeps nothing; a workbook with several sheets asks which one (the first
// by default). The rows then go the CSV's way: the first row names the
// columns, which are matched to properties by name – or by the person in
// the mapping step (modules/databases/ui/import-mapping.tsx; modules/import-export/sheet-records.ts,
// modules/databases/database-csv.ts).
//
// Also here, in the same chunk (a lazy chunk of its own regrouped the
// shell's chunks: +2 KB on every page): "Datei hochladen …" in "Neue Seite"
// with the kind "Datenbank" (SheetDatabaseUpload, loaded through
// modules/screens/ui/database-view.tsx by modules/app-shell/ui/workspace-app.tsx). Each chosen
// .csv, .xlsx or .numbers becomes a new database where the dialog would have made the
// page (POST /api/import/sheet-database, modules/import-export/sheet-database.ts – the server
// reads the file and keeps nothing), one after the other; a workbook with
// several sheets asks which one (SheetPicker). The other files go the file
// pages' way (modules/files/ui/file-page-uploads.tsx).
import { z } from "zod";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { importMessage, importResponse, reportActionError } from "./action-error";
import type { CreatedFilePage, FilePagePlace } from "@/modules/files/file-page-uploads";
import type { SheetPreview } from "@/modules/files/sheet-files";
import { sheetRecords } from "@/modules/import-export/sheet-records";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";

export type SheetImport = ReturnType<typeof sheetRecords> & { truncated: boolean };

async function readSheet(pageId: string, file: File, sheet: number, signal?: AbortSignal): Promise<SheetPreview> {
  const body = new FormData();
  body.append("file", file);
  body.set("sheet", String(sheet));
  const response = await fetch(`/api/pages/${pageId}/import-sheet`, { method: "POST", body, signal });
  const result = await importResponse(response);
  if (!Array.isArray(result.sheets) || !Array.isArray(result.rows)) throw new Error();
  return result;
}
const records = (preview: SheetPreview): SheetImport => ({ ...sheetRecords(preview.rows), truncated: preview.truncated });

// Which sheet of a workbook? The first one chosen; `onChoose` gets its index.
// A single sheet (a CSV) asks nothing; `children` are further choices below
// (modules/import-export/ui/sheet-to-table.tsx, #790).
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
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  return (
    <Modal sheet open onClose={() => { if (!submitting.current) onClose(); }} title={title}>
      {!sheets ? (
        <p className="muted" role="status">
          {t("Arbeitsmappe wird gelesen …", "Reading the workbook …")}
        </p>
      ) : (
        <form
          className="sheet-import"
          onSubmit={async (e) => {
            e.preventDefault();
            if (submitting.current) return;
            submitting.current = true;
            setBusy(true);
            try {
              await onChoose(chosen);
            } catch (error) {
              reportActionError(error);
            }
            submitting.current = false;
            setBusy(false);
          }}
        >
          {sheets.length > 1 && (
            <fieldset className="sheet-import-sheets display-grid gap-fixed-6 m-[0_0_theme(--spacing-fixed-12)] p-[0] [border:0]">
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
            <button type="button" className="button" onClick={onClose} disabled={busy}>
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

const liveValue = <T,>(ref: { current: T | null }) => ref.current;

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
  const importRowsRef = useLiveRef(onRows);
  const load = useCallback(async (signal: AbortSignal) => {
    const rows = liveValue(importRowsRef);
    const preview = await readSheet(pageId, file, 0, signal);
    if (signal.aborted || preview.sheets.length > 1) return preview;
    // One sheet: nothing to ask.
    await rows?.(records(preview));
    return null;
  }, [pageId, file, importRowsRef]);
  useAbortableTask(load, {
    onSuccess: (preview) => {
      if (preview) setFirst(preview);
      else onClose();
    },
    onError: (cause) => {
      onError(importMessage(cause, null));
      onClose();
    },
  });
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
          onError(importMessage(error, null));
        }
      }}
    />
  );
}

/* ---------- A spreadsheet as a new database ("Neue Seite") ---------- */

type Answer = { id?: string; title?: string; sheets?: string[] };

async function sendSheet(file: File, place: FilePagePlace, sheet?: number): Promise<Answer> {
  const body = new FormData();
  body.set("spaceId", place.spaceId);
  if (place.parentId) body.set("parentId", place.parentId);
  if (sheet !== undefined) body.set("sheet", String(sheet));
  body.set("file", file);
  const response = await fetch("/api/import/sheet-database", { method: "POST", body });
  const result = await importResponse(response);
  if (sheet === undefined && Array.isArray(result.sheets) && result.sheets.length) return { sheets: result.sheets };
  return z.object({ id: z.string().min(1), title: z.string().optional() }).parse(result);
}

export function SheetDatabaseUpload({
  files,
  place,
  onCreated,
  onDone,
  onError,
}: {
  files: File[];
  place: FilePagePlace;
  // A database was made (the caller shows and opens it).
  onCreated: (page: CreatedFilePage) => void | Promise<void>;
  // Every file is through (made, refused or cancelled).
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [index, setIndex] = useState(0);
  // The sheets of the current workbook, once the server asks which one.
  const [sheets, setSheets] = useState<string[] | null>(null);
  const file = files[index];
  const pending = useRef<{ index: number; request: Promise<Answer> } | null>(null);
  const next = () => {
    setSheets(null);
    setIndex((i) => i === index ? i + 1 : i);
  };
  const created = async (answer: Answer) => {
    if (!answer.id) return;
    try {
      await onCreated({ id: answer.id, title: answer.title || file.name, spaceId: place.spaceId, parentId: place.parentId });
    } catch (cause) {
      reportActionError(cause);
    }
  };
  const activeUploadRef = useLiveRef({ file, place, created, onDone });
  const upload = useCallback(async (signal: AbortSignal, index: number) => {
    const item = liveValue(activeUploadRef);
    if (!item) return;
    if (!item.file) {
      item.onDone();
      return;
    }
    if (pending.current?.index !== index) pending.current = { index, request: sendSheet(item.file, item.place) };
    const answer = await pending.current.request;
    if (signal.aborted) return;
    if (answer.sheets) return answer.sheets;
    await liveValue(activeUploadRef)?.created(answer);
    return null;
  }, [activeUploadRef]);
  useAbortableTask(upload, {
    reload: index,
    onSuccess: (names) => {
      if (names) setSheets(names);
      else if (names === null) next();
    },
    onError: (cause) => {
      onError(importMessage(cause, null));
      next();
    },
  });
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
        try {
          await created(await sendSheet(file, place, sheet));
          next();
        } catch (e) {
          onError(importMessage(e, null));
        }
      }}
    />
  );
}
