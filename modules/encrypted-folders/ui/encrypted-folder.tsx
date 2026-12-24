"use client";
// The page of a folder in an end-to-end encrypted space (#1662,
// modules/encrypted-folders/e2ee-folders.ts): what modules/folders/ui/folder-view.tsx shows of other
// folders, worked out on this device – names, order, search and pictures
// from the decrypted list, previews from decrypted content. Shown by
// modules/auth/ui/e2ee.tsx once the space is unlocked. Links to collect files, the
// network drive and office editing need a server that reads the files: not
// here, and the page says so.
import { useCallback, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import {
  ArrowSquareOut,
  ClockCounterClockwise,
  CopySimple,
  DotsThree,
  DownloadSimple,
  FileImage,
  FileZip,
  FolderSimple,
  FolderSimplePlus,
  ListBullets,
  LockKey,
  PencilSimple,
  SortAscending,
  SortDescending,
  SquaresFour,
  Trash,
  TreeStructure,
  UploadSimple,
  X,
} from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api, PageIcon, reportError } from "@/modules/ui/ui/ui";
import { Button, EmptyState, IconButton } from "@/modules/ui/ui/ui-kit";
import { useTimeout, useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { elementOf, nodeOf } from "@/modules/ui/dom-target";
import { cn } from "@/modules/ui/cn";
import { ContextMenu } from "@/modules/ui/ui/context-menu";
import type { ContextMenuItem } from "@/modules/ui/ui/context-menu-item";
import { promptText } from "@/modules/ui/ui/confirm-dialog";
import { SecretPreview, SecretVersionsDialog, type Preview } from "./encrypted-folder-dialogs";
import { loadPictures, loadSecretFolder, pictureOf, readSecretFile, renameSecretFile, saveBlob, uploadSecretVersion, zipSecretFolder, type SecretListing } from "./encrypted-files";
import { FileThumb } from "@/modules/files/ui/file-thumb";
import { acceptedFor } from "@/modules/file-versions/ui/file-versions";
import { FOLDER_PICKER } from "@/modules/folders/ui/folder-tree-uploads";
import { FolderDrop, FolderTargetDialog } from "@/modules/folders/ui/folder-target-dialog";
import { ACTIONS, FILTER, FILTERS, FOLDER, FOLDER_OVER, folderAction, folderEntry, folderLink, folderList, folderMeta, folderName, folderPerson, folderPicture, folderSelect, folderSize, LOOK_BUTTON, META_TEXT, NOTE, SEARCH, SELECTION_BAR, TOOLBAR, TOTAL } from "@/modules/folders/ui/folder-styles";
import { useItemMenu } from "@/modules/ui/ui/item-menu";
import { Select } from "@/modules/ui/ui/select";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { showUndo } from "@/modules/ui/ui/toast";
import { FILES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { hasFolders, resolveDropped, takeDropped } from "@/modules/files/dropped-files";
import { arrangeFiles, drawable, readableText, TEXT_PREVIEW_MAX, type SecretFile } from "@/modules/encrypted-folders/encrypted-folder";
import { carriesFiles } from "@/modules/files/file-page-uploads";
import { FILE_NAME_MAX, fileNameProblemText, renamedFileName, splitFileName } from "@/modules/files/file-rename";
import { canPickFolders, draggedFiles, FOLDER_CHANGED_EVENT, FOLDER_FILES_TYPE, FOLDER_LOOK_KEY, parseFolderLook, selectRange, uploadToFolder, type DraggedFiles, type FolderLook } from "@/modules/folders/folder-client";
import { shownPageIcon } from "@/modules/shared/page-kind-icon";
import { serverMessage } from "@/modules/i18n/server-message";
import { sizeText } from "@/modules/shared/size-text";
import type { MediaKind } from "@/modules/files/media-library";
import type { Page } from "@/modules/shared/types";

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
const SHOWN = 200;

function chooseFile(input: HTMLInputElement, accept: string) {
  input.value = "";
  input.accept = accept;
  input.click();
}

export type EncryptedFolderProps = {
  page: Pick<Page, "id" | "space_id" | "workspace_id" | "title">;
  editable: boolean;
  revision: string;
  spaces: Parameters<typeof FolderTargetDialog>[0]["spaces"];
  // Their titles decrypted.
  pages: Page[];
  onOpenPage: (id: string) => void;
  onAddFolder?: () => void;
};

export default function EncryptedFolder({ page, editable, revision, spaces, pages, onOpenPage, onAddFolder }: EncryptedFolderProps) {
  const t = useT();
  const locale = useLocale();
  const folderId = page.id,
    spaceId = page.space_id;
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
  const [listing, setListing] = useState<SecretListing | null>(null),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0),
    [kind, setKind] = useState<MediaKind>("all"),
    [person, setPerson] = useState(""),
    [query, setQuery] = useState(""),
    [limit, setLimit] = useState(SHOWN),
    [selected, setSelected] = useState<ReadonlySet<string>>(new Set()),
    [busy, setBusy] = useState(false),
    [opening, setOpening] = useState<string | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [versions, setVersions] = useState<SecretFile | null>(null),
    [target, setTarget] = useState<{ mode: "move" | "copy"; files: SecretFile[] } | null>(null),
    [drop, setDrop] = useState<{ files: DraggedFiles; targetId: string } | null>(null),
    [over, setOver] = useState<string | null>(null),
    [, setPictures] = useState(0);
  // With a finger a long press opens the menu instead of starting a drag.
  const [drags] = useState(() => matchMedia("(pointer: fine)").matches);
  const [picksFolders] = useState(canPickFolders);
  const { menu, setMenu, menuHandlers } = useItemMenu<SecretFile>();
  const input = useRef<HTMLInputElement>(null),
    treeInput = useRef<HTMLInputElement>(null);
  const [versionInput, setVersionInput] = useState<HTMLInputElement | null>(null);
  const [versionOf, setVersionOf] = useState<SecretFile | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const last = useRef<string | null>(null);
  const { sort, dir, view } = look;

  const loadListing = useCallback((signal: AbortSignal) => loadSecretFolder(folderId, spaceId, signal), [folderId, spaceId]);
  useAbortableTask(loadListing, {
    reload,
    revision,
    onSuccess: (found) => {
      setListing(found);
      setError("");
    },
    onError: (e) => setError(e instanceof TypeError ? t("Der Ordner lässt sich gerade nicht laden. Prüfe deine Verbindung.", "The folder can't be loaded right now. Check your connection.") : serverMessage(e.message)),
  });
  // Several files arriving at once load the list once.
  const [arrived, setArrived] = useState(false);
  useWindowListener(FOLDER_CHANGED_EVENT, (e: CustomEventInit<string[]>) => {
    if (e.detail?.includes(folderId)) setArrived(true);
  });
  useTimeout(() => {
    setArrived(false);
    setReload((n) => n + 1);
  }, arrived ? 150 : null);

  const all = useMemo(() => listing?.files ?? [], [listing]);
  const arranged = useMemo(() => arrangeFiles(all, { sort, dir, kind, person, query }, locale), [all, sort, dir, kind, person, query, locale]);
  const files = useMemo(() => arranged.slice(0, limit), [arranged, limit]);
  const people = useMemo(() => [...new Map(all.flatMap((f) => (f.createdBy ? [f.createdBy] : [])).map((by) => [by.id, by.name])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const below = useMemo(
    () =>
      pages
        .filter((p) => p.parent_id === folderId && (!query || p.title.toLowerCase().includes(query.trim().toLowerCase())) && kind === "all" && !person)
        .sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.title.localeCompare(b.title, locale, { numeric: true })),
    [pages, folderId, query, kind, person, locale],
  );
  const filter = `${folderId}/${sort}/${dir}/${kind}/${person}/${query}`;
  const [selectedIn, setSelectedIn] = useState(filter);
  if (selectedIn !== filter) {
    setSelectedIn(filter);
    setSelected(new Set());
    setLimit(SHOWN);
  }
  // Files that are gone are no longer selected.
  const [selectedOf, setSelectedOf] = useState(files);
  if (selectedOf !== files) {
    setSelectedOf(files);
    setSelected((s) => {
      const still = [...s].filter((id) => files.some((f) => f.id === id));
      return still.length === s.size ? s : new Set(still);
    });
  }
  const showPictures = useCallback((signal: AbortSignal) => loadPictures(folderId, spaceId, files, signal, () => setPictures((n) => n + 1)), [files, folderId, spaceId]);
  // Without their pictures the files keep their icons.
  useAbortableTask(showPictures, { onError: (e) => console.warn("Pictures of an encrypted folder were not loaded", e) });

  const canEdit = editable && listing?.canEdit !== false;
  const chosen = files.filter((f) => selected.has(f.id));
  const toggle = (id: string, range: boolean) => {
    const from = last.current;
    setSelected((s) => {
      if (range) return selectRange(files.map((f) => f.id), s, from, id);
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    last.current = id;
  };

  // Decrypted here and shown in the viewer of its kind; without one, saved.
  async function open(file: SecretFile) {
    if (opening) return;
    setOpening(file.id);
    try {
      const bytes = await readSecretFile(spaceId, file.id);
      const blob = (type: string) => new Blob([bytes], { type });
      if (file.kind === "pdf") {
        const { loadPdfFile, openPdf, primePdf } = await import("@/modules/ui/ui/pdf-loader");
        const url = URL.createObjectURL(blob("application/pdf"));
        primePdf(url, await loadPdfFile(blob("application/pdf")));
        openPdf(url, file.name);
      } else if (drawable(file.mime)) setPreview({ kind: "image", name: file.name, blob: blob(file.mime) });
      else if (file.kind === "video" || file.kind === "audio") setPreview({ kind: file.kind, name: file.name, blob: blob(file.mime) });
      else if (readableText(file.name, file.mime) && bytes.length <= TEXT_PREVIEW_MAX) setPreview({ kind: "text", name: file.name, text: new TextDecoder().decode(bytes) });
      else saveBlob(blob("application/octet-stream"), file.name);
    } catch (e) {
      reportError(e);
    } finally {
      setOpening(null);
    }
  }
  async function download(wanted: SecretFile[]) {
    if (wanted.length > 1) return zipSecretFolder({ folderId, spaceId, title: page.title, pages, only: wanted });
    try {
      saveBlob(new Blob([await readSecretFile(spaceId, wanted[0].id)], { type: "application/octet-stream" }), wanted[0].name);
    } catch (e) {
      reportError(e);
    }
  }
  async function rename(file: SecretFile) {
    const { base, extension } = splitFileName(file.name);
    const typed = await promptText(t("Wie soll die Datei heißen?", "What should the file be called?"), { value: base, confirm: t("Umbenennen", "Rename"), maxLength: FILE_NAME_MAX, suffix: extension || undefined });
    if (!typed || typed.trim() === base) return;
    const result = renamedFileName(file.name, typed);
    try {
      if ("problem" in result) throw new Error(fileNameProblemText(result.problem, t));
      if (all.some((f) => f.id !== file.id && f.name.toLowerCase() === result.name.toLowerCase())) throw new Error(t("In diesem Ordner gibt es schon eine Datei mit diesem Namen.", "There is already a file with this name in this folder."));
      await renameSecretFile(spaceId, folderId, file, result.name);
      setReload((n) => n + 1);
    } catch (e) {
      reportError(e);
    }
  }
  async function trash(gone: SecretFile[]) {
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
  // Called from a click: the browser opens its file picker only then.
  const pickVersion = (file: SecretFile) => {
    setVersionOf(file);
    if (versionInput) chooseFile(versionInput, acceptedFor(file) ?? "");
  };
  function menuItems(file: SecretFile): ContextMenuItem[] {
    const many = selected.size > 1 && selected.has(file.id) ? chosen : null;
    const them = many ?? [file];
    const readable = them.every((f) => !f.broken);
    const items: ContextMenuItem[] = many ? [] : [{ icon: <ArrowSquareOut />, label: t("Öffnen", "Open"), disabled: !readable, run: () => { open(file).catch(reportError); } }];
    items.push({ icon: <DownloadSimple />, label: many ? t(`${many.length} Dateien als ZIP herunterladen`, `Download ${many.length} files as ZIP`) : t("Herunterladen", "Download"), disabled: !readable, run: () => { download(them).catch(reportError); } });
    if (!many && canEdit)
      items.push(
        { icon: <PencilSimple />, label: t("Umbenennen", "Rename"), disabled: !readable, run: () => { rename(file).catch(reportError); } },
        { icon: <UploadSimple />, label: t("Neue Version hochladen …", "Upload new version …"), disabled: !readable, run: () => pickVersion(file) },
      );
    if (!many) items.push({ icon: <ClockCounterClockwise />, label: t("Versionen …", "Versions …"), disabled: !readable, run: () => setVersions(file) });
    if (canEdit) items.push({ icon: <FolderSimple />, label: t("Verschieben …", "Move …"), run: () => setTarget({ mode: "move", files: them }) });
    items.push({ icon: <CopySimple />, label: t("In Ordner kopieren …", "Copy to folder …"), disabled: !readable, run: () => setTarget({ mode: "copy", files: them }) });
    if (canEdit) items.push("separator", { icon: <Trash />, label: t("In den Papierkorb", "Move to trash"), danger: true, disabled: busy, run: () => { trash(them).catch(reportError); } });
    return items;
  }

  // Files of this folder onto another one; files from the computer onto this
  // folder or one in it. Names never go into what other programs may read.
  const dragStart = (e: DragEvent<HTMLElement>, file: SecretFile) => {
    const them = selected.has(file.id) ? chosen : [file];
    e.dataTransfer.setData(FOLDER_FILES_TYPE, JSON.stringify({ fromId: folderId, files: them.map((f) => ({ id: f.id, name: f.name })) } satisfies DraggedFiles));
    e.dataTransfer.effectAllowed = "copyMove";
  };
  const dropHandlers = (id: string) => ({
    onDragOver: (e: DragEvent<HTMLElement>) => {
      const outside = carriesFiles(e.dataTransfer.types);
      if (!canEdit || (!outside && (id === folderId || !e.dataTransfer.types.includes(FOLDER_FILES_TYPE)))) return;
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
        if (hasFolders(taken)) return uploadToFolder({ folderId: id, spaceId, files: [], tree: { dropped: taken } });
        resolveDropped(taken)
          .then(({ files: dropped, errors }) => {
            for (const problem of errors) reportError(problem);
            if (dropped.length) uploadToFolder({ folderId: id, spaceId, files: dropped });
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

  // As in other folders: arrows, Space, Mod+A, Escape, F2, Delete.
  const keys = (e: KeyboardEvent<HTMLUListElement>) => {
    const on = elementOf(e.target);
    if (!on) return;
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
    } else if (e.key === "F2" && file && canEdit && !file.broken) {
      e.preventDefault();
      rename(file).catch(reportError);
    } else if (e.key === "Delete" && file && canEdit && on.matches(".folder-file-link")) {
      e.preventDefault();
      trash(selected.has(file.id) ? chosen : [file]).catch(reportError);
    }
  };

  const day = (value: string) => new Date(`${value.replace(" ", "T")}Z`).toLocaleDateString(locale);
  const filtered = !!query || kind !== "all" || !!person;
  const empty = !!listing && !files.length && !below.length;
  const nothing = !!listing && !all.length && !below.length;
  const bytes = all.reduce((sum, f) => sum + f.size, 0);
  const pick = () => {
    if (input.current) input.current.value = "";
    input.current?.click();
  };
  const upload = (picked: File[]) => picked.length && uploadToFolder({ folderId, spaceId, files: picked });

  const pageEntry = (p: Page) => (
    <li key={p.id} className={folderEntry(view, { over: over === p.id })} data-folder-entry="" {...(p.kind === "folder" ? dropHandlers(p.id) : {})}>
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
        <span className={folderName(view)}>{p.title || t("Ohne Titel", "Untitled")}</span>
      </a>
      <span className={folderMeta(view, { page: true })} />
    </li>
  );
  const picture = (file: SecretFile) => {
    const url = pictureOf(file);
    if (url) return <img src={url} alt="" />;
    // An icon: the address of the file itself holds ciphertext.
    const size = view === "tiles" ? 36 : 20;
    return file.kind === "image" ? <FileImage size={size} /> : <FileThumb file={{ name: file.name, url: "", kind: file.kind }} size={size} compact />;
  };
  const fileEntry = (file: SecretFile) => (
    <li
      key={file.id}
      className={cn(folderEntry(view, { selected: selected.has(file.id) }), "aria-busy:opacity-60")}
      data-folder-entry=""
      data-file-id={file.id}
      data-own-menu=""
      aria-busy={opening === file.id || undefined}
      draggable={drags && canEdit}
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
      <button
        type="button"
        className={cn(folderLink(view), "folder-file-link cursor-pointer justify-start border-0 bg-transparent p-0 text-start font-inherit")}
        title={file.name}
        aria-disabled={file.broken || undefined}
        onClick={(e) => {
          if (e.shiftKey || e.metaKey || e.ctrlKey) return toggle(file.id, e.shiftKey);
          if (!file.broken) open(file).catch(reportError);
        }}
      >
        <span className={cn(folderPicture(view, selected.has(file.id)), "folder-picture")} aria-hidden="true">
          {picture(file)}
        </span>
        <span className={folderName(view)}>{file.name}</span>
      </button>
      <span className={folderMeta(view)}>
        <span className={folderSize(view)}>{sizeText(file.size)}</span>
        <span className={cn(META_TEXT, "folder-date")}>{day(file.createdAt)}</span>
        <span className={folderPerson(view)}>{file.createdBy?.name}</span>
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
    <section className={cn(FOLDER, over === folderId && FOLDER_OVER)} aria-label={t("Inhalt des Ordners", "Folder content")} data-encrypted="" {...dropHandlers(folderId)}>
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
      <input
        ref={setVersionInput}
        type="file"
        hidden
        data-testid="encrypted-version-input"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked && versionOf) uploadSecretVersion(spaceId, folderId, versionOf, picked);
          setVersionOf(null);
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
            if (picked.length) uploadToFolder({ folderId, spaceId, files: [], tree: { picked } });
            e.target.value = "";
          }}
        />
      )}
      <div className={TOOLBAR}>
        {(canEdit || (listing && !nothing)) && (
          <div className={cn(ACTIONS, "basis-full")}>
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
            {canEdit && onAddFolder && (
              <Button variant="ghost" size="sm" icon={<FolderSimplePlus aria-hidden />} onClick={onAddFolder}>
                {t("Neuer Unterordner", "New subfolder")}
              </Button>
            )}
            {listing && !nothing && (
              <IconButton size="sm" icon={<FileZip aria-hidden />} label={t("Ordner als ZIP herunterladen", "Download folder as ZIP")} onClick={() => zipSecretFolder({ folderId, spaceId, title: page.title, pages })} />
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
          {(people.length > 1 || person) && (
            <Select className={FILTER} aria-label={t("Hochgeladen von", "Uploaded by")} value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">{t("Alle Personen", "All people")}</option>
              {people.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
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
          <Button variant="ghost" size="sm" onClick={() => { download(chosen).catch(reportError); }}>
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
        <ul ref={list} className={cn(folderList(view), view === "tiles" && "as-tiles")} aria-label={t("Unterordner, Seiten und Dateien", "Subfolders, pages and files")} onKeyDown={keys}>
          {below.map(pageEntry)}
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
            text={canEdit ? t("Lade Dateien hoch oder zieh sie hierher, auch ganze Ordner. Sie werden auf diesem Gerät verschlüsselt.", "Upload files or drag them here, whole folders too. They are encrypted on this device.") : t("Hier liegen noch keine Dateien.", "There are no files here yet.")}
            action={canEdit && <Button onClick={pick}>{t("Dateien wählen …", "Choose files …")}</Button>}
          />
        ))}
      {all.length > 0 && (
        <p className={TOTAL} role="status">
          {all.length === 1 ? t(`1 Datei · ${sizeText(bytes)}`, `1 file · ${sizeText(bytes)}`) : t(`${all.length} Dateien · ${sizeText(bytes)}`, `${all.length} files · ${sizeText(bytes)}`)}
          {listing && listing.total > all.length && ` · ${t(`Angezeigt werden die neuesten ${all.length} von ${listing.total}.`, `The newest ${all.length} of ${listing.total} are shown.`)}`}
        </p>
      )}
      {files.length < arranged.length && (
        <Button className="justify-self-start" onClick={() => setLimit((n) => n + SHOWN)}>
          {t("Weitere laden", "Load more")}
        </Button>
      )}
      {listing && (
        <p className={cn(NOTE, "flex gap-2")}>
          <LockKey size={15} className="mt-1 flex-none" aria-hidden="true" />
          <span>
            {t(
              "Dateien, Namen und Vorschaubilder sind Ende-zu-Ende-verschlüsselt. Dateien sammeln, Netzlaufwerk und Office-Bearbeitung gibt es hier deshalb nicht.",
              "Files, names and thumbnails are end-to-end encrypted. That is why collecting files, the network drive and office editing are not available here.",
            )}
          </span>
        </p>
      )}
      {preview && <SecretPreview preview={preview} onClose={() => setPreview(null)} />}
      {versions && <SecretVersionsDialog file={versions} folderId={folderId} spaceId={spaceId} canEdit={canEdit} onUpload={(version) => pickVersion({ ...versions, version })} onClose={() => setVersions(null)} />}
      {target && (
        <FolderTargetDialog
          mode={target.mode}
          files={target.files}
          fromId={folderId}
          workspaceId={page.workspace_id}
          spaces={spaces}
          pages={pages}
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            setSelected(new Set());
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
      {menu && <ContextMenu x={menu.x} y={menu.y} label={selected.size > 1 && selected.has(menu.item.id) ? t(`${selected.size} Dateien`, `${selected.size} files`) : menu.item.name} items={menuItems(menu.item)} onClose={() => setMenu(null)} />}
    </section>
  );
}
