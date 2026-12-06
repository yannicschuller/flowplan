"use client";
// Import from AFFiNE, BookStack (through its API,
// components/import-bookstack.tsx), Confluence, Evernote, Google Docs, GoodNotes (PDFs as
// notebooks), Microsoft Word and Obsidian (lib/importers): the file is uploaded once – as the raw request body,
// streamed to disk on the server (#76) – for a preview (counts and
// warnings); the import then names that upload instead of sending it again.
// Both run on the server as a background job (#163): the request answers at
// once with the job, and the page asks for its progress until it is done –
// a large workspace takes longer than a reverse proxy waits for an answer.
// Several PDFs chosen at once are sent as one ZIP (lib/stored-zip.ts).
// PDFs only recognised as GoodNotes exports (the source "auto", #936): the
// preview asks whether they become file pages (the default) or notebooks,
// and previews the upload again with the answer.
// Sending and waiting: components/import-client.ts (shared with the
// introduction). Anki packages have a wizard of their own with the mapping
// of their note types (components/study/anki-import.tsx).
import { useState } from "react";
import dynamic from "next/dynamic";
import { Cards, FileDoc, NotePencil, UploadSimple } from "@phosphor-icons/react";
import { storedZip } from "@/lib/stored-zip";
import { useT } from "./i18n";
import { importErrorText, importLimitLine, importTooLargeText, sendImport as send, waitForJob, warningText, type ImportLimit, type JobStep } from "./import-client";
import { useImportState } from "./import-state";
import { Select } from "./select";
import { Switch } from "./settings-ui";
import { ImportNotion } from "./import-notion";
import { ImportBookStack } from "./import-bookstack";

const StudyAnkiImport = dynamic(() => import("./study/anki-import"), { ssr: false });

type Preview = {
  source: string;
  title: string;
  pages: number;
  folders: number;
  files: number;
  bytes: number;
  tags: number;
  warnings: string[];
  // AFFiNE only.
  whiteboards?: number;
  databases?: number;
  journalDays?: number;
  collections?: number;
  // GoodNotes: notebooks (one per PDF) and their sheets.
  notebooks?: number;
  sheets?: number;
  // PDFs only recognised (#936): how they are imported – the preview asks.
  pdfAs?: PdfAs;
  // Page properties (by name) and page icons the import sets.
  properties?: number;
  icons?: number;
  // Documents that become the content of a database record (AFFiNE).
  rowDocuments?: number;
  // Documents with exactly one other document linking to them, placed
  // below it unless switched off (AFFiNE, #167).
  linkedBelow?: number;
  // Obsidian (#668, #672): daily notes, notes of the templates folder and
  // embedded notes, counted whether or not they are switched on.
  dailyNotes?: number;
  templateNotes?: number;
  noteEmbeds?: number;
  // Templates saved as templates (AFFiNE).
  templates?: number;
  // More pages than one import may bring: importing is refused.
  tooMany?: boolean;
  // The page everything lands below (an AFFiNE workspace with structure).
  wrapper?: string;
  // The kept upload, for the import.
  upload?: string;
};
// `report`: the page "Importbericht" listing what was not carried over or
// only approximated (lib/importers/report.ts).
// `counts.skipped`: items the source did not deliver (Notion API, #563).
type Report = { pageId: string; total: number; counts?: { skipped?: number } };
type PdfAs = "file" | "notebook";
type Result = Preview & { rootIds: string[]; rows: number; databaseId?: string; report?: Report };


export function ImportSources({
  workspaceId,
  spaces,
  spaceId,
  canWrite,
  onRefresh,
  onError,
  importLimit = null,
}: {
  workspaceId: string;
  spaces: { id: string; name: string }[];
  // The target space chosen outside (Settings → Import & Export); without
  // it the panel offers its own choice.
  spaceId?: string;
  canWrite: boolean;
  onRefresh: () => Promise<unknown> | unknown;
  onError: (message: string) => void;
  // The largest file an import takes (import-client.ts): a larger one is
  // refused before it is uploaded (#855).
  importLimit?: ImportLimit | null;
}) {
  const t = useT();
  // What the panel shows lives on when it closes (components/import-state.ts):
  // an import keeps running, coming back shows where it is.
  const key = (name: string) => `sources:${workspaceId}:${name}`;
  const [source, setSource] = useImportState(key("source"), "auto");
  const [ownSpace, setSpace] = useState(spaces[0]?.id || "");
  const space = spaceId ?? ownSpace;
  const [mode, setMode] = useImportState<"pages" | "database">(key("mode"), "pages");
  const [anki, setAnki] = useState(false);
  // AFFiNE (#167): documents with exactly one link to them go below the
  // document linking to them – on unless switched off in the preview.
  const [nestLinked, setNestLinked] = useImportState(key("nestLinked"), true);
  // Obsidian: daily notes into the journal and the templates folder as
  // templates (#668) – on unless switched off; embedded notes as content
  // (#672) – off unless switched on.
  const [dailyNotes, setDailyNotes] = useImportState(key("dailyNotes"), true);
  const [templateNotes, setTemplateNotes] = useImportState(key("templateNotes"), true);
  const [embedNotes, setEmbedNotes] = useImportState(key("embedNotes"), false);
  // Recognised PDFs (#936): file pages unless notebooks are chosen.
  const [pdfAs, setPdfAs] = useImportState<PdfAs>(key("pdfAs"), "file");
  const [file, setFile] = useImportState<File | null>(key("file"), null);
  const [preview, setPreview] = useImportState<Preview | null>(key("preview"), null);
  // Uploading (share of the file sent) or the server's work (its share
  // done; null while it cannot tell).
  // While a large import is written, the page it is at (#594).
  const [progress, setProgress] = useImportState<{ phase: "upload" | "work"; share: number | null; step?: JobStep } | null>(key("progress"), null);
  const [done, setDone] = useImportState<{ text: string; report?: Report } | null>(key("done"), null);
  // "Page 812 of 2000" while a large import is prepared and written (#594).
  const stepText = (step: JobStep, percent: number) =>
    !step.done
      ? t(`Wird gespeichert … ${percent} %`, `Saving … ${percent} %`)
      : step.phase === "prepare"
        ? t(`Seite ${step.done} von ${step.total} wird vorbereitet … ${percent} %`, `Preparing page ${step.done} of ${step.total} … ${percent} %`)
        : step.phase === "create"
          ? t(`Seite ${step.done} von ${step.total} wird angelegt … ${percent} %`, `Creating page ${step.done} of ${step.total} … ${percent} %`)
          : t(`Seite ${step.done} von ${step.total} wird gespeichert … ${percent} %`, `Saving page ${step.done} of ${step.total} … ${percent} %`);
  const names: Record<string, string> = {
    affine: "AFFiNE",
    anki: t("Anki (Lernkarten)", "Anki (flashcards)"),
    confluence: "Confluence",
    evernote: "Evernote",
    gdocs: "Google Docs",
    goodnotes: "GoodNotes",
    // Not files: their APIs with a token (components/import-notion.tsx,
    // components/import-bookstack.tsx).
    bookstack: t("BookStack (API)", "BookStack (API)"),
    notion: t("Notion (API)", "Notion (API)"),
    word: "Microsoft Word",
    obsidian: "Obsidian",
  };
  const request = async (chosen: File, dryRun: boolean, upload?: string, as: PdfAs = pdfAs) => {
    const query = new URLSearchParams({ workspaceId, spaceId: space || spaces[0]?.id || "", source, mode, name: chosen.name });
    if (source === "auto") query.set("pdfAs", as);
    if (dryRun) query.set("dryRun", "1");
    else {
      if (!nestLinked) query.set("nestLinked", "0");
      if (!dailyNotes) query.set("dailyNotes", "0");
      if (!templateNotes) query.set("templates", "0");
      if (embedNotes) query.set("embeds", "1");
    }
    // The import uses the upload of the preview.
    if (upload) query.set("upload", upload);
    query.set("background", "1");
    setProgress(upload ? { phase: "work", share: null } : { phase: "upload", share: 0 });
    try {
      const { job } = (await send(query, upload ? null : chosen, (share) => setProgress(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share }))) as { job: string };
      setProgress({ phase: "work", share: null });
      return await waitForJob(job, (share, step) => setProgress({ phase: "work", share, step }));
    } finally {
      setProgress(null);
    }
  };
  // Drops the kept upload when the preview is left without importing.
  const discard = (upload?: string) => {
    if (upload) void send(new URLSearchParams({ upload, discard: "1" }), null, () => {}).catch(() => {});
  };
  const choose = async (chosen: File) => {
    // Too large: said at once, not after uploading it all (#855).
    const tooLarge = importTooLargeText(t, chosen, importLimit);
    if (tooLarge) return onError(tooLarge);
    discard(preview?.upload);
    setFile(chosen);
    setPreview(null);
    setDone(null);
    setNestLinked(true);
    setPdfAs("file");
    try {
      setPreview((await request(chosen, true, undefined, "file")) as Preview);
    } catch (error) {
      setFile(null);
      onError(importErrorText(t, error, importLimit));
    }
  };
  // Another answer to the PDF question (#936): the kept upload previewed again.
  const choosePdfAs = async (as: PdfAs) => {
    if (!file || !preview || as === pdfAs) return;
    setPdfAs(as);
    try {
      setPreview((await request(file, true, preview.upload, as)) as Preview);
    } catch (error) {
      onError(importErrorText(t, error, importLimit));
      // The failed preview dropped the kept upload: choose again.
      setPreview(null);
      setFile(null);
    }
  };
  const start = async () => {
    if (!file) return;
    try {
      const result = (await request(file, false, preview?.upload)) as Result;
      setPreview(null);
      setFile(null);
      await finish(result, mode);
    } catch (error) {
      onError(importErrorText(t, error, importLimit));
      // A failed import drops the kept upload on the server: choose again.
      if (preview?.upload) {
        setPreview(null);
        setFile(null);
      }
    }
  };
  // The outcome of an import: counts, the report's summary, the first page.
  const finish = async (result: Result, as: "pages" | "database") => {
    const extra = (result.whiteboards || 0) + (result.databases || 0) + (result.notebooks || 0) + (result.wrapper ? 1 : 0);
    setDone({
      text:
        as === "database"
          ? t(`${result.rows} Einträge und ${result.files} Dateien importiert.`, `${result.rows} records and ${result.files} files imported.`)
          : t(
              `${result.pages + result.folders + extra} Seiten, ${result.rows} Datenbankeinträge und ${result.files} Dateien importiert.`,
              `${result.pages + result.folders + extra} pages, ${result.rows} database records and ${result.files} files imported.`,
            ),
      ...(result.report ? { report: result.report } : {}),
    });
    await onRefresh();
    if (result.rootIds[0]) location.hash = `#page=${result.rootIds[0]}`;
  };
  // A Notion API import (components/import-notion.tsx) once started.
  const runNotion = async (job: string) => {
    setDone(null);
    setProgress({ phase: "work", share: null });
    try {
      await finish((await waitForJob(job, (share) => setProgress({ phase: "work", share }))) as Result, "pages");
    } catch (error) {
      onError(importErrorText(t, error, importLimit));
    } finally {
      setProgress(null);
    }
  };
  // A BookStack preview or import (components/import-bookstack.tsx): the
  // job's progress here, its result back to the panel.
  const waitBookStack = async (job: string) => {
    setDone(null);
    setProgress({ phase: "work", share: null });
    try {
      return await waitForJob(job, (share) => setProgress({ phase: "work", share }));
    } finally {
      setProgress(null);
    }
  };
  // Several files at once: PDFs only, packed into one ZIP.
  const chooseMany = async (chosen: File[]) => {
    if (chosen.length === 1) return void choose(chosen[0]);
    if (!chosen.every((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf")) {
      onError(t("Mehrere Dateien auf einmal gehen nur als PDFs. Andere Exporte bitte einzeln oder als ZIP wählen.", "Several files at once work for PDFs only. Please choose other exports one at a time or as a ZIP."));
      return;
    }
    try {
      const zip = storedZip(await Promise.all(chosen.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))));
      void choose(new File([zip as BlobPart], `${source === "goodnotes" ? t("Notizbücher", "Notebooks") : "PDFs"}.zip`, { type: "application/zip" }));
    } catch {
      onError(t("Die Dateien konnten nicht gelesen werden.", "The files could not be read."));
    }
  };
  const busy = !!progress;
  // Obsidian (#668): switched off, daily notes and the templates folder
  // stay pages (the preview counted them with both switched on).
  const dailyOff = !dailyNotes && !!preview?.dailyNotes;
  const templatesOff = !templateNotes && !!preview?.templateNotes;
  const shownPages = (preview?.pages || 0) + (dailyOff ? preview?.dailyNotes || 0 : 0) + (templatesOff ? preview?.templateNotes || 0 : 0);
  const shownTemplates = Math.max(0, (preview?.templates || 0) - (templatesOff ? preview?.templateNotes || 0 : 0));
  return (
    <div className="setting-row wide import-sources" id="import-tools">
      <div className="setting-text">
        <span className="setting-label">{t("AFFiNE, Anki, BookStack (API), Confluence, Evernote, Google Docs, GoodNotes, Microsoft Word, Notion (API) oder Obsidian", "AFFiNE, Anki, BookStack (API), Confluence, Evernote, Google Docs, GoodNotes, Microsoft Word, Notion (API) or Obsidian")}</span>
        <small>
          {t(
            "AFFiNE: die Arbeitsbereichsdatei (.affine) mit Ordnern, Sammlungen, Datenbanken, Whiteboards und Journal oder ein Snapshot-Export (ZIP). Anki: ein Stapel (.apkg) oder die Sammlung (.colpkg), jeder oberste Stapel wird eine Lernkarten-Datenbank. BookStack (API): direkt aus BookStack mit Adresse und API-Token, Regale, Bücher und Kapitel werden zu Seiten. Confluence: Bereichsexport als HTML oder XML (ZIP). Evernote: Notizbuch als ENEX-Datei (mehrere als ZIP). Google Docs: Google-Takeout-ZIP oder einzelne Dokumente als HTML oder Word. GoodNotes: Notizbücher als PDF (mehrere auf einmal oder als ZIP), jedes wird ein Notizbuch. Microsoft Word: ein Dokument (.docx) oder mehrere als ZIP, Ordner werden zu Seiten. Notion (API): direkt aus Notion mit einem Integrations-Token, ohne Exportdatei. Obsidian: der Tresor als ZIP. Seitenbaum, Bilder, Anhänge, Links zwischen Seiten, Hinweisboxen, Aufgaben und Tags werden übernommen. Vor dem Import siehst du, was übernommen wird; danach listet ein Importbericht, was nicht oder nur angenähert übernommen wurde.",
            "AFFiNE: the workspace file (.affine) with folders, collections, databases, whiteboards and journal, or a snapshot export (ZIP). Anki: a deck (.apkg) or the collection (.colpkg), every top-level deck becomes a flashcard database. BookStack (API): straight from BookStack with its address and an API token, shelves, books and chapters become pages. Confluence: space export as HTML or XML (ZIP). Evernote: notebook as an ENEX file (several as a ZIP). Google Docs: a Google Takeout ZIP or single documents as HTML or Word. GoodNotes: notebooks as PDF (several at once or as a ZIP), each becomes a notebook. Microsoft Word: one document (.docx) or several as a ZIP, folders become pages. Notion (API): straight from Notion with an integration token, without an export file. Obsidian: the vault as a ZIP. The page tree, images, attachments, links between pages, callouts, tasks and tags come along. Before the import you see what will be imported; afterwards an import report lists what was not or only approximately carried over.",
          )}
          {importLimit && <> {importLimitLine(t, importLimit)}</>}
        </small>
      </div>
      <div className="ws-form ws-form-inline">
        <div className="ws-field">
          <label htmlFor="import-source">{t("Quelle", "Source")}</label>
          <Select id="import-source" value={source} onChange={(e) => {
              setSource(e.target.value);
              // Notebooks (and Notion's pages) only come as pages.
              if (e.target.value === "goodnotes" || e.target.value === "notion" || e.target.value === "bookstack") setMode("pages");
              discard(preview?.upload);
              setPreview(null);
              setFile(null);
            }} disabled={busy} aria-label={t("Quelle des Imports", "Source of the import")}>
            <option value="auto">{t("Automatisch erkennen", "Detect automatically")}</option>
            {Object.entries(names).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Select>
        </div>
        {spaceId === undefined && (
          <div className="ws-field">
            <label htmlFor="import-source-space">{t("Zielbereich", "Target space")}</label>
            <Select id="import-source-space" value={space} onChange={(e) => setSpace(e.target.value)} disabled={busy} aria-label={t("Zielbereich des Imports", "Target space of the import")}>
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        {source !== "notion" && source !== "bookstack" && source !== "anki" && (
          <div className="ws-field">
            <label htmlFor="import-source-mode">{t("Importieren als", "Import as")}</label>
            <Select id="import-source-mode" value={mode} onChange={(e) => setMode(e.target.value as "pages" | "database")} disabled={busy || source === "goodnotes"} aria-label={t("Importieren als", "Import as")}>
              <option value="pages">{t("Seiten (Ordner als Unterseiten)", "Pages (folders as sub-pages)")}</option>
              <option value="database">{t("Neue Datenbank (Tags, Daten, Ordner als Eigenschaften)", "New database (tags, dates, folders as properties)")}</option>
            </Select>
          </div>
        )}
        {source === "anki" && (
          <div className="ws-form-actions">
            <button type="button" className="button" disabled={!canWrite || busy} onClick={() => setAnki(true)}>
              <Cards aria-hidden /> {t("Anki-Paket importieren …", "Import Anki package …")}
            </button>
          </div>
        )}
        {source !== "notion" && source !== "bookstack" && source !== "anki" && (
          <div className="ws-form-actions">
            <label className={`button file-label ws-file${canWrite && !busy ? "" : " disabled"}`}>
              <UploadSimple aria-hidden />
              {t("Datei auswählen und prüfen", "Choose and check file")}
              <input
                type="file"
                accept=".zip,.affine,.enex,.html,.htm,.docx,.pages,.doc,.one,.onetoc2,.onepkg,.pdf,.goodnotes,application/zip,application/pdf"
                multiple
                hidden
                disabled={!canWrite || busy}
                aria-label={t("Datei für den Import", "File to import")}
                onChange={(e) => {
                  const chosen = [...(e.target.files || [])];
                  e.target.value = "";
                  if (chosen.length) void chooseMany(chosen);
                }}
              />
            </label>
          </div>
        )}
      </div>
      {source === "anki" && anki && (
        <StudyAnkiImport
          open={anki}
          onClose={() => {
            setAnki(false);
            void onRefresh();
          }}
          workspaceId={workspaceId}
          spaces={spaces}
          spaceId={space || spaces[0]?.id || ""}
        />
      )}
      {source === "notion" && (
        <ImportNotion workspaceId={workspaceId} spaceId={space || spaces[0]?.id || ""} canWrite={canWrite} busy={busy} onJob={runNotion} onError={onError} />
      )}
      {source === "bookstack" && (
        <ImportBookStack
          workspaceId={workspaceId}
          spaceId={space || spaces[0]?.id || ""}
          canWrite={canWrite}
          busy={busy}
          wait={waitBookStack}
          onImported={(result) => finish(result as Result, "pages")}
          onError={onError}
        />
      )}
      {source === "word" && (
        <p className="import-sources-hint">
          <FileDoc aria-hidden />
          <span>
            {t(
              "Ein Word-Dokument (.docx) wird eine Seite mit dem Dateinamen als Titel; ein ZIP mit mehreren .docx-Dateien wird ein Seitenbaum, Ordner werden zu übergeordneten Seiten. Ältere Word-Dateien (.doc) bitte vorher als .docx speichern. OneNote: Seite oder Abschnitt in OneNote als Word-Dokument (.docx) exportieren.",
              "A Word document (.docx) becomes a page titled by its file name; a ZIP with several .docx files becomes a page tree, folders become parent pages. Please save older Word files (.doc) as .docx first. OneNote: export the page or section from OneNote as a Word document (.docx).",
            )}{" "}
            {t(
              "Apple Pages (.pages) geht genauso; übernommen werden Text, Überschriften, Listen und Bilder – nicht das Layout, keine Tabellen.",
              "Apple Pages (.pages) works the same way; text, headings, lists and pictures are imported – not the layout, no tables.",
            )}
          </span>
        </p>
      )}
      {source === "goodnotes" && (
        <p className="import-sources-hint">
          <NotePencil aria-hidden />
          <span>
            {t(
              "In GoodNotes das Notizbuch über Teilen bzw. Exportieren als PDF sichern (mit Seitenvorlagen). Jedes PDF wird ein Notizbuch mit dem Dateinamen als Titel, jede Seite ein Blatt mit der Seite als Hintergrund – du schreibst darauf weiter. Mehrere PDFs auf einmal oder ein ZIP (etwa der Backup-Ordner im PDF-Format) ergeben mehrere Notizbücher, Ordner werden zu übergeordneten Seiten. Das GoodNotes-eigene Format (.goodnotes) kann Flowplan nicht lesen.",
              "In GoodNotes, save the notebook as PDF via Share or Export (with page templates). Each PDF becomes a notebook titled by its file name, each page a sheet with the page as its background – you keep writing on it. Several PDFs at once or a ZIP (for example the backup folder in PDF format) give several notebooks, folders become parent pages. Flowplan cannot read GoodNotes' own format (.goodnotes).",
            )}
          </span>
        </p>
      )}
      {progress && (
        <div className="import-sources-progress" role="status">
          <progress max={1} value={progress.share ?? undefined} />
          <span>
            {progress.phase === "upload"
              ? t(`Hochladen … ${Math.round((progress.share || 0) * 100)} %`, `Uploading … ${Math.round((progress.share || 0) * 100)} %`)
              : progress.share && progress.step
                ? stepText(progress.step, Math.round(progress.share * 100))
                : progress.share
                  ? t(`Wird verarbeitet … ${Math.round(progress.share * 100)} %`, `Processing … ${Math.round(progress.share * 100)} %`)
                  : t("Wird verarbeitet …", "Processing …")}
          </span>
        </div>
      )}
      {preview && file && !busy && (
        <div className="import-sources-preview" role="region" aria-label={t("Vorschau des Imports", "Preview of the import")}>
          <strong className="ws-break">
            {t("Vorschau", "Preview")} · {preview.pdfAs === "file" ? "PDF" : names[preview.source] || preview.source}: {preview.title}
          </strong>
          <ul>
            {mode === "pages" && preview.wrapper && (
              <li>{t(`Alles unter einer Seite „${preview.wrapper}“`, `Everything below a page “${preview.wrapper}”`)}</li>
            )}
            {!(preview.notebooks && !preview.pages) && (
              <li>{mode === "database" ? t(`${shownPages} Einträge`, `${shownPages} records`) : t(`${shownPages} Seiten`, `${shownPages} pages`)}</li>
            )}
            {preview.folders > 0 && mode === "pages" && <li>{t(`${preview.folders} Ordner als Seiten`, `${preview.folders} folders as pages`)}</li>}
            <li>{t(`${preview.files} Dateien (${(preview.bytes / 1048576).toFixed(1)} MB)`, `${preview.files} files (${(preview.bytes / 1048576).toFixed(1)} MB)`)}</li>
            {preview.tags > 0 && <li>{t(`${preview.tags} Tags`, `${preview.tags} tags`)}</li>}
            {mode === "pages" && !!preview.whiteboards && <li>{t(`${preview.whiteboards} Whiteboards`, `${preview.whiteboards} whiteboards`)}</li>}
            {mode === "pages" && !!preview.databases && <li>{t(`${preview.databases} Datenbanken`, `${preview.databases} databases`)}</li>}
            {!!preview.notebooks && (
              <li>{t(`${preview.notebooks} Notizbücher mit ${preview.sheets || 0} Blättern`, `${preview.notebooks} notebooks with ${preview.sheets || 0} sheets`)}</li>
            )}
            {!!preview.collections && <li>{t(`${preview.collections} Sammlungen als Seiten`, `${preview.collections} collections as pages`)}</li>}
            {!!preview.journalDays && !dailyOff && <li>{t(`${preview.journalDays} Tage ins Journal`, `${preview.journalDays} days into the journal`)}</li>}
            {mode === "pages" && !!preview.properties && <li>{t(`${preview.properties} Eigenschaften`, `${preview.properties} properties`)}</li>}
            {mode === "pages" && !!preview.icons && <li>{t(`${preview.icons} Seitensymbole`, `${preview.icons} page icons`)}</li>}
            {mode === "pages" && !!preview.rowDocuments && (
              <li>{t(`${preview.rowDocuments} Dokumente als Inhalt von Datenbankeinträgen`, `${preview.rowDocuments} documents as content of database records`)}</li>
            )}
            {!!shownTemplates && <li>{t(`${shownTemplates} Vorlagen`, `${shownTemplates} templates`)}</li>}
          </ul>
          {preview.pdfAs && (
            <fieldset className="import-sources-pdf-as">
              <legend>{t("PDF importieren als", "Import the PDF as")}</legend>
              <label className={`import-sources-pdf-as-option${pdfAs === "file" ? " chosen" : ""}`}>
                <input type="radio" name="import-pdf-as" value="file" checked={pdfAs === "file"} onChange={() => void choosePdfAs("file")} />
                <span>
                  <strong>{t("Als Datei-Seite", "As a file page")}</strong>
                  <small>
                    {t(
                      "Jedes PDF wird eine Seite mit dem PDF-Viewer – wie wenn du es in die Seitenleiste ziehst.",
                      "Each PDF becomes a page with the PDF viewer – as when you drop it into the sidebar.",
                    )}
                  </small>
                </span>
              </label>
              <label className={`import-sources-pdf-as-option${pdfAs === "notebook" ? " chosen" : ""}`}>
                <input type="radio" name="import-pdf-as" value="notebook" checked={pdfAs === "notebook"} onChange={() => void choosePdfAs("notebook")} />
                <span>
                  <strong>{t("Als Notizbuch zum Beschriften", "As a notebook to write on")}</strong>
                  <small>
                    {t(
                      "Jede Seite des PDFs wird ein Blatt eines Notizbuchs, auf dem du mit Stift oder Finger weiterschreibst – wie beim Import aus GoodNotes.",
                      "Each page of the PDF becomes a sheet of a notebook you keep writing on with a pen or your finger – as in the import from GoodNotes.",
                    )}
                  </small>
                </span>
              </label>
            </fieldset>
          )}
          {mode === "pages" && !!preview.linkedBelow && (
            <div className="import-sources-option">
              <span className="import-sources-option-text">
                <span id="import-nest-linked">{t("Dokumente mit genau einem Verweis darunter einordnen", "Place documents with a single backlink below the linking document")}</span>
                <small>
                  {nestLinked
                    ? t(
                        `${preview.linkedBelow} Dokumente, auf die genau ein anderes Dokument verweist, kommen unter dieses Dokument statt auf die oberste Ebene.`,
                        `${preview.linkedBelow} documents that exactly one other document links to go below that document instead of the top level.`,
                      )
                    : t(
                        `${preview.linkedBelow} Dokumente, auf die genau ein anderes Dokument verweist, bleiben auf der obersten Ebene.`,
                        `${preview.linkedBelow} documents that exactly one other document links to stay at the top level.`,
                      )}
                </small>
              </span>
              <Switch
                checked={nestLinked}
                onChange={setNestLinked}
                label={t("Dokumente mit genau einem Verweis darunter einordnen", "Place documents with a single backlink below the linking document")}
              />
            </div>
          )}
          {mode === "pages" && !!preview.dailyNotes && (
            <div className="import-sources-option">
              <span className="import-sources-option-text">
                <span>{t("Daily Notes ins Journal", "Daily notes into the journal")}</span>
                <small>
                  {dailyNotes
                    ? t(`${preview.dailyNotes} Daily Notes kommen als Tage ins Journal.`, `${preview.dailyNotes} daily notes go into the journal as days.`)
                    : t(`${preview.dailyNotes} Daily Notes werden normale Seiten.`, `${preview.dailyNotes} daily notes become regular pages.`)}
                </small>
              </span>
              <Switch checked={dailyNotes} onChange={setDailyNotes} label={t("Daily Notes ins Journal", "Daily notes into the journal")} />
            </div>
          )}
          {!!preview.templateNotes && (
            <div className="import-sources-option">
              <span className="import-sources-option-text">
                <span>{t("Vorlagen-Ordner als Vorlagen", "Templates folder as templates")}</span>
                <small>
                  {templateNotes
                    ? t(
                        `${preview.templateNotes} Notizen aus dem Vorlagen-Ordner werden gespeicherte Vorlagen; {{title}}, {{date}} und {{time}} werden zu {{Title}}, {{Today}} und {{Now}}.`,
                        `${preview.templateNotes} notes of the templates folder become saved templates; {{title}}, {{date}} and {{time}} become {{Title}}, {{Today}} and {{Now}}.`,
                      )
                    : t(`${preview.templateNotes} Notizen aus dem Vorlagen-Ordner werden normale Seiten.`, `${preview.templateNotes} notes of the templates folder become regular pages.`)}
                </small>
              </span>
              <Switch checked={templateNotes} onChange={setTemplateNotes} label={t("Vorlagen-Ordner als Vorlagen", "Templates folder as templates")} />
            </div>
          )}
          {!!preview.noteEmbeds && (
            <div className="import-sources-option">
              <span className="import-sources-option-text">
                <span>{t("Eingebettete Blöcke als Inhalt einfügen", "Insert embedded blocks as content")}</span>
                <small>
                  {t(
                    `${preview.noteEmbeds} eingebettete Notizen (![[…]]): Notizen und Abschnitte auf einer eigenen Zeile werden Live-Einbettungen, die immer den aktuellen Inhalt zeigen.`,
                    `${preview.noteEmbeds} embedded notes (![[…]]): notes and sections on a line of their own become live embeds that always show the current content.`,
                  )}{" "}
                  {embedNotes
                    ? t(
                        "Eingebettete Blöcke (#^…) werden als Kopie mit Link zur Quelle eingefügt – höchstens drei Ebenen tief.",
                        "Embedded blocks (#^…) are inserted as a copy with a link to the source – at most three levels deep.",
                      )
                    : t("Eingebettete Blöcke (#^…) werden Links.", "Embedded blocks (#^…) become links.")}
                </small>
              </span>
              <Switch checked={embedNotes} onChange={setEmbedNotes} label={t("Eingebettete Blöcke als Inhalt einfügen", "Insert embedded blocks as content")} />
            </div>
          )}
          {preview.warnings.length > 0 && (
            <ul className="import-sources-warnings">
              {preview.warnings.map((warning) => (
                <li key={warning}>{warningText(warning)}</li>
              ))}
            </ul>
          )}
          <div className="import-sources-actions">
            <button
              type="button"
              className="button"
              onClick={() => {
                discard(preview.upload);
                setPreview(null);
                setFile(null);
              }}
            >
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="button" className="button primary" onClick={() => void start()} disabled={!canWrite || preview.tooMany || (!preview.pages && !preview.folders && !preview.templates && !preview.notebooks)}>
              {t("Importieren", "Import")}
            </button>
          </div>
        </div>
      )}
      {done && (
        <p role="status" className="ws-result">
          {done.text}
          {done.report && (
            <>
              {" "}
              <a href={`#page=${done.report.pageId}`}>
                {t(`${done.report.total} Hinweise im Importbericht`, `${done.report.total} notes in the import report`)}
              </a>
            </>
          )}
        </p>
      )}
      {done?.report?.counts?.skipped ? (
        <p className="import-sources-warnings">
          {t(
            `${done.report.counts.skipped} Inhalte hat Notion auch nach mehreren Versuchen nicht geliefert; sie wurden übersprungen und stehen mit dem Grund im Importbericht. Prüfe, ob sie mit der Integration geteilt sind („…“ → Verbindungen), und importiere sie noch einmal – oder nimm den Export von Notion als ZIP.`,
            `Notion did not deliver ${done.report.counts.skipped} items even after several attempts; they were skipped and are listed with the reason in the import report. Check that they are shared with the integration (“…” → Connections) and import them again – or use Notion's export as a ZIP.`,
          )}
        </p>
      ) : null}
    </div>
  );
}
