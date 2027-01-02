"use client";
// Markdown files (one, several or a ZIP) as records of this database: first
// a preview of what the frontmatter maps to, then the import.
import { useEffect, useRef, useState } from "react";
import { serverMessage } from "@/lib/server-message";
import { postOnce, postScope } from "@/lib/upload-retry";
import { useT } from "./i18n";
import { importAgain } from "./import-again";
import { Modal } from "./ui";

type Plan = {
  records: number;
  matched: string[];
  missing: { name: string; type: string }[];
  skipped: string[];
  existing: number;
  unread: { name: string; values: number }[];
};

// Null: an import that broke off before is not to go on.
async function send(pageId: string, files: File[], options: Record<string, string>, signal: AbortSignal) {
  const url = `/api/pages/${pageId}/import-markdown`;
  const body = new FormData();
  for (const file of files) body.append("file", file);
  for (const [key, value] of Object.entries(options)) body.set(key, value);
  if (!options.dryRun && !(await importAgain(postScope(url, body)))) return null;
  const response = await postOnce(url, body, { signal });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage(result.error) || "Import failed.");
  return result;
}

export function MarkdownRecordsImport({
  pageId,
  files,
  onClose,
  onDone,
  onError,
}: {
  pageId: string;
  files: File[];
  onClose: () => void;
  onDone: (created: number, updated: number) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [createMissing, setCreateMissing] = useState(true);
  const [updateExisting, setUpdateExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  // Closed: nothing is sent again.
  const closed = useRef<AbortSignal | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const signal = (closed.current = controller.signal);
    send(pageId, files, { dryRun: "1" }, signal)
      .then((result) => !signal.aborted && setPlan(result as Plan))
      .catch((e) => {
        if (signal.aborted) return;
        onError((e as Error).message);
        onClose();
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, files]);
  const typeNames: Record<string, string> = {
    text: t("Text", "Text"),
    number: t("Zahl", "Number"),
    date: t("Datum", "Date"),
    checkbox: t("Checkbox", "Checkbox"),
    select: t("Auswahl", "Select||property type"),
    multiselect: t("Mehrfachauswahl", "Multi-select"),
    url: "URL",
    aliases: t("Aliasse", "Aliases"),
  };
  return (
    <Modal sheet open onClose={onClose} title={t("Markdown importieren", "Import Markdown")}>
      {!plan ? (
        <p className="muted">{t("Dateien werden gelesen …", "Reading files …")}</p>
      ) : (
        <form
          className="markdown-import"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const signal = closed.current!;
            try {
              const result = await send(pageId, files, { createMissing: createMissing ? "1" : "0", updateExisting: updateExisting ? "1" : "0" }, signal);
              if (result) onDone(Number(result.created) || 0, Number(result.updated) || 0);
            } catch (error) {
              if (!signal.aborted) onError((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <p>
            {plan.records === 1
              ? t("1 Datei wird zu einem Eintrag.", "1 file becomes a record.")
              : t(`${plan.records} Dateien werden zu Einträgen.`, `${plan.records} files become records.`)}{" "}
            {t(
              "Der Titel kommt aus „title:“, der ersten Überschrift oder dem Dateinamen; der übrige Text wird zum Dokument des Eintrags.",
              "The title comes from “title:”, the first heading or the file name; the rest of the text becomes the record's document.",
            )}
          </p>
          {plan.matched.length > 0 && (
            <p>
              <strong>{t("Eigenschaften:", "Properties:")}</strong> {plan.matched.join(", ")}
            </p>
          )}
          {plan.missing.length > 0 && (
            <>
              <label className="checkbox-label">
                <input type="checkbox" checked={createMissing} onChange={(e) => setCreateMissing(e.target.checked)} />
                {t("Fehlende Eigenschaften erstellen", "Create missing properties")}
              </label>
              <ul className="markdown-import-missing">
                {plan.missing.map((m) => (
                  <li key={m.name}>
                    {m.name} <small className="muted">{typeNames[m.type] || m.type}</small>
                  </li>
                ))}
              </ul>
              {!createMissing && (
                <p className="muted small">{t("Ohne neue Eigenschaften werden diese Werte nicht übernommen.", "Without new properties, these values are not taken over.")}</p>
              )}
            </>
          )}
          {plan.existing > 0 && (
            <label className="checkbox-label">
              <input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} />
              {plan.existing === 1
                ? t("1 Eintrag stammt aus dieser Datenbank: aktualisieren statt neu erstellen", "1 record came from this database: update it instead of adding a new one")
                : t(`${plan.existing} Einträge stammen aus dieser Datenbank: aktualisieren statt neu erstellen`, `${plan.existing} records came from this database: update them instead of adding new ones`)}
            </label>
          )}
          {plan.skipped.length > 0 && (
            <p className="muted small">
              {t("Berechnet und daher nicht übernommen:", "Computed and therefore not taken over:")} {plan.skipped.join(", ")}
            </p>
          )}
          {plan.unread.length > 0 && (
            <p>
              {t(
                "Keine lesbare Zahl oder kein eindeutiges Datum (bleibt als Text am Ende des neuen Eintrags):",
                "Not a readable number or not a clear date (stays as text at the end of the new record):",
              )}{" "}
              {plan.unread.map((u) => `${u.name} (${u.values})`).join(", ")}
            </p>
          )}
          <p className="muted small">
            {t(
              "Links im Text werden als normale Markdown-Links gelesen. Aus Obsidian: Wikilinks vorher in Markdown-Links umwandeln (Einstellungen → Dateien und Links → „[[Wikilinks]] verwenden“ aus).",
              "Links in the text are read as standard Markdown links. From Obsidian: convert wikilinks to Markdown links first (Settings → Files and links → turn off “Use [[Wikilinks]]”).",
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
