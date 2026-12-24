"use client";
// "Importieren" as an assistant on the step dialog (modules/ui/ui/step-dialog.tsx)
// – the one way in for every import (Settings → Import & Export, the quick
// search, "Erste Schritte"):
//
//   1 Quelle        the sources as tiles (files and connections), with a
//                   search; a file dropped here is recognised
//                   (modules/import-export/import-wizard.ts detectImport) and goes straight
//                   to step 3 with the defaults – the quick path
//   2 Datei / Verbinden  the file picker or drop zone with where to find
//                   the export (modules/import-export/migration-sources.ts), or for Notion and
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
// The imports are the existing endpoints and limits (modules/import-export/import-wizard.ts
// lists them); Anki packages and Slack exports keep their own dialogs (note
// type mapping, people and channels) and are handed over. Tokens stay in
// this component's state until the import has started and are never shown
// again or logged. A failure says what was done and what not. No inline
// styles (strict CSP): app/import-wizard.css.
import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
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
import { z } from "zod";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { BookStackAction, BookStackCounts } from "./import-bookstack";
import { actionMessage, importClientFailure, importMessage, importResponse, reportActionError } from "./action-error";
import { UnreadableFile } from "@/modules/ui/unreadable-file";
import { storedZip } from "@/modules/shared/stored-zip";
import { parseCsvFile } from "@/modules/databases/database-csv";
import { MIGRATION_SOURCES } from "@/modules/import-export/migration-sources";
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
} from "@/modules/import-export/import-wizard";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { importLimitLine, importTooLargeText, importZipFile, sendImport, waitForJob, warningText, type ImportLimit, type JobStep } from "./import-client";
import { StepDialog, type StepDialogStep } from "@/modules/ui/ui/step-dialog";
import { Select } from "@/modules/ui/ui/select";
import { Switch } from "@/modules/ui/ui/form-primitives";
import { needsConnection, reportError } from "@/modules/ui/ui/ui";
import { queueDatabaseImport } from "./pending-database-import";

type T = (de: string, en: string) => string;
type SpaceInfo = { id: string; name: string };
type PageInfo = { id: string; title: string; space_id: string; parent_id: string | null; kind?: string };

// What the source import's preview counts (modules/import-export/importers/types.ts ImportPreview).
type Preview = {
  source?: string;
  title?: string;
  pages?: number;
  folders?: number;
  files?: number;
  bytes?: number;
  tags?: number;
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
const createdPage = z.object({ id: z.string() });
type PageCommand = { workspaceId: string; spaceId: string; title: string } & (
  | { action: "page.import"; content: string; format: ReturnType<typeof pageFormat> }
  | { action: "page.create"; kind: "database"; parentId?: string }
);
type NotionItem = { id: string; title: string; kind: "page" | "database"; icon?: string };
type Listing = { shelves: { id: number; name: string; books: { id: number; name: string }[] }[]; books: { id: number; name: string }[] };
type BookStackPreview = BookStackCounts;
type CsvLook = { columns: string[]; rows: number; sample: Record<string, string>[]; unreadable: boolean };
type KeptUpload = { id?: string };
type Progress = { phase: "upload" | "work"; share: number | null; step?: JobStep; done?: number; total?: number };
// The result page: what came in, what to look at.
type Outcome = { lines: string[]; warnings: string[]; open?: string; report?: Report; partial?: string };

const ICONS = {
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
} satisfies Record<ImportSourceId, Icon>;

// The shown name and what each source takes.
function sourceTexts(t: T) {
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
  } satisfies Record<ImportSourceId, { label: string; hint: string }>;
}
const jobReply = z.object({ job: z.string().min(1) });
const count = (n: number) => n.toLocaleString(LOCALE_TAG);
const mb = (bytes: number) => (bytes / 1048576).toFixed(1);

export function ImportWizard<Result, Refresh>({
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
  // Pages of those spaces: the parent page of a new database (CSV).
  pages?: PageInfo[];
  spaceId?: string;
  canWrite: boolean;
  importLimit: ImportLimit | null;
  // The Slack import is offered (owners, chat on).
  slack?: boolean;
  preset?: ImportSourceId;
  mutate: (body: PageCommand) => Promise<Result>;
  onRefresh: () => Refresh;
  onClose: () => void;
  // Hand-overs: the Anki import's own dialog (with the package chosen
  // here) and the Slack import of the settings.
  onAnki: (file: File | null, spaceId: string) => void;
  onSlack: () => void;
}) {
  const t = useT();
  const texts = sourceTexts(t);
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
  // Notion and BookStack: the token stays here until the import started.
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
  const [progress, setProgress] = useState<Progress | null>(null);
  // A workbook with several sheets: which one (the import asked).
  const [sheets, setSheets] = useState<string[] | null>(null);
  const [sheet, setSheet] = useState(0);
  const [failure, setFailure] = useState<{ text: string; partial?: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const upload = useRef<KeptUpload>({});
  const generation = useRef(0);
  const stop = useRef(false);
  const running = useRef(false);
  const selection = useRef(0);
  const [reading, setReading] = useState(false);
  const def = source ? importSource(source) : null;
  const route = def?.route;
  const spaceName = spaces.find((s) => s.id === space)?.name || "";

  // The preview's kept upload goes when the assistant does without importing.
  const discardUpload = (id: string) => {
    sendImport(new URLSearchParams({ upload: id, discard: "1" }), null, () => {}).catch((cause) => reportError(actionMessage(cause), { background: true }));
  };
  const discard = (given?: KeptUpload) => {
    const kept = given ?? upload.current;
    if (kept.id) discardUpload(kept.id);
    kept.id = undefined;
  };
  useSubscription(() => {
    const kept: KeptUpload = {};
    upload.current = kept;
    return () => {
      generation.current++;
      selection.current++;
      discard(kept);
    };
  }, []);

  const resetFound = () => {
    generation.current++;
    setConnecting(false);
    discard();
    setPreview(null);
    setChecking(null);
    setZip(null);
    setCsv(null);
    setTracker(null);
    setProblem("");
    setFailure(null);
    setSheets(null);
    setSheet(0);
    setOptions(defaultImportOptions());
  };
  const chooseSource = (id: ImportSourceId) => {
    if (id === source) return;
    selection.current++;
    setReading(false);
    resetFound();
    setFiles([]);
    setRecognised(null);
    setSource(id);
  };

  // Several files go to the source import as one ZIP (PDFs, drawings).
  const bundle = (list: File[], id: ImportSourceId) => {
    if (list.length === 1 && id !== "whiteboard") return Promise.resolve(list[0]);
    return Promise.all(list.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))).then(
      (parts) => {
        const zip = storedZip(parts);
        const bytes = zip.buffer instanceof ArrayBuffer && zip.byteLength === zip.buffer.byteLength ? zip.buffer : zip.slice();
        return new File([bytes], bundleName(id, list), { type: "application/zip" });
      },
    );
  };

  // The source import's preview (dryRun), again with the kept upload when
  // the PDF answer changes.
  const check = async (list: File[], id: ImportSourceId, opts: ImportOptions, again = false) => {
    const mine = ++generation.current;
    setPreview(null);
    setProblem("");
    const failed = (cause: unknown) => {
      if (mine !== generation.current) return;
      // A failed preview drops the kept upload on the server.
      upload.current.id = undefined;
      setProblem(importMessage(cause, importLimit));
    };
    const work = async () => {
      try {
        const file = await bundle(list, id);
        if (mine !== generation.current) return;
        const tooLarge = importTooLargeText(t, file, importLimit);
        if (tooLarge) return setProblem(tooLarge);
        const kept = again ? upload.current.id : undefined;
        if (!again) discard();
        const query = sourceQuery({ workspaceId: workspace.id, spaceId: space, source: id, name: file.name, options: opts, dryRun: true, upload: kept });
        setChecking(kept ? { phase: "work", share: null } : { phase: "upload", share: 0 });
        const { job } = jobReply.parse(await sendImport(query, kept ? null : file, (share) => mine === generation.current && setChecking(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share })).catch(importClientFailure));
        const found: Partial<Preview> = await waitForJob(job, (share, jobStep) => mine === generation.current && setChecking({ phase: "work", share, step: jobStep })).catch(importClientFailure);
        if (!Array.isArray(found?.warnings)) return failed(new Error());
        if (mine !== generation.current) {
          if (found.upload && found.upload !== upload.current.id) discardUpload(found.upload);
          return;
        }
        upload.current.id = found.upload;
        setPreview({ ...found, warnings: found.warnings });
      } catch (error) {
        failed(error);
      }
    };
    await work().finally(() => {
      if (mine === generation.current) setChecking(null);
    });
  };

  // What the chosen files hold, by route.
  const look = async (list: File[], id: ImportSourceId, entries: ZipEntryInfo[] | null, mine: number) => {
    const kind = importSource(id).route;
    if (kind === "source") return check(list, id, defaultImportOptions());
    if (kind === "zip") {
      if (id === "whiteboard") setZip({ pages: 0, databases: 0, whiteboards: list.length, files: 0, folders: 0, bytes: list.reduce((n, f) => n + f.size, 0), notion: false });
      else {
        const summary = zipSummary(entries ?? (await readZipEntries(list[0])) ?? []);
        if (mine === selection.current) setZip(summary);
      }
      return;
    }
    if (kind === "sheet" && /\.csv$/i.test(list[0].name)) {
      if (list[0].size > 50 * 1024 * 1024) return setProblem(t("Die CSV-Datei ist zu groß (höchstens 50 MB).", "The CSV file is too large (at most 50 MB)."));
      const parsed = parseCsvFile(await list[0].text());
      if (mine !== selection.current) return;
      setCsv({ columns: parsed.columns, rows: parsed.rows.length, sample: parsed.rows.slice(0, 5), unreadable: parsed.unreadable });
      return;
    }
    if (kind === "tracker") {
      if (list[0].size > 30 * 1024 * 1024) return setProblem(t("Die Datei darf maximal 30 MB groß sein.", "The file may be at most 30 MB."));
      const summary = trackerSummary(list[0].name, await list[0].text(), parseCsvFile);
      if (mine === selection.current) setTracker(summary);
    }
  };

  // Files chosen or dropped. On the first step they are recognised and the
  // assistant goes straight to "Was & wohin" (the quick path).
  const readSelection = async (list: File[], mine: number) => {
    setProblem("");
    const single = list.length === 1 ? list[0] : null;
    const entries = single && /\.zip$/i.test(single.name) ? await readZipEntries(single) : null;
    const head = single && /\.(csv|json)$/i.test(single.name) ? await single.slice(0, 65536).text() : "";
    if (mine !== selection.current) return;
    const found = detectImport(list, { head, zip: entries });
    let id = source;
    if (step === 0 || !id) {
      if (!found) {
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
    await look(list, id, entries, mine);
  };
  const take = (list: File[]) => {
    if (!list.length || !canWrite || running.current) return;
    const mine = ++selection.current;
    setReading(true);
    readSelection(list, mine)
      .catch(() => {
        if (mine !== selection.current) return;
        setProblem(new UnreadableFile(list[0].name).message);
      })
      .finally(() => {
        if (mine === selection.current) setReading(false);
      });
  };

  /* ---------- Notion and BookStack: connection, listing, preview ---------- */

  const post = async (path: "notion" | "bookstack", body: BookStackAction | { action: "import"; items: Pick<NotionItem, "id" | "kind">[] }): Promise<{ job?: string; items?: NotionItem[] } & Partial<Listing>> => {
    if (needsConnection()) throw new Error("network");
    const payload = path === "notion" ? { token } : bookstack;
    const response = await fetch(`/api/import/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId: workspace.id, spaceId: space, ...payload, ...body }),
    });
    const data: { job?: string; items?: NotionItem[] } & Partial<Listing> = await importResponse(response);
    if (body.action !== "list") return jobReply.parse(data);
    if (path === "notion" ? !Array.isArray(data.items) : !Array.isArray(data.shelves) || !Array.isArray(data.books)) throw new Error();
    return data;
  };
  const failureText = (cause: unknown) =>
    cause instanceof Error && cause.message === "network"
      ? t("Keine Verbindung zum Server.", "No connection to the server.")
      : importMessage(cause, importLimit, token, bookstack.tokenId, bookstack.tokenSecret, bookstack.url);
  const connect = async () => {
    if (connecting) return;
    const mine = ++generation.current;
    setConnecting(true);
    setProblem("");
    const work = async () => {
      try {
        if (source === "notion") {
          const found = (await post("notion", { action: "list" })).items || [];
          if (mine !== generation.current) return;
          setItems(found);
          setChosen(new Set(found.map((i) => i.id)));
        } else {
          const found = await post("bookstack", { action: "list" });
          if (mine !== generation.current) return;
          const shelfList = found.shelves || [];
          setListing({ shelves: shelfList, books: found.books || [] });
          setShelves(new Set(shelfList.map((s) => s.id)));
          setBooks(new Set([...shelfList.flatMap((s) => s.books.map((b) => b.id)), ...(found.books || []).map((b) => b.id)]));
          setBsPreview(null);
        }
        setStep(2);
      } catch (error) {
        if (mine === generation.current) setProblem(failureText(error));
      }
    };
    await work().finally(() => {
      if (mine === generation.current) setConnecting(false);
    });
  };
  const checkBookStack = async () => {
    const mine = ++generation.current;
    setProblem("");
    setChecking({ phase: "work", share: null });
    const work = async () => {
      try {
        const { job } = await post("bookstack", { action: "preview", shelves: [...shelves], books: [...books] });
        if (!job || mine !== generation.current) return;
        const result: Partial<BookStackPreview> = await waitForJob(job, (share) => mine === generation.current && setChecking({ phase: "work", share })).catch(importClientFailure);
        if (!Array.isArray(result?.warnings)) {
          if (mine === generation.current) setProblem(failureText(new Error()));
          return;
        }
        if (mine === generation.current) setBsPreview({ ...result, warnings: result.warnings });
      } catch (error) {
        if (mine === generation.current) setProblem(failureText(error));
      }
    };
    await work().finally(() => {
      if (mine === generation.current) setChecking(null);
    });
  };

  /* ---------- Ready to import? ---------- */

  const previewPages = (p: Preview) => p.pages || p.folders || p.templates || p.notebooks;
  const ready = (() => {
    if (!canWrite || !source || !space || progress || reading || checking || connecting || outcome) return false;
    switch (route) {
      case "source":
        return !!preview && !preview.tooMany && !!previewPages(preview) && !checking;
      case "zip":
        return !!files.length && !!zip;
      case "files":
        return files.length > 0;
      case "sheet":
        return files.length === 1 && (!/\.csv$/i.test(files[0].name) || !!csv || files[0].size > 50 * 1024 * 1024) && !(csv && (csv.unreadable || !csv.columns.length));
      case "tracker":
        return !!tracker && tracker.records > 0;
      case "notion":
        return !!token && !!items && chosen.size > 0;
      case "bookstack":
        return !!bookstack.tokenSecret && !!listing && books.size > 0 && !bsPreview?.tooMany;
      default:
        return false;
    }
  })();

  /* ---------- The import ---------- */

  const finishJob = (result: JobResult, kind: string): Outcome => {
    const extra = (result.whiteboards || 0) + (result.databases || 0) + (result.notebooks || 0) + (result.wrapper ? 1 : 0);
    const lines =
      options.mode === "database" && kind === "source"
        ? [t(`${result.rows || 0} Einträge und ${result.files || 0} Dateien importiert.`, `${result.rows || 0} records and ${result.files || 0} files imported.`)]
        : [
            t(
              `${(result.pages || 0) + (result.folders || 0) + extra} Seiten, ${result.rows || 0} Datenbankeinträge und ${result.files || 0} Dateien importiert.`,
              `${(result.pages || 0) + (result.folders || 0) + extra} pages, ${result.rows || 0} database records and ${result.files || 0} files imported.`,
            ),
          ];
    return { lines, warnings: result.warnings || [], open: result.rootIds?.[0], report: result.report };
  };
  const jobProgress = (share: number | null, jobStep?: JobStep) => setProgress({ phase: "work", share, step: jobStep });

  const refresh = async () => {
    try {
      await onRefresh();
    } catch (cause) {
      reportActionError(cause);
    }
  };
  const run = async (): Promise<Outcome | null> => {
    const id = source!;
    switch (route) {
      case "source": {
        const file = await bundle(files, id);
        const kept = upload.current.id;
        const query = sourceQuery({ workspaceId: workspace.id, spaceId: space, source: id, name: file.name, options, dryRun: false, upload: kept });
        setProgress(kept ? { phase: "work", share: null } : { phase: "upload", share: 0 });
        // The server drops the kept upload after the import, also a failed one.
        upload.current.id = undefined;
        const { job } = jobReply.parse(await sendImport(query, kept ? null : file, (share) => setProgress(share >= 1 ? { phase: "work", share: null } : { phase: "upload", share })).catch(importClientFailure));
        return finishJob(await waitForJob(job, jobProgress).catch(importClientFailure), "source");
      }
      case "zip": {
        const file = id === "whiteboard" ? await bundle(files, id) : files[0];
        const result = await importZipFile({ workspaceId: workspace.id, spaceId: space, file }, setProgress).catch(importClientFailure);
        return {
          lines: [t(`${result.pages} Seiten, ${result.rows} Einträge und ${result.files} Dateien importiert.`, `${result.pages} pages, ${result.rows} records and ${result.files} files imported.`)],
          warnings: [],
          open: result.rootIds[0],
          report: result.report,
        };
      }
      case "files": {
        stop.current = false;
        const errors: string[] = [];
        const made: string[] = [];
        for (const [i, file] of files.entries()) {
          if (stop.current) break;
          setProgress({ phase: "work", share: i / files.length, done: i, total: files.length });
          if (file.size > PAGE_FILE_LIMIT) {
            errors.push(t(`${file.name}: Datei zu groß (max. 2 MB)`, `${file.name}: file too large (max. 2 MB)`));
            continue;
          }
          try {
            const created = createdPage.safeParse(await mutate({ action: "page.import", workspaceId: workspace.id, spaceId: space, title: pageTitle(file.name), content: await file.text(), format: pageFormat(file.name) })).data;
            if (created?.id) made.push(created.id);
            else errors.push(`${file.name}: ${t("Import fehlgeschlagen.", "Import failed.")}`);
          } catch (error) {
            errors.push(`${file.name}: ${failureText(error)}`);
          }
        }
        const skipped = files.length - made.length - errors.length;
        if (!made.length && errors.length) {
          setFailure({ text: errors.join(" ") });
          return null;
        }
        return {
          lines: [made.length === 1 ? t("1 Seite erstellt.", "1 page created.") : t(`${made.length} Seiten erstellt.`, `${made.length} pages created.`)],
          warnings: errors,
          open: made[0],
          partial: skipped
            ? t(`Abgebrochen: ${made.length} von ${files.length} Dateien sind importiert, die übrigen nicht.`, `Cancelled: ${made.length} of ${files.length} files were imported, the rest was not.`)
            : undefined,
        };
      }
      case "sheet": {
        const file = files[0];
        if (sheetInBatches(file, csv?.rows ?? null)) {
          // Larger than one answer: an empty database, the file to its own
          // import (mapping, batches with progress and cancel).
          setProgress({ phase: "work", share: null });
          const created = createdPage.safeParse(await mutate({ action: "page.create", workspaceId: workspace.id, spaceId: space, ...(!!parent && { parentId: parent }), kind: "database", title: pageTitle(file.name) })).data;
          if (!created?.id) {
            setFailure({ text: t("Die Datenbank wurde nicht erstellt.", "The database was not created.") });
            return null;
          }
          queueDatabaseImport(created.id, file);
          await refresh();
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
        const response = await fetch("/api/import/sheet-database", { method: "POST", body });
        const answer = z.union([
          z.object({ id: z.string().min(1), rows: z.number(), fields: z.number(), truncated: z.boolean().optional() }),
          z.object({ sheets: z.array(z.string()).min(1) }),
        ]).parse(await importResponse(response));
        if ("sheets" in answer) {
          // A workbook: which sheet, then "Importieren" again.
          setSheets(answer.sheets);
          return null;
        }
        return {
          lines: [t(`Neue Datenbank mit ${count(answer.rows || 0)} Einträgen und ${answer.fields || 0} Eigenschaften.`, `New database with ${count(answer.rows || 0)} records and ${answer.fields || 0} properties.`)],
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
        const response = await fetch("/api/import/tracker", { method: "POST", body });
        const result = z.object({ rows: z.number(), comments: z.number(), pageId: z.string().min(1) }).parse(await importResponse(response));
        return { lines: [t(`${result.rows} Einträge und ${result.comments} Kommentare importiert.`, `${result.rows} records and ${result.comments} comments imported.`)], warnings: [], open: result.pageId };
      }
      case "notion": {
        setProgress({ phase: "work", share: null });
        const picked = (items || []).filter((i) => chosen.has(i.id)).map(({ id: itemId, kind }) => ({ id: itemId, kind }));
        const { job } = await post("notion", { action: "import", items: picked });
        // The server has the token for the job; the assistant forgets it.
        setToken("");
        return finishJob(await waitForJob(job!, jobProgress).catch(importClientFailure), "notion");
      }
      case "bookstack": {
        setProgress({ phase: "work", share: null });
        const { job } = await post("bookstack", { action: "import", shelves: [...shelves], books: [...books] });
        setBookstack((b) => ({ ...b, tokenId: "", tokenSecret: "" }));
        return finishJob(await waitForJob(job!, jobProgress).catch(importClientFailure), "bookstack");
      }
    }
    return null;
  };
  const start = async () => {
    if (!ready || running.current || needsConnection()) return;
    running.current = true;
    setProgress({ phase: "work", share: null });
    setFailure(null);
    setStep(4);
    try {
      const done = await run();
      if (done) {
        setOutcome(done);
        await refresh();
      }
    } catch (error) {
      setFailure({
        text: failureText(error),
        partial:
          route === "source" || route === "zip" || route === "notion" || route === "bookstack" || route === "sheet"
            ? t(
                `Was bis zum Fehler erstellt wurde, bleibt im Bereich „${spaceName}“; der Rest wurde nicht importiert. Schau dort nach, bevor du es noch einmal versuchst.`,
                `What was created before the error stays in the space “${spaceName}”; the rest was not imported. Have a look there before you try again.`,
              )
            : t("Es wurde nichts importiert.", "Nothing was imported."),
      });
      // A failed source import dropped the upload: its preview is gone too
      // ("Noch einmal prüfen" in step 3).
      if (route === "source") setPreview(null);
      refresh().catch(reportActionError);
    }
    running.current = false;
    setProgress(null);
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
          onFiles={take}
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
            generation.current++;
            setChecking(null);
            setBookstack((b) => ({ ...b, ...patch }));
            setListing(null);
            setBsPreview(null);
          }}
          connecting={connecting}
          filled={apiFilled}
          connected={source === "notion" ? (items ? items.length : null) : listing ? listing.shelves.length + listing.books.length : null}
          onConnect={connect}
          onFiles={take}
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
          <div className="import-wizard-found display-grid gap-fixed-10 p-fixed-14 [background:var(--surface)] min-w-[0]" role="region" aria-label={t("Vorschau des Imports", "Preview of the import")}>
            {checking && <ProgressLine progress={checking} />}
            {problem && step === 2 && (
              <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="alert">
                {problem}
              </p>
            )}
            {route === "source" && !preview && !checking && files.length > 0 && (
              <button type="button" className="button compact" onClick={() => check(files, source, options)}>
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
                onCheck={checkBookStack}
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
            pages={route === "sheet" ? pages.filter((p) => p.space_id === space && p.kind !== "database") : null}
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
            if (pdfChanged && route === "source") check(files, source, next, true).catch(reportActionError);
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
          canCancel={route === "files" && !!progress}
          onCancel={() => (stop.current = true)}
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
        if (connecting && next !== 2) {
          generation.current++;
          setConnecting(false);
        }
        if (step === 1 && next === 2 && isApi && !(source === "notion" ? items : listing)) return connect().catch(reportActionError);
        setStep(next);
      }}
      submitEverywhere
      submitLabel={step === 4 ? t("Importieren", "Import") : t("Jetzt importieren", "Import now")}
      submitDisabled={!ready}
      busy={!!progress}
      busyLabel={t("Import läuft …", "Importing …")}
      dirty={filesDirty && !outcome}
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
      className="import-wizard-drop relative flex items-center gap-fixed-14"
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
      <fieldset className="import-wizard-group m-[0] p-[0] [border:0] min-w-[0]">
        <legend>{title}</legend>
        <div className="import-wizard-tiles display-grid gap-fixed-8">
          {list.map((s) => {
            const on = source === s.id;
            const Glyph = ICONS[s.id];
            return (
              <label key={s.id} className="import-wizard-tile relative display-grid grid-cols-[auto_minmax(0,_1fr)_auto] items-center gap-fixed-10 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [font-weight:550]" data-checked={on || undefined} data-source={s.id}>
                <input type="radio" name={name} value={s.id} checked={on} onChange={() => onChoose(s.id)} />
                <Glyph size={22} weight={on ? "fill" : "duotone"} aria-hidden />
                <span className="import-wizard-tile-text display-grid gap-fixed-1 min-w-[0]">
                  <span>{texts[s.id].label}</span>
                  <small>{texts[s.id].hint}</small>
                </span>
                <span className="import-wizard-tile-check flex" aria-hidden>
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
      {!canWrite && <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">{t("Importieren dürfen nur Mitglieder mit Bearbeitungsrechten.", "Only members who may edit can import.")}</p>}
      <DropZone label={t("Datei für den Import", "File to import")} multiple disabled={!canWrite} onFiles={onFiles}>
        <span className="import-wizard-drop-text display-grid gap-fixed-2 min-w-[0]">
          <strong>{t("Datei hierher ziehen oder auswählen", "Drop a file here or choose one")}</strong>
          <small>
            {t("K-Note erkennt, woher sie kommt, und zeigt dir gleich, was importiert wird.", "K-Note recognises where it comes from and shows you right away what will be imported.")}
            {limit && <> {importLimitLine(t, limit)}</>}
          </small>
        </span>
      </DropZone>
      {problem && (
        <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="alert">
          {problem}
        </p>
      )}
      <label className="import-wizard-search flex items-center gap-fixed-8 p-[0_theme(--spacing-fixed-10)]">
        <MagnifyingGlass size={16} aria-hidden />
        <input type="search" value={query} placeholder={t("Quelle suchen …", "Search sources …")} aria-label={t("Quelle suchen", "Search sources")} onChange={(e) => onQuery(e.target.value)} />
      </label>
      {group("file", t("Datei hochladen", "Upload a file"))}
      {group("api", t("Direkt verbinden", "Connect directly"))}
      {!shown.length && <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Keine Quelle gefunden.", "No source found.")}</p>}
    </div>
  );
}

/* ---------- Step 2: the file or the connection ---------- */

// Where the export is, per source (modules/import-export/migration-sources.ts), and what
// else to know.
const GUIDES = new Map<ImportSourceId, string>([
  ["notion-export", "notion"], ["affine", "affine"], ["anytype", "anytype"], ["obsidian", "obsidian"],
  ["evernote", "evernote"], ["confluence", "confluence"], ["gdocs", "gdocs"],
]);
function sourceNote(t: T, source: ImportSourceId) {
  switch (source) {
    case "markdown":
      return t(
        "Markdown wird zu Seiten, CSV zu Datenbanken, Excalidraw- und draw.io-Zeichnungen zu Whiteboards, Ordner zu Unterseiten. Bilder und Dateien, auf die Markdown verweist, werden hochgeladen; Datensatzseiten aus Notion werden den Einträgen zugeordnet. Notions HTML-Export (Exportieren → HTML) behält auch Toggles, Callouts und Farben sowie die Eigenschaftstypen; Verknüpfungen zwischen Datenbanken des Exports bleiben erhalten, Formeln und Rollups kommen als Werte. Was nicht übernommen werden kann, listet ein Importbericht. So groß wie die größte Datei beim Hochladen (100 bis 1024 MB), 10.000 Seiten (vom Betreiber einstellbar) und 5.000 Einträge je Tabelle.",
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
        "In GoodNotes das Notizbuch über Teilen bzw. Exportieren als PDF sichern (mit Seitenvorlagen). Jedes PDF wird ein Notizbuch mit dem Dateinamen als Titel, jede Seite ein Blatt mit der Seite als Hintergrund – du schreibst darauf weiter. Mehrere PDFs auf einmal oder ein ZIP (etwa der Backup-Ordner im PDF-Format) ergeben mehrere Notizbücher, Ordner werden zu übergeordneten Seiten. Das GoodNotes-eigene Format (.goodnotes) kann K-Note nicht lesen.",
        "In GoodNotes, save the notebook as PDF via Share or Export (with page templates). Each PDF becomes a notebook titled by its file name, each page a sheet with the page as its background – you keep writing on it. Several PDFs at once or a ZIP (for example the backup folder in PDF format) give several notebooks, folders become parent pages. K-Note cannot read GoodNotes' own format (.goodnotes).",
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
  const guide = MIGRATION_SOURCES.find((m) => m.id === GUIDES.get(source));
  const note = sourceNote(t, source);
  const failed = problem && (
    <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="alert">
      {problem}
    </p>
  );
  if (source === "anki")
    return (
      <div className="import-wizard-connect">
        <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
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
        <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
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
        <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
          {source === "notion"
            ? t(
                "Öffne notion.so/profile/integrations, lege mit „Neue Integration“ eine interne Integration für deinen Arbeitsbereich an (Berechtigung „Inhalte lesen“; „Benutzerinformationen lesen“, damit Personen zu Mitgliedern werden) und kopiere unter „Konfiguration“ das Secret. Teile dann die Seiten und Datenbanken mit ihr: auf der Seite oben rechts „…“ → Verbindungen → die Integration wählen (Unterseiten gehören dazu). Das Token wird nur für diesen Import verwendet und nicht gespeichert.",
                "Open notion.so/profile/integrations, create an internal integration for your workspace with “New integration” (capability “Read content”; “Read user information” so that people become members) and copy the secret under “Configuration”. Then share the pages and databases with it: on the page, “…” at the top right → Connections → choose the integration (sub-pages are included). The token is only used for this import and not stored.",
              )
            : t(
                "Lege in BookStack unter deinem Profil → „Access & Security“ → „API Tokens“ ein Token an und kopiere Token-ID und Token-Secret; deine Rolle braucht die Berechtigung „Access system API“. Importiert wird, was dein Konto sehen darf: Regale, Bücher, Kapitel und Seiten mit Bildern, Anhängen und Tags (ohne Entwürfe und Versionen). Das Token wird nur für diesen Import verwendet und nicht gespeichert.",
                "In BookStack, create a token under your profile → “Access & Security” → “API Tokens” and copy the token ID and token secret; your role needs the permission “Access system API”. What your account may see is imported: shelves, books, chapters and pages with images, attachments and tags (without drafts and revisions). The token is only used for this import and not stored.",
              )}
        </p>
        <div className="import-wizard-fields display-grid gap-fixed-10 max-w-fixed-520">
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
              <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
                {t(
                  "Läuft BookStack in deinem lokalen Netz (etwa http://192.168.…), muss die Administration von K-Note das mit FLOWPLAN_IMPORT_ALLOW_PRIVATE=true erlauben.",
                  "If BookStack runs in your local network (such as http://192.168.…), the administration of K-Note has to allow it with FLOWPLAN_IMPORT_ALLOW_PRIVATE=true.",
                )}
              </p>
            </>
          )}
        </div>
        <div className="import-wizard-test flex flex-wrap items-center gap-fixed-10">
          <button
            type="button"
            className="button"
            disabled={!canWrite || connecting || !filled}
            onClick={onConnect}
          >
            <PlugsConnected size={15} aria-hidden /> {connecting ? t("Wird geladen …", "Loading …") : t("Verbindung testen", "Test connection")}
          </button>
          {connected !== null && (
            <span className="import-wizard-ok inline-flex items-center gap-fixed-6 m-[0] text-ok [font-size:var(--text-sm-plus)] [font-weight:550]" role="status">
              <CheckCircle size={16} weight="fill" aria-hidden />
              {source === "notion" ? t(`Verbunden: ${connected} Seiten und Datenbanken`, `Connected: ${connected} pages and databases`) : t(`Verbunden: ${connected} Regale und Bücher`, `Connected: ${connected} shelves and books`)}
            </span>
          )}
        </div>
        {failed}
      </div>
    );
  return (
    <div className="import-wizard-connect">
      {guide && (
        <div className="import-wizard-guide p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] rounded-[theme(--spacing-fixed-10)] [background:var(--surface)] [font-size:var(--text-sm-plus)] [line-height:1.45]">
          <strong>{t(`So kommst du an deinen Export aus ${guide.name}`, `How to get your export from ${guide.name}`)}</strong>
          <ol>
            {guide.steps.map((s) => (
              <li key={s.en}>{t(s.de, s.en)}</li>
            ))}
          </ol>
        </div>
      )}
      {note && <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{note}</p>}
      <DropZone label={t("Datei für den Import", "File to import")} accept={def.accept} multiple={def.multiple} disabled={!canWrite} onFiles={onFiles}>
        <span className="import-wizard-drop-text display-grid gap-fixed-2 min-w-[0]">
          <strong>{files.length ? t("Andere Datei wählen", "Choose another file") : t("Datei hierher ziehen oder auswählen", "Drop a file here or choose one")}</strong>
          <small>{limit ? importLimitLine(t, limit) : texts[source].hint}</small>
        </span>
      </DropZone>
      {files.length > 0 && (
        <ul className="import-wizard-files" aria-label={t("Gewählte Dateien", "Chosen files")}>
          {files.map((f) => (
            <li key={`${f.name}-${f.size}`}>
              <FileText size={15} aria-hidden />
              <span className="ws-break wrap-anywhere">{f.name}</span>
              <small>{mb(f.size)} MB</small>
            </li>
          ))}
        </ul>
      )}
      {recognised && files.length > 0 && (
        <p className="import-wizard-ok inline-flex items-center gap-fixed-6 m-[0] text-ok [font-size:var(--text-sm-plus)] [font-weight:550]" role="status">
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
      <strong className="ws-break wrap-anywhere">
        {preview.pdfAs === "file" ? "PDF" : name}: {preview.title}
      </strong>
      <ul className="import-wizard-counts">
        {mode === "pages" && preview.wrapper && <li>{t(`Alles unter einer Seite „${preview.wrapper}“`, `Everything below a page “${preview.wrapper}”`)}</li>}
        {!(preview.notebooks && !preview.pages) && <li>{mode === "database" ? t(`${shownPages} Einträge`, `${shownPages} records`) : t(`${shownPages} Seiten`, `${shownPages} pages`)}</li>}
        {(preview.folders ?? 0) > 0 && mode === "pages" && <li>{t(`${preview.folders} Ordner als Seiten`, `${preview.folders} folders as pages`)}</li>}
        <li>{t(`${preview.files} Dateien (${mb(Number(preview.bytes))} MB)`, `${preview.files} files (${mb(Number(preview.bytes))} MB)`)}</li>
        {(preview.tags ?? 0) > 0 && <li>{t(`${preview.tags} Tags`, `${preview.tags} tags`)}</li>}
        {mode === "pages" && !!preview.whiteboards && <li>{t(`${preview.whiteboards} Whiteboards`, `${preview.whiteboards} whiteboards`)}</li>}
        {mode === "pages" && !!preview.databases && <li>{t(`${preview.databases} Datenbanken`, `${preview.databases} databases`)}</li>}
        {!!preview.notebooks && <li>{t(`${preview.notebooks} Notizbücher mit ${preview.sheets || 0} Blättern`, `${preview.notebooks} notebooks with ${preview.sheets || 0} sheets`)}</li>}
        {!!preview.collections && <li>{t(`${preview.collections} Sammlungen als Seiten`, `${preview.collections} collections as pages`)}</li>}
        {!!preview.journalDays && !dailyOff && <li>{t(`${preview.journalDays} Tage ins Journal`, `${preview.journalDays} days into the journal`)}</li>}
        {mode === "pages" && !!preview.properties && <li>{t(`${preview.properties} Eigenschaften`, `${preview.properties} properties`)}</li>}
        {mode === "pages" && !!preview.icons && <li>{t(`${preview.icons} Seitensymbole`, `${preview.icons} page icons`)}</li>}
        {mode === "pages" && !!preview.rowDocuments && <li>{t(`${preview.rowDocuments} Dokumente als Inhalt von Datenbankeinträgen`, `${preview.rowDocuments} documents as content of database records`)}</li>}
        {!!shownTemplates && <li>{t(`${shownTemplates} Vorlagen`, `${shownTemplates} templates`)}</li>}
      </ul>
      <Warnings list={preview.warnings} />
      {preview.tooMany && (
        <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">{t("Das sind mehr Seiten, als ein Import bringen darf. Teile den Export auf.", "That is more pages than one import may bring. Split the export.")}</p>
      )}
    </>
  );
}

function Warnings({ list }: { list: string[] }) {
  const t = useT();
  if (!list.length) return null;
  return (
    <div className="import-wizard-warnings display-grid gap-fixed-4 p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:color-mix(in_srgb,_var(--warn)_10%,_var(--bg))] [font-size:var(--text-sm)]">
      <strong>
        <WarningCircle size={15} aria-hidden /> {t(`${list.length} Hinweise`, `${list.length} notes`)}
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
      <strong className="ws-break wrap-anywhere">{files.map((f) => f.name).join(", ")}</strong>
      <ul className="import-wizard-counts">
        {summary.pages > 0 && <li>{t(`${summary.pages} Seiten`, `${summary.pages} pages`)}</li>}
        {summary.folders > 0 && <li>{t(`${summary.folders} Ordner als Seiten`, `${summary.folders} folders as pages`)}</li>}
        {summary.databases > 0 && <li>{t(`${summary.databases} Datenbanken`, `${summary.databases} databases`)}</li>}
        {!!summary.records && <li>{t(`${summary.records} Einträge`, `${summary.records} records`)}</li>}
        {summary.whiteboards > 0 && <li>{t(`${summary.whiteboards} Whiteboards`, `${summary.whiteboards} whiteboards`)}</li>}
        <li>{t(`${summary.files} Dateien (${mb(summary.bytes)} MB)`, `${summary.files} files (${mb(summary.bytes)} MB)`)}</li>
      </ul>
      {summary.notion && <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Ein Export aus Notion: Datensatzseiten werden den Einträgen ihrer Datenbank zugeordnet.", "An export from Notion: record pages are matched to the records of their database.")}</p>}
      {!summary.pages && !summary.databases && !summary.whiteboards && (
        <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">{t("Im ZIP sind keine Markdown-, HTML- oder CSV-Dateien. Wähl die Quelle, aus der es kommt.", "The ZIP holds no Markdown, HTML or CSV files. Choose the source it comes from.")}</p>
      )}
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Gezählt nach den Dateinamen im ZIP – was nicht übernommen werden kann, listet danach der Importbericht.", "Counted by the file names in the ZIP – what cannot be carried over is listed in the import report afterwards.")}</p>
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
          <li key={`${f.name}-${f.size}`} className="ws-break wrap-anywhere">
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
        <strong className="ws-break wrap-anywhere">{file.name}</strong>
        <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
          {t("Die Arbeitsmappe liest der Server beim Import; hat sie mehrere Blätter, fragt K-Note dann, welches.", "The server reads the workbook during the import; if it has several sheets, K-Note asks which one then.")}
        </p>
      </>
    );
  if (csv.unreadable || !csv.columns.length) return <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">{t("CSV konnte nicht gelesen werden.", "The CSV could not be read.")}</p>;
  const columns = csv.columns.slice(0, 6);
  return (
    <>
      <strong className="ws-break wrap-anywhere">
        {file.name}: {t(`${count(csv.rows)} Einträge, ${csv.columns.length} Spalten`, `${count(csv.rows)} records, ${csv.columns.length} columns`)}
      </strong>
      <div className="import-wizard-table overflow-x-auto [background:var(--bg)]">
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
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Die erste Zeile nennt die Eigenschaften der neuen Datenbank; ihre Typen erkennt K-Note an den Werten.", "The first row names the properties of the new database; K-Note recognises their types by the values.")}</p>
    </>
  );
}

function TrackerPreview({ summary }: { summary: TrackerSummary }) {
  const t = useT();
  if (!summary) return <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">{t("Die Datei ist kein Export aus Jira oder Trello.", "The file is not an export from Jira or Trello.")}</p>;
  return (
    <>
      <strong className="ws-break wrap-anywhere">
        {summary.kind === "trello" ? "Trello" : "Jira"}: {summary.name}
      </strong>
      <ul className="import-wizard-counts">
        <li>{t(`${count(summary.records)} Einträge`, `${count(summary.records)} records`)}</li>
        {summary.lists !== undefined && <li>{t(`${summary.lists} Listen als Status`, `${summary.lists} lists as status`)}</li>}
        <li>{t(`${count(summary.comments)} Kommentare`, `${count(summary.comments)} comments`)}</li>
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
        <ul className="import-wizard-choice max-h-fixed-260 overflow-auto">
          {items.map((item) => (
            <li key={item.id}>
              <label>
                <input type="checkbox" checked={chosen.has(item.id)} onChange={() => toggle(item.id)} />
                {item.icon ? <span aria-hidden>{item.icon}</span> : item.kind === "database" ? <Database aria-hidden /> : <FileText aria-hidden />}
                <span className="ws-break wrap-anywhere">{item.title}</span>
                {item.kind === "database" && <small>{t("Datenbank", "Database")}</small>}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">
          {t(
            "Die Integration sieht keine Seiten. Teile die Seiten in Notion über „…“ → Verbindungen mit ihr und lade erneut.",
            "The integration sees no pages. Share the pages with it in Notion via “…” → Connections and load again.",
          )}
        </p>
      )}
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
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
        <input type="checkbox" checked={books.has(book.id)} disabled={checking} onChange={() => toggleBook(book.id)} />
        <BookOpen aria-hidden />
        <span className="ws-break wrap-anywhere">{book.name}</span>
      </label>
    </li>
  );
  return (
    <div role="group" aria-label={t("Regale und Bücher aus BookStack", "Shelves and books from BookStack")}>
      <strong>{t("Was importiert werden soll", "What to import")}</strong>
      {!listing.shelves.length && !listing.books.length ? (
        <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">{t("Das Token sieht keine Regale und Bücher. Prüfe die Rechte des Kontos in BookStack.", "The token sees no shelves and books. Check the account's permissions in BookStack.")}</p>
      ) : (
        <ul className="import-wizard-choice max-h-fixed-260 overflow-auto">
          {listing.shelves.map((shelf) => (
            <li key={`shelf-${shelf.id}`}>
              <label>
                <input type="checkbox" checked={shelves.has(shelf.id)} disabled={checking} onChange={() => toggleShelf(shelf.id)} />
                <Books aria-hidden />
                <span className="ws-break wrap-anywhere">{shelf.name}</span>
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
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "Jedes Regal wird eine Seite mit seinen Büchern darunter, jedes Buch eine Seite mit Kapiteln und Seiten als Unterseiten. Ein Buch in mehreren Regalen kommt einmal unter das erste.",
          "Each shelf becomes a page with its books below it, each book a page with chapters and pages as sub-pages. A book on several shelves comes once, below the first.",
        )}
      </p>
      {preview ? (
        <>
          <ul className="import-wizard-counts">
            <li>{t(`${preview.shelves} Regale`, `${preview.shelves} shelves`)}</li>
            <li>{t(`${preview.books} Bücher`, `${preview.books} books`)}</li>
            <li>{t(`${preview.chapters} Kapitel`, `${preview.chapters} chapters`)}</li>
            <li>{t(`${preview.pages} Seiten`, `${preview.pages} pages`)}</li>
            <li>{t(`${preview.images} Bilder`, `${preview.images} images`)}</li>
            <li>
              {t(`${preview.attachments} Anhänge`, `${preview.attachments} attachments`)}
              {(preview.links ?? 0) > 0 && t(` und ${preview.links} Links`, ` and ${preview.links} links`)}
            </li>
            {(preview.tags ?? 0) > 0 && <li>{t(`${preview.tags} Tags`, `${preview.tags} tags`)}</li>}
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
    <fieldset className="import-wizard-target display-grid gap-[theme(--spacing-fixed-10)_theme(--spacing-fixed-14)] m-[0] p-[0] [border:0] min-w-[0]">
      <legend>{t("Wohin", "Where")}</legend>
      <p className="import-wizard-workspace col-span-full m-[0] text-secondary-text [font-size:var(--text-sm-plus)]">
        {t("Arbeitsbereich", "Workspace")}: <strong className="ws-break wrap-anywhere">{workspace}</strong>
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
            {pages.slice(0, 300).map((p) => (
              <option key={p.id} value={p.id}>
                {p.title || t("Ohne Titel", "Untitled")}
              </option>
            ))}
          </Select>
        </label>
      )}
    </fieldset>
  );
}

/* ---------- Step 4: the importer's options ---------- */

function OptionRow({ title, text, checked, onChange }: { title: string; text: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="import-wizard-option flex items-center justify-between gap-fixed-14 p-[theme(--spacing-fixed-12)_0] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]">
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
        <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
          {csvInBatches
            ? t(
                "Die Datei ist größer als ein Import auf einmal: K-Note erstellt die Datenbank und öffnet sie, dort ordnest du die Spalten den Eigenschaften zu – neue Eigenschaften mit dem passenden Typ sind vorgeschlagen. Die Einträge kommen dann in Teilen, mit Fortschritt und Abbrechen.",
                "The file is larger than one import at a time: K-Note creates the database and opens it, where you match the columns to properties – new properties of the fitting type are proposed. The records then come in parts, with progress and cancel.",
              )
            : t("Für diese Quelle gibt es nichts einzustellen – K-Note nimmt die üblichen Einstellungen.", "There is nothing to set for this source – K-Note uses the usual settings.")}
        </p>
      </div>
    );
  return (
    <div className="import-wizard-options">
      {keys.includes("mode") && (
        <label className="import-wizard-mode max-w-fixed-420">
          {t("Importieren als", "Import as")}
          <Select value={options.mode} onChange={(e) => {
            const mode = e.target.value;
            if (mode === "pages" || mode === "database") set({ mode });
          }}>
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
              ? t(
                  `${preview!.linkedBelow} Dokumente, auf die genau ein anderes Dokument verweist, kommen unter dieses Dokument statt auf die oberste Ebene.`,
                  `${preview!.linkedBelow} documents that exactly one other document links to go below that document instead of the top level.`,
                )
              : t(
                  `${preview!.linkedBelow} Dokumente, auf die genau ein anderes Dokument verweist, bleiben auf der obersten Ebene.`,
                  `${preview!.linkedBelow} documents that exactly one other document links to stay at the top level.`,
                )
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
              ? t(`${preview!.dailyNotes} Daily Notes kommen als Tage ins Journal.`, `${preview!.dailyNotes} daily notes go into the journal as days.`)
              : t(`${preview!.dailyNotes} Daily Notes werden normale Seiten.`, `${preview!.dailyNotes} daily notes become regular pages.`)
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
              ? t(
                  `${preview!.templateNotes} Notizen aus dem Vorlagen-Ordner werden gespeicherte Vorlagen; {{title}}, {{date}} und {{time}} werden zu {{Title}}, {{Today}} und {{Now}}.`,
                  `${preview!.templateNotes} notes of the templates folder become saved templates; {{title}}, {{date}} and {{time}} become {{Title}}, {{Today}} and {{Now}}.`,
                )
              : t(`${preview!.templateNotes} Notizen aus dem Vorlagen-Ordner werden normale Seiten.`, `${preview!.templateNotes} notes of the templates folder become regular pages.`)
          }
          checked={options.templates}
          onChange={(templates) => set({ templates })}
        />
      )}
      {keys.includes("embeds") && (
        <OptionRow
          title={t("Eingebettete Blöcke als Inhalt einfügen", "Insert embedded blocks as content")}
          text={`${t(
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
  if (input.route === "notion") lines.push([t("Auswahl", "Selection"), t(`${input.items} Seiten und Datenbanken`, `${input.items} pages and databases`)]);
  if (input.route === "bookstack") lines.push([t("Auswahl", "Selection"), t(`${input.books} Bücher`, `${input.books} books`)]);
  lines.push([t("Zielbereich", "Target space"), input.parent ? `${input.space} › ${input.parent}` : input.space]);
  if (input.route === "source" && !input.preview?.pdfAs && input.source !== "goodnotes")
    lines.push([t("Importieren als", "Import as"), input.options.mode === "database" ? t("Neue Datenbank", "New database") : t("Seiten", "Pages")]);
  if (input.preview?.pdfAs) lines.push([t("PDF importieren als", "Import the PDF as"), input.options.pdfAs === "notebook" ? t("Als Notizbuch zum Beschriften", "As a notebook to write on") : t("Als Datei-Seite", "As a file page")]);
  return lines;
}

function ProgressLine({ progress }: { progress: Progress }) {
  const t = useT();
  const percent = Math.round((progress.share || 0) * 100);
  const step = progress.step;
  const text =
    progress.total !== undefined
      ? t(`Datei ${(progress.done || 0) + 1} von ${progress.total} …`, `File ${(progress.done || 0) + 1} of ${progress.total} …`)
      : progress.phase === "upload"
        ? progress.share === null
          ? t("Wird hochgeladen …", "Uploading …")
          : t(`Hochladen … ${percent} %`, `Uploading … ${percent} %`)
        : progress.share && step
          ? !step.done
            ? t(`Wird gespeichert … ${percent} %`, `Saving … ${percent} %`)
            : step.phase === "prepare"
              ? t(`Seite ${step.done} von ${step.total} wird vorbereitet … ${percent} %`, `Preparing page ${step.done} of ${step.total} … ${percent} %`)
              : step.phase === "create"
                ? t(`Seite ${step.done} von ${step.total} wird erstellt … ${percent} %`, `Creating page ${step.done} of ${step.total} … ${percent} %`)
                : t(`Seite ${step.done} von ${step.total} wird gespeichert … ${percent} %`, `Saving page ${step.done} of ${step.total} … ${percent} %`)
          : progress.share
            ? t(`Wird verarbeitet … ${percent} %`, `Processing … ${percent} %`)
            : t("Wird verarbeitet …", "Processing …");
  return (
    <div className="import-wizard-progress flex-[1_1_auto] display-grid gap-fixed-6 [font-size:var(--text-sm-plus)] text-secondary-text" role="status">
      <progress max={1} value={progress.share ?? undefined} />
      <span>{text}</span>
    </div>
  );
}

function ImportStep({
  summary,
  progress,
  failure,
  sheets,
  sheet,
  onSheet,
  canCancel,
  onCancel,
}: {
  summary: [string, string][];
  progress: Progress | null;
  failure: { text: string; partial?: string } | null;
  sheets: string[] | null;
  sheet: number;
  onSheet: (i: number) => void;
  canCancel: boolean;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div className="import-wizard-run">
      <dl className="import-wizard-summary display-grid gap-fixed-6 m-[0] p-[theme(--spacing-fixed-12)_theme(--spacing-fixed-14)] rounded-[theme(--spacing-fixed-10)] [background:var(--surface)]">
        {summary.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="ws-break wrap-anywhere">{v}</dd>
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
        <div className="import-wizard-running flex items-center gap-fixed-12">
          <ProgressLine progress={progress} />
          {canCancel && (
            <button type="button" className="button compact" onClick={onCancel}>
              {t("Abbrechen", "Cancel")}
            </button>
          )}
        </div>
      )}
      {failure && (
        <div className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="alert">
          <p>{failure.text}</p>
          {failure.partial && <p>{failure.partial}</p>}
        </div>
      )}
      {!progress && !failure && !sheets && <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("„Importieren“ startet den Import. Große Exporte brauchen eine Weile – du kannst das Fenster offen lassen.", "“Import” starts the import. Large exports take a while – you can leave the window open.")}</p>}
    </div>
  );
}

// Beside the steps: the source, the file and where it goes.
function Aside({ source, texts, files, space, ready }: { source: ImportSourceId; texts: ReturnType<typeof sourceTexts>; files: File[]; space: string; ready: boolean }) {
  const t = useT();
  const Glyph = ICONS[source];
  return (
    <aside className="import-wizard-aside display-grid gap-fixed-8" aria-label={t("Zusammenfassung", "Summary")}>
      <p className="wizard-preview-caption m-[0] text-muted-foreground [font-size:var(--text-xs)] [font-weight:600] [letter-spacing:0.04em] uppercase" aria-hidden>
        {t("Import", "Import||section")}
      </p>
      <div className="import-wizard-aside-card display-grid justify-items-start gap-fixed-6 p-fixed-16 [background:var(--surface)] [font-size:var(--text-sm-plus)] min-w-[0]">
        <Glyph size={28} weight="duotone" aria-hidden />
        <strong>{texts[source].label}</strong>
        {files.length > 0 && <span className="ws-break wrap-anywhere">{files.length === 1 ? files[0].name : t(`${files.length} Dateien`, `${files.length} files`)}</span>}
        {space && (
          <span>
            → {space}
          </span>
        )}
        <span className="import-wizard-aside-state inline-flex items-center gap-fixed-6 mt-fixed-4" data-ready={ready || undefined}>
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
    <div className="import-wizard-done display-grid gap-fixed-10" role="status">
      <p className="import-wizard-done-title flex items-center gap-fixed-8 [font-size:var(--text-lg)] [font-weight:600]">
        <CheckCircle size={22} weight="fill" aria-hidden /> {t("Import abgeschlossen", "Import finished")}
      </p>
      {outcome.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {outcome.partial && <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]">{outcome.partial}</p>}
      <Warnings list={outcome.warnings} />
      {outcome.report && (
        <p>
          <a href={`#page=${outcome.report.pageId}`} onClick={onClose}>
            {t(`${outcome.report.total} Hinweise im Importbericht`, `${outcome.report.total} notes in the import report`)}
          </a>
        </p>
      )}
      {outcome.report?.counts?.skipped ? (
        <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
          {t(
            `${outcome.report.counts.skipped} Inhalte hat Notion auch nach mehreren Versuchen nicht geliefert; sie wurden übersprungen und stehen mit dem Grund im Importbericht. Prüfe, ob sie mit der Integration geteilt sind („…“ → Verbindungen), und importiere sie noch einmal – oder nimm den Export von Notion als ZIP.`,
            `Notion did not deliver ${outcome.report.counts.skipped} items even after several attempts; they were skipped and are listed with the reason in the import report. Check that they are shared with the integration (“…” → Connections) and import them again – or use Notion's export as a ZIP.`,
          )}
        </p>
      ) : null}
      <div className="modal-actions">
        <button type="button" className="button" onClick={onAgain}>
          {t("Weiteren Import", "Another import")}
        </button>
        <span className="step-dialog-gap flex-[1_1_auto]" />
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
