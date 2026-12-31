"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowSquareOut, BellRinging, CalendarX, Copy, ArrowsLeftRight, CopySimple, NotePencil, QrCode, SquaresFour, Trash, TreeStructure } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { LoadState } from "./load-state";
import { Modal, PageIcon, api } from "./ui";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { openAsItems } from "./open-as-menu";
import type { PageOpenPref } from "@/lib/page-open-pref";
import { useMedia } from "./use-media";
import { PHONE_MEDIA } from "@/lib/phone-media";
import { useDatabaseEntries } from "./database-picker";
import { leftOverMessage } from "@/lib/transfer-left-over";
import { ROWS_BULK_MAX } from "@/lib/bulk-limits";
import { shownPageIcon } from "@/lib/page-link-icons";

type Target = { id: string; title: string; icon: string };
const NONE: Target[] = [];

// Right-click on a record (or several selected ones): open – in the middle,
// beside or full (#859, components/open-as-menu.tsx) –, duplicate,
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
  onDuplicateBelow,
  onTransfer,
  onToPage,
  onApplyTemplate,
  onDelete,
  onQr,
  onQrLabels,
  onRemind,
  onUnschedule,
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
  // "Als Untereintrag duplizieren" (#1939): a copy with this record as its
  // parent, in databases with a parent property.
  onDuplicateBelow?: () => void;
  onTransfer: (mode: "copy" | "move") => void;
  onToPage?: () => void;
  // "Vorlage anwenden …" (components/apply-template.tsx).
  onApplyTemplate?: () => void;
  onDelete: () => void;
  onQr?: () => void;
  onQrLabels?: () => void;
  // "Erinnern …" (#810): a reminder of the record for oneself.
  onRemind?: () => void;
  // "Termin entfernen" (#970): in a timeline or calendar, a record with a
  // date that this person may change.
  onUnschedule?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const many = count > 1;
  const phone = useMedia(PHONE_MEDIA);
  const items: ContextMenuItem[] = [];
  // On a phone a record opens one way, across the screen.
  if (onOpen && !many) items.push(...(phone ? [{ icon: <ArrowSquareOut />, label: t("Öffnen", "Open"), run: () => onOpen("center") }] : openAsItems(t, { beside: true }, onOpen)), "separator");
  if (editable) items.push({ icon: <CopySimple />, label: many ? t(`${count} duplizieren`, `Duplicate ${count}`) : t("Duplizieren", "Duplicate"), run: onDuplicate });
  if (onDuplicateBelow && editable && !many) items.push({ icon: <TreeStructure />, label: t("Als Untereintrag duplizieren", "Duplicate as sub-record"), run: onDuplicateBelow });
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
  return <ContextMenu x={x} y={y} label={t("Eintrag", "Record")} items={items} onClose={onClose} />;
}

// Choosing the database to copy or move records into.
export function TransferDialog({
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
  act: (b: Record<string, unknown>) => Promise<unknown>;
  onDone: (message: string, targetId: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState("");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState(canMove ? initialMode : "copy");
  const [addMissing, setAddMissing] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(null);
    void api<Target[]>(`/api/transfer-targets?page=${pageId}`)
      .then((list) => {
        if (!live) return;
        setTargets(list);
        if (list.length === 1) setTarget(list[0].id);
      })
      .catch((e) => live && setFailed(e));
    return () => {
      live = false;
    };
  }, [pageId, attempt]);
  // Sorted by space, then title; twins named apart (#520).
  const entries = useDatabaseEntries(targets || NONE);
  const icons = useMemo(() => new Map((targets || []).map((x) => [x.id, x.icon])), [targets]);
  const needle = query.trim().toLowerCase();
  const shown = entries.filter((x) => `${x.label} ${x.space}`.toLowerCase().includes(needle));
  const n = rowIds.length;
  // All or nothing on the server, up to ROWS_BULK_MAX records (#675).
  const tooMany = n > ROWS_BULK_MAX;
  return (
    <Modal sheet open onClose={onClose} title={n > 1 ? (mode === "move" ? t(`${n} Einträge verschieben`, `Move ${n} records`) : t(`${n} Einträge kopieren`, `Copy ${n} records`)) : mode === "move" ? t("Eintrag verschieben", "Move record") : t("Eintrag kopieren", "Copy record")}>
      <form
        className="transfer-dialog"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!target || tooMany) return;
          setBusy(true);
          try {
            const result = (await act({ action: "rows.transfer", rowIds, targetPageId: target, mode, addMissing })) as { count: number; created: string[]; unread?: number; kept?: number } | null;
            if (!result) return;
            const name = entries.find((x) => x.id === target)?.fullLabel || "";
            const what = result.count === 1 ? t("1 Eintrag", "1 record") : t(`${result.count} Einträge`, `${result.count} records`);
            const done = mode === "move" ? t(`${what} nach „${name}“ verschoben.`, `${what} moved to “${name}”.`) : t(`${what} nach „${name}“ kopiert.`, `${what} copied to “${name}”.`);
            onDone(`${done} ${leftOverMessage(result, t)}`.trim(), target);
          } finally {
            setBusy(false);
          }
        }}
      >
        {canMove && (
          <div className="segmented" role="radiogroup" aria-label={t("Art", "Kind")}>
            <label data-active={mode === "copy"}>
              <input type="radio" name="transfer-mode" checked={mode === "copy"} onChange={() => setMode("copy")} />
              {t("Kopieren", "Copy")}
            </label>
            <label data-active={mode === "move"}>
              <input type="radio" name="transfer-mode" checked={mode === "move"} onChange={() => setMode("move")} />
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
        {!targets && (
          <LoadState size="sm" error={failed} onRetry={() => setAttempt((x) => x + 1)}>
            <p className="muted">{t("Wird geladen …", "Loading …")}</p>
          </LoadState>
        )}
        {targets && !shown.length && (
          <p className="muted" role="status">
            {targets.length ? t("Keine passende Datenbank.", "No matching database.") : t("Es gibt keine andere Datenbank, in die du schreiben darfst.", "There is no other database you may write to.")}
          </p>
        )}
        <div className="transfer-targets" role="radiogroup" aria-label={t("Ziel-Datenbank", "Target database")} hidden={!shown.length}>
          {shown.map((x) => (
              <label key={x.id} className="transfer-target" data-active={target === x.id}>
                <input type="radio" name="transfer-target" aria-description={x.space || undefined} checked={target === x.id} onChange={() => setTarget(x.id)} />
                <PageIcon name={shownPageIcon(icons.get(x.id), "database")} size={16} />
                <span className="transfer-target-name">
                  <span>{x.label}</span>
                  {x.space && <small aria-hidden="true">{x.space}</small>}
                </span>
              </label>
            ))}
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={addMissing} onChange={(e) => setAddMissing(e.target.checked)} />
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
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !target || tooMany}>
            {busy ? t("Wird übertragen …", "Transferring …") : mode === "move" ? t("Verschieben", "Move") : t("Kopieren", "Copy")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
