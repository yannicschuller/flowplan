"use client";
import { useT } from "./i18n";
import { Select } from "./select";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Modal, api } from "./ui";
import { focusOn } from "./focus-after";
import { TextChanges } from "./text-changes";
import type { DatabaseChanges, DocumentChanges } from "@/lib/version-history";

type Result = DocumentChanges | { kind: "database"; changes: DatabaseChanges };

// Shows what changed between a saved version and the current page, or
// between two saved versions: block by block, with word-level changes.
export function VersionChanges({
  pageId,
  rowId,
  snapshotId,
  label,
  versions = [],
  editable = false,
  onClose,
}: {
  // Paragraphs can be restored one by one (comparison with the current state).
  editable?: boolean;
  pageId: string;
  rowId?: string;
  snapshotId: string;
  label: string;
  // Other versions to compare with; empty compares with the current state.
  versions?: { id: string; label: string }[];
  onClose: () => void;
}) {
  const t = useT();
  const [result, setResult] = useState<Result | null>(null),
    [error, setError] = useState(""),
    [against, setAgainst] = useState(""),
    [reload, setReload] = useState(0),
    [restored, setRestored] = useState(0);
  // After one paragraph the comparison stays until the new one is there, and
  // the next "Restore" has the focus (after the last one, the comparison).
  const comparison = `${pageId}/${rowId || ""}/${snapshotId}/${against}`;
  const compared = useRef("");
  const pressed = useRef<{ dialog: Element | null; at: number } | null>(null);
  useLayoutEffect(() => {
    const last = pressed.current;
    pressed.current = null;
    if (!last || !result) return;
    const buttons = last.dialog?.querySelectorAll<HTMLElement>(".diff-restore");
    const next = buttons?.length ? buttons[Math.min(last.at, buttons.length - 1)] : last.dialog?.querySelector<HTMLElement>(".version-diff");
    if (next) focusOn(next);
  }, [result]);
  useEffect(() => {
    let active = true;
    if (compared.current !== comparison) setResult(null);
    compared.current = comparison;
    setError("");
    const base = rowId
      ? `/api/pages/${pageId}/rows/${rowId}/snapshots/${snapshotId}/changes`
      : `/api/pages/${pageId}/snapshots/${snapshotId}/changes`;
    api<Result>(`${base}${against ? `?against=${against}` : ""}`)
      .then((r) => active && setResult(r))
      .catch((e) => {
        if (!active) return;
        pressed.current = null;
        setError((e as Error).message);
      });
    return () => {
      active = false;
    };
  }, [pageId, rowId, snapshotId, against, comparison, reload]);
  // One paragraph of the old version back into the document.
  const restore = async (text: string, after: string | null, replace: string | null, button: Element) => {
    // Still on the way: the comparison shown is the one before.
    if (pressed.current) return;
    const dialog = button.closest('[role="dialog"]');
    pressed.current = { dialog, at: [...(dialog?.querySelectorAll(".diff-restore") ?? [])].indexOf(button) };
    try {
      await api("/api/command", { action: "snapshot.restoreBlock", pageId, rowId: rowId || null, snapshotId, text, after, replace });
      setRestored((n) => n + 1);
      setReload((n) => n + 1);
    } catch (e) {
      pressed.current = null;
      setError((e as Error).message);
    }
  };
  const others = versions.filter((v) => v.id !== snapshotId);
  return (
    <Modal sheet open wide title={t(`Änderungen seit ${label}`, `Changes since ${label}`)} onClose={onClose}>
      {others.length > 0 && (
        <label className="version-compare">
          {t("Vergleichen mit", "Compare with")}
          <Select
            aria-label={t("Vergleichen mit", "Compare with")}
            value={against}
            onChange={(e) => setAgainst(e.target.value)}
          >
            <option value="">{t("Aktueller Stand", "Current state")}</option>
            {others.map((v) => (
              <option key={v.id} value={v.id}>
                {t("Version vom", "Version of")}{" "}{v.label}
              </option>
            ))}
          </Select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      {restored > 0 && (
        <p role="status" className="muted small">
          {restored === 1 ? t("1 Absatz wiederhergestellt.", "1 paragraph restored.") : t(`${restored} Absätze wiederhergestellt.`, `${restored} paragraphs restored.`)}
        </p>
      )}
      {!result && !error && <p className="muted">{t("Vergleich wird geladen …", "Loading comparison …")}</p>}
      {result?.kind === "document" &&
        (result.changes === null ? (
          <p role="status">
            {result.limit === "size"
              ? t("Zu groß zum Vergleichen. Die Version lässt sich trotzdem wiederherstellen.", "Too large to compare. The version can still be restored.")
              : t("Zu viele Änderungen für eine Gegenüberstellung. Die Version lässt sich trotzdem wiederherstellen.", "Too many changes to compare. The version can still be restored.")}
          </p>
        ) : !result.changes.some((c) => c.type !== "same") ? (
          <p role="status">{t("Keine Textänderungen.", "No text changes.")}</p>
        ) : (
          <>
            {editable && !against && !restored && (
              <p className="muted small">
                {t("Einzelne Absätze lassen sich mit „Wiederherstellen“ zurückholen – der Rest bleibt, wie er ist.", "Single paragraphs can be brought back with “Restore” – the rest stays as it is.")}
              </p>
            )}
            <TextChanges changes={result.changes} words={result.words} onRestore={editable && !against ? restore : undefined} />
          </>
        ))}
      {result?.kind === "database" && (
        <DatabaseSummary changes={result.changes} />
      )}
    </Modal>
  );
}
function DatabaseSummary({ changes }: { changes: DatabaseChanges }) {
  const t = useT();
  const list = (title: string, items: string[]) =>
    items.length > 0 && (
      <section>
        <h3>
          {title} ({items.length})
        </h3>
        <ul>
          {items.slice(0, 50).map((item, i) => (
            <li key={i}>{item}</li>
          ))}
          {items.length > 50 && <li>{t(`… und ${items.length - 50} weitere`, `… and ${items.length - 50} more`)}</li>}
        </ul>
      </section>
    );
  const empty =
    !changes.fields.added.length &&
    !changes.fields.removed.length &&
    !changes.fields.renamed.length &&
    !changes.rows.added.length &&
    !changes.rows.removed.length &&
    !changes.rows.changed.length;
  return (
    <div className="version-diff database" role="group" aria-label={t("Datenbankänderungen", "Database changes")}>
      {empty && <p role="status">{t("Keine Änderungen seit dieser Version.", "No changes since this version.")}</p>}
      {list(t("Neue Eigenschaften", "New properties"), changes.fields.added)}
      {list(t("Entfernte Eigenschaften", "Removed properties"), changes.fields.removed)}
      {list(t("Umbenannte Eigenschaften", "Renamed properties"), changes.fields.renamed)}
      {list(t("Neue Einträge", "New records"), changes.rows.added)}
      {list(t("Entfernte Einträge", "Removed records"), changes.rows.removed)}
      {list(
        t("Geänderte Einträge", "Changed records"),
        changes.rows.changed.map((c) => `${c.title}: ${c.fields.join(", ")}`),
      )}
    </div>
  );
}
