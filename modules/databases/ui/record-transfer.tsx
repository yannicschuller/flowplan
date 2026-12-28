"use client";
import type { Hosts } from "@/modules/ui/host-slots";
import { databaseError, useDatabaseAction, useLatestRequest } from "./database-action";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useId, useState, type ReactNode } from "react";
import { ArrowSquareOut, BellRinging, CalendarBlank, CalendarX, Clock, Copy, ArrowsLeftRight, CopySimple, DotsThree, Link as LinkIcon, NotePencil, PencilSimple, QrCode, Smiley, SquaresFour, Star, Trash } from "@phosphor-icons/react";
import { isMacPlatform } from "@/modules/ui/keymap";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, PageIcon, api } from "@/modules/ui/ui/ui";
import { ContextMenu, type ContextMenuItem } from "@/modules/ui/ui/context-menu";
import { openAsItems } from "@/modules/databases/ui/open-as-menu";
import type { PageOpenPref } from "@/modules/database-model/page-open-pref";
import { useMedia } from "@/modules/ui/ui/use-media";
import { PHONE_MEDIA } from "@/modules/ui/phone-media";
import { useDatabaseEntries } from "@/modules/database-model/ui/database-picker";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";

type Target = { id: string; title: string; icon: string };
const NONE: Target[] = [];

// Right-click on a record (or several selected ones): open – in the middle,
// beside or full (#859, modules/app-shell/ui/open-as-menu.tsx) –, duplicate,
// copy or move into another database, turn into a page, its QR code or the
// QR labels of several (#448), delete.
export function RecordMenu({
  x,
  y,
  count,
  editable,
  changeable = editable,
  onOpen,
  onDuplicate,
  onTransfer,
  onToPage,
  onApplyTemplate,
  onDelete,
  onQr,
  onQrLabels,
  onRemind,
  onUnschedule,
  onEditDate,
  starred,
  onFavorite,
  onCopyLink,
  lastEdited,
  onEditIcon,
  hasIcon,
  properties,
  onEditProperty,
  shortcuts,
  onClose,
}: {
  x: number;
  y: number;
  count: number;
  editable: boolean;
  // Every one of the records may be changed, not only read (record
  // permissions): moving and deleting take all or none.
  changeable?: boolean;
  onOpen?: (mode: PageOpenPref) => void;
  onDuplicate: () => void;
  onTransfer: (mode: "copy" | "move") => void;
  onToPage?: () => void;
  // "Vorlage anwenden …" (modules/databases/ui/apply-template.tsx).
  onApplyTemplate?: () => void;
  onDelete: () => void;
  onQr?: () => void;
  onQrLabels?: () => void;
  // "Erinnern …" (#810): a reminder of the record for oneself.
  onRemind?: () => void;
  // "Termin entfernen" (#970): in a timeline or calendar, a record with a
  // date that this person may change.
  onUnschedule?: () => void;
  // "Termin bearbeiten …": in a calendar, the record's date dialog.
  onEditDate?: () => void;
  // One record: favourite it, copy its link; when it was last edited.
  starred?: boolean;
  onFavorite?: () => void;
  onCopyLink?: () => void;
  lastEdited?: string;
  // "Edit icon": the record's icon dialog (`hasIcon`: it has one).
  onEditIcon?: () => void;
  hasIcon?: boolean;
  // "Edit property": the row's cells that can be edited in place (a table row).
  properties?: { id: string; name: string; icon: ReactNode }[];
  onEditProperty?: (fieldId: string) => void;
  // The row's keys ⌘D / Ctrl+D and Delete shown beside Duplicate and Delete
  // (a focused table row has them).
  shortcuts?: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const many = count > 1;
  const mac = isMacPlatform();
  const phone = useMedia(PHONE_MEDIA);
  const keys = shortcuts
    ? { duplicate: { label: mac ? "⌘D" : "Ctrl+D", keys: mac ? "Meta+D" : "Control+D" }, delete: { label: mac ? "⌫" : t("Entf", "Del"), keys: "Delete Backspace" } }
    : undefined;
  if (!many) {
    // One record, as a page's menu: the everyday entries first (favourite,
    // open in …, link, duplicate, move, delete), the rest under "More".
    const first: ContextMenuItem[] = [];
    if (onFavorite)
      first.push({ icon: <Star weight={starred ? "fill" : "regular"} />, label: starred ? t("Aus Favoriten entfernen", "Remove from favourites") : t("Zu Favoriten", "Add to favourites"), run: onFavorite });
    if (editable && onEditIcon) first.push({ icon: <Smiley />, label: hasIcon ? t("Symbol ändern", "Change icon") : t("Symbol hinzufügen", "Add icon"), run: onEditIcon });
    if (editable && onEditProperty && properties?.length)
      first.push({
        icon: <PencilSimple />,
        label: t("Eigenschaft bearbeiten", "Edit property"),
        run: () => {},
        submenu: properties.map((p) => ({ icon: p.icon, label: p.name, run: () => onEditProperty(p.id) })),
      });
    // On a phone a record opens one way, across the screen.
    if (onOpen)
      first.push(
        phone
          ? { icon: <ArrowSquareOut />, label: t("Öffnen", "Open"), run: () => onOpen("center") }
          : { icon: <ArrowSquareOut />, label: t("Öffnen in", "Open in"), run: () => {}, submenu: openAsItems(t, { beside: true }, onOpen) },
      );
    if (onEditDate) first.push({ icon: <CalendarBlank />, label: t("Termin bearbeiten …", "Edit date …"), run: onEditDate });
    if (onCopyLink) first.push({ icon: <LinkIcon />, label: t("Link kopieren", "Copy link"), run: onCopyLink });
    if (editable) first.push({ icon: <CopySimple />, label: t("Duplizieren", "Duplicate"), run: onDuplicate, shortcut: keys?.duplicate });
    if (editable) first.push({ icon: <ArrowsLeftRight />, label: t("Verschieben nach …", "Move to …"), run: () => onTransfer("move") });
    const more: ContextMenuItem[] = [{ icon: <Copy />, label: t("Kopieren nach …", "Copy to …"), run: () => onTransfer("copy") }];
    if (onQr) more.push({ icon: <QrCode />, label: t("QR-Code", "QR code"), run: onQr });
    if (onRemind) more.push({ icon: <BellRinging />, label: t("Erinnern …", "Remind me …"), run: onRemind });
    if (onUnschedule) more.push({ icon: <CalendarX />, label: t("Termin entfernen", "Unschedule"), run: onUnschedule });
    if (editable && onToPage) more.push({ icon: <NotePencil />, label: t("In Seite umwandeln …", "Turn into page …"), run: onToPage });
    if (editable && onApplyTemplate) more.push({ icon: <SquaresFour />, label: t("Vorlage anwenden …", "Apply template …"), run: onApplyTemplate });
    const list: ContextMenuItem[] = [...first, { icon: <DotsThree />, label: t("Mehr", "More"), run: () => {}, submenu: more }];
    if (editable) list.push("separator", { icon: <Trash />, label: t("Löschen", "Delete"), run: onDelete, danger: true, shortcut: keys?.delete });
    if (lastEdited) list.push("separator", { icon: <Clock />, label: t(`Zuletzt bearbeitet: ${lastEdited}`, `Last edited: ${lastEdited}`), run: () => {}, disabled: true });
    return <ContextMenu x={x} y={y} label={t("Eintrag", "Record||database noun")} items={list} onClose={onClose} />;
  }
  const items: ContextMenuItem[] = [];
  if (onOpen && !many) items.push(...openAsItems(t, { beside: true }, onOpen), "separator");
  if (editable) items.push({ icon: <CopySimple />, label: many ? t(`${count} duplizieren`, `Duplicate ${count}`) : t("Duplizieren", "Duplicate"), run: onDuplicate });
  items.push({ icon: <Copy />, label: many ? t(`${count} kopieren nach …`, `Copy ${count} to …`) : t("Kopieren nach …", "Copy to …"), run: () => onTransfer("copy") });
  if (onQr && !many) items.push({ icon: <QrCode />, label: t("QR-Code", "QR code"), run: onQr });
  if (onRemind && !many) items.push({ icon: <BellRinging />, label: t("Erinnern …", "Remind me …"), run: onRemind });
  if (onUnschedule && !many) items.push({ icon: <CalendarX />, label: t("Termin entfernen", "Unschedule"), run: onUnschedule });
  if (onQrLabels && many) items.push({ icon: <QrCode />, label: t(`QR-Etiketten für ${count} drucken …`, `Print QR labels for ${count} …`), run: onQrLabels });
  if (changeable)
    items.push(
      { icon: <ArrowsLeftRight />, label: many ? t(`${count} verschieben nach …`, `Move ${count} to …`) : t("Verschieben nach …", "Move to …"), run: () => onTransfer("move") },
      ...(onToPage && !many ? [{ icon: <NotePencil />, label: t("In Seite umwandeln …", "Turn into page …"), run: onToPage }] : []),
      ...(onApplyTemplate && !many ? [{ icon: <SquaresFour />, label: t("Vorlage anwenden …", "Apply template …"), run: onApplyTemplate }] : []),
      "separator",
      { icon: <Trash />, label: many ? t(`${count} löschen`, `Delete ${count}`) : t("Löschen", "Delete"), run: onDelete, danger: true },
    );
  return <ContextMenu x={x} y={y} label={t("Eintrag", "Record||database noun")} items={items} onClose={onClose} />;
}

// Choosing the database to copy or move records into.
export function TransferDialog(props: Parameters<typeof TransferDialogBody>[0]) {
  return <TransferDialogBody key={JSON.stringify([props.pageId, props.rowIds])} {...props} />;
}

function TransferDialogBody({
  pageId,
  rowIds,
  initialMode,
  canMove,
  act,
  onDone,
  onClose,
}: {
  pageId: string;
  rowIds: string[];
  initialMode: "copy" | "move";
  canMove: boolean;
  act: Parameters<Hosts["databaseView"]["default"]>[0]["mutate"];
  onDone: (message: string, targetId: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [target, setTarget] = useState("");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState(canMove ? initialMode : "copy");
  if (!canMove && mode === "move") setMode("copy");
  const [addMissing, setAddMissing] = useState(true);
  const { busy, run } = useDatabaseAction();
  const start = useLatestRequest(pageId);
  const [error, setError] = useState("");
  const descriptionId = useId();
  const loadTargets = useCallback((signal: AbortSignal) => api<Target[]>(`/api/transfer-targets?page=${pageId}`, undefined, {}, signal), [pageId]);
  useAbortableTask(loadTargets, {
    onSuccess: (list) => {
      setError("");
      setTargets(list);
      setTarget(list.length === 1 ? list[0].id : "");
    },
    onError: (cause) => setError(databaseError(cause)),
  });
  // Sorted by space, then title; twins named apart (#520).
  const entries = useDatabaseEntries(targets || NONE);
  const icons = new Map((targets || []).map((x) => [x.id, x.icon]));
  const needle = query.trim().toLowerCase();
  const shown = entries.filter((x) => `${x.label} ${x.space}`.toLowerCase().includes(needle));
  const n = rowIds.length;
  // All or nothing on the server, up to ROWS_BULK_MAX records (#675).
  const tooMany = n > ROWS_BULK_MAX;
  return (
    <Modal sheet open onClose={() => !busy && onClose()} title={n > 1 ? (mode === "move" ? t(`${n} Einträge verschieben`, `Move ${n} records`) : t(`${n} Einträge kopieren`, `Copy ${n} records`)) : mode === "move" ? t("Eintrag verschieben", "Move record") : t("Eintrag kopieren", "Copy record")}>
      <form
        className="transfer-dialog"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!target || tooMany || (mode === "move" && !canMove)) return;
          await run(async () => {
            const current = start();
            const result = await act({ action: "rows.transfer", rowIds, targetPageId: target, mode, addMissing });
            if (!result || !current()) return;
            const name = entries.find((x) => x.id === target)?.fullLabel || "";
            const count = result instanceof Object && "count" in result ? result.count : undefined;
            const what = count === 1 ? t("1 Eintrag", "1 record") : t(`${String(count)} Einträge`, `${String(count)} records`);
            onDone(
              mode === "move" ? t(`${what} nach „${name}“ verschoben.`, `${what} moved to “${name}”.`) : t(`${what} nach „${name}“ kopiert.`, `${what} copied to “${name}”.`),
              target,
            );
          });
        }}
      >
        {canMove && (
          <div className="segmented" role="radiogroup" aria-label={t("Art", "Kind")}>
            <label data-active={mode === "copy"}>
              <input disabled={busy} type="radio" name="transfer-mode" checked={mode === "copy"} onChange={() => setMode("copy")} />
              {t("Kopieren", "Copy")}
            </label>
            <label data-active={mode === "move"}>
              <input disabled={busy} type="radio" name="transfer-mode" checked={mode === "move"} onChange={() => setMode("move")} />
              {t("Verschieben", "Move")}
            </label>
          </div>
        )}
        <p className="muted small">
          {mode === "move"
            ? t("Der Eintrag zieht mit Inhalt, Kommentaren, Versionen und Dateien um und bekommt in der Ziel-Datenbank eine neue Nummer.", "The record moves with its content, comments, versions and files and gets a new number in the target database.")
            : t("Die Kopie bekommt Inhalt und Dateien; das Original bleibt, wo es ist.", "The copy gets the content and files; the original stays where it is.")}
        </p>
        {targets && targets.length > 6 && (
          <input type="search" aria-label={t("Datenbank suchen", "Search database||find")} placeholder={t("Datenbank suchen …", "Search database …")} value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        <div className="transfer-targets" role="radiogroup" aria-label={t("Ziel-Datenbank", "Target database")}>
          {error ? <p role="alert">{error}</p> : !targets ? (
            <p className="muted">{t("Wird geladen …", "Loading …")}</p>
          ) : !targets.length ? (
            <p className="muted">{t("Es gibt keine andere Datenbank, in die du schreiben darfst.", "There is no other database you may write to.")}</p>
          ) : (
            shown.map((x) => (
              <label key={x.id} className="transfer-target" data-active={target === x.id}>
                <input disabled={busy} type="radio" name="transfer-target" aria-describedby={x.space ? descriptionId + x.id : undefined} checked={target === x.id} onChange={() => setTarget(x.id)} />
                <PageIcon name={shownPageIcon(icons.get(x.id), "database")} size={16} />
                <span className="transfer-target-name display-grid min-w-[0]">
                  <span>{x.label}</span>
                  {x.space && <small id={descriptionId + x.id} aria-hidden="true">{x.space}</small>}
                </span>
              </label>
            ))
          )}
        </div>
        <label className="checkbox-label">
          <input type="checkbox" disabled={busy} checked={addMissing} onChange={(e) => setAddMissing(e.target.checked)} />
          {t("Fehlende Eigenschaften im Ziel erstellen", "Create missing properties in the target")}
        </label>
        <p className="muted small">
          {t("Eigenschaften werden nach Namen zugeordnet; fehlende Auswahl-Optionen kommen dazu.", "Properties are matched by name; missing select options are added.")}
        </p>
        {tooMany && (
          <p className="muted small" role="status">
            {t(`Höchstens ${ROWS_BULK_MAX} Einträge auf einmal. Wähle weniger Einträge aus.`, `At most ${ROWS_BULK_MAX} records at a time. Select fewer records.`)}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !target || tooMany || (mode === "move" && !canMove)}>
            {busy ? t("Wird übertragen …", "Transferring …") : mode === "move" ? t("Verschieben", "Move") : t("Kopieren", "Copy")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
