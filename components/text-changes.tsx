"use client";
import { useRef, useState, type ReactNode } from "react";
import { useT } from "./i18n";
import type { BlockKind, TextChange } from "@/lib/text-diff";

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
  onRestore?: (text: string, after: string | null, replace: string | null, button: Element) => void;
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
  const short = (text: string) => (text.length > 80 ? `${text.slice(0, 78)}…` : text);
  const restoreButton = (i: number) =>
    onRestore && (changes[i].type === "removed" || changes[i].type === "changed") ? (
      <button type="button" className="text-button diff-restore" aria-label={t(`Wiederherstellen: ${short(oldText(changes[i])!)}`, `Restore: ${short(oldText(changes[i])!)}`)} onClick={(e) => onRestore(oldText(changes[i])!, previous(i), newText(changes[i]), e.currentTarget)}>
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
    <div className="version-diff" role="group" aria-label={t("Textänderungen", "Text changes")}>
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
