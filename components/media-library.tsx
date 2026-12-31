"use client";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { FILES_BULK_MAX } from "@/lib/bulk-limits";
import { useT } from "./i18n";
import { choiceKeys, tabStop } from "./choice-keys";
import { openPdfPanel } from "./pdf-viewer";
import { FileThumb, fileViewerProps } from "./file-thumb";
import { useItemMenu } from "./item-menu";
import { LoadFailed, SlowLoad } from "./load-state";
import { api, Modal } from "./ui";
import { showUndo } from "./toast";
import { Button, EmptyState } from "./ui-kit";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { sheetAsDatabase } from "./sheet-as-database";
import { MediaDuplicates } from "./media-duplicates";
import { MediaTargetDialog, type MediaTargetMode } from "./media-target-dialog";
import { FolderTargetDialog } from "./folder-target-dialog";
import { onFileReplaced } from "./file-content";
import { openFileVersions, uploadFileVersion } from "./file-versions";
import { FileNameField } from "./file-name-field";
import { useEffect, useRef, useState } from "react";
import {
  ArrowSquareIn,
  ArrowSquareOut,
  ArrowsMerge,
  Database,
  CopySimple,
  FileText,
  FolderSimple,
  Images,
  SidebarSimple,
  LockSimple,
  PencilSimple,
  Rows,
  Trash,
  UploadSimple,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import type { MediaItem, MediaKind, MediaUsage } from "@/lib/media-library";

// i18n-table: 2 – [kind, German, English]
const kinds: [MediaKind, string, string][] = [
  ["all", "Alle", "All"],
  ["image", "Bilder", "Images"],
  ["video", "Videos", "Videos"],
  ["audio", "Audio", "Audio"],
  ["pdf", "PDF", "PDF"],
  // 3D models and 2D drawings (DXF, DWG) alike: the kind is "model".
  ["model", "3D/CAD", "3D/CAD"],
  ["other", "Sonstige", "Other"],
];
const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB`;

type Act = (b: Record<string, unknown>) => Promise<unknown>;

// All files of the pages you can read in this workspace. Files nothing
// refers to any more are marked "Nicht verwendet"; those you may edit can be
// moved to the trash, one, several or all unused at once (#164,
// lib/file-trash.ts). "Duplikate" lists files that are there more than once
// and merges them; a file can become a record of a database or go into a
// page without being copied (#947).
export function MediaLibrary({
  workspaceId,
  act,
  onOpen,
  onOpenTrash,
  onUpload,
  spaces,
  pages,
}: {
  workspaceId: string;
  act: Act;
  // The workspace's spaces and pages, for "Als Eintrag in Datenbank" and
  // "In Seite einfügen" (#947); without them those are not offered.
  spaces?: Parameters<typeof MediaTargetDialog>[0]["spaces"];
  pages?: Parameters<typeof MediaTargetDialog>[0]["pages"];
  onOpen: (pageId: string) => void;
  onOpenTrash: () => void;
  // "Hochladen …" (#569): files as pages of their own in a chosen space.
  onUpload?: () => void;
}) {
  const t = useT();
  const blockedReason = (why: NonNullable<MediaItem["deleteBlocked"]>) =>
    why === "locked"
      ? t("Die Seite ist schreibgeschützt: Hebe den Schreibschutz auf, um die Datei zu löschen.", "The page is read-only: switch that off in the page menu to delete the file.")
      : t("Du kannst diese Seite nur lesen und die Datei deshalb nicht löschen.", "You can only read this page, so you can't delete the file.")
  const [kind, setKind] = useState<MediaKind>("all"),
    [usage, setUsage] = useState<MediaUsage | "duplicates">("all"),
    [duplicates, setDuplicates] = useState(0),
    [target, setTarget] = useState<{ mode: MediaTargetMode; item: MediaItem } | null>(null),
    [folderTarget, setFolderTarget] = useState<{ mode: "move" | "copy"; item: MediaItem } | null>(null),
    [placed, setPlaced] = useState<{ text: string; pageId: string } | null>(null),
    [query, setQuery] = useState(""),
    [items, setItems] = useState<MediaItem[]>([]),
    [total, setTotal] = useState(0),
    [bytes, setBytes] = useState(0),
    [unused, setUnused] = useState(0),
    [unusedDeletable, setUnusedDeletable] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<unknown>(null),
    [selected, setSelected] = useState<Set<string>>(new Set()),
    [confirmUnused, setConfirmUnused] = useState(false),
    [busy, setBusy] = useState(false),
    // The file whose name is a field now (#1138).
    [renaming, setRenaming] = useState<string | null>(null),
    [notice, setNotice] = useState(""),
    [reload, setReload] = useState(0);
  const requested = useRef(0);
  // A file's menu (#796): right click, a long press on touch screens or
  // Shift+F10 / the context menu key.
  const { menu, setMenu, menuHandlers } = useItemMenu<MediaItem>();
  // A file uploaded into a conversation (#951): its message.
  const openChat = (item: MediaItem) => {
    if (!item.chat) return;
    window.location.hash = `chat/${item.chat.channelId}/${item.chat.messageId}`;
  };
  const chatPlace = (item: MediaItem) =>
    item.chat?.kind === "direct"
      ? t("Direktnachricht", "Direct message")
      : item.chat?.general
        ? t("#Allgemein", "#General")
        : item.chat?.name
          ? `#${item.chat.name}`
          : t("Chat", "Chat");
  function menuItems(item: MediaItem, element: HTMLElement): ContextMenuItem[] {
    const items: ContextMenuItem[] = [
      { icon: <ArrowSquareOut />, label: t("Öffnen", "Open"), run: () => element.querySelector<HTMLElement>(".media-thumb")?.click() },
      item.chat
        ? { icon: <FileText />, label: t("Im Chat öffnen", "Open in the chat"), run: () => openChat(item) }
        : item.folder
          ? { icon: <FolderSimple />, label: t(`Ordner „${item.pageTitle}“ öffnen`, `Open folder “${item.pageTitle}”`), run: () => onOpen(item.pageId) }
          : { icon: <FileText />, label: t(`Seite „${item.pageTitle}“ öffnen`, `Open page “${item.pageTitle}”`), run: () => onOpen(item.pageId) },
    ];
    if (item.kind === "pdf") items.push({ icon: <SidebarSimple />, label: t("Im Seitenfenster öffnen", "Open in side panel"), run: () => openPdfPanel(item.url, item.name) });
    if (item.asDatabase) items.push({ icon: <Database />, label: t("Als Datenbank", "As database"), run: () => void sheetAsDatabase(item.url, t) });
    if (spaces && pages && !item.chat)
      items.push(
        { icon: <Rows />, label: t("Als Eintrag in Datenbank …", "As a record in a database …"), run: () => setTarget({ mode: "record", item }) },
        { icon: <ArrowSquareIn />, label: t("In Seite einfügen …", "Insert into page …"), run: () => setTarget({ mode: "page", item }) },
        ...(pages.some((p) => p.kind === "folder")
          ? [
              ...(item.folder && item.canDelete ? [{ icon: <FolderSimple />, label: t("Verschieben …", "Move …"), run: () => setFolderTarget({ mode: "move", item }) }] : []),
              { icon: <CopySimple />, label: t("In Ordner kopieren …", "Copy to folder …"), run: () => setFolderTarget({ mode: "copy", item }) },
            ]
          : []),
      );
    if (item.canRename) items.push({ icon: <PencilSimple />, label: t("Umbenennen", "Rename"), run: () => setRenaming(item.id) });
    if (item.canVersion)
      items.push(
        { icon: <UploadSimple />, label: t("Neue Version hochladen …", "Upload new version …"), run: () => uploadFileVersion(item) },
        { icon: <ClockCounterClockwise />, label: t("Versionen …", "Versions …"), run: () => openFileVersions(item) },
      );
    if (item.canDelete) items.push("separator", { icon: <Trash />, label: t("In den Papierkorb", "Move to trash"), danger: true, disabled: busy, run: () => void trash([item.id]) });
    return items;
  }
  async function load(offset: number, signal?: AbortSignal) {
    const request = ++requested.current;
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ items: MediaItem[]; total: number; bytes: number; unused?: number; unusedDeletable?: number; duplicates?: number }>(
        `/api/media?${new URLSearchParams({
          workspace: workspaceId,
          kind,
          usage: usage === "duplicates" ? "all" : usage,
          // Files uploaded into chat conversations (#951) as well.
          chat: "1",
          q: query,
          offset: String(offset),
        })}`,
        undefined,
        {},
        signal,
      );
      if (request !== requested.current) return;
      setItems((current) =>
        offset ? [...current, ...data.items] : data.items,
      );
      setTotal(data.total);
      setBytes(data.bytes);
      setUnused(data.unused || 0);
      setUnusedDeletable(data.unusedDeletable || 0);
      setDuplicates(data.duplicates || 0);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError(e);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void load(0, controller.signal), 200);
    setSelected(new Set());
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, kind, usage, query, reload]);
  // Files uploaded as pages meanwhile (#569) show up here too.
  useEffect(() => {
    const changed = () => setReload((n) => n + 1);
    window.addEventListener("flowplan:pages-changed", changed);
    // A new version (#1659): its size and picture.
    const stop = onFileReplaced(changed);
    return () => {
      stop();
      window.removeEventListener("flowplan:pages-changed", changed);
    };
  }, []);
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const moved = (count: number) =>
    setNotice(
      count === 1
        ? t("1 Datei in den Papierkorb verschoben.", "1 file moved to the trash.")
        : t(`${count} Dateien in den Papierkorb verschoben.`, `${count} files moved to the trash.`),
    );
  // Picked files go at once and are offered back, as in a folder; all unused
  // ones asked before and are counted at the top (moved).
  async function trash(ids: string[]) {
    if (!ids.length || busy) return;
    setBusy(true);
    try {
      const name = ids.length === 1 && items.find((i) => i.id === ids[0])?.name;
      if (await act({ action: "file.delete", fileIds: ids })) {
        setNotice("");
        setReload((n) => n + 1);
        showUndo(name ? t(`„${name}“ in den Papierkorb verschoben.`, `“${name}” moved to the trash.`) : t(`${ids.length} Dateien in den Papierkorb verschoben.`, `${ids.length} files moved to the trash.`), async () => {
          for (const fileId of ids) if (!(await act({ action: "file.restore", fileId }))) break;
          setReload((n) => n + 1);
        });
      }
    } finally {
      setBusy(false);
    }
  }
  async function trashUnused() {
    setBusy(true);
    try {
      const result = (await act({ action: "files.deleteUnused", workspaceId, kind, query })) as { files?: number } | null;
      if (result) {
        setConfirmUnused(false);
        moved(result.files ?? 0);
        setReload((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  const selectable = items.filter((i) => i.canDelete);
  return (
    <div className="utility-content media-library">
      <div className="utility-title">
        <Images size={30} />
        <h1>{t("Medien", "Media")}</h1>
        <p>
          {t("Bilder, Videos und Dateien aus allen Seiten, die du lesen kannst.", "Images, videos and files from all pages you can read.")}
          {total > 0 &&
            (total === 1
              ? t(` 1 Datei · ${size(bytes)}`, ` 1 file · ${size(bytes)}`)
              : t(` ${total} Dateien · ${size(bytes)}`, ` ${total} files · ${size(bytes)}`))}
        </p>
        {onUpload && (
          <div className="utility-title-actions">
            <button type="button" className="button compact" onClick={onUpload}>
              <UploadSimple size={15} aria-hidden="true" />
              {t("Hochladen …", "Upload …")}
            </button>
          </div>
        )}
      </div>
      <div className="media-filters">
        <div role="radiogroup" aria-label={t("Medientyp", "Media type")} onKeyDown={choiceKeys}>
          {kinds.map(([id, de, en], i) => (
            <button
              key={id}
              role="radio"
              aria-checked={kind === id}
              tabIndex={tabStop(i, kinds.findIndex(([x]) => x === kind))}
              className={`chip${kind === id ? " active" : ""}`}
              onClick={() => setKind(id)}
            >
              {t(de, en)}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label={t("Dateien suchen", "Search files")}
          placeholder={t("Dateiname suchen …", "Search file name …")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="media-usage">
        <div role="radiogroup" aria-label={t("Verwendung", "Usage||whether files are used")} onKeyDown={choiceKeys}>
          <button
            role="radio"
            aria-checked={usage === "all"}
            tabIndex={usage === "all" ? 0 : -1}
            className={`chip${usage === "all" ? " active" : ""}`}
            onClick={() => setUsage("all")}
          >
            {t("Alle Dateien", "All files")}
          </button>
          <button
            role="radio"
            aria-checked={usage === "unused"}
            tabIndex={usage === "unused" ? 0 : -1}
            className={`chip${usage === "unused" ? " active" : ""}`}
            onClick={() => setUsage("unused")}
          >
            {t(`Nicht verwendet (${unused})`, `Not used (${unused})`)}
          </button>
          <button
            role="radio"
            aria-checked={usage === "duplicates"}
            tabIndex={usage === "duplicates" ? 0 : -1}
            className={`chip${usage === "duplicates" ? " active" : ""}`}
            onClick={() => setUsage("duplicates")}
          >
            {t(`Duplikate (${duplicates})`, `Duplicates (${duplicates})`)}
          </button>
        </div>
        {usage === "unused" && unusedDeletable > 0 && (
          <button className="button danger compact" disabled={busy} onClick={() => setConfirmUnused(true)}>
            <Trash />
            {t("Alle unbenutzten löschen", "Delete all unused")}
          </button>
        )}
      </div>
      {duplicates > 0 && usage !== "duplicates" && (
        <p className="media-notice media-duplicate-hint">
          <ArrowsMerge size={15} aria-hidden="true" />
          {duplicates === 1 ? t("1 Duplikat", "1 duplicate") : t(`${duplicates} Duplikate`, `${duplicates} duplicates`)}
          <button className="text-button" onClick={() => setUsage("duplicates")}>
            {t("Anzeigen", "Show")}
          </button>
        </p>
      )}
      {placed && (
        <p className="media-notice" role="status">
          {placed.text}{" "}
          <button className="text-button" onClick={() => onOpen(placed.pageId)}>
            {t("Öffnen", "Open")}
          </button>
        </p>
      )}
      {notice && (
        <p className="media-notice" role="status">
          {notice}{" "}
          <button className="text-button" onClick={onOpenTrash}>
            {t("Papierkorb öffnen", "Open trash")}
          </button>
        </p>
      )}
      {selected.size > 0 && (
        <div className="media-selection-bar" role="toolbar" aria-label={t("Dateiauswahl", "File selection")}>
          <span>{selected.size} {t("ausgewählt", "selected")}</span>
          {selected.size < selectable.length && (
            <button className="text-button" onClick={() => setSelected(new Set(selectable.map((i) => i.id)))}>
              {t("Alle auswählen", "Select all")}
            </button>
          )}
          <button className="text-button danger" disabled={busy || selected.size > FILES_BULK_MAX} onClick={() => void trash([...selected])}>
            {t("In den Papierkorb", "Move to trash")}
          </button>
          {/* All or nothing on the server, up to FILES_BULK_MAX files (#675). */}
          {selected.size > FILES_BULK_MAX && (
            <span className="muted" role="status">
              {t(`Höchstens ${FILES_BULK_MAX} Dateien auf einmal.`, `At most ${FILES_BULK_MAX} files at a time.`)}
            </span>
          )}
          <button className="text-button" onClick={() => setSelected(new Set())}>
            {t("Auswahl aufheben", "Clear selection")}
          </button>
        </div>
      )}
      {error !== null && <LoadFailed size={items.length ? "sm" : undefined} error={error} onRetry={() => setReload((n) => n + 1)} />}
      {loading && !items.length && <SlowLoad onRetry={() => setReload((n) => n + 1)} />}
      {usage === "duplicates" && (
        <MediaDuplicates
          workspaceId={workspaceId}
          kind={kind}
          query={query}
          act={act}
          onOpen={onOpen}
          onMerged={(count) => {
            moved(count);
            setReload((n) => n + 1);
          }}
        />
      )}
      {usage !== "duplicates" && (
        <ul className="media-grid" aria-label={t("Dateien", "Files")}>
          {items.map((item) => (
            <li key={item.id} className={`media-item${selected.has(item.id) ? " is-selected" : ""}`} data-own-menu="" {...menuHandlers(item)}>
              <a
                className="media-thumb"
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t(`${item.name} öffnen`, `Open ${item.name}`)}
                {...fileViewerProps(item)}
              >
                <FileThumb file={item} />
              </a>
              {item.canDelete && (
                <label className="media-select" title={t("Auswählen", "Select")}>
                  <input
                    type="checkbox"
                    checked={selected.has(item.id)}
                    onChange={() => toggle(item.id)}
                    aria-label={t(`${item.name} auswählen`, `Select ${item.name}`)}
                  />
                </label>
              )}
              {item.unused && <span className="media-unused">{t("Nicht verwendet", "Not used")}</span>}
              {renaming === item.id ? (
                <FileNameField
                  fileId={item.id}
                  name={item.name}
                  onDone={(name) => {
                    setRenaming(null);
                    if (name) setItems((current) => current.map((i) => (i.id === item.id ? { ...i, name } : i)));
                  }}
                />
              ) : (
                <span className="media-name" title={item.name}>
                  {item.name}
                </span>
              )}
              <small className="muted">
                {size(item.size)} ·{" "}
                {new Date(
                  item.created_at.replace(" ", "T") + "Z",
                ).toLocaleDateString(LOCALE_TAG)}
              </small>
              <span className="media-actions">
                {item.chat ? (
                  <button className="text-button media-page" onClick={() => openChat(item)} title={t("Im Chat öffnen", "Open in the chat")}>
                    {chatPlace(item)}
                  </button>
                ) : (
                  <button
                    className="text-button media-page"
                    onClick={() => onOpen(item.pageId)}
                    title={
                      item.folder
                        ? t(`Ordner „${item.pageTitle}“ öffnen`, `Open folder “${item.pageTitle}”`)
                        : t(`Seite „${item.pageTitle}“ öffnen`, `Open page “${item.pageTitle}”`)
                    }
                  >
                    {item.folder && (
                      <>
                        <FolderSimple size={13} aria-hidden="true" /> <span className="sr-only">{t("Ordner:", "Folder:")} </span>
                      </>
                    )}
                    {item.pageTitle}
                  </button>
                )}
                {item.kind === "pdf" && (
                  <button
                    type="button"
                    className="icon-button media-side-panel"
                    onClick={() => openPdfPanel(item.url, item.name)}
                    title={t("Im Seitenfenster öffnen", "Open in side panel")}
                    aria-label={t(`${item.name} im Seitenfenster öffnen`, `Open ${item.name} in the side panel`)}
                  >
                    <SidebarSimple size={15} />
                  </button>
                )}
                {item.canRename && (
                  <button
                    type="button"
                    className="icon-button media-rename"
                    onClick={() => setRenaming(item.id)}
                    title={t("Umbenennen", "Rename")}
                    aria-label={t(`${item.name} umbenennen`, `Rename ${item.name}`)}
                  >
                    <PencilSimple size={15} />
                  </button>
                )}
                {item.canDelete && (
                  <button
                    className="icon-button media-delete"
                    disabled={busy}
                    onClick={() => void trash([item.id])}
                    title={t("In den Papierkorb", "Move to trash")}
                    aria-label={t(`${item.name} in den Papierkorb`, `Move ${item.name} to the trash`)}
                  >
                    <Trash size={15} />
                  </button>
                )}
                {!item.canDelete && item.deleteBlocked && (
                  // Said instead of leaving the trash out (#911).
                  <span
                    className="icon-button media-delete media-delete-blocked"
                    role="img"
                    title={blockedReason(item.deleteBlocked)}
                    aria-label={blockedReason(item.deleteBlocked)}
                  >
                    <LockSimple size={15} />
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {usage !== "duplicates" && !loading && !items.length && error === null && (
        <EmptyState
          icon={<Images />}
          title={t("Keine Dateien", "No files")}
          text={
            usage === "unused" && !query && kind === "all"
              ? t("Alle Dateien werden verwendet.", "Every file is in use.")
              : query || kind !== "all" || usage !== "all"
                ? t("Keine Datei passt zu diesem Filter.", "No file matches this filter.")
                : t("Lade Bilder oder Dateien in eine Seite hoch.", "Upload images or files to a page.")
          }
          action={
            (query || kind !== "all" || usage !== "all") && (
              <Button
                onClick={() => {
                  setQuery("");
                  setKind("all");
                  setUsage("all");
                }}
              >
                {t("Filter zurücksetzen", "Reset filters")}
              </Button>
            )
          }
        />
      )}
      {usage !== "duplicates" && items.length < total && (
        <button
          className="button"
          disabled={loading}
          onClick={() => void load(items.length)}
        >
          {t("Weitere laden", "Load more")}
        </button>
      )}
      {target && spaces && pages && (
        <MediaTargetDialog
          mode={target.mode}
          file={target.item}
          workspaceId={workspaceId}
          spaces={spaces}
          pages={pages}
          onClose={() => setTarget(null)}
          onDone={(text, pageId) => {
            setTarget(null);
            setPlaced({ text, pageId });
          }}
        />
      )}
      {folderTarget && spaces && pages && (
        <FolderTargetDialog
          mode={folderTarget.mode}
          files={[folderTarget.item]}
          fromId={folderTarget.item.folder ? folderTarget.item.pageId : null}
          workspaceId={workspaceId}
          spaces={spaces}
          pages={pages}
          onClose={() => setFolderTarget(null)}
          onDone={(text, pageId) => {
            setFolderTarget(null);
            setPlaced({ text, pageId });
            setReload((n) => n + 1);
          }}
        />
      )}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} label={menu.item.name} items={menuItems(menu.item, menu.element)} onClose={() => setMenu(null)} />
      )}
      <Modal sheet
        open={confirmUnused}
        onClose={() => !busy && setConfirmUnused(false)}
        title={t("Alle unbenutzten löschen", "Delete all unused")}
      >
        <p>
          {unusedDeletable === 1
            ? t(
                "1 Datei, die in keiner Seite, keinem Eintrag, Whiteboard oder Kommentar mehr vorkommt, in den Papierkorb verschieben?",
                "Move 1 file that no page, record, whiteboard or comment uses any more to the trash?",
              )
            : t(
                `${unusedDeletable} Dateien, die in keiner Seite, keinem Eintrag, Whiteboard oder Kommentar mehr vorkommen, in den Papierkorb verschieben?`,
                `Move ${unusedDeletable} files that no page, record, whiteboard or comment uses any more to the trash?`,
              )}{" "}
          {t(
            "Ältere Versionen im Versionsverlauf können sie noch zeigen: Sobald sie endgültig gelöscht sind, erscheint dort ein Platzhalter für eine fehlende Datei. Bis dahin kannst du sie aus dem Papierkorb wiederherstellen.",
            "Older versions in the version history may still show them: once they are deleted for good, a placeholder for a missing file appears there instead. Until then you can restore them from the trash.",
          )}
        </p>
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={() => setConfirmUnused(false)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button danger" disabled={busy} onClick={() => void trashUnused()}>
            {t("In den Papierkorb", "Move to trash")}
          </button>
        </div>
      </Modal>
    </div>
  );
}
