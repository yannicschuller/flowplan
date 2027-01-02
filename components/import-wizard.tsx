"use client";
// "Importieren" as an assistant on the step dialog (components/step-dialog.tsx)
// – the one way in for every import (Settings → Import & Export, the quick
// search, "Erste Schritte"):
//
//   1 Quelle        the sources as tiles (files and connections), with a
//                   search; a file dropped here is recognised
//                   (lib/import-wizard.ts detectImport) and goes straight
//                   to step 3 with the defaults – the quick path
//   2 Datei / Verbinden  the file picker or drop zone with where to find
//                   the export (lib/migration-sources.ts), or for Notion and
//                   BookStack the token fields and "Verbindung testen" (the
//                   importers' own listing)
//   3 Was & wohin   what was found – the importer's preview (dryRun of
//                   /api/import/source with its warnings), a ZIP's names
//                   read in the browser, a CSV's columns and first rows, a
//                   Jira or Trello export counted – the choice where the
//                   importer takes one (Notion, BookStack) and the target
//                   space (for a CSV also the parent page)
//   4 Optionen      the importer's own options only (pages or database,
//                   AFFiNE's backlinks, Obsidian's daily notes, templates and
//                   embeds, PDF as file pages or notebooks); skippable
//   5 Import        what will happen, then the progress (upload, the job's
//                   steps; files one by one with cancel), then the result:
//                   counts, warnings, the import report and "Öffnen"
//
// The imports are the existing endpoints and limits (lib/import-wizard.ts
// lists them); Anki packages and Slack exports keep their own dialogs (note
// type mapping, people and channels) and are handed over. Tokens stay in
// this component's state until the import is done and are never shown
// again or logged. A failure says what was done and what not. No inline
// styles (strict CSP): app/import-wizard.css.
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  BookOpen,
  Books,
  Cards,
  ChatsCircle,
  Cube,
  CheckCircle,
  Circle,
  Database,
  FileDoc,
  FileHtml,
  FileMd,
  FilePdf,
  FileText,
  FileZip,
  Kanban,
  MagnifyingGlass,
  Notebook,
  NotePencil,
  PlugsConnected,
  PresentationChart,
  Table,
  UploadSimple,
  WarningCircle,
  type Icon,
} from "@phosphor-icons/react";
import { serverMessage } from "@/lib/server-message";
import { storedZip } from "@/lib/stored-zip";
import { parseCsvFile } from "@/lib/database-csv";
import { MIGRATION_SOURCES } from "@/lib/migration-sources";
import {
  IMPORT_SOURCES,
  PAGE_FILE_LIMIT,
  bundleName,
  defaultImportOptions,
  detectImport,
  importSource,
  matchSources,
  pageFormat,
  pageTitle,
  parentPages,
  readZipEntries,
  sheetInBatches,
  shownOptions,
  sourceQuery,
  trackerSummary,
  zipSummary,
  type ImportOptions,
  type ImportSourceId,
  type TrackerSummary,
  type ZipEntryInfo,
  type ZipSummary,
} from "@/lib/import-wizard";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { packageFile } from "@/lib/marketplace-handover";
import { counted, importedLine } from "@/lib/counted";
import { deletedAmong } from "@/lib/unfinished-imports";
import { brokeOff, importRun, postOnce, sendOnce } from "@/lib/upload-retry";
import { useT } from "./i18n";
import { cancelImport, ImportBusy, ImportCancelled, importEnded, importErrorText, importFailed, importGoesOn, importLimitLine, importTooLargeText, refusal, sendImport, startZipImport, waitForJob, warningText, zipOutcome, type ImportLimit, type JobState, type RunningJob } from "./import-client";
import { ImportRunning, ProgressLine, type Progress } from "./import-running";
import { StepDialog, type StepDialogStep } from "./step-dialog";
import { Select } from "./select";
import { Switch } from "./settings-ui";
import { openTemplateFile, useMarketplace } from "./marketplace";
import { needsConnection, reportError } from "./ui";
import { queueDatabaseImport } from "./pending-database-import";
import "@/app/import-wizard.css";

type T = (de: string, en: string) => string;
type SpaceInfo = { id: string; name: string };
type PageInfo = { id: string; title: string; space_id: string; parent_id: string | null; kind?: string; deleted_at?: string | null; template_draft?: unknown };

// What the source import's preview counts (lib/importers/types.ts ImportPreview).
type Preview = {
  source: string;
  title: string;
  pages: number;
  folders: number;
  files: number;
  bytes: number;
  tags: number;
  warnings: string[];
  whiteboards?: number;
  databases?: number;
  journalDays?: number;
  collections?: number;
  notebooks?: number;
  sheets?: number;
  pdfAs?: "file" | "notebook";
  properties?: number;
  icons?: number;
  rowDocuments?: number;
  linkedBelow?: number;
  dailyNotes?: number;
  templateNotes?: number;
  noteEmbeds?: number;
  templates?: number;
  tooMany?: boolean;
  wrapper?: string;
  upload?: string;
};
type Report = { pageId: string; total: number; counts?: { skipped?: number } };
type JobResult = Partial<Preview> & { rootIds?: string[]; rows?: number; report?: Report };
type NotionItem = { id: string; title: string; kind: "page" | "database"; icon?: string };
type Listing = { shelves: { id: number; name: string; books: { id: number; name: string }[] }[]; books: { id: number; name: string }[] };
type BookStackPreview = { shelves: number; books: number; chapters: number; pages: number; images: number; attachments: number; links: number; tags: number; warnings: string[]; tooMany?: boolean };
type CsvLook = { columns: string[]; rows: number; sample: Record<string, string>[]; unreadable: boolean };

const ICONS: Record<ImportSourceId, Icon> = {
  "notion-export": FileZip,
  notion: PlugsConnected,
  markdown: FileMd,
  files: FileText,
  obsidian: Notebook,
  affine: PresentationChart,
  anytype: Cube,
  confluence: Books,
  evernote: NotePencil,
  gdocs: FileHtml,
  word: FileDoc,
  goodnotes: NotePencil,
  pdf: FilePdf,
  bookstack: BookOpen,
  csv: Table,
  tracker: Kanban,
  whiteboard: PresentationChart,
  anki: Cards,
  slack: ChatsCircle,
};

// The shown name and what each source takes.
function sourceTexts(t: T): Record<ImportSourceId, { label: string; hint: string }> {
  return {
    "notion-export": { label: t("Notion (Export)", "Notion (export)"), hint: t("ZIP aus „Export“, HTML oder Markdown", "ZIP from “Export”, HTML or Markdown") },
    notion: { label: t("Notion (API)", "Notion (API)"), hint: t("Direkt mit einem Integrations-Token", "Straight with an integration token") },
    markdown: { label: t("Markdown oder AppFlowy (ZIP)", "Markdown or AppFlowy (ZIP)"), hint: t("Ordner mit Markdown, CSV und Bildern", "Folders with Markdown, CSV and images") },
    files: { label: t("Markdown-, Text- oder HTML-Dateien", "Markdown, text or HTML files"), hint: t("Jede Datei wird eine Seite", "Every file becomes a page") },
    obsidian: { label: "Obsidian", hint: t("Der Tresor als ZIP", "The vault as a ZIP") },
    affine: { label: "AFFiNE", hint: t(".affine oder Snapshot-ZIP", ".affine or snapshot ZIP") },
    anytype: { label: "Anytype", hint: t("Any-Block-Export als JSON (ZIP)", "Any-Block export as JSON (ZIP)") },
    confluence: { label: "Confluence", hint: t("Bereichsexport als HTML oder XML (ZIP)", "Space export as HTML or XML (ZIP)") },
    evernote: { label: "Evernote", hint: t("ENEX-Datei oder ZIP", "ENEX file or ZIP") },
    gdocs: { label: "Google Docs", hint: t("Takeout-ZIP, HTML oder Word", "Takeout ZIP, HTML or Word") },
    word: { label: "Microsoft Word", hint: t(".docx, Apple Pages oder ZIP", ".docx, Apple Pages or ZIP") },
    goodnotes: { label: "GoodNotes", hint: t("PDFs als Notizbücher", "PDFs as notebooks") },
    pdf: { label: "PDF", hint: t("Als Datei-Seite oder Notizbuch", "As a file page or notebook") },
    bookstack: { label: t("BookStack (API)", "BookStack (API)"), hint: t("Mit Adresse und API-Token", "With address and API token") },
    csv: { label: t("CSV, Excel oder Numbers", "CSV, Excel or Numbers"), hint: t("Eine neue Datenbank", "A new database") },
    tracker: { label: t("Jira oder Trello", "Jira or Trello"), hint: t("CSV- oder JSON-Export", "CSV or JSON export") },
    whiteboard: { label: t("Excalidraw oder draw.io", "Excalidraw or draw.io"), hint: t("Zeichnungen als Whiteboards", "Drawings as whiteboards") },
    anki: { label: t("Anki (Lernkarten)", "Anki (flashcards)"), hint: t(".apkg oder .colpkg", ".apkg or .colpkg") },
    slack: { label: "Slack", hint: t("Kanäle und Nachrichten in den Chat", "Channels and messages into the chat") },
  };
}
const count = (n: number) => n.toLocaleString(LOCALE_TAG);
const mb = (bytes: number) => (bytes / 1048576).toFixed(1);

export function ImportWizard({
  workspace,
  spaces,
  pages = [],
  spaceId: initialSpace,
  canWrite,
  importLimit,
  slack = false,
  preset,
  mutate,
  onRefresh,
  onClose,
  onAnki,
  onSlack,
}: {
  workspace: { id: string; name: string };
  // The spaces imports may go to (plain ones, not end-to-end encrypted).
  spaces: SpaceInfo[];
  // Pages of those spaces: the parent page of a new database (CSV). The
  // deleted ones with them: an import that broke off may have made one.
  pages?: PageInfo[];
  spaceId?: string;
  canWrite: boolean;
  importLimit: ImportLimit | null;
  // The Slack import is offered (owners, chat on).
  slack?: boolean;
  preset?: ImportSourceId;
  mutate: (body: Record<string, unknown>) => Promise<unknown>;
  onRefresh: () => Promise<unknown> | unknown;
  onClose: () => void;
  // Hand-overs: the Anki import's own dialog (with the package chosen
  // here) and the Slack import of the settings.
  onAnki: (file: File | null, spaceId: string) => void;
  onSlack: () => void;
}) {
  const t = useT();
  const texts = useMemo(() => sourceTexts(t), [t]);
  const marketplace = useMarketplace();
  const [step, setStep] = useState(preset ? 1 : 0);
  const [source, setSource] = useState<ImportSourceId | null>(preset ?? null);
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [zip, setZip] = useState<ZipSummary | null>(null);
  const [recognised, setRecognised] = useState<ImportSourceId | null>(null);
  const [space, setSpace] = useState(initialSpace && spaces.some((s) => s.id === initialSpace) ? initialSpace : spaces[0]?.id || "");
  const [parent, setParent] = useState("");
  const [options, setOptions] = useState<ImportOptions>(defaultImportOptions);
  // The source import's preview: its progress, then the counts.
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState<Progress | null>(null);
  const [csv, setCsv] = useState<CsvLook | null>(null);
  const [tracker, setTracker] = useState<TrackerSummary>(null);
  // Notion and BookStack: the token stays here until the import is done.
  const [token, setToken] = useState("");
  const [items, setItems] = useState<NotionItem[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [bookstack, setBookstack] = useState({ url: "", tokenId: "", tokenSecret: "" });
  const [listing, setListing] = useState<Listing | null>(null);
  const [shelves, setShelves] = useState<Set<number>>(new Set());
  const [books, setBooks] = useState<Set<number>>(new Set());
  const [bsPreview, setBsPreview] = useState<BookStackPreview | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState("");
  // Another import of the person that still runs (#1819), and whether it ended.
  const [busy, setBusy] = useState<(RunningJob & { ended?: boolean }) | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  // The server's import of this run; it can be cancelled while it only reads.
  const [job, setJob] = useState<({ id: string; asked: boolean } & JobState) | null>(null);
  // The window was closed while it ran.
  const left = useRef(false);
  // A workbook with several sheets: which one (the import asked).
  const [sheets, setSheets] = useState<string[] | null>(null);
  const [sheet, setSheet] = useState(0);
  const [failure, setFailure] = useState<{ text: string; partial?: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const upload = useRef<string | undefined>(undefined);
  const generation = useRef(0);
  // Ends the import of files read here one by one.
  const stop = useRef<AbortController | null>(null);
  const def = source ? importSource(source) : null;
  const route = def?.route;
  const spaceName = spaces.find((s) => s.id === space)?.name || "";

  // The preview's kept upload goes when the assistant does without importing.
  const discard = () => {
    if (upload.current) void sendImport(new URLSearchParams({ upload: upload.current, discard: "1" }), null, () => {}).catch(() => {});
    upload.current = undefined;
  };
  useEffect(() => () => discard(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const resetFound = () => {
    generation.current++;
    discard();
    setPreview(null);
    setChecking(null);
    setZip(null);
    setCsv(null);
    setTracker(null);
    setProblem("");
    setFailure(null);
    setBusy(null);
    setSheets(null);
    setSheet(0);
    setOptions(defaultImportOptions());
  };
  const chooseSource = (id: ImportSourceId) => {
    if (id === source) return;
    resetFound();
    setFiles([]);
    setRecognised(null);
    setSource(id);
  };

  // Several files go to the source import as one ZIP (PDFs, drawings).
  const bundle = (list: File[], id: ImportSourceId) => {
    if (list.length === 1 && id !== "whiteboard") return Promise.resolve(list[0]);
    return Promise.all(list.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))).then(
      (parts) => new File([storedZip(parts) as BlobPart], bundleName(id, list), { type: "application/zip" }),
    );
  };

  // The source import's preview (dryRun), again with the kept upload when
  // the PDF answer changes.
  const check = async (list: File[], id: ImportSourceId, opts: ImportOptions, again = false) => {
    const mine = ++generation.current;
    setPreview(null);
    setProblem("");
    setBusy(null);
    try {
      const file = await bundle(list, id);
      const tooLarge = importTooLargeText(t, file, importLimit);
      if (tooLarge) throw new Error(tooLarge);
      const kept = again ? upload.current : undefined;
      if (!again) discard();
      const query = sourceQuery({ workspaceId: workspace.id, spaceId: space, source: id, name: file.name, options: opts, dryRun: true, upload: kept });
      setChecking(kept ? { phase: "work", share: null } : { phase: "upload", share: 0 });
      const { job } = (await sendImport(query, kept ? null : file, (share) => mine === generation.current && setChecking(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share }))) as { job: string };
      const found = (await waitForJob(job, (share, jobStep) => mine === generation.current && setChecking({ phase: "work", share, step: jobStep }))) as Preview;
      if (mine !== generation.current) {
        if (found.upload) void sendImport(new URLSearchParams({ upload: found.upload, discard: "1" }), null, () => {}).catch(() => {});
        return;
      }
      upload.current = found.upload;
      setPreview(found);
    } catch (error) {
      if (mine !== generation.current) return;
      // A failed preview drops the kept upload on the server.
      upload.current = undefined;
      if (error instanceof ImportBusy) return setBusy(error.running);
      setProblem(importErrorText(t, error, importLimit));
    } finally {
      if (mine === generation.current) setChecking(null);
    }
  };

  // What the chosen files hold, by route.
  const look = async (list: File[], id: ImportSourceId, entries: ZipEntryInfo[] | null) => {
    const kind = importSource(id).route;
    if (kind === "source") return void check(list, id, defaultImportOptions());
    if (kind === "zip") {
      if (id === "whiteboard") setZip({ pages: 0, databases: 0, whiteboards: list.length, files: 0, bytes: list.reduce((n, f) => n + f.size, 0), notion: false });
      else setZip(zipSummary(entries ?? (await readZipEntries(list[0])) ?? []));
      return;
    }
    if (kind === "sheet" && /\.csv$/i.test(list[0].name)) {
      if (list[0].size > 50 * 1024 * 1024) return setProblem(t("Die CSV-Datei ist zu groß (höchstens 50 MB).", "The CSV file is too large (at most 50 MB)."));
      const parsed = parseCsvFile(await list[0].text());
      setCsv({ columns: parsed.columns, rows: parsed.rows.length, sample: parsed.rows.slice(0, 5), unreadable: parsed.unreadable });
      return;
    }
    if (kind === "tracker") {
      if (list[0].size > 30 * 1024 * 1024) return setProblem(t("Die Datei darf maximal 30 MB groß sein.", "The file may be at most 30 MB."));
      setTracker(trackerSummary(list[0].name, await list[0].text(), parseCsvFile));
    }
  };

  // Files chosen or dropped. On the first step they are recognised and the
  // assistant goes straight to "Was & wohin" (the quick path).
  const take = async (list: File[]) => {
    if (!list.length || !canWrite) return;
    setProblem("");
    // A file from the marketplace has a preview of its own.
    const fromMarketplace = packageFile(list);
    if (fromMarketplace) {
      if (!marketplace) return setProblem(t("Das ist eine Datei aus dem Marketplace. Er ist auf dieser Instanz ausgeschaltet.", "This is a file from the marketplace. It is switched off on this instance."));
      onClose();
      return openTemplateFile(fromMarketplace);
    }
    const single = list.length === 1 ? list[0] : null;
    const entries = single && /\.zip$/i.test(single.name) ? await readZipEntries(single) : null;
    const head = single && /\.(csv|json)$/i.test(single.name) ? await single.slice(0, 65536).text() : "";
    const found = detectImport(list, { head, zip: entries });
    let id = source;
    if (step === 0 || !id) {
      if (!found) {
        setFiles([]);
        setProblem(t("Das Format wurde nicht erkannt. Wähl unten, woher die Datei kommt.", "The format was not recognised. Choose below where the file comes from."));
        return;
      }
      id = found.source;
    } else if (found && found.sure && found.source !== id && importSource(id).route !== importSource(found.source).route) {
      // Another source than the tile chosen: the one the file is.
      id = found.source;
    }
    if (list.length > 1 && !importSource(id).multiple) {
      setProblem(t("Mehrere Dateien auf einmal gehen nur als PDFs. Andere Exporte bitte einzeln oder als ZIP wählen.", "Several files at once work for PDFs only. Please choose other exports one at a time or as a ZIP."));
      return;
    }
    resetFound();
    setSource(id);
    setRecognised(found?.sure ? found.source : null);
    setFiles(list);
    if (id === "anki") return onAnki(list[0], space);
    if (step <= 1) setStep(id === "slack" ? 1 : 2);
    await look(list, id, entries);
  };

  /* ---------- Notion and BookStack: connection, listing, preview ---------- */

  const post = async (path: "notion" | "bookstack", body: Record<string, unknown>) => {
    if (needsConnection()) throw new Error(t("Keine Verbindung zum Server.", "No connection to the server."));
    const payload = path === "notion" ? { token } : bookstack;
    const content = JSON.stringify({ workspaceId: workspace.id, spaceId: space, ...payload, ...body });
    // An import starts once, even if its answer was lost.
    const response = await (body.action === "import"
      ? postOnce(`/api/import/${path}`, content)
      : fetch(`/api/import/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: content }));
    const data = (await response.json().catch(() => null)) as ({ error?: string; job?: string; items?: NotionItem[] } & Partial<Listing>) | null;
    if (!response.ok) {
      const refused = refusal(response.status, data);
      throw refused instanceof ImportBusy ? refused : new Error(serverMessage(data?.error) || String(response.status));
    }
    return data || {};
  };
  const connect = async () => {
    setConnecting(true);
    setProblem("");
    try {
      if (source === "notion") {
        const found = (await post("notion", { action: "list" })).items || [];
        setItems(found);
        setChosen(new Set(found.map((i) => i.id)));
      } else {
        const found = (await post("bookstack", { action: "list" })) as Listing;
        const shelfList = found.shelves || [];
        setListing({ shelves: shelfList, books: found.books || [] });
        setShelves(new Set(shelfList.map((s) => s.id)));
        setBooks(new Set([...shelfList.flatMap((s) => s.books.map((b) => b.id)), ...(found.books || []).map((b) => b.id)]));
        setBsPreview(null);
      }
      setStep(2);
    } catch (error) {
      setProblem((error as Error).message === "network" ? t("Keine Verbindung zum Server.", "No connection to the server.") : (error as Error).message);
    } finally {
      setConnecting(false);
    }
  };
  const checkBookStack = async () => {
    setProblem("");
    setBusy(null);
    setChecking({ phase: "work", share: null });
    try {
      const { job } = await post("bookstack", { action: "preview", shelves: [...shelves], books: [...books] });
      if (job) setBsPreview((await waitForJob(job, (share) => setChecking({ phase: "work", share }))) as BookStackPreview);
    } catch (error) {
      if (error instanceof ImportBusy) return setBusy(error.running);
      setProblem((error as Error).message);
    } finally {
      setChecking(null);
    }
  };

  /* ---------- Ready to import? ---------- */

  const previewPages = (p: Preview) => p.pages || p.folders || p.templates || p.notebooks;
  const ready = (() => {
    if (!canWrite || !source || !space || progress || (busy && !busy.ended)) return false;
    switch (route) {
      case "source":
        return !!preview && !preview.tooMany && !!previewPages(preview) && !checking;
      case "zip":
        return !!files.length && !!zip;
      case "files":
        return files.length > 0;
      case "sheet":
        return files.length === 1 && !(csv && (csv.unreadable || !csv.columns.length));
      case "tracker":
        return !!tracker && tracker.records > 0;
      case "notion":
        return !!items && chosen.size > 0;
      case "bookstack":
        return !!listing && books.size > 0 && !bsPreview?.tooMany;
      default:
        return false;
    }
  })();

  /* ---------- The import ---------- */

  const finishJob = (result: JobResult, kind: string): Outcome => {
    // The same kinds as the preview counted (SourcePreview), each on its own.
    const lines = [importedLine(t, options.mode === "database" && kind === "source" ? { rows: result.rows, files: result.files } : result)];
    return { lines, warnings: result.warnings || [], open: result.rootIds?.[0], report: result.report };
  };
  const follow = (id: string) => {
    setJob({ id, asked: false });
    return waitForJob(id, (share, jobStep, state) => {
      setProgress({ phase: "work", share, step: jobStep });
      setJob((now) => ({ id, asked: !!now?.asked, ...state }));
    }) as Promise<JobResult>;
  };
  const cancelJob = async (id: string) => {
    const asked = (value: boolean) => setJob((now) => now && { ...now, asked: value });
    asked(true);
    try {
      if (!(await cancelImport(id))) asked(false);
    } catch (error) {
      asked(false);
      reportError(error);
    }
  };

  const run = async (): Promise<Outcome | null> => {
    const id = source!;
    const deleted = deletedAmong(pages);
    switch (route) {
      case "source": {
        const file = await bundle(files, id);
        const kept = upload.current;
        const query = sourceQuery({ workspaceId: workspace.id, spaceId: space, source: id, name: file.name, options, dryRun: false, upload: kept });
        setProgress(kept ? { phase: "work", share: null } : { phase: "upload", share: 0 });
        // The server drops the kept upload after the import, also a failed one.
        upload.current = undefined;
        const { job } = (await sendImport(query, kept ? null : file, (share) => setProgress(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share }))) as { job: string };
        return finishJob(await follow(job), "source");
      }
      case "zip": {
        const file = id === "whiteboard" ? await bundle(files, id) : files[0];
        const result = zipOutcome(await follow(await startZipImport({ workspaceId: workspace.id, spaceId: space, file }, setProgress)));
        return {
          lines: [importedLine(t, result)],
          warnings: [],
          open: result.rootIds[0],
          report: result.report,
        };
      }
      case "files": {
        const { signal } = (stop.current = new AbortController());
        // After an import that broke off, a file that is in already is not
        // imported once more, unless its page was deleted.
        const attempt = importRun(`page.import:${space}`);
        const still = (made: { id?: string } | null) => pages.some((p) => p.id === made?.id && !p.deleted_at);
        const errors: string[] = [];
        const made: string[] = [];
        const there: string[] = [];
        // A file that is too large or refused is the end of it. Only an
        // import that broke off keeps in mind what is in.
        let broken = false;
        for (const [i, file] of files.entries()) {
          if (signal.aborted) break;
          const now: Progress = { phase: "work", share: i / files.length, done: i, total: files.length };
          setProgress(now);
          if (file.size > PAGE_FILE_LIMIT) {
            errors.push(t(`${file.name}: Datei zu groß (max. 2 MB)`, `${file.name}: file too large (max. 2 MB)`));
            continue;
          }
          try {
            const command = { action: "page.import", workspaceId: workspace.id, spaceId: space, title: pageTitle(file.name), content: await file.text(), format: pageFormat(file.name) };
            let list = made;
            const created = await attempt.send(command, (body) => mutate(body) as Promise<{ id?: string } | null>, {
              signal,
              still,
              gone: (page) => deleted(page?.id),
              onKnown: () => (list = there),
              onWait: () => setProgress({ ...now, waiting: true }),
            });
            if (created?.id) list.push(created.id);
          } catch (error) {
            if (signal.aborted) break;
            broken ||= brokeOff(error);
            errors.push(`${file.name}: ${(error as Error).message}`);
          }
        }
        const imported = made.length + there.length;
        const skipped = files.length - imported - errors.length;
        attempt.end(!skipped && !broken);
        if (!imported && errors.length) throw Object.assign(new Error(errors.join(" ")), { partial: "" });
        const lines = there.length ? [there.length === 1 ? t("1 Seite war schon da.", "1 page was already there.") : t(`${there.length} Seiten waren schon da.`, `${there.length} pages were already there.`)] : [];
        if (made.length || !there.length) lines.unshift(made.length === 1 ? t("1 Seite erstellt.", "1 page created.") : t(`${made.length} Seiten erstellt.`, `${made.length} pages created.`));
        return {
          lines,
          warnings: errors,
          open: made[0] ?? there[0],
          partial: skipped
            ? t(`Abgebrochen: ${imported} von ${files.length} Dateien sind importiert, die übrigen nicht.`, `Cancelled: ${imported} of ${files.length} files were imported, the rest was not.`)
            : undefined,
        };
      }
      case "sheet": {
        const file = files[0];
        if (sheetInBatches(file, csv?.rows ?? null)) {
          // Larger than one answer: an empty database, the file to its own
          // import (mapping, batches with progress and cancel).
          setProgress({ phase: "work", share: null });
          const command = { action: "page.create", workspaceId: workspace.id, spaceId: space, ...(parent ? { parentId: parent } : {}), kind: "database", title: pageTitle(file.name) };
          const created = (await sendOnce("page.create", command, mutate, { gone: (made) => deleted((made as { id?: string } | null)?.id) })) as { id?: string } | null;
          if (!created?.id) throw new Error(t("Die Datenbank wurde nicht erstellt.", "The database was not created."));
          queueDatabaseImport(created.id, file);
          await onRefresh();
          onClose();
          location.hash = `#page=${created.id}`;
          return null;
        }
        setProgress({ phase: "upload", share: null });
        const body = new FormData();
        body.set("spaceId", space);
        if (parent) body.set("parentId", parent);
        if (sheets) body.set("sheet", String(sheet));
        body.set("file", file);
        const response = await postOnce("/api/import/sheet-database", body, { gone: (made) => deleted(made.id) });
        const answer = (await response.json().catch(() => ({}))) as { error?: string; id?: string; rows?: number; fields?: number; truncated?: boolean; sheets?: string[] };
        if (!response.ok) throw new Error(serverMessage(answer.error) || t("Import fehlgeschlagen.", "Import failed."));
        if (answer.sheets) {
          // A workbook: which sheet, then "Importieren" again.
          setSheets(answer.sheets);
          return null;
        }
        return {
          lines: [t(`Neue Datenbank: ${counted(t, "records", answer.rows || 0)}, ${counted(t, "properties", answer.fields || 0)}.`, `New database: ${counted(t, "records", answer.rows || 0)}, ${counted(t, "properties", answer.fields || 0)}.`)],
          warnings: answer.truncated ? [t("Übernommen wurden höchstens die ersten 5.000 Zeilen und 200 Spalten des Blatts.", "At most the first 5,000 rows and 200 columns of the sheet were taken over.")] : [],
          open: answer.id,
        };
      }
      case "tracker": {
        setProgress({ phase: "upload", share: null });
        const body = new FormData();
        body.set("workspaceId", workspace.id);
        body.set("spaceId", space);
        body.set("file", files[0]);
        const response = await postOnce("/api/import/tracker", body, { gone: (made) => deleted(made.pageId) });
        const result = (await response.json().catch(() => ({}))) as { error?: string; rows?: number; comments?: number; pageId?: string };
        if (!response.ok) throw new Error(serverMessage(result.error) || t("Import fehlgeschlagen.", "Import failed."));
        return { lines: [result.rows === 1 ? t(`1 Eintrag und ${result.comments} Kommentare importiert.`, `1 record and ${result.comments} comments imported.`) : t(`${result.rows} Einträge und ${result.comments} Kommentare importiert.`, `${result.rows} records and ${result.comments} comments imported.`)], warnings: [], open: result.pageId };
      }
      case "notion": {
        setProgress({ phase: "work", share: null });
        const picked = (items || []).filter((i) => chosen.has(i.id)).map(({ id: itemId, kind }) => ({ id: itemId, kind }));
        const { job } = await post("notion", { action: "import", items: picked });
        // Forgotten once it is done; until then "Importieren" can go on
        // after an interruption (#1819).
        const result = await follow(job!);
        setToken("");
        return finishJob(result, "notion");
      }
      case "bookstack": {
        setProgress({ phase: "work", share: null });
        const { job } = await post("bookstack", { action: "import", shelves: [...shelves], books: [...books] });
        const result = await follow(job!);
        setBookstack((b) => ({ ...b, tokenId: "", tokenSecret: "" }));
        return finishJob(result, "bookstack");
      }
    }
    return null;
  };
  const start = async () => {
    if (!ready) return;
    if (needsConnection()) return;
    setFailure(null);
    setBusy(null);
    left.current = false;
    setStep(4);
    try {
      const done = await run();
      if (done) {
        if (left.current) importEnded(done.lines.join(" "), done.open);
        else setOutcome(done);
        await onRefresh();
      }
    } catch (error) {
      // Nothing was started: the one that runs, instead of an error.
      if (error instanceof ImportBusy && !left.current) return setBusy(error.running);
      const partial = error instanceof ImportCancelled || error instanceof ImportBusy ? t("Es wurde nichts importiert.", "Nothing was imported.") : (error as { partial?: string }).partial;
      const failed = {
        text: importErrorText(t, error, importLimit),
        partial:
          partial ??
          (route === "notion"
            ? t(
                "Was Flowplan aus Notion schon gelesen hat, bleibt 24 Stunden auf dem Server. Klicke noch einmal auf „Importieren“, dann geht es dort weiter.",
                "What Flowplan has already read from Notion stays on the server for 24 hours. Click “Import” again and it continues from there.",
              )
            : route === "source" || route === "zip" || route === "bookstack"
            ? t(
                `Was bis zum Fehler erstellt wurde, bleibt im Bereich „${spaceName}“; der Rest wurde nicht importiert. Schau dort nach, bevor du es noch einmal versuchst.`,
                `What was created before the error stays in the space “${spaceName}”; the rest was not imported. Have a look there before you try again.`,
              )
            : t("Es wurde nichts importiert.", "Nothing was imported.")),
      };
      if (left.current) (error instanceof ImportCancelled ? importEnded : importFailed)(`${failed.text} ${failed.partial}`);
      else setFailure(failed);
      // A failed source import dropped the upload: its preview is gone too
      // ("Noch einmal prüfen" in step 3).
      if (route === "source") setPreview(null);
      void onRefresh();
    } finally {
      setProgress(null);
      setJob(null);
    }
  };
  const again = () => {
    resetFound();
    setFiles([]);
    setSource(null);
    setRecognised(null);
    setItems(null);
    setListing(null);
    setBsPreview(null);
    setOutcome(null);
    setStep(0);
  };

  /* ---------- The steps ---------- */

  const filesDirty = !!files.length || !!token || !!bookstack.tokenSecret;
  const isApi = def?.kind === "api";
  const handOver = route === "anki" || route === "slack";
  const apiFilled =
    source === "notion" ? token.trim().length >= 20 : bookstack.url.trim().length > 3 && bookstack.tokenId.trim().length >= 8 && bookstack.tokenSecret.trim().length >= 8;
  const steps: StepDialogStep[] = [
    {
      id: "source",
      label: t("Quelle", "Source"),
      canContinue: !!source,
      content: (
        <SourceStep
          texts={texts}
          source={source}
          query={query}
          slack={slack}
          canWrite={canWrite}
          problem={step === 0 ? problem : ""}
          onQuery={setQuery}
          onChoose={chooseSource}
          onFiles={(list) => void take(list)}
          limit={importLimit}
        />
      ),
    },
    {
      id: "connect",
      label: isApi ? t("Verbinden", "Connect") : t("Datei", "File"),
      canContinue: handOver ? false : isApi ? apiFilled : files.length > 0,
      content: source ? (
        <ConnectStep
          source={source}
          texts={texts}
          files={files}
          recognised={recognised}
          problem={step === 1 ? problem : ""}
          limit={importLimit}
          canWrite={canWrite}
          token={token}
          onToken={(v) => {
            setToken(v);
            setItems(null);
          }}
          bookstack={bookstack}
          onBookstack={(patch) => {
            setBookstack((b) => ({ ...b, ...patch }));
            setListing(null);
            setBsPreview(null);
          }}
          connecting={connecting}
          filled={apiFilled}
          connected={source === "notion" ? (items ? items.length : null) : listing ? listing.shelves.length + listing.books.length : null}
          onConnect={() => void connect()}
          onFiles={(list) => void take(list)}
          onAnki={() => onAnki(null, space)}
          onSlack={onSlack}
        />
      ) : null,
    },
    {
      id: "what",
      label: t("Was & wohin", "What & where"),
      canContinue: ready,
      content: source ? (
        <section className="import-wizard-what">
          <div className="import-wizard-found" role="region" aria-label={t("Vorschau des Imports", "Preview of the import")}>
            {checking && <ProgressLine progress={checking} />}
            {problem && step === 2 && (
              <p className="step-dialog-failed" role="alert">
                {problem}
              </p>
            )}
            {busy && step === 2 && <ImportRunning key={busy.job} running={busy} onEnded={() => setBusy((b) => b && { ...b, ended: true })} />}
            {route === "source" && !preview && !checking && !(busy && !busy.ended) && files.length > 0 && (
              <button type="button" className="button compact" onClick={() => void check(files, source, options)}>
                {t("Noch einmal prüfen", "Check again")}
              </button>
            )}
            {route === "source" && preview && <SourcePreview preview={preview} mode={options.mode} options={options} name={texts[source].label} />}
            {route === "zip" && zip && <ZipPreview summary={zip} files={files} />}
            {route === "files" && <FilesPreview files={files} />}
            {route === "sheet" && <SheetPreview file={files[0]} csv={csv} />}
            {route === "tracker" && <TrackerPreview summary={tracker} />}
            {route === "notion" && items && <NotionChoice items={items} chosen={chosen} setChosen={setChosen} />}
            {route === "bookstack" && listing && (
              <BookStackChoice
                listing={listing}
                shelves={shelves}
                books={books}
                setShelves={(s) => {
                  setShelves(s);
                  setBsPreview(null);
                }}
                setBooks={(b) => {
                  setBooks(b);
                  setBsPreview(null);
                }}
                preview={bsPreview}
                checking={!!checking}
                onCheck={() => void checkBookStack()}
              />
            )}
          </div>
          <Target
            workspace={workspace.name}
            spaces={spaces}
            space={space}
            onSpace={(id) => {
              setSpace(id);
              setParent("");
            }}
            pages={route === "sheet" ? parentPages(pages, space) : null}
            parent={parent}
            onParent={setParent}
          />
        </section>
      ) : null,
    },
    {
      id: "options",
      label: t("Optionen", "Options"),
      skippable: true,
      canContinue: ready,
      content: source ? (
        <OptionsStep
          source={source}
          preview={preview}
          options={options}
          setOptions={(next) => {
            const pdfChanged = next.pdfAs !== options.pdfAs;
            setOptions(next);
            // Another PDF answer: the kept upload is previewed again (#936).
            if (pdfChanged && route === "source") void check(files, source, next, true);
          }}
          csvInBatches={route === "sheet" && !!files[0] && sheetInBatches(files[0], csv?.rows ?? null)}
        />
      ) : null,
    },
    {
      id: "import",
      label: t("Import", "Import||section"),
      canContinue: ready,
      content: source ? (
        <ImportStep
          summary={summaryLines(t, { source, texts, files, space: spaceName, route, options, items: chosen.size, books: books.size, csv, preview, parent: pages.find((p) => p.id === parent)?.title })}
          progress={progress}
          failure={failure}
          sheets={sheets}
          sheet={sheet}
          onSheet={setSheet}
          cancel={
            route === "files"
              ? {
                  label: t("Abbrechen", "Cancel"),
                  stopping: !!progress?.stopping,
                  run: () => {
                    stop.current?.abort();
                    setProgress((now) => now && { ...now, waiting: false, stopping: true });
                  },
                }
              : job && (job.cancellable || job.cancelling || job.asked)
                ? { label: t("Import abbrechen", "Cancel import"), stopping: job.asked || !!job.cancelling, run: () => void cancelJob(job.id) }
                : null
          }
          busy={busy && step === 4 ? <ImportRunning key={busy.job} running={busy} onEnded={() => setBusy((b) => b && { ...b, ended: true })} /> : null}
        />
      ) : null,
    },
  ];
  return (
    <StepDialog
      title={t("Importieren", "Import")}
      className="import-wizard"
      steps={steps}
      step={step}
      onStepChange={(next) => {
        setProblem("");
        // "Weiter" on a connection not tested yet: test it.
        if (step === 1 && next === 2 && isApi && !(source === "notion" ? items : listing)) return void connect();
        setStep(next);
      }}
      submitEverywhere
      submitLabel={step === 4 ? t("Importieren", "Import") : t("Jetzt importieren", "Import now")}
      submitDisabled={!ready}
      busy={!!progress}
      busyLabel={t("Import läuft …", "Importing …")}
      // Not the files read here one by one, nor a workbook that may ask back.
      onCloseBusy={
        route === "files" || route === "sheet"
          ? undefined
          : () => {
              left.current = true;
              importGoesOn();
              onClose();
            }
      }
      dirty={filesDirty && !outcome && !(isApi && progress)}
      discardText={t("Den Import abbrechen? Die gewählte Datei und die Verbindung werden vergessen.", "Cancel the import? The chosen file and the connection are forgotten.")}
      discardLabel={t("Import abbrechen", "Cancel import")}
      keepLabel={t("Weiter importieren", "Keep importing")}
      onSubmit={start}
      onClose={() => {
        discard();
        onClose();
      }}
      aside={step > 0 && source ? <Aside source={source} texts={texts} files={files} space={spaceName} ready={ready} /> : undefined}
      done={
        outcome ? (
          <Done
            outcome={outcome}
            onOpen={(id) => {
              onClose();
              location.hash = `#page=${id}`;
            }}
            onAgain={again}
            onClose={onClose}
          />
        ) : undefined
      }
    />
  );
}

/* ---------- Step 1: the source ---------- */

function DropZone({ accept, multiple, label, disabled, onFiles, children }: { accept?: string; multiple?: boolean; label: string; disabled?: boolean; onFiles: (files: File[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!disabled) onFiles([...(e.dataTransfer?.files || [])]);
  };
  return (
    <label
      className="import-wizard-drop"
      data-takes-files
      data-over={over || undefined}
      data-disabled={disabled || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <UploadSimple size={26} weight="duotone" aria-hidden />
      {children}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => {
          const list = [...(e.target.files || [])];
          e.target.value = "";
          if (list.length) onFiles(list);
        }}
      />
    </label>
  );
}

function SourceStep({
  texts,
  source,
  query,
  slack,
  canWrite,
  problem,
  onQuery,
  onChoose,
  onFiles,
  limit,
}: {
  texts: ReturnType<typeof sourceTexts>;
  source: ImportSourceId | null;
  query: string;
  slack: boolean;
  canWrite: boolean;
  problem: string;
  onQuery: (q: string) => void;
  onChoose: (id: ImportSourceId) => void;
  onFiles: (files: File[]) => void;
  limit: ImportLimit | null;
}) {
  const t = useT();
  const name = useId();
  const offered = IMPORT_SOURCES.filter((s) => s.id !== "slack" || slack);
  const shown = matchSources(query, (id) => texts[id].label, offered);
  const group = (kind: "file" | "api", title: string) => {
    const list = shown.filter((s) => s.kind === kind);
    if (!list.length) return null;
    return (
      <fieldset className="import-wizard-group">
        <legend>{title}</legend>
        <div className="import-wizard-tiles">
          {list.map((s) => {
            const on = source === s.id;
            const Glyph = ICONS[s.id];
            return (
              <label key={s.id} className="import-wizard-tile" data-checked={on || undefined} data-source={s.id}>
                <input type="radio" name={name} value={s.id} checked={on} onChange={() => onChoose(s.id)} />
                <Glyph size={22} weight={on ? "fill" : "duotone"} aria-hidden />
                <span className="import-wizard-tile-text">
                  <span>{texts[s.id].label}</span>
                  <small>{texts[s.id].hint}</small>
                </span>
                <span className="import-wizard-tile-check" aria-hidden>
                  {on ? <CheckCircle size={18} weight="fill" /> : <Circle size={18} />}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
    );
  };
  return (
    <div className="import-wizard-source">
      {!canWrite && <p className="step-dialog-failed">{t("Importieren dürfen nur Mitglieder mit Bearbeitungsrechten.", "Only members who may edit can import.")}</p>}
      <DropZone label={t("Datei für den Import", "File to import")} multiple disabled={!canWrite} onFiles={onFiles}>
        <span className="import-wizard-drop-text">
          <strong>{t("Datei hierher ziehen oder auswählen", "Drop a file here or choose one")}</strong>
          <small>
            {t("Flowplan erkennt, woher sie kommt, und zeigt dir gleich, was importiert wird.", "Flowplan recognises where it comes from and shows you right away what will be imported.")}
            {limit && <> {importLimitLine(t, limit)}</>}
          </small>
        </span>
      </DropZone>
      {problem && (
        <p className="step-dialog-failed" role="alert">
          {problem}
        </p>
      )}
      <label className="import-wizard-search">
        <MagnifyingGlass size={16} aria-hidden />
        <input type="search" value={query} placeholder={t("Quelle suchen …", "Search sources …")} aria-label={t("Quelle suchen", "Search sources")} onChange={(e) => onQuery(e.target.value)} />
      </label>
      {group("file", t("Datei hochladen", "Upload a file"))}
      {group("api", t("Direkt verbinden", "Connect directly"))}
      {!shown.length && <p className="wizard-hint">{t("Keine Quelle gefunden.", "No source found.")}</p>}
    </div>
  );
}

/* ---------- Step 2: the file or the connection ---------- */

// Where the export is, per source (lib/migration-sources.ts), and what
// else to know.
const GUIDES: Partial<Record<ImportSourceId, string>> = { "notion-export": "notion", affine: "affine", anytype: "anytype", obsidian: "obsidian", evernote: "evernote", confluence: "confluence", gdocs: "gdocs" };
function sourceNote(t: T, source: ImportSourceId) {
  switch (source) {
    case "markdown":
      return t(
        "Markdown wird zu Seiten, CSV zu Datenbanken, Excalidraw- und draw.io-Zeichnungen zu Whiteboards, Ordner zu Unterseiten. Bilder und Dateien, auf die Markdown verweist, werden hochgeladen; Eintragsseiten aus Notion werden den Einträgen zugeordnet. Notions HTML-Export (Exportieren → HTML) behält auch Toggles, Callouts und Farben sowie die Eigenschaftstypen; Verknüpfungen zwischen Datenbanken des Exports bleiben erhalten, Formeln und Rollups kommen als Werte. Was nicht übernommen werden kann, listet ein Importbericht. So groß wie die größte Datei beim Hochladen (100 bis 1024 MB), 10.000 Seiten (vom Betreiber einstellbar) und 5.000 Einträge je Tabelle.",
        "Markdown becomes pages, CSV databases, Excalidraw and draw.io drawings whiteboards, folders sub-pages. Images and files referenced in Markdown are uploaded; Notion record pages are matched to their records. Notion's HTML export (Export → HTML) also keeps toggles, callouts and colours as well as the property types; relations between databases of the export are kept, formulas and rollups come as values. What cannot be carried over is listed in an import report. As large as the largest upload (100 to 1024 MB), 10,000 pages (adjustable by the operator) and 5,000 records per table.",
      );
    case "anytype":
      return t(
        "Seiten, Notizen und Aufgaben werden Seiten mit ihren Blöcken, Relationen ihre Eigenschaften und Tags; Sets und Sammlungen werden Datenbanken mit ihren Ansichten, Objekte anderer Typen eine Datenbank je Typ. Links zwischen Objekten, Bilder und Dateien bleiben erhalten. Was nicht übernommen werden kann, listet ein Importbericht.",
        "Pages, notes and tasks become pages with their blocks, relations their properties and tags; sets and collections become databases with their views, objects of other types one database per type. Links between objects, images and files are kept. What cannot be carried over is listed in an import report.",
      );
    case "files":
      return t("Jede Datei wird eine neue Seite im Zielbereich, höchstens 2 MB je Datei.", "Every file becomes a new page in the target space, at most 2 MB per file.");
    case "word":
      return t(
        "Ein Word-Dokument (.docx) wird eine Seite mit dem Dateinamen als Titel; ein ZIP mit mehreren .docx-Dateien wird ein Seitenbaum, Ordner werden zu übergeordneten Seiten. Ältere Word-Dateien (.doc) bitte vorher als .docx speichern. OneNote: Seite oder Abschnitt in OneNote als Word-Dokument (.docx) exportieren.",
        "A Word document (.docx) becomes a page titled by its file name; a ZIP with several .docx files becomes a page tree, folders become parent pages. Please save older Word files (.doc) as .docx first. OneNote: export the page or section from OneNote as a Word document (.docx).",
      );
    case "goodnotes":
      return t(
        "In GoodNotes das Notizbuch über Teilen bzw. Exportieren als PDF sichern (mit Seitenvorlagen). Jedes PDF wird ein Notizbuch mit dem Dateinamen als Titel, jede Seite ein Blatt mit der Seite als Hintergrund – du schreibst darauf weiter. Mehrere PDFs auf einmal oder ein ZIP (etwa der Backup-Ordner im PDF-Format) ergeben mehrere Notizbücher, Ordner werden zu übergeordneten Seiten. Das GoodNotes-eigene Format (.goodnotes) kann Flowplan nicht lesen.",
        "In GoodNotes, save the notebook as PDF via Share or Export (with page templates). Each PDF becomes a notebook titled by its file name, each page a sheet with the page as its background – you keep writing on it. Several PDFs at once or a ZIP (for example the backup folder in PDF format) give several notebooks, folders become parent pages. Flowplan cannot read GoodNotes' own format (.goodnotes).",
      );
    case "csv":
      return t(
        "Das gewählte Blatt wird eine neue Datenbank: Die erste Zeile nennt die Eigenschaften. Die Datei selbst wird nicht gespeichert.",
        "The chosen sheet becomes a new database: the first row names the properties. The file itself is not stored.",
      );
    case "tracker":
      return t(
        "Jira: Vorgänge als CSV exportieren (alle Felder). Trello: Board-Menü → Drucken, exportieren und teilen → Als JSON exportieren. Daraus wird eine neue Datenbank mit Status, Priorität, Zuständigen, Labels, Story Points und Unteraufgaben; Beschreibungen werden zum Inhalt, Kommentare zu Kommentaren, Anhänge zu Links.",
        "Jira: export issues as CSV (all fields). Trello: board menu → Print, export and share → Export as JSON. This becomes a new database with status, priority, assignees, labels, story points and subtasks; descriptions become the content, comments comments, attachments links.",
      );
    case "whiteboard":
      return t("Jede Zeichnung wird ein Whiteboard mit ihren Formen, Texten und Verbindungen.", "Every drawing becomes a whiteboard with its shapes, texts and connections.");
    case "pdf":
      return t("Jedes PDF wird eine Seite mit dem PDF-Viewer – oder ein Notizbuch, auf dem du weiterschreibst. Das wählst du in den Optionen.", "Each PDF becomes a page with the PDF viewer – or a notebook you keep writing on. You choose that in the options.");
    default:
      return "";
  }
}

function ConnectStep({
  source,
  texts,
  files,
  recognised,
  problem,
  limit,
  canWrite,
  token,
  onToken,
  bookstack,
  onBookstack,
  connecting,
  filled,
  connected,
  onConnect,
  onFiles,
  onAnki,
  onSlack,
}: {
  source: ImportSourceId;
  texts: ReturnType<typeof sourceTexts>;
  files: File[];
  recognised: ImportSourceId | null;
  problem: string;
  limit: ImportLimit | null;
  canWrite: boolean;
  token: string;
  onToken: (v: string) => void;
  bookstack: { url: string; tokenId: string; tokenSecret: string };
  onBookstack: (patch: Partial<{ url: string; tokenId: string; tokenSecret: string }>) => void;
  connecting: boolean;
  filled: boolean;
  connected: number | null;
  onConnect: () => void;
  onFiles: (files: File[]) => void;
  onAnki: () => void;
  onSlack: () => void;
}) {
  const t = useT();
  const def = importSource(source);
  const guide = MIGRATION_SOURCES.find((m) => m.id === GUIDES[source]);
  const note = sourceNote(t, source);
  const failed = problem && (
    <p className="step-dialog-failed" role="alert">
      {problem}
    </p>
  );
  if (source === "anki")
    return (
      <div className="import-wizard-connect">
        <p className="wizard-hint">
          {t(
            "Anki-Pakete haben einen eigenen Ablauf: Du ordnest dort die Notiztypen den Seiten der Karten zu und wählst, ob der Lernstand mitkommt.",
            "Anki packages have their own flow: there you map the note types to the sides of the cards and choose whether the learning progress comes along.",
          )}
        </p>
        <button type="button" className="button primary" disabled={!canWrite} onClick={onAnki}>
          <Cards size={16} aria-hidden /> {t("Anki-Paket importieren …", "Import Anki package …")}
        </button>
      </div>
    );
  if (source === "slack")
    return (
      <div className="import-wizard-connect">
        <p className="wizard-hint">
          {t(
            "Der Slack-Import hat einen eigenen Ablauf in den Einstellungen: Du ordnest dort die Personen aus Slack den Mitgliedern zu und wählst die Kanäle.",
            "The Slack import has its own flow in the settings: there you match the people from Slack to members and choose the channels.",
          )}
        </p>
        <button type="button" className="button primary" onClick={onSlack}>
          <ChatsCircle size={16} aria-hidden /> {t("Zum Slack-Import", "To the Slack import")}
        </button>
      </div>
    );
  if (source === "notion" || source === "bookstack")
    return (
      <div className="import-wizard-connect">
        <p className="wizard-hint">
          {source === "notion"
            ? t(
                "Öffne notion.so/profile/integrations, erstelle mit „Neue Integration“ eine interne Integration für deinen Arbeitsbereich (Berechtigung „Inhalte lesen“; „Benutzerinformationen lesen“, damit Personen zu Mitgliedern werden) und kopiere unter „Konfiguration“ das Secret. Teile dann die Seiten und Datenbanken mit ihr: auf der Seite oben rechts „…“ → Verbindungen → die Integration wählen (Unterseiten gehören dazu). Das Token wird nur für diesen Import verwendet und nicht gespeichert.",
                "Open notion.so/profile/integrations, create an internal integration for your workspace with “New integration” (capability “Read content”; “Read user information” so that people become members) and copy the secret under “Configuration”. Then share the pages and databases with it: on the page, “…” at the top right → Connections → choose the integration (sub-pages are included). The token is only used for this import and not stored.",
              )
            : t(
                "Erstelle in BookStack unter deinem Profil → „Access & Security“ → „API Tokens“ ein Token und kopiere Token-ID und Token-Secret; deine Rolle braucht die Berechtigung „Access system API“. Importiert wird, was dein Konto sehen darf: Regale, Bücher, Kapitel und Seiten mit Bildern, Anhängen und Tags (ohne Entwürfe und Versionen). Das Token wird nur für diesen Import verwendet und nicht gespeichert.",
                "In BookStack, create a token under your profile → “Access & Security” → “API Tokens” and copy the token ID and token secret; your role needs the permission “Access system API”. What your account may see is imported: shelves, books, chapters and pages with images, attachments and tags (without drafts and revisions). The token is only used for this import and not stored.",
              )}
        </p>
        <div className="import-wizard-fields">
          {source === "notion" ? (
            <label>
              {t("Integrations-Token", "Integration token")}
              <input type="password" autoComplete="off" spellCheck={false} value={token} maxLength={300} placeholder="ntn_…" disabled={!canWrite || connecting} onChange={(e) => onToken(e.target.value)} />
            </label>
          ) : (
            <>
              <label>
                {t("Adresse von BookStack", "BookStack address")}
                <input
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={bookstack.url}
                  maxLength={500}
                  placeholder="https://wiki.example.org"
                  disabled={!canWrite || connecting}
                  onChange={(e) => onBookstack({ url: e.target.value })}
                />
              </label>
              <label>
                {t("Token-ID", "Token ID")}
                <input type="text" autoComplete="off" spellCheck={false} value={bookstack.tokenId} maxLength={200} disabled={!canWrite || connecting} onChange={(e) => onBookstack({ tokenId: e.target.value })} />
              </label>
              <label>
                {t("Token-Secret", "Token secret")}
                <input type="password" autoComplete="off" spellCheck={false} value={bookstack.tokenSecret} maxLength={200} disabled={!canWrite || connecting} onChange={(e) => onBookstack({ tokenSecret: e.target.value })} />
              </label>
              <p className="wizard-hint">
                {t(
                  "Läuft BookStack in deinem lokalen Netz (etwa http://192.168.…), muss die Administration von Flowplan das mit FLOWPLAN_IMPORT_ALLOW_PRIVATE=true erlauben.",
                  "If BookStack runs in your local network (such as http://192.168.…), the administration of Flowplan has to allow it with FLOWPLAN_IMPORT_ALLOW_PRIVATE=true.",
                )}
              </p>
            </>
          )}
        </div>
        <div className="import-wizard-test">
          <button
            type="button"
            className="button"
            disabled={!canWrite || connecting || !filled}
            onClick={onConnect}
          >
            <PlugsConnected size={15} aria-hidden /> {connecting ? t("Wird geladen …", "Loading …") : t("Verbindung testen", "Test connection")}
          </button>
          {connected !== null && (
            <span className="import-wizard-ok" role="status">
              <CheckCircle size={16} weight="fill" aria-hidden />
              {source === "notion" ? (connected === 1 ? t("Verbunden: 1 Seite oder Datenbank", "Connected: 1 page or database") : t(`Verbunden: ${connected} Seiten und Datenbanken`, `Connected: ${connected} pages and databases`)) : (connected === 1 ? t("Verbunden: 1 Regal oder Buch", "Connected: 1 shelf or book") : t(`Verbunden: ${connected} Regale und Bücher`, `Connected: ${connected} shelves and books`))}
            </span>
          )}
        </div>
        {failed}
      </div>
    );
  return (
    <div className="import-wizard-connect">
      {guide && (
        <div className="import-wizard-guide">
          <strong>{t(`So kommst du an deinen Export aus ${guide.name}`, `How to get your export from ${guide.name}`)}</strong>
          <ol>
            {guide.steps.map((s) => (
              <li key={s.en}>{t(s.de, s.en)}</li>
            ))}
          </ol>
        </div>
      )}
      {note && <p className="wizard-hint">{note}</p>}
      <DropZone label={t("Datei für den Import", "File to import")} accept={def.accept} multiple={def.multiple} disabled={!canWrite} onFiles={onFiles}>
        <span className="import-wizard-drop-text">
          <strong>{files.length ? t("Andere Datei wählen", "Choose another file") : t("Datei hierher ziehen oder auswählen", "Drop a file here or choose one")}</strong>
          <small>{limit ? importLimitLine(t, limit) : texts[source].hint}</small>
        </span>
      </DropZone>
      {files.length > 0 && (
        <ul className="import-wizard-files" aria-label={t("Gewählte Dateien", "Chosen files")}>
          {files.map((f) => (
            <li key={`${f.name}-${f.size}`}>
              <FileText size={15} aria-hidden />
              <span className="ws-break">{f.name}</span>
              <small>{mb(f.size)} MB</small>
            </li>
          ))}
        </ul>
      )}
      {recognised && files.length > 0 && (
        <p className="import-wizard-ok" role="status">
          <CheckCircle size={16} weight="fill" aria-hidden /> {t(`Erkannt: ${texts[recognised].label}`, `Recognised: ${texts[recognised].label}`)}
        </p>
      )}
      {failed}
    </div>
  );
}

/* ---------- Step 3: what was found, where it goes ---------- */

function SourcePreview({ preview, mode, options, name }: { preview: Preview; mode: "pages" | "database"; options: ImportOptions; name: string }) {
  const t = useT();
  // Obsidian (#668): switched off, daily notes and templates stay pages.
  const dailyOff = !options.dailyNotes && !!preview.dailyNotes;
  const templatesOff = !options.templates && !!preview.templateNotes;
  const shownPages = (preview.pages || 0) + (dailyOff ? preview.dailyNotes || 0 : 0) + (templatesOff ? preview.templateNotes || 0 : 0);
  const shownTemplates = Math.max(0, (preview.templates || 0) - (templatesOff ? preview.templateNotes || 0 : 0));
  return (
    <>
      <strong className="ws-break">
        {preview.pdfAs === "file" ? "PDF" : name}: {preview.title}
      </strong>
      <ul className="import-wizard-counts">
        {mode === "pages" && preview.wrapper && <li>{t(`Alles unter einer Seite „${preview.wrapper}“`, `Everything below a page “${preview.wrapper}”`)}</li>}
        {!(preview.notebooks && !preview.pages) && <li>{mode === "database" ? shownPages === 1 ? t("1 Eintrag", "1 record") : t(`${shownPages} Einträge`, `${shownPages} records`) : counted(t, "pages", shownPages)}</li>}
        {preview.folders > 0 && mode === "pages" && <li>{counted(t, "folders", preview.folders)}</li>}
        <li>{counted(t, "files", preview.files)} ({mb(preview.bytes)} MB)</li>
        {preview.tags > 0 && <li>{counted(t, "tags", preview.tags)}</li>}
        {mode === "pages" && !!preview.whiteboards && <li>{counted(t, "whiteboards", preview.whiteboards)}</li>}
        {mode === "pages" && !!preview.databases && <li>{counted(t, "databases", preview.databases)}</li>}
        {!!preview.notebooks && <li>{counted(t, "notebooks", preview.notebooks)}{!!preview.sheets && ` · ${counted(t, "sheets", preview.sheets)}`}</li>}
        {!!preview.collections && <li>{counted(t, "collections", preview.collections)}</li>}
        {!!preview.journalDays && !dailyOff && <li>{preview.journalDays === 1 ? t("1 Tag ins Journal", "1 day into the journal") : t(`${preview.journalDays} Tage ins Journal`, `${preview.journalDays} days into the journal`)}</li>}
        {mode === "pages" && !!preview.properties && <li>{counted(t, "properties", preview.properties)}</li>}
        {mode === "pages" && !!preview.icons && <li>{counted(t, "icons", preview.icons)}</li>}
        {mode === "pages" && !!preview.rowDocuments && <li>{preview.rowDocuments === 1 ? t("1 Dokument als Inhalt eines Datenbankeintrags", "1 document as content of a database record") : t(`${preview.rowDocuments} Dokumente als Inhalt von Datenbankeinträgen`, `${preview.rowDocuments} documents as content of database records`)}</li>}
        {!!shownTemplates && <li>{counted(t, "templates", shownTemplates)}</li>}
      </ul>
      <Warnings list={preview.warnings} />
      {preview.tooMany && (
        <p className="step-dialog-failed">{t("Das sind mehr Seiten, als ein Import bringen darf. Teile den Export auf.", "That is more pages than one import may bring. Split the export.")}</p>
      )}
    </>
  );
}

function Warnings({ list }: { list: string[] }) {
  const t = useT();
  if (!list.length) return null;
  return (
    <div className="import-wizard-warnings">
      <strong>
        <WarningCircle size={15} aria-hidden /> {list.length === 1 ? t("1 Hinweis", "1 note||hint") : t(`${list.length} Hinweise`, `${list.length} notes||hints`)}
      </strong>
      <ul>
        {list.map((w) => (
          <li key={w}>{warningText(w)}</li>
        ))}
      </ul>
    </div>
  );
}

function ZipPreview({ summary, files }: { summary: ZipSummary; files: File[] }) {
  const t = useT();
  return (
    <>
      <strong className="ws-break">{files.map((f) => f.name).join(", ")}</strong>
      <ul className="import-wizard-counts">
        {summary.pages > 0 && <li>{counted(t, "pages", summary.pages)}</li>}
        {summary.databases > 0 && <li>{counted(t, "databases", summary.databases)}</li>}
        {!!summary.records && <li>{summary.records === 1 ? t("1 Eintrag", "1 record") : t(`${summary.records} Einträge`, `${summary.records} records`)}</li>}
        {summary.whiteboards > 0 && <li>{counted(t, "whiteboards", summary.whiteboards)}</li>}
        <li>{counted(t, "files", summary.files)} ({mb(summary.bytes)} MB)</li>
      </ul>
      {summary.notion && <p className="wizard-hint">{t("Ein Export aus Notion: Eintragsseiten werden den Einträgen ihrer Datenbank zugeordnet.", "An export from Notion: record pages are matched to the records of their database.")}</p>}
      {!summary.pages && !summary.databases && !summary.whiteboards && (
        <p className="step-dialog-failed">{t("Im ZIP sind keine Markdown-, HTML- oder CSV-Dateien. Wähl die Quelle, aus der es kommt.", "The ZIP holds no Markdown, HTML or CSV files. Choose the source it comes from.")}</p>
      )}
      <p className="wizard-hint">{t("Gezählt nach den Dateinamen im ZIP – was nicht übernommen werden kann, listet danach der Importbericht.", "Counted by the file names in the ZIP – what cannot be carried over is listed in the import report afterwards.")}</p>
    </>
  );
}

function FilesPreview({ files }: { files: File[] }) {
  const t = useT();
  const large = files.filter((f) => f.size > PAGE_FILE_LIMIT);
  return (
    <>
      <strong>{files.length === 1 ? t("1 Seite", "1 page") : t(`${files.length} Seiten`, `${files.length} pages`)}</strong>
      <ul className="import-wizard-counts">
        {files.slice(0, 8).map((f) => (
          <li key={`${f.name}-${f.size}`} className="ws-break">
            {pageTitle(f.name)}
          </li>
        ))}
        {files.length > 8 && <li>{t(`und ${files.length - 8} weitere`, `and ${files.length - 8} more`)}</li>}
      </ul>
      {large.length > 0 && <Warnings list={large.map((f) => t(`${f.name}: Datei zu groß (max. 2 MB)`, `${f.name}: file too large (max. 2 MB)`))} />}
    </>
  );
}

function SheetPreview({ file, csv }: { file?: File; csv: CsvLook | null }) {
  const t = useT();
  if (!file) return null;
  if (!csv)
    return (
      <>
        <strong className="ws-break">{file.name}</strong>
        <p className="wizard-hint">
          {t("Die Arbeitsmappe liest der Server beim Import; hat sie mehrere Blätter, fragt Flowplan dann, welches.", "The server reads the workbook during the import; if it has several sheets, Flowplan asks which one then.")}
        </p>
      </>
    );
  if (csv.unreadable || !csv.columns.length) return <p className="step-dialog-failed">{t("CSV konnte nicht gelesen werden.", "The CSV could not be read.")}</p>;
  const columns = csv.columns.slice(0, 6);
  return (
    <>
      <strong className="ws-break">
        {file.name}: {`${counted(t, "records", csv.rows)}, ${counted(t, "columns", csv.columns.length)}`}
      </strong>
      <div className="import-wizard-table">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {csv.sample.map((row, i) => (
              <tr key={i}>
                {columns.map((c) => (
                  <td key={c}>{row[c]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="wizard-hint">{t("Die erste Zeile nennt die Eigenschaften der neuen Datenbank; ihre Typen erkennt Flowplan an den Werten.", "The first row names the properties of the new database; Flowplan recognises their types by the values.")}</p>
    </>
  );
}

function TrackerPreview({ summary }: { summary: TrackerSummary }) {
  const t = useT();
  if (!summary) return <p className="step-dialog-failed">{t("Die Datei ist kein Export aus Jira oder Trello.", "The file is not an export from Jira or Trello.")}</p>;
  return (
    <>
      <strong className="ws-break">
        {summary.kind === "trello" ? "Trello" : "Jira"}: {summary.name}
      </strong>
      <ul className="import-wizard-counts">
        <li>{summary.records === 1 ? t("1 Eintrag", "1 record") : t(`${count(summary.records)} Einträge`, `${count(summary.records)} records`)}</li>
        {summary.lists !== undefined && <li>{summary.lists === 1 ? t("1 Liste als Status", "1 list as status") : t(`${summary.lists} Listen als Status`, `${summary.lists} lists as status`)}</li>}
        <li>{counted(t, "comments", summary.comments)}</li>
      </ul>
    </>
  );
}

function NotionChoice({ items, chosen, setChosen }: { items: NotionItem[]; chosen: Set<string>; setChosen: (s: Set<string>) => void }) {
  const t = useT();
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };
  return (
    <>
      <strong>{t("Was importiert werden soll", "What to import")}</strong>
      {items.length ? (
        <ul className="import-wizard-choice">
          {items.map((item) => (
            <li key={item.id}>
              <label>
                <input type="checkbox" checked={chosen.has(item.id)} onChange={() => toggle(item.id)} />
                {item.icon ? <span aria-hidden>{item.icon}</span> : item.kind === "database" ? <Database aria-hidden /> : <FileText aria-hidden />}
                <span className="ws-break">{item.title}</span>
                {item.kind === "database" && <small>{t("Datenbank", "Database")}</small>}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="step-dialog-failed">
          {t(
            "Die Integration sieht keine Seiten. Teile die Seiten in Notion über „…“ → Verbindungen mit ihr und lade erneut.",
            "The integration sees no pages. Share the pages with it in Notion via “…” → Connections and load again.",
          )}
        </p>
      )}
      <p className="wizard-hint">
        {t(
          "Unterseiten, Datenbanken mit ihren Einträgen und Dateien kommen mit. Was nicht übernommen werden kann, steht danach im Importbericht.",
          "Sub-pages, databases with their records and files come along. What cannot be carried over is listed in the import report afterwards.",
        )}
      </p>
    </>
  );
}

function BookStackChoice({
  listing,
  shelves,
  books,
  setShelves,
  setBooks,
  preview,
  checking,
  onCheck,
}: {
  listing: Listing;
  shelves: Set<number>;
  books: Set<number>;
  setShelves: (s: Set<number>) => void;
  setBooks: (s: Set<number>) => void;
  preview: BookStackPreview | null;
  checking: boolean;
  onCheck: () => void;
}) {
  const t = useT();
  const toggleShelf = (id: number) => {
    const shelf = listing.shelves.find((s) => s.id === id);
    const on = !shelves.has(id);
    const nextShelves = new Set(shelves);
    const nextBooks = new Set(books);
    if (on) nextShelves.add(id);
    else nextShelves.delete(id);
    for (const book of shelf?.books || []) {
      if (on) nextBooks.add(book.id);
      else nextBooks.delete(book.id);
    }
    setShelves(nextShelves);
    setBooks(nextBooks);
  };
  const toggleBook = (id: number) => {
    const next = new Set(books);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setBooks(next);
  };
  const bookBox = (book: { id: number; name: string }, key: string) => (
    <li key={key}>
      <label>
        <input type="checkbox" checked={books.has(book.id)} onChange={() => toggleBook(book.id)} />
        <BookOpen aria-hidden />
        <span className="ws-break">{book.name}</span>
      </label>
    </li>
  );
  return (
    <div role="group" aria-label={t("Regale und Bücher aus BookStack", "Shelves and books from BookStack")}>
      <strong>{t("Was importiert werden soll", "What to import")}</strong>
      {!listing.shelves.length && !listing.books.length ? (
        <p className="step-dialog-failed">{t("Das Token sieht keine Regale und Bücher. Prüfe die Rechte des Kontos in BookStack.", "The token sees no shelves and books. Check the account's permissions in BookStack.")}</p>
      ) : (
        <ul className="import-wizard-choice">
          {listing.shelves.map((shelf) => (
            <li key={`shelf-${shelf.id}`}>
              <label>
                <input type="checkbox" checked={shelves.has(shelf.id)} onChange={() => toggleShelf(shelf.id)} />
                <Books aria-hidden />
                <span className="ws-break">{shelf.name}</span>
                <small>{t("Regal", "Shelf")}</small>
              </label>
              {shelf.books.length > 0 && <ul>{shelf.books.map((book) => bookBox(book, `shelf-${shelf.id}-${book.id}`))}</ul>}
            </li>
          ))}
          {listing.books.length > 0 && (
            <li>
              <span className="import-wizard-choice-group">{t("Bücher ohne Regal", "Books without a shelf")}</span>
              <ul>{listing.books.map((book) => bookBox(book, `book-${book.id}`))}</ul>
            </li>
          )}
        </ul>
      )}
      <p className="wizard-hint">
        {t(
          "Jedes Regal wird eine Seite mit seinen Büchern darunter, jedes Buch eine Seite mit Kapiteln und Seiten als Unterseiten. Ein Buch in mehreren Regalen kommt einmal unter das erste.",
          "Each shelf becomes a page with its books below it, each book a page with chapters and pages as sub-pages. A book on several shelves comes once, below the first.",
        )}
      </p>
      {preview ? (
        <>
          <ul className="import-wizard-counts">
            <li>{counted(t, "shelves", preview.shelves)}</li>
            <li>{counted(t, "books", preview.books)}</li>
            <li>{counted(t, "chapters", preview.chapters)}</li>
            <li>{counted(t, "pages", preview.pages)}</li>
            <li>{counted(t, "images", preview.images)}</li>
            <li>
              {counted(t, "attachments", preview.attachments)}
              {preview.links > 0 && (preview.links === 1 ? t(" und 1 Link", " and 1 link") : t(` und ${preview.links} Links`, ` and ${preview.links} links`))}
            </li>
            {preview.tags > 0 && <li>{counted(t, "tags", preview.tags)}</li>}
          </ul>
          <Warnings list={preview.warnings} />
        </>
      ) : (
        <button type="button" className="button compact" disabled={checking || !books.size} onClick={onCheck}>
          {t("Prüfen", "Check")}
        </button>
      )}
    </div>
  );
}

// The parent pages offered at most.
const PARENTS_SHOWN = 300;
function Target({
  workspace,
  spaces,
  space,
  onSpace,
  pages,
  parent,
  onParent,
}: {
  workspace: string;
  spaces: SpaceInfo[];
  space: string;
  onSpace: (id: string) => void;
  pages: PageInfo[] | null;
  parent: string;
  onParent: (id: string) => void;
}) {
  const t = useT();
  return (
    <fieldset className="import-wizard-target">
      <legend>{t("Wohin", "Where||target")}</legend>
      <p className="import-wizard-workspace">
        {t("Arbeitsbereich", "Workspace")}: <strong className="ws-break">{workspace}</strong>
      </p>
      <label>
        {t("Zielbereich", "Target space")}
        <Select value={space} onChange={(e) => onSpace(e.target.value)} aria-label={t("Zielbereich des Imports", "Target space of the import")}>
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </label>
      {pages && (
        <label>
          {t("Übergeordnete Seite", "Parent page")}
          <Select value={parent} onChange={(e) => onParent(e.target.value)}>
            <option value="">{t("Oberste Ebene des Bereichs", "Top level of the space")}</option>
            {pages.slice(0, PARENTS_SHOWN).map((p) => (
              <option key={p.id} value={p.id}>
                {p.title || t("Ohne Titel", "Untitled")}
              </option>
            ))}
          </Select>
        </label>
      )}
      {pages && pages.length > PARENTS_SHOWN && (
        <p className="import-wizard-workspace small">
          {t(
            `Zur Auswahl stehen ${PARENTS_SHOWN} von ${pages.length} Seiten. Fehlt deine, importiere auf die oberste Ebene und verschiebe die Seiten danach.`,
            `${PARENTS_SHOWN} of ${pages.length} pages are offered. If yours is missing, import to the top level and move the pages afterwards.`,
          )}
        </p>
      )}
    </fieldset>
  );
}

/* ---------- Step 4: the importer's options ---------- */

function OptionRow({ title, text, checked, onChange }: { title: string; text: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="import-wizard-option">
      <span>
        <span>{title}</span>
        <small>{text}</small>
      </span>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

function OptionsStep({ source, preview, options, setOptions, csvInBatches }: { source: ImportSourceId; preview: Preview | null; options: ImportOptions; setOptions: (o: ImportOptions) => void; csvInBatches: boolean }) {
  const t = useT();
  const keys = shownOptions(source, preview, options);
  const set = (patch: Partial<ImportOptions>) => setOptions({ ...options, ...patch });
  if (!keys.length)
    return (
      <div className="import-wizard-options">
        <p className="wizard-hint">
          {csvInBatches
            ? t(
                "Die Datei ist größer als ein Import auf einmal: Flowplan erstellt die Datenbank und öffnet sie, dort ordnest du die Spalten den Eigenschaften zu – neue Eigenschaften mit dem passenden Typ sind vorgeschlagen. Die Einträge kommen dann in Teilen, mit Fortschritt und Abbrechen.",
                "The file is larger than one import at a time: Flowplan creates the database and opens it, where you match the columns to properties – new properties of the fitting type are proposed. The records then come in parts, with progress and cancel.",
              )
            : t("Für diese Quelle gibt es nichts einzustellen – Flowplan nimmt die üblichen Einstellungen.", "There is nothing to set for this source – Flowplan uses the usual settings.")}
        </p>
      </div>
    );
  return (
    <div className="import-wizard-options">
      {keys.includes("mode") && (
        <label className="import-wizard-mode">
          {t("Importieren als", "Import as")}
          <Select value={options.mode} onChange={(e) => set({ mode: e.target.value as "pages" | "database" })}>
            <option value="pages">{t("Seiten (Ordner als Unterseiten)", "Pages (folders as sub-pages)")}</option>
            <option value="database">{t("Neue Datenbank (Tags, Daten, Ordner als Eigenschaften)", "New database (tags, dates, folders as properties)")}</option>
          </Select>
        </label>
      )}
      {keys.includes("pdfAs") && (
        <fieldset className="import-wizard-pdf-as">
          <legend>{t("PDF importieren als", "Import the PDF as")}</legend>
          <label data-checked={options.pdfAs === "file" || undefined}>
            <input type="radio" name="import-pdf-as" value="file" checked={options.pdfAs === "file"} onChange={() => set({ pdfAs: "file" })} />
            <span>
              <strong>{t("Als Datei-Seite", "As a file page")}</strong>
              <small>{t("Jedes PDF wird eine Seite mit dem PDF-Viewer – wie wenn du es in die Seitenleiste ziehst.", "Each PDF becomes a page with the PDF viewer – as when you drop it into the sidebar.")}</small>
            </span>
          </label>
          <label data-checked={options.pdfAs === "notebook" || undefined}>
            <input type="radio" name="import-pdf-as" value="notebook" checked={options.pdfAs === "notebook"} onChange={() => set({ pdfAs: "notebook" })} />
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
      {keys.includes("nestLinked") && (
        <OptionRow
          title={t("Dokumente mit genau einem Verweis darunter einordnen", "Place documents with a single backlink below the linking document")}
          text={
            options.nestLinked
              ? (preview!.linkedBelow === 1 ? t("1 Dokument, auf das genau ein anderes Dokument verweist, kommt unter dieses Dokument statt auf die oberste Ebene.", "1 document that exactly one other document links to goes below that document instead of the top level.") : t(
                  `${preview!.linkedBelow} Dokumente, auf die genau ein anderes Dokument verweist, kommen unter dieses Dokument statt auf die oberste Ebene.`,
                  `${preview!.linkedBelow} documents that exactly one other document links to go below that document instead of the top level.`,
                ))
              : (preview!.linkedBelow === 1 ? t("1 Dokument, auf das genau ein anderes Dokument verweist, bleibt auf der obersten Ebene.", "1 document that exactly one other document links to stays at the top level.") : t(
                  `${preview!.linkedBelow} Dokumente, auf die genau ein anderes Dokument verweist, bleiben auf der obersten Ebene.`,
                  `${preview!.linkedBelow} documents that exactly one other document links to stay at the top level.`,
                ))
          }
          checked={options.nestLinked}
          onChange={(nestLinked) => set({ nestLinked })}
        />
      )}
      {keys.includes("dailyNotes") && (
        <OptionRow
          title={t("Daily Notes ins Journal", "Daily notes into the journal")}
          text={
            options.dailyNotes
              ? (preview!.dailyNotes === 1 ? t("1 Daily Note kommt als Tag ins Journal.", "1 daily note goes into the journal as a day.") : t(`${preview!.dailyNotes} Daily Notes kommen als Tage ins Journal.`, `${preview!.dailyNotes} daily notes go into the journal as days.`))
              : (preview!.dailyNotes === 1 ? t("1 Daily Note wird eine normale Seite.", "1 daily note becomes a regular page.") : t(`${preview!.dailyNotes} Daily Notes werden normale Seiten.`, `${preview!.dailyNotes} daily notes become regular pages.`))
          }
          checked={options.dailyNotes}
          onChange={(dailyNotes) => set({ dailyNotes })}
        />
      )}
      {keys.includes("templates") && (
        <OptionRow
          title={t("Vorlagen-Ordner als Vorlagen", "Templates folder as templates")}
          text={
            options.templates
              ? (preview!.templateNotes === 1 ? t("1 Notiz aus dem Vorlagen-Ordner wird eine gespeicherte Vorlage; {{title}}, {{date}} und {{time}} werden zu {{Title}}, {{Today}} und {{Now}}.", "1 note of the templates folder becomes a saved template; {{title}}, {{date}} and {{time}} become {{Title}}, {{Today}} and {{Now}}.") : t(
                  `${preview!.templateNotes} Notizen aus dem Vorlagen-Ordner werden gespeicherte Vorlagen; {{title}}, {{date}} und {{time}} werden zu {{Title}}, {{Today}} und {{Now}}.`,
                  `${preview!.templateNotes} notes of the templates folder become saved templates; {{title}}, {{date}} and {{time}} become {{Title}}, {{Today}} and {{Now}}.`,
                ))
              : (preview!.templateNotes === 1 ? t("1 Notiz aus dem Vorlagen-Ordner wird eine normale Seite.", "1 note of the templates folder becomes a regular page.") : t(`${preview!.templateNotes} Notizen aus dem Vorlagen-Ordner werden normale Seiten.`, `${preview!.templateNotes} notes of the templates folder become regular pages.`))
          }
          checked={options.templates}
          onChange={(templates) => set({ templates })}
        />
      )}
      {keys.includes("embeds") && (
        <OptionRow
          title={t("Eingebettete Blöcke als Inhalt einfügen", "Insert embedded blocks as content")}
          text={`${preview!.noteEmbeds === 1 ? t("1 eingebettete Notiz (![[…]]): Notizen und Abschnitte auf einer eigenen Zeile werden Live-Einbettungen, die immer den aktuellen Inhalt zeigen.", "1 embedded note (![[…]]): notes and sections on a line of their own become live embeds that always show the current content.") : t(
            `${preview!.noteEmbeds} eingebettete Notizen (![[…]]): Notizen und Abschnitte auf einer eigenen Zeile werden Live-Einbettungen, die immer den aktuellen Inhalt zeigen.`,
            `${preview!.noteEmbeds} embedded notes (![[…]]): notes and sections on a line of their own become live embeds that always show the current content.`,
          )} ${
            options.embeds
              ? t("Eingebettete Blöcke (#^…) werden als Kopie mit Link zur Quelle eingefügt – höchstens drei Ebenen tief.", "Embedded blocks (#^…) are inserted as a copy with a link to the source – at most three levels deep.")
              : t("Eingebettete Blöcke (#^…) werden Links.", "Embedded blocks (#^…) become links.")
          }`}
          checked={options.embeds}
          onChange={(embeds) => set({ embeds })}
        />
      )}
    </div>
  );
}

/* ---------- Step 5: the import ---------- */

function summaryLines(
  t: T,
  input: {
    source: ImportSourceId;
    texts: ReturnType<typeof sourceTexts>;
    files: File[];
    space: string;
    route?: string;
    options: ImportOptions;
    items: number;
    books: number;
    csv: CsvLook | null;
    preview: Preview | null;
    parent?: string;
  },
) {
  const lines: [string, string][] = [[t("Quelle", "Source"), input.texts[input.source].label]];
  if (input.files.length) lines.push([t("Datei", "File"), input.files.length === 1 ? input.files[0].name : t(`${input.files.length} Dateien`, `${input.files.length} files`)]);
  if (input.route === "notion") lines.push([t("Auswahl", "Selection"), input.items === 1 ? t("1 Seite oder Datenbank", "1 page or database") : t(`${input.items} Seiten und Datenbanken`, `${input.items} pages and databases`)]);
  if (input.route === "bookstack") lines.push([t("Auswahl", "Selection"), counted(t, "books", input.books)]);
  lines.push([t("Zielbereich", "Target space"), input.parent ? `${input.space} › ${input.parent}` : input.space]);
  if (input.route === "source" && !input.preview?.pdfAs && input.source !== "goodnotes")
    lines.push([t("Importieren als", "Import as"), input.options.mode === "database" ? t("Neue Datenbank", "New database") : t("Seiten", "Pages")]);
  if (input.preview?.pdfAs) lines.push([t("PDF importieren als", "Import the PDF as"), input.options.pdfAs === "notebook" ? t("Als Notizbuch zum Beschriften", "As a notebook to write on") : t("Als Datei-Seite", "As a file page")]);
  return lines;
}

// The result page: what came in, what to look at.
type Outcome = { lines: string[]; warnings: string[]; open?: string; report?: Report; partial?: string };
function ImportStep({
  summary,
  progress,
  failure,
  sheets,
  sheet,
  onSheet,
  cancel,
  busy,
}: {
  summary: [string, string][];
  progress: Progress | null;
  failure: { text: string; partial?: string } | null;
  sheets: string[] | null;
  sheet: number;
  onSheet: (i: number) => void;
  cancel: { label: string; stopping: boolean; run: () => void } | null;
  busy: ReactNode;
}) {
  const t = useT();
  return (
    <div className="import-wizard-run">
      <dl className="import-wizard-summary">
        {summary.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="ws-break">{v}</dd>
          </div>
        ))}
      </dl>
      {sheets && !progress && (
        <fieldset className="import-wizard-sheets">
          <legend>{t("Welches Tabellenblatt?", "Which sheet?")}</legend>
          {sheets.map((name, i) => (
            <label key={i} className="checkbox-label">
              <input type="radio" name="import-sheet" value={i} checked={sheet === i} onChange={() => onSheet(i)} />
              {name || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`)}
            </label>
          ))}
        </fieldset>
      )}
      {progress && (
        <div className="import-wizard-running">
          <ProgressLine progress={progress} />
          {cancel && (
            <button type="button" className="button compact" disabled={cancel.stopping} onClick={cancel.run}>
              {cancel.stopping ? t("Wird abgebrochen …", "Cancelling …") : cancel.label}
            </button>
          )}
        </div>
      )}
      {busy}
      {failure && (
        <div className="step-dialog-failed" role="alert">
          <p>{failure.text}</p>
          {failure.partial && <p>{failure.partial}</p>}
        </div>
      )}
      {!progress && !failure && !sheets && !busy && <p className="wizard-hint">{t("„Importieren“ startet den Import. Große Exporte brauchen eine Weile – du kannst das Fenster offen lassen.", "“Import” starts the import. Large exports take a while – you can leave the window open.")}</p>}
    </div>
  );
}

// Beside the steps: the source, the file and where it goes.
function Aside({ source, texts, files, space, ready }: { source: ImportSourceId; texts: ReturnType<typeof sourceTexts>; files: File[]; space: string; ready: boolean }) {
  const t = useT();
  const Glyph = ICONS[source];
  return (
    <aside className="import-wizard-aside" aria-label={t("Zusammenfassung", "Summary")}>
      <p className="wizard-preview-caption" aria-hidden>
        {t("Import", "Import||section")}
      </p>
      <div className="import-wizard-aside-card">
        <Glyph size={28} weight="duotone" aria-hidden />
        <strong>{texts[source].label}</strong>
        {files.length > 0 && <span className="ws-break">{files.length === 1 ? files[0].name : t(`${files.length} Dateien`, `${files.length} files`)}</span>}
        {space && (
          <span>
            → {space}
          </span>
        )}
        <span className="import-wizard-aside-state" data-ready={ready || undefined}>
          {ready ? <CheckCircle size={15} weight="fill" aria-hidden /> : <Circle size={15} aria-hidden />}
          {ready ? t("Bereit zum Import", "Ready to import") : t("Noch nicht bereit", "Not ready yet")}
        </span>
      </div>
    </aside>
  );
}

function Done({ outcome, onOpen, onAgain, onClose }: { outcome: Outcome; onOpen: (id: string) => void; onAgain: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <div className="import-wizard-done" role="status">
      <p className="import-wizard-done-title">
        <CheckCircle size={22} weight="fill" aria-hidden /> {t("Import abgeschlossen", "Import finished")}
      </p>
      {outcome.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {outcome.partial && <p className="step-dialog-failed">{outcome.partial}</p>}
      <Warnings list={outcome.warnings} />
      {outcome.report && (
        <p>
          <a href={`#page=${outcome.report.pageId}`} onClick={onClose}>
            {counted(t, "reportNotes", outcome.report.total)}
          </a>
        </p>
      )}
      {outcome.report?.counts?.skipped ? (
        <p className="wizard-hint">
          {outcome.report.counts.skipped === 1 ? t("1 Inhalt hat Notion auch nach mehreren Versuchen nicht geliefert; er wurde übersprungen und steht mit dem Grund im Importbericht. Prüfe, ob er mit der Integration geteilt ist („…“ → Verbindungen), und importiere ihn noch einmal – oder nimm den Export von Notion als ZIP.", "Notion did not deliver 1 item even after several attempts; it was skipped and is listed with the reason in the import report. Check that it is shared with the integration (“…” → Connections) and import it again – or use Notion's export as a ZIP.") : t(
            `${outcome.report.counts.skipped} Inhalte hat Notion auch nach mehreren Versuchen nicht geliefert; sie wurden übersprungen und stehen mit dem Grund im Importbericht. Prüfe, ob sie mit der Integration geteilt sind („…“ → Verbindungen), und importiere sie noch einmal – oder nimm den Export von Notion als ZIP.`,
            `Notion did not deliver ${outcome.report.counts.skipped} items even after several attempts; they were skipped and are listed with the reason in the import report. Check that they are shared with the integration (“…” → Connections) and import them again – or use Notion's export as a ZIP.`,
          )}
        </p>
      ) : null}
      <div className="modal-actions">
        <button type="button" className="button" onClick={onAgain}>
          {t("Weiteren Import", "Another import")}
        </button>
        <span className="step-dialog-gap" />
        <button type="button" className="button" onClick={onClose}>
          {t("Fertig", "Done")}
        </button>
        {outcome.open && (
          <button type="button" className="button primary" autoFocus onClick={() => onOpen(outcome.open!)}>
            {t("Öffnen", "Open")}
          </button>
        )}
      </div>
    </div>
  );
}
