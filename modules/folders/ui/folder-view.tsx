"use client";
// A folder's page (#1658, modules/folders/folders.ts): the pages below it and its files,
// as a list or as tiles, sorted and filtered on the server and loaded a
// window at a time. Uploading (button or files dropped here), renaming,
// moving – by the menu or by dragging onto a folder here or in the tree –,
// copying, downloading, deleting, one file or several. Files open in the
// viewers they open in everywhere. Read-only without the edit right, on a
// locked page and while folders are switched off.
import { Suspense, useCallback, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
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
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon, reportError } from "@/modules/ui/ui/ui";
import { Button, EmptyState, IconButton } from "@/modules/ui/ui/ui-kit";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { elementOf, nodeOf } from "@/modules/ui/dom-target";
import { slot } from "@/modules/ui/host-slots";
import { errorMessage } from "@/modules/platform/error-message";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { ContextMenu } from "@/modules/ui/ui/context-menu";
import type { ContextMenuItem } from "@/modules/ui/ui/context-menu-item";
import { promptText } from "@/modules/ui/ui/confirm-dialog";
import { FileThumb, fileViewerProps } from "@/modules/files/ui/file-thumb";
import { fileImageProps } from "@/modules/databases/ui/file-image-viewer";
import { FILE_REPLACED_EVENT, fileContentChanged } from "@/modules/ui/ui/file-content";
import { FILE_RENAMED_EVENT, type FileRenamed } from "@/modules/files/ui/file-rename";
import { openFileVersions, uploadFileVersion } from "@/modules/files/ui/file-version-requests";
import { FileNameField } from "@/modules/files/ui/file-name-field";
import { FOLDER_PICKER } from "./folder-tree-uploads";
import { downloadZip } from "./folder-zip";
import { FolderDrop, FolderTargetDialog } from "./folder-target-dialog";
import { ACTIONS, FILTER, FILTERS, FOLDER, FOLDER_OVER, folderAction, folderEntry, folderLink, folderList, folderMeta, folderName, folderPerson, folderPicture, folderSelect, folderSize, LOOK_BUTTON, META_TEXT, NOTE, SEARCH, SELECTION_BAR, TOOLBAR, TOTAL } from "./folder-styles";
import { useItemMenu } from "@/modules/ui/ui/item-menu";
import type { MediaTargetProps } from "@/modules/files/ui/media-library";
import { openPdfPanel } from "@/modules/ui/ui/pdf-loader";
import { Select } from "@/modules/ui/ui/select";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { showToast, showUndo } from "@/modules/ui/ui/toast";
import { FILES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { hasFolders, resolveDropped, takeDropped } from "@/modules/files/dropped-files";
import { FILE_IMAGES_ATTRIBUTE, isViewableImage } from "@/modules/files/file-image-group";
import { COLLECT_EVENT } from "@/modules/folders/collect-client";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { carriesFiles } from "@/modules/files/file-page-uploads";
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
} from "@/modules/folders/folder-client";
import type { FolderFile, FolderListing, FolderPage } from "@/modules/folders/folders";
import { newOfficeFile, openOfficePage, useOfficeOffer } from "@/modules/files/office-client";
import { useOfficeStarts } from "@/modules/office/ui/starts";
import { newOfficeExtension, newOfficeKinds, officeModeFor, type OfficeKind, type OfficeStart } from "@/modules/files/office-edit";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { serverMessage } from "@/modules/i18n/server-message";
import { cn } from "@/modules/ui/cn";
import { sizeText } from "@/modules/shared/size-text";
import type { MediaKind } from "@/modules/files/media-library";
import type { Page } from "@/modules/shared/types";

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
const NEW_ICONS = { document: <FileDoc />, sheet: <FileXls />, slides: <FilePpt /> } satisfies Record<OfficeKind, ReactNode>;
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
  // The dialog of "In Seite einfügen …", from the shell
  // (modules/app-shell/ui/media-target-dialog.tsx); without it that is not offered.
  renderTarget?: (props: MediaTargetProps) => ReactNode;
};

// The links that collect files are built on the folders (modules/collect):
// their dialog comes from the shell (modules/app-shell/ui/host-registration.ts).
function CollectDialog(props: { folderId: string; onClose: () => void }) {
  const [Dialog] = useState(() => slot("CollectDialog"));
  return (
    <Suspense fallback={null}>
      <Dialog {...props} />
    </Suspense>
  );
}

export default function FolderView({ page, editable, revision, spaces, pages, onOpenPage, onAddFolder, renderTarget }: FolderViewProps) {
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
  const shown = useLiveRef(files.length);
  const request = useRef(0);
  const times = useRef(new Map<string, string>());
  const { sort, dir, view } = look;

  const load = useCallback(
    async (offset: number, limit: number, signal?: AbortSignal) => {
      const mine = ++request.current;
      setLoading(true);
      try {
        const answer = await fetch(`/api/pages/${folderId}/folder?${new URLSearchParams({ sort, dir, kind, person, q: query, offset: String(offset), limit: String(limit) })}`, { signal, cache: "no-store" });
        const data: FolderListing & { error?: string } = await answer.json();
        if (!answer.ok) throw new Error(serverMessage(data.error));
        if (mine !== request.current) return;
        setError("");
        // A new version made elsewhere (#1659): its picture is loaded again.
        for (const file of data.files) {
          const known = times.current.get(file.id);
          if (known && known !== file.createdAt) fileContentChanged(file.id);
          times.current.set(file.id, file.createdAt);
        }
        // A file that moved between two windows is not listed twice.
        setListing((before) => (offset && before ? { ...data, pages: before.pages, files: [...before.files, ...data.files.filter((f) => !before.files.some((b) => b.id === f.id))] } : data));
      } catch (e) {
        if ((e instanceof Error && e.name === "AbortError") || mine !== request.current) return;
        setError(e instanceof TypeError ? t("Der Ordner lässt sich gerade nicht laden. Prüfe deine Verbindung.", "The folder can't be loaded right now. Check your connection.") : (errorMessage(e) ?? ""));
      } finally {
        if (mine === request.current) setLoading(false);
      }
    },
    [folderId, sort, dir, kind, person, query, t],
  );
  // Another order or filter: from the start, the selection goes.
  const filter = `${folderId}/${sort}/${dir}/${kind}/${person}/${query}`;
  const [selectedIn, setSelectedIn] = useState(filter);
  if (selectedIn !== filter) {
    setSelectedIn(filter);
    setSelected(new Set());
  }
  // The pages below, as the tree knows them: a new subfolder shows at once.
  const below = useMemo(() => pages.filter((p) => p.parent_id === folderId).map((p) => `${p.id}:${p.updated_at}:${p.title}:${p.icon}`).join(), [pages, folderId]);
  const typed = useRef(query);
  // Typing waits a moment; everything else loads at once. What was loaded
  // further down stays loaded after a change.
  const loadShown = useCallback(
    async (signal: AbortSignal) => {
      const waits = typed.current !== query;
      typed.current = query;
      if (waits) await new Promise((done) => setTimeout(done, 250));
      signal.throwIfAborted();
      await load(0, Math.min(500, Math.max(WINDOW, shown.current ?? 0)), signal);
    },
    [load, query, shown],
  );
  useAbortableTask(loadShown, { reload, revision: `${revision}/${below}`, onError: reportError });
  // Uploads and moves made in this window, a file renamed elsewhere in it.
  useWindowListener(FOLDER_CHANGED_EVENT, (e: CustomEventInit<string[]>) => {
    const ids = e.detail ?? [];
    if (ids.includes(folderId) || pages.some((p) => p.parent_id === folderId && ids.includes(p.id))) setReload((n) => n + 1);
  });
  useWindowListener(FILE_RENAMED_EVENT, (e: CustomEventInit<FileRenamed>) => {
    const file = e.detail;
    if (!file) return;
    setListing((l) => l && { ...l, files: l.files.map((f) => (f.id === file.id ? { ...f, name: file.name } : f)) });
  });
  useWindowListener(FILE_REPLACED_EVENT, () => setReload((n) => n + 1));
  // Asked for in the share dialog (#1661).
  useWindowListener(COLLECT_EVENT, (e: CustomEventInit<string>) => {
    if (e.detail === folderId) setCollecting(true);
  });
  const publishing = moduleShownIn(useHiddenModules(), "publishing");
  // Files that are gone are no longer selected.
  const [selectedOf, setSelectedOf] = useState(files);
  if (selectedOf !== files) {
    setSelectedOf(files);
    setSelected((s) => {
      const still = [...s].filter((id) => files.some((f) => f.id === id));
      return still.length === s.size ? s : new Set(still);
    });
  }

  const canEdit = editable && listing?.canEdit !== false;
  // Editing office files (#1664): what the office server opens from here.
  const office = useOfficeOffer(),
    offer = listing?.office ? office : null;
  const officeMode = (file: FolderFile) => officeModeFor(offer, file.name, canEdit);
  const startsOf = useOfficeStarts(offer);
  const newKinds = canEdit ? newOfficeKinds(offer) : [];
  const kindNames = { document: t("Textdokument", "Text document"), sheet: t("Tabelle", "Spreadsheet"), slides: t("Präsentation", "Presentation") } satisfies Record<OfficeKind, string>;
  async function createOffice(kind: OfficeKind) {
    const first = { document: t("Neues Textdokument", "New text document"), sheet: t("Neue Tabelle", "New spreadsheet"), slides: t("Neue Präsentation", "New presentation") }[kind];
    // Empty unless something else is chosen in the same dialog.
    const list = startsOf(kind);
    let start: OfficeStart | null = null;
    const choices = list.length ? { label: t("Beginnen mit", "Start with"), list: list.map(({ id, name }) => ({ name, value: id ? name : first })), onChoose: (i: number) => { start = list[i].id; } } : undefined;
    const name = await promptText(t("Wie soll die Datei heißen?", "What should the file be called?"), { value: first, choices, confirm: t("Erstellen", "Create"), maxLength: 150, suffix: `.${newOfficeExtension(offer!.newFormat, kind)}` });
    if (!name) return;
    try {
      const made = await newOfficeFile({ pageId: folderId }, kind, name, start);
      setReload((n) => n + 1);
      // Opened at once where the browser still lets this click open a tab.
      if (!openOfficePage(made.id)) showToast({ text: t(`„${made.name}“ erstellt.`, `“${made.name}” created.`), tone: "info", action: { label: t("Bearbeiten", "Edit"), run: () => { openOfficePage(made.id); } } });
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
    if (wanted.length > 1) {
      downloadZip(folderZipUrl(folderId, wanted.map((f) => f.id)), t).catch(reportError);
      return;
    }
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
            ? [{ icon: officeMode(file) === "edit" ? <NotePencil /> : <Eye />, label: officeMode(file) === "edit" ? t("Bearbeiten", "Edit") : t("Im Office-Editor ansehen", "View in the office editor"), run: () => { openOfficePage(file.id); } }]
            : []),
          ...(file.kind === "pdf" ? [{ icon: <SidebarSimple />, label: t("Im Seitenfenster öffnen", "Open in side panel"), run: () => openPdfPanel(file.url, file.name) }] : []),
        ];
    items.push({ icon: <DownloadSimple />, label: many ? t(`${many.length} Dateien als ZIP herunterladen`, `Download ${many.length} files as ZIP`) : t("Herunterladen", "Download"), disabled: them.length > FILES_BULK_MAX, run: () => download(them) });
    if (!many)
      items.push(
        { icon: <LinkSimple />, label: t("Link kopieren", "Copy link"), run: () => { copyLink(file).catch(reportError); } },
        ...(renderTarget ? [{ icon: <ArrowSquareIn />, label: t("In Seite einfügen …", "Insert into page …"), run: () => setInsert(file) }] : []),
        ...(canEdit
          ? [
              { icon: <PencilSimple />, label: t("Umbenennen", "Rename"), run: () => setRenaming(file.id) },
              { icon: <UploadSimple />, label: t("Neue Version hochladen …", "Upload new version …"), run: () => uploadFileVersion(file) },
              { icon: <ClockCounterClockwise />, label: t("Versionen …", "Versions …"), run: () => openFileVersions(file) },
              // Sent through a link (#1661), with an address.
              ...(file.sentBy?.email
                ? [{ icon: <EnvelopeSimple />, label: t(`E-Mail an ${file.sentBy.email}`, `E-mail ${file.sentBy.email}`), run: () => { location.href = `mailto:${encodeURIComponent(file.sentBy!.email)}`; } }]
                : []),
            ]
          : []),
      );
    if (canEdit) items.push({ icon: <FolderSimple />, label: t("Verschieben …", "Move …"), run: () => setTarget({ mode: "move", files: them }) });
    items.push({ icon: <CopySimple />, label: t("In Ordner kopieren …", "Copy to folder …"), run: () => setTarget({ mode: "copy", files: them }) });
    if (canEdit) items.push("separator", { icon: <Trash />, label: t("In den Papierkorb", "Move to trash"), danger: true, disabled: busy, run: () => { trash(them).catch(reportError); } });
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
      if (!e.currentTarget.contains(nodeOf(e.relatedTarget))) setOver((o) => (o === id ? null : o));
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
        resolveDropped(taken)
          .then(({ files: dropped, errors }) => {
            for (const problem of errors) reportError(problem);
            if (dropped.length) uploadToFolder({ folderId: id, spaceId: page.space_id, files: dropped });
          })
          .catch(reportError);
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
    const on = elementOf(e.target);
    if (!on || on.closest(".file-name-field")) return;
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
      trash(selected.has(file.id) ? chosen : [file]).catch(reportError);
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
      className={folderEntry(view, { over: over === p.id })}
      data-folder-entry=""
      {...(p.kind === "folder" ? dropHandlers(p.id) : {})}
    >
      <a
        className={cn(folderLink(view), "folder-page-link")}
        href={`#page=${p.id}`}
        onClick={(e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onOpenPage(p.id);
        }}
      >
        <span className={cn(folderPicture(view), "folder-picture")} aria-hidden="true">
          <PageIcon name={shownPageIcon(p.icon, p.kind)} size={view === "tiles" ? 36 : 20} />
        </span>
        <span className={folderName(view)}>{p.title || untitled}</span>
      </a>
      <span className={folderMeta(view, { page: true })}>
        {p.kind === "folder" && <span className={META_TEXT}>{p.files === 1 ? t("1 Datei", "1 file") : t(`${p.files ?? 0} Dateien`, `${p.files ?? 0} files`)}</span>}
      </span>
    </li>
  );
  const fileEntry = (file: FolderFile) => (
    <li
      key={file.id}
      className={folderEntry(view, { selected: selected.has(file.id) })}
      data-folder-entry=""
      data-file-id={file.id}
      data-own-menu=""
      draggable={drags && canEdit && renaming !== file.id}
      onDragStart={(e) => dragStart(e, file)}
      {...menuHandlers(file)}
    >
      <label className={folderSelect(view, selected.size > 0)}>
        <input
          type="checkbox"
          className="m-0 size-4"
          checked={selected.has(file.id)}
          aria-label={t(`${file.name} auswählen`, `Select ${file.name}`)}
          onChange={({ nativeEvent }) => toggle(file.id, "shiftKey" in nativeEvent && nativeEvent.shiftKey === true)}
        />
      </label>
      {renaming === file.id ? (
        <span className={cn(folderLink(view), "folder-file-link")}>
          <span className={cn(folderPicture(view, selected.has(file.id)), "folder-picture")} aria-hidden="true">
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
          className={cn(folderLink(view), "folder-file-link")}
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
          <span className={cn(folderPicture(view, selected.has(file.id)), "folder-picture")} aria-hidden="true">
            <FileThumb file={file} size={view === "tiles" ? 36 : 20} compact={view === "list"} />
          </span>
          <span className={folderName(view)}>{file.name}</span>
        </a>
      )}
      <span className={folderMeta(view)}>
        <span className={folderSize(view)}>{sizeText(file.size)}</span>
        <span className={cn(META_TEXT, "folder-date")}>{day(file.createdAt)}</span>
        {file.sentBy ? (
          <span className={folderPerson(view)} title={[t("Über einen Link geschickt", "Sent through a link"), file.sentBy.email].filter(Boolean).join(" · ")}>
            {file.sentBy.name || t("Über einen Link", "Through a link")}
          </span>
        ) : (
          <span className={folderPerson(view)}>{file.createdBy?.name}</span>
        )}
      </span>
      <IconButton
        size="sm"
        className={folderAction(view, menu?.item.id === file.id)}
        aria-haspopup="menu"
        label={t(`Aktionen für ${file.name}`, `Actions for ${file.name}`)}
        icon={<DotsThree weight="bold" aria-hidden />}
        active={menu?.item.id === file.id}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setMenu({ x: box.right - 8, y: box.bottom, item: file, element: e.currentTarget.closest("li")! });
        }}
      />
    </li>
  );

  return (
    <section className={cn(FOLDER, over === folderId && FOLDER_OVER)} aria-label={t("Inhalt des Ordners", "Folder content")} {...dropHandlers(folderId)}>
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
      <div className={TOOLBAR}>
        {(canEdit || (listing && !empty)) && (
          <div className={ACTIONS}>
            {canEdit && (
              <Button variant="primary" size="sm" icon={<UploadSimple aria-hidden />} onClick={pick}>
                {t("Hochladen", "Upload")}
              </Button>
            )}
            {canEdit && picksFolders && (
              <Button variant="ghost" size="sm" icon={<TreeStructure aria-hidden />} onClick={() => treeInput.current?.click()}>
                {t("Ordner hochladen …", "Upload folder …")}
              </Button>
            )}
            {newKinds.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                icon={<FilePlus aria-hidden />}
                aria-haspopup="menu"
                aria-expanded={!!newMenu}
                onClick={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  setNewMenu({ x: box.left, y: box.bottom + 4 });
                }}
              >
                {t("Neue Office-Datei", "New office file")}
                <CaretDown size={12} className="ms-1" aria-hidden="true" />
              </Button>
            )}
            {canEdit && onAddFolder && (
              <Button variant="ghost" size="sm" icon={<FolderSimplePlus aria-hidden />} onClick={onAddFolder}>
                {t("Neuer Unterordner", "New subfolder")}
              </Button>
            )}
            {/* Not last: alone in a second row it looks lost. */}
            {listing && !empty && (
              <IconButton size="sm" icon={<FileZip aria-hidden />} label={t("Ordner als ZIP herunterladen", "Download folder as ZIP")} onClick={() => { downloadZip(folderZipUrl(folderId), t).catch(reportError); }} />
            )}
            {canEdit && publishing && (
              <Button variant="ghost" size="sm" icon={<TrayArrowDown aria-hidden />} onClick={() => setCollecting(true)}>
                {t("Dateien sammeln …", "Collect files …")}
              </Button>
            )}
          </div>
        )}
        <input type="search" className={SEARCH} aria-label={t("Im Ordner suchen", "Search in folder")} placeholder={t("Im Ordner suchen …", "Search in folder …")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className={FILTERS}>
          <Select className={FILTER} aria-label={t("Art der Dateien", "Kind of files")} value={kind} onChange={(e) => setKind(KINDS.find(([id]) => id === e.target.value)?.[0] ?? "all")}>
            {KINDS.map(([id, de, en]) => (
              <option key={id} value={id}>
                {t(de, en)}
              </option>
            ))}
          </Select>
          {((listing?.people.length ?? 0) + (listing?.sent ? 1 : 0) > 1 || person) && (
            <Select className={FILTER} aria-label={t("Hochgeladen von", "Uploaded by")} value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">{t("Alle Personen", "All people")}</option>
              {(listing?.sent || person === "sent") && <option value="sent">{t("Über einen Link geschickt", "Sent through a link")}</option>}
              {listing?.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
          <Select className={FILTER} aria-label={t("Sortieren nach", "Sort by")} value={sort} onChange={(e) => setLook({ sort: SORTS.find(([id]) => id === e.target.value)?.[0] ?? sort })}>
            {SORTS.map(([id, de, en]) => (
              <option key={id} value={id}>
                {t(de, en)}
              </option>
            ))}
          </Select>
          <button
            type="button"
            className="ui-icon-button ui-size-sm"
            aria-label={dir === "asc" ? t("Aufsteigend sortiert – umkehren", "Sorted ascending – reverse") : t("Absteigend sortiert – umkehren", "Sorted descending – reverse")}
            title={dir === "asc" ? t("Aufsteigend", "Ascending") : t("Absteigend", "Descending")}
            onClick={() => setLook({ dir: dir === "asc" ? "desc" : "asc" })}
          >
            {dir === "asc" ? <SortAscending aria-hidden /> : <SortDescending aria-hidden />}
          </button>
          <div className="segmented ms-1" role="group" aria-label={t("Darstellung", "Layout")}>
            <button type="button" className={LOOK_BUTTON} aria-pressed={view === "list"} aria-label={t("Liste", "List")} title={t("Liste", "List")} onClick={() => setLook({ view: "list" })}>
              <ListBullets size={16} />
            </button>
            <button type="button" className={LOOK_BUTTON} aria-pressed={view === "tiles"} aria-label={t("Kacheln", "Tiles")} title={t("Kacheln", "Tiles")} onClick={() => setLook({ view: "tiles" })}>
              <SquaresFour size={16} />
            </button>
          </div>
        </div>
      </div>
      {listing?.blocked === "off" && <p className={NOTE}>{t("Ordner sind hier ausgeschaltet. Der Inhalt bleibt lesbar.", "Folders are switched off here. The content stays readable.")}</p>}
      {selected.size > 0 && (
        <div className={SELECTION_BAR} role="toolbar" aria-label={t("Dateiauswahl", "File selection")}>
          <span role="status" className="me-auto px-1 font-semibold">
            {selected.size} {t("ausgewählt", "selected")}
          </span>
          {selected.size < files.length && (
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set(files.map((f) => f.id)))}>
              {t("Alle auswählen", "Select all")}
            </Button>
          )}
          {canEdit && (
            <Button variant="ghost" size="sm" disabled={busy || selected.size > FILES_BULK_MAX} onClick={() => setTarget({ mode: "move", files: chosen })}>
              {t("Verschieben …", "Move …")}
            </Button>
          )}
          <Button variant="ghost" size="sm" disabled={busy || selected.size > FILES_BULK_MAX} onClick={() => setTarget({ mode: "copy", files: chosen })}>
            {t("Kopieren …", "Copy …")}
          </Button>
          <Button variant="ghost" size="sm" disabled={selected.size > FILES_BULK_MAX} onClick={() => download(chosen)}>
            {selected.size > 1 ? t("Als ZIP herunterladen", "Download as ZIP") : t("Herunterladen", "Download")}
          </Button>
          {canEdit && (
            <Button variant="ghost" size="sm" className="text-danger" disabled={busy || selected.size > FILES_BULK_MAX} onClick={() => { trash(chosen).catch(reportError); }}>
              {t("In den Papierkorb", "Move to trash")}
            </Button>
          )}
          {selected.size > FILES_BULK_MAX && <span className="px-1 text-sm text-muted-foreground">{t(`Höchstens ${FILES_BULK_MAX} Dateien auf einmal.`, `At most ${FILES_BULK_MAX} files at a time.`)}</span>}
          <IconButton size="sm" icon={<X aria-hidden />} label={t("Auswahl aufheben", "Clear selection")} onClick={() => setSelected(new Set())} />
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}{" "}
          <Button size="sm" onClick={() => setReload((n) => n + 1)}>
            {t("Erneut versuchen", "Retry")}
          </Button>
        </p>
      )}
      {!listing && !error && <ListSkeleton rows={6} />}
      {listing && !empty && (
        <ul ref={list} className={cn(folderList(view), view === "tiles" && "as-tiles")} aria-label={t("Unterordner, Seiten und Dateien", "Subfolders, pages and files")} aria-busy={loading || undefined} {...{ [FILE_IMAGES_ATTRIBUTE]: images }} onKeyDown={keys}>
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
        <p className={TOTAL} role="status">
          {listing.total === 1 ? t(`1 Datei · ${sizeText(listing.bytes)}`, `1 file · ${sizeText(listing.bytes)}`) : t(`${listing.total} Dateien · ${sizeText(listing.bytes)}`, `${listing.total} files · ${sizeText(listing.bytes)}`)}
        </p>
      )}
      {listing && files.length < listing.total && (
        <Button className="justify-self-start" disabled={loading} onClick={() => { load(files.length, WINDOW).catch(reportError); }}>
          {t("Weitere laden", "Load more")}
        </Button>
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
      {insert &&
        renderTarget?.({
          mode: "page",
          file: insert,
          workspaceId: page.workspace_id,
          onClose: () => setInsert(null),
          onDone: (text, pageId) => {
            setInsert(null);
            showToast({ text, tone: "info", action: { label: t("Öffnen", "Open"), run: () => onOpenPage(pageId) } });
          },
        })}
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
          items={newKinds.map((kind) => ({ icon: NEW_ICONS[kind], label: kindNames[kind], run: () => { createOffice(kind).catch(reportError); } }))}
          onClose={() => setNewMenu(null)}
        />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} label={selected.size > 1 && selected.has(menu.item.id) ? t(`${selected.size} Dateien`, `${selected.size} files`) : menu.item.name} items={menuItems(menu.item, menu.element)} onClose={() => setMenu(null)} />}
    </section>
  );
}
