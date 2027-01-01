"use client";
// The trash (#123): spaces, pages, records and files (#164) with "Wiederherstellen" and
// "Endgültig löschen", "Papierkorb leeren" for everything this person may
// delete, and how long things stay (Administration → Aufbewahrung, lib/trash.ts).
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowCounterClockwise, Blueprint, Cube, File as FileIcon, FileAudio, FileImage, FilePdf, FileVideo, Trash } from "@phosphor-icons/react";
import type { Bootstrap, Page, Space } from "@/lib/types";
import type { Locale } from "@/lib/i18n";
import { useE2ee } from "./e2ee-store";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { LoadFailed } from "./load-state";
import { showToast } from "./toast";
import { api, Modal, PageIcon } from "./ui";
import { EmptyState } from "./ui-kit";
import { SpaceIcon } from "./space-appearance";
import { relativeTime } from "./home/format";
import { shownPageIcon } from "@/lib/page-link-icons";
import { liveReload } from "@/lib/live-reload";

type Act = (b: Record<string, unknown>) => Promise<unknown>;
// Runs what takes the pressed button's row away.
type Leave = (button: HTMLElement | null, action: () => Promise<unknown>) => Promise<unknown>;
type RowEntry = { id: string; title: string; pageId: string; pageTitle: string; deletedAt: string };
type FileEntry = { id: string; name: string; mime: string; size: number; pageId: string; pageTitle: string; deletedAt: string; cipher?: string; spaceId?: string };
type Summary = { pages: number; spaces: number; records: number; files?: number; days: number };

const DAY = 86_400_000;
// While others delete and restore, the lists are asked for at most this often.
const LIVE_GAP_MS = 2000;
const sqlTime = (value: string) =>
  new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value.replace(" ", "T") + "Z").getTime();
// Whole days until the trash period ends (null: kept until emptied).
export function daysLeft(deletedAt: string, days: number, now: number) {
  if (!(days > 0)) return null;
  const at = sqlTime(deletedAt);
  if (!Number.isFinite(at)) return null;
  // Never more than the period (the clock may lag behind a fresh deletion).
  return Math.min(days, Math.max(0, Math.ceil((at + days * DAY - now) / DAY)));
}

// The buttons of a row name what they act on.
type T = (de: string, en: string) => string;
const restoreLabel = (t: T, name: string) => t(`Wiederherstellen: „${name}“`, `Restore: “${name}”`);
const purgeLabel = (t: T, name: string) => t(`Endgültig löschen: „${name}“`, `Delete permanently: “${name}”`);

function useLeft(days: number, clock: number | null) {
  const t = useT();
  return (deletedAt: string) => {
    if (clock === null) return null;
    const left = daysLeft(deletedAt, days, clock);
    if (left === null) return null;
    if (left === 0) return t("wird bald endgültig gelöscht", "will be deleted soon");
    if (left === 1) return t("noch 1 Tag", "1 day left");
    return t(`noch ${left} Tage`, `${left} days left`);
  };
}

export default function TrashView({
  boot,
  act,
  clock,
  locale,
  onOpenPage,
  onOpenRecord,
  onPurgeSpace,
  onReload,
}: {
  boot: Bootstrap;
  act: Act;
  clock: number | null;
  locale: Locale;
  onOpenPage: (pageId: string) => void;
  onOpenRecord: (pageId: string, rowId: string) => void;
  onPurgeSpace: (space: Space) => void;
  // Asks for the workspace again (pages and spaces in the trash).
  onReload: () => Promise<unknown>;
}) {
  const t = useT();
  const days = boot.trashDays ?? 30;
  const left = useLeft(days, clock);
  const trashed = boot.pages.filter((p) => p.deleted_at);
  const [rowsVersion, setRowsVersion] = useState(0),
    // null until the deleted records and files have loaded: "empty" waits
    // for them instead of flashing first (#764).
    [rowCount, setRowCount] = useState<number | null>(null),
    [fileCount, setFileCount] = useState<number | null>(null);
  const [purging, setPurging] = useState<Page | null>(null),
    [emptying, setEmptying] = useState<Summary | null>(null),
    [busy, setBusy] = useState(false);
  // Deleted or restored elsewhere (#1571): the live signal reloads the pages
  // and spaces – the workspace's own refresh waits up to ten seconds between
  // two – and the records and files below.
  const [live, setLive] = useState(0);
  const reloadRef = useRef(onReload);
  useEffect(() => {
    reloadRef.current = onReload;
  }, [onReload]);
  useEffect(() => {
    const reload = liveReload(
      () => {
        setLive((v) => v + 1);
        void reloadRef.current().catch(() => {});
      },
      LIVE_GAP_MS,
      { now: () => Date.now(), hidden: () => document.visibilityState === "hidden", setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (id) => window.clearTimeout(id as number) },
    );
    window.addEventListener("flowplan:workspace-changed", reload.signal);
    document.addEventListener("visibilitychange", reload.shown);
    return () => {
      window.removeEventListener("flowplan:workspace-changed", reload.signal);
      document.removeEventListener("visibilitychange", reload.shown);
      reload.stop();
    };
  }, []);
  // A restored or deleted entry takes the pressed button with it: once its row
  // is gone, the focus goes on to the next one, the one before or the heading.
  const root = useRef<HTMLDivElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    leaving = useRef<HTMLElement[] | null>(null),
    // Of the row whose permanent deletion is asked about.
    pressed = useRef<HTMLElement | null>(null);
  const leave: Leave = async (button, action) => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(".trash-row") ?? [])],
      at = rows.findIndex((row) => row.contains(button));
    leaving.current = [...rows.slice(at), ...rows.slice(0, at).reverse()];
    const done = await action();
    if (!done) leaving.current = null;
    return done;
  };
  const goOn = () => {
    const rows = leaving.current;
    if (!rows?.length || rows[0].isConnected) return;
    leaving.current = null;
    (rows.find((row) => row.isConnected)?.querySelector("button") ?? heading.current)?.focus();
  };
  // After every render: the lists below report their new count here. The
  // question of a permanent deletion goes on by itself when it closes.
  useEffect(() => {
    if (document.activeElement === document.body && !document.querySelector('[role="alertdialog"]')) goOn();
  });
  const restored = (name: string, open?: { label: string; pageId: string }) =>
    showToast({
      text: t(`„${name}“ wiederhergestellt.`, `“${name}” restored.`),
      ...(open ? { action: { label: open.label, run: () => onOpenPage(open.pageId) } } : {}),
    });
  // Trashed sub-pages that go with a page.
  const subpages = (page: Page) => {
    const below = new Set<string>([page.id]);
    let grown = true;
    while (grown) {
      grown = false;
      for (const p of trashed)
        if (p.parent_id && below.has(p.parent_id) && !below.has(p.id)) {
          below.add(p.id);
          grown = true;
        }
    }
    return below.size - 1;
  };
  const empty = !trashed.length && !boot.trashedSpaces?.length && rowCount === 0 && fileCount === 0;
  async function openEmpty() {
    try {
      setEmptying(await api<Summary>(`/api/trash/summary?workspace=${boot.workspace.id}`));
    } catch {
      setEmptying({ pages: trashed.length, spaces: boot.trashedSpaces?.length || 0, records: rowCount ?? 0, files: fileCount ?? 0, days });
    }
  }
  async function confirmEmpty() {
    setBusy(true);
    try {
      if (await act({ action: "trash.empty", workspaceId: boot.workspace.id })) {
        setEmptying(null);
        setRowsVersion((v) => v + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  async function confirmPurge() {
    if (!purging) return;
    setBusy(true);
    try {
      if (await leave(pressed.current, () => act({ action: "page.purge", pageId: purging.id }))) setPurging(null);
    } finally {
      setBusy(false);
    }
  }
  const parts = (s: Summary) =>
    [
      s.pages && (s.pages === 1 ? t("1 Seite", "1 page") : t(`${s.pages} Seiten`, `${s.pages} pages`)),
      s.spaces && (s.spaces === 1 ? t("1 Bereich", "1 space") : t(`${s.spaces} Bereiche`, `${s.spaces} spaces`)),
      s.records && (s.records === 1 ? t("1 Eintrag", "1 record") : t(`${s.records} Einträge`, `${s.records} records`)),
      s.files && (s.files === 1 ? t("1 Datei", "1 file") : t(`${s.files} Dateien`, `${s.files} files`)),
    ].filter(Boolean) as string[];
  const purgeCount = purging ? subpages(purging) : 0;
  return (
    <div className="utility-content trash-view" ref={root}>
      <div className="utility-title">
        <Trash size={30} />
        <h1 ref={heading} tabIndex={-1}>
          {t("Papierkorb", "Trash")}
        </h1>
        <p>{t("Gelöschte Seiten, Bereiche, Einträge und Dateien kannst du wiederherstellen.", "You can restore deleted pages, spaces, records and files.")}</p>
      </div>
      <div className="trash-toolbar">
        <p className="muted trash-retention">
          {days > 0
            ? days === 1
              ? t("Wird nach 1 Tag endgültig gelöscht.", "Deleted permanently after 1 day.")
              : t(`Wird nach ${days} Tagen endgültig gelöscht.`, `Deleted permanently after ${days} days.`)
            : t("Bleibt im Papierkorb, bis du ihn leerst.", "Stays in the trash until you empty it.")}
        </p>
        {!empty && (
          <button className="button danger compact" onClick={() => void openEmpty()}>
            <Trash />
            {t("Papierkorb leeren", "Empty trash")}
          </button>
        )}
      </div>
      {/* A sub-space in the trash with its parent comes back with it (#818). */}
      {(boot.trashedSpaces || []).filter((space) => !space.parent_id || !(boot.trashedSpaces || []).some((s) => s.id === space.parent_id)).map((space) => (
        <div className="utility-row trash-row trash-space" key={space.id}>
          <span className="trash-icon">
            <SpaceIcon icon={space.icon} color={space.icon_color} />
          </span>
          <strong>
            {space.name}
            <small>
              {space.parent_id ? t("Unterbereich mit Seiten", "Sub-space with pages") : t("Bereich mit Seiten", "Space with pages")}
              {space.deleted_at && left(space.deleted_at) && ` · ${left(space.deleted_at)}`}
            </small>
          </strong>
          <div className="lifecycle-buttons">
            <button
              className="button compact"
              aria-label={t(`Bereich wiederherstellen: „${space.name}“`, `Restore space: “${space.name}”`)}
              onClick={async (event) => {
                if (await leave(event.currentTarget, () => act({ action: "space.restore", spaceId: space.id, version: space.version }))) restored(space.name);
              }}
            >
              {t("Bereich wiederherstellen", "Restore space")}
            </button>
            <button className="button danger compact" aria-label={purgeLabel(t, space.name)} onClick={() => onPurgeSpace(space)}>
              {t("Endgültig löschen", "Delete permanently")}
            </button>
          </div>
        </div>
      ))}
      {trashed.map((p) => (
        <div className="utility-row trash-row" key={p.id} data-page-id={p.id}>
          <span className="trash-icon">
            <PageIcon name={shownPageIcon(p.icon, p.kind)} />
          </span>
          <strong className="trash-title">
            {p.title || t("Ohne Titel", "Untitled")}
            <small>
              {relativeTime(p.deleted_at!, clock, locale)}
              {left(p.deleted_at!) && ` · ${left(p.deleted_at!)}`}
            </small>
          </strong>
          <div className="lifecycle-buttons">
            <button
              className="button compact"
              aria-label={restoreLabel(t, p.title || t("Ohne Titel", "Untitled"))}
              onClick={async (event) => {
                if (await leave(event.currentTarget, () => act({ action: "page.restore", pageId: p.id })))
                  restored(p.title || t("Ohne Titel", "Untitled"), { label: t("Öffnen", "Open"), pageId: p.id });
              }}
            >
              <ArrowCounterClockwise />
              {t("Wiederherstellen", "Restore")}
            </button>
            <button
              className="button danger compact"
              aria-label={purgeLabel(t, p.title || t("Ohne Titel", "Untitled"))}
              onClick={(event) => {
                pressed.current = event.currentTarget;
                setPurging(p);
              }}
            >
              {t("Endgültig löschen", "Delete permanently")}
            </button>
          </div>
        </div>
      ))}
      <RowTrash
        key={rowsVersion}
        live={live}
        workspaceId={boot.workspace.id}
        act={act}
        leave={leave}
        left={left}
        onCount={setRowCount}
        onOpen={onOpenRecord}
      />
      <FileTrash
        key={`files-${rowsVersion}`}
        live={live}
        workspaceId={boot.workspace.id}
        act={act}
        leave={leave}
        goOn={goOn}
        left={left}
        onCount={setFileCount}
        onRestored={(file) =>
          restored(file.name, boot.pages.some((p) => p.id === file.pageId && !p.deleted_at) ? { label: t("Seite öffnen", "Open page"), pageId: file.pageId } : undefined)
        }
      />
      {empty && (
        // One line, not "Alles aufgeräumt" saying the same (#586).
        <EmptyState icon={<Trash />} title={t("Dein Papierkorb ist leer.", "Your trash is empty.")} />
      )}
      <Modal sheet
        open={!!purging}
        onClose={() => !busy && setPurging(null)}
        onCloseAutoFocus={goOn}
        title={t("Endgültig löschen", "Delete permanently")}
        question="trash-purge-page"
      >
        <p id="trash-purge-page">
          {purgeCount === 0
            ? t(`„${purging?.title}“ endgültig löschen?`, `Delete “${purging?.title}” permanently?`)
            : purgeCount === 1
              ? t(`„${purging?.title}“ und 1 Unterseite endgültig löschen?`, `Delete “${purging?.title}” and 1 sub-page permanently?`)
              : t(`„${purging?.title}“ und ${purgeCount} Unterseiten endgültig löschen?`, `Delete “${purging?.title}” and ${purgeCount} sub-pages permanently?`)}{" "}
          {t(
            "Inhalte, Versionen, Kommentare, Einträge und Dateien werden gelöscht. Das kann nicht rückgängig gemacht werden.",
            "Content, versions, comments, records and files are deleted. This cannot be undone.",
          )}
        </p>
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={() => setPurging(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button danger-solid" disabled={busy} onClick={() => void confirmPurge()}>
            {t("Endgültig löschen", "Delete permanently")}
          </button>
        </div>
      </Modal>
      <Modal sheet
        open={!!emptying}
        onClose={() => !busy && setEmptying(null)}
        onCloseAutoFocus={() => {
          // Emptied, the button that asked is gone as well.
          if (!root.current?.querySelector(".trash-toolbar button")) heading.current?.focus();
        }}
        title={t("Papierkorb leeren", "Empty trash")}
        question="trash-empty"
      >
        {emptying && parts(emptying).length ? (
          <p id="trash-empty">
            {t("Endgültig löschen:", "Delete permanently:")} {parts(emptying).join(", ")}.{" "}
            {t(
              "Nur was du löschen darfst; Seiten anderer, die du nur lesen kannst, bleiben. Das kann nicht rückgängig gemacht werden.",
              "Only what you may delete; pages of others you can only read stay. This cannot be undone.",
            )}
          </p>
        ) : (
          <p id="trash-empty">{t("Im Papierkorb ist nichts, was du löschen darfst.", "There is nothing in the trash you may delete.")}</p>
        )}
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={() => setEmptying(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            className="button danger-solid"
            disabled={busy || !emptying || !parts(emptying).length}
            onClick={() => void confirmEmpty()}
          >
            {t("Papierkorb leeren", "Empty trash")}
          </button>
        </div>
      </Modal>
    </div>
  );
}

function RowTrash({
  workspaceId,
  act,
  leave,
  left,
  onCount,
  onOpen,
  live,
}: {
  // Counts up with every change elsewhere.
  live: number;
  workspaceId: string;
  act: Act;
  leave: Leave;
  left: (deletedAt: string) => string | null;
  onCount: (count: number) => void;
  onOpen: (pageId: string, rowId: string) => void;
}) {
  const t = useT();
  const [entries, setEntries] = useState<RowEntry[] | null>(null),
    [failed, setFailed] = useState<unknown>(null);
  const load = useCallback(() => {
    api<RowEntry[]>(`/api/trash/rows?workspace=${workspaceId}`)
      .then((found) => {
        setEntries(found);
        setFailed(null);
      })
      .catch(setFailed);
  }, [workspaceId]);
  useEffect(load, [load, live]);
  useEffect(() => {
    if (entries) onCount(entries.length);
  }, [entries, onCount]);
  if (!entries && failed !== null) return <LoadFailed size="sm" name={t("Gelöschte Einträge", "Deleted records")} error={failed} onRetry={load} />;
  if (!entries?.length) return null;
  return (
    <section className="row-trash" aria-label={t("Gelöschte Einträge", "Deleted records")}>
      <h2>{t("Gelöschte Einträge", "Deleted records")}</h2>
      {entries.map((e) => (
        <div className="utility-row trash-row" key={e.id}>
          <span className="trash-icon">
            <PageIcon name="file" />
          </span>
          <strong className="trash-title">
            {e.title}
            <small>
              {t("aus", "from")} {e.pageTitle}
              {left(e.deletedAt) && ` · ${left(e.deletedAt)}`}
            </small>
          </strong>
          <div className="lifecycle-buttons">
            <button
              className="button compact"
              aria-label={restoreLabel(t, e.title)}
              onClick={async () => {
                if (await act({ action: "row.trash.restore", trashId: e.id })) {
                  load();
                  onOpen(e.pageId, e.id);
                }
              }}
            >
              <ArrowCounterClockwise />
              {t("Wiederherstellen", "Restore")}
            </button>
            <button
              className="button danger compact"
              aria-label={purgeLabel(t, e.title)}
              onClick={async (event) => {
                const button = event.currentTarget;
                if (!(await confirmDanger(t(`„${e.title}“ endgültig löschen? Das kann nicht rückgängig gemacht werden.`, `Delete “${e.title}” permanently? This cannot be undone.`), t("Endgültig löschen", "Delete permanently")))) return;
                if (await leave(button, () => act({ action: "row.trash.purge", trashId: e.id }))) load();
              }}
            >
              {t("Endgültig löschen", "Delete permanently")}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

const fileIcon = (mime: string) =>
  mime.startsWith("image/")
    ? FileImage
    : mime.startsWith("video/")
      ? FileVideo
      : mime.startsWith("audio/")
        ? FileAudio
        : mime === "application/pdf"
          ? FilePdf
          : mime === "model/vnd.dxf" || mime === "model/vnd.dwg"
            ? Blueprint
            : mime.startsWith("model/")
              ? Cube
              : FileIcon;

// Files deleted in the media library (#164, lib/file-trash.ts): not served
// while here, so no preview – name, type, page and how long they stay.
function FileTrash({
  workspaceId,
  act,
  leave,
  goOn,
  left,
  onCount,
  onRestored,
  live,
}: {
  live: number;
  workspaceId: string;
  act: Act;
  leave: Leave;
  goOn: () => void;
  left: (deletedAt: string) => string | null;
  onCount: (count: number) => void;
  onRestored: (file: FileEntry) => void;
}) {
  const t = useT();
  const { unlocked } = useE2ee();
  const [entries, setEntries] = useState<FileEntry[] | null>(null),
    [failed, setFailed] = useState<unknown>(null),
    [purging, setPurging] = useState<FileEntry | null>(null),
    [busy, setBusy] = useState(false);
  const pressed = useRef<HTMLElement | null>(null);
  const load = useCallback(() => {
    api<FileEntry[]>(`/api/trash/files?workspace=${workspaceId}`)
      .then(async (found) => {
        // Of encrypted folders (#1662): named once this tab is unlocked.
        const secret = found.some((e) => e.cipher) ? await import("./encrypted-files") : null;
        setFailed(null);
        setEntries(await Promise.all(found.map(async (e) => ({ ...e, ...(secret && e.cipher && e.spaceId ? await secret.trashedName(e.spaceId, e.id, e.cipher).catch(() => null) ?? { name: t("Verschlüsselte Datei", "Encrypted file") } : {}) }))));
      })
      .catch(setFailed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t only for the name
  }, [workspaceId, unlocked]);
  useEffect(load, [load, live]);
  useEffect(() => {
    if (entries) onCount(entries.length);
  }, [entries, onCount]);
  async function confirmPurge() {
    if (!purging) return;
    setBusy(true);
    try {
      if (await leave(pressed.current, () => act({ action: "file.purge", fileId: purging.id }))) {
        setPurging(null);
        load();
      }
    } finally {
      setBusy(false);
    }
  }
  if (!entries && failed !== null) return <LoadFailed size="sm" name={t("Gelöschte Dateien", "Deleted files")} error={failed} onRetry={load} />;
  if (!entries?.length) return null;
  return (
    <section className="row-trash file-trash" aria-label={t("Gelöschte Dateien", "Deleted files")}>
      <h2>{t("Gelöschte Dateien", "Deleted files")}</h2>
      {entries.map((e) => {
        const Icon = fileIcon(e.mime);
        return (
          <div className="utility-row trash-row" key={e.id} data-file-id={e.id}>
            <span className="trash-icon">
              <Icon size={18} />
            </span>
            <strong className="trash-title">
              {e.name}
              <small>
                {t("aus", "from")} {e.pageTitle}
                {left(e.deletedAt) && ` · ${left(e.deletedAt)}`}
              </small>
            </strong>
            <div className="lifecycle-buttons">
              <button
                className="button compact"
                aria-label={restoreLabel(t, e.name)}
                onClick={async (event) => {
                  if (!(await leave(event.currentTarget, () => act({ action: "file.restore", fileId: e.id })))) return;
                  load();
                  onRestored(e);
                }}
              >
                <ArrowCounterClockwise />
                {t("Wiederherstellen", "Restore")}
              </button>
              <button
                className="button danger compact"
                aria-label={purgeLabel(t, e.name)}
                onClick={(event) => {
                  pressed.current = event.currentTarget;
                  setPurging(e);
                }}
              >
                {t("Endgültig löschen", "Delete permanently")}
              </button>
            </div>
          </div>
        );
      })}
      <Modal sheet open={!!purging} onClose={() => !busy && setPurging(null)} onCloseAutoFocus={goOn} title={t("Endgültig löschen", "Delete permanently")} question="trash-purge-file">
        <p id="trash-purge-file">
          {t(`„${purging?.name}“ endgültig löschen?`, `Delete “${purging?.name}” permanently?`)}{" "}
          {t(
            "Die Datei wird auch aus dem Speicher gelöscht. Seiten und ältere Versionen, die sie noch zeigen, zeigen dann einen Platzhalter. Das kann nicht rückgängig gemacht werden.",
            "The file is also removed from storage. Pages and older versions that still show it then show a placeholder. This cannot be undone.",
          )}
        </p>
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={() => setPurging(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button danger-solid" disabled={busy} onClick={() => void confirmPurge()}>
            {t("Endgültig löschen", "Delete permanently")}
          </button>
        </div>
      </Modal>
    </section>
  );
}
