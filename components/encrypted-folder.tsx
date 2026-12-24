"use client";
// The page of a folder in an end-to-end encrypted space (#1662,
// lib/e2ee-folders.ts): what components/folder-view.tsx shows of other
// folders, worked out on this device – names, order, search and pictures
// from the decrypted list, previews from decrypted content. Shown by
// components/e2ee.tsx once the space is unlocked. Links to collect files, the
// network drive and office editing need a server that reads the files: not
// here, and the page says so.
import "@/app/folder.css";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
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
import { useLocale, useT } from "./i18n";
import { api, PageIcon, reportError } from "./ui";
import { Button, EmptyState } from "./ui-kit";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { promptText } from "./confirm-dialog";
import { SecretPreview, SecretVersionsDialog, type Preview } from "./encrypted-folder-dialogs";
import { loadPictures, loadSecretFolder, pictureOf, readSecretFile, renameSecretFile, saveBlob, uploadSecretVersion, zipSecretFolder, type SecretListing } from "./encrypted-files";
import { FileThumb } from "./file-thumb";
import { acceptedFor } from "./file-versions";
import { FOLDER_PICKER } from "./folder-tree-uploads";
import { FolderDrop, FolderTargetDialog } from "./folder-target-dialog";
import { useItemMenu } from "./item-menu";
import { Select } from "./select";
import { ListSkeleton } from "./skeleton";
import { showUndo } from "./toast";
import { FILES_BULK_MAX } from "@/lib/bulk-limits";
import { hasFolders, resolveDropped, takeDropped } from "@/lib/dropped-files";
import { arrangeFiles, drawable, readableText, TEXT_PREVIEW_MAX, type SecretFile } from "@/lib/encrypted-folder";
import { carriesFiles } from "@/lib/file-page-uploads";
import { FILE_NAME_MAX, fileNameProblemText, renamedFileName, splitFileName } from "@/lib/file-rename";
import { canPickFolders, draggedFiles, FOLDER_CHANGED_EVENT, FOLDER_FILES_TYPE, FOLDER_LOOK_KEY, parseFolderLook, selectRange, uploadToFolder, type DraggedFiles, type FolderLook } from "@/lib/folder-client";
import { shownPageIcon } from "@/lib/page-link-icons";
import { serverMessage } from "@/lib/server-message";
import { sizeText } from "@/lib/size-text";
import type { MediaKind } from "@/lib/media-library";
import type { Page } from "@/lib/types";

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
    treeInput = useRef<HTMLInputElement>(null),
    versionInput = useRef<HTMLInputElement>(null);
  const versionOf = useRef<SecretFile | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const last = useRef<string | null>(null);
  const { sort, dir, view } = look;

  useEffect(() => {
    const controller = new AbortController();
    loadSecretFolder(folderId, spaceId, controller.signal)
      .then((found) => {
        if (controller.signal.aborted) return;
        setListing(found);
        setError("");
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(e instanceof TypeError ? t("Der Ordner lässt sich gerade nicht laden. Prüfe deine Verbindung.", "The folder can't be loaded right now. Check your connection.") : serverMessage((e as Error).message));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t only for the message
  }, [folderId, spaceId, reload, revision]);
  useEffect(() => {
    // Several files arriving at once load the list once.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = (e: Event) => {
      if (!(e as CustomEvent<string[]>).detail.includes(folderId)) return;
      clearTimeout(timer);
      timer = setTimeout(() => setReload((n) => n + 1), 150);
    };
    window.addEventListener(FOLDER_CHANGED_EVENT, changed);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(FOLDER_CHANGED_EVENT, changed);
    };
  }, [folderId]);

  const all = useMemo(() => listing?.files ?? [], [listing]);
  const arranged = useMemo(() => arrangeFiles(all, { sort, dir, kind, person, query }, locale), [all, sort, dir, kind, person, query, locale]);
  const files = useMemo(() => arranged.slice(0, limit), [arranged, limit]);
  const people = useMemo(() => [...new Map(all.flatMap((f) => (f.createdBy ? [[f.createdBy.id, f.createdBy.name] as const] : []))).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const below = useMemo(
    () =>
      pages
        .filter((p) => p.parent_id === folderId && (!query || p.title.toLowerCase().includes(query.trim().toLowerCase())) && kind === "all" && !person)
        .sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.title.localeCompare(b.title, locale, { numeric: true })),
    [pages, folderId, query, kind, person, locale],
  );
  const filter = `${folderId}/${sort}/${dir}/${kind}/${person}/${query}`;
  useEffect(() => {
    setSelected((s) => (s.size ? new Set() : s));
    setLimit(SHOWN);
  }, [filter]);
  // Files that are gone are no longer selected.
  useEffect(() => {
    setSelected((s) => {
      const still = [...s].filter((id) => files.some((f) => f.id === id));
      return still.length === s.size ? s : new Set(still);
    });
  }, [files]);
  useEffect(() => {
    if (view !== "tiles") return;
    const controller = new AbortController();
    void loadPictures(folderId, spaceId, files, controller.signal, () => setPictures((n) => n + 1)).catch(() => {});
    return () => controller.abort();
  }, [view, files, folderId, spaceId]);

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
        const { loadPdfFile, openPdf, primePdf } = await import("./pdf-viewer");
        const url = URL.createObjectURL(blob("application/pdf"));
        primePdf(url, await loadPdfFile(blob("application/pdf")));
        openPdf(url, file.name);
      } else if (drawable(file.mime)) setPreview({ kind: "image", name: file.name, url: URL.createObjectURL(blob(file.mime)) });
      else if (file.kind === "video" || file.kind === "audio") setPreview({ kind: file.kind, name: file.name, url: URL.createObjectURL(blob(file.mime)) });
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
    versionOf.current = file;
    if (!versionInput.current) return;
    versionInput.current.value = "";
    versionInput.current.accept = acceptedFor(file) ?? "";
    versionInput.current.click();
  };
  function menuItems(file: SecretFile): ContextMenuItem[] {
    const many = selected.size > 1 && selected.has(file.id) ? chosen : null;
    const them = many ?? [file];
    const readable = them.every((f) => !f.broken);
    const items: ContextMenuItem[] = many ? [] : [{ icon: <ArrowSquareOut />, label: t("Öffnen", "Open"), disabled: !readable, run: () => void open(file) }];
    items.push({ icon: <DownloadSimple />, label: many ? t(`${many.length} Dateien als ZIP herunterladen`, `Download ${many.length} files as ZIP`) : t("Herunterladen", "Download"), disabled: !readable, run: () => void download(them) });
    if (!many && canEdit)
      items.push(
        { icon: <PencilSimple />, label: t("Umbenennen", "Rename"), disabled: !readable, run: () => void rename(file) },
        { icon: <UploadSimple />, label: t("Neue Version hochladen …", "Upload new version …"), disabled: !readable, run: () => pickVersion(file) },
      );
    if (!many) items.push({ icon: <ClockCounterClockwise />, label: t("Versionen …", "Versions …"), disabled: !readable, run: () => setVersions(file) });
    if (canEdit) items.push({ icon: <FolderSimple />, label: t("Verschieben …", "Move …"), run: () => setTarget({ mode: "move", files: them }) });
    items.push({ icon: <CopySimple />, label: t("In Ordner kopieren …", "Copy to folder …"), disabled: !readable, run: () => setTarget({ mode: "copy", files: them }) });
    if (canEdit) items.push("separator", { icon: <Trash />, label: t("In den Papierkorb", "Move to trash"), danger: true, disabled: busy, run: () => void trash(them) });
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
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === id ? null : o));
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      setOver(null);
      if (!canEdit) return;
      if (carriesFiles(e.dataTransfer.types)) {
        e.preventDefault();
        e.stopPropagation();
        const taken = takeDropped(e.dataTransfer);
        if (hasFolders(taken)) return uploadToFolder({ folderId: id, spaceId, files: [], tree: { dropped: taken } });
        void resolveDropped(taken).then(({ files: dropped, errors }) => {
          for (const problem of errors) reportError(problem);
          if (dropped.length) uploadToFolder({ folderId: id, spaceId, files: dropped });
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

  // As in other folders: arrows, Space, Mod+A, Escape, F2, Delete.
  const keys = (e: KeyboardEvent<HTMLUListElement>) => {
    const on = e.target as HTMLElement;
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
      void rename(file);
    } else if (e.key === "Delete" && file && canEdit && on.matches(".folder-file-link")) {
      e.preventDefault();
      void trash(selected.has(file.id) ? chosen : [file]);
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
    <li key={p.id} className={`folder-entry folder-page${over === p.id ? " is-over" : ""}`} data-folder-entry="" {...(p.kind === "folder" ? dropHandlers(p.id) : {})}>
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
        <span className="folder-name">{p.title || t("Ohne Titel", "Untitled")}</span>
      </a>
      <span className="folder-meta" />
    </li>
  );
  const picture = (file: SecretFile) => {
    const url = view === "tiles" ? pictureOf(file) : undefined;
    // eslint-disable-next-line @next/next/no-img-element
    if (url) return <img src={url} alt="" />;
    // An icon: the address of the file itself holds ciphertext.
    const size = view === "tiles" ? 36 : 20;
    return file.kind === "image" ? <FileImage size={size} /> : <FileThumb file={{ name: file.name, url: "", kind: file.kind }} size={size} compact />;
  };
  const fileEntry = (file: SecretFile) => (
    <li
      key={file.id}
      className={`folder-entry folder-file${selected.has(file.id) ? " is-selected" : ""}`}
      data-folder-entry=""
      data-file-id={file.id}
      data-own-menu=""
      aria-busy={opening === file.id || undefined}
      draggable={drags && canEdit}
      onDragStart={(e) => dragStart(e, file)}
      {...menuHandlers(file)}
    >
      <label className="folder-select">
        <input type="checkbox" checked={selected.has(file.id)} aria-label={t(`${file.name} auswählen`, `Select ${file.name}`)} onChange={(e) => toggle(file.id, !!(e.nativeEvent as unknown as { shiftKey?: boolean }).shiftKey)} />
      </label>
      <button
        type="button"
        className="folder-file-link"
        title={file.name}
        aria-disabled={file.broken || undefined}
        onClick={(e) => {
          if (e.shiftKey || e.metaKey || e.ctrlKey) return toggle(file.id, e.shiftKey);
          if (!file.broken) void open(file);
        }}
      >
        <span className="folder-picture" aria-hidden="true">
          {picture(file)}
        </span>
        <span className="folder-name">{file.name}</span>
      </button>
      <span className="folder-meta">
        <span className="folder-size">{sizeText(file.size)}</span>
        <span className="folder-date">{day(file.createdAt)}</span>
        <span className="folder-person">{file.createdBy?.name}</span>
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
    <section className={`folder-view${over === folderId ? " is-over" : ""}`} aria-label={t("Inhalt des Ordners", "Folder content")} data-encrypted="" {...dropHandlers(folderId)}>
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
        ref={versionInput}
        type="file"
        hidden
        data-testid="encrypted-version-input"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked && versionOf.current) uploadSecretVersion(spaceId, folderId, versionOf.current, picked);
          versionOf.current = null;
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
      <div className="folder-toolbar">
        {(canEdit || (listing && !nothing)) && (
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
            {canEdit && onAddFolder && (
              <button type="button" className="button compact" onClick={onAddFolder}>
                <FolderSimplePlus size={15} aria-hidden="true" />
                {t("Neuer Unterordner", "New subfolder")}
              </button>
            )}
            {listing && !nothing && (
              <button type="button" className="icon-button" aria-label={t("Ordner als ZIP herunterladen", "Download folder as ZIP")} title={t("Ordner als ZIP herunterladen", "Download folder as ZIP")} onClick={() => zipSecretFolder({ folderId, spaceId, title: page.title, pages })}>
                <FileZip size={17} />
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
          {(people.length > 1 || person) && (
            <Select aria-label={t("Hochgeladen von", "Uploaded by")} value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">{t("Alle Personen", "All people")}</option>
              {people.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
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
          <button type="button" className="text-button" onClick={() => void download(chosen)}>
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
        <ul ref={list} className={`folder-list as-${view}`} aria-label={t("Unterordner, Seiten und Dateien", "Subfolders, pages and files")} onKeyDown={keys}>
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
        <p className="muted folder-total" role="status">
          {all.length === 1 ? t(`1 Datei · ${sizeText(bytes)}`, `1 file · ${sizeText(bytes)}`) : t(`${all.length} Dateien · ${sizeText(bytes)}`, `${all.length} files · ${sizeText(bytes)}`)}
          {listing && listing.total > all.length && ` · ${t(`Angezeigt werden die neuesten ${all.length} von ${listing.total}.`, `The newest ${all.length} of ${listing.total} are shown.`)}`}
        </p>
      )}
      {files.length < arranged.length && (
        <button type="button" className="button" onClick={() => setLimit((n) => n + SHOWN)}>
          {t("Weitere laden", "Load more")}
        </button>
      )}
      {listing && (
        <p className="muted folder-note folder-secret">
          <LockKey size={15} aria-hidden="true" />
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
