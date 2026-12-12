"use client";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useRef, useState, type ReactNode } from "react";
import { Modal, api } from "@/modules/ui/ui/ui";
import type { BlockKind, TextChange } from "@/modules/document-model/text-diff";
import type { DatabaseChanges, DocumentChanges } from "@/modules/document-model/version-changes";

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
  const [restoreError, setRestoreError] = useState("");
  const [against, setAgainst] = useState("");
  const [restored, setRestored] = useState(0);
  const base = rowId
    ? `/api/pages/${pageId}/rows/${rowId}/snapshots/${snapshotId}/changes`
    : `/api/pages/${pageId}/snapshots/${snapshotId}/changes`;
  const comparison = usePanelQuery(["version-changes", base, against, restored], (signal) =>
    api<Result>(`${base}${against ? `?against=${against}` : ""}`, undefined, {}, signal),
  );
  const result = comparison.data;
  const error = comparison.error?.message || restoreError;
  // One paragraph of the old version back into the document.
  const restore = async (text: string, after: string | null, replace: string | null) => {
    try {
      await api("/api/command", { action: "snapshot.restoreBlock", pageId, rowId: rowId || null, snapshotId, text, after, replace });
      setRestored((n) => n + 1);
      setRestoreError("");
    } catch (e) {
      setRestoreError(e instanceof Error ? e.message : String(e));
    }
  };
  const others = versions.filter((v) => v.id !== snapshotId);
  return (
    <Modal sheet open wide title={t(`Änderungen seit ${label}`, `Changes since ${label}`)} onClose={onClose}>
      {others.length > 0 && (
        <label className="version-compare flex flex-row items-center gap-fixed-8 mb-fixed-10">
          {t("Vergleichen mit", "Compare with")}
          <Select
            aria-label={t("Vergleichen mit", "Compare with")}
            value={against}
            onChange={(e) => {
              setRestoreError("");
              setAgainst(e.target.value);
            }}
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
          {t(`${restored} Absatz/Absätze wiederhergestellt.`, `${restored} paragraph(s) restored.`)}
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
          {items.length > 50 && <li>{t("… und", "… and")}{" "}{items.length - 50} weitere</li>}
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
    <div className="version-diff gap-fixed-6 max-h-[60vh] overflow-auto [font-size:var(--text-base)] database" role="group" aria-label={t("Datenbankänderungen", "Database changes")}>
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

// Paragraph and word changes, as in the version history. Blocks carry the
// structure they came from (heading, list item, table cell …) when known;
// the word summary and the previous/next buttons appear when given changes.
export function TextChanges({
  changes,
  words,
  onRestore,
}: {
  changes: (TextChange & { kind?: BlockKind })[];
  words?: { added: number; removed: number } | null;
  onRestore?: (text: string, after: string | null, replace: string | null) => void;
}) {
  const t = useT();
  const blocks = useRef(new Map<number, HTMLParagraphElement>());
  const [current, setCurrent] = useState(-1);
  // Positions of the changed blocks, for the previous/next buttons.
  const changed = changes.flatMap((c, i) => (c.type === "same" ? [] : [i]));
  const go = (step: number) => {
    if (!changed.length) return;
    const next = ((current < 0 ? (step > 0 ? -1 : 0) : current) + step + changed.length) % changed.length;
    setCurrent(next);
    const element = blocks.current.get(changed[next]);
    if (element) {
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: "center" });
    }
  };
  const count = (n: number) => (n === 1 ? t("1 Wort", "1 word") : t(`${n} Wörter`, `${n} words`));
  // Old and new text of each change, and the old paragraph before it.
  const oldText = (c: TextChange) =>
    c.type === "changed" ? c.parts.filter((p) => p.type !== "added").map((p) => p.text).join("") : c.type === "added" ? null : c.text;
  const newText = (c: TextChange) => (c.type === "changed" ? c.parts.filter((p) => p.type !== "removed").map((p) => p.text).join("") : null);
  const previous = (i: number) => {
    for (let j = i - 1; j >= 0; j--) {
      const text = oldText(changes[j]);
      if (text) return text;
    }
    return null;
  };
  const restoreButton = (i: number) =>
    onRestore && (changes[i].type === "removed" || changes[i].type === "changed") ? (
      <button type="button" className="text-button diff-restore" onClick={() => onRestore(oldText(changes[i])!, previous(i), newText(changes[i]))}>
        {t("Wiederherstellen", "Restore")}
      </button>
    ) : null;
  const kindLabel = (kind?: BlockKind) =>
    kind === "heading"
      ? t("Überschrift", "Heading")
      : kind === "item"
        ? t("Listenpunkt", "List item")
        : kind === "cell"
          ? t("Tabellenzelle", "Table cell")
          : kind === "quote"
            ? t("Zitat", "Quote")
            : kind === "code"
              ? t("Code", "Code")
              : t("Absatz", "Paragraph");
  const changeLabel = (type: TextChange["type"], kind?: BlockKind) =>
    type === "added"
      ? t(`Hinzugefügt: ${kindLabel(kind)}`, `Added: ${kindLabel(kind)}`)
      : type === "removed"
        ? t(`Entfernt: ${kindLabel(kind)}`, `Removed: ${kindLabel(kind)}`)
        : t(`Geändert: ${kindLabel(kind)}`, `Changed: ${kindLabel(kind)}`);
  const block = (change: TextChange & { kind?: BlockKind }, i: number, children: ReactNode) => (
    <p
      key={i}
      className={`diff-${change.type} diff-kind-${change.kind || "paragraph"}`}
      tabIndex={change.type === "same" ? undefined : -1}
      aria-label={change.type === "same" ? undefined : changeLabel(change.type, change.kind)}
      ref={(element) => {
        if (element) blocks.current.set(i, element);
        else blocks.current.delete(i);
      }}
    >
      {children}
    </p>
  );
  return (
    <div className="version-diff gap-fixed-6 max-h-[60vh] overflow-auto [font-size:var(--text-base)]" role="group" aria-label={t("Textänderungen", "Text changes")}>
      <p className="muted">
        <del>{t("Entfernt", "Removed")}</del> · <ins>{t("Hinzugefügt", "Added")}</ins> {t("· unveränderte Absätze sind abgeblendet.", "· unchanged paragraphs are dimmed.")}
      </p>
      {(words || changed.length > 0) && (
        <div className="diff-nav">
          {words && (
            <span className="diff-summary" role="status">
              <ins>+{count(words.added)}</ins> · <del>−{count(words.removed)}</del>
            </span>
          )}
          {changed.length > 0 && (
            <>
              <button type="button" className="button compact" onClick={() => go(-1)} aria-label={t("Vorherige Änderung", "Previous change")}>
                ↑
              </button>
              <button type="button" className="button compact" onClick={() => go(1)} aria-label={t("Nächste Änderung", "Next change")}>
                ↓
              </button>
              <span className="muted small">
                {current < 0
                  ? changed.length === 1
                    ? t("1 Änderung", "1 change")
                    : t(`${changed.length} Änderungen`, `${changed.length} changes`)
                  : t(`Änderung ${current + 1} von ${changed.length}`, `Change ${current + 1} of ${changed.length}`)}
              </span>
            </>
          )}
        </div>
      )}
      {changes.map((change, i) =>
        change.type === "changed"
          ? block(
              change,
              i,
              <>
                {restoreButton(i)}
                {change.parts.map((part, j) =>
                  part.type === "added" ? (
                    <ins key={j}>{part.text}</ins>
                  ) : part.type === "removed" ? (
                    <del key={j}>{part.text}</del>
                  ) : (
                    <span key={j}>{part.text}</span>
                  ),
                )}
              </>,
            )
          : change.type === "added"
            ? block(change, i, <ins>{change.text}</ins>)
            : change.type === "removed"
              ? block(
                  change,
                  i,
                  <>
                    {restoreButton(i)}
                    <del>{change.text}</del>
                  </>,
                )
              : block(change, i, change.text),
      )}
    </div>
  );
}
