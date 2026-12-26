"use client";
// A folder's page (#1658, lib/folders.ts): the pages below it and its files,
// as a list or as tiles, sorted and filtered on the server and loaded a
// window at a time. Uploading (button or files dropped here), renaming,
// moving – by the menu or by dragging onto a folder here or in the tree –,
// copying, downloading, deleting, one file or several. Files open in the
// viewers they open in everywhere. Read-only without the edit right, on a
// locked page and while folders are switched off.
import "@/app/folder.css";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import {
  ArrowSquareIn,
  ArrowSquareOut,
  CaretDown,
  ClockCounterClockwise,
  CopySimple,
  DotsThree,
  DownloadSimple,
  EnvelopeSimple,
  Eye,
  FileDoc,
  FilePlus,
  FilePpt,
  FileXls,
  FileZip,
  FolderSimple,
  FolderSimplePlus,
  LinkSimple,
  ListBullets,
  NotePencil,
  PencilSimple,
  SidebarSimple,
  SortAscending,
  SortDescending,
  SquaresFour,
  Trash,
  TrayArrowDown,
  TreeStructure,
  UploadSimple,
  X,
} from "@phosphor-icons/react";
import { useLocale, useT } from "./i18n";
import { api, PageIcon, reportError } from "./ui";
import { Button, EmptyState } from "./ui-kit";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { CollectDialog } from "./collect-dialog";
import { promptText } from "./confirm-dialog";
import { FileThumb, fileViewerProps } from "./file-thumb";
import { fileImageProps } from "./file-image-viewer";
import { FILE_REPLACED_EVENT, fileContentChanged } from "./file-content";
import { FILE_RENAMED_EVENT, type FileRenamed } from "./file-rename";
import { openFileVersions, uploadFileVersion } from "./file-versions";
import { FileNameField } from "./file-name-field";
import { FOLDER_PICKER } from "./folder-tree-uploads";
import { downloadZip } from "./folder-zip";
import { FolderDrop, FolderTargetDialog } from "./folder-target-dialog";
import { useItemMenu } from "./item-menu";
import { MediaTargetDialog } from "./media-target-dialog";
import { openPdfPanel } from "./pdf-viewer";
import { Select } from "./select";
import { ListSkeleton } from "./skeleton";
import { showToast, showUndo } from "./toast";
import { FILES_BULK_MAX } from "@/lib/bulk-limits";
import { hasFolders, resolveDropped, takeDropped } from "@/lib/dropped-files";
import { FILE_IMAGES_ATTRIBUTE, isViewableImage } from "@/lib/file-image-group";
import { COLLECT_EVENT } from "@/lib/collect-client";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { carriesFiles } from "@/lib/file-page-uploads";
import {
  canPickFolders,
  draggedFiles,
  folderZipUrl,
  FOLDER_CHANGED_EVENT,
  FOLDER_FILES_TYPE,
  FOLDER_LOOK_KEY,
  parseFolderLook,
  selectRange,
  uploadToFolder,
  type DraggedFiles,
  type FolderLook,
} from "@/lib/folder-client";
import type { FolderFile, FolderListing, FolderPage } from "@/lib/folders";
import { newOfficeFile, openOfficePage, useOfficeOffer } from "@/lib/office-client";
import { useOfficeStarts } from "./office/starts";
import { newOfficeExtension, newOfficeKinds, officeModeFor, type OfficeKind, type OfficeStart } from "@/lib/office-edit";
import { shownPageIcon } from "@/lib/page-link-icons";
import { serverMessage } from "@/lib/server-message";
import { sizeText } from "@/lib/size-text";
import type { MediaKind } from "@/lib/media-library";
import type { Page } from "@/lib/types";

const WINDOW = 100;
// i18n-table: 2 – [kind, German, English]
const KINDS: [MediaKind, string, string][] = [
  ["all", "Alle Arten", "All kinds"],
  ["image", "Bilder", "Images"],
  ["video", "Videos", "Videos"],
  ["audio", "Audio", "Audio"],
  ["pdf", "PDF", "PDF"],
  ["model", "3D/CAD", "3D/CAD"],
  ["other", "Sonstige", "Other"],
];
// i18n-table: 2 – [order, German, English]
const SORTS: [FolderLook["sort"], string, string][] = [
  ["name", "Name", "Name"],
  ["date", "Datum", "Date"],
  ["size", "Größe", "Size"],
  ["kind", "Art", "Kind"],
  ["person", "Person", "Person"],
];
// An empty office file of each kind (#1664).
const NEW_ICONS: Record<OfficeKind, ReactNode> = { document: <FileDoc />, sheet: <FileXls />, slides: <FilePpt /> };
type Target = { mode: "move" | "copy"; files: FolderFile[] };

export type FolderViewProps = {
  page: Pick<Page, "id" | "space_id" | "workspace_id" | "title">;
  // The page may be changed (rights, lock, switched-off folders).
  editable: boolean;
  // Changes whenever the page's data says the folder changed (live signal).
  revision: string;
  spaces: Parameters<typeof FolderTargetDialog>[0]["spaces"];
  pages: Page[];
  onOpenPage: (id: string) => void;
  onAddFolder?: () => void;
};

export default function FolderView({ page, editable, revision, spaces, pages, onOpenPage, onAddFolder }: FolderViewProps) {
  const t = useT();
  const locale = useLocale();
  const folderId = page.id;
  const [look, setLookState] = useState<FolderLook>(() => {
    try {
      return parseFolderLook(localStorage.getItem(FOLDER_LOOK_KEY));
    } catch {
      return parseFolderLook(null);
    }
  });
  const setLook = (change: Partial<FolderLook>) =>
    setLookState((current) => {
      const next = { ...current, ...change };
      try {
        localStorage.setItem(FOLDER_LOOK_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  const [kind, setKind] = useState<MediaKind>("all"),
    [person, setPerson] = useState(""),
    [query, setQuery] = useState(""),
    [listing, setListing] = useState<FolderListing | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0),
    [selected, setSelected] = useState<ReadonlySet<string>>(new Set()),
    [renaming, setRenaming] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [target, setTarget] = useState<Target | null>(null),
    [insert, setInsert] = useState<FolderFile | null>(null),
    [collecting, setCollecting] = useState(false),
    [newMenu, setNewMenu] = useState<{ x: number; y: number } | null>(null),
    [drop, setDrop] = useState<{ files: DraggedFiles; targetId: string } | null>(null),
    [over, setOver] = useState<string | null>(null);
  // With a finger a long press opens the menu instead of starting a drag.
  const [drags] = useState(() => matchMedia("(pointer: fine)").matches);
  const { menu, setMenu, menuHandlers } = useItemMenu<FolderFile>();
  const [picksFolders] = useState(canPickFolders);
  const input = useRef<HTMLInputElement>(null),
    treeInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const last = useRef<string | null>(null);
  const files = useMemo(() => listing?.files ?? [], [listing]);
  const shown = useRef(0);
  shown.current = files.length;
  const request = useRef(0);
  const { sort, dir, view } = look;

  const load = useCallback(
    async (offset: number, limit: number, signal?: AbortSignal) => {
      const mine = ++request.current;
      setLoading(true);
      try {
        const answer = await fetch(`/api/pages/${folderId}/folder?${new URLSearchParams({ sort, dir, kind, person, q: query, offset: String(offset), limit: String(limit) })}`, { signal, cache: "no-store" });
        const data = (await answer.json()) as FolderListing & { error?: string };
        if (!answer.ok) throw new Error(serverMessage(data.error));
        if (mine !== request.current) return;
        setError("");
        // A file that moved between two windows is not listed twice.
        setListing((before) => (offset && before ? { ...data, pages: before.pages, files: [...before.files, ...data.files.filter((f) => !before.files.some((b) => b.id === f.id))] } : data));
      } catch (e) {
        if ((e as Error).name === "AbortError" || mine !== request.current) return;
        setError(e instanceof TypeError ? t("Der Ordner lässt sich gerade nicht laden. Prüfe deine Verbindung.", "The folder can't be loaded right now. Check your connection.") : (e as Error).message);
      } finally {
        if (mine === request.current) setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t only for the message
    [folderId, sort, dir, kind, person, query],
  );
  // Another order or filter: from the start, the selection goes.
  const filter = `${folderId}/${sort}/${dir}/${kind}/${person}/${query}`;
  useEffect(() => setSelected((s) => (s.size ? new Set() : s)), [filter]);
  // The pages below, as the tree knows them: a new subfolder shows at once.
  const below = useMemo(() => pages.filter((p) => p.parent_id === folderId).map((p) => `${p.id}:${p.updated_at}:${p.title}:${p.icon}`).join(), [pages, folderId]);
  const typed = useRef(query);
  useEffect(() => {
    const controller = new AbortController();
    // Typing waits a moment; everything else loads at once. What was loaded
    // further down stays loaded after a change.
    const wait = typed.current === query ? 0 : 250;
    typed.current = query;
    const timer = setTimeout(() => void load(0, Math.min(500, Math.max(WINDOW, shown.current)), controller.signal), wait);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [load, reload, revision, below, query]);
  // Uploads and moves made in this window, a file renamed elsewhere in it.
  useEffect(() => {
    const changed = (e: Event) => {
      const ids = (e as CustomEvent<string[]>).detail;
      if (ids.includes(folderId) || pages.some((p) => p.parent_id === folderId && ids.includes(p.id))) setReload((n) => n + 1);
    };
    const renamed = (e: Event) => {
      const file = (e as CustomEvent<FileRenamed>).detail;
      setListing((l) => l && { ...l, files: l.files.map((f) => (f.id === file.id ? { ...f, name: file.name } : f)) });
    };
    window.addEventListener(FOLDER_CHANGED_EVENT, changed);
    const replaced = () => setReload((n) => n + 1);
    window.addEventListener(FILE_RENAMED_EVENT, renamed);
    window.addEventListener(FILE_REPLACED_EVENT, replaced);
    return () => {
      window.removeEventListener(FOLDER_CHANGED_EVENT, changed);
      window.removeEventListener(FILE_RENAMED_EVENT, renamed);
      window.removeEventListener(FILE_REPLACED_EVENT, replaced);
    };
  }, [folderId, pages]);
  // Asked for in the share dialog (#1661).
  useEffect(() => {
    const open = (e: Event) => (e as CustomEvent<string>).detail === folderId && setCollecting(true);
    window.addEventListener(COLLECT_EVENT, open);
    return () => window.removeEventListener(COLLECT_EVENT, open);
  }, [folderId]);
  const publishing = moduleShownIn(useHiddenModules(), "publishing");
  // A new version made elsewhere (#1659): its picture is loaded again.
  const times = useRef(new Map<string, string>());
  useEffect(() => {
    for (const file of files) {
      const before = times.current.get(file.id);
      if (before && before !== file.createdAt) fileContentChanged(file.id);
      times.current.set(file.id, file.createdAt);
    }
  }, [files]);
  // Files that are gone are no longer selected.
  useEffect(() => {
    setSelected((s) => {
      const still = [...s].filter((id) => files.some((f) => f.id === id));
      return still.length === s.size ? s : new Set(still);
    });
  }, [files]);

  const canEdit = editable && listing?.canEdit !== false;
  // Editing office files (#1664): what the office server opens from here.
  const office = useOfficeOffer(),
    offer = listing?.office ? office : null;
  const officeMode = (file: FolderFile) => officeModeFor(offer, file.name, canEdit);
  const startsOf = useOfficeStarts(offer);
  const newKinds = canEdit ? newOfficeKinds(offer) : [];
  const kindNames: Record<OfficeKind, string> = { document: t("Textdokument", "Text document"), sheet: t("Tabelle", "Spreadsheet"), slides: t("Präsentation", "Presentation") };
  async function createOffice(kind: OfficeKind) {
    const first = { document: t("Neues Textdokument", "New text document"), sheet: t("Neue Tabelle", "New spreadsheet"), slides: t("Neue Präsentation", "New presentation") }[kind];
    // Empty unless something else is chosen in the same dialog.
    const list = startsOf(kind);
    let start: OfficeStart | null = null;
    const choices = list.length ? { label: t("Beginnen mit", "Start with"), list: list.map(({ id, name }) => ({ name, value: id ? name : first })), onChoose: (i: number) => void (start = list[i].id) } : undefined;
    const name = await promptText(t("Wie soll die Datei heißen?", "What should the file be called?"), { value: first, choices, confirm: t("Erstellen", "Create"), maxLength: 150, suffix: `.${newOfficeExtension(offer!.newFormat, kind)}` });
    if (!name) return;
    try {
      const made = await newOfficeFile({ pageId: folderId }, kind, name, start);
      setReload((n) => n + 1);
      // Opened at once where the browser still lets this click open a tab.
      if (!openOfficePage(made.id)) showToast({ text: t(`„${made.name}“ erstellt.`, `“${made.name}” created.`), tone: "info", action: { label: t("Bearbeiten", "Edit"), run: () => void openOfficePage(made.id) } });
    } catch (e) {
      reportError(e);
    }
  }
  const upload = (chosen: File[]) => chosen.length && uploadToFolder({ folderId, spaceId: page.space_id, files: chosen });
  const chosen = files.filter((f) => selected.has(f.id));
  const toggle = (id: string, range: boolean) => {
    // Read now: React may run the update below after last.current has changed.
    const from = last.current;
    setSelected((s) => {
      if (range) return selectRange(files.map((f) => f.id), s, from, id);
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    last.current = id;
  };
  async function trash(gone: FolderFile[]) {
    if (!gone.length || busy) return;
    setBusy(true);
    try {
      await api("/api/command", { action: "file.delete", fileIds: gone.map((f) => f.id) });
      setReload((n) => n + 1);
      showUndo(gone.length === 1 ? t(`„${gone[0].name}“ in den Papierkorb verschoben.`, `“${gone[0].name}” moved to the trash.`) : t(`${gone.length} Dateien in den Papierkorb verschoben.`, `${gone.length} files moved to the trash.`), async () => {
        try {
          for (const file of gone) await api("/api/command", { action: "file.restore", fileId: file.id });
        } catch (e) {
          reportError(e);
        }
        setReload((n) => n + 1);
      });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  // One file as it is, several as one ZIP (#1660).
  function download(wanted: FolderFile[]) {
    if (wanted.length > 1) return void downloadZip(folderZipUrl(folderId, wanted.map((f) => f.id)), t);
    const link = document.createElement("a");
    link.href = wanted[0].url;
    link.download = wanted[0].name;
    document.body.append(link);
    link.click();
    link.remove();
  }
  const copyLink = async (file: FolderFile) => {
    try {
      await navigator.clipboard.writeText(`${location.origin}${file.url}`);
      showToast({ text: t("Link kopiert", "Link copied"), tone: "info" });
    } catch (e) {
      reportError(e);
    }
  };
  function menuItems(file: FolderFile, element: HTMLElement): ContextMenuItem[] {
    // On one of several selected files: for all of them.
    const many = selected.size > 1 && selected.has(file.id) ? chosen : null;
    const them = many ?? [file];
    const items: ContextMenuItem[] = many
      ? []
      : [
          { icon: <ArrowSquareOut />, label: t("Öffnen", "Open"), run: () => element.querySelector<HTMLElement>(".folder-file-link")?.click() },
          ...(officeMode(file)
            ? [{ icon: officeMode(file) === "edit" ? <NotePencil /> : <Eye />, label: officeMode(file) === "edit" ? t("Bearbeiten", "Edit") : t("Im Office-Editor ansehen", "View in the office editor"), run: () => void openOfficePage(file.id) }]
            : []),
          ...(file.kind === "pdf" ? [{ icon: <SidebarSimple />, label: t("Im Seitenfenster öffnen", "Open in side panel"), run: () => openPdfPanel(file.url, file.name) }] : []),
        ];
    items.push({ icon: <DownloadSimple />, label: many ? t(`${many.length} Dateien als ZIP herunterladen`, `Download ${many.length} files as ZIP`) : t("Herunterladen", "Download"), disabled: them.length > FILES_BULK_MAX, run: () => download(them) });
    if (!many)
      items.push(
        { icon: <LinkSimple />, label: t("Link kopieren", "Copy link"), run: () => void copyLink(file) },
        { icon: <ArrowSquareIn />, label: t("In Seite einfügen …", "Insert into page …"), run: () => setInsert(file) },
        ...(canEdit
          ? [
              { icon: <PencilSimple />, label: t("Umbenennen", "Rename"), run: () => setRenaming(file.id) },
              { icon: <UploadSimple />, label: t("Neue Version hochladen …", "Upload new version …"), run: () => uploadFileVersion(file) },
              { icon: <ClockCounterClockwise />, label: t("Versionen …", "Versions …"), run: () => openFileVersions(file) },
              // Sent through a link (#1661), with an address.
              ...(file.sentBy?.email
                ? [{ icon: <EnvelopeSimple />, label: t(`E-Mail an ${file.sentBy.email}`, `E-mail ${file.sentBy.email}`), run: () => void (location.href = `mailto:${encodeURIComponent(file.sentBy!.email)}`) }]
                : []),
            ]
          : []),
      );
    if (canEdit) items.push({ icon: <FolderSimple />, label: t("Verschieben …", "Move …"), run: () => setTarget({ mode: "move", files: them }) });
    items.push({ icon: <CopySimple />, label: t("In Ordner kopieren …", "Copy to folder …"), run: () => setTarget({ mode: "copy", files: them }) });
    if (canEdit) items.push("separator", { icon: <Trash />, label: t("In den Papierkorb", "Move to trash"), danger: true, disabled: busy, run: () => void trash(them) });
    return items;
  }

  // Dragging: files of this folder onto a folder; files from the computer
  // onto this folder or one in it.
  const dragStart = (e: DragEvent<HTMLElement>, file: FolderFile) => {
    const them = selected.has(file.id) ? chosen : [file];
    e.dataTransfer.setData(FOLDER_FILES_TYPE, JSON.stringify({ fromId: folderId, files: them.map((f) => ({ id: f.id, name: f.name })) } satisfies DraggedFiles));
    e.dataTransfer.setData("text/uri-list", `${location.origin}${file.url}`);
    e.dataTransfer.setData("text/plain", them.map((f) => `${location.origin}${f.url}`).join("\n"));
    e.dataTransfer.effectAllowed = "copyMove";
  };
  const dropHandlers = (id: string) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      const outside = carriesFiles(e.dataTransfer.types);
      if (!outside && (id === folderId || !e.dataTransfer.types.includes(FOLDER_FILES_TYPE))) return;
      if (!canEdit) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = outside ? "copy" : "move";
      if (over !== id) setOver(id);
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === id ? null : o));
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      setOver(null);
      if (!canEdit) return;
      if (carriesFiles(e.dataTransfer.types)) {
        e.preventDefault();
        e.stopPropagation();
        const taken = takeDropped(e.dataTransfer);
        if (hasFolders(taken)) {
          // With everything in them, and the files dropped along (#1660).
          uploadToFolder({ folderId: id, spaceId: page.space_id, files: [], tree: { dropped: taken } });
          return;
        }
        void resolveDropped(taken).then(({ files: dropped, errors }) => {
          for (const problem of errors) reportError(problem);
          if (dropped.length) uploadToFolder({ folderId: id, spaceId: page.space_id, files: dropped });
        });
        return;
      }
      const moved = draggedFiles(e.dataTransfer.getData(FOLDER_FILES_TYPE));
      if (!moved || moved.fromId === id) return;
      e.preventDefault();
      e.stopPropagation();
      setDrop({ files: moved, targetId: id });
    },
  });

  // Keys in the list: arrows from file to file, Space selects (with Shift up
  // to here), Mod+A all, Escape none, F2 renames, Delete to the trash.
  const keys = (e: KeyboardEvent<HTMLUListElement>) => {
    const on = e.target as HTMLElement;
    if (on.closest(".file-name-field")) return;
    const links = [...(list.current?.querySelectorAll<HTMLElement>(".folder-file-link, .folder-page-link") ?? [])];
    const row = on.closest<HTMLElement>("[data-folder-entry]");
    const at = links.findIndex((l) => row?.contains(l));
    const file = files.find((f) => f.id === row?.dataset.fileId);
    const go = (to: number) => {
      e.preventDefault();
      links[Math.max(0, Math.min(links.length - 1, to))]?.focus();
    };
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && files.length) {
      e.preventDefault();
      setSelected(new Set(files.map((f) => f.id)));
    } else if (e.key === "Escape" && selected.size) {
      e.preventDefault();
      e.stopPropagation();
      setSelected(new Set());
    } else if (e.key === "ArrowDown" || (view === "tiles" && e.key === "ArrowRight")) go(at + 1);
    else if (e.key === "ArrowUp" || (view === "tiles" && e.key === "ArrowLeft")) go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(links.length - 1);
    else if (e.key === " " && file && on.matches(".folder-file-link")) {
      e.preventDefault();
      toggle(file.id, e.shiftKey);
    } else if (e.key === "F2" && file && canEdit) {
      e.preventDefault();
      setRenaming(file.id);
    } else if (e.key === "Delete" && file && canEdit && on.matches(".folder-file-link")) {
      e.preventDefault();
      void trash(selected.has(file.id) ? chosen : [file]);
    }
  };
  const focusFile = (id: string) => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-file-id="${CSS.escape(id)}"] .folder-file-link`)?.focus());

  const day = (value: string) => new Date(`${value.replace(" ", "T")}Z`).toLocaleDateString(locale);
  const untitled = t("Ohne Titel", "Untitled");
  const images = useMemo(() => {
    const items = files.filter((f) => isViewableImage(f.mime)).map((f) => ({ src: f.url, alt: f.name }));
    return items.length > 1 ? JSON.stringify(items) : undefined;
  }, [files]);
  const filtered = !!query || kind !== "all" || !!person;
  const empty = !!listing && !files.length && !listing.pages.length;
  const pick = () => {
    if (input.current) input.current.value = "";
    input.current?.click();
  };

  const pageEntry = (p: FolderPage) => (
    <li
      key={p.id}
      className={`folder-entry folder-page${over === p.id ? " is-over" : ""}`}
      data-folder-entry=""
      {...(p.kind === "folder" ? dropHandlers(p.id) : {})}
    >
      <a
        className="folder-page-link"
        href={`#page=${p.id}`}
        onClick={(e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onOpenPage(p.id);
        }}
      >
        <span className="folder-picture" aria-hidden="true">
          <PageIcon name={shownPageIcon(p.icon, p.kind)} size={view === "tiles" ? 36 : 20} />
        </span>
        <span className="folder-name">{p.title || untitled}</span>
      </a>
      <span className="folder-meta">
        {p.kind === "folder" && <span>{p.files === 1 ? t("1 Datei", "1 file") : t(`${p.files ?? 0} Dateien`, `${p.files ?? 0} files`)}</span>}
      </span>
    </li>
  );
  const fileEntry = (file: FolderFile) => (
    <li
      key={file.id}
      className={`folder-entry folder-file${selected.has(file.id) ? " is-selected" : ""}`}
      data-folder-entry=""
      data-file-id={file.id}
      data-own-menu=""
      draggable={drags && canEdit && renaming !== file.id}
      onDragStart={(e) => dragStart(e, file)}
      {...menuHandlers(file)}
    >
      <label className="folder-select">
        <input
          type="checkbox"
          checked={selected.has(file.id)}
          aria-label={t(`${file.name} auswählen`, `Select ${file.name}`)}
          onChange={(e) => toggle(file.id, !!(e.nativeEvent as unknown as { shiftKey?: boolean }).shiftKey)}
        />
      </label>
      {renaming === file.id ? (
        <span className="folder-file-link">
          <span className="folder-picture" aria-hidden="true">
            <FileThumb file={file} size={view === "tiles" ? 36 : 20} compact={view === "list"} />
          </span>
          <FileNameField
            fileId={file.id}
            name={file.name}
            onDone={(name) => {
              setRenaming(null);
              if (name) setReload((n) => n + 1);
              focusFile(file.id);
            }}
          />
        </span>
      ) : (
        <a
          className="folder-file-link"
          href={file.url}
          target="_blank"
          rel="noopener noreferrer"
          draggable={false}
          title={file.sentBy?.name ? `${file.name} · ${file.sentBy.name}` : file.name}
          onClick={(e) => {
            // While files are being selected with the keyboard's help.
            if (!e.shiftKey && !e.metaKey && !e.ctrlKey) return;
            e.preventDefault();
            toggle(file.id, e.shiftKey);
          }}
          {...fileViewerProps(file)}
          {...fileImageProps(file.mime)}
        >
          <span className="folder-picture" aria-hidden="true">
            <FileThumb file={file} size={view === "tiles" ? 36 : 20} compact={view === "list"} />
          </span>
          <span className="folder-name">{file.name}</span>
        </a>
      )}
      <span className="folder-meta">
        <span className="folder-size">{sizeText(file.size)}</span>
        <span className="folder-date">{day(file.createdAt)}</span>
        {file.sentBy ? (
          <span className="folder-person" title={[t("Über einen Link geschickt", "Sent through a link"), file.sentBy.email].filter(Boolean).join(" · ")}>
            {file.sentBy.name || t("Über einen Link", "Through a link")}
          </span>
        ) : (
          <span className="folder-person">{file.createdBy?.name}</span>
        )}
      </span>
      <button
        type="button"
        className="icon-button folder-more"
        aria-haspopup="menu"
        aria-label={t(`Aktionen für ${file.name}`, `Actions for ${file.name}`)}
        title={t("Aktionen", "Actions")}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setMenu({ x: box.right - 8, y: box.bottom, item: file, element: e.currentTarget.closest("li")! });
        }}
      >
        <DotsThree size={18} weight="bold" />
      </button>
    </li>
  );

  return (
    <section className={`folder-view${over === folderId ? " is-over" : ""}`} aria-label={t("Inhalt des Ordners", "Folder content")} {...dropHandlers(folderId)}>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="folder-upload-input"
        onChange={(e) => {
          upload([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      {canEdit && picksFolders && (
        <input
          ref={treeInput}
          type="file"
          multiple
          hidden
          data-testid="folder-tree-upload-input"
          {...FOLDER_PICKER}
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            if (picked.length) uploadToFolder({ folderId, spaceId: page.space_id, files: [], tree: { picked } });
            e.target.value = "";
          }}
        />
      )}
      <div className="folder-toolbar">
        {(canEdit || (listing && !empty)) && (
          <div className="folder-actions">
            {canEdit && (
              <button type="button" className="button primary compact" onClick={pick}>
                <UploadSimple size={15} aria-hidden="true" />
                {t("Hochladen", "Upload")}
              </button>
            )}
            {canEdit && picksFolders && (
              <button type="button" className="button compact" onClick={() => treeInput.current?.click()}>
                <TreeStructure size={15} aria-hidden="true" />
                {t("Ordner hochladen …", "Upload folder …")}
              </button>
            )}
            {newKinds.length > 0 && (
              <button
                type="button"
                className="button compact"
                aria-haspopup="menu"
                aria-expanded={!!newMenu}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  setNewMenu({ x: box.left, y: box.bottom + 4 });
                }}
              >
                <FilePlus size={15} aria-hidden="true" />
                {t("Neue Office-Datei", "New office file")}
                <CaretDown size={12} aria-hidden="true" />
              </button>
            )}
            {canEdit && onAddFolder && (
              <button type="button" className="button compact" onClick={onAddFolder}>
                <FolderSimplePlus size={15} aria-hidden="true" />
                {t("Neuer Unterordner", "New subfolder")}
              </button>
            )}
            {/* Not last: alone in a second row it looks lost. */}
            {listing && !empty && (
              <button type="button" className="icon-button" aria-label={t("Ordner als ZIP herunterladen", "Download folder as ZIP")} title={t("Ordner als ZIP herunterladen", "Download folder as ZIP")} onClick={() => void downloadZip(folderZipUrl(folderId), t)}>
                <FileZip size={17} />
              </button>
            )}
            {canEdit && publishing && (
              <button type="button" className="button compact" onClick={() => setCollecting(true)}>
                <TrayArrowDown size={15} aria-hidden="true" />
                {t("Dateien sammeln …", "Collect files …")}
              </button>
            )}
          </div>
        )}
        <input type="search" className="folder-search" aria-label={t("Im Ordner suchen", "Search in folder")} placeholder={t("Im Ordner suchen …", "Search in folder …")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="folder-filters">
          <Select aria-label={t("Art der Dateien", "Kind of files")} value={kind} onChange={(e) => setKind(e.target.value as MediaKind)}>
            {KINDS.map(([id, de, en]) => (
              <option key={id} value={id}>
                {t(de, en)}
              </option>
            ))}
          </Select>
          {((listing?.people.length ?? 0) + (listing?.sent ? 1 : 0) > 1 || person) && (
            <Select aria-label={t("Hochgeladen von", "Uploaded by")} value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">{t("Alle Personen", "All people")}</option>
              {(listing?.sent || person === "sent") && <option value="sent">{t("Über einen Link geschickt", "Sent through a link")}</option>}
              {listing?.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
          <Select aria-label={t("Sortieren nach", "Sort by")} value={sort} onChange={(e) => setLook({ sort: e.target.value as FolderLook["sort"] })}>
            {SORTS.map(([id, de, en]) => (
              <option key={id} value={id}>
                {t(de, en)}
              </option>
            ))}
          </Select>
          <button
            type="button"
            className="icon-button"
            aria-label={dir === "asc" ? t("Aufsteigend sortiert – umkehren", "Sorted ascending – reverse") : t("Absteigend sortiert – umkehren", "Sorted descending – reverse")}
            title={dir === "asc" ? t("Aufsteigend", "Ascending") : t("Absteigend", "Descending")}
            onClick={() => setLook({ dir: dir === "asc" ? "desc" : "asc" })}
          >
            {dir === "asc" ? <SortAscending size={17} /> : <SortDescending size={17} />}
          </button>
          <div className="segmented folder-look" role="group" aria-label={t("Darstellung", "Layout")}>
            <button type="button" aria-pressed={view === "list"} aria-label={t("Liste", "List")} title={t("Liste", "List")} onClick={() => setLook({ view: "list" })}>
              <ListBullets size={16} />
            </button>
            <button type="button" aria-pressed={view === "tiles"} aria-label={t("Kacheln", "Tiles")} title={t("Kacheln", "Tiles")} onClick={() => setLook({ view: "tiles" })}>
              <SquaresFour size={16} />
            </button>
          </div>
        </div>
      </div>
      {listing?.blocked === "off" && <p className="muted folder-note">{t("Ordner sind hier ausgeschaltet. Der Inhalt bleibt lesbar.", "Folders are switched off here. The content stays readable.")}</p>}
      {selected.size > 0 && (
        <div className="media-selection-bar folder-selection" role="toolbar" aria-label={t("Dateiauswahl", "File selection")}>
          <span role="status">
            {selected.size} {t("ausgewählt", "selected")}
          </span>
          {selected.size < files.length && (
            <button type="button" className="text-button" onClick={() => setSelected(new Set(files.map((f) => f.id)))}>
              {t("Alle auswählen", "Select all")}
            </button>
          )}
          {canEdit && (
            <button type="button" className="text-button" disabled={busy || selected.size > FILES_BULK_MAX} onClick={() => setTarget({ mode: "move", files: chosen })}>
              {t("Verschieben …", "Move …")}
            </button>
          )}
          <button type="button" className="text-button" disabled={busy || selected.size > FILES_BULK_MAX} onClick={() => setTarget({ mode: "copy", files: chosen })}>
            {t("Kopieren …", "Copy …")}
          </button>
          <button type="button" className="text-button" disabled={selected.size > FILES_BULK_MAX} onClick={() => download(chosen)}>
            {selected.size > 1 ? t("Als ZIP herunterladen", "Download as ZIP") : t("Herunterladen", "Download")}
          </button>
          {canEdit && (
            <button type="button" className="text-button danger" disabled={busy || selected.size > FILES_BULK_MAX} onClick={() => void trash(chosen)}>
              {t("In den Papierkorb", "Move to trash")}
            </button>
          )}
          {selected.size > FILES_BULK_MAX && <span className="muted">{t(`Höchstens ${FILES_BULK_MAX} Dateien auf einmal.`, `At most ${FILES_BULK_MAX} files at a time.`)}</span>}
          <button type="button" className="icon-button" aria-label={t("Auswahl aufheben", "Clear selection")} title={t("Auswahl aufheben", "Clear selection")} onClick={() => setSelected(new Set())}>
            <X size={15} />
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}{" "}
          <button type="button" className="text-button" onClick={() => setReload((n) => n + 1)}>
            {t("Erneut versuchen", "Retry")}
          </button>
        </p>
      )}
      {!listing && !error && <ListSkeleton rows={6} />}
      {listing && !empty && (
        <ul ref={list} className={`folder-list as-${view}`} aria-label={t("Unterordner, Seiten und Dateien", "Subfolders, pages and files")} aria-busy={loading || undefined} {...{ [FILE_IMAGES_ATTRIBUTE]: images }} onKeyDown={keys}>
          {listing.pages.map(pageEntry)}
          {files.map(fileEntry)}
        </ul>
      )}
      {empty &&
        !error &&
        (filtered ? (
          <EmptyState
            icon={<FolderSimple />}
            title={t("Nichts gefunden", "Nothing found")}
            text={t("Keine Datei passt zu diesem Filter.", "No file matches this filter.")}
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setKind("all");
                  setPerson("");
                }}
              >
                {t("Filter zurücksetzen", "Reset filters")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<FolderSimple />}
            title={t("Der Ordner ist leer", "The folder is empty")}
            text={canEdit ? t("Lade Dateien hoch oder zieh sie hierher, auch ganze Ordner.", "Upload files or drag them here, whole folders too.") : t("Hier liegen noch keine Dateien.", "There are no files here yet.")}
            action={canEdit && <Button onClick={pick}>{t("Dateien wählen …", "Choose files …")}</Button>}
          />
        ))}
      {listing && listing.total > 0 && (
        <p className="muted folder-total" role="status">
          {listing.total === 1 ? t(`1 Datei · ${sizeText(listing.bytes)}`, `1 file · ${sizeText(listing.bytes)}`) : t(`${listing.total} Dateien · ${sizeText(listing.bytes)}`, `${listing.total} files · ${sizeText(listing.bytes)}`)}
        </p>
      )}
      {listing && files.length < listing.total && (
        <button type="button" className="button" disabled={loading} onClick={() => void load(files.length, WINDOW)}>
          {t("Weitere laden", "Load more")}
        </button>
      )}
      {collecting && <CollectDialog folderId={folderId} onClose={() => setCollecting(false)} />}
      {target && (
        <FolderTargetDialog
          mode={target.mode}
          files={target.files}
          fromId={folderId}
          workspaceId={page.workspace_id}
          spaces={spaces}
          pages={pages}
          onClose={() => setTarget(null)}
          onDone={(text) => {
            if (target.mode === "copy") showToast({ text, tone: "info" });
            setTarget(null);
            setSelected(new Set());
          }}
        />
      )}
      {insert && (
        <MediaTargetDialog
          mode="page"
          file={insert}
          workspaceId={page.workspace_id}
          spaces={spaces}
          pages={pages}
          onClose={() => setInsert(null)}
          onDone={(text, pageId) => {
            setInsert(null);
            showToast({ text, tone: "info", action: { label: t("Öffnen", "Open"), run: () => onOpenPage(pageId) } });
          }}
        />
      )}
      {drop && (
        <FolderDrop
          key={`${drop.targetId}/${drop.files.files[0].id}`}
          drop={drop.files}
          targetId={drop.targetId}
          workspaceId={page.workspace_id}
          spaces={spaces}
          pages={pages}
          onDone={() => {
            setDrop(null);
            setSelected(new Set());
          }}
        />
      )}
      {newMenu && (
        <ContextMenu
          x={newMenu.x}
          y={newMenu.y}
          label={t("Neue Office-Datei", "New office file")}
          items={newKinds.map((kind) => ({ icon: NEW_ICONS[kind], label: kindNames[kind], run: () => void createOffice(kind) }))}
          onClose={() => setNewMenu(null)}
        />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} label={selected.size > 1 && selected.has(menu.item.id) ? t(`${selected.size} Dateien`, `${selected.size} files`) : menu.item.name} items={menuItems(menu.item, menu.element)} onClose={() => setMenu(null)} />}
    </section>
  );
}
